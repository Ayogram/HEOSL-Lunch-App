"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  MessageCircleQuestion,
  Send,
  Sparkles,
  Ticket,
  X,
} from "lucide-react";
import { formatSlashDate } from "@/lib/dates";
import {
  LunchOrder,
  SessionUser,
  SupportTicket,
  TicketPriority,
  Vendor,
} from "@/lib/types";

interface SupportChatWidgetProps {
  user: SessionUser;
  adminEmail: string;
  vendors: Vendor[];
  myOrders: LunchOrder[];
  onOrdersChanged?: () => void;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  ticket?: SupportTicket;
  quickReplies?: string[];
}

export default function SupportChatWidget({
  user,
  adminEmail,
  vendors,
  myOrders,
  onOrdersChanged,
}: SupportChatWidgetProps) {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"chat" | "ticket">("chat");
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      content: `Hi ${user.name.split(" ")[0]}! I'm the HEOSL Lunch AI Support Assistant. Ask me about vendor cutoff times, your weekly bookings, cancelling a day before cutoff, or tell me if you had a meal issue so I can escalate a ticket directly to ${adminEmail}.`,
      quickReplies: [
        "Why is 1303 Gourmet locked after 5 PM?",
        "Show my weekly bookings",
        "Wrong meal delivered — report to Olivia",
      ],
    },
  ]);

  // Direct formal ticket escalation state
  const [issueType, setIssueType] = useState("Wrong Meal Delivered");
  const [priority, setPriority] = useState<TicketPriority>("High");
  const [selectedOrderId, setSelectedOrderId] = useState("");
  const [vendorName, setVendorName] = useState("");
  const [summary, setSummary] = useState("");
  const [description, setDescription] = useState("");
  const [ticketSubmitting, setTicketSubmitting] = useState(false);
  const [createdTicket, setCreatedTicket] = useState<SupportTicket | null>(null);
  const [ticketError, setTicketError] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, open, activeTab]);

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: text,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput("");
    setSending(true);

    try {
      const res = await fetch("/api/support", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "chat",
          messages: nextHistory.map((m) => ({
            role: m.role,
            content: m.content,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Support assistant error");

      const assistantMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: "assistant",
        content: data.reply,
        ticket: data.ticketCreated,
        quickReplies: data.suggestedQuickReplies,
      };
      setMessages((prev) => [...prev, assistantMsg]);

      if (data.cancelledOrderId) {
        onOrdersChanged?.();
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "assistant",
          content:
            err instanceof Error
              ? err.message
              : "Sorry, I hit a snag. Please use the Raise Ticket tab to email Olivia directly.",
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setTicketSubmitting(true);
    setTicketError(null);
    setCreatedTicket(null);

    try {
      const linkedOrder = myOrders.find((o) => o.id === selectedOrderId);
      const res = await fetch("/api/support", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "ticket",
          issueType,
          priority,
          orderId: linkedOrder?.id,
          dayDate: linkedOrder?.date,
          vendorName: vendorName || linkedOrder?.vendorName || undefined,
          summary,
          description,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not create ticket");

      setCreatedTicket(data.ticket);
      setSummary("");
      setDescription("");
    } catch (err) {
      setTicketError(err instanceof Error ? err.message : "Failed to submit ticket");
    } finally {
      setTicketSubmitting(false);
    }
  };

  // Format lightweight **bold** markdown inside AI replies
  const renderRichText = (text: string) => {
    return text.split("\n").map((line, i) => {
      const parts = line.split(/(\*\*.*?\*\*)/g);
      return (
        <p key={i} className={i > 0 ? "mt-1.5" : ""}>
          {parts.map((part, j) =>
            part.startsWith("**") && part.endsWith("**") ? (
              <strong key={j} className="font-semibold">
                {part.slice(2, -2)}
              </strong>
            ) : (
              <span key={j}>{part}</span>
            )
          )}
        </p>
      );
    });
  };

  return (
    <div className="no-print fixed bottom-5 right-5 z-40">
      {/* Floating launcher pill */}
      {!open && (
        <button
          onClick={() => setOpen(true)}
          className="group flex items-center gap-2.5 pl-4 pr-5 py-3 rounded-full bg-heosl-700 hover:bg-heosl-800 text-white shadow-xl border border-heosl-500/40 transition hover:scale-[1.02] cursor-pointer"
        >
          <span className="relative flex h-3 w-3">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-sky-300 opacity-75" />
            <span className="relative inline-flex rounded-full h-3 w-3 bg-sky-400" />
          </span>
          <MessageCircleQuestion className="w-5 h-5" />
          <span className="text-sm font-semibold">Need Help / Report Issue</span>
        </button>
      )}

      {/* Expanded AI Assistant & Ticketing Drawer */}
      {open && (
        <div className="w-[370px] sm:w-[410px] max-w-[calc(100vw-2rem)] h-[560px] max-h-[82vh] bg-white rounded-2xl shadow-2xl border border-heosl-200 flex flex-col overflow-hidden">
          {/* Header */}
          <div className="bg-gradient-to-r from-heosl-800 to-heosl-600 text-white px-4 py-3.5 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center">
                <Bot className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold leading-tight flex items-center gap-1.5">
                  HEOSL Lunch AI Desk
                  <Sparkles className="w-3.5 h-3.5 text-amber-200" />
                </div>
                <div className="text-[11px] text-heosl-100">
                  Instant Help • Escalates to {adminEmail}
                </div>
              </div>
            </div>
            <button
              onClick={() => setOpen(false)}
              aria-label="Close support chat"
              className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/15 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Mode Tabs */}
          <div className="grid grid-cols-2 border-b border-slate-200 bg-slate-50 text-xs font-semibold">
            <button
              onClick={() => setActiveTab("chat")}
              className={`py-2.5 flex items-center justify-center gap-1.5 border-b-2 transition cursor-pointer ${
                activeTab === "chat"
                  ? "border-heosl-600 text-heosl-800 bg-white"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              <Bot className="w-3.5 h-3.5" />
              AI Assistant (Tier 1)
            </button>
            <button
              onClick={() => setActiveTab("ticket")}
              className={`py-2.5 flex items-center justify-center gap-1.5 border-b-2 transition cursor-pointer ${
                activeTab === "ticket"
                  ? "border-rose-600 text-rose-800 bg-white"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              <Ticket className="w-3.5 h-3.5" />
              Raise Ticket (Tier 2)
            </button>
          </div>

          {/* Tab 1: Live AI Chat */}
          {activeTab === "chat" ? (
            <>
              <div
                ref={scrollRef}
                className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/70"
              >
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${
                      msg.role === "user" ? "items-end" : "items-start"
                    }`}
                  >
                    <div
                      className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-2xs ${
                        msg.role === "user"
                          ? "bg-heosl-600 text-white rounded-br-sm"
                          : "bg-white text-slate-800 border border-slate-200 rounded-bl-sm"
                      }`}
                    >
                      {renderRichText(msg.content)}

                      {msg.ticket && (
                        <div className="mt-2.5 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 space-y-1">
                          <div className="font-bold flex items-center gap-1.5 text-[11px]">
                            <Ticket className="w-3.5 h-3.5 text-rose-700" />
                            Ticket {msg.ticket.id} Dispatched
                          </div>
                          <div className="text-[11px]">
                            {msg.ticket.issueType} • Sent to {adminEmail}
                          </div>
                        </div>
                      )}
                    </div>

                    {msg.role === "assistant" &&
                      msg.quickReplies &&
                      msg.quickReplies.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 mt-2 max-w-[95%]">
                          {msg.quickReplies.map((qr) => (
                            <button
                              key={qr}
                              type="button"
                              disabled={sending}
                              onClick={() => sendMessage(qr)}
                              className="text-[11px] font-medium px-2.5 py-1 rounded-full bg-white border border-heosl-200 text-heosl-700 hover:bg-heosl-50 transition cursor-pointer"
                            >
                              {qr}
                            </button>
                          ))}
                        </div>
                      )}
                  </div>
                ))}

                {sending && (
                  <div className="flex items-center gap-2 text-xs text-slate-500 pl-1">
                    <div className="w-3.5 h-3.5 border-2 border-heosl-600 border-t-transparent rounded-full animate-spin" />
                    Checking menu rules &amp; bookings...
                  </div>
                )}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  sendMessage();
                }}
                className="p-3 border-t border-slate-200 bg-white flex items-center gap-2"
              >
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Ask about cutoffs, cancel a day, or report an issue..."
                  className="flex-1 px-3.5 py-2 rounded-xl border border-slate-300 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-heosl-600"
                />
                <button
                  type="submit"
                  disabled={sending || !input.trim()}
                  className="p-2.5 rounded-xl bg-heosl-600 hover:bg-heosl-700 text-white disabled:opacity-50 transition cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </>
          ) : (
            /* Tab 2: Direct Structured Escalation Form to Olivia */
            <div className="flex-1 overflow-y-auto p-4 bg-white">
              {createdTicket ? (
                <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 text-center space-y-3">
                  <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
                  <h4 className="text-sm font-bold text-emerald-950">
                    Complaint Escalated to Olivia
                  </h4>
                  <div className="inline-block font-mono text-sm font-bold px-3 py-1 rounded-lg bg-white border border-emerald-300 text-emerald-800">
                    {createdTicket.id}
                  </div>
                  <p className="text-xs text-emerald-900 leading-relaxed">
                    A formatted complaint summary has been sent to{" "}
                    <strong>{adminEmail}</strong> with{" "}
                    <strong>{user.email}</strong> CC&apos;d.
                  </p>
                  <button
                    type="button"
                    onClick={() => setCreatedTicket(null)}
                    className="px-4 py-2 rounded-xl bg-heosl-600 text-white text-xs font-semibold hover:bg-heosl-700 transition cursor-pointer"
                  >
                    Submit Another Ticket
                  </button>
                </div>
              ) : (
                <form onSubmit={handleCreateTicket} className="space-y-3 text-xs">
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-amber-900 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      Use this form for operational complaints (wrong/missing
                      meal, allergy emergency, or late-cutoff exception). Sent
                      directly to <strong>{adminEmail}</strong>.
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Issue Type
                      </label>
                      <select
                        value={issueType}
                        onChange={(e) => setIssueType(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                      >
                        <option>Wrong Meal Delivered</option>
                        <option>Missing Meal Delivery</option>
                        <option>Food Quality Issue</option>
                        <option>Allergy / Dietary Emergency</option>
                        <option>Late Cutoff Exception Request</option>
                        <option>Other Lunch Complaint</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Priority
                      </label>
                      <select
                        value={priority}
                        onChange={(e) =>
                          setPriority(e.target.value as TicketPriority)
                        }
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                      >
                        <option value="Low">Low</option>
                        <option value="Medium">Medium</option>
                        <option value="High">High</option>
                        <option value="Urgent">Urgent</option>
                      </select>
                    </div>
                  </div>

                  {myOrders.length > 0 && (
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Affected Booking (optional)
                      </label>
                      <select
                        value={selectedOrderId}
                        onChange={(e) => {
                          setSelectedOrderId(e.target.value);
                          const ord = myOrders.find(
                            (o) => o.id === e.target.value
                          );
                          if (ord) setVendorName(ord.vendorName);
                        }}
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                      >
                        <option value="">-- Select affected meal --</option>
                        {myOrders.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.dayName} ({formatSlashDate(o.date)}) — {o.vendorName}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Vendor
                    </label>
                    <select
                      value={vendorName}
                      onChange={(e) => setVendorName(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="">-- Optional / Select Kitchen --</option>
                      {vendors.map((v) => (
                        <option key={v.id} value={v.name}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Short Subject *
                    </label>
                    <input
                      type="text"
                      required
                      value={summary}
                      onChange={(e) => setSummary(e.target.value)}
                      placeholder="e.g., Received rice instead of Edikaikong soup"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Full Details *
                    </label>
                    <textarea
                      required
                      rows={3}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Describe what happened so Olivia can resolve it quickly..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 resize-none"
                    />
                  </div>

                  {ticketError && (
                    <div className="text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                      {ticketError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={ticketSubmitting}
                    className="w-full py-2.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white font-bold shadow-xs transition disabled:opacity-50 cursor-pointer"
                  >
                    {ticketSubmitting
                      ? "Escalating Ticket..."
                      : `Escalate Ticket to ${adminEmail}`}
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
