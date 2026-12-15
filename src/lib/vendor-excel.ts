import * as XLSX from "xlsx";
import { formatSlashDate } from "./dates";
import { LunchOrder } from "./types";

const WEEKDAY_RANK: Record<string, number> = {
  Monday: 1,
  Tuesday: 2,
  Wednesday: 3,
  Thursday: 4,
  Friday: 5,
  Saturday: 6,
  Sunday: 7,
};

export interface DayDemarcatedGroup {
  date: string;
  dayName: string;
  orders: LunchOrder[];
}

/**
 * Groups active orders chronologically by Date, strictly arranged
 * Monday -> Tuesday -> Wednesday -> Thursday -> Friday.
 */
export function groupOrdersMonToFri(orders: LunchOrder[]): DayDemarcatedGroup[] {
  const active = orders.filter((o) => o.status !== "Cancelled");
  const byDate = new Map<string, DayDemarcatedGroup>();

  for (const o of active) {
    if (!byDate.has(o.date)) {
      byDate.set(o.date, { date: o.date, dayName: o.dayName, orders: [] });
    }
    byDate.get(o.date)!.orders.push(o);
  }

  const groups = Array.from(byDate.values()).sort((a, b) => {
    const cmpDate = a.date.localeCompare(b.date);
    if (cmpDate !== 0) return cmpDate;
    return (WEEKDAY_RANK[a.dayName] || 9) - (WEEKDAY_RANK[b.dayName] || 9);
  });

  for (const g of groups) {
    g.orders.sort(
      (a, b) =>
        a.vendorName.localeCompare(b.vendorName) ||
        a.staffName.localeCompare(b.staffName)
    );
  }

  return groups;
}

/**
 * Builds a privacy-safe Vendor Excel Workbook (.xlsx) with each day
 * (Monday -> Tuesday -> Wednesday -> Thursday -> Friday) clearly demarcated
 * by section banners, headers, daily subtotals, and blank divider rows.
 * Excludes staff email addresses completely: Name | Day | Date | Vendor | Selected Meal ONLY.
 */
export function buildDemarcatedVendorWorkbook(
  vendorName: string,
  orders: LunchOrder[],
  isUpdateSupplement = false
): XLSX.WorkBook {
  const groups = groupOrdersMonToFri(orders);
  const aoa: Array<Array<string | number>> = [];

  aoa.push([
    `HEOSL LUNCH ORDERS — ${vendorName.toUpperCase()}${
      isUpdateSupplement ? " (NEW / UPDATED ORDERS)" : ""
    }`,
  ]);
  aoa.push([
    `Generated: ${new Date().toLocaleString()}`,
    "",
    "",
    "",
    `Total Orders: ${groups.reduce((acc, g) => acc + g.orders.length, 0)}`,
  ]);
  aoa.push([]); // blank divider

  for (const group of groups) {
    // Clear Day Demarcation Banner Row
    aoa.push([
      `=== ${group.dayName.toUpperCase()} — ${formatSlashDate(group.date)} (${
        group.orders.length
      } ORDER${group.orders.length === 1 ? "" : "S"}) ===`,
    ]);
    // Columns (Privacy-safe: NO staff emails!)
    aoa.push(["#", "Name", "Day", "Date", "Vendor", "Selected Meal"]);

    group.orders.forEach((o, idx) => {
      aoa.push([
        idx + 1,
        o.staffName,
        o.dayName,
        formatSlashDate(o.date),
        o.vendorName,
        o.mealName,
      ]);
    });

    // Daily subtotal demarcation row
    aoa.push([
      "",
      `SUBTOTAL — ${group.dayName.toUpperCase()} (${formatSlashDate(group.date)})`,
      "",
      "",
      "",
      `${group.orders.length} meal${group.orders.length === 1 ? "" : "s"}`,
    ]);
    aoa.push([]); // visual spacing before next day
  }

  const wsOrders = XLSX.utils.aoa_to_sheet(aoa);
  wsOrders["!cols"] = [
    { wch: 6 },
    { wch: 24 },
    { wch: 13 },
    { wch: 13 },
    { wch: 22 },
    { wch: 52 },
  ];

  // Sheet 2: Meal Summary Demarcated by Day (Mon -> Fri)
  const summaryAoa: Array<Array<string | number>> = [];
  summaryAoa.push([`MEAL PREP SUMMARY BY DAY — ${vendorName.toUpperCase()}`]);
  summaryAoa.push([]);

  for (const group of groups) {
    summaryAoa.push([
      `=== ${group.dayName.toUpperCase()} — ${formatSlashDate(group.date)} ===`,
    ]);
    summaryAoa.push(["Day", "Date", "Vendor", "Selected Meal", "Quantity"]);

    const mealCounts = new Map<string, number>();
    for (const o of group.orders) {
      mealCounts.set(o.mealName, (mealCounts.get(o.mealName) || 0) + 1);
    }
    for (const [meal, qty] of mealCounts.entries()) {
      summaryAoa.push([
        group.dayName,
        formatSlashDate(group.date),
        vendorName,
        meal,
        qty,
      ]);
    }
    summaryAoa.push([]);
  }

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryAoa);
  wsSummary["!cols"] = [
    { wch: 13 },
    { wch: 13 },
    { wch: 22 },
    { wch: 52 },
    { wch: 12 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsOrders, "Orders By Day");
  XLSX.utils.book_append_sheet(wb, wsSummary, "Daily Meal Summary");
  return wb;
}

/**
 * Builds Olivia's Master Admin Excel Workbook demarcated Monday -> Friday.
 */
export function buildDemarcatedMasterWorkbook(orders: LunchOrder[]): XLSX.WorkBook {
  const groups = groupOrdersMonToFri(orders);
  const aoa: Array<Array<string | number>> = [];

  aoa.push(["HEOSL MASTER WEEKLY LUNCH ORDERS (SORTED MONDAY – FRIDAY)"]);
  aoa.push([
    `Generated: ${new Date().toLocaleString()}`,
    "",
    "",
    "",
    "",
    `Total Orders: ${groups.reduce((acc, g) => acc + g.orders.length, 0)}`,
  ]);
  aoa.push([]);

  for (const group of groups) {
    aoa.push([
      `=== ${group.dayName.toUpperCase()} — ${formatSlashDate(group.date)} (${
        group.orders.length
      } ORDER${group.orders.length === 1 ? "" : "S"}) ===`,
    ]);
    aoa.push([
      "#",
      "Timestamp",
      "Staff Name",
      "Email",
      "Department",
      "Day",
      "Date",
      "Vendor",
      "Selected Meal",
      "Dispatched to Vendor",
    ]);

    group.orders.forEach((o, idx) => {
      aoa.push([
        idx + 1,
        new Date(o.submittedAt).toLocaleString(),
        o.staffName,
        o.staffEmail,
        o.department,
        o.dayName,
        formatSlashDate(o.date),
        o.vendorName,
        o.mealName,
        o.sentToVendorAt ? `Sent ${new Date(o.sentToVendorAt).toLocaleTimeString()}` : "Not Sent Yet",
      ]);
    });
    aoa.push([]);
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [
    { wch: 5 },
    { wch: 20 },
    { wch: 22 },
    { wch: 26 },
    { wch: 18 },
    { wch: 12 },
    { wch: 12 },
    { wch: 22 },
    { wch: 48 },
    { wch: 18 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Orders Mon-Fri");
  return wb;
}
