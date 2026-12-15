import { GoogleGenAI, Tool, Type } from "@google/genai";
import {
  evaluateVendorCutoff,
  formatCountdown,
  formatSlashDate,
  getActiveWeekStart,
} from "./dates";
import { mutateDb, readDb } from "./db";
import { sendTicketEscalationEmail } from "./email";
import { SessionUser, SupportTicket, TicketPriority } from "./types";

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface AgentActionResult {
  reply: string;
  usedGemini: boolean;
  ticketCreated?: SupportTicket;
  cancelledOrderId?: string;
  suggestedQuickReplies?: string[];
}

async function executeCancelOrder(user: SessionUser, dateOrDay: string) {
  const db = readDb();
  const q = dateOrDay.toLowerCase();
  const order = db.orders.find(
    (o) =>
      o.staffEmail.toLowerCase() === user.email.toLowerCase() &&
      o.status !== "Cancelled" &&
      (o.date === dateOrDay ||
        o.dayName.toLowerCase().includes(q) ||
        o.id === dateOrDay)
  );
  if (!order) {
    return {
      ok: false,
      message: `No active booking found matching "${dateOrDay}" under ${user.email}.`,
    };
  }
  const vendor = db.vendors.find((v) => v.id === order.vendorId);
  if (vendor) {
    const cutoff = evaluateVendorCutoff(
      order.date,
      vendor,
      db.settings.cutoffMode,
      db.settings.cutoffEnforcementEnabled
    );
    if (cutoff.locked) {
      return {
        ok: false,
        locked: true,
        order,
        message: `Cannot self-cancel ${order.dayName}'s order (${order.vendorName}) because the cutoff (${cutoff.deadlineLabel}) has already passed. I can escalate a late-cancellation exception ticket to ${db.settings.adminEmail} instead.`,
      };
    }
  }

  await mutateDb((draft) => {
    const target = draft.orders.find((o) => o.id === order.id);
    if (target) {
      target.status = "Cancelled";
      target.updatedAt = new Date().toISOString();
    }
  });

  return {
    ok: true,
    order,
    message: `Cancelled your ${order.dayName} (${formatSlashDate(order.date)}) order: "${order.mealName}" from ${order.vendorName}.`,
  };
}

export async function createEscalationTicket(params: {
  user: SessionUser;
  issueType: string;
  priority: TicketPriority;
  summary: string;
  description: string;
  dayDate?: string;
  vendorName?: string;
  orderId?: string;
}): Promise<SupportTicket> {
  const year = new Date().getFullYear();
  let created!: SupportTicket;
  let adminEmail = "olivia.ibelo@heosl.com";

  await mutateDb((db) => {
    adminEmail = db.settings.adminEmail;
    db.ticketCounter = (db.ticketCounter || 0) + 1;
    const seq = String(db.ticketCounter).padStart(3, "0");
    const now = new Date().toISOString();
    created = {
      id: `LNC-${year}-${seq}`,
      staffName: params.user.name,
      staffEmail: params.user.email,
      department: params.user.department,
      orderId: params.orderId,
      dayDate: params.dayDate,
      vendorName: params.vendorName,
      issueType: params.issueType,
      priority: params.priority,
      summary: params.summary,
      description: params.description,
      status: "Open",
      createdAt: now,
      updatedAt: now,
    };
    db.tickets.unshift(created);
  });

  await sendTicketEscalationEmail(adminEmail, created);
  return created;
}

function buildContextSummary(user: SessionUser) {
  const db = readDb();
  const activeWeek = getActiveWeekStart();
  const weekMenu = db.weeklyMenus.find((w) => w.weekStart === activeWeek);
  const myOrders = db.orders.filter(
    (o) =>
      o.staffEmail.toLowerCase() === user.email.toLowerCase() &&
      o.weekStart === activeWeek
  );

  const today = weekMenu?.days.find(
    (d) => d.date === new Date().toISOString().slice(0, 10)
  ) || weekMenu?.days[0];

  const vendorRules = db.vendors
    .filter((v) => v.active)
    .map((v) => {
      const evalToday = today
        ? evaluateVendorCutoff(
            today.date,
            v,
            db.settings.cutoffMode,
            db.settings.cutoffEnforcementEnabled
          )
        : null;
      return `${v.name}: closes at ${v.cutoffLabel} (${
        db.settings.cutoffMode === "day_prior" ? "day prior" : "same day"
      })${evalToday ? ` — Today: ${evalToday.locked ? "CLOSED" : formatCountdown(evalToday.msRemaining)}` : ""}`;
    });

  return { db, activeWeek, weekMenu, myOrders, vendorRules };
}

