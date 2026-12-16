import crypto from "crypto";
import { cookies } from "next/headers";
import { syncDbFromCloud } from "./db";
import { SessionUser } from "./types";

const SESSION_COOKIE = "heosl_lunch_session";
const SESSION_SECRET =
  process.env.SESSION_SECRET || "heosl-smart-lunch-session-secret-2026";

function signPayload(payloadB64: string): string {
  return crypto
    .createHmac("sha256", SESSION_SECRET)
    .update(payloadB64)
    .digest("base64url");
}

export function encodeSessionToken(user: SessionUser): string {
  const payload = JSON.stringify({
    ...user,
    iat: Date.now(),
  });
  const payloadB64 = Buffer.from(payload, "utf-8").toString("base64url");
  const sig = signPayload(payloadB64);
  return `${payloadB64}.${sig}`;
}

export function decodeSessionToken(token: string | undefined): SessionUser | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expectedSig = signPayload(payloadB64);
  if (sig.length !== expectedSig.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf-8")
    ) as SessionUser;
    if (!parsed?.email || !parsed?.id) return null;
    return {
      id: parsed.id,
      email: parsed.email,
      name: parsed.name,
      department: parsed.department,
      role: parsed.role,
    };
  } catch {
    return null;
  }
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  const decoded = decodeSessionToken(token);
  if (!decoded) return null;

  // Refresh role/status from database so admin revocations apply immediately
  const db = await syncDbFromCloud();
  const staff = db.staff.find(
    (s) => s.email.toLowerCase() === decoded.email.toLowerCase()
  );
  if (!staff || !staff.active) return null;

  return {
    id: staff.id,
    email: staff.email,
    name: staff.name,
    department: staff.department,
    role:
      staff.email.toLowerCase() === db.settings.adminEmail.toLowerCase()
        ? "admin"
        : staff.role,
  };
}

export async function setSessionCookie(user: SessionUser) {
  const token = encodeSessionToken(user);
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30, // 30 days persistent Microsoft Forms-style memory
  });
}

export async function clearSessionCookie() {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export function isValidCompanyEmail(email: string, allowedDomain: string): boolean {
  const trimmed = email.trim().toLowerCase();
  const domain = allowedDomain.trim().toLowerCase().replace(/^@/, "");
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) && trimmed.endsWith(`@${domain}`);
}
