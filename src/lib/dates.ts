import { CutoffEvaluation, CutoffMode, Vendor } from "./types";

const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function toLocalDateString(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

/**
 * Returns the Monday (YYYY-MM-DD) for the workweek containing `baseDate`.
 * If today is Saturday or Sunday, automatically advances to next Monday so
 * staff booking over the weekend see the upcoming workweek.
 */
export function getActiveWeekStart(baseDate: Date = new Date()): string {
  const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate());
  const day = d.getDay(); // 0=Sun, 1=Mon..6=Sat
  if (day === 6) {
    d.setDate(d.getDate() + 2); // Sat -> Mon
  } else if (day === 0) {
    d.setDate(d.getDate() + 1); // Sun -> Mon
  } else {
    d.setDate(d.getDate() - (day - 1));
  }
  return toLocalDateString(d);
}

export function addDays(dateStr: string, days: number): string {
  const d = parseLocalDate(dateStr);
  d.setDate(d.getDate() + days);
  return toLocalDateString(d);
}

export function getWorkWeekDates(weekStart: string): Array<{ date: string; dayName: string }> {
  return [0, 1, 2, 3, 4].map((offset) => {
    const date = addDays(weekStart, offset);
    const parsed = parseLocalDate(date);
    return {
      date,
      dayName: DAY_NAMES[parsed.getDay()],
    };
  });
}

export function formatWeekLabel(weekStart: string): string {
  const mon = parseLocalDate(weekStart);
  const fri = parseLocalDate(addDays(weekStart, 4));
  return `${mon.getDate()} ${SHORT_MONTHS[mon.getMonth()]} – ${fri.getDate()} ${SHORT_MONTHS[fri.getMonth()]} ${fri.getFullYear()}`;
}

export function formatSlashDate(dateStr: string): string {
  const [y, m, d] = dateStr.split("-");
  return `${d}/${m}/${y}`;
}

export function formatShortDate(dateStr: string): string {
  const d = parseLocalDate(dateStr);
  return `${d.getDate()} ${SHORT_MONTHS[d.getMonth()]}`;
}

export function formatTime12h(hour: number, minute: number): string {
  const suffix = hour >= 12 ? "PM" : "AM";
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  const m = minute === 0 ? "" : `:${String(minute).padStart(2, "0")}`;
  return `${h12}${m} ${suffix}`;
}

