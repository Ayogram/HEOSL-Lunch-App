import { NextRequest, NextResponse } from "next/server";
import {
  clearSessionCookie,
  getSessionUser,
  isValidCompanyEmail,
  setSessionCookie,
} from "@/lib/auth";
import { formatNameFromEmail, mutateDb, syncDbFromCloud } from "@/lib/db";
import { sendAndLogEmail } from "@/lib/email";
import { SessionUser, StaffMember } from "@/lib/types";

export async function GET() {
  const user = await getSessionUser();
  const db = await syncDbFromCloud();

  return NextResponse.json({
    user,
    publicSettings: {
      companyName: db.settings.companyName,
      portalTitle: db.settings.portalTitle,
      adminEmail: db.settings.adminEmail,
      allowedDomain: db.settings.allowedDomain,
      allowDomainWildcard: db.settings.allowDomainWildcard,
      cutoffMode: db.settings.cutoffMode,
      cutoffEnforcementEnabled: db.settings.cutoffEnforcementEnabled,
      requireOtpLogin: db.settings.requireOtpLogin,
    },
    quickDirectoryPreview: db.staff
      .filter((s) => s.active && s.role !== "admin")
      .slice(0, 4)
      .map((s) => ({
        email: s.email,
        name: s.name,
        department: s.department,
        role: s.role,
      })),
  });
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      action?: "login" | "request_otp" | "logout";
      email?: string;
      name?: string;
      department?: string;
      otpCode?: string;
    };

    if (body.action === "logout") {
      await clearSessionCookie();
      return NextResponse.json({ ok: true });
    }

    const email = (body.email || "").trim().toLowerCase();
    if (!email || !email.includes("@")) {
      return NextResponse.json(
        { error: "Please enter a valid HEOSL company email address." },
        { status: 400 }
      );
    }

    const db = await syncDbFromCloud();
    const existing = db.staff.find((s) => s.email.toLowerCase() === email);
    const domainMatches = isValidCompanyEmail(email, db.settings.allowedDomain);

    if (existing && !existing.active) {
      return NextResponse.json(
        {
          error: `Access for ${email} has been paused by the administrator (${db.settings.adminEmail}).`,
        },
        { status: 403 }
      );
    }

    if (!existing && (!db.settings.allowDomainWildcard || !domainMatches)) {
      return NextResponse.json(
        {
          error: `Email "${email}" is not on the approved staff whitelist. Only authorized @${db.settings.allowedDomain} accounts can access this lunch portal. Contact ${db.settings.adminEmail}.`,
        },
        { status: 403 }
      );
    }

    // Optional 6-digit OTP verification flow if enabled by Admin
    if (body.action === "request_otp" || (db.settings.requireOtpLogin && !body.otpCode)) {
      const code = String(Math.floor(100000 + Math.random() * 900000));
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      await mutateDb((draft) => {
        draft.otpCodes = draft.otpCodes.filter(
          (c) => c.email.toLowerCase() !== email
        );
        draft.otpCodes.push({ email, code, expiresAt });
      });

      const emailLog = await sendAndLogEmail({
        to: email,
        subject: `Your HEOSL Lunch Portal Sign-In Code: ${code}`,
        type: "otp",
        bodyText: `Use verification code ${code} to open the HEOSL Smart Lunch Portal. It expires in 10 minutes.`,
        bodyHtml: `<div style="font-family:Segoe UI,Arial,sans-serif;padding:20px;"><h2>HEOSL Smart Lunch Portal</h2><p>Your 6-digit verification code is:</p><div style="font-size:28px;font-weight:700;letter-spacing:6px;color:#0f766e;margin:12px 0;">${code}</div><p style="font-size:12px;color:#64748b;">Expires in 10 minutes.</p></div>`,
      });

      return NextResponse.json({
        otpRequired: true,
        message: `A 6-digit sign-in code was sent to ${email}.`,
        // Expose demo preview code only when SMTP is not configured locally
        demoOtpPreview:
          emailLog.deliveryStatus === "logged_local_preview" ? code : undefined,
      });
    }

    if (db.settings.requireOtpLogin && body.otpCode) {
      const record = db.otpCodes.find(
        (c) =>
          c.email.toLowerCase() === email &&
          c.code === body.otpCode?.trim() &&
          new Date(c.expiresAt).getTime() > Date.now()
      );
      if (!record) {
        return NextResponse.json(
          { error: "Invalid or expired 6-digit verification code." },
          { status: 401 }
        );
      }
    }

    // Auto-register approved @heosl.com employee on first sign-in or update profile
    let staffRecord!: StaffMember;
    await mutateDb((draft) => {
      let found = draft.staff.find((s) => s.email.toLowerCase() === email);
      const isAdminEmail =
        email === draft.settings.adminEmail.toLowerCase();

      if (!found) {
        found = {
          id: `staff-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          email,
          name: (body.name || "").trim() || formatNameFromEmail(email),
          department: (body.department || "").trim() || "HEOSL Staff",
          role: isAdminEmail ? "admin" : "staff",
          active: true,
          createdAt: new Date().toISOString(),
        };
        draft.staff.push(found);
      } else {
        if (body.name && body.name.trim()) found.name = body.name.trim();
        if (body.department && body.department.trim())
          found.department = body.department.trim();
        if (isAdminEmail) found.role = "admin";
      }

      // Clean up used OTP
      draft.otpCodes = draft.otpCodes.filter(
        (c) => c.email.toLowerCase() !== email
      );
      staffRecord = found;
    });

    const sessionUser: SessionUser = {
      id: staffRecord.id,
      email: staffRecord.email,
      name: staffRecord.name,
      department: staffRecord.department,
      role: staffRecord.role,
    };

    await setSessionCookie(sessionUser);

    return NextResponse.json({
      ok: true,
      user: sessionUser,
      recognizedFromDirectory: Boolean(existing),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Authentication failed" },
      { status: 500 }
    );
  }
}
