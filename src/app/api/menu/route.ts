import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import {
  addDays,
  formatWeekLabel,
  getActiveWeekStart,
  getWorkWeekDates,
  inferDietaryTags,
  inferProteinTag,
} from "@/lib/dates";
import { getOrCreateWeekMenu, mutateDb, syncDbFromCloud } from "@/lib/db";
import { DayMenu, MealOption } from "@/lib/types";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const requestedWeek = searchParams.get("weekStart");
  const activeWeek = getActiveWeekStart();
  const weekStart = requestedWeek || activeWeek;

  const db = await syncDbFromCloud();
  const weekMenu =
    db.weeklyMenus.find((w) => w.weekStart === weekStart) ||
    db.weeklyMenus.find((w) => w.weekStart === activeWeek) ||
    db.weeklyMenus[0];

  const availableWeeks = [
    {
      weekStart: activeWeek,
      label: formatWeekLabel(activeWeek),
      tag: "This Week",
    },
    {
      weekStart: addDays(activeWeek, 7),
      label: formatWeekLabel(addDays(activeWeek, 7)),
      tag: "Next Week",
    },
  ];

  // Include any additional uploaded weeks
  for (const wm of db.weeklyMenus) {
    if (!availableWeeks.some((a) => a.weekStart === wm.weekStart)) {
      availableWeeks.push({
        weekStart: wm.weekStart,
        label: wm.label,
        tag: wm.weekStart < activeWeek ? "Past Week" : "Upcoming",
      });
    }
  }
  availableWeeks.sort((a, b) => a.weekStart.localeCompare(b.weekStart));

  const user = await getSessionUser();
  const myOrders = user
    ? db.orders.filter(
        (o) =>
          o.staffEmail.toLowerCase() === user.email.toLowerCase() &&
          o.weekStart === weekMenu.weekStart &&
          o.status !== "Cancelled"
      )
    : [];

  // Compute smart "Repeat Last Week's Favorites" suggestions matching dishes on the active week's menu
  const favoritesSuggestions: Array<{
    date: string;
    dayName: string;
    mealId: string;
    vendorId: string;
    mealName: string;
    reason: string;
  }> = [];

  if (user) {
    const pastOrders = db.orders
      .filter(
        (o) =>
          o.staffEmail.toLowerCase() === user.email.toLowerCase() &&
          o.weekStart !== weekMenu.weekStart &&
          o.status !== "Cancelled"
      )
      .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));

    if (pastOrders.length > 0) {
      const preferredMealNames = new Set(
        pastOrders.map((o) => o.mealName.toLowerCase())
      );
      const preferredVendors = new Map<string, number>();
      const preferredProteins = new Map<string, number>();
      for (const o of pastOrders) {
        preferredVendors.set(
          o.vendorId,
          (preferredVendors.get(o.vendorId) || 0) + 1
        );
        preferredProteins.set(
          o.proteinTag,
          (preferredProteins.get(o.proteinTag) || 0) + 1
        );
      }

      const topVendorId = Array.from(preferredVendors.entries()).sort(
        (a, b) => b[1] - a[1]
      )[0]?.[0];
      const topProtein = Array.from(preferredProteins.entries()).sort(
        (a, b) => b[1] - a[1]
      )[0]?.[0];

      for (const day of weekMenu.days) {
        const exactMatch = day.meals.find(
          (m) => m.available && preferredMealNames.has(m.name.toLowerCase())
        );
        if (exactMatch) {
          favoritesSuggestions.push({
            date: day.date,
            dayName: day.dayName,
            mealId: exactMatch.id,
            vendorId: exactMatch.vendorId,
            mealName: exactMatch.name,
            reason: "Ordered previously",
          });
          continue;
        }
        const vendorProteinMatch = day.meals.find(
          (m) =>
            m.available &&
            m.vendorId === topVendorId &&
            m.proteinTag === topProtein
        );
        const fallbackMatch =
          vendorProteinMatch ||
          day.meals.find((m) => m.available && m.proteinTag === topProtein);
        if (fallbackMatch) {
          favoritesSuggestions.push({
            date: day.date,
            dayName: day.dayName,
            mealId: fallbackMatch.id,
            vendorId: fallbackMatch.vendorId,
            mealName: fallbackMatch.name,
            reason: `Matches your favorite (${topProtein})`,
          });
        }
      }
    }
  }

  return NextResponse.json({
    weekMenu,
    availableWeeks,
    vendors: db.vendors.filter((v) => v.active).sort((a, b) => a.sortOrder - b.sortOrder),
    settings: {
      companyName: db.settings.companyName,
      portalTitle: db.settings.portalTitle,
      adminEmail: db.settings.adminEmail,
      cutoffMode: db.settings.cutoffMode,
      cutoffEnforcementEnabled: db.settings.cutoffEnforcementEnabled,
    },
    myOrders,
    favoritesSuggestions,
    serverNowIso: new Date().toISOString(),
  });
}

