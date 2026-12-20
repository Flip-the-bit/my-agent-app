import { NextResponse } from "next/server";
import { sql, ensureTables } from "@/lib/db";
import { auth } from "@/lib/auth/server";

export async function GET() {
  const { data: session } = await auth.getSession();
  const user = session?.user;
  if (!user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await ensureTables();
  const prompts = await sql`
    SELECT id, title, prompt_text, created_at, updated_at 
    FROM saved_prompts 
    WHERE user_id = ${user.id} 
    ORDER BY updated_at DESC
  `;

  return NextResponse.json({ prompts });
}

export async function POST(request: Request) {
  const { data: session } = await auth.getSession();
  const user = session?.user;
  if (!user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await ensureTables();
  const body = await request.json().catch(() => ({}));
  const title = (body as { title?: string }).title?.trim();
  const promptText = (body as { prompt_text?: string }).prompt_text?.trim();

  if (!title || !promptText) {
    return NextResponse.json({ error: "Title and prompt_text are required" }, { status: 400 });
  }

  const result = await sql`
    INSERT INTO saved_prompts (user_id, title, prompt_text) 
    VALUES (${user.id}, ${title}, ${promptText}) 
    RETURNING id, title, prompt_text, created_at, updated_at
  `;

  return NextResponse.json(result[0], { status: 201 });
}
