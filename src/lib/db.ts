import fs from "fs";
import os from "os";
import path from "path";
import { neon } from "@neondatabase/serverless";
import { addDays, getActiveWeekStart } from "./dates";
import { buildDefaultWeeklyMenu, createInitialDatabase } from "./seed";
import { DatabaseSchema, WeeklyMenu } from "./types";

// On Vercel serverless, process.cwd() is read-only; use /tmp automatically unless DATA_DIR is specified.
export function getDataDir(): string {
  if (process.env.DATA_DIR) return process.env.DATA_DIR;
  if (process.env.VERCEL) {
    return path.join(os.tmpdir(), "heosl-lunch-data");
  }
  return path.join(process.cwd(), "data");
}

const DB_KEY = "heosl:smart-lunch:db:v1";
const NEON_ROW_ID = "primary";

function getNeonUrl(): string | null {
  const url =
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.NEON_DATABASE_URL ||
    process.env.POSTGRES_PRISMA_URL ||
    "";
  return url.trim() || null;
}

function getKvConfig(): { url: string; token: string } | null {
  const url =
    process.env.KV_REST_API_URL ||
    process.env.UPSTASH_REDIS_REST_URL ||
    process.env.REDIS_REST_API_URL ||
    process.env.STORAGE_REST_API_URL ||
    "";
  const token =
    process.env.KV_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    process.env.REDIS_REST_API_TOKEN ||
    process.env.STORAGE_REST_API_TOKEN ||
    "";
  if (url && token) return { url: url.replace(/\/$/, ""), token };
  return null;
}

export function isCloudDbConfigured(): boolean {
  return Boolean(getNeonUrl() || getKvConfig());
}

let memoryCache: DatabaseSchema | null = null;
let neonTableReady = false;
let writeQueue: Promise<void> = Promise.resolve();

function getDbPath(): string {
  return path.join(getDataDir(), "heosl-lunch-db.json");
}

