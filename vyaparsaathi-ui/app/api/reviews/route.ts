import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";

const firstName = (name: string) => name.trim().split(/\s+/)[0] || "Owner";

/** Latest reviews, the average rating, and the signed-in user's own review. */
export async function GET() {
  const user = await currentUser().catch(() => null);
  const [rows, stats, mine] = await Promise.all([
    prisma.review.findMany({ orderBy: { updatedAt: "desc" }, take: 20, include: { user: { select: { name: true } } } }),
    prisma.review.aggregate({ _avg: { rating: true }, _count: true }),
    user ? prisma.review.findUnique({ where: { userId: user.id } }) : null,
  ]);
  return NextResponse.json(
    {
      average: stats._avg.rating ? Math.round(stats._avg.rating * 10) / 10 : null,
      count: stats._count,
      // Only the first name is shown publicly, never the email.
      reviews: rows.map((row) => ({ id: row.id, name: firstName(row.user.name), rating: row.rating, comment: row.comment, city: row.city, date: row.updatedAt.toISOString(), mine: row.userId === user?.id })),
      mine: mine ? { rating: mine.rating, comment: mine.comment } : null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/** Save (or update) the signed-in user's review. */
export async function POST(request: Request) {
  const user = await currentUser().catch(() => null);
  if (!user) return NextResponse.json({ error: "Please sign in to leave a review." }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { rating?: unknown; comment?: unknown; city?: unknown } | null;
  const rating = Number(body?.rating);
  const comment = typeof body?.comment === "string" ? body.comment.trim().slice(0, 600) : "";
  const city = typeof body?.city === "string" ? body.city.slice(0, 40) : null;
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return NextResponse.json({ error: "Choose 1 to 5 stars." }, { status: 400 });
  if (comment.length < 3) return NextResponse.json({ error: "Write a few words about your experience." }, { status: 400 });
  await prisma.review.upsert({
    where: { userId: user.id },
    create: { userId: user.id, rating, comment, city },
    update: { rating, comment, city },
  });
  return NextResponse.json({ ok: true });
}