export async function PUT(request: NextRequest) {
  const user = await getSessionUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  try {
    const body = (await request.json()) as {
      action: "add_meal" | "delete_meal" | "toggle_meal" | "bulk_import";
      weekStart: string;
      date?: string;
      vendorId?: string;
      mealId?: string;
      mealName?: string;
      proteinTag?: string;
      rows?: Array<{
        day: string; // Monday..Friday or YYYY-MM-DD
        vendor: string;
        meal: string;
      }>;
    };

    if (!body.weekStart) {
      return NextResponse.json({ error: "weekStart is required" }, { status: 400 });
    }

    let updatedMenu;

    await mutateDb((db) => {
      const menu = getOrCreateWeekMenu(db, body.weekStart);

      if (body.action === "add_meal" && body.date && body.vendorId && body.mealName) {
        const day = menu.days.find((d) => d.date === body.date);
        if (!day) throw new Error("Day not found in week menu");
        const cleanName = body.mealName.trim();
        const newMeal: MealOption = {
          id: `meal-${body.date}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          vendorId: body.vendorId,
          name: cleanName,
          proteinTag: body.proteinTag?.trim() || inferProteinTag(cleanName),
          dietaryTags: inferDietaryTags(cleanName),
          available: true,
        };
        day.meals.push(newMeal);
        menu.updatedAt = new Date().toISOString();
      } else if (body.action === "delete_meal" && body.date && body.mealId) {
        const day = menu.days.find((d) => d.date === body.date);
        if (day) {
          day.meals = day.meals.filter((m) => m.id !== body.mealId);
          menu.updatedAt = new Date().toISOString();
        }
      } else if (body.action === "toggle_meal" && body.date && body.mealId) {
        const day = menu.days.find((d) => d.date === body.date);
        const meal = day?.meals.find((m) => m.id === body.mealId);
        if (meal) {
          meal.available = !meal.available;
          menu.updatedAt = new Date().toISOString();
        }
      } else if (body.action === "bulk_import" && Array.isArray(body.rows)) {
        const weekDates = getWorkWeekDates(body.weekStart);
        const dayMap = new Map<string, DayMenu>();
        for (const wd of weekDates) {
          dayMap.set(wd.date, { date: wd.date, dayName: wd.dayName, meals: [] });
        }

        let importedCount = 0;
        for (const row of body.rows) {
          const rawDay = (row.day || "").trim();
          const rawVendor = (row.vendor || "").trim();
          const rawMeal = (row.meal || "").trim();
          if (!rawDay || !rawVendor || !rawMeal) continue;

          // Match day by YYYY-MM-DD or day name (Mon/Monday)
          const matchedWd = weekDates.find(
            (wd) =>
              wd.date === rawDay ||
              wd.dayName.toLowerCase() === rawDay.toLowerCase() ||
              wd.dayName.toLowerCase().startsWith(rawDay.toLowerCase().slice(0, 3))
          );
          if (!matchedWd) continue;

          // Find or create vendor
          let vendor = db.vendors.find(
            (v) =>
              v.name.toLowerCase() === rawVendor.toLowerCase() ||
              v.name.toLowerCase().includes(rawVendor.toLowerCase()) ||
              rawVendor.toLowerCase().includes(v.name.toLowerCase())
          );
          if (!vendor) {
            const slug = rawVendor.toLowerCase().replace(/[^a-z0-9]+/g, "");
            vendor = {
              id: `vendor-${rawVendor.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now()}`,
              name: rawVendor.toUpperCase(),
              email: `orders@${slug || "vendor"}.com`,
              cutoffHour: 8,
              cutoffMinute: 30,
              cutoffLabel: "8:30 AM",
              accentColor: "#2c438a",
              description: "Imported via weekly Excel menu sheet.",
              active: true,
              sortOrder: db.vendors.length + 1,
            };
            db.vendors.push(vendor);
          }

          const targetDay = dayMap.get(matchedWd.date)!;
          importedCount += 1;
          targetDay.meals.push({
            id: `meal-${matchedWd.date}-imp-${importedCount}`,
            vendorId: vendor.id,
            name: rawMeal,
            proteinTag: inferProteinTag(rawMeal),
            dietaryTags: inferDietaryTags(rawMeal),
            available: true,
          });
        }

        // Only replace days that had imported rows; keep untouched days intact
        menu.days = menu.days.map((existingDay) => {
          const imported = dayMap.get(existingDay.date);
          if (imported && imported.meals.length > 0) {
            return imported;
          }
          return existingDay;
        });
        menu.updatedAt = new Date().toISOString();
      }

      updatedMenu = menu;
    });

    return NextResponse.json({ ok: true, weekMenu: updatedMenu });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update menu" },
      { status: 500 }
    );
  }
}
