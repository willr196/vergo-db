import { Router, raw, type Request, type Response, type NextFunction } from "express";
import { STAFF_ROLE_NAMES } from '../config/staffRoles';
import rateLimit from "express-rate-limit";
import bcrypt from "bcrypt";
import crypto from "crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../prisma";
import { sendUserVerificationEmail, sendPasswordResetEmail, sendLoginLinkEmail } from "../services/email";
import { requireUserJwt } from "../middleware/jwtAuth";
import { requireUser, USER_REMEMBER_AGE } from "../middleware/userAuth";
import { signAccessToken, signRefreshToken, verifyRefreshToken, getTokenExpiresAt, hashToken } from "../utils/jwt";
import { parseMobileImageUpload, parseImageDataUrl } from "../utils/mobileMediaUpload";
import { roleGroupLabel } from "../services/roleGroups";
import { env } from "../env";
import { addressAndAccount, failedLoginUpdate, loginAddressLimiter, endAccountSessions } from "../lib/loginSecurity";
import { hasOwnPassword } from "../services/staffLogin";

const r = Router();

// ============================================
// SESSION TYPES
// ============================================
declare module "express-session" {
  interface SessionData {
    userId?: string;
    userEmail?: string;
    isUser?: boolean;
  }
}

// ============================================
// VALIDATION SCHEMAS
// ============================================
const registerSchema = z.object({
  email: z.string().email().max(255).toLowerCase().trim(),
  password: z.string().min(8).max(72),
  firstName: z.string().min(1).max(100).trim(),
  lastName: z.string().min(1).max(100).trim(),
  phone: z.string().max(20).optional()
});

const loginSchema = z.object({
  email: z.string().email().max(255).toLowerCase().trim(),
  password: z.string().min(8).max(72),
  /** "Keep me logged in" on the staff login page. */
  remember: z.boolean().optional()
});

const forgotPasswordSchema = z.object({
  email: z.string().email().max(255).toLowerCase().trim()
});

const resetPasswordSchema = z.object({
  token: z.string().length(64),
  password: z.string().min(8).max(72),
  // The staff website asks to be signed in straight away, rather than send
  // the worker to the login page to type the password they just chose.
  signIn: z.boolean().optional(),
  remember: z.boolean().optional()
});

const setPasswordLinkSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/i),
  remember: z.boolean().optional()
});

const refreshSchema = z.object({
  refreshToken: z.string().min(1)
});

const logoutSchema = z.object({
  refreshToken: z.string().min(1).optional()
});

const preferredJobTypeValues = [
  "Corporate Events",
  "Film & TV",
  "Music & Festivals",
  "Private Events",
  "Hospitality/Venues",
  "Weddings",
] as const;

const preferredJobTypeSchema = z.enum(preferredJobTypeValues);

/** The roles a worker can pick on /staff: the same names as the apply form
 *  (views/pages/work/apply.eta), so what they applied with ticks the boxes. */
export const STAFF_ROLE_OPTIONS = STAFF_ROLE_NAMES;

const webProfileSchema = z.object({
  // Messages name the field: the staff profile page shows the first one as is.
  // trim() first, so a name of spaces counts as no name.
  firstName: z.string().trim().min(1, "Add your first name.").max(100, "Your first name is too long (100 characters at most).").optional(),
  lastName: z.string().trim().min(1, "Add your last name.").max(100, "Your last name is too long (100 characters at most).").optional(),
  // 40, as Ops and the Board allow: a number Ops typed in must save back unchanged.
  phone: z.string().trim().max(40, "That phone number is too long (40 characters at most).").optional(),
  postcode: z.string().trim().max(24, "That postcode is too long.").optional(),
  dateOfBirth: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .or(z.literal("")),
  preferredJobTypes: z.array(preferredJobTypeSchema).max(preferredJobTypeValues.length).optional(),
  experienceSummary: z.string().max(500, "Your experience is too long (500 characters at most).").optional(),
  staffAvailable: z.boolean().optional(),
  // Staff only: kept on WorkerProfile, which Ops reads.
  emergencyContactName: z.string().trim().max(120, "Your emergency contact's name is too long.").optional(),
  emergencyContactPhone: z.string().trim().max(40, "Your emergency contact's phone is too long (40 characters at most).").optional(),
  roles: z.array(z.enum(STAFF_ROLE_OPTIONS)).max(STAFF_ROLE_OPTIONS.length).optional(),
  // Staff only: WorkerProfile.availabilityNotes, the "Availability notes" in Ops.
  availability: z.string().trim().max(1000, "When you can work is too long (1000 characters at most).").optional(),
  // Taking work, limited, or not taking work right now. The app's switch.
  availabilityStatus: z.enum(["AVAILABLE", "LIMITED", "UNAVAILABLE"]).optional(),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(8).max(72),
  newPassword: z.string().min(8).max(72),
}).refine((value) => value.currentPassword !== value.newPassword, {
  message: "New password must be different from your current password",
  path: ["newPassword"],
});

function normalizeRateLimitIdentity(value: unknown): string {
  if (typeof value !== "string") return "unknown";
  const normalized = value.trim().toLowerCase();
  return normalized || "unknown";
}

// ============================================
// RATE LIMITERS
// ============================================
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5, // 5 registrations per hour per IP
  message: { error: "Too many registration attempts. Try again later." }
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // 5 attempts per 15 min
  skipSuccessfulRequests: true,
  message: { error: "Too many login attempts. Try again in 15 minutes." },
  keyGenerator: (req) => {
    const email = normalizeRateLimitIdentity(req.body?.email);
    return addressAndAccount(req, email);
  }
});

const forgotPasswordLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 3, // 3 reset requests per hour
  message: { error: "Too many reset requests. Try again later." }
});

const resetPasswordLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10, // 10 reset completions per hour per IP
  message: { error: "Too many password reset attempts. Try again later." }
});

const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 30, // 30 refresh attempts per 15 min
  message: { ok: false, error: "Too many refresh attempts. Try again later." }
});

// ============================================
// HELPERS
// ============================================
const DUMMY_HASH = "$2b$12$LQv3c1yqBWVHxkd0LHAkCOYz6TtxMQJqhN8/X4.G0G0G0G0G0G0G0";
const REGISTRATION_REQUIRES_APPLICATION_MESSAGE = "Create your account after you apply. Submit the application form first, then return here.";

function generateToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

function hashDbToken(token: string): string {
  // Prefix prevents accepting the stored hash itself as a bearer token.
  return `sha256:${hashToken(token)}`;
}

type SignedInUser = { id: string; seqId: number; email: string; firstName: string; lastName: string };

/**
 * Starts a website session for a worker who has just proved themselves with a
 * one-time link, the same way POST /login does, and answers with them.
 */
function startUserSession(req: Request, res: Response, user: SignedInUser, remember: boolean | undefined, how: string) {
  req.session.regenerate((err) => {
    if (err) {
      console.error("[ERROR] Session regeneration failed:", err);
      return res.status(500).json({ ok: false, error: "Login failed" });
    }
    req.session.userId = user.id;
    req.session.userEmail = user.email;
    req.session.isUser = true;
    req.session.userLoginTime = Date.now();
    req.session.userLastActivity = Date.now();
    if (remember) {
      req.session.userRemember = true;
      req.session.cookie.maxAge = USER_REMEMBER_AGE;
    }
    req.session.save((saveErr) => {
      if (saveErr) {
        console.error("[ERROR] Session save failed:", saveErr);
        return res.status(500).json({ ok: false, error: "Login failed" });
      }
      console.log(`[USER] Login ${how}: ${redactEmail(user.email)}`);
      res.json({
        ok: true,
        signedIn: true,
        user: { id: user.id, seqId: user.seqId, email: user.email, firstName: user.firstName, lastName: user.lastName },
      });
    });
  });
}

/** A live set-password link (invite, roster welcome, forgotten password or forced change). */
function findBySetPasswordToken(token: string) {
  return prisma.user.findFirst({
    where: {
      resetTokenExp: { gt: new Date() },
      // Raw tokens are from before links were stored hashed.
      OR: [{ resetToken: token }, { resetToken: hashDbToken(token) }],
    },
    select: { id: true, seqId: true, email: true, firstName: true, lastName: true, passwordHash: true, mustChangePassword: true, lastLoginAt: true, resetToken: true },
  });
}

