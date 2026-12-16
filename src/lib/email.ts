import fs from "fs";
import path from "path";
import nodemailer from "nodemailer";
import * as XLSX from "xlsx";
import { formatSlashDate } from "./dates";
import { getDataDir, mutateDb, readDb } from "./db";
import { EmailLog, EmailType, LunchOrder, SmtpSettings, SupportTicket, Vendor } from "./types";
import {
  buildDemarcatedVendorWorkbook,
  groupOrdersMonToFri,
} from "./vendor-excel";

function getAttachmentsDir(): string {
  return path.join(getDataDir(), "attachments");
}

function ensureAttachmentsDir() {
  const dir = getAttachmentsDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function getAttachmentPath(storedName: string): string {
  const safe = path.basename(storedName).replace(/[^a-zA-Z0-9._-]/g, "_");
  return path.join(getAttachmentsDir(), safe);
}

interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

interface SendEmailParams {
  to: string;
  cc?: string;
  subject: string;
  type: EmailType;
  bodyText: string;
  bodyHtml: string;
  attachments?: EmailAttachment[];
}

export function getEffectiveSmtpConfig(): SmtpSettings | null {
  const db = readDb();
  const saved = db.settings.smtp;
  if (saved?.host && saved?.user && saved?.pass) {
    return {
      host: saved.host.trim(),
      port: Number(saved.port || 587),
      secure: Boolean(saved.secure),
      user: saved.user.trim(),
      pass: saved.pass,
      from: saved.from?.trim() || `HEOSL Smart Lunch <${saved.user.trim()}>`,
      alwaysCopyInboxEmail:
        saved.alwaysCopyInboxEmail?.trim() || db.settings.adminEmail || "",
    };
  }
  if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
    return {
      host: process.env.SMTP_HOST.trim(),
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === "true",
      user: process.env.SMTP_USER.trim(),
      pass: process.env.SMTP_PASS,
      from:
        process.env.SMTP_FROM ||
        `HEOSL Smart Lunch <${process.env.SMTP_USER.trim()}>`,
      alwaysCopyInboxEmail:
        process.env.ALWAYS_COPY_INBOX_EMAIL?.trim() ||
        db.settings.smtp?.alwaysCopyInboxEmail?.trim() ||
        db.settings.adminEmail ||
        "",
    };
  }
  return null;
}

export function getAdminNotificationRecipients(): string[] {
  const db = readDb();
  const seen = new Set<string>();
  const list: string[] = [];

  const add = (email?: string) => {
    const clean = (email || "").trim().toLowerCase();
    if (clean && clean.includes("@") && !seen.has(clean)) {
      seen.add(clean);
      list.push(clean);
    }
  };

  add(db.settings.adminEmail);
  for (const s of db.staff) {
    if (s.active && s.role === "admin" && s.receiveAdminEmails !== false) {
      add(s.email);
    }
  }
  for (const extra of db.settings.extraAdminEmails || []) {
    add(extra);
  }
  return list;
}

function mergeCcList(
  to: string,
  existingCc: string | undefined,
  alwaysCopy: string | undefined
): string | undefined {
  const toSet = new Set(
    to
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
  const list = new Set<string>();
  if (existingCc) {
    existingCc
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((addr) => {
        if (!toSet.has(addr.toLowerCase())) list.add(addr);
      });
  }
  if (alwaysCopy) {
    alwaysCopy
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.includes("@"))
      .forEach((clean) => {
        if (!toSet.has(clean.toLowerCase())) list.add(clean);
      });
  }
  return list.size > 0 ? Array.from(list).join(", ") : undefined;
}

