import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import {
  formatSlashDate,
  formatTime12h,
  getActiveWeekStart,
  toLocalDateString,
} from "@/lib/dates";
import {
  formatNameFromEmail,
  isCloudDbConfigured,
  mutateDb,
  readDb,
  syncDbFromCloud,
} from "@/lib/db";
import {
  getEffectiveSmtpConfig,
  resendEmailLogToLiveInbox,
  sendAndLogEmail,
  sendCutoffSummaryEmail,
  sendVendorOrderExcelEmail,
} from "@/lib/email";
import { CutoffMode, UserRole } from "@/lib/types";

export async function GET() {
  const user = await getSessionUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json(
      { error: "Administrator access required (olivia.ibelo@heosl.com)." },
      { status: 403 }
    );
  }

  const db = await syncDbFromCloud();
  const effectiveSmtp = getEffectiveSmtpConfig();
  const safeSettings = {
    ...db.settings,
    smtp: undefined,
  };
  const lightEmailLogs = db.emailLogs
    .filter((e) => e.type !== "user_receipt" && e.type !== "otp")
    .map((e) => ({
      ...e,
      attachmentBase64: undefined,
    }));

  return NextResponse.json({
    settings: safeSettings,
    smtpStatus: {
      configured: Boolean(effectiveSmtp || process.env.RESEND_API_KEY),
      host: db.settings.smtp?.host || process.env.SMTP_HOST || "smtp.office365.com",
      port: db.settings.smtp?.port || Number(process.env.SMTP_PORT || 587),
      secure: Boolean(
        db.settings.smtp?.secure ?? process.env.SMTP_SECURE === "true"
      ),
      user: db.settings.smtp?.user || process.env.SMTP_USER || "",
      from: db.settings.smtp?.from || process.env.SMTP_FROM || "",
      alwaysCopyInboxEmail:
        db.settings.smtp?.alwaysCopyInboxEmail || db.settings.adminEmail || "",
      hasPassword: Boolean(db.settings.smtp?.pass || process.env.SMTP_PASS),
    },
    activeWeekStart: getActiveWeekStart(),
    storageStatus: {
      isVercel: Boolean(process.env.VERCEL),
      cloudDbConfigured: isCloudDbConfigured(),
    },
    staff: db.staff,
    vendors: [...db.vendors].sort((a, b) => a.sortOrder - b.sortOrder),
    weeklyMenus: [...db.weeklyMenus].sort((a, b) =>
      a.weekStart.localeCompare(b.weekStart)
    ),
    orders: db.orders,
    tickets: db.tickets,
    emailLogs: lightEmailLogs,
    adminReadState: db.adminReadState || {
      lastSeenOrdersAt: new Date(0).toISOString(),
      readTicketIds: [],
      readEmailIds: [],
    },
    integrations: {
      smtpConfigured: Boolean(effectiveSmtp),
      resendConfigured: Boolean(process.env.RESEND_API_KEY),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    },
  });
}

