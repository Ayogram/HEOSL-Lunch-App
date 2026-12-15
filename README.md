# HEOSL Smart Lunch Portal

A modern Next.js 15 weekly corporate lunch booking app built to upgrade HEOSL's daily Microsoft Forms workflow into a smart, automated weekly portal with an Excel-style admin backend and AI support desk.

## Features Implemented

### 1. Frictionless Microsoft Forms-Style Staff Access (`/`)
- **Smart `@heosl.com` Email Recognition**: Staff enter their company email once; recognized accounts open straight into the weekly lunch menu with Name, Email, and Department auto-filled (no manual Name field or password friction). Optional 6-digit OTP verification can be toggled ON from Admin Settings.
- **Weekly Multi-Day Office Selector**: Check the days you'll be on-site (Mon–Fri); unchecked days remain collapsed.
- **Single-Meal-Per-Day Guard**: Selecting a dish from one vendor (e.g., `1303 GOURMET`) automatically deselects any dish from another vendor for that same day.
- **Live Vendor Cutoff Timers & Automatic Locking**: Enforces **5:00 PM** for `1303 GOURMET` and **6:00 PM** for `IKOOKOMI`, `SWEET BROWN KITCHEN`, and `ARC KITCHEN`.
- **1-Click "Repeat Last Week's Favorites"**: Matches a staff member's past orders against the active week's menu for instant quick-fill.
- **Digital Weekly Meal Pass & Print / Save PDF**: Generates a clean Microsoft Forms-style receipt modal with 1-click Print / Save as PDF, Email Copy to Self, and pre-cutoff self-cancellation.

### 2. Frontend AI Support Agent & Escalation Ticketing
- Floating **Need Help / Report Issue** widget in the bottom-right corner.
- **Tier 1 (Instant Resolution)**: Answers vendor cutoff rules, checks weekly bookings, searches dishes, and performs self-service order cancellations before cutoff. Powered by **Gemini 2.5 Flash** (via `GEMINI_API_KEY`) with a built-in local smart engine fallback when no key is set.
- **Tier 2 (Smart Ticket Escalation)**: Collects structured complaint details, assigns a unique Ticket ID (`LNC-2026-xxx`), logs it to the Admin Ticket Desk, and emails `olivia.ibelo@heosl.com` with the staff member CC'd.

### 3. Olivia's Excel-Style Admin Backend (`/admin`)
- Protected by admin role (`olivia.ibelo@heosl.com`).
- **Prominent Notification Toggle (`Instant Email Alerts: ON / OFF`)**: Toggle between instant email alerts on every submission vs. silent live-grid logging + on-demand Daily Cutoff Summary emails.
- **Live Excel-Style Orders Grid (TanStack Table + SheetJS)**: Spreadsheet view recording `Timestamp | Staff Name | Email | Department | Day | Vendor | Selected Meal | Status`, live Vendor Prep Counters at the top, 1-click Copy Kitchen Counts, inline status updates, and **1-Click Export to Excel (`.xlsx`) & `.csv`**.
- **Weekly Menu Uploader**: Add/delete dishes per day & vendor, download a sample Excel template, upload a full weekly `.xlsx` menu sheet, and adjust vendor cutoff times.
- **Staff Whitelist, AI Tickets Desk & Email Outbox Log**: Manage approved `@heosl.com` access, resolve escalated complaints, and inspect every outbound email.

## Running Locally

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) for the Staff Weekly Lunch Portal, and [http://localhost:3000/admin](http://localhost:3000/admin) for Olivia's Admin Dashboard.

## Connecting Live SMTP Email & Gemini 2.5 Flash AI

Copy `.env.example` to `.env.local` and fill in your credentials:
- `GEMINI_API_KEY` — activates live Gemini 2.5 Flash tool-calling in the AI Support Agent.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` (or `RESEND_API_KEY`) — switches outbound emails from Local Outbox Preview mode to live inbox delivery.
