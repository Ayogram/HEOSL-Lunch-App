"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  flexRender,
  createColumnHelper,
  SortingState,
} from "@tanstack/react-table";
import * as XLSX from "xlsx";
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  ArrowUpDown,
  Bell,
  BellOff,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  Mail,
  Paperclip,
  Plus,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Ticket,
  Trash2,
  Upload,
  Users,
  Utensils,
} from "lucide-react";
import {
  HeritageStrataBackdrop,
  HeritageWaveDivider,
} from "./HeritageGraphics";
import { formatSlashDate, formatWeekLabel, toLocalDateString } from "@/lib/dates";
import {
  buildDemarcatedMasterWorkbook,
  buildDemarcatedVendorWorkbook,
  groupOrdersMonToFri,
} from "@/lib/vendor-excel";
import {
  AdminReadState,
  CutoffMode,
  EmailLog,
  LunchOrder,
  PortalSettings,
  SessionUser,
  StaffMember,
  SupportTicket,
  TicketStatus,
  Vendor,
  WeeklyMenu,
} from "@/lib/types";

type AdminTab = "orders" | "audit" | "menu" | "tickets" | "staff" | "emails";

interface AdminPayload {
  settings: PortalSettings;
  smtpStatus?: {
    configured: boolean;
    host: string;
    port: number;
    secure: boolean;
    user: string;
    from: string;
    alwaysCopyInboxEmail: string;
    hasPassword: boolean;
  };
  activeWeekStart?: string;
  storageStatus?: {
    isVercel: boolean;
    cloudDbConfigured: boolean;
  };
  staff: StaffMember[];
  vendors: Vendor[];
  weeklyMenus: WeeklyMenu[];
  orders: LunchOrder[];
  tickets: SupportTicket[];
  emailLogs: EmailLog[];
  adminReadState: AdminReadState;
  integrations: {
    smtpConfigured: boolean;
    resendConfigured: boolean;
    geminiConfigured: boolean;
  };
}

const columnHelper = createColumnHelper<LunchOrder>();

