import { NextResponse } from "next/server";
import { sql, ensureTables } from "@/lib/db";
import { auth } from "@/lib/auth/server";

export async function GET(request: Request) {
  const { data: session } = await auth.getSession();
  const user = session?.user;
  if (!user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await ensureTables();
  const userId = user.id;
  const url = new URL(request.url);
  const threadId = url.searchParams.get("threadId");

  const usageResult = await sql`
    SELECT request_count FROM daily_usage WHERE user_id = ${userId} AND usage_date = CURRENT_DATE
  `;
  const used = usageResult.length > 0 ? usageResult[0].request_count : 0;
  const dailyUsage = { used, limit: 100, remaining: Math.max(0, 100 - used) };

  if (threadId) {
    const threads = await sql`
      SELECT id FROM threads WHERE id = ${threadId} AND user_id = ${userId}
    `;
    if (threads.length === 0) {
      return NextResponse.json({ error: "Thread not found" }, { status: 404 });
    }

    const messages = await sql`
      SELECT id, role, content, sources, created_at 
      FROM messages 
      WHERE thread_id = ${threadId} 
      ORDER BY created_at ASC
    `;
    return NextResponse.json({ messages, dailyUsage });
  }

  const threads = await sql`
    SELECT t.id, t.title, t.created_at, t.prompt_id, sp.title AS prompt_title
    FROM threads t
    LEFT JOIN saved_prompts sp ON t.prompt_id = sp.id
    WHERE t.user_id = ${userId}
    ORDER BY t.created_at DESC
  `;

  return NextResponse.json({ threads, dailyUsage });
}

export async function POST(request: Request) {
  const { data: session } = await auth.getSession();
  const user = session?.user;
  if (!user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await ensureTables();
  const body = await request.json().catch(() => ({}));
  const threadId = crypto.randomUUID();
  const title = (body as { title?: string }).title || "New Conversation";
  const userId = user.id;

  await sql`
    INSERT INTO threads (id, user_id, title) 
    VALUES (${threadId}, ${userId}, ${title})
  `;

  return NextResponse.json({ id: threadId, title });
}

export async function DELETE(request: Request) {
  const { data: session } = await auth.getSession();
  const user = session?.user;
  if (!user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await ensureTables();
  const url = new URL(request.url);
  const threadId = url.searchParams.get("threadId");
  if (!threadId) {
    return NextResponse.json({ error: "Thread ID required" }, { status: 400 });
  }

  const userId = user.id;
  const threads = await sql`
    SELECT id FROM threads WHERE id = ${threadId} AND user_id = ${userId}
  `;
  if (threads.length === 0) {
    return NextResponse.json({ error: "Thread not found" }, { status: 404 });
  }

  await sql`DELETE FROM messages WHERE thread_id = ${threadId}`;
  await sql`DELETE FROM threads WHERE id = ${threadId} AND user_id = ${userId}`;

  return NextResponse.json({ success: true });
}
