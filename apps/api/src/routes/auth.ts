import { Router } from "express";
import rateLimit from "express-rate-limit";
import bcrypt from "bcrypt";
import { z } from "zod";
import { prisma } from "../prisma";
import { adminAuth, adminSessionLapsed } from "../middleware/adminAuth";
import { activityToWrite } from "../middleware/sessionActivity";
import { generateCsrfToken } from "../middleware/csrf";
import { addressAndAccount, failedLoginUpdate, loginAddressLimiter, LOCK_AFTER_FAILURES } from "../lib/loginSecurity";

const r = Router();

// ============================================
// INPUT VALIDATION
// ============================================
const loginSchema = z.object({
  username: z.string().min(1).max(100).trim(),
  password: z.string().min(8).max(72)
});

const strongPasswordPattern = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{12,}$/;

const forceChangePasswordSchema = z.object({
  username: z.string().min(1).max(100).trim(),
  currentPassword: z.string().min(1).max(72),
  newPassword: z.string()
    .min(12, 'Password must be at least 12 characters')
    .max(72)
    .regex(strongPasswordPattern, 'Password must include uppercase, lowercase, and a number')
});

function normalizeRateLimitIdentity(value: unknown): string {
  if (typeof value !== "string") return "unknown";
  const normalized = value.trim().toLowerCase();
  return normalized || "unknown";
}

// ============================================
// RATE LIMITING
// ============================================
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: "Too many login attempts. Try again in 15 minutes." },
  keyGenerator: (req) => {
    const username = normalizeRateLimitIdentity(req.body?.username);
    return addressAndAccount(req, username);
  }
});

// ============================================
// CONSTANT-TIME VERIFICATION (prevents timing attacks)
// ============================================
const DUMMY_HASH = '$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

async function verifyCredentials(username: string, password: string) {
  const user = await prisma.adminUser.findUnique({ 
    where: { username },
    select: {
      id: true,
      username: true,
      password: true,
      failedAttempts: true,
      lockedUntil: true,
      mustChangePassword: true
    }
  });
  
  // Always perform bcrypt comparison (prevents timing attacks)
  const hashToCompare = user?.password || DUMMY_HASH;
  const passwordMatches = await bcrypt.compare(password, hashToCompare);
  
  return { user, passwordMatches };
}

