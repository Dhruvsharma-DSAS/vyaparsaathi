import "server-only";
import { createHash, randomBytes } from "node:crypto";

/**
 * Google sign-in (OAuth 2.0 authorization code flow with PKCE and a state check).
 * Needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET from Google Cloud Console.
 */
export const googleConfigured = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

export const GOOGLE_STATE_COOKIE = "vs_google_state";

export function redirectUri(origin: string) {
  return `${process.env.PUBLIC_SITE_URL?.replace(/\/+$/, "") || origin}/api/auth/google/callback`;
}

export function newGoogleRequest(origin: string) {
  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID ?? "",
    redirect_uri: redirectUri(origin),
    response_type: "code",
    scope: "openid email profile",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return { url: url.toString(), cookieValue: `${state}.${verifier}` };
}

export type GoogleProfile = { sub: string; email: string; name: string; picture?: string };

/** Exchanges the one-time code for tokens and reads the verified Google profile. */
export async function googleProfile(code: string, verifier: string, origin: string): Promise<GoogleProfile> {
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID ?? "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      redirect_uri: redirectUri(origin),
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!tokenResponse.ok) throw new Error(`Google token exchange failed (${tokenResponse.status})`);
  const { access_token: accessToken } = (await tokenResponse.json()) as { access_token?: string };
  if (!accessToken) throw new Error("Google returned no access token");

  const infoResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(10000),
  });
  if (!infoResponse.ok) throw new Error(`Google profile request failed (${infoResponse.status})`);
  const info = (await infoResponse.json()) as { sub?: string; email?: string; email_verified?: boolean; name?: string; picture?: string };
  if (!info.sub || !info.email || info.email_verified !== true) throw new Error("Google account email is not verified");
  return { sub: info.sub, email: info.email.toLowerCase(), name: (info.name || info.email.split("@")[0]).slice(0, 80), picture: info.picture };
}
