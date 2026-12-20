import { NextResponse } from "next/server";
import { sql, ensureTables } from "@/lib/db";
import { auth } from "@/lib/auth/server";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { data: session } = await auth.getSession();
  const user = session?.user;
  if (!user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  await ensureTables();

  const body = await request.json().catch(() => ({}));
  const title = (body as { title?: string }).title?.trim() || null;
  const promptText = (body as { prompt_text?: string }).prompt_text?.trim() || null;

  if (!title && !promptText) {
    return NextResponse.json({ error: "At least title or prompt_text is required" }, { status: 400 });
  }

  const prompts = await sql`
    SELECT id FROM saved_prompts WHERE id = ${id} AND user_id = ${user.id}
  `;
  if (prompts.length === 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const result = await sql`
    UPDATE saved_prompts 
    SET title = COALESCE(${title}, title), 
        prompt_text = COALESCE(${promptText}, prompt_text), 
        updated_at = NOW() 
    WHERE id = ${id} AND user_id = ${user.id}
    RETURNING id, title, prompt_text, created_at, updated_at
  `;

  return NextResponse.json(result[0]);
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

  const { id } = await params;
  await ensureTables();

  const prompts = await sql`
    SELECT id FROM saved_prompts WHERE id = ${id} AND user_id = ${user.id}
  `;
  if (prompts.length === 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  await sql`
    DELETE FROM saved_prompts WHERE id = ${id} AND user_id = ${user.id}
  `;

  return NextResponse.json({ success: true });
}