/**
 * Only the page's own fetch, which sends JSON. A form on another site can post
 * only form-encoded or plain text, so it can't hand a visitor's browser
 * someone's link and sign them in to that account.
 */
function jsonOnly(req: Request, res: Response, next: NextFunction) {
  if (!req.is("application/json")) {
    return res.status(415).json({ ok: false, error: "Send this from the VERGO page." });
  }
  next();
}

function redactEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain) return "***";
  return local.slice(0, 2) + "***@" + domain;
}

function stripHtml(value: string): string {
  return value.replace(/<[^>]*>/g, "");
}

function parseDateOnlyToUtc(dateValue: string): Date {
  return new Date(`${dateValue}T00:00:00.000Z`);
}

function formatDateOnly(dateValue: Date | null | undefined): string | null {
  if (!dateValue) return null;
  return dateValue.toISOString().slice(0, 10);
}

function splitCommaSeparated(value: string | null | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)));
}

async function getWebProfileRecord(
  db: Prisma.TransactionClient | typeof prisma,
  userId: string
) {
  return db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      phone: true,
      applicantId: true,
      staffAvatar: true,
      staffBio: true,
      staffAvailable: true,
      availabilityStatus: true,
      workerProfile: {
        select: { emergencyContactName: true, emergencyContactPhone: true, roles: true, availabilityNotes: true },
      },
      applicant: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          phone: true,
          dateOfBirth: true,
          postcode: true,
          preferredJobTypes: true,
          bio: true,
          availability: true,
          yearsExperience: true,
          applications: {
            // Newest first, so the experience they gave most recently wins.
            orderBy: { createdAt: "desc" },
            select: {
              roles: {
                select: {
                  experienceLevel: true,
                  role: {
                    select: {
                      name: true,
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  });
}

function shapeWebUserProfile(user: NonNullable<Awaited<ReturnType<typeof getWebProfileRecord>>>) {
  // Role names come from several eras ("Bartender", "Waiter"); each is shown
  // under the apply form's wording, so it ticks the matching box.
  const registeredRoles = uniqueStrings(
    (user.applicant?.applications || []).flatMap((application) =>
      application.roles.map((role) => roleGroupLabel(role.role.name))
    )
  );
  const staffRoles = uniqueStrings((user.workerProfile?.roles || []).map(roleGroupLabel));

  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    phone: user.phone || user.applicant?.phone || "",
    profileImage: user.staffAvatar || null,
    applicantId: user.applicantId || null,
    postcode: user.applicant?.postcode || "",
    dateOfBirth: formatDateOnly(user.applicant?.dateOfBirth),
    preferredJobTypes: splitCommaSeparated(user.applicant?.preferredJobTypes),
    experienceSummary: user.applicant?.bio || user.staffBio || "",
    yearsExperience: user.applicant?.yearsExperience ?? null,
    staffAvailable: user.staffAvailable ?? false,
    registeredRoles,
    /** True for someone on the VERGO staff list (they have an Ops record). */
    isStaff: !!user.workerProfile,
    emergencyContactName: user.workerProfile?.emergencyContactName || "",
    emergencyContactPhone: user.workerProfile?.emergencyContactPhone || "",
    /** What they work as: their staff record's roles once set, until then the
     *  roles they applied with. Same rule Ops uses for the Roles column. */
    roles: staffRoles.length ? staffRoles : registeredRoles,
    roleOptions: [...STAFF_ROLE_OPTIONS],
    /** The experience they gave for each role when they applied ("1-2 years"). */
    roleExperience: (user.applicant?.applications || []).reduce<Record<string, string>>((acc, application) => {
      application.roles.forEach((r) => {
        const label = roleGroupLabel(r.role.name);
        if (r.experienceLevel && !acc[label]) acc[label] = r.experienceLevel;
      });
      return acc;
    }, {}),
    /** When they can work: their staff record's note once set, until then what
     *  they wrote on the application. */
    availability: user.workerProfile?.availabilityNotes || user.applicant?.availability || "",
    availabilityStatus: user.availabilityStatus,
  };
}

type VerificationDeliveryResult = {
  sent: boolean;
  verificationUrl?: string;
  reason?: "EMAIL_NOT_CONFIGURED" | "EMAIL_SEND_FAILED";
};

function setNoStoreHeaders(res: import("express").Response) {
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
}

function buildVerificationUrl(token: string): string {
  const baseUrl = (env.webOrigin || `http://localhost:${env.port}`).replace(/\/+$/, "");
  return `${baseUrl}/api/v1/user/verify-email?token=${encodeURIComponent(token)}`;
}

function canExposeVerificationUrl(): boolean {
  return env.exposeDevVerificationLinks;
}

async function sendVerificationEmailWithFallback(data: {
  to: string;
  name: string;
  token: string;
  userId?: string;
}): Promise<VerificationDeliveryResult> {
  const verificationUrl = canExposeVerificationUrl() ? buildVerificationUrl(data.token) : undefined;

  if (!env.resendConfigured) {
    console.warn(`[EMAIL] Verification email skipped: RESEND not configured for ${redactEmail(data.to)}`);
    return { sent: false, verificationUrl, reason: "EMAIL_NOT_CONFIGURED" };
  }

  try {
    await sendUserVerificationEmail(data);
    return { sent: true };
  } catch (error) {
    console.error("[EMAIL] Failed to send verification:", error);
    return { sent: false, verificationUrl, reason: "EMAIL_SEND_FAILED" };
  }
}

function buildVerificationResponse(
  sentMessage: string,
  fallbackMessage: string,
  delivery: VerificationDeliveryResult
) {
  const response: Record<string, unknown> = {
    ok: true,
    message: delivery.sent ? sentMessage : fallbackMessage,
    emailDelivery: delivery.sent
      ? "sent"
      : delivery.reason === "EMAIL_NOT_CONFIGURED"
        ? "unavailable"
        : "failed",
  };

  if (!delivery.sent && delivery.verificationUrl) {
    response.verificationUrl = delivery.verificationUrl;
  }

  return response;
}

async function prepareApplicantForRegistration(data: {
  email: string;
  firstName: string;
  lastName: string;
  phone?: string;
}) {
  const applicant = await prisma.applicant.findUnique({
    where: { email: data.email },
    select: {
      id: true,
      phone: true,
    },
  });

  if (!applicant) {
    return null;
  }

  const applicantUpdateData: Prisma.ApplicantUpdateInput = {
    firstName: data.firstName,
    lastName: data.lastName,
  };

  if (data.phone) {
    applicantUpdateData.phone = data.phone;
  }

  await prisma.applicant.update({
    where: { id: applicant.id },
    data: applicantUpdateData,
  });

  return applicant;
}

const AVAILABILITY_STATUS_TO_MOBILE: Record<string, "available" | "limited" | "unavailable"> = {
  AVAILABLE: "available",
  LIMITED: "limited",
  UNAVAILABLE: "unavailable",
};

function shapeMobileUser(user: {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  applicantId?: string | null;
  staffTier?: string | null;
  staffBio?: string | null;
  staffAvatar?: string | null;
  staffAvailable?: boolean;
  availabilityStatus?: string | null;
  staffRating?: Prisma.Decimal | null;
  staffReviewCount?: number;
  staffHighlights?: string | null;
  applicant?: {
    city?: string | null;
    postcode?: string | null;
    bio?: string | null;
    preferredRoles?: string[];
    yearsExperience?: number | null;
    hourlyRate?: Prisma.Decimal | null;
  } | null;
}) {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    phone: user.phone || undefined,
    profileImage: user.staffAvatar || null,
    applicantId: user.applicantId || null,
    staffTier: user.staffTier || null,
    staffBio: user.staffBio || null,
    staffAvatar: user.staffAvatar || null,
    staffAvailable: Boolean(user.staffAvailable),
    staffRating: user.staffRating != null ? Number(user.staffRating) : null,
    staffReviewCount: user.staffReviewCount ?? 0,
    staffHighlights: user.staffHighlights || null,
    bio: user.applicant?.bio || user.staffBio || null,
    city: user.applicant?.city || null,
    postcode: user.applicant?.postcode || null,
    availability: AVAILABILITY_STATUS_TO_MOBILE[user.availabilityStatus || "UNAVAILABLE"],
    preferredRoles: user.applicant?.preferredRoles ?? [],
    yearsExperience: user.applicant?.yearsExperience ?? null,
    minimumHourlyRate: user.applicant?.hourlyRate != null ? Number(user.applicant.hourlyRate) : null,
  };
}

// ============================================
// POST /api/v1/user/register
// ============================================
r.post("/register", registerLimiter, async (req, res) => {
  try {
    const parsed = registerSchema.safeParse(req.body);
    
    if (!parsed.success) {
      return res.status(400).json({ 
        error: "Invalid input",
        details: parsed.error.issues.map(i => i.message)
      });
    }
    
    const { email, password, firstName, lastName, phone } = parsed.data;
    
    // Check if email already exists
    const existing = await prisma.user.findUnique({ 
      where: { email },
      select: { id: true }
    });
    
    if (existing) {
      return res.status(409).json({
        ok: false,
        error: "This email address is already registered. Please log in or use a different email."
      });
    }

    const applicant = await prepareApplicantForRegistration({
      email,
      firstName,
      lastName,
      phone,
    });

    if (!applicant) {
      return res.status(403).json({
        ok: false,
        error: REGISTRATION_REQUIRES_APPLICATION_MESSAGE,
      });
    }

    // Hash password
    const passwordHash = await bcrypt.hash(password, 12);
    const verifyToken = generateToken();
    const verifyTokenHash = hashDbToken(verifyToken);
    
    // Create user
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash,
        firstName,
        lastName,
        phone: phone || applicant.phone || null,
        applicantId: applicant.id,
        // Store only a hash so DB read access doesn't immediately enable account verification.
        // Backwards-compatible: verify endpoint accepts both legacy raw tokens and the new hashed format.
        verifyToken: verifyTokenHash,
        verifyTokenExp: new Date(Date.now() + 24 * 60 * 60 * 1000),
        emailVerified: false
      }
    });
    
    const delivery = await sendVerificationEmailWithFallback({
      to: email,
      name: firstName,
      token: verifyToken,
      userId: user.id,
    });
    
    console.log(`[USER] New registration: ${redactEmail(email)}`);
    
    res.status(201).json(
      buildVerificationResponse(
        "Registration successful. Please check your email to verify your account.",
        env.nodeEnv === "production"
          ? "Registration successful, but we could not send the verification email just now. Please use resend verification or contact support."
          : "Registration successful. Email delivery is unavailable in this environment, so use the verification link below.",
        delivery
      )
    );
    
  } catch (error) {
    console.error("[ERROR] Registration failed:", error);
    res.status(500).json({ error: "Registration failed. Please try again." });
  }
});

