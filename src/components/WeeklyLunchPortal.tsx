"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Lock,
  LogOut,
  Mail,
  Receipt,
  UserCheck,
  Building2,
  ArrowRight,
  Info,
  KeyRound,
} from "lucide-react";
import {
  evaluateVendorCutoff,
  formatCountdown,
  formatShortDate,
  formatSlashDate,
} from "@/lib/dates";
import {
  CutoffMode,
  LunchOrder,
  SessionUser,
  Vendor,
  WeeklyMenu,
} from "@/lib/types";
import MealPassReceipt from "./MealPassReceipt";
import SupportChatWidget from "./SupportChatWidget";

interface AvailableWeek {
  weekStart: string;
  label: string;
  tag: string;
}

interface DirectoryPreview {
  email: string;
  name: string;
  department: string;
  role: string;
}

interface PublicSettings {
  companyName: string;
  portalTitle: string;
  adminEmail: string;
  allowedDomain?: string;
  allowDomainWildcard?: boolean;
  cutoffMode: CutoffMode;
  cutoffEnforcementEnabled: boolean;
  requireOtpLogin?: boolean;
}

export default function WeeklyLunchPortal() {
  // Auth state
  const [authLoading, setAuthLoading] = useState(true);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [publicSettings, setPublicSettings] = useState<PublicSettings>({
    companyName: "HEOSL",
    portalTitle: "HEOSL Weekly Lunch Menu",
    adminEmail: "olivia.ibelo@heosl.com",
    allowedDomain: "heosl.com",
    allowDomainWildcard: true,
    cutoffMode: "weekly_until_830am",
    cutoffEnforcementEnabled: true,
    requireOtpLogin: false,
  });
  const [directoryPreview, setDirectoryPreview] = useState<DirectoryPreview[]>([]);

  // Login form state
  const [emailInput, setEmailInput] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [deptInput, setDeptInput] = useState("");
  const [otpRequired, setOtpRequired] = useState(false);
  const [otpInput, setOtpInput] = useState("");
  const [demoOtpHint, setDemoOtpHint] = useState<string | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Weekly menu & booking state
  const [selectedWeekStart, setSelectedWeekStart] = useState<string>("");
  const [availableWeeks, setAvailableWeeks] = useState<AvailableWeek[]>([]);
  const [weekMenu, setWeekMenu] = useState<WeeklyMenu | null>(null);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [myOrders, setMyOrders] = useState<LunchOrder[]>([]);
  const [menuLoading, setMenuLoading] = useState(false);

  // Interactive selections: checked office days & 1 meal per day (enforced across all vendors)
  const [checkedDays, setCheckedDays] = useState<Record<string, boolean>>({});
  const [selectedMealsByDate, setSelectedMealsByDate] = useState<
    Record<string, string>
  >({});
  const [notesByDate, setNotesByDate] = useState<Record<string, string>>({});
  const [emailCopyToSelf, setEmailCopyToSelf] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [guardBanner, setGuardBanner] = useState<string | null>(null);

  // Receipt modal state
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [lastReceiptMeta, setLastReceiptMeta] = useState<{
    bookingGroupId?: string;
    adminNotified?: boolean;
  }>({});

  // Live clock for ticking vendor cutoffs
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const loadAuth = useCallback(async () => {
    setAuthLoading(true);
    try {
      const res = await fetch("/api/auth", { cache: "no-store" });
      const data = await res.json();
      setUser(data.user || null);
      if (data.publicSettings) setPublicSettings(data.publicSettings);
      if (data.quickDirectoryPreview)
        setDirectoryPreview(data.quickDirectoryPreview);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const loadMenu = useCallback(async (weekStart?: string) => {
    setMenuLoading(true);
    try {
      const qs = weekStart ? `?weekStart=${encodeURIComponent(weekStart)}` : "";
      const res = await fetch(`/api/menu${qs}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) return;

      const wm = data.weekMenu as WeeklyMenu;
      setWeekMenu(wm);
      setSelectedWeekStart(wm.weekStart);
      setAvailableWeeks(data.availableWeeks || []);
      setVendors(data.vendors || []);
      if (data.settings) {
        setPublicSettings((prev) => ({ ...prev, ...data.settings }));
      }
      const existingOrders = (data.myOrders || []) as LunchOrder[];
      setMyOrders(existingOrders);

      // Initialize checked days: pre-check days the user already booked OR open future days
      const currentNow = new Date();
      const nextChecked: Record<string, boolean> = {};
      const nextMeals: Record<string, string> = {};
      const nextNotes: Record<string, string> = {};

      for (const ord of existingOrders) {
        nextChecked[ord.date] = true;
        nextMeals[ord.date] = ord.mealId;
        if (ord.notes) nextNotes[ord.date] = ord.notes;
      }

      if (existingOrders.length === 0) {
        // Auto-expand the next open office day(s) so staff see dishes immediately just like MS Forms
        let openedCount = 0;
        for (const day of wm.days) {
          const hasAnyOpenVendor = (data.vendors as Vendor[]).some(
            (v) =>
              !evaluateVendorCutoff(
                day.date,
                v,
                data.settings.cutoffMode,
                data.settings.cutoffEnforcementEnabled,
                currentNow
              ).locked
          );
          if (hasAnyOpenVendor && openedCount < 3) {
            nextChecked[day.date] = true;
            openedCount += 1;
          }
        }
      }

      setCheckedDays(nextChecked);
      setSelectedMealsByDate(nextMeals);
      setNotesByDate(nextNotes);
    } finally {
      setMenuLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAuth();
  }, [loadAuth]);

  useEffect(() => {
    if (user) {
      loadMenu(selectedWeekStart || undefined);
    }
  }, [user, loadMenu, selectedWeekStart]);

  const handleLogin = async (
    overrideEmail?: string,
    overrideEvent?: React.FormEvent
  ) => {
    overrideEvent?.preventDefault();
    const emailToUse = (overrideEmail ?? emailInput).trim();
    if (!emailToUse) {
      setLoginError("Please enter your @heosl.com company email.");
      return;
    }

    setLoginBusy(true);
    setLoginError(null);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "login",
          email: emailToUse,
          name: nameInput.trim() || undefined,
          department: deptInput.trim() || undefined,
          otpCode: otpRequired ? otpInput.trim() : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Sign-in failed");
      }
      if (data.otpRequired) {
        setOtpRequired(true);
        setDemoOtpHint(data.demoOtpPreview || null);
        return;
      }
      setUser(data.user);
      setOtpRequired(false);
      setOtpInput("");
      setDemoOtpHint(null);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setLoginBusy(false);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "logout" }),
    });
    setUser(null);
    setMyOrders([]);
    setSelectedMealsByDate({});
    setCheckedDays({});
    setEmailInput("");
  };

  const nowDate = useMemo(() => new Date(nowMs), [nowMs]);

  const toggleDay = (date: string) => {
    setCheckedDays((prev) => {
      const nextVal = !prev[date];
      if (!nextVal) {
        // Clear selection when unchecking day
        setSelectedMealsByDate((m) => {
          const copy = { ...m };
          delete copy[date];
          return copy;
        });
      }
      return { ...prev, [date]: nextVal };
    });
  };

  const handleSelectMeal = (
    date: string,
    dayName: string,
    mealId: string,
    vendorName: string
  ) => {
    setSubmitError(null);
    setSelectedMealsByDate((prev) => {
      const prevMealId = prev[date];
      if (prevMealId && prevMealId !== mealId) {
        // Find if switched vendor for friendly single-meal guardrail banner
        const dayObj = weekMenu?.days.find((d) => d.date === date);
        const oldMeal = dayObj?.meals.find((m) => m.id === prevMealId);
        const oldVendor = vendors.find((v) => v.id === oldMeal?.vendorId);
        if (oldVendor && oldVendor.name !== vendorName) {
          setGuardBanner(
            `Single-Meal Guard: Switched ${dayName}'s order from ${oldVendor.name} to ${vendorName} (one meal per office day).`
          );
          setTimeout(() => setGuardBanner(null), 4500);
        }
      }
      return { ...prev, [date]: mealId };
    });
    setCheckedDays((prev) => ({ ...prev, [date]: true }));
  };

  const activeSelectionEntries = useMemo(() => {
    if (!weekMenu) return [];
    return weekMenu.days
      .filter((d) => checkedDays[d.date] && selectedMealsByDate[d.date])
      .map((d) => {
        const mealId = selectedMealsByDate[d.date];
        const meal = d.meals.find((m) => m.id === mealId);
        const vendor = vendors.find((v) => v.id === meal?.vendorId);
        const cutoff = vendor
          ? evaluateVendorCutoff(
              d.date,
              vendor,
              publicSettings.cutoffMode,
              publicSettings.cutoffEnforcementEnabled,
              nowDate
            )
          : null;
        return {
          date: d.date,
          dayName: d.dayName,
          mealId,
          mealName: meal?.name || "",
          vendorName: vendor?.name || "",
          locked: cutoff?.locked ?? false,
          notes: notesByDate[d.date] || "",
        };
      });
  }, [
    weekMenu,
    checkedDays,
    selectedMealsByDate,
    vendors,
    publicSettings.cutoffMode,
    publicSettings.cutoffEnforcementEnabled,
    nowDate,
    notesByDate,
  ]);

  const handleSubmitOrder = async () => {
    if (!weekMenu) return;
    const openSelections = activeSelectionEntries.filter((e) => !e.locked);
    if (openSelections.length === 0) {
      setSubmitError(
        "Please select at least one open office day and pick a meal before submitting."
      );
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          weekStart: weekMenu.weekStart,
          selections: openSelections.map((s) => ({
            date: s.date,
            mealId: s.mealId,
            notes: s.notes || undefined,
          })),
          emailCopyToSelf,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to submit weekly booking");
      }

      setLastReceiptMeta({
        bookingGroupId: data.bookingGroupId,
        adminNotified: data.adminNotified,
      });
      await loadMenu(weekMenu.weekStart);
      setReceiptOpen(true);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Submission failed");
    } finally {
      setSubmitting(false);
    }
  };

  // Loading splash
  if (authLoading) {
    return (
      <div className="forms-wave-bg min-h-screen flex items-center justify-center p-6">
        <div className="bg-white/90 backdrop-blur-sm rounded-2xl shadow-lg px-8 py-6 flex items-center gap-3 border border-heosl-100">
          <div className="w-5 h-5 border-2 border-heosl-600 border-t-transparent rounded-full animate-spin" />
          <span className="text-sm font-medium text-slate-700">
            Loading HEOSL Smart Lunch Portal...
          </span>
        </div>
      </div>
    );
  }

  // Frictionless "Microsoft Forms-Style" Smart Company Email Recognition Gate
  if (!user) {
    return (
      <div className="forms-wave-bg min-h-screen flex flex-col items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-lg bg-white rounded-2xl shadow-xl border border-heosl-200/80 overflow-hidden">
          <div className="h-2.5 bg-gradient-to-r from-heosl-800 via-heosl-600 to-heosl-500" />
          <div className="p-7 sm:p-9">
            <div className="flex items-center gap-4 mb-6 pb-5 border-b border-slate-100">
              <div className="bg-white rounded-xl p-1.5 border border-heosl-100 shadow-xs shrink-0">
                <img
                  src="/heosl-logo.jpg"
                  alt="Heritage HEOSL Logo"
                  className="h-14 w-auto object-contain"
                />
              </div>
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-heosl-600">
                  Heritage Energy • {publicSettings.companyName}
                </span>
                <h1 className="text-2xl font-bold text-[#3E464D] leading-tight">
                  Smart Weekly Lunch Menu
                </h1>
              </div>
            </div>

            <p className="text-sm text-slate-600 leading-relaxed mb-6">
              Enter your company email (
              <span className="font-semibold text-heosl-700">
                name@{publicSettings.allowedDomain || "heosl.com"}
              </span>
              ) to open your weekly office lunch form immediately — no password
              needed. Your identity is recognized and remembered automatically.
            </p>

            <form
              onSubmit={(e) => handleLogin(undefined, e)}
              className="space-y-4"
            >
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600 mb-1.5">
                  Company Email Address *
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder={`firstname.lastname@${publicSettings.allowedDomain || "heosl.com"}`}
                    className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-heosl-600 focus:border-heosl-600 transition"
                  />
                </div>
              </div>

              {/* Optional Name & Dept for brand-new @heosl.com first-time visitors */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Full Name (optional if recognized)
                  </label>
                  <input
                    type="text"
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder="Auto-filled from email"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-heosl-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Department (optional)
                  </label>
                  <input
                    type="text"
                    value={deptInput}
                    onChange={(e) => setDeptInput(e.target.value)}
                    placeholder="e.g. Operations, IT, HR"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-heosl-600"
                  />
                </div>
              </div>

              {otpRequired && (
                <div className="bg-heosl-50 border border-heosl-200 rounded-xl p-4 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-heosl-900">
                    <KeyRound className="w-4 h-4 text-heosl-600" />
                    Enter 6-Digit Verification Code sent to {emailInput}
                  </div>
                  <input
                    type="text"
                    maxLength={6}
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value)}
                    placeholder="123456"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-heosl-300 bg-white font-mono text-base tracking-widest text-center focus:outline-none focus:ring-2 focus:ring-heosl-600"
                  />
                  {demoOtpHint && (
                    <p className="text-xs text-heosl-700">
                      Local Preview OTP Code:{" "}
                      <strong className="font-mono">{demoOtpHint}</strong>
                    </p>
                  )}
                </div>
              )}

              {loginError && (
                <div className="flex items-start gap-2 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{loginError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loginBusy}
                className="w-full py-3 px-5 rounded-xl bg-heosl-600 hover:bg-heosl-700 text-white font-semibold text-sm shadow-sm flex items-center justify-center gap-2 transition disabled:opacity-60 cursor-pointer"
              >
                {loginBusy ? "Recognizing company email..." : "Open Weekly Lunch Form"}
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            {/* Quick 1-click recognized directory switcher for instant testing */}
            {directoryPreview.length > 0 && (
              <div className="mt-6 pt-5 border-t border-slate-100">
                <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2.5">
                  Recognized Staff Directory — 1-Click Instant Access
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {directoryPreview.slice(0, 4).map((person) => (
                    <button
                      key={person.email}
                      type="button"
                      disabled={loginBusy}
                      onClick={() => handleLogin(person.email)}
                      className="text-left px-3 py-2 rounded-xl border border-slate-200 hover:border-heosl-400 hover:bg-heosl-50/60 transition group cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-slate-900 group-hover:text-heosl-900 truncate">
                          {person.name}
                        </span>
                        {person.role === "admin" && (
                          <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                            Admin
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {person.email}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
        <p className="mt-4 text-xs text-slate-600">
          Authorized {publicSettings.companyName} personnel only • Managed by{" "}
          <span className="font-medium">{publicSettings.adminEmail}</span>
        </p>
      </div>
    );
  }

  // Main Authenticated Weekly Lunch Booking View (Microsoft Forms-clean card style)
  const checkedDayObjects =
    weekMenu?.days.filter((d) => checkedDays[d.date]) || [];

  return (
    <div className="forms-wave-bg min-h-screen pb-28">
      {/* Top sticky navigation bar */}
      <header className="no-print sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-heosl-200/80 shadow-xs">
        <div className="max-w-4xl mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="/heosl-logo.jpg"
              alt="Heritage HEOSL Logo"
              className="h-10 w-auto object-contain rounded-md"
            />
            <div className="border-l border-slate-200 pl-3">
              <div className="text-sm font-bold text-heosl-800 leading-tight">
                {publicSettings.companyName} Lunch Portal
              </div>
              <div className="text-xs text-slate-500 flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5 text-heosl-600" />
                <span className="font-medium text-slate-700">{user.name}</span>
                <span className="hidden sm:inline">• {user.email}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {myOrders.length > 0 && (
              <button
                onClick={() => setReceiptOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-heosl-50 hover:bg-heosl-100 text-heosl-700 border border-heosl-200 text-xs font-semibold transition cursor-pointer"
              >
                <Receipt className="w-3.5 h-3.5" />
                My Meal Pass ({myOrders.length})
              </button>
            )}

            <button
              onClick={handleLogout}
              title="Switch email / sign out"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 text-xs font-medium transition cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Switch User</span>
            </button>
          </div>
        </div>
      </header>

      {/* Centered Microsoft Forms-inspired elevated card container */}
      <main className="no-print max-w-4xl mx-auto px-4 pt-6 space-y-5">
        {/* Form Title Hero Card */}
        <section className="bg-white rounded-2xl shadow-md border border-heosl-200/80 overflow-hidden">
          <div className="h-3 bg-gradient-to-r from-heosl-800 via-heosl-600 to-heosl-500" />
          <div className="p-6 sm:p-7">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
              <div>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#3E464D]">
                  LUNCH MENU
                </h1>
                <p className="text-sm font-semibold text-heosl-600 mt-1 flex items-center gap-1.5">
                  <Calendar className="w-4 h-4" />
                  {weekMenu ? `WEEK OF ${weekMenu.label.toUpperCase()}` : "Loading week..."}
                </p>
                <p className="text-xs text-slate-500 mt-2 max-w-xl leading-relaxed">
                  Your identity (<strong>{user.name}</strong>,{" "}
                  <strong>{user.department}</strong>) is attached automatically.
                  Select the days you will be in the office below and pick{" "}
                  <strong>one meal per day</strong> across our partner kitchens.
                </p>
              </div>

              {/* Week Switcher */}
              {availableWeeks.length > 0 && (
                <div className="shrink-0">
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                    Booking Week
                  </label>
                  <select
                    value={selectedWeekStart}
                    onChange={(e) => setSelectedWeekStart(e.target.value)}
                    className="px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-heosl-600"
                  >
                    {availableWeeks.map((w) => (
                      <option key={w.weekStart} value={w.weekStart}>
                        {w.tag}: {w.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Auto-Filled Identity Pill Bar */}
            <div className="mt-5 pt-4 border-t border-slate-100 flex flex-wrap items-center gap-3 text-xs">
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-heosl-50 text-heosl-900 border border-heosl-200 font-medium">
                <UserCheck className="w-3.5 h-3.5 text-heosl-600" />
                {user.name}
              </span>
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100 text-slate-700 font-medium">
                <Mail className="w-3.5 h-3.5 text-slate-500" />
                {user.email}
              </span>
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100 text-slate-700 font-medium">
                <Building2 className="w-3.5 h-3.5 text-slate-500" />
                {user.department}
              </span>
            </div>
          </div>
        </section>

        {/* Step 1: Office Availability Selector (Mon–Fri) */}
        {weekMenu && (
          <section className="bg-white rounded-2xl shadow-md border border-heosl-100 p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  1. Which days will you be in the office this week?
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Check your on-site days below. Unchecked days stay collapsed to
                  keep your form clean.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const all: Record<string, boolean> = {};
                    weekMenu.days.forEach((d) => {
                      const hasOpen = vendors.some(
                        (v) =>
                          !evaluateVendorCutoff(
                            d.date,
                            v,
                            publicSettings.cutoffMode,
                            publicSettings.cutoffEnforcementEnabled,
                            nowDate
                          ).locked
                      );
                      if (hasOpen) all[d.date] = true;
                    });
                    setCheckedDays(all);
                  }}
                  className="text-xs font-semibold text-heosl-600 hover:text-heosl-900 px-2.5 py-1 rounded-lg hover:bg-heosl-50 transition cursor-pointer"
                >
                  Select All Open Days
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              {weekMenu.days.map((day) => {
                const isChecked = Boolean(checkedDays[day.date]);
                const hasPick = Boolean(selectedMealsByDate[day.date]);
                const bookedOrder = myOrders.find((o) => o.date === day.date);
                const openVendorsCount = vendors.filter(
                  (v) =>
                    !evaluateVendorCutoff(
                      day.date,
                      v,
                      publicSettings.cutoffMode,
                      publicSettings.cutoffEnforcementEnabled,
                      nowDate
                    ).locked
                ).length;
                const allClosed = openVendorsCount === 0;

                return (
                  <button
                    key={day.date}
                    type="button"
                    onClick={() => toggleDay(day.date)}
                    className={`relative text-left p-3.5 rounded-xl border-2 transition cursor-pointer ${
                      isChecked
                        ? "border-heosl-600 bg-heosl-50/70 shadow-xs"
                        : "border-slate-200 bg-white hover:border-heosl-300"
                    } ${allClosed && !bookedOrder ? "opacity-65" : ""}`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span
                        className={`w-5 h-5 rounded-md flex items-center justify-center border text-xs ${
                          isChecked
                            ? "bg-heosl-600 border-heosl-600 text-white"
                            : "border-slate-300 bg-white"
                        }`}
                      >
                        {isChecked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                      </span>
                      {allClosed ? (
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-200 text-slate-600">
                          Closed
                        </span>
                      ) : bookedOrder ? (
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                          Booked
                        </span>
                      ) : hasPick ? (
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-heosl-100 text-heosl-700">
                          Picked
                        </span>
                      ) : null}
                    </div>
                    <div className="font-bold text-sm text-slate-900">
                      {day.dayName.slice(0, 3)}
                    </div>
                    <div className="text-xs text-slate-500">
                      {formatShortDate(day.date)}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Guardrail / Quick-fill notification toast */}
        {guardBanner && (
          <div className="bg-heosl-900 text-white text-xs font-medium px-4 py-3 rounded-xl shadow-md flex items-center gap-2">
            <Info className="w-4 h-4 text-heosl-300 shrink-0" />
            {guardBanner}
          </div>
        )}

        {/* Step 2: Day-by-Day Vendor Menus */}
        {menuLoading ? (
          <div className="bg-white rounded-2xl shadow-sm border border-heosl-100 p-10 text-center text-sm text-slate-500">
            Loading weekly menus...
          </div>
        ) : checkedDayObjects.length === 0 ? (
          <div className="bg-white rounded-2xl shadow-sm border border-heosl-100 p-10 text-center">
            <Calendar className="w-10 h-10 text-heosl-300 mx-auto mb-2" />
            <h3 className="text-base font-bold text-slate-800">
              No office days selected yet
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Tick the days you&apos;ll be on-site above to view the kitchen menus
              and place your weekly order.
            </p>
          </div>
        ) : (
          checkedDayObjects.map((day, dayIndex) => {
            const chosenMealId = selectedMealsByDate[day.date];
            const chosenMeal = day.meals.find((m) => m.id === chosenMealId);
            const chosenVendor = vendors.find((v) => v.id === chosenMeal?.vendorId);
            const existingConfirmed = myOrders.find((o) => o.date === day.date);

            return (
              <section
                key={day.date}
                className="bg-white rounded-2xl shadow-md border border-heosl-100 overflow-hidden"
              >
                {/* Day Card Header */}
                <div className="bg-slate-50/90 border-b border-slate-200 px-6 py-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-heosl-600 text-white text-xs font-bold">
                        {dayIndex + 2}
                      </span>
                      <h3 className="text-lg font-bold text-slate-900">
                        {day.dayName.toUpperCase()} — {formatSlashDate(day.date)}
                      </h3>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 ml-8">
                      Choose <strong>1 meal</strong> across any open vendor below
                      (Single-Meal Guard active).
                    </p>
                  </div>

                  {chosenMeal && chosenVendor ? (
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold max-w-xs">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span className="truncate">
                        {chosenVendor.name}: {chosenMeal.name}
                      </span>
                    </div>
                  ) : (
                    <span className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg">
                      No meal selected yet
                    </span>
                  )}
                </div>

                {/* Vendors list inside this day */}
                <div className="p-6 space-y-6">
                  {existingConfirmed && (
                    <div className="text-xs bg-heosl-50/80 border border-heosl-200 rounded-xl px-3.5 py-2.5 text-heosl-900 flex items-center justify-between gap-2">
                      <span>
                        <strong>Currently Booked:</strong>{" "}
                        {existingConfirmed.vendorName} —{" "}
                        {existingConfirmed.mealName}
                      </span>
                      <span className="font-semibold text-heosl-600 shrink-0">
                        {existingConfirmed.status}
                      </span>
                    </div>
                  )}

                  {vendors.map((vendor, vIdx) => {
                    const vendorMeals = day.meals.filter(
                      (m) => m.vendorId === vendor.id && m.available
                    );
                    if (vendorMeals.length === 0) return null;

                    const cutoff = evaluateVendorCutoff(
                      day.date,
                      vendor,
                      publicSettings.cutoffMode,
                      publicSettings.cutoffEnforcementEnabled,
                      nowDate
                    );

                    return (
                      <div
                        key={vendor.id}
                        className={`rounded-xl border p-4 transition ${
                          cutoff.locked
                            ? "border-slate-200 bg-slate-50/80 opacity-65"
                            : "border-slate-200 bg-white"
                        }`}
                      >
                        {/* Vendor Header mimicking MS Forms section headings + live cutoff badge */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-100">
                          <div>
                            <h4 className="text-sm font-extrabold tracking-wide text-slate-900 underline decoration-heosl-600/50 underline-offset-4">
                              {vIdx + 1}. {vendor.name}
                            </h4>
                            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-600 mt-1">
                              {publicSettings.cutoffMode === "weekly_until_830am" ||
                              publicSettings.cutoffMode === "window_4pm_to_830am"
                                ? `BOOKING WINDOW: 4:00 PM PRIOR EVENING – 8:30 AM ${day.dayName.toUpperCase()} MORNING.`
                                : `ALL ${vendor.name}'S ORDERS MUST BE SENT BEFORE ${vendor.cutoffLabel}.`}
                            </p>
                          </div>

                          {/* Live Cutoff Timer Pill */}
                          {cutoff.locked ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-200 text-slate-700 text-xs font-bold">
                              <Lock className="w-3.5 h-3.5" />
                              {cutoff.reason}
                            </span>
                          ) : (
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold ${
                                cutoff.urgent
                                  ? "bg-amber-100 text-amber-900 border border-amber-300 animate-pulse"
                                  : "bg-heosl-50 text-heosl-700 border border-heosl-200"
                              }`}
                            >
                              <Clock className="w-3.5 h-3.5" />
                              Closes {cutoff.deadlineLabel} •{" "}
                              {formatCountdown(cutoff.msRemaining)}
                            </span>
                          )}
                        </div>

                        {/* Radio-style Single-Meal Options */}
                        <div className="space-y-2">
                          {vendorMeals.map((meal) => {
                            const isSelected = chosenMealId === meal.id;
                            return (
                              <label
                                key={meal.id}
                                className={`flex items-start gap-3 p-3 rounded-xl border transition ${
                                  cutoff.locked
                                    ? "cursor-not-allowed border-transparent bg-slate-100/60"
                                    : isSelected
                                      ? "cursor-pointer border-heosl-600 bg-heosl-50/70 shadow-xs"
                                      : "cursor-pointer border-slate-200/80 hover:border-heosl-300 hover:bg-slate-50/70"
                                }`}
                              >
                                <input
                                  type="radio"
                                  name={`meal-${day.date}`}
                                  checked={isSelected}
                                  disabled={cutoff.locked}
                                  onChange={() =>
                                    handleSelectMeal(
                                      day.date,
                                      day.dayName,
                                      meal.id,
                                      vendor.name
                                    )
                                  }
                                  className="mt-1 h-4 w-4 text-heosl-600 accent-heosl-600 shrink-0"
                                />
                                <div className="flex-1 min-w-0">
                                  <div
                                    className={`text-sm ${
                                      isSelected
                                        ? "font-semibold text-heosl-950"
                                        : "font-medium text-slate-800"
                                    }`}
                                  >
                                    {meal.name}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                                    <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-md bg-slate-100 text-slate-700">
                                      {meal.proteinTag}
                                    </span>
                                    {meal.dietaryTags.map((tag) => (
                                      <span
                                        key={tag}
                                        className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-heosl-50/80 text-heosl-700 border border-heosl-100"
                                      >
                                        {tag}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}

                  {/* Optional Dietary Note for that Day */}
                  <div className="pt-1">
                    <label className="block text-xs font-medium text-slate-500 mb-1">
                      Optional kitchen note for {day.dayName} (e.g., low pepper,
                      allergy alert):
                    </label>
                    <input
                      type="text"
                      value={notesByDate[day.date] || ""}
                      onChange={(e) =>
                        setNotesByDate((prev) => ({
                          ...prev,
                          [day.date]: e.target.value,
                        }))
                      }
                      placeholder="Leave blank if none"
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-heosl-600"
                    />
                  </div>
                </div>
              </section>
            );
          })
        )}

        {/* Submit & Receipt Card */}
        {weekMenu && (
          <section className="bg-white rounded-2xl shadow-md border border-heosl-100 p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="text-sm font-bold text-slate-900">
                  Ready to submit your weekly schedule?
                </div>
                <p className="text-xs text-slate-500">
                  You can print or save your weekly meal pass as PDF immediately
                  after submitting.
                </p>
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 font-medium pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={emailCopyToSelf}
                    onChange={(e) => setEmailCopyToSelf(e.target.checked)}
                    className="rounded accent-heosl-600 w-4 h-4"
                  />
                  Email a copy of my weekly meal pass to{" "}
                  <span className="font-semibold text-heosl-700">{user.email}</span>
                </label>
              </div>

              <button
                type="button"
                disabled={submitting || activeSelectionEntries.filter((e) => !e.locked).length === 0}
                onClick={handleSubmitOrder}
                className="shrink-0 px-7 py-3.5 rounded-xl bg-heosl-600 hover:bg-heosl-700 text-white font-bold text-sm shadow-md transition disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {submitting
                  ? "Submitting Order..."
                  : `Submit Weekly Order (${activeSelectionEntries.filter((e) => !e.locked).length} day${activeSelectionEntries.filter((e) => !e.locked).length === 1 ? "" : "s"})`}
              </button>
            </div>

            {submitError && (
              <div className="mt-4 flex items-start gap-2 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{submitError}</span>
              </div>
            )}
          </section>
        )}

        <footer className="text-center text-xs text-slate-600 pt-2 pb-6">
          HEOSL Smart Lunch Portal • Need help with a meal or cutoff? Click{" "}
          <strong>Need Help / Report Issue</strong> in the bottom-right corner.
        </footer>
      </main>

      {/* Digital Meal Pass & Print Modal */}
      {receiptOpen && weekMenu && (
        <MealPassReceipt
          user={user}
          weekLabel={weekMenu.label}
          weekStart={weekMenu.weekStart}
          bookingGroupId={lastReceiptMeta.bookingGroupId}
          orders={myOrders}
          adminNotified={lastReceiptMeta.adminNotified}
          adminEmail={publicSettings.adminEmail}
          onClose={() => setReceiptOpen(false)}
          onOrderCancelled={async () => {
            await loadMenu(weekMenu.weekStart);
          }}
        />
      )}

      {/* Floating AI Support & Ticket Escalation Widget */}
      <SupportChatWidget
        user={user}
        adminEmail={publicSettings.adminEmail}
        vendors={vendors}
        myOrders={myOrders}
        onOrdersChanged={() => loadMenu(selectedWeekStart || undefined)}
      />
    </div>
  );
}