export async function PATCH(request: NextRequest) {
  const user = await getSessionUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  try {
    const body = (await request.json()) as {
      action:
        | "update_settings"
        | "add_staff"
        | "bulk_add_staff"
        | "toggle_staff"
        | "update_staff_role"
        | "toggle_admin_mail"
        | "add_extra_admin_email"
        | "remove_extra_admin_email"
        | "remove_staff"
        | "upsert_vendor"
        | "toggle_vendor"
        | "send_cutoff_summary"
        | "send_vendor_orders"
        | "save_smtp"
        | "resend_email"
        | "mark_read";
      readCategory?: "orders" | "tickets" | "emails";
      readIds?: string[];
      smtp?: {
        host: string;
        port: number;
        secure: boolean;
        user: string;
        pass?: string;
        from?: string;
        alwaysCopyInboxEmail?: string;
        sendTest?: boolean;
      };
      emailLogId?: string;
      settings?: {
        instantEmailAlerts?: boolean;
        allowDomainWildcard?: boolean;
        allowedDomain?: string;
        adminEmail?: string;
        cutoffMode?: CutoffMode;
        cutoffEnforcementEnabled?: boolean;
        requireOtpLogin?: boolean;
        portalTitle?: string;
      };
      staff?: {
        id?: string;
        email?: string;
        name?: string;
        department?: string;
        role?: UserRole;
      };
      staffList?: Array<{
        email: string;
        name?: string;
        department?: string;
        role?: UserRole;
      }>;
      vendor?: {
        id?: string;
        name?: string;
        email?: string;
        cutoffHour?: number;
        cutoffMinute?: number;
        description?: string;
        accentColor?: string;
      };
      vendorId?: string;
      targetDate?: string;
      onlyUnsent?: boolean;
      extraEmail?: string;
    };

    if (body.action === "send_cutoff_summary") {
      const db = readDb();
      const targetDate = body.targetDate || toLocalDateString(new Date());
      const ordersForDay = db.orders.filter((o) => o.date === targetDate);
      const emailLog = await sendCutoffSummaryEmail(
        db.settings.adminEmail,
        targetDate,
        ordersForDay
      );
      return NextResponse.json({ ok: true, emailLog });
    }

    if (body.action === "save_smtp" && body.smtp) {
      const cfg = body.smtp;
      await mutateDb((draft) => {
        const existingPass = draft.settings.smtp?.pass || "";
        draft.settings.smtp = {
          host: (cfg.host || "").trim(),
          port: Number(cfg.port || 587),
          secure: Boolean(cfg.secure),
          user: (cfg.user || "").trim(),
          pass: cfg.pass && cfg.pass.trim() ? cfg.pass.trim() : existingPass,
          from:
            cfg.from?.trim() ||
            `HEOSL Smart Lunch <${(cfg.user || "").trim()}>`,
          alwaysCopyInboxEmail:
            cfg.alwaysCopyInboxEmail?.trim() || draft.settings.adminEmail,
        };
      });

      if (cfg.sendTest) {
        const refreshed = readDb();
        const target =
          refreshed.settings.smtp?.alwaysCopyInboxEmail ||
          refreshed.settings.smtp?.user ||
          refreshed.settings.adminEmail;
        const testLog = await sendAndLogEmail({
          to: target,
          subject: "[HEOSL Smart Lunch] Live Inbox Connection Verified ✓",
          type: "admin_notification",
          bodyText: `Your HEOSL Smart Lunch Portal is now connected to live SMTP delivery (${refreshed.settings.smtp?.host}). Every booking notification, vendor Excel dispatch, and AI support ticket will deliver straight to your normal inbox and correlate with the Email Outbox Log.`,
          bodyHtml: `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #cbd5e1;border-radius:10px;overflow:hidden;"><div style="background:#2c438a;color:#fff;padding:18px 24px;"><h2 style="margin:0;font-size:18px;">Live Inbox Delivery Connected ✓</h2></div><div style="padding:20px 24px;font-size:14px;color:#1e242b;"><p>Your <strong>HEOSL Smart Lunch Portal</strong> is now actively delivering emails via <strong>${refreshed.settings.smtp?.host}</strong>.</p><p>All vendor Excel order sheets, staff booking notifications, and escalated tickets will now appear in your normal inbox and correlate directly with the Admin Email Outbox Log.</p></div></div>`,
        });

        if (testLog.deliveryStatus === "failed") {
          return NextResponse.json(
            {
              error: `Saved settings, but live SMTP test failed: ${testLog.error}. Check host, port, and App Password.`,
              emailLog: testLog,
            },
            { status: 400 }
          );
        }
        return NextResponse.json({
          ok: true,
          tested: true,
          emailLog: testLog,
        });
      }

      return NextResponse.json({ ok: true });
    }

    if (body.action === "resend_email" && body.emailLogId) {
      try {
        const updated = await resendEmailLogToLiveInbox(body.emailLogId);
        return NextResponse.json({ ok: true, emailLog: updated });
      } catch (err) {
        return NextResponse.json(
          {
            error:
              err instanceof Error ? err.message : "Failed to resend email",
          },
          { status: 400 }
        );
      }
    }

    if (body.action === "send_vendor_orders") {
      const db = readDb();
      const dateFilter = body.targetDate || "ALL";
      const onlyUnsent = Boolean(body.onlyUnsent);
      const currentWeek = getActiveWeekStart();
      const dateLabel =
        dateFilter === "ALL"
          ? "Mon-Fri Week"
          : formatSlashDate(dateFilter);

      const activeOrders = db.orders.filter(
        (o) =>
          o.status !== "Cancelled" &&
          (dateFilter === "ALL"
            ? o.weekStart >= currentWeek
            : o.date === dateFilter) &&
          (!onlyUnsent || !o.sentToVendorAt)
      );

      const targetVendors = body.vendorId
        ? db.vendors.filter((v) => v.id === body.vendorId)
        : db.vendors.filter((v) => v.active);

      const dispatched: Array<{
        vendorName: string;
        vendorEmail: string;
        orderCount: number;
        filename: string;
      }> = [];
      const dispatchedOrderIds: string[] = [];

      for (const vendor of targetVendors) {
        const vendorOrders = activeOrders.filter(
          (o) => o.vendorId === vendor.id || o.vendorName === vendor.name
        );
        if (vendorOrders.length === 0) continue;
        if (!vendor.email || !vendor.email.includes("@")) continue;

        const res = await sendVendorOrderExcelEmail(
          vendor,
          db.settings.adminEmail,
          dateLabel,
          vendorOrders,
          onlyUnsent
        );
        dispatched.push({
          vendorName: vendor.name,
          vendorEmail: vendor.email,
          orderCount: res.orderCount,
          filename: res.filename,
        });
        for (const o of vendorOrders) {
          dispatchedOrderIds.push(o.id);
        }
      }

      if (dispatched.length === 0) {
        return NextResponse.json(
          {
            error: onlyUnsent
              ? "All matching orders have already been sent to their vendors!"
              : "No active orders found for the selected vendor/date to dispatch.",
          },
          { status: 400 }
        );
      }

      // Stamp every dispatched order with sentToVendorAt so unsent reminders clear
      const nowIso = new Date().toISOString();
      await mutateDb((draft) => {
        const idSet = new Set(dispatchedOrderIds);
        for (const ord of draft.orders) {
          if (idSet.has(ord.id)) {
            ord.sentToVendorAt = nowIso;
            ord.sentBatchLabel = dateLabel;
            ord.updatedAt = nowIso;
          }
        }
      });

      return NextResponse.json({
        ok: true,
        dispatched,
        dispatchedOrderCount: dispatchedOrderIds.length,
      });
    }

    await mutateDb((db) => {
      if (body.action === "update_settings" && body.settings) {
        const s = body.settings;
        if (typeof s.instantEmailAlerts === "boolean")
          db.settings.instantEmailAlerts = s.instantEmailAlerts;
        if (typeof s.allowDomainWildcard === "boolean")
          db.settings.allowDomainWildcard = s.allowDomainWildcard;
        if (typeof s.allowedDomain === "string" && s.allowedDomain.trim())
          db.settings.allowedDomain = s.allowedDomain.trim().replace(/^@/, "");
        if (typeof s.adminEmail === "string" && s.adminEmail.trim())
          db.settings.adminEmail = s.adminEmail.trim().toLowerCase();
        if (
          s.cutoffMode === "weekly_until_830am" ||
          s.cutoffMode === "window_4pm_to_830am" ||
          s.cutoffMode === "same_day" ||
          s.cutoffMode === "day_prior"
        )
          db.settings.cutoffMode = s.cutoffMode;
        if (typeof s.cutoffEnforcementEnabled === "boolean")
          db.settings.cutoffEnforcementEnabled = s.cutoffEnforcementEnabled;
        if (typeof s.requireOtpLogin === "boolean")
          db.settings.requireOtpLogin = s.requireOtpLogin;
        if (typeof s.portalTitle === "string" && s.portalTitle.trim())
          db.settings.portalTitle = s.portalTitle.trim();
      } else if (body.action === "add_staff" && body.staff?.email) {
        const email = body.staff.email.trim().toLowerCase();
        const existing = db.staff.find((s) => s.email.toLowerCase() === email);
        if (existing) {
          existing.active = true;
          if (body.staff.name) existing.name = body.staff.name.trim();
          if (body.staff.department)
            existing.department = body.staff.department.trim();
          if (body.staff.role) existing.role = body.staff.role;
        } else {
          db.staff.push({
            id: `staff-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            email,
            name: body.staff.name?.trim() || formatNameFromEmail(email),
            department: body.staff.department?.trim() || "HEOSL Staff",
            role: body.staff.role || "staff",
            active: true,
            createdAt: new Date().toISOString(),
          });
        }
      } else if (body.action === "bulk_add_staff" && Array.isArray(body.staffList)) {
        for (const item of body.staffList) {
          const email = (item.email || "").trim().toLowerCase();
          if (!email || !email.includes("@")) continue;
          const existing = db.staff.find((s) => s.email.toLowerCase() === email);
          if (existing) {
            existing.active = true;
            if (item.name?.trim()) existing.name = item.name.trim();
            if (item.department?.trim())
              existing.department = item.department.trim();
            if (
              item.role &&
              existing.email.toLowerCase() !==
                db.settings.adminEmail.toLowerCase()
            ) {
              existing.role = item.role;
            }
          } else {
            db.staff.push({
              id: `staff-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              email,
              name: item.name?.trim() || formatNameFromEmail(email),
              department: item.department?.trim() || "HEOSL Staff",
              role: item.role || "staff",
              active: true,
              createdAt: new Date().toISOString(),
            });
          }
        }
      } else if (body.action === "toggle_staff" && body.staff?.id) {
        const target = db.staff.find((s) => s.id === body.staff?.id);
        if (target && target.email.toLowerCase() !== db.settings.adminEmail.toLowerCase()) {
          target.active = !target.active;
        }
      } else if (body.action === "update_staff_role" && body.staff?.id && body.staff?.role) {
        const target = db.staff.find((s) => s.id === body.staff?.id);
        if (target && target.email.toLowerCase() !== db.settings.adminEmail.toLowerCase()) {
          target.role = body.staff.role;
          if (body.staff.role === "admin") {
            target.receiveAdminEmails = true;
          }
        }
      } else if (body.action === "toggle_admin_mail" && body.staff?.id) {
        const target = db.staff.find((s) => s.id === body.staff?.id);
        if (target && target.email.toLowerCase() !== db.settings.adminEmail.toLowerCase()) {
          target.receiveAdminEmails = target.receiveAdminEmails === false ? true : false;
        }
      } else if (body.action === "add_extra_admin_email" && body.extraEmail) {
        const clean = body.extraEmail.trim().toLowerCase();
        if (clean.includes("@")) {
          const current = db.settings.extraAdminEmails || [];
          if (!current.includes(clean) && clean !== db.settings.adminEmail.toLowerCase()) {
            db.settings.extraAdminEmails = [...current, clean];
          }
        }
      } else if (body.action === "remove_extra_admin_email" && body.extraEmail) {
        const clean = body.extraEmail.trim().toLowerCase();
        db.settings.extraAdminEmails = (db.settings.extraAdminEmails || []).filter(
          (e) => e.toLowerCase() !== clean
        );
      } else if (body.action === "mark_read" && body.readCategory) {
        if (!db.adminReadState) {
          db.adminReadState = {
            lastSeenOrdersAt: new Date(0).toISOString(),
            readTicketIds: [],
            readEmailIds: [],
          };
        }
        if (body.readCategory === "orders") {
          db.adminReadState.lastSeenOrdersAt = new Date().toISOString();
        } else if (body.readCategory === "tickets") {
          const toAdd =
            body.readIds && body.readIds.length > 0
              ? body.readIds
              : db.tickets.map((t) => t.id);
          const merged = new Set([...db.adminReadState.readTicketIds, ...toAdd]);
          db.adminReadState.readTicketIds = Array.from(merged);
        } else if (body.readCategory === "emails") {
          const toAdd =
            body.readIds && body.readIds.length > 0
              ? body.readIds
              : db.emailLogs.map((e) => e.id);
          const merged = new Set([...db.adminReadState.readEmailIds, ...toAdd]);
          db.adminReadState.readEmailIds = Array.from(merged);
        }
      } else if (body.action === "remove_staff" && body.staff?.id) {
        const target = db.staff.find((s) => s.id === body.staff?.id);
        if (target && target.email.toLowerCase() !== db.settings.adminEmail.toLowerCase()) {
          db.staff = db.staff.filter((s) => s.id !== body.staff?.id);
        }
      } else if (body.action === "upsert_vendor" && body.vendor) {
        const v = body.vendor;
        const hour = Math.max(0, Math.min(23, Number(v.cutoffHour ?? 18)));
        const minute = Math.max(0, Math.min(59, Number(v.cutoffMinute ?? 0)));
        const cutoffLabel = formatTime12h(hour, minute);

        if (v.id) {
          const existing = db.vendors.find((item) => item.id === v.id);
          if (existing) {
            if (v.name) existing.name = v.name.trim().toUpperCase();
            if (v.email !== undefined) existing.email = v.email.trim().toLowerCase();
            existing.cutoffHour = hour;
            existing.cutoffMinute = minute;
            existing.cutoffLabel = cutoffLabel;
            if (v.description !== undefined) existing.description = v.description;
            if (v.accentColor) existing.accentColor = v.accentColor;
          }
        } else if (v.name) {
          const slug = v.name.toLowerCase().replace(/[^a-z0-9]+/g, "");
          db.vendors.push({
            id: `vendor-${v.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now()}`,
            name: v.name.trim().toUpperCase(),
            email: v.email?.trim().toLowerCase() || `orders@${slug || "vendor"}.com`,
            cutoffHour: hour,
            cutoffMinute: minute,
            cutoffLabel,
            accentColor: v.accentColor || "#2c438a",
            description: v.description || "Approved corporate lunch vendor.",
            active: true,
            sortOrder: db.vendors.length + 1,
          });
        }
      } else if (body.action === "toggle_vendor" && body.vendor?.id) {
        const existing = db.vendors.find((item) => item.id === body.vendor?.id);
        if (existing) {
          existing.active = !existing.active;
        }
      }
    });

    const refreshed = readDb();
    return NextResponse.json({
      ok: true,
      settings: refreshed.settings,
      staff: refreshed.staff,
      vendors: refreshed.vendors,
      adminReadState: refreshed.adminReadState,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Admin action failed" },
      { status: 500 }
    );
  }
}