// ============================================
// GET /api/v1/user/verify-email?token=xxx
// ============================================
r.get("/verify-email", async (req, res) => {
  try {
    const token = req.query.token as string;
    
    if (!token || token.length !== 64) {
      return res.status(400).json({ error: "Invalid verification link" });
    }
    
    const tokenHash = hashDbToken(token);
    const user = await prisma.user.findFirst({
      where: {
        verifyTokenExp: { gt: new Date() },
        OR: [{ verifyToken: token }, { verifyToken: tokenHash }],
      },
      select: { id: true, emailVerified: true }
    });
    
    if (!user) {
      return res.status(400).json({ error: "Invalid or expired verification link" });
    }
    
    if (user.emailVerified) {
      return res.status(200).json({ ok: true, message: "Email already verified" });
    }
    
    await prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerified: true,
        verifyToken: null,
        verifyTokenExp: null
      }
    });
    
    console.log(`[USER] Email verified: ${user.id}`);
    
    // Redirect to login page with success message
    res.redirect("/user-login?verified=true");
    
  } catch (error) {
    console.error("[ERROR] Email verification failed:", error);
    res.status(500).json({ error: "Verification failed" });
  }
});

// ============================================
// POST /api/v1/user/login
// ============================================
r.post("/login", loginAddressLimiter, loginLimiter, async (req, res) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input" });
    }
    
    const { email, password } = parsed.data;
    
    // Find user
    const user = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        seqId: true,
        email: true,
        passwordHash: true,
        firstName: true,
        lastName: true,
        emailVerified: true,
        mustChangePassword: true,
        failedAttempts: true,
        lockedUntil: true
      }
    });
    
    // Constant-time comparison (prevents timing attacks)
    const hashToCompare = user?.passwordHash || DUMMY_HASH;
    const passwordMatches = await bcrypt.compare(password, hashToCompare);
    
    // Check if account is locked
    if (user?.lockedUntil && user.lockedUntil > new Date()) {
      const minutesLeft = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
      return res.status(423).json({ 
        error: `Account temporarily locked. Try again in ${minutesLeft} minute${minutesLeft !== 1 ? "s" : ""}.`
      });
    }
    
    // Invalid credentials
    if (!user || !passwordMatches) {
      if (user) {
        const { failedAttempts, lockedUntil, locked } = failedLoginUpdate(user);
        await prisma.user.update({
          where: { id: user.id },
          data: { failedAttempts, lockedUntil }
        });

        if (locked) {
          return res.status(423).json({
            error: "Too many failed attempts. Account locked for 15 minutes."
          });
        }
      }
      
      return res.status(401).json({ error: "Invalid email or password" });
    }
    
    // Check email verification
    if (!user.emailVerified) {
      return res.status(403).json({
        error: "Please verify your email before logging in.",
        code: "EMAIL_NOT_VERIFIED"
      });
    }

    // Check if user must change password
    if (user.mustChangePassword) {
      const resetToken = generateToken();
      const resetTokenHash = hashDbToken(resetToken);
      const resetTokenExp = new Date(Date.now() + 60 * 60 * 1000);
      await prisma.user.update({
        where: { id: user.id },
        data: { resetToken: resetTokenHash, resetTokenExp }
      });
      return res.status(403).json({
        ok: false,
        error: "You must change your password before continuing.",
        code: "MUST_CHANGE_PASSWORD",
        token: resetToken
      });
    }

    // Reset failed attempts
    if (user.failedAttempts > 0 || user.lockedUntil) {
      await prisma.user.update({
        where: { id: user.id },
        data: { 
          failedAttempts: 0, 
          lockedUntil: null,
          lastLoginAt: new Date()
        }
      });
    } else {
      await prisma.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() }
      });
    }
    
    // Create session
    req.session.regenerate((err) => {
      if (err) {
        console.error("[ERROR] Session regeneration failed:", err);
        return res.status(500).json({ error: "Login failed" });
      }
      
      req.session.userId = user.id;
      req.session.userEmail = user.email;
      req.session.isUser = true;
      req.session.userLoginTime = Date.now();
      req.session.userLastActivity = Date.now();
      if (parsed.data.remember) {
        req.session.userRemember = true;
        req.session.cookie.maxAge = USER_REMEMBER_AGE;
      }
      
      req.session.save((err) => {
        if (err) {
          console.error("[ERROR] Session save failed:", err);
          return res.status(500).json({ error: "Login failed" });
        }
        
        console.log(`[USER] Login: ${redactEmail(email)}`);
        
        res.json({
          ok: true,
          user: {
            id: user.id,
            seqId: user.seqId,
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName
          }
        });
      });
    });
    
  } catch (error) {
    console.error("[ERROR] Login failed:", error);
    res.status(500).json({ error: "Login failed" });
  }
});

