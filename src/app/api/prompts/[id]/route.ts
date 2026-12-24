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
  const promptTextProvided = (body as { prompt_text?: unknown }).prompt_text !== undefined;
  const promptText = promptTextProvided ? (body as { prompt_text?: string }).prompt_text?.trim() || null : null;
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
  const updatedPromptText = promptTextProvided ? (promptText !== null ? promptText : prompt.prompt_text) : prompt.prompt_text;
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

  // Provision prompt tables only when prompt_text was actually provided/updated in the request
  if (promptTextProvided && updatedPromptText) {
    await provisionPromptTables(Number(id), updatedPromptText);
  }

  const rowManagerId = row.manager_user_id || row.user_id;
  const rowCanManage = rowManagerId === userId || isDatabaseOwner(userId);

  const promptObj = {
    ...row,
    prompt_text: rowCanManage ? row.prompt_text : null,
    user_instruction: row.user_instruction || "",
    is_shared: Boolean(row.is_shared),
    canManage: rowCanManage,
  };

  return NextResponse.json({
    prompt: promptObj,
    success: true,
  }, { status: 200 });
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
  const promptIdNum = Number(id);
  await ensureTables();
  const userId = user.id;
  const adminOwner = isDatabaseOwner(userId);

  const prompts = await sql`
    SELECT id, user_id, manager_user_id FROM saved_prompts WHERE id = ${promptIdNum}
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

  const tablePattern = /^prompt_[0-9]+_[a-z0-9_]+$/;
  const droppedTables: string[] = [];
  const collectedPhysicalTables = new Set<string>();

  // 1. Query prompt_tables for prompt_id
  const ptRows = await sql`
    SELECT physical_table FROM prompt_tables WHERE prompt_id = ${promptIdNum}
  `;
  for (const r of ptRows) {
    if (r.physical_table) {
      collectedPhysicalTables.add(String(r.physical_table));
    }
  }

  // 2. Check information_schema.tables for table_name LIKE 'prompt_<id>_%'
  const likePattern = `prompt_${promptIdNum}_%`;
  const infoRows = await sql`
    SELECT table_name FROM information_schema.tables 
    WHERE table_schema = 'public' AND table_name LIKE ${likePattern}
  `;
  for (const r of infoRows) {
    if (r.table_name) {
      collectedPhysicalTables.add(String(r.table_name));
    }
  }

  // 3. Validate and drop each table
  for (const pt of collectedPhysicalTables) {
    if (tablePattern.test(pt)) {
      try {
        const dropSql = `DROP TABLE IF EXISTS public."${pt}" CASCADE;`;
        await sql.query(dropSql);
        droppedTables.push(pt);
      } catch (dropErr) {
        console.error(`[PROMPTS] Error dropping physical table ${pt}:`, dropErr);
      }
    } else {
      console.warn(`[PROMPTS] Skipped dropping table with invalid name format: ${pt}`);
    }
  }

  await sql`
    DELETE FROM saved_prompts WHERE id = ${promptIdNum}
  `;

  console.log(`[PROMPTS] Deleted prompt ${promptIdNum} and dropped tables:`, droppedTables);

  return NextResponse.json({ success: true, droppedTables });
}



