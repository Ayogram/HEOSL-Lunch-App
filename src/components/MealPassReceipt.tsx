"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  Mail,
  Printer,
  CalendarDays,
  X,
  Trash2,
  Utensils,
  Bell,
  FileSpreadsheet,
} from "lucide-react";
import { formatSlashDate } from "@/lib/dates";
import { LunchOrder, SessionUser } from "@/lib/types";
import { HeritageStrataBackdrop } from "./HeritageGraphics";

interface MealPassReceiptProps {
  user: SessionUser;
  weekLabel: string;
  weekStart: string;
  bookingGroupId?: string;
  orders: LunchOrder[];
  adminNotified?: boolean;
  adminEmail?: string;
  onClose: () => void;
  onOrderCancelled?: (orderId: string) => void;
}

export default function MealPassReceipt({
  user,
  weekLabel,
  weekStart,
  bookingGroupId,
  orders,
  adminNotified,
  adminEmail,
  onClose,
  onOrderCancelled,
}: MealPassReceiptProps) {
  const [emailing, setEmailing] = useState(false);
  const [emailFeedback, setEmailFeedback] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const activeOrders = orders
    .filter((o) => o.status !== "Cancelled")
    .sort((a, b) => a.date.localeCompare(b.date));

  const handlePrint = () => {
    window.print();
  };

  const handleEmailSelf = async () => {
    setEmailing(true);
    setEmailFeedback(null);
    try {
      const res = await fetch("/api/orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "email_receipt", weekStart }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not send email copy");
      const modeNote =
        data.emailLog?.deliveryStatus === "sent_smtp"
          ? `Sent to ${user.email}`
          : `Receipt queued & logged for ${user.email} (visible in Admin Email Log)`;
      setEmailFeedback(modeNote);
    } catch (err) {
      setEmailFeedback(
        err instanceof Error ? err.message : "Failed to email receipt"
      );
    } finally {
      setEmailing(false);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    setCancellingId(orderId);
    setCancelError(null);
    try {
      const res = await fetch("/api/orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel_own", orderId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Unable to cancel order");
      onOrderCancelled?.(orderId);
    } catch (err) {
      setCancelError(err instanceof Error ? err.message : "Cancel failed");
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 overflow-y-auto print:static print:bg-white print:p-0">
      <div className="print-only-pass relative w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-heosl-200 overflow-hidden my-8 print:my-0 print:rounded-none">
        {/* Top HEOSL Heritage Navy header with official logo & seismic strata */}
        <div className="heritage-navy-surface text-white px-6 py-5 flex items-start justify-between gap-4 overflow-hidden">
          <HeritageStrataBackdrop className="absolute inset-0 w-full h-full" opacity={0.12} />
          <div className="relative z-10 flex items-start gap-3.5">
            <div className="bg-white rounded-xl p-1.5 shadow-md shrink-0">
              <img
                src="/heosl-logo.jpg"
                alt="Heritage HEOSL Logo"
                className="h-11 w-auto object-contain"
              />
            </div>
            <div>
              <div className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider bg-white/15 px-2.5 py-0.5 rounded-full mb-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Confirmed Weekly Meal Pass
              </div>
              <h2 className="font-heritage text-xl font-bold tracking-tight">
                HERITAGE Office Lunch Receipt
              </h2>
              <p className="text-blue-200 text-sm mt-0.5 flex items-center gap-1.5">
                <CalendarDays className="w-4 h-4" />
                {weekLabel}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close receipt"
            className="relative z-10 no-print p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/15 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5">
          {/* Staff Identity & Ref Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4 text-sm">
            <div>
              <span className="text-xs uppercase font-semibold text-slate-500 block">
                Staff Member
              </span>
              <span className="font-semibold text-slate-900">{user.name}</span>
              <span className="text-xs text-slate-500 block truncate">
                {user.email}
              </span>
            </div>
            <div>
              <span className="text-xs uppercase font-semibold text-slate-500 block">
                Department
              </span>
              <span className="font-medium text-slate-800">{user.department}</span>
            </div>
            <div>
              <span className="text-xs uppercase font-semibold text-slate-500 block">
                Pass Reference
              </span>
              <span className="font-mono font-semibold text-heosl-700">
                {bookingGroupId || activeOrders[0]?.bookingGroupId || "HEOSL-PASS"}
              </span>
              <span className="text-xs text-slate-500 block">
                {activeOrders.length} office day{activeOrders.length === 1 ? "" : "s"}
              </span>
            </div>
          </div>

          {/* Admin sync status banner */}
          {typeof adminNotified === "boolean" && (
            <div className="no-print flex items-start gap-2.5 text-xs bg-heosl-50 border border-heosl-200 text-heosl-900 rounded-xl px-4 py-3">
              {adminNotified ? (
                <Bell className="w-4 h-4 text-heosl-600 shrink-0 mt-0.5" />
              ) : (
                <FileSpreadsheet className="w-4 h-4 text-heosl-600 shrink-0 mt-0.5" />
              )}
              <div>
                {adminNotified ? (
                  <>
                    <strong>Logged &amp; Emailed:</strong> Your weekly order is live
                    in the Admin Excel Grid and an instant email notification was sent
                    to <strong>{adminEmail || "olivia.ibelo@heosl.com"}</strong>.
                  </>
                ) : (
                  <>
                    <strong>Logged to Live Admin Grid:</strong> Your booking is
                    recorded automatically in Olivia&apos;s Excel-style backend sheet
                    (instant email alerts are currently toggled OFF).
                  </>
                )}
              </div>
            </div>
          )}

          {cancelError && (
            <div className="no-print text-xs bg-rose-50 border border-rose-200 text-rose-800 rounded-lg px-3.5 py-2.5">
              {cancelError}
            </div>
          )}

          {/* Weekly Orders Table */}
          {activeOrders.length === 0 ? (
            <div className="text-center py-8 text-slate-500 text-sm">
              No active bookings remaining for this week.
            </div>
          ) : (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-left text-sm">
                <thead className="bg-heosl-50 border-b border-heosl-200 text-heosl-900 text-xs uppercase">
                  <tr>
                    <th className="py-2.5 px-3.5 font-semibold">Day &amp; Date</th>
                    <th className="py-2.5 px-3.5 font-semibold">Vendor</th>
                    <th className="py-2.5 px-3.5 font-semibold">Selected Meal</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right no-print">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeOrders.map((order) => (
                    <tr key={order.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-3.5 whitespace-nowrap">
                        <div className="font-semibold text-slate-900">
                          {order.dayName}
                        </div>
                        <div className="text-xs text-slate-500">
                          {formatSlashDate(order.date)}
                        </div>
                      </td>
                      <td className="py-3 px-3.5 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-heosl-50 text-heosl-700 border border-heosl-200 text-xs font-semibold">
                          <Utensils className="w-3 h-3" />
                          {order.vendorName}
                        </span>
                      </td>
                      <td className="py-3 px-3.5 text-slate-700">
                        {order.mealName}
                        {order.notes && (
                          <div className="text-xs text-amber-700 mt-0.5">
                            Note: {order.notes}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3.5 text-right no-print">
                        <button
                          onClick={() => handleCancelOrder(order.id)}
                          disabled={cancellingId === order.id}
                          title="Cancel this day's order (before cutoff)"
                          className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 hover:text-rose-800 hover:bg-rose-50 px-2 py-1 rounded-md transition disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {cancellingId === order.id ? "..." : "Cancel"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {emailFeedback && (
            <div className="no-print text-xs bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg px-3.5 py-2.5 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              {emailFeedback}
            </div>
          )}

          {/* Action Buttons */}
          <div className="no-print flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                onClick={handlePrint}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-heosl-600 hover:bg-heosl-700 text-white text-sm font-semibold shadow-sm transition cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                Print / Save as PDF
              </button>
              <button
                onClick={handleEmailSelf}
                disabled={emailing || activeOrders.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-heosl-50 text-slate-800 border border-slate-300 text-sm font-semibold transition disabled:opacity-50 cursor-pointer"
              >
                <Mail className="w-4 h-4 text-heosl-600" />
                {emailing ? "Sending..." : "Email Copy to Self"}
              </button>
            </div>
            <button
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Back to Weekly Form
            </button>
          </div>

          {/* Print-only footer */}
          <div className="hidden print:block text-xs text-slate-500 border-t border-slate-200 pt-3">
            Generated by HEOSL Smart Lunch Portal on {new Date().toLocaleString()} •
            Support &amp; Admin: {adminEmail || "olivia.ibelo@heosl.com"}
          </div>
        </div>
      </div>
    </div>
  );
}