// ============================================
// POST /api/v1/user/mobile/login
// ============================================
r.post("/mobile/login", loginAddressLimiter, loginLimiter, async (req, res) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: "Invalid input" });
    }

    const { email, password } = parsed.data;

    const user = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        passwordHash: true,
        firstName: true,
        lastName: true,
        phone: true,
        emailVerified: true,
        mustChangePassword: true,
        applicantId: true,
        staffTier: true,
        staffBio: true,
        staffAvatar: true,
        staffAvailable: true,
        availabilityStatus: true,
        staffRating: true,
        staffReviewCount: true,
        staffHighlights: true,
        failedAttempts: true,
        lockedUntil: true,
        applicant: {
          select: { city: true, postcode: true, bio: true, preferredRoles: true, yearsExperience: true, hourlyRate: true }
        }
      }
    });

    const hashToCompare = user?.passwordHash || DUMMY_HASH;
    const passwordMatches = await bcrypt.compare(password, hashToCompare);

    if (user?.lockedUntil && user.lockedUntil > new Date()) {
      const minutesLeft = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
      return res.status(423).json({
        ok: false,
        error: `Account temporarily locked. Try again in ${minutesLeft} minute${minutesLeft !== 1 ? "s" : ""}.`
      });
    }

    if (!user || !passwordMatches) {
      if (user) {
        const { failedAttempts, lockedUntil } = failedLoginUpdate(user);
        await prisma.user.update({
          where: { id: user.id },
          data: { failedAttempts, lockedUntil }
        });
      }
      return res.status(401).json({ ok: false, error: "Invalid email or password" });
    }

    if (!user.emailVerified) {
      return res.status(403).json({
        ok: false,
        error: "Please verify your email before logging in.",
        code: "EMAIL_NOT_VERIFIED"
      });
    }

    // Check if user must change password
    if (user.mustChangePassword) {
      const resetToken = generateToken();
      const resetTokenHash = hashDbToken(resetToken);
      const resetTokenExp = new Date(Date.now() + 60 * 60 * 1000);
      await prisma.user.update({
        where: { id: user.id },
        data: { resetToken: resetTokenHash, resetTokenExp }
      });
      return res.status(403).json({
        ok: false,
        error: "You must change your password before continuing.",
        code: "MUST_CHANGE_PASSWORD",
        token: resetToken
      });
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { failedAttempts: 0, lockedUntil: null, lastLoginAt: new Date() }
    });

    const accessToken = signAccessToken({ sub: user.id, type: 'user', email: user.email });
    const refreshToken = signRefreshToken({ sub: user.id, type: 'user', email: user.email });

    await prisma.refreshToken.create({
      data: {
        tokenHash: hashToken(refreshToken),
        userId: user.id,
        expiresAt: getTokenExpiresAt(refreshToken)
      }
    });

    res.json({
      ok: true,
      token: accessToken,
      refreshToken,
      user: shapeMobileUser(user)
    });
  } catch (error) {
    console.error("[ERROR] Mobile login failed:", error);
    res.status(500).json({ ok: false, error: "Login failed" });
  }
});

// ============================================
// POST /api/v1/user/mobile/register
// ============================================
r.post("/mobile/register", registerLimiter, async (req, res) => {
  try {
    const parsed = registerSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        ok: false,
        error: "Invalid input",
        details: parsed.error.issues.map(i => i.message)
      });
    }

    const { email, password, firstName, lastName, phone } = parsed.data;

    const existing = await prisma.user.findUnique({
      where: { email },
      select: { id: true }
    });

    if (existing) {
      return res.status(200).json({
        ok: true,
        message: "If this email is not registered, you will receive a verification email.",
        requiresVerification: true
      });
    }

    const applicant = await prepareApplicantForRegistration({
      email,
      firstName,
      lastName,
      phone,
    });

    if (!applicant) {
      return res.status(403).json({
        ok: false,
        error: REGISTRATION_REQUIRES_APPLICATION_MESSAGE,
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const verifyToken = generateToken();
    const verifyTokenHash = hashDbToken(verifyToken);

    const user = await prisma.user.create({
      data: {
        email,
        passwordHash,
        firstName,
        lastName,
        phone: phone || applicant.phone || null,
        applicantId: applicant.id,
        verifyToken: verifyTokenHash,
        verifyTokenExp: new Date(Date.now() + 24 * 60 * 60 * 1000),
        emailVerified: false
      }
    });

    sendUserVerificationEmail({
      to: email,
      name: firstName,
      token: verifyToken
    }).catch(err => {
      console.error("[EMAIL] Failed to send verification:", err);
    });

    res.status(201).json({
      ok: true,
      message: "Registration successful. Please check your email to verify your account.",
      requiresVerification: true,
      user: shapeMobileUser({
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        phone: user.phone,
        applicantId: user.applicantId,
        staffTier: user.staffTier,
        staffBio: user.staffBio,
        staffAvatar: user.staffAvatar,
        staffAvailable: user.staffAvailable,
        staffRating: user.staffRating,
        staffReviewCount: user.staffReviewCount,
        staffHighlights: user.staffHighlights,
      })
    });
  } catch (error) {
    console.error("[ERROR] Mobile registration failed:", error);
    res.status(500).json({ ok: false, error: "Registration failed. Please try again." });
  }
});

// ============================================
// POST /api/v1/user/mobile/refresh
// ============================================
r.post("/mobile/refresh", refreshLimiter, async (req, res) => {
  try {
    const parsed = refreshSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: "Invalid input" });
    }

    const payload = verifyRefreshToken(parsed.data.refreshToken);
    if (payload.tokenType !== 'refresh' || payload.type !== 'user') {
      return res.status(401).json({ ok: false, error: "Invalid refresh token" });
    }

    const tokenHash = hashToken(parsed.data.refreshToken);
    const stored = await prisma.refreshToken.findUnique({
      where: { tokenHash }
    });
    const now = new Date();

    if (!stored || stored.expiresAt < now || stored.userId !== payload.sub) {
      return res.status(401).json({ ok: false, error: "Refresh token revoked" });
    }

    if (stored.revokedAt) {
      // Refresh token replay detected. Revoke all active refresh tokens for this user.
      await prisma.refreshToken.updateMany({
        where: { userId: payload.sub, revokedAt: null },
        data: { revokedAt: now }
      });
      console.warn(`[SECURITY] Refresh token reuse detected (user): userId=${payload.sub}`);
      return res.status(401).json({
        ok: false,
        error: "Refresh token reuse detected. Please log in again.",
        code: "REFRESH_TOKEN_REUSE_DETECTED",
        forceLogout: true,
        reauthRequired: true
      });
    }

    await prisma.refreshToken.update({
      where: { tokenHash },
      data: { revokedAt: now }
    });

    const accessToken = signAccessToken({ sub: payload.sub, type: 'user', email: payload.email });
    const refreshToken = signRefreshToken({ sub: payload.sub, type: 'user', email: payload.email });

    await prisma.refreshToken.create({
      data: {
        tokenHash: hashToken(refreshToken),
        userId: payload.sub,
        expiresAt: getTokenExpiresAt(refreshToken)
      }
    });

    res.json({ ok: true, token: accessToken, refreshToken });
  } catch (error) {
    res.status(401).json({ ok: false, error: "Invalid or expired refresh token" });
  }
});

// ============================================
// POST /api/v1/user/mobile/logout
// ============================================
r.post("/mobile/logout", requireUserJwt, async (req, res) => {
  try {
    const parsed = logoutSchema.safeParse(req.body);
    const refreshToken = parsed.success ? parsed.data.refreshToken : undefined;

    if (refreshToken) {
      await prisma.refreshToken.updateMany({
        where: {
          tokenHash: hashToken(refreshToken),
          userId: req.auth!.userId,
          revokedAt: null
        },
        data: { revokedAt: new Date() }
      });
    } else {
      await prisma.refreshToken.updateMany({
        where: { userId: req.auth!.userId, revokedAt: null },
        data: { revokedAt: new Date() }
      });
    }

    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Logout failed" });
  }
});

// ============================================
// GET /api/v1/user/mobile/me
// ============================================
r.get("/mobile/me", requireUserJwt, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.auth!.userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        applicantId: true,
        staffTier: true,
        staffBio: true,
        staffAvatar: true,
        staffAvailable: true,
        availabilityStatus: true,
        staffRating: true,
        staffReviewCount: true,
        staffHighlights: true,
        applicant: {
          select: { city: true, postcode: true, bio: true, preferredRoles: true, yearsExperience: true, hourlyRate: true }
        }
      }
    });

    if (!user) {
      return res.status(404).json({ ok: false, error: "User not found" });
    }

    res.json({ ok: true, user: shapeMobileUser(user) });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to get user" });
  }
});

