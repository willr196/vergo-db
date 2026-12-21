import { Router } from "express";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import { TO_EMAIL, sendQuoteNotificationEmail, sendQuoteConfirmationEmail } from "../services/email";
import { emailSendingSuppressed } from "../services/email/suppression";
import {
  composeEmail, emailBody, sectionHeading, htmlParagraph, paragraph, infoBox, contentCard,
  accentCard, cardHeading, detailTable, orderedList, smallPrint, signOff, mono, type DetailRow,
} from "../services/email/templates/components";
import { logger, maskEmail } from "../services/logger";
import { SITE_TERMS } from "../config/pricing";
import { SITE } from "../site/content";
import { prisma } from "../prisma";
import { env } from "../env";
import { enquirySource, type EnquirySource } from "../services/enquirySource";

const r = Router();

const quoteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  // Per address, and a refused request is saved nowhere, so this sits high enough
  // that people sharing an office or venue network don't lose a real enquiry.
  max: 20,
  message: { error: "Too many quote submissions. Please try again later." }
});

/** The owner's reply-time wording, as the site says it after sending. Empty names no time. */
const replyLine = () => (SITE.replyTime ? `We'll reply ${SITE.replyTime}.` : "We'll be in touch soon.");

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const safe = (value: string | number | null | undefined) =>
  escapeHtml(String(value ?? ''));

// Sending is optional - graceful degradation if Resend is not configured, and
// never attempted at all under NODE_ENV=test.
const emailEnabled = !emailSendingSuppressed() && Boolean(process.env.RESEND_API_KEY);

// ============================================
// VALIDATION SCHEMAS
// ============================================
// Two intents share this endpoint. A booking is someone saying "yes, book this",
// so it has to carry everything we need to actually staff the job. An enquiry is
// someone asking a question off the back of the on-page estimate — the only thing
// we insist on there is a way of replying to them.
const baseQuoteShape = {
  // Contact details
  name: z.string().min(2).max(100).trim().optional(),
  email: z.string().email().max(255).trim().optional(),
  phone: z.string().max(20).optional(),
  company: z.string().max(200).optional(),
  
  // Event details
  eventType: z.string().min(2).max(100).trim().optional(),
  eventDate: z.string().optional(), // ISO date string
  // The last day of a multi-day booking, yyyy-mm-dd. Same times and staff each
  // day; anything that differs day to day goes in the message.
  eventEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Last day must be a date").optional(),
  duration: z.number().int().min(1).max(30).optional(), // Days
  location: z.string().max(200).optional(),
  // Which of the cities we cover the event is in. The quote form asks; the
  // other forms that post here don't, so it stays optional.
  city: z.enum(["London", "Birmingham"]).optional(),
  venue: z.string().max(200).optional(),
  shiftStart: z.string().max(10).optional(),
  shiftEnd: z.string().max(10).optional(),
  // An overnight finish. Without it a 22:00-03:00 shift reads as either five
  // hours or a typo, and the roster needs to know which.
  shiftEndsNextDay: z.boolean().optional(),
  guestCount: z.number().int().min(1).max(100000).optional(),
  // What the team should turn up in: "all blacks", "black tie", the client's
  // own branded kit. Free text, optional on both intents.
  dressCode: z.string().max(200).trim().optional(),
  requestedLane: z.enum(["FLEX", "SELECT", "MANAGED"]).optional(),
  // Standard or Premium, chosen for the whole booking on the quote form.
  serviceLevel: z.enum(["STANDARD", "PREMIUM"]).optional(),
  
  // Staff requirements. staffNeeded is the headcount across every role;
  // staffByRole carries the mix behind it, which is what the quote form collects.
  staffNeeded: z.number().int().min(1).max(500).optional(),
  roles: z.array(z.string()).optional(), // Role names/IDs
  staffByRole: z
    .array(
      z.object({
        role: z.string().min(1).max(120).trim(),
        count: z.number().int().min(1).max(500),
      })
    )
    .max(20)
    .optional(),

  // The special events briefs' picks (/special-events/christmas, New Year's
  // Eve). Each is saved and emailed as its own row, never folded into the
  // message.
  concept: z.string().max(100).trim().optional(),
  decorTheme: z.string().max(100).trim().optional(),
  themeIdea: z.string().max(200).trim().optional(),
  serviceStyle: z.string().max(100).trim().optional(),
  eventHours: z.number().positive().max(24).optional(),

  // Additional info
  // The composed body from buildMessage(), not the raw textarea: the typed
  // message is capped at 2,000 there and the appended lines a page cached
  // before Dec 2026 may still send at 500 each, so this bound sits above their
  // sum rather than at the textarea's limit.
  message: z.string().max(3200).optional(),
  
  // Calculated estimate (from frontend calculator)
  estimatedTotal: z.number().positive().optional(),
  
  // For spam prevention
  honeypot: z.string().max(0).optional(), // Should be empty

  // "QUICK" for the old short form at /enquire (now /book). It holds the request to a name and a
  // message on top of the usual email-or-phone, since that is all it asks for.
  // "MESSAGE" for /message: a note to the inbox. The message and a way of
  // replying (an email or a phone number) are all it needs.
  source: z.enum(["QUICK", "MESSAGE"]).optional(),
  // What the visitor was looking at when they asked ("Bar staff", "Christmas"),
  // from the page that sent them. A label, never personal data.
  context: z.string().max(60).trim().optional(),
};

