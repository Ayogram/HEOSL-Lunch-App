import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { evaluateVendorCutoff } from "@/lib/dates";
import { mutateDb, syncDbFromCloud } from "@/lib/db";
import {
  sendAdminOrderNotification,
  sendUserReceiptEmail,
} from "@/lib/email";
import { LunchOrder, OrderStatus } from "@/lib/types";

export async function GET(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const scope = searchParams.get("scope");
  const weekStart = searchParams.get("weekStart");

  const db = await syncDbFromCloud();
  let orders = db.orders;

  if (scope !== "all" || user.role !== "admin") {
    orders = orders.filter(
      (o) => o.staffEmail.toLowerCase() === user.email.toLowerCase()
    );
  }
  if (weekStart) {
    orders = orders.filter((o) => o.weekStart === weekStart);
  }

  return NextResponse.json({ orders });
}

export async function POST(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }

  try {
    const body = (await request.json()) as {
      weekStart: string;
      selections: Array<{
        date: string;
        mealId: string;
        notes?: string;
      }>;
      emailCopyToSelf?: boolean;
    };

    if (!body.weekStart || !Array.isArray(body.selections) || body.selections.length === 0) {
      return NextResponse.json(
        { error: "Please select at least one office day and one meal before submitting." },
        { status: 400 }
      );
    }

    // Enforce Single-Meal-Per-Day guard at API level as well
    const seenDates = new Set<string>();
    for (const sel of body.selections) {
      if (seenDates.has(sel.date)) {
        return NextResponse.json(
          { error: `Duplicate meal selection detected for ${sel.date}. Only one meal per office day is permitted.` },
          { status: 400 }
        );
      }
      seenDates.add(sel.date);
    }

    const dbSnapshot = await syncDbFromCloud();
    const weekMenu = dbSnapshot.weeklyMenus.find(
      (w) => w.weekStart === body.weekStart
    );
    if (!weekMenu) {
      return NextResponse.json(
        { error: "Selected weekly menu could not be found." },
        { status: 404 }
      );
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const bookingGroupId = `HEOSL-${Date.now().toString(36).toUpperCase()}`;
    const preparedOrders: LunchOrder[] = [];

    for (const sel of body.selections) {
      const dayMenu = weekMenu.days.find((d) => d.date === sel.date);
      if (!dayMenu) {
        return NextResponse.json(
          { error: `Invalid date ${sel.date} for this workweek.` },
          { status: 400 }
        );
      }
      const meal = dayMenu.meals.find((m) => m.id === sel.mealId && m.available);
      if (!meal) {
        return NextResponse.json(
          { error: `Selected meal on ${dayMenu.dayName} is no longer available.` },
          { status: 400 }
        );
      }
      const vendor = dbSnapshot.vendors.find((v) => v.id === meal.vendorId);
      if (!vendor) {
        return NextResponse.json(
          { error: `Vendor not found for ${meal.name}.` },
          { status: 400 }
        );
      }

      const cutoff = evaluateVendorCutoff(
        dayMenu.date,
        vendor,
        dbSnapshot.settings.cutoffMode,
        dbSnapshot.settings.cutoffEnforcementEnabled,
        now
      );
      if (cutoff.locked) {
        return NextResponse.json(
          {
            error: `${vendor.name} is closed for ${dayMenu.dayName} (${cutoff.reason}). Please choose an open kitchen or another day.`,
          },
          { status: 400 }
        );
      }

      preparedOrders.push({
        id: `ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        bookingGroupId,
        weekStart: body.weekStart,
        date: dayMenu.date,
        dayName: dayMenu.dayName,
        staffId: user.id,
        staffName: user.name,
        staffEmail: user.email,
        department: user.department,
        vendorId: vendor.id,
        vendorName: vendor.name,
        mealId: meal.id,
        mealName: meal.name,
        proteinTag: meal.proteinTag,
        status: "Confirmed",
        notes: sel.notes?.trim() || undefined,
        submittedAt: nowIso,
        updatedAt: nowIso,
      });
    }

    let instantAlertsEnabled = true;
    let adminEmail = "olivia.ibelo@heosl.com";

    await mutateDb((db) => {
      instantAlertsEnabled = db.settings.instantEmailAlerts;
      adminEmail = db.settings.adminEmail;

      // Replace any previous non-locked booking for the same staff + same dates
      for (const order of preparedOrders) {
        db.orders = db.orders.filter(
          (existing) =>
            !(
              existing.staffEmail.toLowerCase() === user.email.toLowerCase() &&
              existing.date === order.date &&
              existing.status !== "Cancelled"
            )
        );
        db.orders.unshift(order);
      }
    });

    // Sort chronologically Mon->Fri for clean receipt & email display
    const sortedForReceipt = [...preparedOrders].sort((a, b) =>
      a.date.localeCompare(b.date)
    );

    let adminNotified = false;
    if (instantAlertsEnabled) {
      await sendAdminOrderNotification(
        adminEmail,
        user.name,
        user.email,
        user.department,
        weekMenu.label,
        sortedForReceipt
      );
      adminNotified = true;
    }

    let userReceiptSent = false;
    if (body.emailCopyToSelf) {
      await sendUserReceiptEmail(
        user.name,
        user.email,
        weekMenu.label,
        sortedForReceipt
      );
      userReceiptSent = true;
    }

    return NextResponse.json({
      ok: true,
      bookingGroupId,
      weekLabel: weekMenu.label,
      orders: sortedForReceipt,
      adminNotified,
      adminEmail,
      userReceiptSent,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to submit orders" },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }

  try {
    const body = (await request.json()) as {
      action: "update_status" | "cancel_own" | "email_receipt";
      orderId?: string;
      status?: OrderStatus;
      weekStart?: string;
    };

    if (body.action === "email_receipt") {
      const db = await syncDbFromCloud();
      const targetOrders = db.orders
        .filter(
          (o) =>
            o.staffEmail.toLowerCase() === user.email.toLowerCase() &&
            (!body.weekStart || o.weekStart === body.weekStart) &&
            o.status !== "Cancelled"
        )
        .sort((a, b) => a.date.localeCompare(b.date));

      if (targetOrders.length === 0) {
        return NextResponse.json(
          { error: "No active orders found to email." },
          { status: 400 }
        );
      }

      const menu = db.weeklyMenus.find(
        (w) => w.weekStart === targetOrders[0].weekStart
      );
      const log = await sendUserReceiptEmail(
        user.name,
        user.email,
        menu?.label || targetOrders[0].weekStart,
        targetOrders
      );
      return NextResponse.json({ ok: true, emailLog: log });
    }

    if (body.action === "cancel_own" && body.orderId) {
      const db = await syncDbFromCloud();
      const order = db.orders.find((o) => o.id === body.orderId);
      if (!order) {
        return NextResponse.json({ error: "Order not found." }, { status: 404 });
      }
      if (
        order.staffEmail.toLowerCase() !== user.email.toLowerCase() &&
        user.role !== "admin"
      ) {
        return NextResponse.json({ error: "Not authorized." }, { status: 403 });
      }
      const vendor = db.vendors.find((v) => v.id === order.vendorId);
      if (vendor && user.role !== "admin") {
        const cutoff = evaluateVendorCutoff(
          order.date,
          vendor,
          db.settings.cutoffMode,
          db.settings.cutoffEnforcementEnabled
        );
        if (cutoff.locked) {
          return NextResponse.json(
            {
              error: `Cutoff has already passed (${cutoff.deadlineLabel}). Please use the AI Support widget to escalate a late cancellation request to ${db.settings.adminEmail}.`,
            },
            { status: 400 }
          );
        }
      }

      await mutateDb((draft) => {
        const target = draft.orders.find((o) => o.id === body.orderId);
        if (target) {
          target.status = "Cancelled";
          target.updatedAt = new Date().toISOString();
        }
      });
      return NextResponse.json({ ok: true });
    }

    if (body.action === "update_status" && body.orderId && body.status) {
      if (user.role !== "admin") {
        return NextResponse.json({ error: "Admin access required." }, { status: 403 });
      }
      await mutateDb((draft) => {
        const target = draft.orders.find((o) => o.id === body.orderId);
        if (target) {
          target.status = body.status!;
          target.updatedAt = new Date().toISOString();
        }
      });
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update order" },
      { status: 500 }
    );
  }
}
