import { NextResponse } from "next/server";
import { sql, ensureTables } from "@/lib/db";
import { auth } from "@/lib/auth/server";
import { provisionPromptTables } from "../route";

const ADMIN_USER_IDS = (process.env.ADMIN_USER_IDS || "").split(",").map((id) => id.trim()).filter(Boolean);

function isDatabaseOwner(userId: string): boolean {
  if (ADMIN_USER_IDS.length === 0) return false;
  return ADMIN_USER_IDS.includes(userId);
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

  const { id } = await params;
  await ensureTables();
  const userId = user.id;

  const prompts = await sql`
    SELECT id, user_id, manager_user_id, title, prompt_text, user_instruction, is_shared, created_at, updated_at 
    FROM saved_prompts 
    WHERE id = ${Number(id)}
  `;
  if (prompts.length === 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const prompt = prompts[0];
  const managerId = prompt.manager_user_id || prompt.user_id;

  if (prompt.manager_user_id !== userId && !isDatabaseOwner(userId)) {
    return NextResponse.json({ error: "Forbidden: Only the prompt manager or database owner can edit this prompt" }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const title = (body as { title?: string }).title?.trim() || null;
  const promptText = (body as { prompt_text?: string }).prompt_text?.trim() || null;
  const userInstruction = (body as { user_instruction?: string }).user_instruction?.trim() ?? null;
  const isShared = (body as { is_shared?: boolean }).is_shared;
  const transferToUserId = (body as { transferToUserId?: string }).transferToUserId?.trim();

  let newManagerId = managerId;
  if (transferToUserId) {
    const targetUsers = await sql`
      SELECT id FROM neon_auth."user" WHERE id = ${transferToUserId}
    `;
    if (targetUsers.length === 0) {
      return NextResponse.json({ error: "Target user not found" }, { status: 400 });
    }
    newManagerId = transferToUserId;
    await sql`
      UPDATE saved_prompts SET manager_user_id = ${transferToUserId}, updated_at = NOW() WHERE id = ${Number(id)}
    `;
  }

  const updatedTitle = title !== null ? title : prompt.title;
  const updatedPromptText = promptText !== null ? promptText : prompt.prompt_text;
  const updatedUserInstruction = userInstruction !== null ? userInstruction : (prompt.user_instruction || "");
  const updatedIsShared = isShared !== undefined ? Boolean(isShared) : Boolean(prompt.is_shared);

  const result = await sql`
    UPDATE saved_prompts 
    SET title = ${updatedTitle}, 
        prompt_text = ${updatedPromptText}, 
        user_instruction = ${updatedUserInstruction},
        is_shared = ${updatedIsShared},
        manager_user_id = ${newManagerId},
        updated_at = NOW() 
    WHERE id = ${Number(id)}
    RETURNING id, user_id, manager_user_id, title, prompt_text, user_instruction, is_shared, created_at, updated_at
  `;

  const row = result[0];

  // Provision prompt tables whenever prompt_text is provided/updated
  if (updatedPromptText) {
    await provisionPromptTables(Number(id), updatedPromptText);
  }

  const rowManagerId = row.manager_user_id || row.user_id;
  const rowCanManage = rowManagerId === userId || isDatabaseOwner(userId);

  return NextResponse.json({
    ...row,
    prompt_text: rowCanManage ? row.prompt_text : null,
    user_instruction: row.user_instruction || "",
    is_shared: Boolean(row.is_shared),
    canManage: rowCanManage,
  });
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
  const userId = user.id;
  const adminOwner = isDatabaseOwner(userId);

  const prompts = await sql`
    SELECT id, user_id, manager_user_id FROM saved_prompts WHERE id = ${Number(id)}
  `;
  if (prompts.length === 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const prompt = prompts[0];
  const managerId = prompt.manager_user_id || prompt.user_id;
  const canManage = managerId === userId || adminOwner;

  if (!canManage) {
    return NextResponse.json({ error: "Forbidden: Only the prompt manager or database owner can delete this prompt" }, { status: 403 });
  }

  await sql`
    DELETE FROM saved_prompts WHERE id = ${Number(id)}
  `;

  return NextResponse.json({ success: true });
}