const bookingSchema = z.object({
  ...baseQuoteShape,
  intent: z.literal("BOOKING"),
  name: z.string().min(2).max(100).trim(),
  email: z.string().email().max(255).trim(),
  eventType: z.string().min(2).max(100).trim(),
  staffNeeded: z.number().int().min(1).max(500),
});

const enquirySchema = z.object({
  ...baseQuoteShape,
  intent: z.literal("ENQUIRY"),
});

// The one thing an enquiry can't leave out is a way of replying to it. Checked on
// the union rather than inside enquirySchema so both branches stay plain objects,
// which is what z.discriminatedUnion accepts. Every form that asks for one says
// the same words, and so does the 400.
export const NO_REPLY_MESSAGE = "Add an email or phone number so we can reply.";

/** Days from the first to the last, counting both: 12th to 14th is 3. Null when
 *  either end is missing or not a yyyy-mm-dd date. */
const MAX_DAYS = 30;
function daysInRange(start: string | undefined, end: string | undefined): number | null {
  if (!start || !end || !/^\d{4}-\d{2}-\d{2}/.test(start)) return null;
  const a = Date.parse(`${start.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${end}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86400000) + 1;
}

/** "Sat 12 Dec 2026" from a yyyy-mm-dd value; anything else comes back as given. */
function dayLabel(value: string) {
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** The date or dates asked for, as the emails show them. */
function datesLabel(data: { eventDate?: string; eventEndDate?: string }) {
  if (!data.eventDate) return undefined;
  if (!data.eventEndDate) return dayLabel(data.eventDate);
  const days = daysInRange(data.eventDate, data.eventEndDate);
  return `${dayLabel(data.eventDate)} to ${dayLabel(data.eventEndDate)}${days ? ` (${days} days)` : ""}`;
}

const quoteRequestSchema = z
  .discriminatedUnion("intent", [bookingSchema, enquirySchema])
  .superRefine((data, ctx) => {
    if (data.eventEndDate) {
      const days = daysInRange(data.eventDate, data.eventEndDate);
      if (days === null) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["eventEndDate"], message: "Give the first day as well as the last" });
      } else if (days < 1) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["eventEndDate"], message: "The last day can't be before the first" });
      } else if (days > MAX_DAYS) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["eventEndDate"], message: `Book up to ${MAX_DAYS} days at a time` });
      }
    }
    if (data.source === "QUICK") {
      if (!data.name || data.name.length < 2) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["name"], message: "Tell us your name" });
      }
      if (!data.message || data.message.trim().length < 5) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["message"], message: "Tell us a little about what you need" });
      }
      if (data.phone && !/^[0-9+()\-\s]{7,20}$/.test(data.phone)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["phone"], message: "That phone number doesn't look right" });
      }
    }
    if (data.source === "MESSAGE") {
      if (!data.message || data.message.trim().length < 2) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["message"], message: "Write a message" });
      }
      if (data.phone && !/^[0-9+()\-\s]{7,20}$/.test(data.phone)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["phone"], message: "That phone number doesn't look right" });
      }
    }
    if (data.intent === "ENQUIRY" && !data.email && !data.phone) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["email"],
        message: NO_REPLY_MESSAGE,
      });
    }
  });

const ROLE_LABELS: Record<string, string> = {
  event_chef: "Event chefs",
  bar_staff: "Bar staff",
  foh: "Front of house",
  catering_assistant: "Catering assistants",
  barista: "Baristas",
  runner: "Runners",
  kitchen_porter: "Kitchen porters",
  waiter: "Waiters",
  supervisor: "Supervisors",
};

function firstString(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

/** Anything that isn't an explicit enquiry is treated as a booking, which keeps
 *  older payloads (and any integration that predates the two-button form) on the
 *  strict schema they were written against. */
function normaliseIntent(value: unknown): "BOOKING" | "ENQUIRY" {
  const raw = String(value ?? "").trim().toUpperCase();
  if (raw === "ENQUIRY" || raw === "MESSAGE" || raw === "QUESTION") return "ENQUIRY";
  return "BOOKING";
}

function parseNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

/** Accepts [{ role, count }] from the quote form, tolerating string counts and
 *  the snake_case shape older integrations post. Role names run through the same
 *  label lookup as a plain roles array so both spellings land the same way. */
function normaliseStaffByRole(input: unknown): { role: string; count: number }[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const entries = input
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const raw = item as Record<string, unknown>;
      const name = String(raw.role ?? raw.name ?? "").trim();
      const count = parseNumber(raw.count ?? raw.quantity ?? raw.staffNeeded);
      if (!name || count == null || !Number.isInteger(count) || count < 1 || count > 500) return null;
      return { role: ROLE_LABELS[name] || name, count };
    })
    .filter((entry): entry is { role: string; count: number } => entry !== null);
  return entries.length ? entries.slice(0, 20) : undefined;
}

function normaliseRoles(input: unknown): string[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const roles = input
    .map((value) => {
      const raw = String(value || "").trim();
      if (!raw) return null;
      return ROLE_LABELS[raw] || raw.replace(/[_-]+/g, " ");
    })
    .filter((value): value is string => Boolean(value));
  return roles.length ? roles : undefined;
}

function computeShiftEnd(start: string | undefined, hoursValue: unknown) {
  if (!start) return undefined;
  const hours = parseNumber(hoursValue);
  if (hours == null || hours <= 0 || hours > 24) return undefined;

  const [hourPart, minutePart] = start.split(":");
  const hoursInt = Number(hourPart);
  const minutesInt = Number(minutePart);
  if (!Number.isInteger(hoursInt) || !Number.isInteger(minutesInt)) return undefined;

  const totalMinutes = hoursInt * 60 + minutesInt + Math.round(hours * 60);
  const endHours = Math.floor((totalMinutes / 60) % 24);
  const endMinutes = totalMinutes % 60;
  return `${String(endHours).padStart(2, "0")}:${String(endMinutes).padStart(2, "0")}`;
}

/** Anything a form sends that has no field of its own is folded into the
 *  message body. Each piece is bounded here because the composed result is what
 *  the schema's message cap is checked against, so a message typed up to the
 *  textarea's own 2,000-character limit never turns the request into a 400. */
const MESSAGE_LIMIT = 2000;
const EXTRA_LIMIT = 500;

const clamp = (value: string, limit: number) =>
  value.length > limit ? `${value.slice(0, limit - 1).trimEnd()}…` : value;

/** The brief's picks by the label the special events script used to write
 *  them under, before they were fields of their own (Dec 2026). */
const BRIEF_LABELS: Record<string, "concept" | "decorTheme" | "themeIdea" | "serviceStyle" | null> = {
  "concept": "concept",
  "decor theme": "decorTheme",
  "theme idea": "themeIdea",
  "service style": "serviceStyle",
  // Already sent as guestCount.
  "approx guests": null,
};

/** Each pick's cap in the schema. A legacy line was only ever clamped as a
 *  whole, so its picks are cut to these rather than failing the request. */
const BRIEF_LIMITS = { concept: 100, decorTheme: 100, themeIdea: 200, serviceStyle: 100 } as const;

/** A page cached before Dec 2026 still sends the brief as one line,
 *  "Christmas party brief · Concept: Santa's Grotto · Service style: Buffet".
 *  Its picks are read back into their fields; the leading label is dropped (the
 *  event type says it), and anything else is kept for the message. */
function briefFromRequirements(text: string) {
  const picks: Partial<Record<"concept" | "decorTheme" | "themeIdea" | "serviceStyle", string>> = {};
  const rest: string[] = [];
  text.split(" · ").forEach((part, index) => {
    const piece = part.trim();
    if (!piece) return;
    const match = /^([^:]+):\s*(.+)$/.exec(piece);
    const key = match ? match[1].trim().toLowerCase() : "";
    if (match && Object.prototype.hasOwnProperty.call(BRIEF_LABELS, key)) {
      const field = BRIEF_LABELS[key];
      if (field) picks[field] = clamp(match[2].trim(), BRIEF_LIMITS[field]);
      return;
    }
    if (index === 0 && / brief$/i.test(piece)) return;
    rest.push(piece);
  });
  return { picks, rest: rest.join(" · ") };
}

function buildMessage(body: Record<string, unknown>) {
  const parts: string[] = [];

  const message = typeof body.message === "string" ? body.message.trim() : "";
  const specialRequirements =
    typeof body.special_requirements === "string"
      ? briefFromRequirements(body.special_requirements.trim()).rest
      : "";
  const source = typeof body.how_found === "string" ? body.how_found.trim() : "";

  if (message) parts.push(clamp(message, MESSAGE_LIMIT));
  if (specialRequirements) parts.push(`Special requirements: ${clamp(specialRequirements, EXTRA_LIMIT)}`);
  if (source) parts.push(`Lead source: ${clamp(source, EXTRA_LIMIT)}`);

  return parts.length ? parts.join("\n\n") : undefined;
}

function normaliseQuotePayload(body: unknown) {
  const raw = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const shiftStart =
    typeof raw.shiftStart === "string"
      ? raw.shiftStart
      : typeof raw.event_time === "string"
        ? raw.event_time
        : undefined;

  const staffByRole = normaliseStaffByRole(raw.staffByRole) || normaliseStaffByRole(raw.staff_by_role);
  const roles =
    normaliseRoles(raw.roles) ||
    normaliseRoles(raw.staff_types) ||
    (staffByRole ? staffByRole.map((entry) => entry.role) : undefined);
  const message = buildMessage(raw);
  const intent = normaliseIntent(raw.intent);
  const legacyBrief =
    typeof raw.special_requirements === "string" ? briefFromRequirements(raw.special_requirements).picks : {};
  // event_hours (a page cached before Dec 2026, older integrations) was only
  // ever a line in the message, so a value out of range is dropped, not a 400.
  const legacyHours = parseNumber(raw.event_hours);
  const eventHours =
    parseNumber(raw.eventHours) ??
    (legacyHours != null && legacyHours > 0 && legacyHours <= 24 ? legacyHours : undefined);

  return {
    intent,
    name: firstString(raw.name, raw.contact_name),
    email: firstString(raw.email, raw.contact_email),
    phone: firstString(raw.phone, raw.contact_phone),
    company: firstString(raw.company, raw.company_name),
    // A booking with no event type still needs one to make sense on the roster;
    // an enquiry is allowed to arrive with nothing but a question.
    eventType:
      firstString(raw.eventType, raw.event_type) ||
      (intent === "BOOKING" ? "Hospitality staffing request" : undefined),
    eventDate:
      typeof raw.eventDate === "string"
        ? raw.eventDate
        : typeof raw.event_date === "string"
          ? raw.event_date
          : undefined,
    // The same day twice is a one-day booking, so it is dropped rather than
    // shown back to anyone as a "range".
    eventEndDate: (() => {
      const end = firstString(raw.eventEndDate, raw.event_end_date);
      const start = firstString(raw.eventDate, raw.event_date);
      return end && end !== start ? end : undefined;
    })(),
    duration: parseNumber(raw.duration),
    location:
      typeof raw.location === "string"
        ? raw.location
        : typeof raw.event_location === "string"
          ? raw.event_location
          : undefined,
    venue: typeof raw.venue === "string" ? raw.venue : undefined,
    city: raw.city === "London" || raw.city === "Birmingham" ? raw.city : undefined,
    shiftStart,
    shiftEnd:
      typeof raw.shiftEnd === "string"
        ? raw.shiftEnd
        : computeShiftEnd(shiftStart, eventHours),
    shiftEndsNextDay:
      raw.shiftEndsNextDay === true || raw.shift_ends_next_day === true ? true : undefined,
    guestCount: parseNumber(raw.guestCount),
    dressCode: firstString(raw.dressCode, raw.dress_code),
    requestedLane:
      raw.requestedLane === "FLEX" || raw.requestedLane === "SELECT" || raw.requestedLane === "MANAGED"
        ? raw.requestedLane
        : raw.requested_lane === "FLEX" || raw.requested_lane === "SELECT" || raw.requested_lane === "MANAGED"
          ? raw.requested_lane
          : raw.lane_preference === "FLEX" ||
              raw.lane_preference === "SELECT" ||
              raw.lane_preference === "MANAGED"
            ? raw.lane_preference
            : undefined,
    // A per-role brief already says how many people are wanted, so a payload
    // carrying only the breakdown still satisfies the booking schema.
    staffNeeded:
      parseNumber(raw.staffNeeded ?? raw.staff_quantity) ??
      (staffByRole ? staffByRole.reduce((total, entry) => total + entry.count, 0) : undefined),
    roles,
    staffByRole,
    serviceLevel: raw.serviceLevel === "PREMIUM" || raw.serviceLevel === "STANDARD" ? raw.serviceLevel : undefined,
    concept: firstString(raw.concept) ?? legacyBrief.concept,
    decorTheme: firstString(raw.decorTheme) ?? legacyBrief.decorTheme,
    themeIdea: firstString(raw.themeIdea) ?? legacyBrief.themeIdea,
    serviceStyle: firstString(raw.serviceStyle) ?? legacyBrief.serviceStyle,
    eventHours,
    message,
    estimatedTotal: parseNumber(raw.estimatedTotal),
    honeypot: typeof raw.honeypot === "string" ? raw.honeypot : undefined,
    source: raw.source === "QUICK" ? ("QUICK" as const) : raw.source === "MESSAGE" ? ("MESSAGE" as const) : undefined,
    context: firstString(raw.context)?.slice(0, 60),
  };
}

/** The request's details with no column of their own, as Contact.details
 *  keeps them: each one a row in Inbox > Requests, read by its "Add to board"
 *  form too. Keys left out when the form didn't send them. */
function requestDetails(data: z.infer<typeof quoteRequestSchema>, eventDate: Date | null) {
  const days = data.eventEndDate ? daysInRange(data.eventDate, data.eventEndDate) ?? undefined : data.duration;
  const all: Record<string, string | number | boolean | undefined> = {
    location: data.location?.trim(),
    venue: data.venue?.trim(),
    city: data.city,
    // A date the browser sent in a shape Date can't read is kept as typed.
    date: data.eventDate && !eventDate ? data.eventDate : undefined,
    lastDay: data.eventEndDate,
    days,
    shiftStart: data.shiftStart,
    shiftEnd: data.shiftEnd,
    nextDay: data.shiftEndsNextDay || undefined,
    hours: data.eventHours,
    concept: data.concept,
    serviceStyle: data.serviceStyle,
    decorTheme: data.decorTheme,
    themeIdea: data.themeIdea,
    dressCode: data.dressCode,
    serviceLevel: data.serviceLevel === "PREMIUM" ? "Premium" : data.serviceLevel === "STANDARD" ? "Standard" : undefined,
    lane: data.requestedLane,
    askedAbout: data.context,
  };
  const kept = Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined && value !== ""));
  return kept;
}

/** Stores a public request as a Contact: a booking as STAFF_REQUEST, a
 *  question as GENERAL. The message is what the customer typed; everything
 *  else the form asked sits in its own column or in details. Returns the id. */
async function saveWebsiteRequest(data: z.infer<typeof quoteRequestSchema>, source?: EnquirySource): Promise<string> {
  const isBooking = data.intent === "BOOKING";
  const parsedDate = data.eventDate ? new Date(data.eventDate) : null;
  const eventDate = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null;
  const roles = data.staffByRole?.length
    ? data.staffByRole.map((entry) => `${entry.role} × ${entry.count}`)
    : data.roles || [];
  // Where they came from (services/enquirySource.ts), shown as rows in Inbox > Requests.
  const details = { ...requestDetails(data, eventDate), ...(source || {}) };

  const saved = await prisma.contact.create({
    data: {
      name: data.name || "Not given",
      email: data.email || "",
      phone: data.phone || null,
      company: data.company || null,
      type: isBooking ? "STAFF_REQUEST" : "GENERAL",
      subject: isBooking
        ? "Booking request"
        : data.source === "MESSAGE"
          ? "Website message"
          : data.source === "QUICK"
            ? "Quick enquiry"
            // The homepage planner (pages/js/planner.js) sends context "Call sheet" or "Call sheet · custom".
            : data.context && /^Call sheet/.test(data.context)
              ? "Call sheet from the website"
              : "Question from the quote page",
      eventType: data.eventType || null,
      eventDate,
      guests: data.guestCount ?? null,
      staffCount: data.staffNeeded ?? null,
      roles: roles.length ? JSON.stringify(roles) : null,
      message: data.message?.trim() || "",
      details,
      status: "NEW",
    },
    select: { id: true },
  });
  return saved.id;
}

// ============================================
// POST /api/v1/quotes - Submit quote request (PUBLIC)
// ============================================
r.post("/", quoteLimiter, async (req, res, next) => {
  try {
    const data = quoteRequestSchema.parse(normaliseQuotePayload(req.body));
    
    // Check honeypot (spam prevention)
    if (data.honeypot && data.honeypot.length > 0) {
      // Silently reject spam
      logger.warn({ event: 'quote_honeypot', ip: req.ip }, 'Quote request honeypot triggered');
      return res.status(201).json({ ok: true, message: "Quote request received" });
    }
    
    const isBooking = data.intent === "BOOKING";
    logger.info(
      { email: data.email ? maskEmail(data.email) : null, intent: data.intent },
      'Public quote request received'
    );

    // Every request lands in Admin > Requests as well as the inbox, so a lost
    // or filtered email no longer means a lost lead. A failed save never
    // blocks the request: the email still goes.
    // Where the enquiry came from: the form page, the site before it, any
    // campaign tags. No cookie (services/enquirySource.ts).
    let source: EnquirySource | null | undefined;
    try {
      const body = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
      const hosts = [new URL(env.webOrigin).hostname, "vergoltd.com", "www.vergoltd.com", "vergo-app.fly.dev"];
      source = enquirySource(body.sentFrom as Record<string, unknown> | undefined, req.get("referer"), hosts);
    } catch {
      source = undefined;
    }
    const savedQuoteId = await saveWebsiteRequest(data, source ?? undefined).catch((err) => {
      logger.error({ event: 'quote_save_failed', err }, 'Website request was not saved to the admin panel');
      return null;
    });
    
    // Build the quote details for logging/email
    const quoteDetails = {
      id: savedQuoteId || 'N/A (email only)',
      intent: isBooking ? "BOOKING REQUEST" : "Message / question",
      name: data.name || "Not provided",
      email: data.email || "Not provided",
      phone: data.phone || "Not provided",
      company: data.company || "Not provided",
      eventType: data.eventType,
      eventDate: datesLabel(data) || "Flexible",
      duration: data.eventEndDate
        ? `${daysInRange(data.eventDate, data.eventEndDate)} days, same times each day`
        : data.duration ? `${data.duration} day(s)` : "Not specified",
      location: data.location || "TBC",
      city: data.city || "Not specified",
      venue: data.venue || "Not provided",
      shiftStart: data.shiftStart || "Not provided",
      shiftEnd: data.shiftEnd
        ? `${data.shiftEnd}${data.shiftEndsNextDay ? " (next day)" : ""}`
        : "Not provided",
      requestedLane: data.requestedLane || "Not specified",
      guestCount: data.guestCount || "Not specified",
      dressCode: data.dressCode || "Not specified",
      staffNeeded: data.staffNeeded,
      serviceLevel: data.serviceLevel === "PREMIUM" ? "Premium" : data.serviceLevel === "STANDARD" ? "Standard" : "Not specified",
      roles: data.roles?.join(", ") || "General staff",
      staffByRole: data.staffByRole?.map((entry) => `${entry.role} × ${entry.count}`).join(", ") || null,
      message: data.message || "None",
      estimatedTotal: data.estimatedTotal ? `£${data.estimatedTotal.toLocaleString()}` : "Not calculated",
      staffNeededLabel: data.staffNeeded ?? "Not specified",
      submittedAt: new Date().toISOString(),
      savedToDb: !!savedQuoteId
    };
    
    logger.info(
      {
        quoteId: savedQuoteId,
        intent: data.intent,
        eventType: data.eventType,
        requestedLane: data.requestedLane || null,
        staffNeeded: data.staffNeeded,
        hasLinkedClient: false,
      },
      'Quote request received'
    );
    
    const isQuick = data.source === "QUICK";
    const isMessage = data.source === "MESSAGE";
    // "Christmas" from "Christmas (Special Events)": a special events brief,
    // which the email names as one rather than as a quote page question. A page
    // cached before Dec 2026 sends "Winter Wonderland (Christmas (Special Events))".
    const briefOf = /([^()]+) \(Special Events\)\)?$/.exec(data.eventType || "")?.[1]?.trim();

    // Trimmed as Contact.details keeps it, so a blank location shows nowhere.
    const location = data.location?.trim() || undefined;

    // One row per detail the form gave. A row nobody filled in is left out, so
    // a short brief reads short; name, email, phone and the date always show.
    const shiftLabel = data.shiftStart || data.shiftEnd
      ? `${data.shiftStart || "?"} - ${data.shiftEnd || "?"}${data.shiftEndsNextDay ? " (next day)" : ""}`
      : undefined;
    const emailRows: DetailRow[] = [
      ["Name", quoteDetails.name],
      ["Email", quoteDetails.email, data.email ? `<a href="mailto:${safe(data.email)}">${safe(data.email)}</a>` : undefined],
      ["Phone", quoteDetails.phone],
      ["Company", data.company],
      ["Occasion", data.eventType],
      ["Event date", quoteDetails.eventDate],
      ["Duration", data.eventEndDate || data.duration ? quoteDetails.duration : undefined],
      ["Location", location],
      ["Venue", data.venue],
      ["City", data.city],
      ["Times", shiftLabel],
      ["Approx hours", data.eventHours],
      ["Guests", data.guestCount],
      ["Staff needed", data.staffNeeded],
      ["Roles", quoteDetails.staffByRole || data.roles?.join(", ")],
      ["Theme", data.concept],
      ["Service style", data.serviceStyle],
      ["Decor theme", data.decorTheme],
      ["Theme idea", data.themeIdea],
      ["Dress code", data.dressCode],
      ["Service level", data.serviceLevel ? quoteDetails.serviceLevel : undefined],
      ["Requested lane", data.requestedLane],
      ["Estimate (rate card, not shown to the client)", data.estimatedTotal ? quoteDetails.estimatedTotal : undefined],
      ["Message", quoteDetails.message],
      ["Came from", source ? [source.cameFrom, source.viaPage ? `via ${source.viaPage}` : "", source.campaign ? `(${source.campaign})` : ""].filter(Boolean).join(" ") : undefined],
      ["Sent from page", source?.fromPage],
    ];
    const emailTable = detailTable(emailRows, { preWrapLabel: "Message" });
    const submittedLabel = new Date(quoteDetails.submittedAt).toLocaleString("en-GB", {
      timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
    });
    // Whether the team heard about it by email. With the save above, this decides
    // whether the visitor may be told it arrived (see the end of the handler).
    let notified = false;

    // Send notification email to VERGO team
    if (emailEnabled) {
      try {
        const sent = await sendQuoteNotificationEmail({
          subject: isBooking
            ? `BOOKING REQUEST${data.city ? ` (${data.city})` : ""}: ${data.eventType} — ${data.staffNeeded} staff${data.eventDate ? ` on ${datesLabel(data)}` : ""}`
            : isMessage
              ? `Website message${data.name ? ` from ${data.name}` : ""}: ${(data.message || "").trim().replace(/\s+/g, " ").slice(0, 60)}`
            : isQuick
              ? `Quick enquiry from ${data.name}${data.context ? ` — ${data.context}` : ""}`
            // the occasion is appended when the form supplied one, so a Christmas
            // brief is identifiable in the inbox without opening it. Enquiries from
            // the plain quote page carry no event type and read as before.
            : briefOf
              ? `${briefOf} brief from ${data.name || data.email || data.phone}${location ? ` — ${location}` : ""}${data.eventDate ? `, ${datesLabel(data)}` : ""}`
            : `Message from ${data.name || data.email || "the quote page"}${data.eventType ? ` — ${data.eventType}` : ""}${data.city ? ` (${data.city})` : ""}`,
          html: composeEmail({
            body: emailBody(`
              ${sectionHeading(isBooking ? "Booking request" : isMessage ? "Message from the website" : isQuick ? "Quick enquiry from the website" : briefOf ? `${briefOf} brief from the website` : "Message from the quote page")}
              ${isQuick && data.context ? htmlParagraph(`<strong>Asked about:</strong> ${safe(data.context)}`) : ""}
              ${infoBox(`<p style="margin: 0;"><strong>${isBooking
                ? "They asked to book. Confirm availability and come back with a confirmation."
                : "This is a question, not a booking. Nothing has been committed."}</strong></p>`, isBooking ? "success" : "info")}
              ${savedQuoteId ? "" : infoBox('<p style="margin: 0;"><strong>Email only.</strong> This could not be saved to Admin &gt; Inbox, so this email is the only copy.</p>', "danger")}
              ${contentCard(emailTable)}
              ${smallPrint(`Submitted ${safe(submittedLabel)}${savedQuoteId ? ` &nbsp;&middot;&nbsp; In the Inbox as ${mono(savedQuoteId)}` : ""}`)}
            `),
          }),
        });
        // The Resend SDK never throws: a rate limit, an HTTP error and a network
        // failure all come back as { data: null, error }. Awaiting the send and
        // logging "sent" reported every one of those as a success, and a public
        // quote is email-only — a lost notification is a lost lead.
        if (!sent?.success) {
          logger.error(
            { event: 'quote_notification_failed', to: TO_EMAIL, emailError: sent?.error },
            'Quote notification was not sent'
          );
        } else {
          notified = true;
          console.log(`[EMAIL] Quote notification sent to ${TO_EMAIL} (${sent.id})`);
        }
      } catch (emailErr) {
        console.error(`[EMAIL] Failed to send quote notification:`, emailErr);
        // Don't fail the request if email fails
      }
    }
    
    // Send confirmation email to requester — only if they left us an email address
    // (an enquiry can arrive with a phone number and nothing else).
    if (emailEnabled && data.email) {
      try {
        const sent = await sendQuoteConfirmationEmail({
          to: data.email,
          subject: isBooking ? "Your VERGO booking request" : "Your message to VERGO",
          html: composeEmail({
            body: emailBody(`
              ${sectionHeading(isBooking ? "We've got your booking request" : "We've got your message")}
              ${htmlParagraph(`Hi ${safe(data.name || "there")},`)}
              ${isBooking
                ? htmlParagraph(`You've asked us to book staff${data.eventType ? ` for your <strong>${safe(data.eventType)}</strong>` : ""}. Nothing is confirmed until we come back to you with names. ${safe(SITE_TERMS.confirmationPromise)}`)
                : paragraph("Thanks for getting in touch. This was sent as a question rather than a booking, so nothing has been booked or charged. " + replyLine())}
              ${(() => {
                // What they sent, as they would recognise it: never the rate-card
                // estimate or the lane, which are for the team.
                const summary = detailTable([
                  ["Occasion", isBooking || briefOf ? (briefOf || data.eventType) : undefined],
                  [data.eventEndDate ? "Dates" : "Date", data.eventDate ? datesLabel(data) : undefined],
                  ["Times", data.shiftStart && data.shiftEnd ? `${data.shiftStart} – ${data.shiftEnd}${data.shiftEndsNextDay ? " (next day)" : ""}${data.eventEndDate ? ", each day" : ""}` : undefined],
                  ["Location", location],
                  ["City", data.city],
                  ["Guests", data.guestCount],
                  ["Staff", isBooking ? (quoteDetails.staffByRole || data.staffNeeded) : (data.staffNeeded || undefined)],
                  ["Dress code", data.dressCode],
                ]);
                if (!summary) return savedQuoteId ? smallPrint(`Reference ${mono(savedQuoteId)}`) : "";
                return accentCard(`
                  ${cardHeading(isBooking ? "What you asked for" : "What you sent us")}
                  ${summary}
                  ${savedQuoteId ? smallPrint(`Reference ${mono(savedQuoteId)}`) : ""}
                `);
              })()}
              ${isBooking ? cardHeading("What happens next") + orderedList([
                "We check who's available for your date.",
                replyLine(),
                "You get the team confirmed in writing. Nothing is booked or charged before that.",
              ]) : ""}
              ${htmlParagraph(SITE.phoneDisplay
                ? `If anything is urgent, call us on <a href="tel:${safe(SITE.phoneE164)}">${safe(SITE.phoneDisplay)}</a> or reply to this email.`
                : "If anything is urgent, reply to this email.")}
              ${signOff()}
            `),
          }),
        });
        if (!sent?.success) {
          logger.error(
            { event: 'quote_confirmation_failed', to: maskEmail(data.email), emailError: sent?.error },
            'Quote confirmation was not sent'
          );
        } else {
          console.log(`[EMAIL] Quote confirmation sent to ${maskEmail(data.email)} (${sent.id})`);
        }
      } catch (emailErr) {
        console.error(`[EMAIL] Failed to send quote confirmation:`, emailErr);
      }
    }
    
    // Neither saved nor emailed: nobody at VERGO will ever see it, so the visitor
    // must not be told it arrived. They get the phone and WhatsApp instead.
    if (!savedQuoteId && !notified) {
      logger.error({ event: 'quote_lost', intent: data.intent }, 'Request was neither saved nor emailed; visitor told to call');
      return res.status(503).json({
        ok: false,
        error: `We couldn't send that just now. Please call ${SITE.phoneDisplay} or WhatsApp us, and we'll pick it up from there.`,
      });
    }

    res.status(201).json({
      ok: true,
      intent: data.intent,
      message: isBooking
        ? "Booking request received. Nothing is confirmed until we come back to you."
        : "Message received. Nothing has been booked — we'll reply shortly.",
      quoteId: savedQuoteId
    });
    
  } catch (error) {
    if (error instanceof z.ZodError) {
      const details = error.issues.map(i => i.message);
      return res.status(400).json({
        // No way of replying is the one problem a visitor fixes, so it is named.
        error: details.includes(NO_REPLY_MESSAGE) ? NO_REPLY_MESSAGE : "Invalid input",
        details
      });
    }
    next(error);
  }
});

export default r;