// ============================================
// PUT /api/v1/user/mobile/profile
// ============================================
const jobRoleValues = [
  "bartender", "server", "chef", "sous_chef", "kitchen_porter",
  "event_manager", "event_coordinator", "front_of_house", "back_of_house",
  "runner", "barista", "sommelier", "mixologist", "catering_assistant", "other",
] as const;

const mobileProfileSchema = z.object({
  firstName: z.string().min(1).max(100).trim().optional(),
  lastName: z.string().min(1).max(100).trim().optional(),
  phone: z.string().max(20).optional(),
  bio: z.string().max(500).optional(),
  city: z.string().max(100).trim().optional(),
  postcode: z.string().max(24).trim().optional(),
  availability: z.enum(["available", "limited", "unavailable"]).optional(),
  preferredRoles: z.array(z.enum(jobRoleValues)).max(jobRoleValues.length).optional(),
  yearsExperience: z.number().int().min(0).max(80).optional(),
  minimumHourlyRate: z.number().positive().max(1000).optional(),
});

const AVAILABILITY_STATUS_FROM_MOBILE: Record<string, "AVAILABLE" | "LIMITED" | "UNAVAILABLE"> = {
  available: "AVAILABLE",
  limited: "LIMITED",
  unavailable: "UNAVAILABLE",
};

r.put("/mobile/profile", requireUserJwt, async (req, res) => {
  try {
    const parsed = mobileProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: "Invalid input" });
    }
    const input = parsed.data;

    const userId = req.auth!.userId;
    const applicantSpecificTouched =
      input.city !== undefined ||
      input.postcode !== undefined ||
      input.preferredRoles !== undefined ||
      input.bio !== undefined ||
      input.yearsExperience !== undefined ||
      input.minimumHourlyRate !== undefined;

    const user = await prisma.$transaction(async (tx) => {
      const currentUser = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, firstName: true, lastName: true, applicantId: true },
      });
      if (!currentUser) return null;

      const userUpdateData: Prisma.UserUpdateInput = {};
      if (input.firstName !== undefined) userUpdateData.firstName = input.firstName;
      if (input.lastName !== undefined) userUpdateData.lastName = input.lastName;
      if (input.phone !== undefined) userUpdateData.phone = input.phone || null;
      if (input.bio !== undefined) userUpdateData.staffBio = input.bio || null;
      if (input.availability !== undefined) {
        const status = AVAILABILITY_STATUS_FROM_MOBILE[input.availability];
        userUpdateData.availabilityStatus = status;
        userUpdateData.staffAvailable = status === "AVAILABLE";
      }

      if (Object.keys(userUpdateData).length > 0) {
        await tx.user.update({ where: { id: userId }, data: userUpdateData });
      }

      if (currentUser.applicantId || applicantSpecificTouched) {
        const applicantUpdateData: Prisma.ApplicantUpdateInput = {};
        if (input.firstName !== undefined) applicantUpdateData.firstName = input.firstName;
        if (input.lastName !== undefined) applicantUpdateData.lastName = input.lastName;
        if (input.city !== undefined) applicantUpdateData.city = input.city || null;
        if (input.postcode !== undefined) applicantUpdateData.postcode = input.postcode || null;
        if (input.bio !== undefined) applicantUpdateData.bio = input.bio || null;
        if (input.preferredRoles !== undefined) applicantUpdateData.preferredRoles = input.preferredRoles;
        if (input.yearsExperience !== undefined) applicantUpdateData.yearsExperience = input.yearsExperience;
        if (input.minimumHourlyRate !== undefined) applicantUpdateData.hourlyRate = input.minimumHourlyRate;

        if (currentUser.applicantId) {
          if (Object.keys(applicantUpdateData).length > 0) {
            await tx.applicant.update({ where: { id: currentUser.applicantId }, data: applicantUpdateData });
          }
        } else {
          const applicant = await tx.applicant.upsert({
            where: { email: currentUser.email },
            update: applicantUpdateData,
            create: {
              email: currentUser.email,
              firstName: input.firstName ?? currentUser.firstName,
              lastName: input.lastName ?? currentUser.lastName,
              city: input.city || null,
              postcode: input.postcode || null,
              bio: input.bio || null,
              preferredRoles: input.preferredRoles ?? [],
              yearsExperience: input.yearsExperience,
              hourlyRate: input.minimumHourlyRate,
            },
          });
          await tx.user.update({ where: { id: userId }, data: { applicantId: applicant.id } });
        }
      }

      return tx.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          phone: true,
          applicantId: true,
          staffTier: true,
          staffBio: true,
          staffAvatar: true,
          staffAvailable: true,
          availabilityStatus: true,
          staffRating: true,
          staffReviewCount: true,
          staffHighlights: true,
          applicant: {
            select: { city: true, postcode: true, bio: true, preferredRoles: true, yearsExperience: true, hourlyRate: true }
          }
        }
      });
    });

    if (!user) {
      return res.status(404).json({ ok: false, error: "User not found" });
    }

    res.json({ ok: true, user: shapeMobileUser(user) });
  } catch (error) {
    console.error("[ERROR] Mobile profile update failed:", error);
    res.status(500).json({ ok: false, error: "Failed to update profile" });
  }
});

// ============================================
// POST /api/v1/user/mobile/profile/avatar
// ============================================
r.post("/mobile/profile/avatar", requireUserJwt, raw({ type: () => true, limit: "2mb" }), async (req, res) => {
  try {
    const { dataUrl } = await parseMobileImageUpload(req.body, req.headers["content-type"], "avatar");

    const user = await prisma.user.update({
      where: { id: req.auth!.userId },
      data: { staffAvatar: dataUrl },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        applicantId: true,
        staffTier: true,
        staffBio: true,
        staffAvatar: true,
        staffAvailable: true,
        staffRating: true,
        staffReviewCount: true,
        staffHighlights: true,
      }
    });

    res.json({ ok: true, user: shapeMobileUser(user) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to upload avatar";
    const status = /maximum size/i.test(message) ? 413 : 400;
    res.status(status).json({ ok: false, error: message });
  }
});

// ============================================
// POST /api/v1/user/logout
// ============================================
r.post("/logout", (req, res) => {
  const email = req.session?.userEmail;
  
  req.session.destroy((err) => {
    if (err) {
      console.error("[ERROR] Logout failed:", err);
      return res.status(500).json({ error: "Logout failed" });
    }
    
    res.clearCookie("vergo.sid", {
      path: "/",
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict"
    });
    
    if (email) {
      console.log(`[USER] Logout: ${redactEmail(email)}`);
    }
    
    res.json({ ok: true });
  });
});

// ============================================
// GET /api/v1/user/session
// ============================================
r.get("/session", async (req, res) => {
  setNoStoreHeaders(res);
  if (!req.session?.isUser || !req.session?.userId) {
    return res.json({ ok: true, authenticated: false, data: { authenticated: false } });
  }
  
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.session.userId },
      select: {
        id: true,
        seqId: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        applicantId: true
      }
    });

    if (!user) {
      return res.json({ ok: true, authenticated: false, data: { authenticated: false } });
    }

    const payload = {
      authenticated: true,
      user: {
        id: user.id,
        seqId: user.seqId,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        phone: user.phone,
        isOnRoster: !!user.applicantId // They've applied to join VERGO
      }
    };
    
    res.json({ ok: true, ...payload, data: payload });
    
  } catch (error) {
    console.error("[ERROR] Session check failed:", error);
    res.json({ ok: true, authenticated: false, data: { authenticated: false } });
  }
});

// ============================================
// GET /api/v1/user/profile (authenticated)
// ============================================
r.get("/profile", requireUser, async (req, res) => {
  try {
    const userId = req.session.userId;

    if (!userId) {
      return res.status(401).json({ error: "Not authenticated" });
    }

    const user = await getWebProfileRecord(prisma, userId);

    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    const profile = shapeWebUserProfile(user);
    res.json({ ok: true, user: profile, data: profile });
  } catch (error) {
    console.error("[ERROR] Get user profile failed:", error);
    res.status(500).json({ error: "Failed to get profile" });
  }
});

