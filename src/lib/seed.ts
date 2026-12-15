import {
  addDays,
  formatWeekLabel,
  getActiveWeekStart,
  getWorkWeekDates,
  inferDietaryTags,
  inferProteinTag,
} from "./dates";
import {
  DatabaseSchema,
  DayMenu,
  MealOption,
  StaffMember,
  Vendor,
  WeeklyMenu,
} from "./types";

export const DEFAULT_VENDORS: Vendor[] = [
  {
    id: "vendor-ikookomi",
    name: "IKOOKOMI",
    email: "orders@ikookomi.com",
    cutoffHour: 8,
    cutoffMinute: 30,
    cutoffLabel: "8:30 AM",
    accentColor: "#2c438a",
    description: "Home-style Nigerian favourites and hearty yam & local sauce specials.",
    active: true,
    sortOrder: 1,
  },
  {
    id: "vendor-1303-gourmet",
    name: "1303 GOURMET",
    email: "orders@1303gourmet.com",
    cutoffHour: 8,
    cutoffMinute: 30,
    cutoffLabel: "8:30 AM",
    accentColor: "#b45309",
    description: "Signature soups, rice & beans combos, and gourmet pasta dishes.",
    active: true,
    sortOrder: 2,
  },
  {
    id: "vendor-sweet-brown",
    name: "SWEET BROWN KITCHEN",
    email: "orders@sweetbrownkitchen.com",
    cutoffHour: 8,
    cutoffMinute: 30,
    cutoffLabel: "8:30 AM",
    accentColor: "#be123c",
    description: "Fresh fish stews, Banga delicacies, and wholesome salads & smoked chicken wraps.",
    active: true,
    sortOrder: 3,
  },
  {
    id: "vendor-arc-kitchen",
    name: "ARC KITCHEN",
    email: "orders@arckitchen.com",
    cutoffHour: 8,
    cutoffMinute: 30,
    cutoffLabel: "8:30 AM",
    accentColor: "#1d4ed8",
    description: "Coconut rice, Efo Riro swallow classics, and comforting porridge platters.",
    active: true,
    sortOrder: 4,
  },
];

function meal(id: string, vendorId: string, name: string): MealOption {
  return {
    id,
    vendorId,
    name,
    proteinTag: inferProteinTag(name),
    dietaryTags: inferDietaryTags(name),
    available: true,
  };
}

/**
 * Generates a full Mon–Fri weekly menu.
 * Tuesday uses the EXACT dishes from HEOSL's Microsoft Forms screenshots!
 */
