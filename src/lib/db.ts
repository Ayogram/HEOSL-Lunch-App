import fs from "fs";
import path from "path";
import { addDays, getActiveWeekStart } from "./dates";
import { buildDefaultWeeklyMenu, createInitialDatabase } from "./seed";
import { DatabaseSchema, WeeklyMenu } from "./types";

const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), "data");
const DB_PATH = path.join(DATA_DIR, "heosl-lunch-db.json");

let writeQueue: Promise<void> = Promise.resolve();

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function readDb(): DatabaseSchema {
  ensureDataDir();
  if (!fs.existsSync(DB_PATH)) {
    const initial = createInitialDatabase();
    writeDbSync(initial);
    return initial;
  }

  try {
    const raw = fs.readFileSync(DB_PATH, "utf-8");
    const parsed = JSON.parse(raw) as DatabaseSchema;
    // Ensure active week and next week menus always exist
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
    // Ensure all vendors have default dispatch email addresses & 8:30 AM cutoff labels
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
    if (mutated) {
      writeDbSync(parsed);
    }
    return parsed;
  } catch {
    const fallback = createInitialDatabase();
    writeDbSync(fallback);
    return fallback;
  }
}

function writeDbSync(data: DatabaseSchema) {
  ensureDataDir();
  const tmpPath = `${DB_PATH}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf-8");
  fs.renameSync(tmpPath, DB_PATH);
}

/**
 * Serializes mutations through a write queue to avoid concurrent lost updates.
 */
export async function mutateDb<T>(
  mutator: (db: DatabaseSchema) => T | Promise<T>
): Promise<T> {
  let result!: T;
  const run = async () => {
    const db = readDb();
    result = await mutator(db);
    writeDbSync(db);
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
