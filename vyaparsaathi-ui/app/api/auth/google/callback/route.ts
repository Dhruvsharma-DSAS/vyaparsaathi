import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { GOOGLE_STATE_COOKIE, googleProfile } from "@/lib/auth/google";
import { startSession } from "@/lib/auth/session";

export const runtime = "nodejs";

const sameText = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** GET /api/auth/google/callback → verifies the state, signs the user in (or creates the account), back to the app. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const fail = (reason: string) => {
    const response = NextResponse.redirect(new URL(`/?auth_error=${encodeURIComponent(reason)}#signin`, request.url));
    response.cookies.delete({ name: GOOGLE_STATE_COOKIE, path: "/api/auth/google" });
    return response;
  };
  const [savedState, verifier] = (request.cookies.get(GOOGLE_STATE_COOKIE)?.value ?? "").split(".");
  const code = params.get("code");
  const state = params.get("state") ?? "";
  if (params.get("error")) return fail("Google sign-in was cancelled.");
  if (!code || !savedState || !verifier || !sameText(state, savedState)) return fail("Google sign-in expired. Please try again.");

  try {
    const profile = await googleProfile(code, verifier, request.nextUrl.origin);
    // Same Google account → same user. Same verified email as a password account → link them.
    const existing = await prisma.user.findFirst({ where: { OR: [{ googleId: profile.sub }, { email: profile.email }] } });
    const user = existing
      ? await prisma.user.update({ where: { id: existing.id }, data: { googleId: profile.sub, avatarUrl: profile.picture ?? existing.avatarUrl } })
      : await prisma.user.create({ data: { name: profile.name, email: profile.email, googleId: profile.sub, avatarUrl: profile.picture } });
    await startSession(user.id, true);
    const response = NextResponse.redirect(new URL("/", request.url));
    response.cookies.delete({ name: GOOGLE_STATE_COOKIE, path: "/api/auth/google" });
    return response;
  } catch (error) {
    console.error("Google sign-in failed:", (error as Error).message);
    return fail("Google sign-in failed. Please try again.");
  }
}