export function buildDefaultWeeklyMenu(weekStart: string): WeeklyMenu {
  const days = getWorkWeekDates(weekStart);

  const dayTemplates: Record<string, Array<{ vendorId: string; name: string }>> = {
    Monday: [
      { vendorId: "vendor-ikookomi", name: "Ofada rice and ayamase sauce served with beef and boiled egg." },
      { vendorId: "vendor-ikookomi", name: "Boiled plantain and garden egg sauce served with grilled fish." },
      { vendorId: "vendor-1303-gourmet", name: "Jollof rice and coleslaw served with grilled chicken." },
      { vendorId: "vendor-1303-gourmet", name: "Egusi soup and poundo served with assorted meat." },
      { vendorId: "vendor-1303-gourmet", name: "Stir-fry macaroni served with peppered turkey." },
      { vendorId: "vendor-sweet-brown", name: "Fried rice and moi-moi served with roasted chicken." },
      { vendorId: "vendor-sweet-brown", name: "Fisherman soup and eba served with fresh croaker fish." },
      { vendorId: "vendor-sweet-brown", name: "Grilled chicken Caesar salad." },
      { vendorId: "vendor-arc-kitchen", name: "Native palm oil rice served with smoked fish and beef." },
      { vendorId: "vendor-arc-kitchen", name: "Oha soup and semo served with beef." },
      { vendorId: "vendor-arc-kitchen", name: "Yam porridge (Asaro) served with crispy plantain and chicken." },
    ],
    // EXACT MENU FROM USER SCREENSHOTS (TUESDAY 15/12/2026)
    Tuesday: [
      { vendorId: "vendor-ikookomi", name: "Boiled yam and fish sauce served with chicken." },
      { vendorId: "vendor-1303-gourmet", name: "Mixed rice and beans with sauce served with chicken." },
      { vendorId: "vendor-1303-gourmet", name: "Edikaikong soup and poundo served with cowleg." },
      { vendorId: "vendor-1303-gourmet", name: "Spaghetti meatball served with chicken." },
      { vendorId: "vendor-sweet-brown", name: "White rice and peppered fresh fish stew served with mixed veggies." },
      { vendorId: "vendor-sweet-brown", name: "Banga soup and poundo served with fish." },
      { vendorId: "vendor-sweet-brown", name: "Smoked chicken salad." },
      { vendorId: "vendor-sweet-brown", name: "Smoked chicken wrap." },
      { vendorId: "vendor-arc-kitchen", name: "Coconut rice and plantain served with chicken." },
      { vendorId: "vendor-arc-kitchen", name: "Efo riro soup and poundo served with beef." },
      { vendorId: "vendor-arc-kitchen", name: "Potato porridge served with chicken." },
    ],
    Wednesday: [
      { vendorId: "vendor-ikookomi", name: "Amala, ewedu and gbegiri soup served with assorted beef." },
      { vendorId: "vendor-ikookomi", name: "Sweet potato and egg stew served with turkey." },
      { vendorId: "vendor-1303-gourmet", name: "Smoky party jollof rice and dodo served with chicken." },
      { vendorId: "vendor-1303-gourmet", name: "Afang soup and poundo served with goat meat." },
      { vendorId: "vendor-1303-gourmet", name: "Creamy chicken Alfredo penne pasta." },
      { vendorId: "vendor-sweet-brown", name: "Basmati coconut rice served with grilled Titus fish." },
      { vendorId: "vendor-sweet-brown", name: "Seafood okra soup and poundo served with fish." },
      { vendorId: "vendor-sweet-brown", name: "Tuna & avocado chef salad." },
      { vendorId: "vendor-sweet-brown", name: "Beef shawarma wrap with coleslaw." },
      { vendorId: "vendor-arc-kitchen", name: "White rice and Buka stew served with fried plantain and beef." },
      { vendorId: "vendor-arc-kitchen", name: "Ogbono soup and poundo served with beef." },
      { vendorId: "vendor-arc-kitchen", name: "Beans porridge and fried plantain served with fish." },
    ],
    Thursday: [
      { vendorId: "vendor-ikookomi", name: "Boiled yam and peppered liver sauce served with chicken." },
      { vendorId: "vendor-ikookomi", name: "Jollof spaghetti served with grilled turkey." },
      { vendorId: "vendor-1303-gourmet", name: "Chinese fried rice and shredded beef sauce." },
      { vendorId: "vendor-1303-gourmet", name: "Ofe Nsala (white soup) and poundo served with chicken." },
      { vendorId: "vendor-1303-gourmet", name: "Baked lasagna served with garlic bread and chicken." },
      { vendorId: "vendor-sweet-brown", name: "Ofada rice and designer stew served with beef." },
      { vendorId: "vendor-sweet-brown", name: "Bitterleaf soup and poundo served with cowleg." },
      { vendorId: "vendor-sweet-brown", name: "Smoked chicken salad." },
      { vendorId: "vendor-sweet-brown", name: "Crispy chicken club wrap." },
      { vendorId: "vendor-arc-kitchen", name: "Plantain porridge served with smoked fish and veggies." },
      { vendorId: "vendor-arc-kitchen", name: "Efo riro soup and eba served with assorted beef." },
      { vendorId: "vendor-arc-kitchen", name: "Basmati jollof rice served with peppered chicken." },
    ],
    Friday: [
      { vendorId: "vendor-ikookomi", name: "Special Friday jollof rice, moi-moi and plantain served with turkey." },
      { vendorId: "vendor-1303-gourmet", name: "Catfish pepper soup served with boiled yam." },
      { vendorId: "vendor-1303-gourmet", name: "Mixed rice and beans with sauce served with chicken." },
      { vendorId: "vendor-1303-gourmet", name: "Edikaikong soup and poundo served with beef." },
      { vendorId: "vendor-sweet-brown", name: "Banga rice served with grilled catfish and plantain." },
      { vendorId: "vendor-sweet-brown", name: "Smoked chicken wrap." },
      { vendorId: "vendor-sweet-brown", name: "Fresh garden salad with grilled chicken strips." },
      { vendorId: "vendor-arc-kitchen", name: "Coconut rice and plantain served with chicken." },
      { vendorId: "vendor-arc-kitchen", name: "Abula (Amala, ewedu, gbegiri) served with beef." },
      { vendorId: "vendor-arc-kitchen", name: "Potato porridge served with grilled fish." },
    ],
  };

  const dayMenus: DayMenu[] = days.map((d) => {
    const entries = dayTemplates[d.dayName] || [];
    return {
      date: d.date,
      dayName: d.dayName,
      meals: entries.map((entry, idx) =>
        meal(`meal-${d.date}-${idx + 1}`, entry.vendorId, entry.name)
      ),
    };
  });

  return {
    weekStart,
    label: formatWeekLabel(weekStart),
    days: dayMenus,
    updatedAt: new Date().toISOString(),
  };
}

export function createInitialDatabase(): DatabaseSchema {
  const activeWeek = getActiveWeekStart();
  const nextWeek = addDays(activeWeek, 7);

  const currentMenu = buildDefaultWeeklyMenu(activeWeek);
  const nextMenu = buildDefaultWeeklyMenu(nextWeek);
  const nowIso = new Date().toISOString();

  // Clean fresh production directory: Primary Admin (Olivia) + IT Admin
  const staff: StaffMember[] = [
    {
      id: "staff-olivia",
      email: "olivia.ibelo@heosl.com",
      name: "Olivia Ibelo",
      department: "Corporate Services & Admin",
      role: "admin",
      active: true,
      createdAt: nowIso,
    },
    {
      id: "staff-ayo-admin",
      email: "ajumobiayomipo@gmail.com",
      name: "Ayomipo Ajumobi",
      department: "IT & Digital",
      role: "admin",
      active: true,
      createdAt: nowIso,
    },
  ];

  return {
    settings: {
      companyName: "HEOSL",
      portalTitle: "HEOSL Weekly Lunch Menu",
      adminEmail: process.env.ADMIN_EMAIL || "olivia.ibelo@heosl.com",
      instantEmailAlerts: true,
      allowDomainWildcard: true,
      allowedDomain: "heosl.com",
      cutoffMode: "weekly_until_830am",
      cutoffEnforcementEnabled: true,
      requireOtpLogin: false,
      adminPin: "2026",
      dailySummaryTimes: ["08:35"],
    },
    staff,
    vendors: DEFAULT_VENDORS,
    weeklyMenus: [currentMenu, nextMenu],
    orders: [],
    tickets: [],
    emailLogs: [],
    otpCodes: [],
    ticketCounter: 0,
    adminReadState: {
      lastSeenOrdersAt: nowIso,
      readTicketIds: [],
      readEmailIds: [],
    },
  };
}
