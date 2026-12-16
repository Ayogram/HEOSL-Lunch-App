import { NextRequest, NextResponse } from "next/server";
import {
  ChatTurn,
  createEscalationTicket,
  runLunchSupportAgent,
} from "@/lib/ai-agent";
import { getSessionUser } from "@/lib/auth";
import { mutateDb, syncDbFromCloud } from "@/lib/db";
import { TicketPriority, TicketStatus } from "@/lib/types";

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }
  const db = await syncDbFromCloud();
  const tickets =
    user.role === "admin"
      ? db.tickets
      : db.tickets.filter(
          (t) => t.staffEmail.toLowerCase() === user.email.toLowerCase()
        );
  return NextResponse.json({ tickets });
}

export async function POST(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json(
      { error: "Please sign in with your company email to use AI Support." },
      { status: 401 }
    );
  }

  try {
    const body = (await request.json()) as {
      mode?: "chat" | "ticket";
      messages?: ChatTurn[];
      issueType?: string;
      priority?: TicketPriority;
      summary?: string;
      description?: string;
      dayDate?: string;
      vendorName?: string;
      orderId?: string;
    };

    if (body.mode === "ticket") {
      if (!body.summary?.trim() || !body.description?.trim()) {
        return NextResponse.json(
          { error: "Please provide both a short summary and complaint details." },
          { status: 400 }
        );
      }

      const ticket = await createEscalationTicket({
        user,
        issueType: body.issueType || "Lunch Complaint",
        priority: body.priority || "High",
        summary: body.summary.trim(),
        description: body.description.trim(),
        dayDate: body.dayDate,
        vendorName: body.vendorName,
        orderId: body.orderId,
      });

      const db = await syncDbFromCloud();
      return NextResponse.json({
        ok: true,
        ticket,
        adminEmail: db.settings.adminEmail,
      });
    }

    const messages = body.messages || [];
    if (messages.length === 0) {
      return NextResponse.json(
        { error: "Message is required." },
        { status: 400 }
      );
    }

    const result = await runLunchSupportAgent(user, messages);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Support agent error" },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const user = await getSessionUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  try {
    const body = (await request.json()) as {
      ticketId: string;
      status?: TicketStatus;
      adminNotes?: string;
    };
    if (!body.ticketId) {
      return NextResponse.json({ error: "ticketId is required" }, { status: 400 });
    }

    await mutateDb((db) => {
      const target = db.tickets.find((t) => t.id === body.ticketId);
      if (target) {
        if (body.status) target.status = body.status;
        if (body.adminNotes !== undefined) target.adminNotes = body.adminNotes;
        target.updatedAt = new Date().toISOString();
      }
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update ticket" },
      { status: 500 }
    );
  }
}