export async function sendAndLogEmail(params: SendEmailParams): Promise<EmailLog> {
  const db = readDb();
  const smtp = getEffectiveSmtpConfig();
  const fromAddress =
    smtp?.from || process.env.SMTP_FROM || "HEOSL Smart Lunch <lunch@heosl.com>";
  // Only copy the admin inbox on operational/admin emails — never on private staff receipts or OTPs
  const shouldCopyAdminInbox =
    params.type !== "user_receipt" && params.type !== "otp";
  const alwaysCopy = shouldCopyAdminInbox
    ? smtp?.alwaysCopyInboxEmail || db.settings.smtp?.alwaysCopyInboxEmail
    : undefined;
  const finalCc = mergeCcList(params.to, params.cc, alwaysCopy);

  // Persist Excel/file attachment to disk + compact base64 so downloads work reliably on Vercel serverless
  let attachmentStoredName: string | undefined;
  let attachmentBase64: string | undefined;
  const primaryAttachment = params.attachments?.[0];
  if (primaryAttachment) {
    const safeName = `${Date.now()}-${primaryAttachment.filename.replace(
      /[^a-zA-Z0-9._-]/g,
      "_"
    )}`;
    try {
      ensureAttachmentsDir();
      fs.writeFileSync(getAttachmentPath(safeName), primaryAttachment.content);
    } catch {
      // Non-fatal on restricted filesystems; base64 backup handles downloads
    }
    attachmentStoredName = safeName;
    attachmentBase64 = primaryAttachment.content.toString("base64");
  }

  let deliveryStatus: EmailLog["deliveryStatus"] = "logged_local_preview";
  let errorMsg: string | undefined;
  let messageId: string | undefined;

  if (smtp) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: {
          user: smtp.user,
          pass: smtp.pass,
        },
      });

      const info = await transporter.sendMail({
        from: fromAddress,
        to: params.to,
        cc: finalCc,
        subject: params.subject,
        text: params.bodyText,
        html: params.bodyHtml,
        attachments: params.attachments?.map((a) => ({
          filename: a.filename,
          content: Buffer.from(a.content),
          contentType: a.contentType,
          contentDisposition: "attachment" as const,
        })),
      });
      deliveryStatus = "sent_smtp";
      messageId = info.messageId;
    } catch (err) {
      deliveryStatus = "failed";
      errorMsg = err instanceof Error ? err.message : "SMTP delivery failed";
    }
  } else if (process.env.RESEND_API_KEY) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: fromAddress,
          to: [params.to],
          cc: finalCc ? finalCc.split(",").map((s) => s.trim()) : undefined,
          subject: params.subject,
          text: params.bodyText,
          html: params.bodyHtml,
          attachments: params.attachments?.map((a) => ({
            filename: a.filename,
            content: a.content.toString("base64"),
          })),
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as { id?: string };
        deliveryStatus = "sent_smtp";
        messageId = json.id;
      } else {
        deliveryStatus = "failed";
        errorMsg = `Resend HTTP ${res.status}`;
      }
    } catch (err) {
      deliveryStatus = "failed";
      errorMsg = err instanceof Error ? err.message : "Resend delivery failed";
    }
  }

  const entry: EmailLog = {
    id: `mail-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    to: params.to,
    cc: finalCc,
    subject: params.subject,
    type: params.type,
    bodyText: params.bodyText,
    bodyHtml: params.bodyHtml,
    attachmentFilename: primaryAttachment?.filename,
    attachmentStoredName,
    attachmentBase64,
    messageId,
    deliveryStatus,
    error: errorMsg,
    createdAt: new Date().toISOString(),
  };

  await mutateDb((draft) => {
    draft.emailLogs.unshift(entry);
    // Keep permanent audit trail of all outbound emails (only strip bulky base64 from very old logs beyond 500 to stay fast)
    if (draft.emailLogs.length > 500) {
      for (let i = 500; i < draft.emailLogs.length; i++) {
        draft.emailLogs[i].attachmentBase64 = undefined;
      }
    }
  });

  return entry;
}

/**
 * Re-sends an existing EmailLog (with its saved .xlsx attachment if present)
 * directly through the configured live SMTP inbox.
 */
export async function resendEmailLogToLiveInbox(emailLogId: string): Promise<EmailLog> {
  const db = readDb();
  const target = db.emailLogs.find((e) => e.id === emailLogId);
  if (!target) {
    throw new Error("Email log entry not found.");
  }
  const smtp = getEffectiveSmtpConfig();
  if (!smtp && !process.env.RESEND_API_KEY) {
    throw new Error(
      "Live SMTP / Outlook / Gmail inbox credentials are not configured yet. Enter your mail settings above first."
    );
  }

  const attachments: EmailAttachment[] = [];
  if (target.attachmentStoredName && target.attachmentFilename) {
    const filePath = getAttachmentPath(target.attachmentStoredName);
    if (fs.existsSync(filePath)) {
      attachments.push({
        filename: target.attachmentFilename,
        content: fs.readFileSync(filePath),
        contentType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
    } else if (target.attachmentBase64) {
      attachments.push({
        filename: target.attachmentFilename,
        content: Buffer.from(target.attachmentBase64, "base64"),
        contentType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
    }
  }

  const fromAddress =
    smtp?.from || process.env.SMTP_FROM || "HEOSL Smart Lunch <lunch@heosl.com>";
  const finalCc = mergeCcList(
    target.to,
    target.cc,
    smtp?.alwaysCopyInboxEmail || db.settings.smtp?.alwaysCopyInboxEmail
  );

  let deliveryStatus: EmailLog["deliveryStatus"] = "failed";
  let errorMsg: string | undefined;
  let messageId: string | undefined;

  if (smtp) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: { user: smtp.user, pass: smtp.pass },
      });
      const info = await transporter.sendMail({
        from: fromAddress,
        to: target.to,
        cc: finalCc,
        subject: target.subject,
        text: target.bodyText,
        html: target.bodyHtml,
        attachments: attachments.map((a) => ({
          filename: a.filename,
          content: Buffer.from(a.content),
          contentType: a.contentType,
          contentDisposition: "attachment" as const,
        })),
      });
      deliveryStatus = "sent_smtp";
      messageId = info.messageId;
    } catch (err) {
      deliveryStatus = "failed";
      errorMsg = err instanceof Error ? err.message : "SMTP resend failed";
    }
  }

  let updated!: EmailLog;
  await mutateDb((draft) => {
    const row = draft.emailLogs.find((e) => e.id === emailLogId);
    if (row) {
      row.cc = finalCc;
      row.deliveryStatus = deliveryStatus;
      row.error = errorMsg;
      row.messageId = messageId;
      updated = row;
    }
  });

  if (deliveryStatus === "failed") {
    throw new Error(errorMsg || "Failed to send email via SMTP.");
  }

  return updated;
}

function buildOrdersTableHtml(orders: LunchOrder[]): string {
  const rows = orders
    .map(
      (o) => `
      <tr>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-weight:600;color:#1e242b;">${o.dayName} (${formatSlashDate(o.date)})</td>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;color:#2c438a;font-weight:600;">${o.vendorName}</td>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;color:#3e464d;">${o.mealName}</td>
      </tr>`
    )
    .join("");

  return `
    <table style="width:100%;border-collapse:collapse;font-size:14px;margin-top:14px;">
      <thead>
        <tr style="background:#f0f4fb;text-align:left;">
          <th style="padding:10px 12px;border-bottom:2px solid #2c438a;color:#1b2a5a;">Day</th>
          <th style="padding:10px 12px;border-bottom:2px solid #2c438a;color:#1b2a5a;">Vendor</th>
          <th style="padding:10px 12px;border-bottom:2px solid #2c438a;color:#1b2a5a;">Selected Meal</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

export async function sendAdminOrderNotification(
  adminEmail: string,
  staffName: string,
  staffEmail: string,
  department: string,
  weekLabel: string,
  orders: LunchOrder[]
): Promise<EmailLog> {
  const subject = `[HEOSL Lunch] New Weekly Booking — ${staffName} (${orders.length} day${orders.length > 1 ? "s" : ""})`;
  const lines = orders.map(
    (o) => `- ${o.dayName} (${formatSlashDate(o.date)}): [${o.vendorName}] ${o.mealName}`
  );
  const bodyText = [
    `New weekly lunch booking submitted on HEOSL Smart Lunch Portal.`,
    ``,
    `Staff: ${staffName} (${staffEmail})`,
    `Department: ${department}`,
    `Week: ${weekLabel}`,
    `Submitted At: ${new Date().toLocaleString()}`,
    ``,
    `Selected Meals:`,
    ...lines,
    ``,
    `This order has also been recorded automatically in the live Admin Excel Grid.`,
  ].join("\n");

  const bodyHtml = `
    <div style="font-family:Segoe UI,Arial,sans-serif;max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #cbd5e1;border-radius:10px;overflow:hidden;">
      <div style="background:#2c438a;color:#ffffff;padding:20px 24px;">
        <h2 style="margin:0;font-size:18px;">New Weekly Lunch Booking</h2>
        <p style="margin:4px 0 0;font-size:13px;opacity:0.9;">HEOSL Smart Lunch Portal • ${weekLabel}</p>
      </div>
      <div style="padding:20px 24px;">
        <p style="margin:0 0 8px;color:#0f172a;"><strong>${staffName}</strong> (${staffEmail}) — <em>${department}</em></p>
        <p style="margin:0;font-size:13px;color:#475569;">Submitted on ${new Date().toLocaleString()} • Automatically logged to Admin Orders Grid</p>
        ${buildOrdersTableHtml(orders)}
      </div>
    </div>
  `;

  const allAdmins = getAdminNotificationRecipients();
  const primaryTo = allAdmins.length > 0 ? allAdmins.join(", ") : adminEmail;

  return sendAndLogEmail({
    to: primaryTo,
    subject,
    type: "admin_notification",
    bodyText,
    bodyHtml,
  });
}

export async function sendUserReceiptEmail(
  staffName: string,
  staffEmail: string,
  weekLabel: string,
  orders: LunchOrder[]
): Promise<EmailLog> {
  const subject = `Your HEOSL Weekly Meal Pass (${weekLabel})`;
  const lines = orders.map(
    (o) => `- ${o.dayName} (${formatSlashDate(o.date)}): [${o.vendorName}] ${o.mealName}`
  );
  const bodyText = [
    `Hi ${staffName},`,
    ``,
    `Here is your confirmed HEOSL Weekly Lunch Meal Pass for ${weekLabel}:`,
    ...lines,
    ``,
    `Need to change or cancel a meal before the 8:30 AM meal-morning cutoff (booking window: 4:00 PM prior evening – 8:30 AM morning)? Open the Lunch Portal anytime or ask the built-in AI Assistant.`,
  ].join("\n");

  const bodyHtml = `
    <div style="font-family:Segoe UI,Arial,sans-serif;max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #cbd5e1;border-radius:10px;overflow:hidden;">
      <div style="background:#2c438a;color:#ffffff;padding:20px 24px;">
        <h2 style="margin:0;font-size:18px;">Your HEOSL Weekly Meal Pass</h2>
        <p style="margin:4px 0 0;font-size:13px;opacity:0.9;">${weekLabel}</p>
      </div>
      <div style="padding:20px 24px;">
        <p style="margin:0 0 10px;color:#0f172a;">Hi <strong>${staffName}</strong>, your weekly lunch selections are confirmed:</p>
        ${buildOrdersTableHtml(orders)}
        <p style="margin:18px 0 0;font-size:12px;color:#64748b;">Reminder: Booking runs from 4:00 PM the evening before until 8:30 AM on the meal morning.</p>
      </div>
    </div>
  `;

  return sendAndLogEmail({
    to: staffEmail,
    subject,
    type: "user_receipt",
    bodyText,
    bodyHtml,
  });
}

export async function sendTicketEscalationEmail(
  adminEmail: string,
  ticket: SupportTicket
): Promise<EmailLog> {
  const subject = `[Lunch Ticket ${ticket.id}] ${ticket.issueType} — ${ticket.staffName} (${ticket.priority})`;
  const bodyText = [
    `HEOSL Lunch AI Support has escalated a staff complaint for your attention.`,
    ``,
    `Ticket ID: ${ticket.id}`,
    `Priority: ${ticket.priority}`,
    `Issue Type: ${ticket.issueType}`,
    `Staff Member: ${ticket.staffName} (${ticket.staffEmail}) — ${ticket.department}`,
    ticket.dayDate ? `Affected Date: ${formatSlashDate(ticket.dayDate)}` : "",
    ticket.vendorName ? `Vendor: ${ticket.vendorName}` : "",
    ticket.orderId ? `Order Ref: ${ticket.orderId}` : "",
    ``,
    `Summary: ${ticket.summary}`,
    `Details: ${ticket.description}`,
    ``,
    `Please reply directly to ${ticket.staffEmail} or manage this ticket inside the /admin dashboard.`,
  ]
    .filter(Boolean)
    .join("\n");

  const bodyHtml = `
    <div style="font-family:Segoe UI,Arial,sans-serif;max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #fecaca;border-radius:10px;overflow:hidden;">
      <div style="background:#b91c1c;color:#ffffff;padding:18px 24px;">
        <h2 style="margin:0;font-size:17px;">Escalated Lunch Support Ticket • ${ticket.id}</h2>
        <p style="margin:4px 0 0;font-size:13px;opacity:0.92;">${ticket.issueType} • Priority: ${ticket.priority}</p>
      </div>
      <div style="padding:20px 24px;color:#0f172a;font-size:14px;">
        <p style="margin:0 0 6px;"><strong>Staff:</strong> ${ticket.staffName} (${ticket.staffEmail}) — ${ticket.department}</p>
        ${ticket.dayDate ? `<p style="margin:0 0 6px;"><strong>Date:</strong> ${formatSlashDate(ticket.dayDate)}</p>` : ""}
        ${ticket.vendorName ? `<p style="margin:0 0 6px;"><strong>Vendor:</strong> ${ticket.vendorName}</p>` : ""}
        ${ticket.orderId ? `<p style="margin:0 0 6px;"><strong>Order ID:</strong> ${ticket.orderId}</p>` : ""}
        <div style="margin-top:14px;padding:14px;background:#f8fafc;border-left:4px solid #b91c1c;border-radius:4px;">
          <div style="font-weight:700;margin-bottom:6px;">${ticket.summary}</div>
          <div style="color:#334155;white-space:pre-line;">${ticket.description}</div>
        </div>
      </div>
    </div>
  `;

  const allAdmins = getAdminNotificationRecipients();
  const primaryTo = allAdmins.length > 0 ? allAdmins.join(", ") : adminEmail;

  return sendAndLogEmail({
    to: primaryTo,
    cc: ticket.staffEmail,
    subject,
    type: "ticket_escalation",
    bodyText,
    bodyHtml,
  });
}

export async function sendCutoffSummaryEmail(
  adminEmail: string,
  targetDate: string,
  orders: LunchOrder[]
): Promise<EmailLog> {
  const activeOrders = orders.filter((o) => o.status !== "Cancelled");
  const byVendor = new Map<string, Map<string, number>>();

  for (const o of activeOrders) {
    if (!byVendor.has(o.vendorName)) {
      byVendor.set(o.vendorName, new Map());
    }
    const mealCounts = byVendor.get(o.vendorName)!;
    mealCounts.set(o.mealName, (mealCounts.get(o.mealName) || 0) + 1);
  }

  const lines: string[] = [
    `HEOSL Daily Kitchen Headcount Summary for ${formatSlashDate(targetDate)}`,
    `Total Active Orders: ${activeOrders.length}`,
    ``,
  ];

  let sectionsHtml = "";
  for (const [vendor, meals] of byVendor.entries()) {
    const vendorTotal = Array.from(meals.values()).reduce((a, b) => a + b, 0);
    lines.push(`${vendor} (${vendorTotal} orders):`);
    let itemsHtml = "";
    for (const [mealName, count] of meals.entries()) {
      lines.push(`  • ${count}x ${mealName}`);
      itemsHtml += `<li style="margin:4px 0;"><strong>${count}x</strong> ${mealName}</li>`;
    }
    lines.push("");
    sectionsHtml += `
      <div style="margin-bottom:14px;padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
        <div style="font-weight:700;color:#2c438a;margin-bottom:6px;">${vendor} — ${vendorTotal} order${vendorTotal !== 1 ? "s" : ""}</div>
        <ul style="margin:0;padding-left:18px;color:#334155;font-size:13px;">${itemsHtml}</ul>
      </div>
    `;
  }

  const subject = `[HEOSL Kitchen Headcount] ${formatSlashDate(targetDate)} — ${activeOrders.length} Total Orders`;
  const bodyHtml = `
    <div style="font-family:Segoe UI,Arial,sans-serif;max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #cbd5e1;border-radius:10px;overflow:hidden;">
      <div style="background:#2c438a;color:#ffffff;padding:18px 24px;">
        <h2 style="margin:0;font-size:18px;">Daily Kitchen Headcount Summary</h2>
        <p style="margin:4px 0 0;font-size:13px;opacity:0.9;">For ${formatSlashDate(targetDate)} • ${activeOrders.length} active orders</p>
      </div>
      <div style="padding:20px 24px;">
        ${sectionsHtml || "<p>No active orders for this date.</p>"}
      </div>
    </div>
  `;

  return sendAndLogEmail({
    to: adminEmail,
    subject,
    type: "cutoff_summary",
    bodyText: lines.join("\n"),
    bodyHtml,
  });
}

/**
 * Generates a privacy-safe Excel workbook (.xlsx) for a single vendor sorted
 * strictly Monday -> Tuesday -> Wednesday -> Thursday -> Friday with clear
 * day demarcations, containing ONLY:
 * Name | Day | Date | Vendor | Selected Meal (NO staff emails!)
 * and automatically dispatches it to the vendor's kitchen email address.
 */
export async function sendVendorOrderExcelEmail(
  vendor: Vendor,
  adminEmail: string,
  dateScopeLabel: string,
  orders: LunchOrder[],
  isUpdateSupplement = false
): Promise<{ emailLog: EmailLog; filename: string; orderCount: number }> {
  const groups = groupOrdersMonToFri(orders);
  const totalCount = groups.reduce((acc, g) => acc + g.orders.length, 0);

  const wb = buildDemarcatedVendorWorkbook(
    vendor.name,
    orders,
    isUpdateSupplement
  );
  const rawXlsx = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  const xlsxBuffer = Buffer.from(rawXlsx);
  const safeVendorSlug = vendor.name.replace(/[^A-Z0-9]+/gi, "-");
  const safeDateSlug = dateScopeLabel.replace(/[^A-Z0-9-]+/gi, "_");
  const suffix = isUpdateSupplement ? "-UPDATE" : "";
  const filename = `HEOSL-${safeVendorSlug}-Orders-${safeDateSlug}${suffix}.xlsx`;

  const subject = `HEOSL Lunch Orders${
    isUpdateSupplement ? " (NEW UPDATE)" : ""
  } — ${vendor.name} (${dateScopeLabel}) • ${totalCount} Order${
    totalCount === 1 ? "" : "s"
  }`;

  const lines: string[] = [
    `Dear ${vendor.name} Kitchen Team,`,
    ``,
    `Please find attached the HEOSL Lunch Order Excel Sheet (${filename}) for ${dateScopeLabel}${
      isUpdateSupplement
        ? " containing newly added / updated orders since our last dispatch"
        : ""
    }.`,
    `Total Orders: ${totalCount} (Sorted & Demarcated Monday – Friday)`,
    ``,
  ];

  let sectionsHtml = "";
  for (const group of groups) {
    lines.push(
      `=== ${group.dayName.toUpperCase()} — ${formatSlashDate(group.date)} (${
        group.orders.length
      } order${group.orders.length === 1 ? "" : "s"}) ===`
    );
    let rowsHtml = "";
    group.orders.forEach((o, i) => {
      lines.push(
        `  ${i + 1}. ${o.staffName} | ${o.dayName} | ${formatSlashDate(
          o.date
        )} | ${o.vendorName} | ${o.mealName}`
      );
      rowsHtml += `
      <tr>
        <td style="padding:7px 10px;border-bottom:1px solid #e2e8f0;color:#64748b;">${i + 1}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #e2e8f0;font-weight:600;color:#1e242b;">${o.staffName}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #e2e8f0;color:#3e464d;">${o.dayName}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #e2e8f0;color:#3e464d;">${formatSlashDate(o.date)}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #e2e8f0;color:#2c438a;font-weight:600;">${o.vendorName}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #e2e8f0;color:#1e242b;">${o.mealName}</td>
      </tr>`;
    });
    lines.push("");

    sectionsHtml += `
      <div style="margin-bottom:18px;border:1px solid #cbd5e1;border-radius:8px;overflow:hidden;">
        <div style="background:#dde6f6;padding:8px 12px;font-weight:700;color:#1b2a5a;font-size:13px;">
          ${group.dayName.toUpperCase()} — ${formatSlashDate(group.date)} (${group.orders.length} order${group.orders.length === 1 ? "" : "s"})
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:12px;">
          <thead>
            <tr style="background:#f8fafc;text-align:left;">
              <th style="padding:6px 10px;border-bottom:1px solid #cbd5e1;color:#475569;">#</th>
              <th style="padding:6px 10px;border-bottom:1px solid #cbd5e1;color:#475569;">Name</th>
              <th style="padding:6px 10px;border-bottom:1px solid #cbd5e1;color:#475569;">Day</th>
              <th style="padding:6px 10px;border-bottom:1px solid #cbd5e1;color:#475569;">Date</th>
              <th style="padding:6px 10px;border-bottom:1px solid #cbd5e1;color:#475569;">Vendor</th>
              <th style="padding:6px 10px;border-bottom:1px solid #cbd5e1;color:#475569;">Selected Meal</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  }

  lines.push(
    `Note: Staff email addresses are excluded for privacy. Contact ${adminEmail} for any clarifications.`
  );

  const bodyHtml = `
    <div style="font-family:Segoe UI,Arial,sans-serif;max-width:740px;margin:0 auto;background:#ffffff;border:1px solid #cbd5e1;border-radius:10px;overflow:hidden;">
      <div style="background:#2c438a;color:#ffffff;padding:18px 24px;">
        <h2 style="margin:0;font-size:18px;">HEOSL Lunch Orders${isUpdateSupplement ? " (NEW UPDATE)" : ""} — ${vendor.name}</h2>
        <p style="margin:4px 0 0;font-size:13px;opacity:0.9;">${dateScopeLabel} • ${totalCount} Order${totalCount === 1 ? "" : "s"} (Demarcated Mon – Fri) • Excel Attached (${filename})</p>
      </div>
      <div style="padding:20px 24px;">
        <div style="margin-bottom:14px;padding:10px 14px;background:#f0f4fb;border:1px solid #c0d1ee;border-radius:8px;font-size:12px;color:#1b2a5a;">
          <strong>Excel File Attached:</strong> <code>${filename}</code> — Sorted &amp; demarcated Monday to Friday (Name, Day, Date, Vendor, Selected Meal).
        </div>
        ${sectionsHtml}
      </div>
    </div>
  `;

  const allAdmins = getAdminNotificationRecipients();
  const ccAdmins = allAdmins.length > 0 ? allAdmins.join(", ") : adminEmail;

  const emailLog = await sendAndLogEmail({
    to: vendor.email,
    cc: ccAdmins,
    subject,
    type: "vendor_dispatch",
    bodyText: lines.join("\n"),
    bodyHtml,
    attachments: [
      {
        filename,
        content: xlsxBuffer,
        contentType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
    ],
  });

  return { emailLog, filename, orderCount: totalCount };
}