// ============================================
// PUT /api/v1/user/profile (authenticated)
// ============================================
r.put("/profile", requireUser, async (req, res) => {
  try {
    const userId = req.session.userId;

    if (!userId) {
      return res.status(401).json({ error: "Not authenticated" });
    }

    const parsed = webProfileSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid input",
        details: parsed.error.issues.map((issue) => issue.message),
      });
    }

    const input = parsed.data;
    const applicantSpecificTouched =
      input.dateOfBirth !== undefined ||
      input.postcode !== undefined ||
      input.preferredJobTypes !== undefined ||
      input.experienceSummary !== undefined;

    const updatedUser = await prisma.$transaction(async (tx) => {
      const currentUser = await tx.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          phone: true,
          applicantId: true,
        },
      });

      if (!currentUser) {
        return null;
      }

      const userUpdateData: Prisma.UserUpdateInput = {};

      if (input.firstName !== undefined) userUpdateData.firstName = input.firstName;
      if (input.lastName !== undefined) userUpdateData.lastName = input.lastName;
      if (input.phone !== undefined) userUpdateData.phone = input.phone || null;
      if (input.experienceSummary !== undefined) {
        userUpdateData.staffBio = stripHtml(input.experienceSummary).trim() || null;
      }
      if (input.staffAvailable !== undefined) {
        userUpdateData.staffAvailable = input.staffAvailable;
      }
      if (input.availabilityStatus !== undefined) {
        // staffAvailable mirrors it, as in the app: matching still reads the boolean.
        userUpdateData.availabilityStatus = input.availabilityStatus;
        userUpdateData.staffAvailable = input.availabilityStatus === "AVAILABLE";
      }

      if (Object.keys(userUpdateData).length > 0) {
        await tx.user.update({
          where: { id: userId },
          data: userUpdateData,
        });
      }

      // Roles from the website replace only the options the page offers; any
      // other role Ops gave them stays on their record.
      if (input.roles !== undefined) {
        const staffRecord = await tx.workerProfile.findUnique({ where: { userId }, select: { roles: true } });
        if (staffRecord) {
          // An old name for an offered role ("Bartender" for "Bar staff") is the
          // page's to replace too, or unticking it could never take it away.
          const offered = new Set<string>(STAFF_ROLE_OPTIONS);
          const kept = uniqueStrings(staffRecord.roles.filter((role) => !offered.has(roleGroupLabel(role))));
          const picked = STAFF_ROLE_OPTIONS.filter((role) => input.roles!.includes(role));
          await tx.workerProfile.update({ where: { userId }, data: { roles: [...picked, ...kept] } });
        }
      }

      // Only ever updates an existing staff record: creating a WorkerProfile
      // here would put anyone with an app login onto the Ops staff list.
      if (input.emergencyContactName !== undefined || input.emergencyContactPhone !== undefined || input.availability !== undefined) {
        await tx.workerProfile.updateMany({
          where: { userId },
          data: {
            ...(input.emergencyContactName !== undefined && { emergencyContactName: input.emergencyContactName || null }),
            ...(input.emergencyContactPhone !== undefined && { emergencyContactPhone: input.emergencyContactPhone || null }),
            ...(input.availability !== undefined && { availabilityNotes: input.availability || null }),
          },
        });
      }

      if (currentUser.applicantId || applicantSpecificTouched) {
        const applicantUpdateData: Prisma.ApplicantUpdateInput = {};

        if (input.firstName !== undefined) applicantUpdateData.firstName = input.firstName;
        if (input.lastName !== undefined) applicantUpdateData.lastName = input.lastName;
        if (input.phone !== undefined) applicantUpdateData.phone = input.phone || null;
        if (input.dateOfBirth !== undefined) {
          applicantUpdateData.dateOfBirth = input.dateOfBirth
            ? parseDateOnlyToUtc(input.dateOfBirth)
            : null;
        }
        if (input.postcode !== undefined) applicantUpdateData.postcode = input.postcode || null;
        if (input.preferredJobTypes !== undefined) {
          applicantUpdateData.preferredJobTypes = input.preferredJobTypes.length > 0
            ? input.preferredJobTypes.join(",")
            : null;
        }
        if (input.experienceSummary !== undefined) {
          applicantUpdateData.bio = stripHtml(input.experienceSummary).trim() || null;
        }

        if (currentUser.applicantId) {
          if (Object.keys(applicantUpdateData).length > 0) {
            await tx.applicant.update({
              where: { id: currentUser.applicantId },
              data: applicantUpdateData,
            });
          }
        } else {
          const applicant = await tx.applicant.upsert({
            where: { email: currentUser.email },
            update: applicantUpdateData,
            create: {
              email: currentUser.email,
              firstName: input.firstName ?? currentUser.firstName,
              lastName: input.lastName ?? currentUser.lastName,
              phone: input.phone ?? currentUser.phone ?? null,
              dateOfBirth: input.dateOfBirth ? parseDateOnlyToUtc(input.dateOfBirth) : null,
              postcode: input.postcode || null,
              preferredJobTypes: input.preferredJobTypes && input.preferredJobTypes.length > 0
                ? input.preferredJobTypes.join(",")
                : null,
              bio: input.experienceSummary
                ? stripHtml(input.experienceSummary).trim() || null
                : null,
            },
            select: { id: true },
          });

          await tx.user.update({
            where: { id: userId },
            data: { applicantId: applicant.id },
          });
        }
      }

      return getWebProfileRecord(tx, userId);
    });

    if (!updatedUser) {
      return res.status(404).json({ error: "User not found" });
    }

    const profile = shapeWebUserProfile(updatedUser);
    res.json({ ok: true, user: profile, data: profile });
  } catch (error) {
    console.error("[ERROR] Update user profile failed:", error);
    res.status(500).json({ error: "Failed to update profile" });
  }
});

// ============================================
// POST /api/v1/user/profile/avatar
// ============================================
r.post("/profile/avatar", requireUser, async (req, res) => {
  try {
    const userId = req.session.userId;
    if (!userId) {
      return res.status(401).json({ error: "Not authenticated" });
    }

    // Decoded and sniffed: only a real JPEG, PNG or WebP is kept, whatever the
    // URL claims. The page sends a 640px JPEG, far under the 1MB allowed.
    let dataUrl: string;
    try {
      ({ dataUrl } = await parseImageDataUrl(req.body?.dataUrl));
    } catch (error) {
      const message = error instanceof Error ? error.message : "That photo did not upload.";
      return res.status(/too large/i.test(message) ? 413 : 400).json({ error: message });
    }

    await prisma.user.update({
      where: { id: userId },
      data: { staffAvatar: dataUrl },
    });

    res.json({ ok: true, data: { profileImage: dataUrl } });
  } catch (error) {
    console.error("[ERROR] Avatar upload failed:", error);
    res.status(500).json({ error: "Failed to upload image" });
  }
});

// ============================================
// POST /api/v1/user/force-change-password (unauthenticated, for mustChangePassword flow)
// POST /api/v1/user/mobile/force-change-password
// ============================================
const forceChangePasswordSchema = z.object({
  email: z.string().email().max(255).toLowerCase().trim(),
  currentPassword: z.string().min(1).max(72),
  newPassword: z.string().min(8).max(72),
});

