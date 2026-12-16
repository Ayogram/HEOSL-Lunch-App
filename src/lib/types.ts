export type UserRole = "staff" | "admin";

export interface StaffMember {
  id: string;
  email: string;
  name: string;
  department: string;
  role: UserRole;
  active: boolean;
  receiveAdminEmails?: boolean;
  createdAt: string;
}

export interface Vendor {
  id: string;
  name: string;
  email: string; // Vendor kitchen email address for automatic Excel order dispatch
  cutoffHour: number; // 24-hour format, e.g., 8 for 8:30 AM or 17 for 5:00 PM
  cutoffMinute: number;
  cutoffLabel: string; // e.g., "8:30 AM" or "5:00 PM"
  accentColor: string;
  description: string;
  active: boolean;
  sortOrder: number;
}

export interface MealOption {
  id: string;
  vendorId: string;
  name: string;
  proteinTag: string; // e.g., "Chicken", "Fish", "Beef", "Cowleg", "Turkey", "Salad/Wrap"
  dietaryTags: string[]; // e.g., ["Swallow", "Rice", "Light Option", "Spicy"]
  available: boolean;
}

export interface DayMenu {
  date: string; // YYYY-MM-DD
  dayName: string; // Monday..Friday
  meals: MealOption[];
}

export interface WeeklyMenu {
  weekStart: string; // Monday YYYY-MM-DD
  label: string; // e.g., "Week of 14 Dec – 18 Dec 2026"
  days: DayMenu[];
  updatedAt: string;
}

export type OrderStatus = "Confirmed" | "Sent to Kitchen" | "Delivered" | "Cancelled";

export interface LunchOrder {
  id: string;
  bookingGroupId: string;
  weekStart: string;
  date: string; // YYYY-MM-DD
  dayName: string;
  staffId: string;
  staffName: string;
  staffEmail: string;
  department: string;
  vendorId: string;
  vendorName: string;
  mealId: string;
  mealName: string;
  proteinTag: string;
  status: OrderStatus;
  notes?: string;
  submittedAt: string;
  updatedAt: string;
  sentToVendorAt?: string; // Timestamp when this order was dispatched in a vendor Excel sheet
  sentBatchLabel?: string;
}

export type TicketStatus = "Open" | "In Progress" | "Resolved";
export type TicketPriority = "Low" | "Medium" | "High" | "Urgent";

export interface SupportTicket {
  id: string; // e.g., LNC-2026-001
  staffName: string;
  staffEmail: string;
  department: string;
  orderId?: string;
  dayDate?: string;
  vendorName?: string;
  issueType: string;
  priority: TicketPriority;
  summary: string;
  description: string;
  status: TicketStatus;
  adminNotes?: string;
  createdAt: string;
  updatedAt: string;
}

export type EmailType =
  | "admin_notification"
  | "user_receipt"
  | "ticket_escalation"
  | "cutoff_summary"
  | "vendor_dispatch"
  | "otp";

export interface EmailLog {
  id: string;
  to: string;
  cc?: string;
  subject: string;
  type: EmailType;
  bodyText: string;
  bodyHtml: string;
  attachmentFilename?: string;
  attachmentStoredName?: string;
  attachmentBase64?: string;
  messageId?: string;
  deliveryStatus: "sent_smtp" | "logged_local_preview" | "failed";
  error?: string;
  createdAt: string;
}

export interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  alwaysCopyInboxEmail: string;
}

export type CutoffMode =
  | "weekly_until_830am"
  | "window_4pm_to_830am"
  | "day_prior"
  | "same_day";

export interface PortalSettings {
  companyName: string;
  portalTitle: string;
  adminEmail: string;
  extraAdminEmails?: string[];
  instantEmailAlerts: boolean;
  allowDomainWildcard: boolean;
  allowedDomain: string;
  cutoffMode: CutoffMode;
  cutoffEnforcementEnabled: boolean;
  requireOtpLogin: boolean;
  adminPin: string;
  dailySummaryTimes: string[];
  smtp?: SmtpSettings;
}

export interface OtpRecord {
  email: string;
  code: string;
  expiresAt: string;
}

export interface AdminReadState {
  lastSeenOrdersAt: string;
  readTicketIds: string[];
  readEmailIds: string[];
}

export interface DatabaseSchema {
  settings: PortalSettings;
  staff: StaffMember[];
  vendors: Vendor[];
  weeklyMenus: WeeklyMenu[];
  orders: LunchOrder[];
  tickets: SupportTicket[];
  emailLogs: EmailLog[];
  otpCodes: OtpRecord[];
  ticketCounter: number;
  adminReadState?: AdminReadState;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  department: string;
  role: UserRole;
}

export interface CutoffEvaluation {
  locked: boolean;
  reason: string;
  deadlineIso: string;
  deadlineLabel: string;
  msRemaining: number;
  urgent: boolean; // < 90 minutes left
}
