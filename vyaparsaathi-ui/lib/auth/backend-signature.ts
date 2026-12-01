import { createHmac } from "node:crypto";

/**
 * Stamp sent to the Python API so it knows which signed-in user a request is for:
 * "<user id>.<unix seconds>.<hex HMAC-SHA256(secret, "<user id>.<unix seconds>")>".
 * BACKEND_SHARED_SECRET must be the same on Vercel and Render. It never reaches the browser.
 */
export function signBackendUser(userId: string, secret: string, now = Date.now()) {
  const stamp = String(Math.floor(now / 1000));
  const digest = createHmac("sha256", secret).update(`${userId}.${stamp}`).digest("hex");
  return `${userId}.${stamp}.${digest}`;
}
