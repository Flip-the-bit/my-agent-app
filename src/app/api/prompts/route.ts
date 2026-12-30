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
  const base = raw.toLowerCase().replace(/[\s\-]+/g, "_");
  let cleaned = base.replace(/[^a-z0-9_]/g, "");
  if (!cleaned || /^[0-9]/.test(cleaned)) {
    cleaned = "col_" + cleaned;
  }
  if (!/^[a-z]/.test(cleaned)) {
    cleaned = "t_" + cleaned;
  }
  if (cleaned.length > 50) {
    cleaned = cleaned.substring(0, 50);
  }
  return cleaned;
}

export function hasNeonTableDefinitions(promptText: string): boolean {
  if (!promptText) return false;
  return /Table\s+\d+/i.test(promptText) || /NEON TABLE/i.test(promptText) || /\|\s*[^|]+\s*\|/.test(promptText);
}


export async function provisionPromptTables(promptId: number, promptText: string) {
  if (!promptText || !hasNeonTableDefinitions(promptText)) {
    // Clean up any existing prompt_tables rows if prompt text no longer has NEON table definitions
    await sql`DELETE FROM prompt_tables WHERE prompt_id = ${promptId}`;
    return;
  }

  // Resilient regex matching any line containing Table <N> (optional name) and Unique Key: <key_list>
  const specRegex = /Table\s+\d+(?::\s*`?([a-zA-Z0-9_-]+)`?)?\s*\|\s*Unique\s+Key:\s*([^\n|]+)/gi;
  const tableSpecs: Array<{ logicalName: string; rawKeyList: string }> = [];
  let match;
  while ((match = specRegex.exec(promptText)) !== null) {
    const logicalName = (match[1] || `table_${tableSpecs.length + 1}`).trim();
    const rawKeyList = match[2].trim();
    tableSpecs.push({ logicalName, rawKeyList });
  }

  // Fallback if no specific "Table N: ... | Unique Key: ..." line was matched but markdown tables exist
  if (tableSpecs.length === 0 && /\|\s*[^|]+\s*\|/.test(promptText)) {
    tableSpecs.push({ logicalName: "evaluation_table", rawKeyList: "" });
  }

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

  const provisionedSummary: Array<{ physicalTable: string; columnCount: number }> = [];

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
      const base = safe;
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

    // Split unique keys on + or , and trim backticks/quotes
    const rawKeys = spec.rawKeyList ? spec.rawKeyList.split(/[+,]/) : [];
    const parsedKeys = rawKeys.map((k) => k.replace(/[`'"]/g, "").trim()).filter(Boolean);
    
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

    try {
      const createTableSql = `CREATE TABLE IF NOT EXISTS public."${physicalTable}" (\n  id SERIAL PRIMARY KEY,\n  user_id TEXT NOT NULL,\n  created_at TIMESTAMPTZ DEFAULT NOW(),\n  ${colDefs}\n);`;
      console.log('[PROMPTS] Executing DDL:', createTableSql);
      await sql.query(createTableSql);

      for (const c of safeCols) {
        const addColSql = `ALTER TABLE public."${physicalTable}" ADD COLUMN IF NOT EXISTS "${c}" TEXT;`;
        console.log('[PROMPTS] Executing DDL:', addColSql);
        await sql.query(addColSql);
      }

      await sql.query(`DROP INDEX IF EXISTS public."${physicalTable}_uidx"`);
      await sql.query(`DROP INDEX IF EXISTS public."${physicalTable}_sync_uidx"`);

      const uniqueColsSql = safeUniqueCols.map((c) => `"${c}"`).join(", ");
      const uidxName = `${physicalTable}_uidx`.substring(0, 63);
      const createIndexSql = `CREATE UNIQUE INDEX IF NOT EXISTS "${uidxName}" ON public."${physicalTable}" (${uniqueColsSql});`;
      console.log('[PROMPTS] Executing DDL:', createIndexSql);
      await sql.query(createIndexSql);

      // Verify physical table exists in public schema using information_schema.tables
      const regCheck = await sql`
        SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ${physicalTable}
      `;
      if (!regCheck || regCheck.length === 0) {
        throw new Error(`Physical table public.${physicalTable} failed registration check.`);
      }
      console.log(`[PROMPTS] Verified physical table exists: ${physicalTable}`);

    } catch (err) {
      console.error('[PROMPTS] DDL error:', err);
      throw err;
    }

    await sql`
      INSERT INTO prompt_tables (prompt_id, logical_name, physical_table, headers, unique_keys) 
      VALUES (${promptId}, ${spec.logicalName}, ${physicalTable}, ${JSON.stringify(safeCols)}::jsonb, ${JSON.stringify(safeUniqueCols)}::jsonb)
      ON CONFLICT (prompt_id, logical_name) 
      DO UPDATE SET physical_table = EXCLUDED.physical_table, 
                    headers = EXCLUDED.headers, 
                    unique_keys = EXCLUDED.unique_keys
    `;

    provisionedSummary.push({ physicalTable, columnCount: safeCols.length });
  }

  // Clean up any orphaned prompt_tables entries for this prompt that are no longer in tableSpecs
  const validLogicalNames = tableSpecs.map((s) => s.logicalName);
  if (validLogicalNames.length > 0) {
    await sql`
      DELETE FROM prompt_tables 
      WHERE prompt_id = ${promptId} AND NOT (logical_name = ANY(${validLogicalNames}))
    `;
  }

  console.log(`[PROMPTS] Provisioned tables for prompt ${promptId}:`, provisionedSummary);
}



export async function GET() {
  try {
    const { data: session } = await auth.getSession();
    const user = session?.user;
    if (!user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await ensureTables();
    const userId = user.id;
    const adminOwner = isDatabaseOwner(userId);

    // Fetch prompts owned by user OR shared using sql.query with explicit parameters
    const promptsRes = await sql.query(
      `SELECT id, user_id, manager_user_id, title, prompt_text, user_instruction, is_shared, created_at, updated_at 
       FROM saved_prompts 
       WHERE user_id = $1 OR manager_user_id = $1 OR is_shared = TRUE 
       ORDER BY updated_at DESC`,
      [userId]
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const prompts = (promptsRes as any).rows ?? promptsRes;

    // Deduplicate prompts by id if any overlap
    const seenIds = new Set<number>();
    const uniquePrompts = [];
    for (const row of prompts) {
      if (!seenIds.has(Number(row.id))) {
        seenIds.add(Number(row.id));
        uniquePrompts.push(row);
      }
    }

    // Fetch associated prompt_tables for all returned prompts
    const promptIds = uniquePrompts.map((p) => Number(p.id));
    const promptTablesMap = new Map<number, Array<{ logical_name: string; physical_table: string; unique_keys: unknown; headers: unknown }>>();
    if (promptIds.length > 0) {
      const ptRes = await sql.query(
        `SELECT prompt_id, logical_name, physical_table, unique_keys, headers 
         FROM prompt_tables 
         WHERE prompt_id = ANY($1::int[])`,
        [promptIds]
      );
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const ptRows = (ptRes as any).rows ?? ptRes;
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

    // Check if any prompt has prompt_text containing table definitions / NEON TABLE but 0 entries in prompt_tables, and provision them
    for (const row of uniquePrompts) {
      if (row.prompt_text && (/Table\s+\d+/i.test(row.prompt_text) || /NEON TABLE/i.test(row.prompt_text))) {
        const existingTables = promptTablesMap.get(Number(row.id)) || [];
        if (existingTables.length === 0) {
          await provisionPromptTables(Number(row.id), row.prompt_text);
          // re-fetch for this prompt
          const ptRes2 = await sql.query(
            `SELECT logical_name, physical_table, unique_keys, headers 
             FROM prompt_tables 
             WHERE prompt_id = $1`,
            [Number(row.id)]
          );
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const ptRows2 = (ptRes2 as any).rows ?? ptRes2;
          if (ptRows2.length > 0) {
            promptTablesMap.set(
              Number(row.id),
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              ptRows2.map((r: any) => ({
                logical_name: String(r.logical_name),
                physical_table: String(r.physical_table),
                unique_keys: r.unique_keys,
                headers: r.headers,
              }))
            );
          }
        }
      }
    }

    const mapped = uniquePrompts.map((row) => {
      const managerId = row.manager_user_id || row.user_id;
      const canManage = managerId === userId || adminOwner;
      return {
        id: Number(row.id),
        user_id: row.user_id,
        manager_user_id: managerId,
        title: row.title,
        user_instruction: row.user_instruction || "",
        prompt_text: canManage ? row.prompt_text : null,
        is_shared: Boolean(row.is_shared),
        canManage,
        associatedTables: promptTablesMap.get(Number(row.id)) || [],
        created_at: row.created_at,
        updated_at: row.updated_at,
      };
    });

    return NextResponse.json({ prompts: mapped });
  } catch (err) {
    console.error("[GET /api/prompts]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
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
  const copyTableData = Boolean((body as { copyTableData?: boolean }).copyTableData);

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

    if (copyTableData) {
      const sourceTables = await sql`
        SELECT logical_name, physical_table FROM prompt_tables WHERE prompt_id = ${source.id}
      `;
      const targetTables = await sql`
        SELECT logical_name, physical_table FROM prompt_tables WHERE prompt_id = ${row.id}
      `;
      const targetMap = new Map<string, string>();
      for (const t of targetTables) {
        targetMap.set(String(t.logical_name), String(t.physical_table));
      }

      const tablePattern = /^prompt_[0-9]+_[a-z0-9_]+$/;

      for (const st of sourceTables) {
        const logicalName = String(st.logical_name);
        const sourceTable = String(st.physical_table);
        const targetTable = targetMap.get(logicalName);

        if (!targetTable) continue;

        if (!tablePattern.test(sourceTable) || !tablePattern.test(targetTable)) {
          console.warn(`[PROMPTS] Skipped cloning table data due to invalid physical table name format: ${sourceTable} -> ${targetTable}`);
          continue;
        }

        const infoCheck = await sql`
          SELECT table_name FROM information_schema.tables 
          WHERE table_schema = 'public' AND table_name IN (${sourceTable}, ${targetTable})
        `;
        const foundNames = new Set(infoCheck.map((r) => String(r.table_name)));
        if (!foundNames.has(sourceTable) || !foundNames.has(targetTable)) {
          console.warn(`[PROMPTS] Skipped cloning table data because tables do not exist in information_schema: ${sourceTable} -> ${targetTable}`);
          continue;
        }

        const colsResult = await sql`
          SELECT column_name FROM information_schema.columns 
          WHERE table_schema = 'public' AND table_name = ${sourceTable} 
            AND column_name NOT IN ('id', 'created_at', 'updated_at')
          ORDER BY ordinal_position ASC
        `;
        const columns = colsResult.map((r) => String(r.column_name));
        if (columns.length === 0) continue;

        const quotedCols = columns.map((c) => `"${c}"`).join(", ");

        try {
          const querySql = `INSERT INTO public."${targetTable}" (${quotedCols}) SELECT ${quotedCols} FROM public."${sourceTable}" WHERE user_id = $1 ORDER BY id ASC`;
          await sql.query(querySql, [userId]);
          console.log(`[PROMPTS] Cloned table data from ${sourceTable} to ${targetTable}`);
        } catch (cloneErr) {
          console.error(`[PROMPTS] Error cloning table data from ${sourceTable} to ${targetTable}:`, cloneErr);
        }
      }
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
