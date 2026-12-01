import { NextResponse } from "next/server";
import { googleConfigured } from "@/lib/auth/google";

/** Which sign-in methods are switched on (the Google button only shows when it is configured). */
export function GET() {
  return NextResponse.json({ google: googleConfigured() });
}