/**
 * Gemini 2.5 Flash agent with live tool calling; seamlessly falls back to a
 * deterministic domain engine when GEMINI_API_KEY is not configured.
 */
export async function runLunchSupportAgent(
  user: SessionUser,
  messages: ChatTurn[]
): Promise<AgentActionResult> {
  const lastUserMsg = messages[messages.length - 1]?.content?.trim() || "";
  const { db, weekMenu, myOrders, vendorRules } = buildContextSummary(user);

  // 1. Live Gemini 2.5 Flash path when GEMINI_API_KEY is set
  if (process.env.GEMINI_API_KEY) {
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

      const weeklyMenuContext = weekMenu
        ? weekMenu.days
            .map((d) => {
              const items = d.meals
                .filter((m) => m.available)
                .map((m) => {
                  const v = db.vendors.find((x) => x.id === m.vendorId);
                  return `  - [${v?.name || "Vendor"}] ${m.name}`;
                })
                .join("\n");
              return `${d.dayName} (${formatSlashDate(d.date)}):\n${items}`;
            })
            .join("\n")
        : "Menu not loaded.";

      const cutoffPolicyText =
        db.settings.cutoffMode === "weekly_until_830am" ||
        db.settings.cutoffMode === "window_4pm_to_830am"
          ? "Booking window runs from 4:00 PM the evening before until 8:30 AM on the meal morning (e.g., Wednesday meals close at 8:30 AM Wednesday)."
          : vendorRules.join(" | ");

      const systemInstruction = `You are the official HEOSL Smart Lunch AI Assistant helping ${user.name} (${user.email}, ${user.department}).
Escalation Admin: Olivia Ibelo (${db.settings.adminEmail}).

BOOKING & CUTOFF POLICY:
- ${cutoffPolicyText}
- Staff can pick 1 meal per office day across all vendors (Single-Meal Guard).
- Printable Digital Meal Pass is available immediately after submitting via "My Meal Pass".

THIS WEEK'S LIVE MENU (${weekMenu?.label || "Current Week"}):
${weeklyMenuContext}

USER'S CURRENT BOOKINGS:
${
  myOrders.length > 0
    ? myOrders
        .map(
          (o) =>
            `- [${o.id}] ${o.dayName} (${formatSlashDate(o.date)}): ${o.vendorName} — ${o.mealName}`
        )
        .join("\n")
    : "None yet this week."
}

RESPONSE & FORMATTING RULES (STRICT):
1. Be brief, concise, warm, and 100% accurate. Never write long essays or filler.
2. Keep replies to 1–3 short sentences, or a clean bullet list (using "• ") when listing meals, bookings, or steps. Use **bold** only for key labels (day, vendor, time, ticket ID).
3. If the user asks to cancel a booking for a specific day, call \`cancel_user_order\`.
4. If the user reports a real complaint or operational issue (wrong meal, missing order, food quality, allergy emergency, or late-cutoff exception), immediately call \`create_escalation_ticket\` with clean, structured fields so Olivia (${db.settings.adminEmail}) receives an email + tracked Ticket ID.`;

      const tools: Tool[] = [
        {
          functionDeclarations: [
            {
              name: "cancel_user_order",
              description:
                "Cancels one of the current user's lunch bookings for a given day (e.g. 'Thursday' or '2026-12-17') if the vendor cutoff has not passed.",
              parameters: {
                type: Type.OBJECT,
                properties: {
                  dayOrDate: {
                    type: Type.STRING,
                    description: "Day name (Monday..Friday), YYYY-MM-DD date, or Order ID.",
                  },
                },
                required: ["dayOrDate"],
              },
            },
            {
              name: "create_escalation_ticket",
              description:
                "Creates a formal lunch complaint/escalation ticket and emails olivia.ibelo@heosl.com with the user CC'd. Use for wrong/missing meals, quality/allergy issues, or late cutoff exceptions.",
              parameters: {
                type: Type.OBJECT,
                properties: {
                  issueType: {
                    type: Type.STRING,
                    description:
                      "Category such as Wrong Meal Delivered, Missing Order, Food Quality, Allergy / Dietary Emergency, Late Cutoff Exception, or Other Complaint.",
                  },
                  priority: {
                    type: Type.STRING,
                    description: "Low, Medium, High, or Urgent",
                  },
                  summary: {
                    type: Type.STRING,
                    description: "Short 1-line summary of the complaint.",
                  },
                  description: {
                    type: Type.STRING,
                    description: "Full explanation of what happened.",
                  },
                  dayDate: {
                    type: Type.STRING,
                    description: "Optional YYYY-MM-DD date affected.",
                  },
                  vendorName: {
                    type: Type.STRING,
                    description: "Optional vendor name (IKOOKOMI, 1303 GOURMET, SWEET BROWN KITCHEN, ARC KITCHEN).",
                  },
                },
                required: ["issueType", "priority", "summary", "description"],
              },
            },
          ],
        },
      ];

      const contents = messages.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      }));

      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents,
        config: {
          systemInstruction,
          tools,
        },
      });

      const functionCalls = response.functionCalls;
      if (functionCalls && functionCalls.length > 0) {
        const call = functionCalls[0];
        if (call.name === "cancel_user_order") {
          const dayOrDate = String((call.args as Record<string, unknown>)?.dayOrDate || "");
          const res = await executeCancelOrder(user, dayOrDate);
          return {
            reply: res.message,
            usedGemini: true,
            cancelledOrderId: res.ok && res.order ? res.order.id : undefined,
            suggestedQuickReplies: res.locked
              ? ["Escalate late cancellation to Olivia", "View my bookings"]
              : ["View my bookings", "Check vendor cutoffs"],
          };
        }
        if (call.name === "create_escalation_ticket") {
          const args = (call.args || {}) as Record<string, string>;
          const prio = (["Low", "Medium", "High", "Urgent"].includes(args.priority)
            ? args.priority
            : "High") as TicketPriority;
          const ticket = await createEscalationTicket({
            user,
            issueType: args.issueType || "Lunch Complaint",
            priority: prio,
            summary: args.summary || "Staff lunch issue reported",
            description: args.description || lastUserMsg,
            dayDate: args.dayDate,
            vendorName: args.vendorName,
          });
          return {
            reply: `I have logged Ticket **${ticket.id}** (${ticket.issueType}) and emailed **${db.settings.adminEmail}** with you (${user.email}) CC'd. Olivia will follow up with you shortly.`,
            usedGemini: true,
            ticketCreated: ticket,
            suggestedQuickReplies: ["Check my weekly bookings", "What are the cutoff times?"],
          };
        }
      }

      if (response.text) {
        return {
          reply: response.text,
          usedGemini: true,
          suggestedQuickReplies: [
            "Check vendor cutoff times",
            "Show my weekly bookings",
            "Report a meal issue to Olivia",
          ],
        };
      }
    } catch {
      // Fall through cleanly to local intelligent assistant
    }
  }

  // 2. Smart Built-in Local Resolution & Escalation Engine (zero-config fallback)
  const lower = lastUserMsg.toLowerCase();

  // Check self-service cancellation intent
  const dayMatch = lower.match(/\b(monday|tuesday|wednesday|thursday|friday)\b/);
  if (
    (lower.includes("cancel") || lower.includes("remove") || lower.includes("working from home") || lower.includes("wfh")) &&
    dayMatch
  ) {
    const res = await executeCancelOrder(user, dayMatch[1]);
    return {
      reply: res.message,
      usedGemini: false,
      cancelledOrderId: res.ok && res.order ? res.order.id : undefined,
      suggestedQuickReplies: res.locked
        ? [`Escalate late ${dayMatch[1]} cancellation to Olivia`, "Show my bookings"]
        : ["Show my weekly bookings", "Check vendor cutoffs"],
    };
  }

  // Check complaint / escalation intent -> Tier 2 Ticket
  const isComplaint =
    lower.includes("wrong meal") ||
    lower.includes("missing") ||
    lower.includes("never arrived") ||
    lower.includes("didn't get") ||
    lower.includes("cold food") ||
    lower.includes("spoiled") ||
    lower.includes("allergy") ||
    lower.includes("allerg") ||
    lower.includes("complaint") ||
    lower.includes("escalate") ||
    lower.includes("ticket") ||
    lower.includes("late exception") ||
    lower.includes("speak to olivia") ||
    lower.includes("report issue") ||
    lower.includes("bad food");

  if (isComplaint) {
    // Extract vendor if mentioned
    const mentionedVendor = db.vendors.find((v) =>
      lower.includes(v.name.toLowerCase()) ||
      (v.name === "1303 GOURMET" && lower.includes("1303")) ||
      (v.name === "SWEET BROWN KITCHEN" && lower.includes("sweet brown")) ||
      (v.name === "ARC KITCHEN" && lower.includes("arc"))
    );

    const matchedOrder = dayMatch
      ? myOrders.find((o) => o.dayName.toLowerCase() === dayMatch[1])
      : myOrders.find((o) => o.status !== "Cancelled");

    let issueType = "Operational Complaint";
    let priority: TicketPriority = "High";
    if (lower.includes("allerg")) {
      issueType = "Allergy / Dietary Emergency";
      priority = "Urgent";
    } else if (lower.includes("wrong")) {
      issueType = "Wrong Meal Delivered";
      priority = "High";
    } else if (lower.includes("missing") || lower.includes("never arrived") || lower.includes("didn't get")) {
      issueType = "Missing Meal Delivery";
      priority = "Urgent";
    } else if (lower.includes("late") || lower.includes("cutoff") || lower.includes("exception")) {
      issueType = "Late Cutoff Exception Request";
      priority = "Medium";
    } else if (lower.includes("cold") || lower.includes("spoiled") || lower.includes("quality") || lower.includes("bad")) {
      issueType = "Food Quality Issue";
      priority = "High";
    }

    // If user just clicked a generic "Report an issue" prompt without details, guide them first
    if (lastUserMsg.length < 28 && !lower.includes("wrong") && !lower.includes("missing") && !lower.includes("allergy") && !lower.includes("late")) {
      return {
        reply: `I can escalate this directly to **Olivia Ibelo (${db.settings.adminEmail})** with a tracked ticket. Please tell me briefly what happened (for example: *"I received the wrong meal from 1303 Gourmet on Tuesday"* or *"My Sweet Brown Kitchen order is missing"*), or use the **Raise Formal Ticket** button below.`,
        usedGemini: false,
        suggestedQuickReplies: [
          "Wrong meal delivered from 1303 Gourmet",
          "My lunch order is missing today",
          "Request late cutoff exception for today",
        ],
      };
    }

    const ticket = await createEscalationTicket({
      user,
      issueType,
      priority,
      summary: `${issueType}${mentionedVendor ? ` — ${mentionedVendor.name}` : ""}`,
      description: lastUserMsg,
      dayDate: matchedOrder?.date,
      vendorName: mentionedVendor?.name || matchedOrder?.vendorName,
      orderId: matchedOrder?.id,
    });

    return {
      reply: `I've escalated your complaint and created Ticket **${ticket.id}** (${ticket.issueType}, Priority: ${ticket.priority}).\n\nAn email summary has been dispatched to **${db.settings.adminEmail}** with you (**${user.email}**) CC'd. Olivia can also track and resolve it directly from the Admin Dashboard.`,
      usedGemini: false,
      ticketCreated: ticket,
      suggestedQuickReplies: ["Show my weekly bookings", "Check vendor cutoffs"],
    };
  }

  // Cutoff questions
  if (lower.includes("cutoff") || lower.includes("cut-off") || lower.includes("8:30") || lower.includes("4pm") || lower.includes("4:00") || lower.includes("5pm") || lower.includes("6pm") || lower.includes("why can't") || lower.includes("locked") || lower.includes("closed") || lower.includes("deadline")) {
    const windowExplain =
      db.settings.cutoffMode === "weekly_until_830am" ||
      db.settings.cutoffMode === "window_4pm_to_830am"
        ? `Orders for any meal day close strictly at **8:30 AM on that morning** (booking window runs from **4:00 PM the evening before until 8:30 AM** on the meal day — e.g., Wednesday's meal can be booked from Tuesday 4:00 PM up to Wednesday 8:30 AM).`
        : `Here are the live kitchen cutoff rules:\n\n${vendorRules.map((r) => `• ${r}`).join("\n")}`;

    return {
      reply: `${windowExplain}\n\nIf you urgently need a late-cutoff exception, tell me and I can raise a ticket directly to ${db.settings.adminEmail}.`,
      usedGemini: false,
      suggestedQuickReplies: [
        "Request late cutoff exception",
        "Show my weekly bookings",
        "How do I print my meal pass?",
      ],
    };
  }

  // My bookings lookup
  if (lower.includes("my booking") || lower.includes("my order") || lower.includes("what did i") || lower.includes("schedule")) {
    const active = myOrders.filter((o) => o.status !== "Cancelled");
    if (active.length === 0) {
      return {
        reply: `You don't have any confirmed lunch bookings for this week yet. Check the days you'll be in the office at the top of the page, pick one meal per day, and click **Submit Weekly Lunch Order**!`,
        usedGemini: false,
        suggestedQuickReplies: ["What are the cutoff times?", "How does weekly booking work?"],
      };
    }
    const list = active
      .map((o) => `• **${o.dayName}** (${formatSlashDate(o.date)}): ${o.vendorName} — ${o.mealName} _(${o.status})_`)
      .join("\n");
    return {
      reply: `Here are your active bookings for this week:\n\n${list}\n\nTo cancel any day before its cutoff, just say e.g. *"Cancel Thursday because I'm working from home"*.`,
      usedGemini: false,
      suggestedQuickReplies: [
        `Cancel ${active[0].dayName} because I'm WFH`,
        "How do I print my meal pass?",
        "Report an issue with my order",
      ],
    };
  }

  // Print / receipt questions
  if (lower.includes("print") || lower.includes("pdf") || lower.includes("receipt") || lower.includes("save")) {
    return {
      reply: `After submitting your weekly lunch form, your **Digital Weekly Meal Pass** appears immediately. Click **Print / Save as PDF** for a clean Microsoft Forms-style receipt, or click **Email Copy to Self** to send it straight to **${user.email}**. You can also reopen your pass anytime from the **My Meal Pass** button in the top bar.`,
      usedGemini: false,
      suggestedQuickReplies: ["Show my weekly bookings", "What are the cutoff times?"],
    };
  }

  // Menu recommendation / dietary queries
  if (lower.includes("salad") || lower.includes("light") || lower.includes("fish") || lower.includes("chicken") || lower.includes("swallow") || lower.includes("menu") || lower.includes("today")) {
    const allMeals = weekMenu?.days.flatMap((d) =>
      d.meals.map((m) => ({ day: d.dayName, meal: m }))
    ) || [];
    const keyword = ["salad", "wrap", "fish", "chicken", "swallow", "poundo", "rice"].find((k) =>
      lower.includes(k)
    );
    const filtered = keyword
      ? allMeals.filter(
          (x) =>
            x.meal.name.toLowerCase().includes(keyword) ||
            x.meal.dietaryTags.some((t) => t.toLowerCase().includes(keyword))
        )
      : allMeals.slice(0, 6);

    const preview = filtered
      .slice(0, 5)
      .map((x) => `• **${x.day}**: ${x.meal.name}`)
      .join("\n");
    return {
      reply: `Here are matching dishes on this week's menu:\n\n${preview || "All four vendors (Ikookomi, 1303 Gourmet, Sweet Brown Kitchen, Arc Kitchen) have fresh daily options Mon–Fri."}\n\nRemember: selecting a dish automatically enforces one meal per office day across all vendors!`,
      usedGemini: false,
      suggestedQuickReplies: ["Show my weekly bookings", "Check vendor cutoff times"],
    };
  }

  // Default helpful greeting & capabilities
  return {
    reply: `Hi ${user.name.split(" ")[0]}! I'm the **HEOSL Smart Lunch AI Assistant**. I can help you right away with:\n\n• **Cutoff rules & locked vendors** (5:00 PM for 1303 Gourmet, 6:00 PM for other kitchens)\n• **Checking or cancelling** a day's booking before cutoff\n• **Finding dishes** (salads, fish, swallow, chicken) on this week's menu\n• **Escalating complaints** (wrong/missing meals, allergies, exceptions) directly to **Olivia Ibelo (${db.settings.adminEmail})** with a tracked Ticket ID.`,
    usedGemini: false,
    suggestedQuickReplies: [
      "Why is 1303 Gourmet locked after 5 PM?",
      "Show my weekly bookings",
      "Wrong meal delivered — report to Olivia",
    ],
  };
}
