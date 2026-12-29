import { NextResponse } from "next/server";
import { sql, ensureTables } from "@/lib/db";
import { auth } from "@/lib/auth/server";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { data: session } = await auth.getSession();
  const user = session?.user;
  if (!user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id: threadId } = await params;
  await ensureTables();

  const threads = await sql`
    SELECT id, prompt_id FROM threads WHERE id = ${threadId} AND user_id = ${user.id}
  `;
  if (threads.length === 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const messages = await sql`
    SELECT m.id, m.role, m.content, m.sources, m.parts, m.prompt_id, m.prompt_title, sp.title AS joined_prompt_title, m.created_at 
    FROM messages m
    LEFT JOIN saved_prompts sp ON m.prompt_id = sp.id
    WHERE m.thread_id = ${threadId} 
    ORDER BY m.created_at ASC
  `;

  return NextResponse.json({ messages, prompt_id: threads[0].prompt_id });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { data: session } = await auth.getSession();
  const user = session?.user;
  if (!user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id: threadId } = await params;
  await ensureTables();

  const threads = await sql`
    SELECT id FROM threads WHERE id = ${threadId} AND user_id = ${user.id}
  `;
  if (threads.length === 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  await sql`DELETE FROM messages WHERE thread_id = ${threadId}`;
  await sql`DELETE FROM threads WHERE id = ${threadId} AND user_id = ${user.id}`;

  return NextResponse.json({ success: true });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { data: session } = await auth.getSession();
  const user = session?.user;
  if (!user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id: threadId } = await params;
  await ensureTables();

  const body = await request.json().catch(() => ({}));
  const title = (body as { title?: string }).title?.trim();
  if (!title) {
    return NextResponse.json({ error: "Title required" }, { status: 400 });
  }

  const threads = await sql`
    SELECT id FROM threads WHERE id = ${threadId} AND user_id = ${user.id}
  `;
  if (threads.length === 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  await sql`
    UPDATE threads SET title = ${title} WHERE id = ${threadId} AND user_id = ${user.id}
  `;

  return NextResponse.json({ success: true, title });
}



