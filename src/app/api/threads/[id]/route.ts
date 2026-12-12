import { NextResponse } from "next/server";
import { sql, ensureTables } from "@/lib/db";
import { auth } from "@/lib/auth/server";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = (await auth.getSession()) as { user?: { id: string } } | null;
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id: threadId } = await params;
  await ensureTables();

  const threads = await sql`
    SELECT id FROM threads WHERE id = ${threadId} AND user_id = ${session.user.id}
  `;
  if (threads.length === 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const messages = await sql`
    SELECT id, role, content, sources, created_at 
    FROM messages 
    WHERE thread_id = ${threadId} 
    ORDER BY created_at ASC
  `;

  return NextResponse.json({ messages });
}