r.post(["/force-change-password", "/mobile/force-change-password"], loginAddressLimiter, loginLimiter, async (req, res) => {
  try {
    const parsed = forceChangePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        ok: false,
        error: "Invalid input",
        details: parsed.error.issues.map(i => i.message),
      });
    }

    const { email, currentPassword, newPassword } = parsed.data;

    if (currentPassword === newPassword) {
      return res.status(400).json({ ok: false, error: "New password must be different from your current password" });
    }

    const user = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        passwordHash: true,
        firstName: true,
        lastName: true,
        phone: true,
        seqId: true,
        mustChangePassword: true,
        applicantId: true,
        staffTier: true,
        staffBio: true,
        staffAvatar: true,
        staffAvailable: true,
        staffRating: true,
        staffReviewCount: true,
        staffHighlights: true,
        failedAttempts: true,
        lockedUntil: true,
      }
    });

    const hashToCompare = user?.passwordHash || DUMMY_HASH;
    const passwordMatches = await bcrypt.compare(currentPassword, hashToCompare);

    // The same lock and count as the login: this checks a password too.
    if (user?.lockedUntil && user.lockedUntil > new Date()) {
      return res.status(423).json({ ok: false, error: "Account temporarily locked. Try again later." });
    }

    if (!user || !passwordMatches) {
      if (user) {
        const { failedAttempts, lockedUntil } = failedLoginUpdate(user);
        await prisma.user.update({ where: { id: user.id }, data: { failedAttempts, lockedUntil } });
      }
      return res.status(401).json({ ok: false, error: "Invalid email or password" });
    }

    if (!user.mustChangePassword) {
      return res.status(400).json({ ok: false, error: "Password change not required. Please log in normally." });
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        mustChangePassword: false,
        failedAttempts: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
      }
    });

    console.log(`[USER] Force password change completed: ${redactEmail(user.email)}`);
    await endAccountSessions(req.sessionStore, "user", user.id);

    // Determine if this is a mobile or web request
    const isMobile = req.path.includes("/mobile/");

    if (isMobile) {
      const accessToken = signAccessToken({ sub: user.id, type: 'user', email: user.email });
      const refreshToken = signRefreshToken({ sub: user.id, type: 'user', email: user.email });

      await prisma.refreshToken.create({
        data: {
          tokenHash: hashToken(refreshToken),
          userId: user.id,
          expiresAt: getTokenExpiresAt(refreshToken)
        }
      });

      return res.json({
        ok: true,
        token: accessToken,
        refreshToken,
        user: shapeMobileUser(user)
      });
    }

    // Web: create session
    req.session.regenerate((err) => {
      if (err) {
        console.error("[ERROR] Session regeneration failed:", err);
        return res.status(500).json({ ok: false, error: "Login failed" });
      }

      req.session.userId = user.id;
      req.session.userEmail = user.email;
      req.session.isUser = true;
      req.session.userLoginTime = Date.now();
      req.session.userLastActivity = Date.now();

      req.session.save((saveErr) => {
        if (saveErr) {
          console.error("[ERROR] Session save failed:", saveErr);
          return res.status(500).json({ ok: false, error: "Login failed" });
        }

        res.json({
          ok: true,
          user: {
            id: user.id,
            seqId: user.seqId,
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName,
          }
        });
      });
    });
  } catch (error) {
    console.error("[ERROR] Force change password failed:", error);
    res.status(500).json({ ok: false, error: "Failed to change password" });
  }
});

// ============================================
// PUT /api/v1/user/change-password (authenticated)
// ============================================
r.put("/change-password", requireUser, async (req, res) => {
  try {
    const userId = req.session.userId;

    if (!userId) {
      return res.status(401).json({ error: "Not authenticated" });
    }

    const parsed = changePasswordSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid input",
        details: parsed.error.issues.map((issue) => issue.message),
      });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        passwordHash: true,
      },
    });

    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    const passwordMatches = await bcrypt.compare(parsed.data.currentPassword, user.passwordHash);

    if (!passwordMatches) {
      return res.status(400).json({ error: "Current password is incorrect" });
    }

    const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        mustChangePassword: false,
        failedAttempts: 0,
        lockedUntil: null,
        resetToken: null,
        resetTokenExp: null,
      },
    });

    // Signed out everywhere else, and the app has to sign in again.
    await endAccountSessions(req.sessionStore, "user", user.id, req.sessionID);

    console.log(`[USER] Password changed: ${redactEmail(user.email)}`);
    res.json({ ok: true, message: "Password updated successfully." });
  } catch (error) {
    console.error("[ERROR] User password change failed:", error);
    res.status(500).json({ error: "Failed to change password" });
  }
});

// ============================================
// POST /api/v1/user/forgot-password
// POST /api/v1/user/mobile/forgot-password
// ============================================
r.post(["/forgot-password", "/mobile/forgot-password"], forgotPasswordLimiter, async (req, res) => {
  try {
    const parsed = forgotPasswordSchema.safeParse(req.body);
    
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid email" });
    }
    
    const { email } = parsed.data;
    
    // Always return success (don't reveal if email exists)
    const successResponse = { 
      ok: true, 
      message: "If an account exists with this email, you will receive a password reset link."
    };
    
    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, firstName: true }
    });
    
    if (!user) {
      return res.json(successResponse);
    }
    
    const resetToken = generateToken();
    const resetTokenHash = hashDbToken(resetToken);
    const resetTokenExp = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
    
    await prisma.user.update({
      where: { id: user.id },
      // Store only a hash so DB read access doesn't immediately enable password reset.
      // Backwards-compatible: reset endpoint accepts both raw and hashed tokens.
      data: { resetToken: resetTokenHash, resetTokenExp }
    });
    
    // Send reset email
    sendPasswordResetEmail({
      to: email,
      name: user.firstName,
      token: resetToken
    }).catch(err => {
      console.error("[EMAIL] Failed to send password reset:", err);
    });
    
    console.log(`[USER] Password reset requested: ${redactEmail(email)}`);
    
    res.json(successResponse);
    
  } catch (error) {
    console.error("[ERROR] Forgot password failed:", error);
    res.status(500).json({ error: "Request failed" });
  }
});

// ============================================
// POST /api/v1/user/reset-password
// ============================================
r.post("/reset-password", resetPasswordLimiter, async (req, res) => {
  try {
    const parsed = resetPasswordSchema.safeParse(req.body);
    
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input" });
    }
    
    const { token, password } = parsed.data;

    const user = await findBySetPasswordToken(token);

    if (!user) {
      return res.status(400).json({ error: "Invalid or expired reset link" });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    // Matched on the token as well, so two tabs racing with one link can't
    // both get through: the second finds it already used.
    const used = await prisma.user.updateMany({
      where: { id: user.id, resetToken: user.resetToken },
      data: {
        passwordHash,
        resetToken: null,
        resetTokenExp: null,
        mustChangePassword: false,
        // The link reached them: from their inbox, or from us by message to
        // the address we hold. Either way that address is now their login.
        // Staff added in Ops are never sent the separate verification email.
        emailVerified: true,
        verifyToken: null,
        verifyTokenExp: null,
        failedAttempts: 0,
        lockedUntil: null,
        ...(parsed.data.signIn ? { lastLoginAt: new Date() } : {})
      }
    });
    if (used.count !== 1) {
      return res.status(400).json({ error: "Invalid or expired reset link" });
    }

    // Whoever held a session or app login before the reset loses it.
    await endAccountSessions(req.sessionStore, "user", user.id);

    console.log(`[USER] Password reset complete: ${redactEmail(user.email)}`);

    if (parsed.data.signIn) {
      return startUserSession(req, res, user, parsed.data.remember, "after setting a password");
    }

    res.json({ ok: true, message: "Password reset successful. You can now log in." });

  } catch (error) {
    console.error("[ERROR] Password reset failed:", error);
    res.status(500).json({ error: "Reset failed" });
  }
});

// ============================================
// The login link Ops sends (or copies, to pass on by WhatsApp or text) opens
// /staff/set-password. Before asking for anything the page checks the link,
// greets the worker and shows the address they sign in with; one who already
// has a password may keep it and go straight in.
// POST /api/v1/user/set-password/check    { token }           -> { firstName, email, hasPassword }
// POST /api/v1/user/set-password/sign-in  { token, remember } -> signs them in, password unchanged
//
// Both are POSTs from the page, never the GET of the link, so an email scanner
// or a chat app's link preview can't use one up. Signing in uses the link up,
// as setting a password does: it holds the same power, a way into the account.
// ============================================
const setPasswordLinkLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { ok: false, error: "Too many tries. Wait a few minutes and try again." }
});

const LINK_EXPIRED = { ok: false, code: "LINK_EXPIRED", error: "This link has expired or has already been used." };

r.post("/set-password/check", setPasswordLinkLimiter, jsonOnly, async (req, res) => {
  const parsed = setPasswordLinkSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(LINK_EXPIRED);
  try {
    const user = await findBySetPasswordToken(parsed.data.token);
    if (!user) return res.status(400).json(LINK_EXPIRED);
    // The address is no secret from whoever holds the link: it is their login,
    // and a link passed on by message may be the only place they learn it.
    res.json({ ok: true, firstName: user.firstName, email: user.email, hasPassword: hasOwnPassword(user) });
  } catch (error) {
    console.error("[ERROR] Set-password link check failed:", error);
    res.status(500).json({ ok: false, error: "Something went wrong. Try again in a moment." });
  }
});

