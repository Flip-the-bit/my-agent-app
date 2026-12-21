import { NextResponse } from "next/server";
import { sql, ensureTables } from "@/lib/db";
import { auth } from "@/lib/auth/server";

const ADMIN_USER_IDS = (process.env.ADMIN_USER_IDS || "").split(",").map((id) => id.trim()).filter(Boolean);

function isDatabaseOwner(userId: string): boolean {
  if (ADMIN_USER_IDS.length === 0) return false;
  return ADMIN_USER_IDS.includes(userId);
}

function stripCopySuffix(title: string): string {
  // Strips trailing ' (Copy)', ' (Copy 2)', ' (Copy 3)', etc.
  return title.replace(/\s*\(Copy(\s+\d+)?\)\s*$/, "").trim();
}

async function generateUniqueTitle(userId: string, baseTitle: string): Promise<string> {
  const cleaned = stripCopySuffix(baseTitle);
  // Find all titles starting with cleaned + " (Copy"
  const existing = await sql`
    SELECT title FROM saved_prompts 
    WHERE user_id = ${userId} AND (title = ${cleaned + " (Copy)"} OR title LIKE ${cleaned + " (Copy %)"})
  `;
  const existingTitles = new Set(existing.map((r) => String((r as { title?: string }).title || "")));

  let candidate = `${cleaned} (Copy)`;
  if (!existingTitles.has(candidate)) {
    return candidate;
  }
  let counter = 2;
  while (true) {
    candidate = `${cleaned} (Copy ${counter})`;
    if (!existingTitles.has(candidate)) {
      return candidate;
    }
    counter++;
  }
}

export async function GET() {
  const { data: session } = await auth.getSession();
  const user = session?.user;
  if (!user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await ensureTables();
  const userId = user.id;
  const adminOwner = isDatabaseOwner(userId);

  // Fetch prompts owned by user OR shared
  const prompts = await sql`
    SELECT id, user_id, manager_user_id, title, prompt_text, user_instruction, is_shared, created_at, updated_at 
    FROM saved_prompts 
    WHERE user_id = ${userId} OR manager_user_id = ${userId} OR is_shared = TRUE
    ORDER BY updated_at DESC
  `;

  // Deduplicate prompts by id if any overlap
  const seenIds = new Set<number>();
  const uniquePrompts = [];
  for (const row of prompts) {
    if (!seenIds.has(row.id)) {
      seenIds.add(row.id);
      uniquePrompts.push(row);
    }
  }

  const mapped = uniquePrompts.map((row) => {
    const managerId = row.manager_user_id || row.user_id;
    const canManage = managerId === userId || adminOwner;
    return {
      id: row.id,
      user_id: row.user_id,
      manager_user_id: managerId,
      title: row.title,
      user_instruction: row.user_instruction || "",
      prompt_text: canManage ? row.prompt_text : null,
      is_shared: Boolean(row.is_shared),
      canManage,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  });

  return NextResponse.json({ prompts: mapped });
}

export async function POST(request: Request) {
  const { data: session } = await auth.getSession();
  const user = session?.user;
  if (!user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await ensureTables();
  const userId = user.id;
  const adminOwner = isDatabaseOwner(userId);
  const body = await request.json().catch(() => ({}));
  const duplicateFromId = (body as { duplicateFromId?: number | string }).duplicateFromId;

  if (duplicateFromId) {
    const sourcePrompt = await sql`
      SELECT id, user_id, manager_user_id, title, prompt_text, user_instruction, is_shared FROM saved_prompts WHERE id = ${Number(duplicateFromId)}
    `;
    if (sourcePrompt.length === 0) {
      return NextResponse.json({ error: "Source prompt not found" }, { status: 404 });
    }
    const source = sourcePrompt[0];
    const sourceManagerId = source.manager_user_id || source.user_id;
    const canManageSource = sourceManagerId === userId || adminOwner;
    if (!canManageSource) {
      return NextResponse.json({ error: "Forbidden: You cannot copy this prompt" }, { status: 403 });
    }

    const newTitle = await generateUniqueTitle(userId, source.title);
    const result = await sql`
      INSERT INTO saved_prompts (user_id, manager_user_id, title, prompt_text, user_instruction, is_shared) 
      VALUES (${userId}, ${userId}, ${newTitle}, ${source.prompt_text}, ${source.user_instruction || ""}, FALSE) 
      RETURNING id, user_id, manager_user_id, title, prompt_text, user_instruction, is_shared, created_at, updated_at
    `;
    const row = result[0];
    const managerId = row.manager_user_id || row.user_id;
    const canManage = managerId === userId || isDatabaseOwner(userId);
    return NextResponse.json(
      {
        ...row,
        prompt_text: canManage ? row.prompt_text : null,
        user_instruction: row.user_instruction || "",
        is_shared: Boolean(row.is_shared),
        canManage,
      },
      { status: 201 }
    );
  }

  const title = (body as { title?: string }).title?.trim();
  const promptText = (body as { prompt_text?: string }).prompt_text?.trim();
  const userInstruction = (body as { user_instruction?: string }).user_instruction?.trim() || "";

  if (!title || !promptText) {
    return NextResponse.json({ error: "Title and prompt_text are required" }, { status: 400 });
  }

  const result = await sql`
    INSERT INTO saved_prompts (user_id, manager_user_id, title, prompt_text, user_instruction, is_shared) 
    VALUES (${userId}, ${userId}, ${title}, ${promptText}, ${userInstruction}, FALSE) 
    RETURNING id, user_id, manager_user_id, title, prompt_text, user_instruction, is_shared, created_at, updated_at
  `;
  const row = result[0];
  const managerId = row.manager_user_id || row.user_id;
  const canManage = managerId === userId || isDatabaseOwner(userId);

  return NextResponse.json(
    {
      ...row,
      prompt_text: canManage ? row.prompt_text : null,
      user_instruction: row.user_instruction || "",
      is_shared: Boolean(row.is_shared),
      canManage,
    },
    { status: 201 }
  );
}