function ensureDataDir() {
  const dir = getDataDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function normalizeDb(parsed: DatabaseSchema): { db: DatabaseSchema; mutated: boolean } {
  const activeWeek = getActiveWeekStart();
  const nextWeek = addDays(activeWeek, 7);
  let mutated = false;

  if (!parsed.weeklyMenus.some((w) => w.weekStart === activeWeek)) {
    parsed.weeklyMenus.push(buildDefaultWeeklyMenu(activeWeek));
    mutated = true;
  }
  if (!parsed.weeklyMenus.some((w) => w.weekStart === nextWeek)) {
    parsed.weeklyMenus.push(buildDefaultWeeklyMenu(nextWeek));
    mutated = true;
  }
  if (!parsed.adminReadState) {
    parsed.adminReadState = {
      lastSeenOrdersAt: new Date(0).toISOString(),
      readTicketIds: [],
      readEmailIds: [],
    };
    mutated = true;
  }

  const defaultEmails: Record<string, string> = {
    "vendor-ikookomi": "orders@ikookomi.com",
    "vendor-1303-gourmet": "orders@1303gourmet.com",
    "vendor-sweet-brown": "orders@sweetbrownkitchen.com",
    "vendor-arc-kitchen": "orders@arckitchen.com",
  };
  for (const v of parsed.vendors) {
    if (!v.email) {
      v.email =
        defaultEmails[v.id] ||
        `orders@${v.name.toLowerCase().replace(/[^a-z0-9]+/g, "")}.com`;
      mutated = true;
    }
  }
  if (parsed.settings.cutoffMode === "same_day") {
    parsed.settings.cutoffMode = "weekly_until_830am";
    for (const v of parsed.vendors) {
      v.cutoffHour = 8;
      v.cutoffMinute = 30;
      v.cutoffLabel = "8:30 AM";
    }
    mutated = true;
  }

  return { db: parsed, mutated };
}

function writeDbSync(data: DatabaseSchema) {
  memoryCache = data;
  try {
    ensureDataDir();
    const dbPath = getDbPath();
    const tmpPath = `${dbPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf-8");
    fs.renameSync(tmpPath, dbPath);
  } catch {
    // Fallback gracefully to in-memory cache if filesystem is restricted
  }
}

async function ensureNeonTable(neonUrl: string) {
  if (neonTableReady) return;
  const sql = neon(neonUrl);
  await sql`
    CREATE TABLE IF NOT EXISTS heosl_lunch_state (
      id TEXT PRIMARY KEY,
      payload JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  neonTableReady = true;
}

async function pullFromNeon(): Promise<DatabaseSchema | null> {
  const neonUrl = getNeonUrl();
  if (!neonUrl) return null;
  try {
    await ensureNeonTable(neonUrl);
    const sql = neon(neonUrl);
    const rows = (await sql`
      SELECT payload FROM heosl_lunch_state WHERE id = ${NEON_ROW_ID} LIMIT 1
    `) as Array<{ payload: DatabaseSchema | string }>;
    if (!rows || rows.length === 0) return null;
    const raw = rows[0].payload;
    return typeof raw === "string"
      ? (JSON.parse(raw) as DatabaseSchema)
      : (raw as DatabaseSchema);
  } catch (err) {
    console.error("[HEOSL DB] Neon read error:", err);
    return null;
  }
}

async function pushToNeon(data: DatabaseSchema): Promise<void> {
  const neonUrl = getNeonUrl();
  if (!neonUrl) return;
  try {
    await ensureNeonTable(neonUrl);
    const sql = neon(neonUrl);
    const serialized = JSON.stringify(data);
    await sql`
      INSERT INTO heosl_lunch_state (id, payload, updated_at)
      VALUES (${NEON_ROW_ID}, ${serialized}::jsonb, NOW())
      ON CONFLICT (id)
      DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
    `;
  } catch (err) {
    console.error("[HEOSL DB] Neon write error:", err);
  }
}

async function pullFromKv(): Promise<DatabaseSchema | null> {
  const kv = getKvConfig();
  if (!kv) return null;
  try {
    const res = await fetch(`${kv.url}/get/${encodeURIComponent(DB_KEY)}`, {
      headers: { Authorization: `Bearer ${kv.token}` },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { result?: string | null };
    if (!json.result) return null;
    return JSON.parse(json.result) as DatabaseSchema;
  } catch {
    return null;
  }
}

async function pushToKv(data: DatabaseSchema): Promise<void> {
  const kv = getKvConfig();
  if (!kv) return;
  try {
    await fetch(`${kv.url}/set/${encodeURIComponent(DB_KEY)}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${kv.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(JSON.stringify(data)),
    });
  } catch {
    // Non-fatal fallback
  }
}

/**
 * Syncs the latest database state from Neon PostgreSQL (or Vercel KV / Upstash Redis)
 * if configured, so Vercel serverless functions always read fresh persistent data.
 */
export async function syncDbFromCloud(): Promise<DatabaseSchema> {
  // 1. Primary Cloud DB: Neon PostgreSQL (DATABASE_URL / POSTGRES_URL)
  if (getNeonUrl()) {
    const remote = await pullFromNeon();
    if (remote) {
      const { db, mutated } = normalizeDb(remote);
      writeDbSync(db);
      if (mutated) await pushToNeon(db);
      return db;
    }
    const initial = readDb();
    await pushToNeon(initial);
    return initial;
  }

  // 2. Alternative Cloud DB: Upstash Redis / Vercel KV
  if (getKvConfig()) {
    const remote = await pullFromKv();
    if (remote) {
      const { db, mutated } = normalizeDb(remote);
      writeDbSync(db);
      if (mutated) await pushToKv(db);
      return db;
    }
    const local = readDb();
    await pushToKv(local);
    return local;
  }

  // 3. Local disk fallback
  return readDb();
}

export function readDb(): DatabaseSchema {
  try {
    ensureDataDir();
    const dbPath = getDbPath();
    if (!fs.existsSync(dbPath)) {
      if (memoryCache) return memoryCache;
      const initial = createInitialDatabase();
      writeDbSync(initial);
      return initial;
    }

    const raw = fs.readFileSync(dbPath, "utf-8");
    const parsed = JSON.parse(raw) as DatabaseSchema;
    const { db, mutated } = normalizeDb(parsed);
    memoryCache = db;
    if (mutated) {
      writeDbSync(db);
    }
    return db;
  } catch {
    if (memoryCache) return memoryCache;
    const fallback = createInitialDatabase();
    memoryCache = fallback;
    return fallback;
  }
}

/**
 * Serializes mutations through a write queue and persists locally AND to
 * Neon PostgreSQL (or Upstash Redis) when configured.
 */
export async function mutateDb<T>(
  mutator: (db: DatabaseSchema) => T | Promise<T>
): Promise<T> {
  let result!: T;
  const run = async () => {
    const db = await syncDbFromCloud();
    result = await mutator(db);
    writeDbSync(db);
    if (getNeonUrl()) {
      await pushToNeon(db);
    } else if (getKvConfig()) {
      await pushToKv(db);
    }
  };
  const next = writeQueue.then(run, run);
  writeQueue = next.then(
    () => undefined,
    () => undefined
  );
  await next;
  return result;
}

export function getOrCreateWeekMenu(db: DatabaseSchema, weekStart: string): WeeklyMenu {
  let menu = db.weeklyMenus.find((w) => w.weekStart === weekStart);
  if (!menu) {
    menu = buildDefaultWeeklyMenu(weekStart);
    db.weeklyMenus.push(menu);
  }
  return menu;
}

export function formatNameFromEmail(email: string): string {
  const local = email.split("@")[0] || "Staff Member";
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}
