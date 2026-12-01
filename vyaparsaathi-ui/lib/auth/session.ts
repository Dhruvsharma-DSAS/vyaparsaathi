import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { prisma } from "../db";

export const SESSION_COOKIE = "vs_session";
const SESSION_DAYS = 30;
const SHORT_SESSION_HOURS = 12; // "Keep me signed in" unticked
const RENEW_WHEN_DAYS_LEFT = 15;
const DAY_MS = 24 * 60 * 60 * 1000;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export type PublicUser = { id: string; name: string; email: string };

/** Creates a session row and sets the httpOnly cookie. Only the token's hash is stored. */
async function setCookie(token: string, expiresAt: Date | null) {
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    // No expiry = browser-session cookie (cleared when the browser closes).
    ...(expiresAt ? { expires: expiresAt } : {}),
  });
}

/**
 * Signs a browser in. Each device gets its own session, so signing in on a phone
 * keeps the laptop signed in too. `remember` keeps it for 30 days (renewed on use).
 */
export async function startSession(userId: string, remember = true) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + (remember ? SESSION_DAYS * DAY_MS : SHORT_SESSION_HOURS * 60 * 60 * 1000));
  await prisma.session.create({ data: { id: hashToken(token), userId, expiresAt, remember } });
  await setCookie(token, remember ? expiresAt : null);
}

/** Returns the signed-in user, or null. Expired sessions are removed. */
export async function currentUser(): Promise<PublicUser | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { id: hashToken(token) },
    include: { user: { select: { id: true, name: true, email: true } } },
  });
  if (!session) return null;
  if (session.expiresAt < new Date()) {
    await prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
    return null;
  }
  // Sliding renewal: a remembered session used within 30 days never expires on its own.
  if (session.remember && session.expiresAt.getTime() - Date.now() < RENEW_WHEN_DAYS_LEFT * DAY_MS) {
    const expiresAt = new Date(Date.now() + SESSION_DAYS * DAY_MS);
    await prisma.session.update({ where: { id: session.id }, data: { expiresAt } }).catch(() => undefined);
    await setCookie(token, expiresAt).catch(() => undefined);
  }
  return session.user;
}

export async function endSession() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) await prisma.session.deleteMany({ where: { id: hashToken(token) } });
  store.delete(SESSION_COOKIE);
}