export function evaluateVendorCutoff(
  mealDateStr: string,
  vendor: Pick<Vendor, "cutoffHour" | "cutoffMinute" | "cutoffLabel">,
  cutoffMode: CutoffMode,
  enforcementEnabled: boolean,
  now: Date = new Date()
): CutoffEvaluation {
  const todayStr = toLocalDateString(now);

  // Mode 1 & 2: Prior day 4:00 PM -> Meal morning 8:30 AM cutoff
  if (cutoffMode === "weekly_until_830am" || cutoffMode === "window_4pm_to_830am") {
    const deadlineDate = parseLocalDate(mealDateStr);
    deadlineDate.setHours(8, 30, 0, 0);

    const openDate = parseLocalDate(mealDateStr);
    openDate.setDate(openDate.getDate() - 1);
    openDate.setHours(16, 0, 0, 0); // 4:00 PM the evening before

    const deadlineStr = toLocalDateString(deadlineDate);
    const openStr = toLocalDateString(openDate);
    const deadlineDayQual =
      deadlineStr === todayStr
        ? "Today"
        : `${DAY_NAMES[deadlineDate.getDay()].slice(0, 3)} ${formatShortDate(deadlineStr)}`;
    const openDayQual =
      openStr === todayStr
        ? "Today"
        : `${DAY_NAMES[openDate.getDay()].slice(0, 3)} ${formatShortDate(openStr)}`;

    const deadlineLabel = `${deadlineDayQual} at 8:30 AM`;
    const msRemaining = deadlineDate.getTime() - now.getTime();
    const isPast = msRemaining <= 0;
    const isBeforeWindow = now.getTime() < openDate.getTime();

    if (!enforcementEnabled) {
      return {
        locked: false,
        reason: `Cutoff override active (${deadlineLabel})`,
        deadlineIso: deadlineDate.toISOString(),
        deadlineLabel,
        msRemaining: Math.max(0, msRemaining),
        urgent: false,
      };
    }

    if (isPast) {
      return {
        locked: true,
        reason: `Closed (${deadlineLabel} passed)`,
        deadlineIso: deadlineDate.toISOString(),
        deadlineLabel,
        msRemaining: 0,
        urgent: false,
      };
    }

    if (cutoffMode === "window_4pm_to_830am" && isBeforeWindow) {
      return {
        locked: true,
        reason: `Opens ${openDayQual} at 4:00 PM (closes ${deadlineLabel})`,
        deadlineIso: deadlineDate.toISOString(),
        deadlineLabel: `Opens ${openDayQual} 4:00 PM`,
        msRemaining: openDate.getTime() - now.getTime(),
        urgent: false,
      };
    }

    const urgent = msRemaining <= 90 * 60 * 1000;
    return {
      locked: false,
      reason: `Open (4:00 PM prior evening – ${deadlineLabel})`,
      deadlineIso: deadlineDate.toISOString(),
      deadlineLabel,
      msRemaining,
      urgent,
    };
  }

  // Legacy per-vendor evening modes (day_prior / same_day)
  const deadlineDate = parseLocalDate(mealDateStr);
  if (cutoffMode === "day_prior") {
    deadlineDate.setDate(deadlineDate.getDate() - 1);
  }
  deadlineDate.setHours(vendor.cutoffHour, vendor.cutoffMinute, 0, 0);

  const msRemaining = deadlineDate.getTime() - now.getTime();
  const isPast = msRemaining <= 0;

  const deadlineStr = toLocalDateString(deadlineDate);
  const dayQualifier =
    deadlineStr === todayStr
      ? "Today"
      : `${DAY_NAMES[deadlineDate.getDay()].slice(0, 3)} ${formatShortDate(deadlineStr)}`;

  const deadlineLabel = `${dayQualifier} at ${vendor.cutoffLabel}`;

  if (!enforcementEnabled) {
    return {
      locked: false,
      reason: `Cutoff override active (${deadlineLabel})`,
      deadlineIso: deadlineDate.toISOString(),
      deadlineLabel,
      msRemaining,
      urgent: false,
    };
  }

  if (isPast) {
    return {
      locked: true,
      reason: `Closed (${deadlineLabel} passed)`,
      deadlineIso: deadlineDate.toISOString(),
      deadlineLabel,
      msRemaining: 0,
      urgent: false,
    };
  }

  const urgent = msRemaining <= 90 * 60 * 1000;
  return {
    locked: false,
    reason: `Open until ${deadlineLabel}`,
    deadlineIso: deadlineDate.toISOString(),
    deadlineLabel,
    msRemaining,
    urgent,
  };
}

export function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return "Closed";
  const totalMinutes = Math.floor(msRemaining / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;

  if (days >= 1) {
    return `${days}d ${hours}h left`;
  }
  if (hours >= 1) {
    return `${hours}h ${mins}m left`;
  }
  return `${Math.max(1, mins)}m left`;
}

export function inferProteinTag(mealName: string): string {
  const lower = mealName.toLowerCase();
  if (lower.includes("cowleg")) return "Cowleg";
  if (lower.includes("turkey")) return "Turkey";
  if (lower.includes("chicken")) return "Chicken";
  if (lower.includes("fish") || lower.includes("catfish") || lower.includes("titus") || lower.includes("croaker")) return "Fish";
  if (lower.includes("beef") || lower.includes("goat") || lower.includes("assorted")) return "Beef / Meat";
  if (lower.includes("prawn") || lower.includes("shrimp") || lower.includes("seafood")) return "Seafood";
  if (lower.includes("salad") || lower.includes("wrap") || lower.includes("veggie")) return "Light / Salad";
  return "Chef Special";
}

export function inferDietaryTags(mealName: string): string[] {
  const lower = mealName.toLowerCase();
  const tags: string[] = [];
  if (lower.includes("poundo") || lower.includes("amala") || lower.includes("eba") || lower.includes("semo") || lower.includes("soup")) {
    tags.push("Traditional Swallow");
  }
  if (lower.includes("rice")) tags.push("Rice Dish");
  if (lower.includes("salad") || lower.includes("wrap")) tags.push("Light Option");
  if (lower.includes("spaghetti") || lower.includes("pasta")) tags.push("Pasta");
  if (lower.includes("yam") || lower.includes("porridge") || lower.includes("plantain")) tags.push("Local Classic");
  if (lower.includes("peppered") || lower.includes("spicy")) tags.push("Spicy");
  if (tags.length === 0) tags.push("Chef Special");
  return tags;
}