// ============================================
// POST /api/v1/auth/login
// ============================================
r.post("/login", loginAddressLimiter, loginLimiter, async (req, res) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    
    if (!parsed.success) {
      return res.status(400).json({ 
        error: "Invalid input"
      });
    }
    
    const { username, password } = parsed.data;
    const { user, passwordMatches } = await verifyCredentials(username, password);
    
    // Check if account is locked
    if (user?.lockedUntil && user.lockedUntil > new Date()) {
      const minutesLeft = Math.ceil(
        (user.lockedUntil.getTime() - Date.now()) / 60000
      );
      return res.status(423).json({ 
        error: `Account temporarily locked. Try again in ${minutesLeft} minute${minutesLeft !== 1 ? 's' : ''}.` 
      });
    }
    
    // Handle invalid credentials
    if (!user || !passwordMatches) {
      if (user) {
        const { failedAttempts, lockedUntil, locked } = failedLoginUpdate(user);
        await prisma.adminUser.update({
          where: { id: user.id },
          data: { failedAttempts, lockedUntil }
        });

        console.warn(`[SECURITY] Failed login: ${username} (${failedAttempts}/${LOCK_AFTER_FAILURES})`);

        if (locked) {
          console.warn(`[SECURITY] Account locked: ${username}`);
          return res.status(423).json({
            error: "Too many failed attempts. Account locked for 15 minutes."
          });
        }
      }
      
      return res.status(401).json({ error: "Invalid credentials" });
    }

    if (user.mustChangePassword) {
      return res.status(403).json({
        error: "You must set a new password before continuing.",
        code: "MUST_CHANGE_PASSWORD"
      });
    }

    // Reset failed attempts on successful login
    if (user.failedAttempts > 0 || user.lockedUntil) {
      await prisma.adminUser.update({
        where: { id: user.id },
        data: { 
          failedAttempts: 0,
          lockedUntil: null 
        }
      });
    }
    
    // Regenerate session ID (prevent session fixation)
    req.session.regenerate((err) => {
      if (err) {
        console.error('[ERROR] Session regeneration failed:', err);
        return res.status(500).json({ error: "Authentication error" });
      }
      
      req.session.isAdmin = true;
      req.session.username = username;
      req.session.userId = user.id;
      req.session.loginTime = Date.now();
      req.session.lastActivity = Date.now();
      
      req.session.save((err) => {
        if (err) {
          console.error('[ERROR] Session save failed:', err);
          return res.status(500).json({ error: "Authentication error" });
        }
        
        console.info(`[AUTH] Login success: ${username}`);
        res.json({ ok: true, username });
      });
    });
    
  } catch (error) {
    console.error('[ERROR] Login error:', error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// ============================================
// POST /api/v1/auth/force-change-password
// (unauthenticated — for the mustChangePassword first-login flow)
// ============================================
r.post("/force-change-password", loginAddressLimiter, loginLimiter, async (req, res) => {
  try {
    const parsed = forceChangePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid input" });
    }

    const { username, currentPassword, newPassword } = parsed.data;

    if (currentPassword === newPassword) {
      return res.status(400).json({ error: "New password must be different from your temporary password" });
    }

    const { user, passwordMatches } = await verifyCredentials(username, currentPassword);

    if (user?.lockedUntil && user.lockedUntil > new Date()) {
      const minutesLeft = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
      return res.status(423).json({
        error: `Account temporarily locked. Try again in ${minutesLeft} minute${minutesLeft !== 1 ? 's' : ''}.`
      });
    }

    if (!user || !passwordMatches) {
      if (user) {
        const { failedAttempts, lockedUntil } = failedLoginUpdate(user);
        await prisma.adminUser.update({
          where: { id: user.id },
          data: { failedAttempts, lockedUntil }
        });
      }
      return res.status(401).json({ error: "Invalid credentials" });
    }

    if (!user.mustChangePassword) {
      return res.status(400).json({ error: "Password change not required. Please log in normally." });
    }

    const hash = await bcrypt.hash(newPassword, 12);
    await prisma.adminUser.update({
      where: { id: user.id },
      data: {
        password: hash,
        mustChangePassword: false,
        failedAttempts: 0,
        lockedUntil: null
      }
    });

    console.info(`[AUTH] Forced password change completed: ${username}`);

    req.session.regenerate((err) => {
      if (err) {
        console.error('[ERROR] Session regeneration failed:', err);
        return res.status(500).json({ error: "Authentication error" });
      }

      req.session.isAdmin = true;
      req.session.username = username;
      req.session.userId = user.id;
      req.session.loginTime = Date.now();
      req.session.lastActivity = Date.now();

      req.session.save((err) => {
        if (err) {
          console.error('[ERROR] Session save failed:', err);
          return res.status(500).json({ error: "Authentication error" });
        }

        res.json({ ok: true, username });
      });
    });
  } catch (error) {
    console.error('[ERROR] Force change password error:', error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// ============================================
// POST /api/v1/auth/logout
// ============================================
r.post("/logout", (req, res) => {
  const username = req.session?.username;
  
  req.session.destroy((err) => {
    if (err) {
      console.error('[ERROR] Session destruction error:', err);
      return res.status(500).json({ error: "Logout failed" });
    }
    
    res.clearCookie("vergo.sid", {
      path: '/',
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict'
    });
    
    if (username) {
      console.info(`[AUTH] Logout: ${username}`);
    }
    
    res.json({ ok: true });
  });
});

// ============================================
// GET /api/v1/auth/session
// ============================================
r.get("/session", (req, res) => {
  // The admin panel asks this when someone chooses to stay logged in: it counts
  // as activity, unless the session has already run out.
  if (req.session?.isAdmin) {
    const lapsed = adminSessionLapsed(req.session, Date.now());
    if (lapsed) {
      res.clearCookie("vergo.sid");
      return req.session.destroy(() => {
        res.json({ ok: true, authenticated: false, data: { authenticated: false, lapsed } });
      });
    }
    const stamp = activityToWrite(req.session.lastActivity, Date.now());
    if (stamp != null) req.session.lastActivity = stamp;
    const payload = {
      authenticated: true,
      username: req.session.username
    };
    return res.json({ ok: true, ...payload, data: payload });
  }
  res.json({ ok: true, authenticated: false, data: { authenticated: false } });
});

// ============================================
// GET /api/v1/auth/csrf-token
// ============================================
// Issues the token the admin panel must echo back in the x-csrf-token header
// on every write request. GET is exempt from the CSRF check itself, so this
// only needs the ordinary admin session.
r.get("/csrf-token", adminAuth, (req, res) => {
  const csrfToken = generateCsrfToken(req, res);
  res.json({ ok: true, csrfToken, data: { csrfToken } });
});

export default r;