export default function AdminDashboard() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [loginEmail, setLoginEmail] = useState("olivia.ibelo@heosl.com");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const [data, setData] = useState<AdminPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<AdminTab>("orders");
  const [toast, setToast] = useState<string | null>(null);

  // Orders Grid filters & sorting
  const [searchQuery, setSearchQuery] = useState("");
  const [dayFilter, setDayFilter] = useState<string>("ALL");
  const [vendorFilter, setVendorFilter] = useState<string>("ALL");
  const [onlyUnsentFilter, setOnlyUnsentFilter] = useState(false);
  const [sorting, setSorting] = useState<SortingState>([
    { id: "date", desc: false },
  ]);
  const [dispatchingVendor, setDispatchingVendor] = useState<string | null>(null);
  const [lastSyncedTime, setLastSyncedTime] = useState<string>("");
  const prevOrderIdsRef = React.useRef<Set<string> | null>(null);

  // Menu uploader state
  const [selectedWeek, setSelectedWeek] = useState<string>("");
  const [selectedDayDate, setSelectedDayDate] = useState<string>("");
  const [newMealVendorId, setNewMealVendorId] = useState<string>("");
  const [newMealName, setNewMealName] = useState<string>("");
  const [newVendorName, setNewVendorName] = useState("");
  const [newVendorEmail, setNewVendorEmail] = useState("");
  const [newVendorCutoff, setNewVendorCutoff] = useState("08:30");

  // Staff whitelist form state (single + bulk add)
  const [newStaffEmail, setNewStaffEmail] = useState("");
  const [newStaffName, setNewStaffName] = useState("");
  const [newStaffDept, setNewStaffDept] = useState("");
  const [newStaffRole, setNewStaffRole] = useState<"staff" | "admin">("staff");
  const [bulkStaffText, setBulkStaffText] = useState("");
  const [bulkDefaultRole, setBulkDefaultRole] = useState<"staff" | "admin">("staff");
  const [bulkAdding, setBulkAdding] = useState(false);
  const [extraAdminEmailInput, setExtraAdminEmailInput] = useState("");

  // Email log preview, Audit Archive (A–Z) filters & live origin
  const [selectedEmailId, setSelectedEmailId] = useState<string | null>(null);
  const [originUrl, setOriginUrl] = useState<string>("");
  const [resendingEmailId, setResendingEmailId] = useState<string | null>(null);

  // Dedicated Audit Archive (A-Z) state
  const [auditSearch, setAuditSearch] = useState("");
  const [auditSort, setAuditSort] = useState<
    "az" | "za" | "newest" | "oldest" | "vendor_az"
  >("az");
  const [auditWeekFilter, setAuditWeekFilter] = useState("ALL");
  const [auditVendorFilter, setAuditVendorFilter] = useState("ALL");
  const [auditDeptFilter, setAuditDeptFilter] = useState("ALL");

  useEffect(() => {
    if (typeof window !== "undefined") {
      setOriginUrl(window.location.origin);
    }
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const loadAdminData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await fetch("/api/admin", { cache: "no-store" });
        if (!res.ok) {
          if (!silent) setData(null);
          return;
        }
        const payload = (await res.json()) as AdminPayload;

        // Detect live incoming new orders as colleagues book one by one
        const activeIds = new Set(
          payload.orders.filter((o) => o.status !== "Cancelled").map((o) => o.id)
        );
        if (prevOrderIdsRef.current) {
          let newlyArrived = 0;
          for (const id of activeIds) {
            if (!prevOrderIdsRef.current.has(id)) newlyArrived += 1;
          }
          if (newlyArrived > 0) {
            showToast(
              `Live Update: ${newlyArrived} new lunch order${
                newlyArrived === 1 ? "" : "s"
              } just came in (highlighted below)!`
            );
          }
        }
        prevOrderIdsRef.current = activeIds;
        setLastSyncedTime(
          new Date().toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          })
        );

        setData(payload);

        if (!selectedWeek && payload.weeklyMenus.length > 0) {
          const defaultWeek = payload.weeklyMenus[0];
          setSelectedWeek(defaultWeek.weekStart);
          const todayStr = toLocalDateString(new Date());
          const matchToday = defaultWeek.days.find((d) => d.date === todayStr);
          setSelectedDayDate(
            matchToday?.date ||
              defaultWeek.days[1]?.date ||
              defaultWeek.days[0]?.date ||
              ""
          );
        }
        if (!newMealVendorId && payload.vendors.length > 0) {
          setNewMealVendorId(payload.vendors[0].id);
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [selectedWeek, newMealVendorId]
  );

  // Mark orders, tickets, or emails as read so badges clear & recount on new arrivals
  const markCategoryRead = useCallback(
    async (category: "orders" | "tickets" | "emails", ids?: string[]) => {
      const res = await fetch("/api/admin", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "mark_read",
          readCategory: category,
          readIds: ids,
        }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.adminReadState) {
          setData((prev) =>
            prev ? { ...prev, adminReadState: json.adminReadState } : prev
          );
        }
      }
    },
    []
  );

  // Live auto-update poll every 8 seconds so one-by-one bookings appear automatically
  useEffect(() => {
    if (!user || user.role !== "admin") return;
    const interval = setInterval(() => {
      loadAdminData(true);
    }, 8000);
    return () => clearInterval(interval);
  }, [user, loadAdminData]);

  const checkAuth = useCallback(async () => {
    try {
      const res = await fetch("/api/auth", { cache: "no-store" });
      const json = await res.json();
      setUser(json.user || null);
      if (json.user?.role === "admin") {
        await loadAdminData();
      }
    } finally {
      setAuthChecked(true);
    }
  }, [loadAdminData]);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  const handleAdminSignIn = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setLoggingIn(true);
    setLoginError(null);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "login", email: loginEmail.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Sign-in failed");
      if (json.user?.role !== "admin") {
        throw new Error(
          `Signed in as ${json.user?.email}, which is a standard staff account. Only Olivia or assigned Admin accounts can open /admin.`
        );
      }
      setUser(json.user);
      await loadAdminData();
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : "Admin sign-in failed");
    } finally {
      setLoggingIn(false);
    }
  };

  const updateSettings = async (patch: Partial<PortalSettings>, message: string) => {
    const res = await fetch("/api/admin", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "update_settings", settings: patch }),
    });
    if (res.ok) {
      await loadAdminData();
      showToast(message);
    }
  };

  // Live Excel Grid stays strictly scoped to the full active Monday–Friday week
  // (automatically rolls over fresh next Monday; all historical weeks live permanently in Audit Archive A–Z)
  const currentWeekStart = data?.activeWeekStart || "";

  const filteredOrders = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.orders.filter((o) => {
      if (o.status === "Cancelled") return false;
      if (currentWeekStart && o.weekStart !== currentWeekStart) return false;
      if (onlyUnsentFilter && o.sentToVendorAt) return false;
      if (dayFilter !== "ALL" && o.date !== dayFilter && o.dayName !== dayFilter)
        return false;
      if (vendorFilter !== "ALL" && o.vendorName !== vendorFilter) return false;
      if (q) {
        const hay = `${o.staffName} ${o.staffEmail} ${o.department} ${o.vendorName} ${o.mealName} ${o.dayName} ${o.date}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    data,
    searchQuery,
    dayFilter,
    vendorFilter,
    onlyUnsentFilter,
    currentWeekStart,
  ]);

  // All unsent orders for the active week, grouped Mon -> Fri
  const unsentOrdersAll = useMemo(() => {
    if (!data) return [];
    return data.orders.filter(
      (o) =>
        o.status !== "Cancelled" &&
        !o.sentToVendorAt &&
        (!currentWeekStart || o.weekStart === currentWeekStart)
    );
  }, [data, currentWeekStart]);

  const unsentByDayGroups = useMemo(
    () => groupOrdersMonToFri(unsentOrdersAll),
    [unsentOrdersAll]
  );

  // Auto-sorted Orders by Vendor for the active week (tracks total + unsent counts)
  const vendorSortedOrders = useMemo(() => {
    const map = new Map<
      string,
      {
        total: number;
        unsentCount: number;
        orders: LunchOrder[];
        meals: Map<string, number>;
      }
    >();
    if (data) {
      for (const v of data.vendors) {
        map.set(v.name, { total: 0, unsentCount: 0, orders: [], meals: new Map() });
      }
    }
    if (!data) return map;
    for (const o of data.orders) {
      if (o.status === "Cancelled") continue;
      if (currentWeekStart && o.weekStart !== currentWeekStart) continue;
      if (dayFilter !== "ALL" && o.date !== dayFilter && o.dayName !== dayFilter)
        continue;
      if (!map.has(o.vendorName)) {
        map.set(o.vendorName, {
          total: 0,
          unsentCount: 0,
          orders: [],
          meals: new Map(),
        });
      }
      const entry = map.get(o.vendorName)!;
      entry.total += 1;
      if (!o.sentToVendorAt) entry.unsentCount += 1;
      entry.orders.push(o);
      entry.meals.set(o.mealName, (entry.meals.get(o.mealName) || 0) + 1);
    }
    return map;
  }, [data, dayFilter, currentWeekStart]);

  // Dedicated Audit Archive (A–Z) across ALL weeks ever recorded
  const auditMeta = useMemo(() => {
    if (!data) return { weeks: [] as string[], depts: [] as string[] };
    const weeks = Array.from(
      new Set(data.orders.map((o) => o.weekStart).filter(Boolean))
    ).sort((a, b) => b.localeCompare(a));
    const depts = Array.from(
      new Set(data.orders.map((o) => o.department).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));
    return { weeks, depts };
  }, [data]);

  const auditedOrders = useMemo(() => {
    if (!data) return [];
    const q = auditSearch.trim().toLowerCase();
    const list = data.orders.filter((o) => {
      if (auditWeekFilter !== "ALL" && o.weekStart !== auditWeekFilter)
        return false;
      if (auditVendorFilter !== "ALL" && o.vendorName !== auditVendorFilter)
        return false;
      if (auditDeptFilter !== "ALL" && o.department !== auditDeptFilter)
        return false;
      if (q) {
        const hay = `${o.staffName} ${o.staffEmail} ${o.department} ${o.vendorName} ${o.mealName} ${o.dayName} ${o.date} ${o.bookingGroupId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (auditSort === "az") {
        return (
          a.staffName.localeCompare(b.staffName) ||
          a.date.localeCompare(b.date)
        );
      }
      if (auditSort === "za") {
        return (
          b.staffName.localeCompare(a.staffName) ||
          b.date.localeCompare(a.date)
        );
      }
      if (auditSort === "newest") {
        return b.submittedAt.localeCompare(a.submittedAt);
      }
      if (auditSort === "oldest") {
        return a.submittedAt.localeCompare(b.submittedAt);
      }
      return (
        a.vendorName.localeCompare(b.vendorName) ||
        a.staffName.localeCompare(b.staffName)
      );
    });
  }, [
    data,
    auditSearch,
    auditWeekFilter,
    auditVendorFilter,
    auditDeptFilter,
    auditSort,
  ]);

  const exportAuditLedger = (format: "xlsx" | "csv") => {
    const rows = auditedOrders.map((o, idx) => ({
      "#": idx + 1,
      "Staff Name": o.staffName,
      Email: o.staffEmail,
      Department: o.department,
      Week: formatWeekLabel(o.weekStart),
      Day: o.dayName,
      Date: formatSlashDate(o.date),
      Vendor: o.vendorName,
      "Selected Meal": o.mealName,
      "Booking Ref": o.bookingGroupId,
      "Order State": o.status === "Cancelled" ? "Cancelled" : "Active",
      "Dispatched to Vendor": o.sentToVendorAt
        ? new Date(o.sentToVendorAt).toLocaleString()
        : "Not Sent Yet",
      "Submitted At": new Date(o.submittedAt).toLocaleString(),
    }));

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        rows.length > 0 ? rows : [{ Note: "No audit records matching filter" }]
      ),
      "Full A-Z Audit Ledger"
    );

    if (format === "xlsx") {
      // Sheet 2: A–Z Staff Summary for Finance / HR Auditing
      const byStaff = new Map<
        string,
        { name: string; email: string; department: string; totalMeals: number }
      >();
      for (const o of auditedOrders) {
        if (o.status === "Cancelled") continue;
        const key = o.staffEmail.toLowerCase();
        const curr = byStaff.get(key) || {
          name: o.staffName,
          email: o.staffEmail,
          department: o.department,
          totalMeals: 0,
        };
        curr.totalMeals += 1;
        byStaff.set(key, curr);
      }
      const staffSummaryRows = Array.from(byStaff.values())
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((s, idx) => ({
          "#": idx + 1,
          "Staff Name (A–Z)": s.name,
          Email: s.email,
          Department: s.department,
          "Total Meals Ordered": s.totalMeals,
        }));
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          staffSummaryRows.length > 0
            ? staffSummaryRows
            : [{ Note: "No active staff totals" }]
        ),
        "Staff Totals (A-Z)"
      );
    }

    const stamp = toLocalDateString(new Date());
    XLSX.writeFile(wb, `HEOSL-Lunch-Audit-A-Z-${stamp}.${format}`);
    showToast(`Exported ${rows.length} audited records as .${format}`);
  };

  // Unique dates for day filter dropdown
  const availableOrderDates = useMemo(() => {
    if (!data) return [];
    const map = new Map<string, string>();
    for (const wm of data.weeklyMenus) {
      for (const d of wm.days) {
        map.set(d.date, `${d.dayName} (${formatSlashDate(d.date)})`);
      }
    }
    for (const o of data.orders) {
      if (!map.has(o.date)) {
        map.set(o.date, `${o.dayName} (${formatSlashDate(o.date)})`);
      }
    }
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [data]);

  // TanStack Table Columns (Excel-Style Grid)
  const columns = useMemo(
    () => [
      columnHelper.accessor("submittedAt", {
        header: "Timestamp",
        cell: (info) => (
          <span className="font-mono text-[11px] text-slate-600 whitespace-nowrap">
            {new Date(info.getValue()).toLocaleString([], {
              month: "short",
              day: "2-digit",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
        ),
      }),
      columnHelper.accessor("staffName", {
        header: "Staff Name",
        cell: (info) => {
          const ord = info.row.original;
          const isUnsent = !ord.sentToVendorAt;
          return (
            <div className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="font-semibold text-slate-900">
                {info.getValue()}
              </span>
              {isUnsent ? (
                <span className="text-[9px] font-extrabold uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-200 text-amber-950 border border-amber-400">
                  Not Sent
                </span>
              ) : (
                <span
                  title={`Sent to vendor at ${new Date(ord.sentToVendorAt!).toLocaleString()}`}
                  className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200"
                >
                  Sent ✓
                </span>
              )}
            </div>
          );
        },
      }),
      columnHelper.accessor("staffEmail", {
        header: "Email",
        cell: (info) => (
          <span className="text-slate-600 text-xs whitespace-nowrap">
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor("department", {
        header: "Department",
        cell: (info) => (
          <span className="text-slate-600 text-xs whitespace-nowrap">
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor("date", {
        header: "Day",
        cell: (info) => {
          const row = info.row.original;
          return (
            <span className="whitespace-nowrap">
              <strong className="text-slate-900">{row.dayName.slice(0, 3)}</strong>{" "}
              <span className="text-slate-500 text-xs">
                {formatSlashDate(row.date)}
              </span>
            </span>
          );
        },
      }),
      columnHelper.accessor("vendorName", {
        header: "Vendor",
        cell: (info) => (
          <span className="inline-block px-2 py-0.5 rounded bg-heosl-50 text-heosl-900 border border-heosl-200 text-[11px] font-bold whitespace-nowrap">
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor("mealName", {
        header: "Selected Meal",
        cell: (info) => (
          <div className="min-w-[230px] text-xs text-slate-800">
            {info.getValue()}
            {info.row.original.notes && (
              <div className="text-[11px] text-amber-700 font-medium">
                Note: {info.row.original.notes}
              </div>
            )}
          </div>
        ),
      }),
    ],
    []
  );

  const table = useReactTable({
    data: filteredOrders,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  // 1-Click Export Master Sheet sorted & demarcated Monday -> Friday (.xlsx or .csv)
  const exportToExcel = (format: "xlsx" | "csv") => {
    const stamp = toLocalDateString(new Date());
    if (format === "xlsx") {
      const wb = buildDemarcatedMasterWorkbook(filteredOrders);
      XLSX.writeFile(wb, `HEOSL-Lunch-Orders-Mon-Fri-${stamp}.xlsx`);
      showToast(`Exported ${filteredOrders.length} orders demarcated Mon – Fri (.xlsx)`);
      return;
    }

    const groups = groupOrdersMonToFri(filteredOrders);
    const flatSorted = groups.flatMap((g) => g.orders);
    const rows = flatSorted.map((o, idx) => ({
      "#": idx + 1,
      Timestamp: new Date(o.submittedAt).toLocaleString(),
      "Staff Name": o.staffName,
      Email: o.staffEmail,
      Department: o.department,
      Day: o.dayName,
      Date: formatSlashDate(o.date),
      Vendor: o.vendorName,
      "Selected Meal": o.mealName,
      Dispatched: o.sentToVendorAt ? "Sent" : "Not Sent",
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), "Orders");
    XLSX.writeFile(wb, `HEOSL-Lunch-Orders-${stamp}.csv`);
    showToast(`Exported ${rows.length} rows as .csv`);
  };

  // Download privacy-safe Mon–Fri demarcated Excel sheet for a single vendor (NO staff emails!)
  const downloadVendorExcel = (vendor: Vendor, onlyUnsent = false) => {
    const entry = vendorSortedOrders.get(vendor.name);
    const orders = (entry?.orders || []).filter(
      (o) => !onlyUnsent || !o.sentToVendorAt
    );
    if (orders.length === 0) {
      showToast(
        onlyUnsent
          ? `All orders for ${vendor.name} have already been sent!`
          : `No active orders for ${vendor.name} matching current date filter.`
      );
      return;
    }
    const wb = buildDemarcatedVendorWorkbook(vendor.name, orders, onlyUnsent);
    const slug = vendor.name.replace(/[^A-Z0-9]+/gi, "-");
    const dateTag = dayFilter === "ALL" ? toLocalDateString(new Date()) : dayFilter;
    const suffix = onlyUnsent ? "-UPDATE" : "";
    XLSX.writeFile(wb, `HEOSL-${slug}-Orders-${dateTag}${suffix}.xlsx`);
    showToast(
      `Downloaded Mon–Fri demarcated Excel sheet for ${vendor.name} (staff emails excluded).`
    );
  };

  // Automatically sort Mon–Fri & send privacy-safe Excel sheet directly to vendor email address(es)
  const handleSendVendorOrders = async (options?: {
    vendorId?: string;
    targetDate?: string;
    onlyUnsent?: boolean;
  }) => {
    const key = `${options?.vendorId || "ALL"}-${options?.targetDate || dayFilter}-${
      options?.onlyUnsent ? "unsent" : "all"
    }`;
    setDispatchingVendor(key);
    try {
      const res = await fetch("/api/admin", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "send_vendor_orders",
          vendorId: options?.vendorId,
          targetDate: options?.targetDate ?? dayFilter,
          onlyUnsent: Boolean(options?.onlyUnsent),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json.error || "Could not send vendor Excel sheet.");
        return;
      }
      await loadAdminData(true);
      const count = json.dispatched?.length || 0;
      if (count === 1) {
        const d = json.dispatched[0];
        showToast(
          `Sent ${d.filename} (${d.orderCount} order${
            d.orderCount === 1 ? "" : "s"
          }) to ${d.vendorName} (${d.vendorEmail}) — Mon–Fri demarcated, no staff emails!`
        );
      } else {
        showToast(
          `Auto-sorted & sent demarcated Mon–Fri Excel sheets to ${count} vendor kitchens (${json.dispatchedOrderCount} orders marked Sent)!`
        );
      }
    } finally {
      setDispatchingVendor(null);
    }
  };

  // Menu Uploader Helpers
  const activeWeekObj = useMemo(
    () => data?.weeklyMenus.find((w) => w.weekStart === selectedWeek) || data?.weeklyMenus[0],
    [data, selectedWeek]
  );

  const activeDayObj = useMemo(
    () =>
      activeWeekObj?.days.find((d) => d.date === selectedDayDate) ||
      activeWeekObj?.days[0],
    [activeWeekObj, selectedDayDate]
  );

  const handleAddMeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWeekObj || !activeDayObj || !newMealVendorId || !newMealName.trim())
      return;
    const res = await fetch("/api/menu", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "add_meal",
        weekStart: activeWeekObj.weekStart,
        date: activeDayObj.date,
        vendorId: newMealVendorId,
        mealName: newMealName.trim(),
      }),
    });
    if (res.ok) {
      setNewMealName("");
      await loadAdminData();
      showToast("Dish added to weekly menu.");
    }
  };

  const handleDeleteMeal = async (date: string, mealId: string) => {
    if (!activeWeekObj) return;
    const res = await fetch("/api/menu", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "delete_meal",
        weekStart: activeWeekObj.weekStart,
        date,
        mealId,
      }),
    });
    if (res.ok) {
      await loadAdminData();
      showToast("Dish removed from menu.");
    }
  };

  const downloadMenuTemplate = () => {
    const sample = [
      { Day: "Monday", Vendor: "IKOOKOMI", Meal: "Ofada rice and ayamase sauce served with beef." },
      { Day: "Monday", Vendor: "1303 GOURMET", Meal: "Jollof rice and coleslaw served with grilled chicken." },
      { Day: "Tuesday", Vendor: "IKOOKOMI", Meal: "Boiled yam and fish sauce served with chicken." },
      { Day: "Tuesday", Vendor: "1303 GOURMET", Meal: "Mixed rice and beans with sauce served with chicken." },
      { Day: "Tuesday", Vendor: "1303 GOURMET", Meal: "Edikaikong soup and poundo served with cowleg." },
      { Day: "Tuesday", Vendor: "SWEET BROWN KITCHEN", Meal: "White rice and peppered fresh fish stew served with mixed veggies." },
      { Day: "Tuesday", Vendor: "SWEET BROWN KITCHEN", Meal: "Smoked chicken salad." },
      { Day: "Tuesday", Vendor: "ARC KITCHEN", Meal: "Coconut rice and plantain served with chicken." },
      { Day: "Wednesday", Vendor: "ARC KITCHEN", Meal: "Efo riro soup and poundo served with beef." },
    ];
    const ws = XLSX.utils.json_to_sheet(sample);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Weekly Menu");
    XLSX.writeFile(wb, "HEOSL-Weekly-Menu-Template.xlsx");
  };

  const handleExcelMenuUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeWeekObj) return;

    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet);

      const mappedRows = rawRows
        .map((r) => {
          const day = String(r.Day ?? r.day ?? r.Date ?? r.date ?? "").trim();
          const vendor = String(r.Vendor ?? r.vendor ?? r.Kitchen ?? r.kitchen ?? "").trim();
          const meal = String(r.Meal ?? r.meal ?? r.Dish ?? r.dish ?? r.Food ?? "").trim();
          return { day, vendor, meal };
        })
        .filter((r) => r.day && r.vendor && r.meal);

      if (mappedRows.length === 0) {
        showToast("No valid rows found. Use columns: Day | Vendor | Meal.");
        return;
      }

      const res = await fetch("/api/menu", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "bulk_import",
          weekStart: activeWeekObj.weekStart,
          rows: mappedRows,
        }),
      });
      if (res.ok) {
        await loadAdminData();
        showToast(
          `Uploaded ${mappedRows.length} dishes into ${activeWeekObj.label}!`
        );
      }
    } finally {
      e.target.value = "";
    }
  };

  const handleUpsertVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newVendorName.trim()) return;
    const [h, m] = newVendorCutoff.split(":").map(Number);
    const res = await fetch("/api/admin", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "upsert_vendor",
        vendor: {
          name: newVendorName.trim(),
          email: newVendorEmail.trim() || undefined,
          cutoffHour: Number.isFinite(h) ? h : 8,
          cutoffMinute: Number.isFinite(m) ? m : 30,
        },
      }),
    });
    if (res.ok) {
      setNewVendorName("");
      setNewVendorEmail("");
      await loadAdminData();
      showToast("Partner kitchen added.");
    }
  };

  const handleVendorFieldUpdate = async (
    vendor: Vendor,
    patch: { email?: string; timeVal?: string }
  ) => {
    let hour = vendor.cutoffHour;
    let minute = vendor.cutoffMinute;
    if (patch.timeVal) {
      const [h, m] = patch.timeVal.split(":").map(Number);
      if (Number.isFinite(h)) hour = h;
      if (Number.isFinite(m)) minute = m;
    }
    const res = await fetch("/api/admin", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "upsert_vendor",
        vendor: {
          id: vendor.id,
          name: vendor.name,
          email: patch.email !== undefined ? patch.email : vendor.email,
          cutoffHour: hour,
          cutoffMinute: minute,
        },
      }),
    });
    if (res.ok) {
      await loadAdminData(true);
      showToast(`Updated ${vendor.name} settings.`);
    }
  };

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStaffEmail.trim()) return;
    const res = await fetch("/api/admin", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "add_staff",
        staff: {
          email: newStaffEmail.trim(),
          name: newStaffName.trim(),
          department: newStaffDept.trim(),
          role: newStaffRole,
        },
      }),
    });
    if (res.ok) {
      setNewStaffEmail("");
      setNewStaffName("");
      setNewStaffDept("");
      await loadAdminData();
      showToast("Staff account added to approved whitelist.");
    }
  };

  // Bulk add dozens/hundreds of staff at once (newline / comma / semicolon paste)
  const handleBulkAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = bulkStaffText.trim();
    if (!raw) return;

    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const parsedList: Array<{
      email: string;
      name?: string;
      department?: string;
      role: "staff" | "admin";
    }> = [];

    for (const line of lines) {
      // Check if line contains multiple emails separated by comma/semicolon
      const tokens = line.split(/[;,]+/).map((t) => t.trim()).filter(Boolean);
      const emailTokens = tokens.filter((t) => t.includes("@"));
      if (emailTokens.length > 1) {
        for (const em of emailTokens) {
          parsedList.push({ email: em, role: bulkDefaultRole });
        }
      } else if (emailTokens.length === 1) {
        const emailIdx = tokens.findIndex((t) => t.includes("@"));
        const email = tokens[emailIdx];
        const others = tokens.filter((_, idx) => idx !== emailIdx);
        parsedList.push({
          email,
          name: others[0] || undefined,
          department: others[1] || undefined,
          role: bulkDefaultRole,
        });
      }
    }

    if (parsedList.length === 0) {
      showToast("No valid email addresses found to add.");
      return;
    }

    setBulkAdding(true);
    try {
      const res = await fetch("/api/admin", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "bulk_add_staff",
          staffList: parsedList,
        }),
      });
      if (res.ok) {
        setBulkStaffText("");
        await loadAdminData();
        showToast(
          `Added ${parsedList.length} staff member${parsedList.length === 1 ? "" : "s"} to the Approved Whitelist!`
        );
      }
    } finally {
      setBulkAdding(false);
    }
  };

  const downloadStaffTemplate = () => {
    const sample = [
      { Email: "ada.obi@heosl.com", Name: "Ada Obi", Department: "Finance", Role: "staff" },
      { Email: "ibrahim.musa@heosl.com", Name: "Ibrahim Musa", Department: "Engineering", Role: "staff" },
      { Email: "grace.eze@heosl.com", Name: "Grace Eze", Department: "Corporate Services", Role: "admin" },
    ];
    const ws = XLSX.utils.json_to_sheet(sample);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Staff Whitelist");
    XLSX.writeFile(wb, "HEOSL-Staff-Whitelist-Template.xlsx");
  };

  const handleBulkStaffFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
      const staffList = rows
        .map((r) => {
          const email = String(r.Email ?? r.email ?? r.Mail ?? "").trim();
          const name = String(r.Name ?? r.name ?? r["Full Name"] ?? "").trim();
          const department = String(r.Department ?? r.department ?? r.Dept ?? "").trim();
          const roleRaw = String(r.Role ?? r.role ?? "").trim().toLowerCase();
          return {
            email,
            name: name || undefined,
            department: department || undefined,
            role: (roleRaw === "admin" ? "admin" : bulkDefaultRole) as "staff" | "admin",
          };
        })
        .filter((s) => s.email && s.email.includes("@"));

      if (staffList.length === 0) {
        showToast("No valid emails found in uploaded file (use column: Email).");
        return;
      }

      const res = await fetch("/api/admin", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "bulk_add_staff", staffList }),
      });
      if (res.ok) {
        await loadAdminData();
        showToast(`Imported ${staffList.length} staff accounts from Excel/CSV!`);
      }
    } finally {
      e.target.value = "";
    }
  };

  const handleResendToInbox = async (emailLogId: string) => {
    setResendingEmailId(emailLogId);
    try {
      const res = await fetch("/api/admin", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "resend_email", emailLogId }),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json.error || "Could not send email to live inbox.");
        return;
      }
      await loadAdminData(true);
      showToast("Email + Excel attachment delivered to live inbox!");
    } finally {
      setResendingEmailId(null);
    }
  };

  const handleTicketStatusUpdate = async (
    ticketId: string,
    status: TicketStatus,
    adminNotes?: string
  ) => {
    const res = await fetch("/api/support", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticketId, status, adminNotes }),
    });
    if (res.ok) {
      await loadAdminData();
      showToast(`Ticket ${ticketId} marked as ${status}.`);
    }
  };

  // Loading state
  if (!authChecked) {
    return (
      <div className="heritage-navy-surface min-h-screen flex items-center justify-center p-6 overflow-hidden">
        <HeritageStrataBackdrop className="absolute inset-0 w-full h-full" opacity={0.12} />
        <div className="relative z-10 bg-white/95 rounded-2xl shadow-2xl px-7 py-5 flex items-center gap-3 text-sm text-heosl-800 font-semibold">
          <div className="w-4 h-4 border-2 border-heosl-600 border-t-transparent rounded-full animate-spin" />
          Checking administrator credentials...
        </div>
      </div>
    );
  }

  // Protected Flagship Split-Screen Admin Sign-In Gate
  if (!user || user.role !== "admin") {
    return (
      <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12">
        {/* Left Brand Hero Panel */}
        <section className="heritage-navy-surface lg:col-span-7 text-white px-7 py-10 sm:px-12 lg:px-14 lg:py-12 flex flex-col justify-between overflow-hidden">
          <HeritageStrataBackdrop
            className="absolute inset-0 w-full h-full"
            opacity={0.14}
          />

          <div className="relative z-10">
            <div className="inline-block bg-white rounded-xl p-2.5 shadow-lg">
              <img
                src="/heosl-logo.jpg"
                alt="HERITAGE HEOSL Logo"
                className="h-16 sm:h-20 w-auto object-contain"
              />
            </div>
          </div>

          <div className="relative z-10 my-10 lg:my-0 max-w-xl">
            <div className="text-[11px] font-bold uppercase tracking-[0.22em] text-blue-200/90 mb-3">
              CORPORATE LUNCH OPERATIONS
            </div>
            <h1 className="font-heritage text-3xl sm:text-4xl lg:text-[42px] font-bold leading-[1.15] text-white">
              Lunch Operations &amp;
              <br />
              Dispatch for HERITAGE
            </h1>

            <HeritageWaveDivider
              color="#FFFFFF"
              width={230}
              split
              className="my-5 opacity-85"
            />

            <p className="text-sm sm:text-[15px] text-blue-100/90 leading-relaxed max-w-lg">
              Manage weekly partner kitchen menus, monitor live Excel-style
              bookings, auto-sort Mon–Fri vendor sheets without exposing staff
              emails, and resolve escalated staff requests from one executive
              workspace.
            </p>
          </div>

          <div className="relative z-10 pt-6 border-t border-white/15 grid grid-cols-3 gap-4 max-w-xl">
            <div>
              <div className="text-xs sm:text-sm font-bold text-white">
                Mon–Fri Excel
              </div>
              <div className="text-[11px] text-blue-200/80 mt-0.5 leading-snug">
                Demarcated privacy-safe vendor sheets
              </div>
            </div>
            <div>
              <div className="text-xs sm:text-sm font-bold text-white">
                Live Auto-Sync
              </div>
              <div className="text-[11px] text-blue-200/80 mt-0.5 leading-snug">
                Instant alerts &amp; unsent order reminders
              </div>
            </div>
            <div>
              <div className="text-xs sm:text-sm font-bold text-white">
                Direct Dispatch
              </div>
              <div className="text-[11px] text-blue-200/80 mt-0.5 leading-snug">
                1-click Excel emails straight to kitchens
              </div>
            </div>
          </div>
        </section>

        {/* Right Clean Alabaster Admin Sign-In Card */}
        <section className="lg:col-span-5 bg-[#f6f8fc] flex flex-col items-center justify-center p-6 sm:p-10">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-[0_18px_50px_rgba(20,33,77,0.09)] border border-slate-200/80 p-7 sm:p-9">
            <h2 className="font-heritage text-2xl font-bold text-slate-900">
              Admin Sign In
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-1.5 leading-relaxed">
              Sign in with your authorized HERITAGE (HEOSL) administrator
              account.
            </p>

            <HeritageWaveDivider color="#1D306C" width={140} className="my-4" />

            <form onSubmit={handleAdminSignIn} className="space-y-4 mt-2">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.12em] text-slate-600 mb-1.5">
                  ADMIN WORK EMAIL
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-heosl-600/70 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="olivia.ibelo@heosl.com"
                    className="w-full pl-10 pr-4 py-3 rounded-xl border border-heosl-200 bg-[#ebf0fa] text-sm text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-heosl-600 transition"
                  />
                </div>
              </div>
              {loginError && (
                <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5">
                  {loginError}
                </div>
              )}
              <button
                type="submit"
                disabled={loggingIn}
                className="w-full py-3 rounded-xl bg-heosl-600 hover:bg-heosl-800 text-white text-sm font-semibold shadow-md transition cursor-pointer"
              >
                {loggingIn ? "Signing in..." : "Sign In to Admin Portal"}
              </button>
            </form>

            <div className="mt-6 bg-[#f7f9fc] border border-slate-200/80 rounded-xl px-3.5 py-3 flex items-start gap-2.5 text-[11px] text-slate-500 leading-relaxed">
              <ShieldCheck className="w-4 h-4 text-heosl-600 shrink-0 mt-0.5" />
              <span>
                Restricted to <strong>olivia.ibelo@heosl.com</strong> and
                colleagues assigned <strong>Admin</strong> privileges.
              </span>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 text-center">
              <Link
                href="/book"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-heosl-600 hover:text-heosl-900"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Go to Staff Weekly Booking Form
              </Link>
            </div>
          </div>
        </section>
      </div>
    );
  }

  // Unread counters: clear once read/opened and count up again when new items arrive
  const readTicketSet = new Set(data?.adminReadState?.readTicketIds || []);
  const readEmailSet = new Set(data?.adminReadState?.readEmailIds || []);
  const lastSeenOrdersMs = data?.adminReadState?.lastSeenOrdersAt
    ? new Date(data.adminReadState.lastSeenOrdersAt).getTime()
    : 0;

  const unreadOrdersCount =
    data?.orders.filter(
      (o) =>
        o.status !== "Cancelled" &&
        new Date(o.submittedAt).getTime() > lastSeenOrdersMs
    ).length || 0;

  const unreadTicketsCount =
    data?.tickets.filter((t) => !readTicketSet.has(t.id)).length || 0;

  const unreadEmailsCount =
    data?.emailLogs.filter((e) => !readEmailSet.has(e.id)).length || 0;

  const handleTabSwitch = (tab: AdminTab) => {
    setActiveTab(tab);
    if (tab === "orders" && unreadOrdersCount > 0) {
      markCategoryRead("orders");
    } else if (tab === "tickets" && unreadTicketsCount > 0) {
      markCategoryRead("tickets");
    } else if (tab === "emails" && data && data.emailLogs.length > 0) {
      const firstEmail =
        data.emailLogs.find((e) => e.id === selectedEmailId) ||
        data.emailLogs[0];
      if (firstEmail && !readEmailSet.has(firstEmail.id)) {
        markCategoryRead("emails", [firstEmail.id]);
      }
    }
  };

  return (
    <div className="heritage-app-canvas min-h-screen pb-16">
      {/* Top Executive Heritage Navy Command Header with Subsurface Strata */}
      <header className="sticky top-0 z-30 heritage-navy-surface text-white border-b border-heosl-800 shadow-lg overflow-hidden">
        <HeritageStrataBackdrop
          className="absolute inset-0 w-full h-full"
          opacity={0.1}
        />
        <div className="relative z-10 max-w-[1440px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href="/book"
              className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-blue-100 hover:text-white transition"
              title="Open Staff Weekly Booking Portal"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div className="bg-white rounded-lg px-2 py-1 shadow-sm shrink-0">
              <img
                src="/heosl-logo.jpg"
                alt="HERITAGE HEOSL Logo"
                className="h-8 w-auto object-contain"
              />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-heritage text-lg font-bold tracking-tight">
                  HERITAGE Lunch Operations
                </h1>
              </div>
              <p className="text-[11px] text-blue-200">
                Signed in as{" "}
                <span className="text-white font-semibold">
                  {user.email}
                </span>
              </p>
            </div>
          </div>

          {/* PROMINENT INSTANT EMAIL ALERTS TOGGLE SWITCH */}
          {data && (
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-3 bg-heosl-800/90 border border-heosl-700 rounded-xl px-3.5 py-2">
                {data.settings.instantEmailAlerts ? (
                  <Bell className="w-4 h-4 text-sky-300" />
                ) : (
                  <BellOff className="w-4 h-4 text-slate-400" />
                )}
                <div className="text-xs">
                  <div className="font-bold text-white leading-none">
                    Instant Email Alerts
                  </div>
                  <div className="text-[10px] text-heosl-200 mt-0.5">
                    {data.settings.instantEmailAlerts
                      ? `ON — Emailing ${data.settings.adminEmail} per order`
                      : "OFF — Silently logging to Excel grid only"}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={data.settings.instantEmailAlerts}
                  onClick={() =>
                    updateSettings(
                      {
                        instantEmailAlerts: !data.settings.instantEmailAlerts,
                      },
                      !data.settings.instantEmailAlerts
                        ? "Instant Email Alerts turned ON — every booking will email you."
                        : "Instant Email Alerts turned OFF — bookings silently populate your live Excel grid."
                    )
                  }
                  className={`relative inline-flex h-6 w-12 shrink-0 items-center rounded-full transition cursor-pointer ${
                    data.settings.instantEmailAlerts
                      ? "bg-emerald-500"
                      : "bg-slate-600"
                  }`}
                >
                  <span
                    className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition ${
                      data.settings.instantEmailAlerts
                        ? "translate-x-6.5"
                        : "translate-x-1"
                    }`}
                  />
                </button>
              </div>

              {lastSyncedTime && (
                <div className="hidden md:flex items-center gap-1.5 text-[11px] text-heosl-200 px-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  Live • {lastSyncedTime}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Navigation Tabs Bar (badges show UNREAD counts; clear when read & recount on new arrivals) */}
        <div className="relative z-10 max-w-[1440px] mx-auto px-4 sm:px-6 flex items-center gap-0.5 overflow-x-auto border-t border-white/15">
          {[
            {
              id: "orders",
              label: "Live Excel Grid",
              icon: FileSpreadsheet,
              badge: unreadOrdersCount > 0 ? unreadOrdersCount : undefined,
              badgeHighlight: true,
            },
            {
              id: "menu",
              label: "Weekly Menu & Vendors",
              icon: Utensils,
            },
            {
              id: "tickets",
              label: "AI Support Tickets",
              icon: Ticket,
              badge: unreadTicketsCount > 0 ? unreadTicketsCount : undefined,
              badgeRed: true,
            },
            {
              id: "staff",
              label: "Staff Whitelist & Settings",
              icon: Users,
            },
            {
              id: "emails",
              label: "Email Outbox Log",
              icon: Mail,
              badge: unreadEmailsCount > 0 ? unreadEmailsCount : undefined,
              badgeHighlight: true,
            },
            {
              id: "audit",
              label: "Audit Archive (A–Z)",
              icon: Archive,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => handleTabSwitch(tab.id as AdminTab)}
                className={`flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold border-b-2 whitespace-nowrap transition cursor-pointer ${
                  active
                    ? "border-sky-300 text-white bg-heosl-800/80"
                    : "border-transparent text-heosl-200 hover:text-white"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
                {typeof tab.badge === "number" && tab.badge > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                      tab.badgeRed
                        ? "bg-rose-500 text-white"
                        : "bg-sky-400 text-heosl-950"
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </header>

      {/* Toast Feedback */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 bg-slate-900 text-white text-xs font-semibold px-4 py-3 rounded-xl shadow-xl border border-emerald-500/40 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          {toast}
        </div>
      )}

      {!data ? (
        <div className="max-w-7xl mx-auto p-8 text-center text-sm text-slate-500">
          Loading dashboard data...
        </div>
      ) : (
        <main className="max-w-[1440px] mx-auto px-4 sm:px-6 pt-6 space-y-5">
          {/* =================================================================
              TAB 1: LIVE EXCEL-STYLE ORDERS GRID (STAYS ALL ACTIVE WEEK MON–FRI)
             ================================================================= */}
          {activeTab === "orders" && (
            <>
              {/* Active Workweek Retention Bar */}
              {currentWeekStart && (
                <div className="bg-white/95 border border-heosl-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs shadow-2xs">
                  <div className="flex items-center gap-2 text-heosl-900 font-semibold">
                    <FileSpreadsheet className="w-4 h-4 text-heosl-600" />
                    Active Week Grid:{" "}
                    <span className="font-bold text-heosl-700">
                      {formatWeekLabel(currentWeekStart)}
                    </span>
                    <span className="text-slate-500 font-normal hidden sm:inline">
                      • Stays populated Mon–Fri and resets automatically next Monday
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab("audit")}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-heosl-600 hover:text-heosl-900 cursor-pointer"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    Open Full Audit Archive (A–Z) →
                  </button>
                </div>
              )}
              {/* LIVE UNSENT ORDERS REMINDER BANNER (Per-Day Quick Send + Unsent Highlighting) */}
              {unsentOrdersAll.length > 0 ? (
                <section className="bg-amber-50 border-2 border-amber-300 rounded-xl p-4 shadow-xs space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <div className="text-sm font-extrabold text-amber-950">
                          Reminder: {unsentOrdersAll.length} New Order
                          {unsentOrdersAll.length === 1 ? "" : "s"} Not Yet Sent
                          to Vendors
                        </div>
                        <p className="text-xs text-amber-900 mt-0.5">
                          Unsent orders are highlighted in amber in the Excel
                          sheet below. Send a specific day&apos;s new orders or
                          dispatch all unsent updates (demarcated Mon – Fri) now:
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setOnlyUnsentFilter((v) => !v)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                          onlyUnsentFilter
                            ? "bg-amber-600 text-white border-amber-700"
                            : "bg-white text-amber-900 border-amber-300 hover:bg-amber-100"
                        }`}
                      >
                        {onlyUnsentFilter
                          ? "Showing Unsent Only ✓"
                          : `Highlight / Filter Unsent (${unsentOrdersAll.length})`}
                      </button>
                      <button
                        type="button"
                        disabled={dispatchingVendor !== null}
                        onClick={() =>
                          handleSendVendorOrders({
                            targetDate: "ALL",
                            onlyUnsent: true,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-heosl-600 hover:bg-heosl-700 text-white text-xs font-bold shadow-xs transition disabled:opacity-50 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        Send All {unsentOrdersAll.length} Unsent Orders
                      </button>
                    </div>
                  </div>

                  {/* Per-Day Mon -> Fri 1-Click Send Buttons */}
                  {unsentByDayGroups.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-amber-200/80">
                      <span className="text-[11px] font-bold uppercase tracking-wide text-amber-900">
                        Send Unsent by Day:
                      </span>
                      {unsentByDayGroups.map((g) => (
                        <button
                          key={g.date}
                          type="button"
                          disabled={dispatchingVendor !== null}
                          onClick={() =>
                            handleSendVendorOrders({
                              targetDate: g.date,
                              onlyUnsent: true,
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white hover:bg-heosl-50 border border-amber-300 hover:border-heosl-500 text-xs font-bold text-heosl-900 shadow-2xs transition cursor-pointer"
                        >
                          <Send className="w-3 h-3 text-heosl-600" />
                          {g.dayName.slice(0, 3)} {formatSlashDate(g.date)} (
                          {g.orders.length} new)
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              ) : (
                <section className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 flex items-center justify-between gap-2 text-xs text-emerald-900">
                  <div className="flex items-center gap-2 font-semibold">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    All active orders have been dispatched to vendors. Live
                    updates will automatically highlight and remind you when new
                    orders arrive.
                  </div>
                </section>
              )}

              {/* Auto-Sorted Orders by Vendor — 1-Click Send Mon–Fri Demarcated Privacy-Safe Excel */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-heosl-900">
                      Auto-Sorted Vendor Dispatch Sheets (Monday – Friday Demarcated)
                    </h2>
                    <p className="text-[11px] text-slate-600">
                      Every sent or downloaded Excel sheet is automatically sorted
                      and demarcated <strong>Monday → Friday</strong> and contains{" "}
                      <strong>Name, Day, Date, Vendor &amp; Selected Meal</strong>{" "}
                      only (no staff emails).
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={dispatchingVendor !== null}
                    onClick={() =>
                      handleSendVendorOrders({
                        targetDate: dayFilter,
                        onlyUnsent: false,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-heosl-600 hover:bg-heosl-700 text-white text-xs font-bold shadow-sm transition disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {dispatchingVendor?.startsWith("ALL-")
                      ? "Sending to Vendors..."
                      : "Send Full Mon–Fri Sheet to All Vendors"}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  {data.vendors.map((vendor) => {
                    const prep = vendorSortedOrders.get(vendor.name);
                    const total = prep?.total || 0;
                    const unsent = prep?.unsentCount || 0;
                    const topMeals = prep
                      ? Array.from(prep.meals.entries()).sort((a, b) => b[1] - a[1])
                      : [];
                    return (
                      <div
                        key={vendor.id}
                        onClick={() =>
                          setVendorFilter(
                            vendorFilter === vendor.name ? "ALL" : vendor.name
                          )
                        }
                        className={`bg-white rounded-xl border p-4 shadow-2xs transition cursor-pointer flex flex-col justify-between ${
                          vendorFilter === vendor.name
                            ? "border-heosl-600 ring-2 ring-heosl-500/20"
                            : unsent > 0
                              ? "border-amber-300 hover:border-heosl-400"
                              : "border-slate-200 hover:border-heosl-400"
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-extrabold text-slate-900 tracking-wide truncate">
                              {vendor.name}
                            </span>
                            {unsent > 0 ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 shrink-0">
                                {unsent} unsent
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                                All sent ✓
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {vendor.email || "Set email in Vendors tab"}
                          </div>
                          <div className="mt-2 flex items-baseline gap-2">
                            <span className="text-3xl font-extrabold text-heosl-700">
                              {total}
                            </span>
                            <span className="text-xs text-slate-500 font-medium">
                              sorted order{total === 1 ? "" : "s"}
                            </span>
                          </div>
                          {topMeals.length > 0 ? (
                            <ul className="mt-2.5 pt-2 border-t border-slate-100 space-y-1 text-[11px] text-slate-600">
                              {topMeals.slice(0, 3).map(([meal, qty]) => (
                                <li
                                  key={meal}
                                  className="flex items-center justify-between gap-2"
                                >
                                  <span className="truncate">{meal}</span>
                                  <span className="font-bold text-slate-900 shrink-0">
                                    {qty}x
                                  </span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <div className="mt-2.5 pt-2 border-t border-slate-100 text-[11px] text-slate-400">
                              No orders matching current date filter
                            </div>
                          )}
                        </div>

                        {/* 1-Click Vendor Excel Dispatch Actions (Send New Unsent OR Full Mon-Fri Sheet) */}
                        <div
                          className="mt-3 pt-2.5 border-t border-slate-100 flex items-center gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {unsent > 0 && unsent < total ? (
                            <>
                              <button
                                type="button"
                                disabled={dispatchingVendor !== null}
                                onClick={() =>
                                  handleSendVendorOrders({
                                    vendorId: vendor.id,
                                    targetDate: dayFilter,
                                    onlyUnsent: true,
                                  })
                                }
                                className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold transition disabled:opacity-40 cursor-pointer"
                              >
                                <Send className="w-3 h-3" />
                                Send New ({unsent})
                              </button>
                              <button
                                type="button"
                                disabled={dispatchingVendor !== null}
                                onClick={() =>
                                  handleSendVendorOrders({
                                    vendorId: vendor.id,
                                    targetDate: dayFilter,
                                    onlyUnsent: false,
                                  })
                                }
                                title="Send full demarcated Mon–Fri sheet"
                                className="px-2 py-1.5 rounded-lg bg-heosl-600 hover:bg-heosl-700 text-white text-[11px] font-bold transition disabled:opacity-40 cursor-pointer"
                              >
                                All ({total})
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={total === 0 || dispatchingVendor !== null}
                              onClick={() =>
                                handleSendVendorOrders({
                                  vendorId: vendor.id,
                                  targetDate: dayFilter,
                                  onlyUnsent: unsent > 0 && unsent === total,
                                })
                              }
                              className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-heosl-600 hover:bg-heosl-700 text-white text-[11px] font-bold transition disabled:opacity-40 cursor-pointer"
                            >
                              <Send className="w-3 h-3" />
                              {dispatchingVendor?.startsWith(`${vendor.id}-`)
                                ? "Sending..."
                                : unsent > 0
                                  ? `Send Excel (${unsent})`
                                  : "Resend Full Sheet"}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={total === 0}
                            onClick={() => downloadVendorExcel(vendor, false)}
                            title="Download Mon–Fri demarcated vendor Excel (.xlsx)"
                            className="p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-heosl-50 text-heosl-700 disabled:opacity-40 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Excel Toolbar: Search, Day/Vendor Filters, Export (Status & Copy Kitchen Counts removed) */}
              <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="bg-heosl-50/70 border-b border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
                    <div className="relative flex-1 min-w-[200px] max-w-xs">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search staff, email, meal..."
                        className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-heosl-600"
                      />
                    </div>

                    <select
                      value={dayFilter}
                      onChange={(e) => setDayFilter(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700"
                    >
                      <option value="ALL">All Dates</option>
                      {availableOrderDates.map(([date, label]) => (
                        <option key={date} value={date}>
                          {label}
                        </option>
                      ))}
                    </select>

                    <select
                      value={vendorFilter}
                      onChange={(e) => setVendorFilter(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700"
                    >
                      <option value="ALL">All Vendors</option>
                      {data.vendors.map((v) => (
                        <option key={v.id} value={v.name}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {unreadOrdersCount > 0 && (
                      <button
                        onClick={() => markCategoryRead("orders")}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-100 hover:bg-sky-200 border border-sky-300 text-heosl-900 text-xs font-bold transition cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-heosl-700" />
                        Mark {unreadOrdersCount} New Read
                      </button>
                    )}
                    <button
                      onClick={() => exportToExcel("csv")}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-semibold transition cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-slate-600" />
                      .CSV
                    </button>
                    <button
                      onClick={() => exportToExcel("xlsx")}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-heosl-600 hover:bg-heosl-700 text-white text-xs font-bold shadow-xs transition cursor-pointer"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      Export Excel (.xlsx)
                    </button>
                  </div>
                </div>

                {/* Excel-Style Spreadsheet Grid */}
                <div className="excel-scroll overflow-x-auto max-h-[600px]">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 border-b-2 border-slate-300">
                      {table.getHeaderGroups().map((hg) => (
                        <tr key={hg.id}>
                          <th className="w-10 px-2.5 py-2.5 text-center font-mono text-[11px] text-slate-500 border-r border-slate-200 bg-slate-200/70">
                            #
                          </th>
                          {hg.headers.map((header) => (
                            <th
                              key={header.id}
                              onClick={header.column.getToggleSortingHandler()}
                              className="px-3 py-2.5 font-bold uppercase tracking-wider text-[11px] border-r border-slate-200 last:border-r-0 cursor-pointer hover:bg-slate-200/70 select-none whitespace-nowrap"
                            >
                              <div className="flex items-center gap-1">
                                {flexRender(
                                  header.column.columnDef.header,
                                  header.getContext()
                                )}
                                <ArrowUpDown className="w-3 h-3 text-slate-400" />
                              </div>
                            </th>
                          ))}
                        </tr>
                      ))}
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {table.getRowModel().rows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={columns.length + 1}
                            className="py-12 text-center text-slate-500"
                          >
                            No lunch orders match your current filters.
                          </td>
                        </tr>
                      ) : (
                        table.getRowModel().rows.map((row, index) => {
                          const isUnsent = !row.original.sentToVendorAt;
                          return (
                            <tr
                              key={row.id}
                              className={`transition ${
                                isUnsent
                                  ? "bg-amber-50/90 hover:bg-amber-100/70 border-l-4 border-l-amber-500"
                                  : index % 2 === 0
                                    ? "bg-white hover:bg-heosl-50/50"
                                    : "bg-slate-50/50 hover:bg-heosl-50/50"
                              }`}
                            >
                              <td
                                className={`px-2.5 py-2.5 text-center font-mono text-[11px] border-r border-slate-200 ${
                                  isUnsent
                                    ? "bg-amber-100/80 text-amber-900 font-bold"
                                    : "bg-slate-50 text-slate-400"
                                }`}
                              >
                                {index + 1}
                              </td>
                              {row.getVisibleCells().map((cell) => (
                                <td
                                  key={cell.id}
                                  className="px-3 py-2.5 border-r border-slate-200/80 last:border-r-0 align-middle"
                                >
                                  {flexRender(
                                    cell.column.columnDef.cell,
                                    cell.getContext()
                                  )}
                                </td>
                              ))}
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Excel Sheet Footer Bar */}
                <div className="bg-slate-50 border-t border-slate-200 px-4 py-2 flex items-center justify-between text-[11px] text-slate-500">
                  <span>
                    Showing <strong>{filteredOrders.length}</strong> of{" "}
                    <strong>{data.orders.length}</strong> total rows
                  </span>
                  <span>
                    Live Sheet • Every staff booking syncs here automatically
                  </span>
                </div>
              </section>
            </>
          )}

          {/* =================================================================
              TAB 2: FULL HISTORICAL AUDIT ARCHIVE (A–Z)
             ================================================================= */}
          {activeTab === "audit" && (
            <section className="space-y-4">
              {/* Audit KPI Summary Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Total Audited Orders
                  </div>
                  <div className="text-3xl font-extrabold text-heosl-700 mt-1">
                    {auditedOrders.length}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Of {data.orders.length} all-time records
                  </div>
                </div>
                <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Dispatched to Vendors
                  </div>
                  <div className="text-3xl font-extrabold text-emerald-700 mt-1">
                    {auditedOrders.filter((o) => Boolean(o.sentToVendorAt)).length}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Confirmed vendor Excel dispatches
                  </div>
                </div>
              </div>

              {/* Audit Filter, A–Z Sort & Export Card */}
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="bg-heosl-50/70 border-b border-slate-200 px-4 py-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold text-heosl-900 flex items-center gap-2">
                        <Archive className="w-4 h-4 text-heosl-600" />
                        Complete Lunch Orders Audit Archive (A–Z)
                      </h2>
                      <p className="text-xs text-slate-600">
                        Permanent ledger of all orders across every week for
                        finance, HR, and vendor reconciliation.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => exportAuditLedger("csv")}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-semibold cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-slate-600" />
                        Audit .CSV
                      </button>
                      <button
                        type="button"
                        onClick={() => exportAuditLedger("xlsx")}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-heosl-600 hover:bg-heosl-700 text-white text-xs font-bold shadow-xs cursor-pointer"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        Export Full A–Z Audit (.xlsx)
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 min-w-[200px] max-w-xs">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={auditSearch}
                        onChange={(e) => setAuditSearch(e.target.value)}
                        placeholder="Search name, email, meal, ref..."
                        className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-heosl-600"
                      />
                    </div>

                    <select
                      value={auditSort}
                      onChange={(e) =>
                        setAuditSort(
                          e.target.value as
                            | "az"
                            | "za"
                            | "newest"
                            | "oldest"
                            | "vendor_az"
                        )
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-heosl-300 bg-white text-xs font-bold text-heosl-900"
                    >
                      <option value="az">Sort: Staff Name (A → Z)</option>
                      <option value="za">Sort: Staff Name (Z → A)</option>
                      <option value="newest">Sort: Newest First</option>
                      <option value="oldest">Sort: Oldest First</option>
                      <option value="vendor_az">Sort: Vendor (A → Z)</option>
                    </select>

                    <select
                      value={auditWeekFilter}
                      onChange={(e) => setAuditWeekFilter(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700"
                    >
                      <option value="ALL">All Weeks (Full History)</option>
                      {auditMeta.weeks.map((wk) => (
                        <option key={wk} value={wk}>
                          Week: {formatWeekLabel(wk)}
                        </option>
                      ))}
                    </select>

                    <select
                      value={auditVendorFilter}
                      onChange={(e) => setAuditVendorFilter(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700"
                    >
                      <option value="ALL">All Vendors</option>
                      {data.vendors.map((v) => (
                        <option key={v.id} value={v.name}>
                          {v.name}
                        </option>
                      ))}
                    </select>

                    <select
                      value={auditDeptFilter}
                      onChange={(e) => setAuditDeptFilter(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700"
                    >
                      <option value="ALL">All Departments</option>
                      {auditMeta.depts.map((dept) => (
                        <option key={dept} value={dept}>
                          {dept}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Full A–Z Audit Table */}
                <div className="excel-scroll overflow-x-auto max-h-[620px]">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 border-b-2 border-slate-300">
                      <tr>
                        <th className="w-10 px-2.5 py-2.5 text-center font-mono text-[11px] border-r border-slate-200 bg-slate-200/70">
                          #
                        </th>
                        <th className="px-3 py-2.5 font-bold uppercase tracking-wider text-[11px] border-r border-slate-200 whitespace-nowrap">
                          Staff Name (A–Z)
                        </th>
                        <th className="px-3 py-2.5 font-bold uppercase tracking-wider text-[11px] border-r border-slate-200 whitespace-nowrap">
                          Email
                        </th>
                        <th className="px-3 py-2.5 font-bold uppercase tracking-wider text-[11px] border-r border-slate-200 whitespace-nowrap">
                          Department
                        </th>
                        <th className="px-3 py-2.5 font-bold uppercase tracking-wider text-[11px] border-r border-slate-200 whitespace-nowrap">
                          Day &amp; Date
                        </th>
                        <th className="px-3 py-2.5 font-bold uppercase tracking-wider text-[11px] border-r border-slate-200 whitespace-nowrap">
                          Vendor
                        </th>
                        <th className="px-3 py-2.5 font-bold uppercase tracking-wider text-[11px] border-r border-slate-200">
                          Selected Meal
                        </th>
                        <th className="px-3 py-2.5 font-bold uppercase tracking-wider text-[11px] border-r border-slate-200 whitespace-nowrap">
                          Submitted At
                        </th>
                        <th className="px-3 py-2.5 font-bold uppercase tracking-wider text-[11px] whitespace-nowrap">
                          Audit / Dispatch
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {auditedOrders.length === 0 ? (
                        <tr>
                          <td
                            colSpan={9}
                            className="py-12 text-center text-slate-500"
                          >
                            No historical orders recorded yet. Every booking
                            submitted across all weeks will be archived here
                            permanently from A–Z.
                          </td>
                        </tr>
                      ) : (
                        auditedOrders.map((ord, idx) => (
                          <tr
                            key={ord.id}
                            className={`hover:bg-heosl-50/50 transition ${
                              ord.status === "Cancelled"
                                ? "bg-rose-50/40 text-slate-400"
                                : idx % 2 === 0
                                  ? "bg-white"
                                  : "bg-slate-50/50"
                            }`}
                          >
                            <td className="px-2.5 py-2.5 text-center font-mono text-[11px] text-slate-400 border-r border-slate-200 bg-slate-50">
                              {idx + 1}
                            </td>
                            <td className="px-3 py-2.5 font-semibold text-slate-900 border-r border-slate-200/80 whitespace-nowrap">
                              {ord.staffName}
                              <div className="font-mono text-[10px] text-slate-400 font-normal">
                                {ord.bookingGroupId}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-slate-600 border-r border-slate-200/80 whitespace-nowrap">
                              {ord.staffEmail}
                            </td>
                            <td className="px-3 py-2.5 text-slate-600 border-r border-slate-200/80 whitespace-nowrap">
                              {ord.department}
                            </td>
                            <td className="px-3 py-2.5 border-r border-slate-200/80 whitespace-nowrap">
                              <strong className="text-slate-900">
                                {ord.dayName.slice(0, 3)}
                              </strong>{" "}
                              <span className="text-slate-500">
                                {formatSlashDate(ord.date)}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 border-r border-slate-200/80 whitespace-nowrap">
                              <span className="inline-block px-2 py-0.5 rounded bg-heosl-50 text-heosl-800 border border-heosl-200 text-[11px] font-bold">
                                {ord.vendorName}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 border-r border-slate-200/80 min-w-[220px]">
                              {ord.mealName}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500 border-r border-slate-200/80 whitespace-nowrap">
                              {new Date(ord.submittedAt).toLocaleString([], {
                                month: "short",
                                day: "2-digit",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              {ord.status === "Cancelled" ? (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-rose-100 text-rose-700">
                                  Cancelled
                                </span>
                              ) : ord.sentToVendorAt ? (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  Sent ✓
                                </span>
                              ) : (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">
                                  Pending Dispatch
                                </span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="bg-slate-50 border-t border-slate-200 px-4 py-2 flex items-center justify-between text-[11px] text-slate-500">
                  <span>
                    Showing <strong>{auditedOrders.length}</strong> audited order
                    {auditedOrders.length === 1 ? "" : "s"}
                  </span>
                  <span>
                    Permanent A–Z Audit Archive • Retained across all weeks
                  </span>
                </div>
              </div>
            </section>
          )}

          {/* =================================================================
              TAB 3: WEEKLY MENU UPLOADER & VENDOR CUTOFF RULES
             ================================================================= */}
          {activeTab === "menu" && activeWeekObj && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              {/* Left 2 Columns: Weekly Menu Editor & Excel Bulk Upload */}
              <div className="lg:col-span-2 space-y-4">
                <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">
                        Weekly Menu Sheet Manager
                      </h2>
                      <p className="text-xs text-slate-500">
                        Upload your weekly Excel menu sheet or add/edit dishes
                        per vendor for each day.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={activeWeekObj.weekStart}
                        onChange={(e) => {
                          setSelectedWeek(e.target.value);
                          const wk = data.weeklyMenus.find(
                            (w) => w.weekStart === e.target.value
                          );
                          if (wk?.days[0]) setSelectedDayDate(wk.days[0].date);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold bg-slate-50"
                      >
                        {data.weeklyMenus.map((w) => (
                          <option key={w.weekStart} value={w.weekStart}>
                            {w.label}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={downloadMenuTemplate}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Excel Template
                      </button>

                      <label className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-heosl-600 hover:bg-heosl-700 text-white text-xs font-bold cursor-pointer shadow-xs">
                        <Upload className="w-3.5 h-3.5" />
                        Upload Weekly .xlsx
                        <input
                          type="file"
                          accept=".xlsx,.xls,.csv"
                          onChange={handleExcelMenuUpload}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>

                  {/* Day Tabs Mon–Fri */}
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                    {activeWeekObj.days.map((d) => (
                      <button
                        key={d.date}
                        onClick={() => setSelectedDayDate(d.date)}
                        className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap border transition cursor-pointer ${
                          activeDayObj?.date === d.date
                            ? "bg-heosl-600 text-white border-heosl-600"
                            : "bg-slate-50 text-slate-700 border-slate-200 hover:border-heosl-400"
                        }`}
                      >
                        {d.dayName} ({formatSlashDate(d.date).slice(0, 5)}) •{" "}
                        {d.meals.length}
                      </button>
                    ))}
                  </div>

                  {/* Quick Add Dish Form */}
                  {activeDayObj && (
                    <form
                      onSubmit={handleAddMeal}
                      className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 bg-heosl-50/60 border border-heosl-200 rounded-xl p-3.5"
                    >
                      <select
                        value={newMealVendorId}
                        onChange={(e) => setNewMealVendorId(e.target.value)}
                        className="sm:col-span-4 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                      >
                        {data.vendors.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        required
                        value={newMealName}
                        onChange={(e) => setNewMealName(e.target.value)}
                        placeholder={`Add dish for ${activeDayObj.dayName} (e.g., Jollof rice served with turkey)`}
                        className="sm:col-span-6 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                      />
                      <button
                        type="submit"
                        className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-heosl-600 hover:bg-heosl-700 text-white text-xs font-bold cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add
                      </button>
                    </form>
                  )}

                  {/* Current Dishes Grouped by Vendor */}
                  {activeDayObj && (
                    <div className="space-y-3">
                      {data.vendors.map((vendor) => {
                        const meals = activeDayObj.meals.filter(
                          (m) => m.vendorId === vendor.id
                        );
                        return (
                          <div
                            key={vendor.id}
                            className="border border-slate-200 rounded-xl overflow-hidden"
                          >
                            <div className="bg-slate-50 px-4 py-2 border-b border-slate-200 flex items-center justify-between">
                              <span className="text-xs font-bold text-slate-900">
                                {vendor.name}
                              </span>
                              <span className="text-[11px] font-semibold text-heosl-700">
                                Cutoff: {vendor.cutoffLabel} • {meals.length} dish
                                {meals.length === 1 ? "" : "es"}
                              </span>
                            </div>
                            {meals.length === 0 ? (
                              <div className="px-4 py-3 text-xs text-slate-400">
                                No dishes listed for {activeDayObj.dayName}.
                              </div>
                            ) : (
                              <ul className="divide-y divide-slate-100">
                                {meals.map((meal) => (
                                  <li
                                    key={meal.id}
                                    className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-slate-50"
                                  >
                                    <div>
                                      <span className="font-medium text-slate-800">
                                        {meal.name}
                                      </span>
                                      <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold">
                                        {meal.proteinTag}
                                      </span>
                                    </div>
                                    <button
                                      onClick={() =>
                                        handleDeleteMeal(activeDayObj.date, meal.id)
                                      }
                                      className="text-rose-500 hover:text-rose-700 p-1 rounded hover:bg-rose-50 cursor-pointer"
                                      title="Delete dish"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>

              {/* Right Column: Vendor Dispatch Emails & Cutoff Schedule */}
              <div className="space-y-4">
                <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-4">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Clock className="w-4 h-4 text-heosl-600" />
                    Vendor Dispatch Emails &amp; Cutoffs
                  </h3>
                  <div className="space-y-3">
                    {data.vendors.map((v) => {
                      const timeVal = `${String(v.cutoffHour).padStart(2, "0")}:${String(
                        v.cutoffMinute
                      ).padStart(2, "0")}`;
                      return (
                        <div
                          key={v.id}
                          className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="text-xs font-bold text-slate-900">
                              {v.name}
                            </div>
                            <input
                              type="time"
                              defaultValue={timeVal}
                              onBlur={(e) =>
                                handleVendorFieldUpdate(v, {
                                  timeVal: e.target.value,
                                })
                              }
                              className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-xs font-mono"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-0.5">
                              Vendor Order Email (for automatic Excel dispatch)
                            </label>
                            <input
                              type="email"
                              defaultValue={v.email || ""}
                              placeholder="orders@vendor.com"
                              onBlur={(e) =>
                                handleVendorFieldUpdate(v, {
                                  email: e.target.value,
                                })
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <form
                    onSubmit={handleUpsertVendor}
                    className="pt-3 border-t border-slate-200 space-y-2.5"
                  >
                    <div className="text-xs font-bold text-slate-800">
                      Add New Partner Kitchen
                    </div>
                    <input
                      type="text"
                      required
                      value={newVendorName}
                      onChange={(e) => setNewVendorName(e.target.value)}
                      placeholder="Kitchen Name (e.g., MAMA PUT EXPRESS)"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                    <input
                      type="email"
                      value={newVendorEmail}
                      onChange={(e) => setNewVendorEmail(e.target.value)}
                      placeholder="Vendor Email (e.g., orders@kitchen.com)"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                    <div className="flex items-center gap-2">
                      <input
                        type="time"
                        value={newVendorCutoff}
                        onChange={(e) => setNewVendorCutoff(e.target.value)}
                        className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                      />
                      <button
                        type="submit"
                        className="flex-1 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                      >
                        Add Vendor
                      </button>
                    </div>
                  </form>
                </section>
              </div>
            </div>
          )}

          {/* =================================================================
              TAB 3: AI-ESCALATED SUPPORT TICKETS
             ================================================================= */}
          {activeTab === "tickets" && (
            <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Escalated Lunch Support Tickets
                  </h2>
                  <p className="text-xs text-slate-500">
                    Complaints escalated by the built-in AI Support Agent and
                    emailed to <strong>{data.settings.adminEmail}</strong>.
                  </p>
                </div>
              </div>

              {data.tickets.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-500">
                  No support tickets logged yet.
                </div>
              ) : (
                <div className="space-y-3">
                  {data.tickets.map((t) => (
                    <div
                      key={t.id}
                      className="border border-slate-200 rounded-xl p-4 hover:border-heosl-300 transition space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded bg-slate-900 text-white">
                            {t.id}
                          </span>
                          <span className="text-xs font-bold text-slate-900">
                            {t.issueType}
                          </span>
                          <span
                            className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                              t.priority === "Urgent"
                                ? "bg-rose-100 text-rose-800"
                                : t.priority === "High"
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-slate-100 text-slate-700"
                            }`}
                          >
                            {t.priority}
                          </span>
                          {t.vendorName && (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-heosl-50 text-heosl-700 border border-heosl-200">
                              {t.vendorName}
                            </span>
                          )}
                        </div>

                        <select
                          value={t.status}
                          onChange={(e) =>
                            handleTicketStatusUpdate(
                              t.id,
                              e.target.value as TicketStatus
                            )
                          }
                          className={`text-xs font-bold px-2.5 py-1 rounded-lg border cursor-pointer ${
                            t.status === "Resolved"
                              ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                              : t.status === "In Progress"
                                ? "bg-sky-50 text-sky-800 border-sky-200"
                                : "bg-rose-50 text-rose-800 border-rose-200"
                          }`}
                        >
                          <option value="Open">Open</option>
                          <option value="In Progress">In Progress</option>
                          <option value="Resolved">Resolved</option>
                        </select>
                      </div>

                      <div className="text-xs text-slate-700">
                        <strong>{t.summary}</strong> — {t.description}
                      </div>

                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-3 pt-1 border-t border-slate-100">
                        <span>
                          Raised by <strong>{t.staffName}</strong> ({t.staffEmail})
                          • {t.department}
                        </span>
                        {t.dayDate && (
                          <span>Date: {formatSlashDate(t.dayDate)}</span>
                        )}
                        <span>
                          Logged: {new Date(t.createdAt).toLocaleString()}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* =================================================================
              TAB 4: STAFF ACCESS WHITELIST & PORTAL SETTINGS
             ================================================================= */}
          {activeTab === "staff" && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              {/* Staff Whitelist */}
              <section className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Approved Staff Access Whitelist
                    </h2>
                    <p className="text-xs text-slate-500">
                      Add one staff member or bulk-import dozens/hundreds at once
                      via paste or Excel upload.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={downloadStaffTemplate}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Staff Template
                    </button>
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-heosl-700 hover:bg-heosl-800 text-white text-xs font-bold cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      Import Excel / CSV
                      <input
                        type="file"
                        accept=".xlsx,.xls,.csv"
                        onChange={handleBulkStaffFileUpload}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>

                {/* Single Add Row */}
                <form
                  onSubmit={handleAddStaff}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 bg-slate-50 border border-slate-200 rounded-xl p-3.5"
                >
                  <input
                    type="email"
                    required
                    value={newStaffEmail}
                    onChange={(e) => setNewStaffEmail(e.target.value)}
                    placeholder="staff.name@heosl.com"
                    className="sm:col-span-4 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                  />
                  <input
                    type="text"
                    value={newStaffName}
                    onChange={(e) => setNewStaffName(e.target.value)}
                    placeholder="Full Name"
                    className="sm:col-span-3 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                  />
                  <input
                    type="text"
                    value={newStaffDept}
                    onChange={(e) => setNewStaffDept(e.target.value)}
                    placeholder="Department"
                    className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                  />
                  <select
                    value={newStaffRole}
                    onChange={(e) =>
                      setNewStaffRole(e.target.value as "staff" | "admin")
                    }
                    className="sm:col-span-1 px-2 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                  >
                    <option value="staff">Staff</option>
                    <option value="admin">Admin</option>
                  </select>
                  <button
                    type="submit"
                    className="sm:col-span-2 py-2 rounded-lg bg-heosl-600 hover:bg-heosl-700 text-white text-xs font-bold cursor-pointer"
                  >
                    Add One
                  </button>
                </form>

                {/* Bulk Add Multiple People at Once */}
                <form
                  onSubmit={handleBulkAddStaff}
                  className="bg-heosl-50/70 border border-heosl-200 rounded-xl p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-heosl-900">
                        Bulk Add Multiple People at Once
                      </div>
                      <p className="text-[11px] text-slate-600">
                        Paste many emails separated by new lines or commas (or{" "}
                        <code>email, Full Name, Department</code> per line).
                      </p>
                    </div>
                    <select
                      value={bulkDefaultRole}
                      onChange={(e) =>
                        setBulkDefaultRole(e.target.value as "staff" | "admin")
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-heosl-200 bg-white text-xs font-semibold text-heosl-900"
                    >
                      <option value="staff">Default Role: Staff (Book Only)</option>
                      <option value="admin">Default Role: Admin (/admin)</option>
                    </select>
                  </div>
                  <textarea
                    rows={3}
                    value={bulkStaffText}
                    onChange={(e) => setBulkStaffText(e.target.value)}
                    placeholder={"ada.obi@heosl.com, Ada Obi, Finance\nibrahim.musa@heosl.com, Ibrahim Musa, Operations\nsamuel.daniels@heosl.com, grace.eze@heosl.com"}
                    className="w-full px-3 py-2 rounded-lg border border-heosl-200 bg-white text-xs font-mono focus:outline-none focus:ring-2 focus:ring-heosl-600"
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={bulkAdding || !bulkStaffText.trim()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-heosl-600 hover:bg-heosl-700 text-white text-xs font-bold transition disabled:opacity-50 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {bulkAdding ? "Adding People..." : "Add All People at Once"}
                    </button>
                  </div>
                </form>

                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="py-2.5 px-3.5">Name</th>
                        <th className="py-2.5 px-3.5">Company Email</th>
                        <th className="py-2.5 px-3.5">Department</th>
                        <th className="py-2.5 px-3.5">Role</th>
                        <th className="py-2.5 px-3.5 text-right">Access</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.staff.map((person) => (
                        <tr key={person.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3.5 font-semibold text-slate-900">
                            {person.name}
                          </td>
                          <td className="py-2.5 px-3.5 text-slate-600">
                            {person.email}
                          </td>
                          <td className="py-2.5 px-3.5 text-slate-600">
                            {person.department}
                          </td>
                          <td className="py-2.5 px-3.5">
                            {person.email.toLowerCase() ===
                            data.settings.adminEmail.toLowerCase() ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-amber-100 text-amber-800">
                                  Primary Admin
                                </span>
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  Receives Mails ✓
                                </span>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <select
                                  value={person.role}
                                  onChange={async (e) => {
                                    const nextRole = e.target.value as "staff" | "admin";
                                    await fetch("/api/admin", {
                                      method: "PATCH",
                                      headers: {
                                        "Content-Type": "application/json",
                                      },
                                      body: JSON.stringify({
                                        action: "update_staff_role",
                                        staff: { id: person.id, role: nextRole },
                                      }),
                                    });
                                    await loadAdminData(true);
                                    showToast(
                                      nextRole === "admin"
                                        ? `Granted /admin access & admin mails to ${person.name}.`
                                        : `Set ${person.name} to Staff booking access only.`
                                    );
                                  }}
                                  className={`text-[11px] font-bold px-2 py-0.5 rounded border cursor-pointer ${
                                    person.role === "admin"
                                      ? "bg-amber-50 text-amber-800 border-amber-300"
                                      : "bg-slate-50 text-slate-700 border-slate-200"
                                  }`}
                                >
                                  <option value="staff">Staff (Book Only)</option>
                                  <option value="admin">Admin (/admin)</option>
                                </select>
                                {person.role === "admin" && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await fetch("/api/admin", {
                                        method: "PATCH",
                                        headers: {
                                          "Content-Type": "application/json",
                                        },
                                        body: JSON.stringify({
                                          action: "toggle_admin_mail",
                                          staff: { id: person.id },
                                        }),
                                      });
                                      await loadAdminData(true);
                                      showToast(
                                        person.receiveAdminEmails === false
                                          ? `${person.name} will now receive admin notification mails.`
                                          : `Paused admin notification mails for ${person.name}.`
                                      );
                                    }}
                                    title="Toggle whether this Admin receives booking alerts, tickets & vendor dispatch copies"
                                    className={`text-[10px] font-bold px-2 py-0.5 rounded border transition cursor-pointer ${
                                      person.receiveAdminEmails !== false
                                        ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                                        : "bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200"
                                    }`}
                                  >
                                    {person.receiveAdminEmails !== false
                                      ? "Mails ON ✓"
                                      : "Mails OFF"}
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3.5 text-right">
                            {person.email.toLowerCase() ===
                            data.settings.adminEmail.toLowerCase() ? (
                              <span className="text-[11px] text-heosl-600 font-semibold">
                                Primary Admin
                              </span>
                            ) : (
                              <div className="inline-flex items-center gap-2">
                                <button
                                  onClick={async () => {
                                    await fetch("/api/admin", {
                                      method: "PATCH",
                                      headers: {
                                        "Content-Type": "application/json",
                                      },
                                      body: JSON.stringify({
                                        action: "toggle_staff",
                                        staff: { id: person.id },
                                      }),
                                    });
                                    await loadAdminData();
                                  }}
                                  className={`text-[11px] font-bold px-2 py-0.5 rounded cursor-pointer ${
                                    person.active
                                      ? "bg-emerald-50 text-emerald-700"
                                      : "bg-rose-50 text-rose-700"
                                  }`}
                                >
                                  {person.active ? "Active" : "Paused"}
                                </button>
                                <button
                                  onClick={async () => {
                                    await fetch("/api/admin", {
                                      method: "PATCH",
                                      headers: {
                                        "Content-Type": "application/json",
                                      },
                                      body: JSON.stringify({
                                        action: "remove_staff",
                                        staff: { id: person.id },
                                      }),
                                    });
                                    await loadAdminData();
                                  }}
                                  className="text-slate-400 hover:text-rose-600 cursor-pointer"
                                  title="Remove"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Smart Portal Settings & Separate Shareable Links */}
              <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-4">
                <div className="p-3.5 rounded-xl bg-heosl-50 border border-heosl-200 space-y-2.5 text-xs">
                  <div className="font-bold text-heosl-900">
                    Separate Portal Links
                  </div>
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-slate-600">
                      Staff Weekly Booking Link (share with all staff):
                    </div>
                    <div className="flex items-center gap-1.5">
                      <code className="flex-1 px-2 py-1 rounded bg-white border border-heosl-200 text-[11px] text-heosl-800 truncate">
                        {originUrl ? `${originUrl}/book` : "/book"}
                      </code>
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(
                            `${originUrl || window.location.origin}/book`
                          );
                          showToast("Copied Staff Booking Link!");
                        }}
                        className="px-2.5 py-1 rounded bg-heosl-600 hover:bg-heosl-700 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        Copy
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-slate-600">
                      Admin Backend Link (Olivia &amp; assigned Admins only):
                    </div>
                    <div className="flex items-center gap-1.5">
                      <code className="flex-1 px-2 py-1 rounded bg-white border border-heosl-200 text-[11px] text-heosl-800 truncate">
                        {originUrl ? `${originUrl}/admin` : "/admin"}
                      </code>
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(
                            `${originUrl || window.location.origin}/admin`
                          );
                          showToast("Copied Admin Portal Link!");
                        }}
                        className="px-2.5 py-1 rounded bg-heosl-800 hover:bg-heosl-900 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        Copy
                      </button>
                    </div>
                  </div>
                </div>

                {/* Admin Email Notification Recipients Box */}
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs">
                  <div>
                    <div className="font-bold text-slate-900 flex items-center gap-1.5">
                      <Mail className="w-3.5 h-3.5 text-heosl-600" />
                      Admin Mail Recipients
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Everyone listed below receives new booking alerts, escalated
                      tickets, and vendor Excel dispatch copies.
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold">
                      {data.settings.adminEmail} (Primary)
                    </span>
                    {data.staff
                      .filter(
                        (s) =>
                          s.active &&
                          s.role === "admin" &&
                          s.receiveAdminEmails !== false &&
                          s.email.toLowerCase() !==
                            data.settings.adminEmail.toLowerCase()
                      )
                      .map((adm) => (
                        <span
                          key={adm.id}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] font-semibold"
                        >
                          {adm.email} (Admin)
                        </span>
                      ))}
                    {(data.settings.extraAdminEmails || []).map((em) => (
                      <span
                        key={em}
                        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-heosl-50 border border-heosl-200 text-heosl-900 text-[11px] font-semibold"
                      >
                        {em}
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch("/api/admin", {
                              method: "PATCH",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                action: "remove_extra_admin_email",
                                extraEmail: em,
                              }),
                            });
                            await loadAdminData(true);
                            showToast(`Removed ${em} from admin mail recipients.`);
                          }}
                          className="text-rose-600 hover:text-rose-800 font-bold cursor-pointer"
                          title="Remove recipient"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>

                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!extraAdminEmailInput.trim()) return;
                      await fetch("/api/admin", {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          action: "add_extra_admin_email",
                          extraEmail: extraAdminEmailInput.trim(),
                        }),
                      });
                      setExtraAdminEmailInput("");
                      await loadAdminData(true);
                      showToast("Added extra email to receive admin notifications!");
                    }}
                    className="flex items-center gap-1.5 pt-1"
                  >
                    <input
                      type="email"
                      required
                      value={extraAdminEmailInput}
                      onChange={(e) => setExtraAdminEmailInput(e.target.value)}
                      placeholder="Add extra admin mail (e.g., hr@heosl.com)"
                      className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 rounded-lg bg-heosl-600 hover:bg-heosl-700 text-white text-xs font-bold cursor-pointer"
                    >
                      + Add
                    </button>
                  </form>
                </div>

                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Settings className="w-4 h-4 text-heosl-600" />
                  Access &amp; Cutoff Rules
                </h3>

                <div className="space-y-3.5 text-xs">
                  <label className="flex items-start justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                    <div>
                      <div className="font-bold text-slate-900">
                        Domain-Wide Access (*@{data.settings.allowedDomain})
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Auto-recognize any @{data.settings.allowedDomain} email
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={data.settings.allowDomainWildcard}
                      onChange={(e) =>
                        updateSettings(
                          { allowDomainWildcard: e.target.checked },
                          "Updated domain-wide access policy."
                        )
                      }
                      className="mt-1 w-4 h-4 accent-heosl-600"
                    />
                  </label>

                  <label className="flex items-start justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                    <div>
                      <div className="font-bold text-slate-900">
                        Require 6-Digit Email OTP
                      </div>
                      <div className="text-[11px] text-slate-500">
                        OFF = instant 1-step Microsoft Forms-style entry
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={data.settings.requireOtpLogin}
                      onChange={(e) =>
                        updateSettings(
                          { requireOtpLogin: e.target.checked },
                          "Updated login verification mode."
                        )
                      }
                      className="mt-1 w-4 h-4 accent-heosl-600"
                    />
                  </label>

                  <label className="flex items-start justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                    <div>
                      <div className="font-bold text-slate-900">
                        Enforce Live Booking Cutoffs
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Automatically lock meals after 8:30 AM cutoff
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={data.settings.cutoffEnforcementEnabled}
                      onChange={(e) =>
                        updateSettings(
                          { cutoffEnforcementEnabled: e.target.checked },
                          "Updated cutoff enforcement rule."
                        )
                      }
                      className="mt-1 w-4 h-4 accent-heosl-600"
                    />
                  </label>

                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                    <div className="font-bold text-slate-900">Cutoff Timing Mode</div>
                    <select
                      value={data.settings.cutoffMode}
                      onChange={(e) =>
                        updateSettings(
                          {
                            cutoffMode: e.target.value as CutoffMode,
                          },
                          "Updated booking cutoff timing mode."
                        )
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    >
                      <option value="weekly_until_830am">
                        Weekly Advance — Closes 8:30 AM Meal Morning (4:00 PM Prior Day – 8:30 AM)
                      </option>
                      <option value="window_4pm_to_830am">
                        Strict Daily Window (4:00 PM Day Before → 8:30 AM Meal Morning)
                      </option>
                      <option value="day_prior">
                        Per-Vendor Evening Cutoff (Day Prior)
                      </option>
                    </select>
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      Example: Wednesday&apos;s meal stays open from Tuesday 4:00 PM
                      and automatically locks at <strong>8:30 AM Wednesday morning</strong>.
                    </p>
                  </div>
                </div>
              </section>
            </div>
          )}

          {/* =================================================================
              TAB 5: EMAIL OUTBOX & DELIVERY LOG
             ================================================================= */}
          {activeTab === "emails" && (
            <section className="space-y-4">
              <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Outbound Email Delivery &amp; Excel Attachment Log
                    </h2>
                    <p className="text-xs text-slate-500">
                      Every sent email &amp; attached Mon–Fri Excel sheet correlates
                      directly with your inbox. Click any Excel pill to download the
                      exact uploaded workbook.
                    </p>
                  </div>
                  {unreadEmailsCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        markCategoryRead("emails");
                        showToast("All email notifications marked as read.");
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-heosl-600 hover:bg-heosl-700 text-white text-xs font-bold cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Mark All Read ({unreadEmailsCount})
                    </button>
                  )}
                </div>

                {data.emailLogs.length === 0 ? (
                  <div className="py-12 text-center text-sm text-slate-500">
                    No emails dispatched yet. Submit a weekly lunch order, raise an
                    AI ticket, or click &ldquo;Send Excel&rdquo; to dispatch vendor
                    sheets.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    <div className="lg:col-span-5 space-y-2 max-h-[520px] overflow-y-auto pr-1">
                      {data.emailLogs.map((log) => {
                        const isUnread = !readEmailSet.has(log.id);
                        const isSelected =
                          (selectedEmailId || data.emailLogs[0]?.id) === log.id;
                        return (
                          <button
                            key={log.id}
                            onClick={() => {
                              setSelectedEmailId(log.id);
                              if (isUnread) {
                                markCategoryRead("emails", [log.id]);
                              }
                            }}
                            className={`w-full text-left p-3 rounded-xl border transition cursor-pointer ${
                              isSelected
                                ? "border-heosl-600 bg-heosl-50/70"
                                : isUnread
                                  ? "border-sky-300 bg-sky-50/40 hover:border-heosl-400"
                                  : "border-slate-200 hover:border-heosl-300 bg-white"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <div className="flex items-center gap-1.5">
                                {isUnread && (
                                  <span
                                    title="Unread notification"
                                    className="inline-block w-2 h-2 rounded-full bg-heosl-600"
                                  />
                                )}
                                <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                                  {log.type.replace("_", " ")}
                                </span>
                              </div>
                              <span
                                className={`text-[10px] font-bold ${
                                  log.deliveryStatus === "sent_smtp"
                                    ? "text-emerald-700"
                                    : log.deliveryStatus === "failed"
                                      ? "text-rose-700"
                                      : "text-amber-700"
                                }`}
                              >
                                {log.deliveryStatus === "sent_smtp"
                                  ? "Delivered to Inbox ✓"
                                  : log.deliveryStatus === "failed"
                                    ? "Delivery Failed"
                                    : "Saved Preview (Not Sent to Inbox)"}
                              </span>
                            </div>
                            <div
                              className={`text-xs truncate ${
                                isUnread
                                  ? "font-extrabold text-heosl-950"
                                  : "font-semibold text-slate-800"
                              }`}
                            >
                              {log.subject}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate mt-0.5">
                              To: {log.to}
                              {log.cc ? ` • CC: ${log.cc}` : ""}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    <div className="lg:col-span-7 border border-slate-200 rounded-xl p-4 bg-slate-50/70">
                      {(() => {
                        const activeMail =
                          data.emailLogs.find((e) => e.id === selectedEmailId) ||
                          data.emailLogs[0];
                        if (!activeMail) return null;
                        return (
                          <div className="space-y-3">
                            <div className="text-xs space-y-1.5 border-b border-slate-200 pb-3">
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="font-bold text-slate-900">
                                  {activeMail.subject}
                                </div>
                                {activeMail.deliveryStatus !== "sent_smtp" && (
                                  <button
                                    type="button"
                                    disabled={resendingEmailId === activeMail.id}
                                    onClick={() =>
                                      handleResendToInbox(activeMail.id)
                                    }
                                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-heosl-600 hover:bg-heosl-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                  >
                                    <Send className="w-3 h-3" />
                                    {resendingEmailId === activeMail.id
                                      ? "Sending..."
                                      : "Send Now to Live Inbox"}
                                  </button>
                                )}
                              </div>
                              <div>
                                <strong>To:</strong> {activeMail.to}
                                {activeMail.cc && (
                                  <span className="ml-3">
                                    <strong>CC:</strong> {activeMail.cc}
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                                <span>
                                  {new Date(activeMail.createdAt).toLocaleString()}
                                </span>
                                {activeMail.messageId && (
                                  <span className="font-mono text-emerald-700">
                                    Inbox Ref: {activeMail.messageId}
                                  </span>
                                )}
                              </div>
                              {activeMail.error && (
                                <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded px-2.5 py-1">
                                  Error: {activeMail.error}
                                </div>
                              )}
                              {activeMail.attachmentFilename && (
                                <div className="pt-1">
                                  {activeMail.attachmentStoredName ? (
                                    <a
                                      href={`/api/attachments/${encodeURIComponent(
                                        activeMail.attachmentStoredName
                                      )}`}
                                      download={activeMail.attachmentFilename}
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-heosl-600 hover:bg-heosl-700 text-white text-[11px] font-bold shadow-2xs transition"
                                    >
                                      <Paperclip className="w-3.5 h-3.5" />
                                      Download Uploaded Excel:{" "}
                                      {activeMail.attachmentFilename}
                                      <Download className="w-3.5 h-3.5 ml-0.5" />
                                    </a>
                                  ) : (
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-heosl-50 border border-heosl-200 text-heosl-800 text-[11px] font-semibold">
                                      <Paperclip className="w-3.5 h-3.5" />
                                      Excel Attachment:{" "}
                                      {activeMail.attachmentFilename}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                            <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 bg-white p-4 rounded-xl border border-slate-200 leading-relaxed">
                              {activeMail.bodyText}
                            </pre>
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}
        </main>
      )}
    </div>
  );
}
