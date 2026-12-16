import fs from "fs";
import os from "os";
import path from "path";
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
  return Boolean(getKvConfig());
}

let memoryCache: DatabaseSchema | null = null;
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
 * Syncs the latest database state from Vercel KV / Upstash Redis if configured.
 * Call at the top of API routes so serverless lambdas always read fresh data.
 */
export async function syncDbFromCloud(): Promise<DatabaseSchema> {
  const kv = getKvConfig();
  if (kv) {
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
 * Serializes mutations through a write queue and persists both locally (/tmp or data/)
 * and to Vercel KV / Upstash Redis when configured.
 */
export async function mutateDb<T>(
  mutator: (db: DatabaseSchema) => T | Promise<T>
): Promise<T> {
  let result!: T;
  const run = async () => {
    const db = await syncDbFromCloud();
    result = await mutator(db);
    writeDbSync(db);
    await pushToKv(db);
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
