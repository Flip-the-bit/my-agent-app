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

export function sanitizeIdentifier(raw: string): string {
  let cleaned = raw.toLowerCase().replace(/[\s\-]+/g, "_");
  cleaned = cleaned.replace(/[^a-z0-9_]/g, "");
  if (!/^[a-z]/.test(cleaned)) {
    cleaned = "t_" + cleaned;
  }
  if (!cleaned) {
    cleaned = "t_table";
  }
  if (cleaned.length > 50) {
    cleaned = cleaned.substring(0, 50);
  }
  return cleaned;
}

export async function provisionPromptTables(promptId: number, promptText: string) {
  if (!promptText) return;

  const specRegex = /Table\s+\d+:\s*`([^`]+)`\s*\|\s*Unique\s+Key:\s*(.+)/gi;
  const tableSpecs: Array<{ logicalName: string; rawKeyList: string }> = [];
  let match;
  while ((match = specRegex.exec(promptText)) !== null) {
    tableSpecs.push({
      logicalName: match[1].trim(),
      rawKeyList: match[2].trim(),
    });
  }

  if (tableSpecs.length === 0) return;

  const lines = promptText.split(/\r?\n/);
  const markdownTables: Array<string[]> = [];
  
  for (let i = 0; i < lines.length - 1; i++) {
    const line = lines[i].trim();
    const nextLine = lines[i + 1].trim();
    if (line.startsWith("|") && line.endsWith("|") && nextLine.startsWith("|") && nextLine.includes("---")) {
      const cells = line
        .split("|")
        .slice(1, -1)
        .map((c) => c.trim())
        .filter(Boolean);
      if (cells.length > 0) {
        markdownTables.push(cells);
      }
    }
  }

  for (let idx = 0; idx < tableSpecs.length; idx++) {
    const spec = tableSpecs[idx];
    const rawHeaders = markdownTables[idx] || (markdownTables.length > 0 ? markdownTables[0] : ["column1"]);

    const seenCols = new Set<string>();
    const safeCols: string[] = [];
    for (const h of rawHeaders) {
      let safe = sanitizeIdentifier(h);
      if (!safe || safe === "id" || safe === "user_id" || safe === "created_at") {
        safe = "col_" + safe;
      }
      let base = safe;
      let counter = 1;
      while (seenCols.has(safe)) {
        safe = `${base}_${counter}`;
        counter++;
      }
      seenCols.add(safe);
      safeCols.push(safe);
    }

    if (safeCols.length === 0) {
      safeCols.push("col_1");
    }

    const keyMatches = spec.rawKeyList.match(/`([^`]+)`/g) || [];
    const parsedKeys = keyMatches.map((k) => k.replace(/`/g, "").trim());
    
    const safeUniqueCols: string[] = [];
    for (const pk of parsedKeys) {
      const sPk = sanitizeIdentifier(pk);
      const found = safeCols.find((sc, i) => sc === sPk || sanitizeIdentifier(rawHeaders[i] || "") === sPk);
      if (found && !safeUniqueCols.includes(found)) {
        safeUniqueCols.push(found);
      }
    }

    if (safeUniqueCols.length === 0) {
      safeUniqueCols.push(safeCols[0]);
    }

    const physicalTable = `prompt_${promptId}_${sanitizeIdentifier(spec.logicalName)}`;
    const colDefs = safeCols.map((c) => `"${c}" TEXT`).join(", ");

    await sql.unsafe(`
      CREATE TABLE IF NOT EXISTS "${physicalTable}" (
        id SERIAL PRIMARY KEY,
        user_id TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        ${colDefs}
      )
    `);

    for (const c of safeCols) {
      await sql.unsafe(`ALTER TABLE "${physicalTable}" ADD COLUMN IF NOT EXISTS "${c}" TEXT`);
    }

    const uniqueColsSql = safeUniqueCols.map((c) => `"${c}"`).join(", ");
    const uidxName = `${physicalTable}_uidx`.substring(0, 63);
    await sql.unsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "${uidxName}" ON "${physicalTable}" (user_id, ${uniqueColsSql})
    `);

    await sql`
      INSERT INTO prompt_tables (prompt_id, logical_name, physical_table, headers, unique_keys) 
      VALUES (${promptId}, ${spec.logicalName}, ${physicalTable}, ${JSON.stringify(safeCols)}::jsonb, ${JSON.stringify(safeUniqueCols)}::jsonb)
      ON CONFLICT (prompt_id, logical_name) 
      DO UPDATE SET physical_table = EXCLUDED.physical_table, 
                    headers = EXCLUDED.headers, 
                    unique_keys = EXCLUDED.unique_keys
    `;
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

  // Fetch associated prompt_tables for all returned prompts
  const promptIds = uniquePrompts.map((p) => p.id);
  let promptTablesMap = new Map<number, Array<{ logical_name: string; physical_table: string; unique_keys: any; headers: any }>>();
  if (promptIds.length > 0) {
    const ptRows = await sql`
      SELECT prompt_id, logical_name, physical_table, unique_keys, headers 
      FROM prompt_tables 
      WHERE prompt_id = ANY(${promptIds})
    `;
    for (const r of ptRows) {
      const pid = Number(r.prompt_id);
      if (!promptTablesMap.has(pid)) {
        promptTablesMap.set(pid, []);
      }
      promptTablesMap.get(pid)!.push({
        logical_name: r.logical_name,
        physical_table: r.physical_table,
        unique_keys: r.unique_keys,
        headers: r.headers,
      });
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
      associatedTables: promptTablesMap.get(row.id) || [],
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
    if (row.prompt_text) {
      await provisionPromptTables(row.id, row.prompt_text);
    }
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
  await provisionPromptTables(row.id, promptText);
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
