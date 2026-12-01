import { NextResponse, type NextRequest } from "next/server";
import { GOOGLE_STATE_COOKIE, googleConfigured, newGoogleRequest } from "@/lib/auth/google";

export const runtime = "nodejs";

/** GET /api/auth/google → sends the browser to Google's account chooser. */
export async function GET(request: NextRequest) {
  if (!googleConfigured()) return NextResponse.redirect(new URL("/#signin", request.url));
  const { url, cookieValue } = newGoogleRequest(request.nextUrl.origin);
  const response = NextResponse.redirect(url);
  response.cookies.set(GOOGLE_STATE_COOKIE, cookieValue, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/auth/google", maxAge: 600,
  });
  return response;
}