r.post("/set-password/sign-in", setPasswordLinkLimiter, jsonOnly, async (req, res) => {
  const parsed = setPasswordLinkSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(LINK_EXPIRED);
  try {
    const user = await findBySetPasswordToken(parsed.data.token);
    if (!user) return res.status(400).json(LINK_EXPIRED);
    // Nothing to keep: someone added in Ops, or told to change theirs.
    if (!hasOwnPassword(user)) {
      return res.status(400).json({ ok: false, code: "PASSWORD_NEEDED", error: "Choose a password first." });
    }
    const used = await prisma.user.updateMany({
      where: { id: user.id, resetToken: user.resetToken },
      data: {
        resetToken: null,
        resetTokenExp: null,
        // As for a new password: the link reached them, so this address is their login.
        emailVerified: true,
        verifyToken: null,
        verifyTokenExp: null,
        failedAttempts: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
      },
    });
    if (used.count !== 1) return res.status(400).json(LINK_EXPIRED);
    startUserSession(req, res, user, parsed.data.remember, "by set-password link, password kept");
  } catch (error) {
    console.error("[ERROR] Set-password link sign-in failed:", error);
    res.status(500).json({ ok: false, error: "Something went wrong. Try again in a moment." });
  }
});

// ============================================
// POST /api/v1/user/resend-verification
// ============================================
r.post("/resend-verification", forgotPasswordLimiter, async (req, res) => {
  try {
    const parsed = forgotPasswordSchema.safeParse(req.body);
    
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid email" });
    }
    
    const { email } = parsed.data;
    
    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, firstName: true, emailVerified: true }
    });
    
    // Don't reveal if email exists
    const successResponse = { ok: true, message: "If the email exists and is unverified, a new verification link has been sent." };
    
    if (!user || user.emailVerified) {
      return res.json(successResponse);
    }
    
    const verifyToken = generateToken();
    const verifyTokenHash = hashDbToken(verifyToken);
    
    await prisma.user.update({
      where: { id: user.id },
      data: { verifyToken: verifyTokenHash, verifyTokenExp: new Date(Date.now() + 24 * 60 * 60 * 1000) }
    });

    const delivery = await sendVerificationEmailWithFallback({
      to: email,
      name: user.firstName,
      token: verifyToken,
      userId: user.id,
    });
    
    if (delivery.sent) {
      return res.json(successResponse);
    }

    return res.json(
      buildVerificationResponse(
        successResponse.message,
        env.nodeEnv === "production"
          ? successResponse.message
          : "Email delivery is unavailable in this environment, so use the verification link below if this account is unverified.",
        delivery
      )
    );
    
  } catch (error) {
    console.error("[ERROR] Resend verification failed:", error);
    res.status(500).json({ error: "Request failed" });
  }
});

// ============================================
// Login by email link (staff website)
// POST /api/v1/user/login-link          { email }        -> emails a one-tap link
// POST /api/v1/user/login-link/verify   { token, remember } -> signs them in
//
// The link lasts 15 minutes and works once: only a hash is stored, and the
// verify step clears it in the same update that matches it. Verifying is a
// POST from the page's button, not the GET of the link itself, so an email
// scanner that opens links cannot use it up or sign anyone in.
// ============================================
const LOGIN_LINK_MINUTES = 15;

const loginLinkLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  keyGenerator: (req) => addressAndAccount(req, req.body?.email),
  message: { error: "Too many login links asked for. Wait a while, or log in with your password." }
});

const loginLinkVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: "Too many tries. Wait a few minutes and try again." }
});

const loginLinkSchema = z.object({ email: z.string().email().max(255).toLowerCase().trim() });
const loginLinkVerifySchema = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/i), remember: z.boolean().optional() });

r.post("/login-link", loginLinkLimiter, async (req, res) => {
  const parsed = loginLinkSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: "Enter the email address you sign in with." });
  // The same answer whether or not there is an account.
  const answer = { ok: true, message: `If that address has a VERGO login, a link is on its way. It works once, for ${LOGIN_LINK_MINUTES} minutes.` };
  try {
    const user = await prisma.user.findUnique({
      where: { email: parsed.data.email },
      select: { id: true, firstName: true, email: true, emailVerified: true, mustChangePassword: true, lockedUntil: true },
    });
    if (!user || !user.emailVerified || user.mustChangePassword || (user.lockedUntil && user.lockedUntil > new Date())) {
      return res.json(answer);
    }
    const token = generateToken();
    await prisma.user.update({
      where: { id: user.id },
      data: { loginLinkHash: hashDbToken(token), loginLinkExp: new Date(Date.now() + LOGIN_LINK_MINUTES * 60 * 1000) },
    });
    sendLoginLinkEmail({ to: user.email, name: user.firstName, token, minutes: LOGIN_LINK_MINUTES, userId: user.id })
      .catch((err) => console.error("[EMAIL] Failed to send login link:", err));
    console.log(`[USER] Login link requested: ${redactEmail(user.email)}`);
    res.json(answer);
  } catch (error) {
    console.error("[ERROR] Login link request failed:", error);
    res.status(500).json({ ok: false, error: "Something went wrong. Try again in a moment." });
  }
});

r.post("/login-link/verify", loginLinkVerifyLimiter, async (req, res) => {
  const parsed = loginLinkVerifySchema.safeParse(req.body);
  const expired = { ok: false, code: "LINK_EXPIRED", error: "This link has expired or has already been used. Ask for a new one, or log in with your password." };
  if (!parsed.success) return res.status(400).json(expired);
  try {
    const hash = hashDbToken(parsed.data.token);
    const user = await prisma.user.findFirst({
      where: { loginLinkHash: hash, loginLinkExp: { gt: new Date() } },
      select: { id: true, email: true, firstName: true, lastName: true, seqId: true, emailVerified: true, mustChangePassword: true, lockedUntil: true },
    });
    if (!user) return res.status(400).json(expired);
    // Use it up: only the request that clears it may sign in.
    const used = await prisma.user.updateMany({
      where: { id: user.id, loginLinkHash: hash },
      data: { loginLinkHash: null, loginLinkExp: null, lastLoginAt: new Date(), failedAttempts: 0, lockedUntil: null },
    });
    if (used.count !== 1 || !user.emailVerified || user.mustChangePassword) return res.status(400).json(expired);

    req.session.regenerate((err) => {
      if (err) {
        console.error("[ERROR] Session regeneration failed:", err);
        return res.status(500).json({ ok: false, error: "Login failed" });
      }
      req.session.userId = user.id;
      req.session.userEmail = user.email;
      req.session.isUser = true;
      req.session.userLoginTime = Date.now();
      req.session.userLastActivity = Date.now();
      if (parsed.data.remember) {
        req.session.userRemember = true;
        req.session.cookie.maxAge = USER_REMEMBER_AGE;
      }
      req.session.save((saveErr) => {
        if (saveErr) {
          console.error("[ERROR] Session save failed:", saveErr);
          return res.status(500).json({ ok: false, error: "Login failed" });
        }
        console.log(`[USER] Login by email link: ${redactEmail(user.email)}`);
        res.json({ ok: true, user: { id: user.id, seqId: user.seqId, email: user.email, firstName: user.firstName, lastName: user.lastName } });
      });
    });
  } catch (error) {
    console.error("[ERROR] Login link verify failed:", error);
    res.status(500).json({ ok: false, error: "Something went wrong. Try again in a moment." });
  }
});

// ============================================
// POST /api/v1/user/sessions/sign-out-others
// "Sign out everywhere else": every other browser session ends and the app
// has to sign in again. This browser stays signed in.
// ============================================
r.post("/sessions/sign-out-others", requireUser, async (req, res) => {
  try {
    await endAccountSessions(req.sessionStore, "user", req.session.userId!, req.sessionID);
    res.json({ ok: true });
  } catch (error) {
    console.error("[ERROR] Sign out other sessions failed:", error);
    res.status(500).json({ ok: false, error: "Could not sign out your other devices. Try again." });
  }
});

export default r;
