import { NextResponse } from 'next/server';
import { sql, ensureTables } from '@/lib/db';
import { Pool } from '@neondatabase/serverless';
import { auth } from '@/lib/auth/server';
import { streamText, generateText, stepCountIs, tool } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { z } from 'zod';
import { mapTool } from '@/lib/tools/map-tool';
import { chartTool } from '@/lib/tools/chart-tool';
import { createQueryTool } from '@/lib/tools/query-tool';
import { tableHasUserIdInUniqueIndex } from '@/lib/db/table-scope';


if (!process.env.GEMINI_API_KEY && process.env.GEMINI_API) {
  process.env.GEMINI_API_KEY = process.env.GEMINI_API;
}

const google = createGoogleGenerativeAI({
  apiKey: process.env.GEMINI_API_KEY || process.env.GEMINI_API,
});

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function POST(request: Request) {
  console.log('[API/CHAT] POST request received');
  const { data: session } = await auth.getSession();
  const user = session?.user;
  if (!user?.id) {
    console.warn('[API/CHAT] Unauthorized');
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  console.log('[API/CHAT] User authenticated:', user.id);

  await ensureTables();
  const userId = user.id;
  const ADMIN_USER_IDS = (process.env.ADMIN_USER_IDS || '').split(',').map((id) => id.trim()).filter(Boolean);
  const adminOwner = ADMIN_USER_IDS.length > 0 && ADMIN_USER_IDS.includes(userId);

  const usageResult = await sql`
    SELECT request_count FROM daily_usage WHERE user_id = ${userId} AND usage_date = CURRENT_DATE
  `;
  const currentCount = usageResult.length > 0 ? usageResult[0].request_count : 0;
  console.log('[API/CHAT] Daily usage count:', currentCount);

  if (currentCount >= 100) {
    return NextResponse.json(
      { error: 'Daily request limit of 100 requests reached. Resets at 00:00 UTC.' },
      { status: 429 }
    );
  }

  const body = await request.json().catch(() => ({}));
  const { messages, threadId, promptId } = body;
  const activePromptId = body.promptId ?? body.activePromptId ?? null;
  if (!threadId || !messages || !Array.isArray(messages)) {
    return NextResponse.json({ error: 'Invalid request payload' }, { status: 400 });
  }

  console.log('[API/CHAT] scopeMode, activePromptId:', { promptId, activePromptId });

  const latestMessageContent = messages[messages.length - 1]?.content || "";

  // Scope Resolution Rules:
  // - /@prompt\b/i -> scopeMode = "prompt_db" (if active promptId; otherwise fallback to "chat_only")
  // - /@db\b/i -> scopeMode = "all_db"
  // - /@chat\b/i -> scopeMode = "chat_only"
  // - No tag (auto): Default to "chat_only" UNLESS user message explicitly mentions database/stored scope keywords
  //   AND a stored promptId is active -> resolve to "prompt_db".
  
  let scopeMode: "chat_only" | "prompt_db" | "all_db" = "chat_only";

  if (/@db\b/i.test(latestMessageContent)) {
    scopeMode = "all_db";
  } else if (/@prompt\b/i.test(latestMessageContent)) {
    scopeMode = activePromptId ? "prompt_db" : "chat_only";
  } else if (/@chat\b/i.test(latestMessageContent)) {
    scopeMode = "chat_only";
  } else {
    // auto scope
    const hasDbKeywords = /(\bdatabase\b|\bstored\b|\bneon\b|\ball albums\b|\ball tracks\b|\ball rows\b|\bsaved tables?\b)/i.test(latestMessageContent);
    if (hasDbKeywords && activePromptId) {
      scopeMode = "prompt_db";
    } else {
      scopeMode = "chat_only";
    }
  }

  console.log('[API/CHAT] scopeMode:', scopeMode, 'activePromptId:', activePromptId);

  const effectivePromptId = activePromptId ?? promptId;

  let promptTextToCombine: string | null = null;
  let promptTablesInfo: Array<{ logical_name: string; physical_table: string; unique_keys: string[]; headers: string[] }> = [];
  let registeredPromptTables: Array<{ id: number; physical_table: string; unique_keys: string[]; headers: string[] }> = [];
  
  if (effectivePromptId) {
    const promptRecord = await sql`
      SELECT id, user_id, manager_user_id, title, prompt_text, is_shared FROM saved_prompts WHERE id = ${Number(effectivePromptId)}
    `;
    if (promptRecord.length > 0) {
      const p = promptRecord[0] as { user_id?: string; manager_user_id?: string; title?: string; prompt_text?: string; is_shared?: boolean };
      const managerId = p.manager_user_id || p.user_id;
      const allowed = managerId === userId || Boolean(p.is_shared) || adminOwner;
      if (allowed) {
        if (scopeMode === "prompt_db") {
          promptTextToCombine = p.prompt_text || null;
        }
      }
    }

    const ptRecords = await sql`
      SELECT id, logical_name, physical_table, unique_keys, headers 
      FROM prompt_tables 
      WHERE prompt_id = ${Number(effectivePromptId)}
      ORDER BY id ASC
    `;
    promptTablesInfo = ptRecords.map((r) => ({
      logical_name: String(r.logical_name),
      physical_table: String(r.physical_table),
      unique_keys: Array.isArray(r.unique_keys) ? (r.unique_keys as string[]) : [],
      headers: Array.isArray(r.headers) ? (r.headers as string[]) : [],
    }));

    registeredPromptTables = ptRecords.map((r) => ({
      id: Number(r.id),
      physical_table: String(r.physical_table),
      unique_keys: Array.isArray(r.unique_keys) ? (r.unique_keys as string[]) : [],
      headers: Array.isArray(r.headers) ? (r.headers as string[]) : [],
    }));
  }

  if (scopeMode === "prompt_db" && effectivePromptId) {
    try {
      const ptRecords = await sql.query("SELECT logical_name, physical_table FROM prompt_tables WHERE prompt_id = $1 ORDER BY id ASC", [Number(effectivePromptId)]);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const ptRows = (ptRecords as any).rows ?? ptRecords;
      let dbRowsSummary = "";
      for (const pt of Array.isArray(ptRows) ? ptRows : []) {
        const physicalTableName = pt.physical_table;
        if (physicalTableName) {
          try {
            const filterByUser = await tableHasUserIdInUniqueIndex(physicalTableName);
            let exactTotal = 0;
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            let rows: any[] = [];

            if (filterByUser) {
              if (userId) {
                const countRes = await sql.query(`SELECT COUNT(*)::int AS total FROM public."${physicalTableName}" WHERE "user_id" = $1`, [userId]);
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const countRows = (countRes as any).rows ?? countRes;
                exactTotal = Array.isArray(countRows) && countRows[0] ? countRows[0].total : 0;

                const rowRes = await sql.query(`SELECT * FROM public."${physicalTableName}" WHERE "user_id" = $1 ORDER BY id DESC LIMIT 100`, [userId]);
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                rows = (rowRes as any).rows ?? rowRes;
                if (Array.isArray(rows) && rows.length > 0) {
                  dbRowsSummary += `\nTable "${pt.logical_name || physicalTableName}" (Exact Total Rows: ${exactTotal}) (user-scoped by unique index):\n${JSON.stringify(rows)}\n`;
                }
              } else {
                dbRowsSummary += `\nTable "${pt.logical_name || physicalTableName}" (Exact Total Rows: 0) (authentication required for user-scoped table):\n[]\n`;
              }
            } else {
              const countRes = await sql.query(`SELECT COUNT(*)::int AS total FROM public."${physicalTableName}"`, []);
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const countRows = (countRes as any).rows ?? countRes;
              exactTotal = Array.isArray(countRows) && countRows[0] ? countRows[0].total : 0;

              const rowRes = await sql.query(`SELECT * FROM public."${physicalTableName}" LIMIT 100`, []);
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              rows = (rowRes as any).rows ?? rowRes;
              if (Array.isArray(rows) && rows.length > 0) {
                dbRowsSummary += `\nTable "${pt.logical_name || physicalTableName}" (Exact Total Rows: ${exactTotal}) (shared across all users):\n${JSON.stringify(rows)}\n`;
              }
            }
          } catch (e) {
            console.warn(`[API/CHAT] Failed to fetch rows/count for table ${physicalTableName}:`, e);
          }
        }
      }
      if (dbRowsSummary) {
        promptTextToCombine = (promptTextToCombine ? promptTextToCombine + "\n\n" : "") +
          `\n\n### STORED NEON DATABASE ROWS FOR THIS PROMPT (USE THIS DATA DIRECTLY):\n${dbRowsSummary}\n\nCRITICAL (@prompt MODE): Do NOT restrict your answer to the single album discussed earlier in this chat thread. You MUST query/use the Neon database tables listed above across ALL stored albums for this prompt. When sorting or ranking across all rows (like "top 10"), call query_prompt_tables or use the complete rows provided above.\n\n*Note: You DO have access to the user's stored Neon database rows provided above—use them directly to answer questions or call ` + "`render_chart`" + `.*`;
      }
    } catch (err) {
      console.warn('[API/CHAT] Failed to query prompt_tables for context injection:', err);
    }
  } else if (scopeMode === "all_db") {
    try {
      const allPtRecords = await sql.query(
        `SELECT pt.logical_name, pt.physical_table, sp.title AS prompt_title 
         FROM prompt_tables pt 
         JOIN saved_prompts sp ON pt.prompt_id = sp.id 
         WHERE sp.user_id = $1 OR sp.manager_user_id = $1 OR sp.is_shared = TRUE 
         ORDER BY pt.id ASC LIMIT 30`,
        [userId]
      );
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const allPtRows = (allPtRecords as any).rows ?? allPtRecords;
      let allDbSummary = "";
      const rowCountsSummaryList: Array<{ promptTitle: string; logicalName: string; physicalTable: string; total: number }> = [];

      for (const pt of Array.isArray(allPtRows) ? allPtRows : []) {
        const physicalTableName = pt.physical_table;
        if (physicalTableName) {
          try {
            const filterByUser = await tableHasUserIdInUniqueIndex(physicalTableName);
            let exactTotal = 0;
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            let rows: any[] = [];

            if (filterByUser) {
              if (userId) {
                const countRes = await sql.query(`SELECT COUNT(*)::int AS total FROM public."${physicalTableName}" WHERE "user_id" = $1`, [userId]);
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const countRows = (countRes as any).rows ?? countRes;
                exactTotal = Array.isArray(countRows) && countRows[0] ? countRows[0].total : 0;
                rowCountsSummaryList.push({
                  promptTitle: pt.prompt_title,
                  logicalName: pt.logical_name,
                  physicalTable: physicalTableName,
                  total: exactTotal,
                });

                const rowRes = await sql.query(`SELECT * FROM public."${physicalTableName}" WHERE "user_id" = $1 ORDER BY id DESC LIMIT 50`, [userId]);
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                rows = (rowRes as any).rows ?? rowRes;
                if (Array.isArray(rows) && rows.length > 0) {
                  allDbSummary += `\nPrompt "${pt.prompt_title}" - Table "${pt.logical_name}" (Exact Total Rows: ${exactTotal}) (user-scoped by unique index):\n${JSON.stringify(rows)}\n`;
                }
              } else {
                rowCountsSummaryList.push({
                  promptTitle: pt.prompt_title,
                  logicalName: pt.logical_name,
                  physicalTable: physicalTableName,
                  total: 0,
                });
              }
            } else {
              const countRes = await sql.query(`SELECT COUNT(*)::int AS total FROM public."${physicalTableName}"`, []);
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const countRows = (countRes as any).rows ?? countRes;
              exactTotal = Array.isArray(countRows) && countRows[0] ? countRows[0].total : 0;
              rowCountsSummaryList.push({
                promptTitle: pt.prompt_title,
                logicalName: pt.logical_name,
                physicalTable: physicalTableName,
                total: exactTotal,
              });

              const rowRes = await sql.query(`SELECT * FROM public."${physicalTableName}" LIMIT 50`, []);
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              rows = (rowRes as any).rows ?? rowRes;
              if (Array.isArray(rows) && rows.length > 0) {
                allDbSummary += `\nPrompt "${pt.prompt_title}" - Table "${pt.logical_name}" (Exact Total Rows: ${exactTotal}) (shared across all users):\n${JSON.stringify(rows)}\n`;
              }
            }
          } catch (e) {
            console.warn(`[API/CHAT] Failed to fetch rows/count for table ${physicalTableName}:`, e);
          }
        }
      }

      let rowCountsBlock = "";
      if (rowCountsSummaryList.length > 0) {
        rowCountsBlock = "\n### EXACT NEON TABLE ROW COUNTS\n" +
          rowCountsSummaryList.map((r) => `- ${r.promptTitle} | ${r.logicalName} | ${r.physicalTable} | ${r.total} rows`).join("\n") +
          "\n";
      }

      if (allDbSummary || rowCountsBlock) {
        promptTextToCombine = `\n\n${rowCountsBlock}\n### ALL STORED NEON DATABASE ROWS (@db scope):\n${allDbSummary}\n\nCRITICAL: When reporting or charting row counts per table in \`@db\` mode, ALWAYS use the exact \`Exact Total Rows\` figures above—NEVER count the truncated preview rows.\n\n*Note: You have access to all stored Neon database rows across all prompts above—use them directly to answer questions or call \`render_chart\`.*`;
      }
    } catch (err) {
      console.warn('[API/CHAT] Failed to query all prompt_tables for @db context injection:', err);
    }
  } else if (scopeMode === "chat_only" && promptTablesInfo.length > 0 && /chart|graph|plot|trend|visual|compare|comparison|visualize/i.test(latestMessageContent)) {
    for (const pt of promptTablesInfo) {
      try {
        const queryRes = await sql.query(`SELECT * FROM public."${pt.physical_table}" LIMIT 100`, []);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const rows = (queryRes as any).rows ?? queryRes;
        if (Array.isArray(rows) && rows.length > 0) {
          promptTextToCombine = (promptTextToCombine ? promptTextToCombine + "\n\n" : "") +
            `[Data Preview from Table "${pt.logical_name}":\n${JSON.stringify(rows.slice(0, 50))}\n]`;
        }
      } catch (err) {
        console.warn(`[API/CHAT] Failed to preview table ${pt.physical_table} for chart:`, err);
      }
    }
  }

  const existingThread = await sql`
    SELECT id, title FROM threads WHERE id = ${threadId} AND user_id = ${userId}
  `;
  if (existingThread.length === 0) {
    await sql`
      INSERT INTO threads (id, user_id, title) VALUES (${threadId}, ${userId}, 'New Conversation')
    `;
    console.log('[API/CHAT] Created thread:', threadId);
  }

  const latestMessage = messages[messages.length - 1];
  if (latestMessage?.role === 'user') {
    const userMsgId = crypto.randomUUID();
    const userParts = [{ type: 'text', text: latestMessage.content }];
    let activePromptTitleForUser: string | null = null;
    if (promptId) {
      const pRec = await sql`SELECT title FROM saved_prompts WHERE id = ${Number(promptId)}`;
      if (pRec.length > 0) {
        activePromptTitleForUser = pRec[0].title;
      }
    }
    await sql`
      INSERT INTO messages (id, thread_id, role, content, sources, parts, prompt_id, prompt_title) 
      VALUES (${userMsgId}, ${threadId}, 'user', ${latestMessage.content}, ${JSON.stringify([])}, ${JSON.stringify(userParts)}, ${promptId ? Number(promptId) : null}, ${activePromptTitleForUser})
    `;

    const threadRecord = await sql`
      SELECT title FROM threads WHERE id = ${threadId} AND user_id = ${userId}
    `;
    const currentTitle = threadRecord.length > 0 ? threadRecord[0].title : 'New Conversation';
    if (!currentTitle || currentTitle === 'New Conversation') {
      const userPrompt = latestMessage.content;
      let newTitle = typeof userPrompt === 'string' ? userPrompt.slice(0, 40) : 'New Conversation';
      try {
        const { text: generatedText } = await generateText({
          model: google('gemini-3.5-flash-lite'),
          prompt: `Generate a concise 3-to-5 word title (no quotes, no punctuation, no intro) summarizing this user prompt: "${userPrompt}"`,
        });
        if (generatedText && generatedText.trim()) {
          newTitle = generatedText.trim().replace(/['".,\/#!$%\^&\*;:{}=\-_`~()]/g, '').slice(0, 50);
        }
      } catch (err) {
        console.error('[API/CHAT] Failed to generate AI title, falling back:', err);
      }
      await sql`
        UPDATE threads SET title = ${newTitle} WHERE id = ${threadId} AND user_id = ${userId}
      `;
    }
    if (promptId) {
      await sql`
        UPDATE threads SET prompt_id = ${Number(promptId)} WHERE id = ${threadId} AND user_id = ${userId}
      `;
    }
  }

  if (usageResult.length === 0) {
    await sql`
      INSERT INTO daily_usage (user_id, usage_date, request_count) VALUES (${userId}, CURRENT_DATE, 1)
    `;
  } else {
    await sql`
      UPDATE daily_usage SET request_count = request_count + 1 WHERE user_id = ${userId} AND usage_date = CURRENT_DATE
    `;
  }

  const fetchedSources: string[] = [];

  const fetchUrlTool = tool({
    description: 'Fetch text content from a public URL.',
    inputSchema: z.object({ url: z.string().url() }),
    execute: async ({ url }: { url: string }) => {
      try {
        console.log('[API/CHAT/TOOL] Fetching URL:', url);
        const res = await fetch(url, {
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(6000),
        });
        if (!res.ok) return { error: 'Could not fetch URL' };
        const html = await res.text();
        const text = html
          .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, ' ')
          .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 6000);
        fetchedSources.push(url);
        return { url, citedLink: url, content: text };
      } catch (err: unknown) {
        console.error('[API/CHAT/TOOL] Error fetching URL:', err);
        return { error: 'Could not fetch URL' };
      }
    },
  });

  const latestUserContent = latestMessage && typeof latestMessage.content === 'string' ? latestMessage.content : '';
  const isNeonSaveRequest = /save.*neon|create.*table|neon_auth|saved_prompts/i.test(latestUserContent);
  const isUrlFetchRequest = /https?:\/\/[^\s]+/i.test(latestUserContent);
  const useCustomTools = true; // Always enable custom tools (saveTableToNeon & fetchUrl) so prompt table runs can save data reliably!

  console.log('[API/CHAT] Active tools for request:', {
    isNeonSaveRequest,
    isUrlFetchRequest,
    promptTablesCount: promptTablesInfo.length,
    useCustomTools,
  });

  const parseMarkdownTables = (markdown: string): Array<{ headers: string[]; rows: string[][] }> => {
    const tables: Array<{ headers: string[]; rows: string[][] }> = [];
    const lines = markdown.split(/\r?\n/);
    
    let i = 0;
    while (i < lines.length) {
      const line = lines[i].trim();
      // Check if line looks like a table row: starts with | and contains |
      if (line.startsWith('|') && line.endsWith('|') && line.split('|').length >= 3) {
        const headerLine = line;
        const separatorLine = i + 1 < lines.length ? lines[i + 1].trim() : '';
        
        // Validate separator line (e.g. |:---|:---:| or similar containing ---)
        const isSeparator = separatorLine.startsWith('|') && separatorLine.endsWith('|') && /[-:]+/.test(separatorLine);
        
        if (isSeparator) {
          const parseRow = (rowStr: string): string[] => {
            const trimmed = rowStr.trim();
            // Remove leading and trailing |
            const inner = trimmed.substring(1, trimmed.length - 1);
            return inner.split('|').map((cell) => cell.trim());
          };

          const headers = parseRow(headerLine);
          const rows: string[][] = [];
          
          let j = i + 2;
          while (j < lines.length) {
            const dataLine = lines[j].trim();
            if (dataLine.startsWith('|') && dataLine.endsWith('|')) {
              rows.push(parseRow(dataLine));
              j++;
            } else {
              break;
            }
          }

          if (headers.length > 0 && rows.length > 0) {
            tables.push({ headers, rows });
          }
          i = j;
          continue;
        }
      }
      i++;
    }
    return tables;
  };

  const sanitizeIdentifier = (raw: string): string => {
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
  };

  const saveTableToNeonTool = tool({
    description: 'Save structured table data or content to a Neon database table.',
    inputSchema: z.object({
      tableName: z.string(),
      data: z.record(z.string(), z.unknown()),
    }),
    execute: async ({ tableName, data }: { tableName: string; data: Record<string, unknown> }) => {
      try {
        console.log('[API/CHAT/TOOL] Saving to Neon table:', tableName, data);

        let physicalTable = `custom_${sanitizeIdentifier(tableName)}`;
        let uniqueCols = ['id'];

        if (promptTablesInfo.length > 0) {
          const matched = promptTablesInfo.find(
            (pt) =>
              pt.logical_name.toLowerCase() === tableName.toLowerCase() ||
              pt.physical_table.toLowerCase() === tableName.toLowerCase() ||
              sanitizeIdentifier(pt.logical_name) === sanitizeIdentifier(tableName)
          );
          if (matched) {
            physicalTable = matched.physical_table;
            uniqueCols = matched.unique_keys && matched.unique_keys.length > 0 ? matched.unique_keys : ['id'];
          } else {
            // Default to first registered table if any exist
            physicalTable = promptTablesInfo[0].physical_table;
            uniqueCols = promptTablesInfo[0].unique_keys && promptTablesInfo[0].unique_keys.length > 0 ? promptTablesInfo[0].unique_keys : ['id'];
          }
        }

        // Get table columns to filter data
        const colRows = await sql`
          SELECT column_name 
          FROM information_schema.columns 
          WHERE table_schema = 'public' AND table_name = ${physicalTable}
        `;
        const existingCols = new Set(colRows.map((c) => String(c.column_name)));

        if (existingCols.size === 0) {
          // Create fallback table if it doesn't exist
          await sql.unsafe(`CREATE TABLE IF NOT EXISTS "${physicalTable}" (id SERIAL PRIMARY KEY, user_id TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW())`);
        }

        const keysToInsert: string[] = [];
        const valuesToInsert: unknown[] = [];

        for (const [k, v] of Object.entries(data)) {
          const sk = sanitizeIdentifier(k);
          if (existingCols.has(sk)) {
            keysToInsert.push(sk);
            valuesToInsert.push(v !== null && v !== undefined ? String(v) : '');
          }
        }

        if (keysToInsert.length === 0) {
          // Fallback insert if no explicit columns matched
          keysToInsert.push('col_1');
          valuesToInsert.push(String(JSON.stringify(data)));
          await sql.unsafe(`ALTER TABLE "${physicalTable}" ADD COLUMN IF NOT EXISTS "col_1" TEXT`);
        }

        const colListSql = keysToInsert.map((c) => `"${c}"`).join(', ');
        const placeholdersSql = keysToInsert.map((_, i) => `$${i + 2}`).join(', ');

        const safeUniqueCols = uniqueCols.filter((uc) => existingCols.has(uc));
        const conflictClause =
          safeUniqueCols.length > 0
            ? `ON CONFLICT (${safeUniqueCols.map((c) => `"${c}"`).join(', ')}) DO NOTHING`
            : `ON CONFLICT DO NOTHING`;

        const queryText = `INSERT INTO "${physicalTable}" (user_id, ${colListSql}) VALUES ($1, ${placeholdersSql}) ${conflictClause} RETURNING id`;

        const queryParams = [userId, ...valuesToInsert];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const insertRes = (await (sql as any).unsafe(queryText, queryParams)) as Array<unknown>;

        const insertedCount = Array.isArray(insertRes) && insertRes.length > 0 ? 1 : 0;
        const skippedCount = insertedCount === 0 ? 1 : 0;

        console.log(`[API/CHAT/DB] Saving to table ${physicalTable} with unique keys [${uniqueCols.join(', ')}]. Inserted: ${insertedCount}, Skipped: ${skippedCount}`);


        return {
          saved: true,
          table: physicalTable,
          insertedCount,
          skippedCount,
        };
      } catch (err) {
        console.error('[API/CHAT/TOOL] Error saving table to Neon:', err);
        return { error: 'Could not save table data to Neon' };
      }
    },
  });


  const toolsConfig = {
    fetchUrl: fetchUrlTool,
    saveTableToNeon: saveTableToNeonTool,
    render_map: mapTool,
    render_chart: chartTool,
    query_prompt_tables: createQueryTool(userId),
  };




  let systemPrompt = 'You are a helpful AI assistant with live Google Search access enabled for real-time news, weather, and current information. Never claim that you lack internet or live news access. When generating large tables or detailed lists, always provide complete, unabridged rows and details rather than truncating early. When you use the fetchUrl tool to retrieve content from a URL, always synthesize the information and write a clear, thorough, and helpful final text answer to the user. \n\nTOOL SELECTION RULES:\n- Only call render_map when the user explicitly asks for a geographic map, locations, borders, or routes.\n- Only call render_chart when the user explicitly asks for a chart, bar/line/area/pie/radar graph, plot, or numerical data comparison.\n- NEVER call render_map merely because a country or city name appears in a statistical/chart question.\n\nIf saveTableToNeonTool is used, keep tool arguments clean without redundant whitespace.';

  if (promptTablesInfo.length > 0) {
    const tableSpecsText = promptTablesInfo
      .map(
        (pt) =>
          `Table: "${pt.logical_name}" (Physical Table: ${pt.physical_table})\nHeaders: ${JSON.stringify(pt.headers)}\nUnique Keys: ${JSON.stringify(pt.unique_keys)}`
      )
      .join('\n\n');
    systemPrompt += `\n\nRegistered Neon Tables available for this prompt:\n${tableSpecsText}\n\nWhen saving data, call saveTableToNeonTool once per row or item, specifying the tableName and data mapping column keys to values.\n\nIMPORTANT: You must output ALL ${promptTablesInfo.length} requested Markdown tables completely in this single response. Keep narrative text cells concise (under 15 words per cell) so every table finishes cleanly without truncation.`;
  }

  const aiMessages = messages.map((m: { role: string; content: string }, index: number) => {
    if (index === messages.length - 1 && m.role === 'user' && promptTextToCombine) {
      let rawInput = m.content;
      const match = rawInput.match(/^\[Using: [^\]]+\]\n?([\s\S]*)$/);
      if (match) {
        rawInput = match[1].trim();
      }
      let combined = promptTextToCombine;
      if (combined.includes('[INPUT]')) {
        combined = combined.replace('[INPUT]', rawInput);
      } else {
        combined = rawInput ? `${combined}\n\n${rawInput}` : combined;
      }
      return { role: m.role, content: combined };
    }
    return m;
  });

  try {
    console.log('[API/CHAT] Calling streamText with gemini-3.5-flash-lite. Key present:', !!process.env.GEMINI_API_KEY);
    const result = await streamText({
      model: google('gemini-3.5-flash-lite'),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      messages: aiMessages as any,
      system: systemPrompt,
      tools: toolsConfig,

      maxOutputTokens: 16384,
      stopWhen: stepCountIs(3),
      onStepFinish: (step) => {
        const s = step as Record<string, unknown>;
        const tcArr = Array.isArray(s.toolCalls) ? (s.toolCalls as Array<{ toolName?: string }>) : [];
        console.log('[chat] toolCalls:', tcArr.map((t) => t.toolName));
        console.log('[API/CHAT] finish:', {
          finishReason: s.finishReason,
          usage: s.usage,
        });
        console.log('[API/CHAT] stepFinish:', {
          stepType: s.stepType,
          finishReason: s.finishReason,
          toolCalls: tcArr.length,
          toolResults: Array.isArray(s.toolResults) ? s.toolResults.length : undefined,
          textLength: typeof s.text === 'string' ? s.text.length : undefined,
        });
      },
      onError: ({ error }) => {
        console.error('[API/CHAT] streamText onError:', error);
      },
      onFinish: async ({ text, finishReason, usage, steps, toolResults }) => {
        console.log('[API/CHAT] finish:', { finishReason, usage });
        console.log('[API/CHAT] streamText onFinish. Length:', text?.length || 0);

        let appendIncompleteWarning = false;
        const preparedInserts: Array<{ physicalTable: string; quotedCols: string; quotedUniqueCols: string; rows: string[][]; useConflict: boolean }> = [];

        if (registeredPromptTables.length > 0) {
          if (finishReason !== 'stop') {
            appendIncompleteWarning = true;
            console.log('[API/CHAT/DB] Aborted append — incomplete result');
          } else {
            const extractedTables = parseMarkdownTables(text || '');
            console.log('[API/CHAT/DB] Auto-saving markdown tables. Extracted tables count:', extractedTables.length, 'Registered tables count:', registeredPromptTables.length);

            for (let i = 0; i < registeredPromptTables.length; i++) {
              const regTable = registeredPromptTables[i];
              const physicalTable = regTable.physical_table;

              try {
                const colRows = await sql`
                  SELECT column_name 
                  FROM information_schema.columns 
                  WHERE table_schema = 'public' AND table_name = ${physicalTable}
                    AND column_name NOT IN ('id', 'user_id', 'created_at', 'updated_at')
                  ORDER BY ordinal_position ASC
                `;
                const dbColumns = colRows.map((c) => String(c.column_name));

                if (dbColumns.length === 0) {
                  appendIncompleteWarning = true;
                  console.log(`[API/CHAT/DB] Aborted append — incomplete result`);
                  break;
                }

                let matchedTable: { headers: string[]; rows: string[][] } | undefined = undefined;
                let bestMatchScore = 1;

                for (const et of extractedTables) {
                  const sanitizedExtractedHeaders = et.headers.map((h) => sanitizeIdentifier(h));
                  let matchScore = 0;
                  for (const dbCol of dbColumns) {
                    if (sanitizedExtractedHeaders.includes(dbCol)) {
                      matchScore++;
                    }
                  }
                  if (matchScore > bestMatchScore) {
                    bestMatchScore = matchScore;
                    matchedTable = et;
                  }
                }

                if (!matchedTable) {
                  for (const et of extractedTables) {
                    if (et.headers.length === dbColumns.length) {
                      matchedTable = et;
                      break;
                    }
                  }
                }

                if (!matchedTable) {
                  if (extractedTables.length > i) {
                    matchedTable = extractedTables[i];
                  } else if (extractedTables.length > 0) {
                    matchedTable = extractedTables[0];
                  }
                }

                if (!matchedTable || !matchedTable.rows || matchedTable.rows.length === 0) {
                  appendIncompleteWarning = true;
                  console.log(`[API/CHAT/DB] Aborted append — incomplete result`);
                  break;
                }

              const sanitizedExtractedHeaders = matchedTable.headers.map((h) => sanitizeIdentifier(h));
              const uniqueKeys = regTable.unique_keys && regTable.unique_keys.length > 0 ? regTable.unique_keys : ['id'];
              const safeUniqueCols = uniqueKeys.filter((uk) => dbColumns.includes(uk) || uk === 'id');

              const validatedRows: string[][] = [];

              for (const row of matchedTable.rows) {
                const alignedValues = dbColumns.map((dbCol, idx) => {
                  if (row.length === dbColumns.length) {
                    return String(row[idx] ?? '');
                  }
                  const cleanDbCol = dbCol.replace(/^col_/, '');
                  let foundIdx = -1;
                  for (let hIdx = 0; hIdx < sanitizedExtractedHeaders.length; hIdx++) {
                    const cleanHeader = sanitizedExtractedHeaders[hIdx].replace(/^col_/, '');
                    if (cleanHeader === cleanDbCol || cleanHeader.includes(cleanDbCol) || cleanDbCol.includes(cleanHeader)) {
                      foundIdx = hIdx;
                      break;
                    }
                  }
                  if (foundIdx >= 0) {
                    return String(row[foundIdx] ?? '');
                  }
                  if (idx < row.length) {
                    return String(row[idx] ?? '');
                  }
                  return '';
                });

                if (alignedValues.length !== dbColumns.length) {
                  appendIncompleteWarning = true;
                  console.log(`[API/CHAT/DB] Aborted append — incomplete result`);
                  break;
                }

                for (const uk of safeUniqueCols) {
                  const ukIdx = dbColumns.indexOf(uk);
                  if (ukIdx !== -1) {
                    const ukVal = alignedValues[ukIdx]?.trim() || '';
                    if (!ukVal) {
                      appendIncompleteWarning = true;
                      console.log(`[API/CHAT/DB] Aborted append — incomplete result`);
                      break;
                    }
                  }
                }
                if (appendIncompleteWarning) break;

                validatedRows.push(alignedValues);
              }

              if (appendIncompleteWarning || validatedRows.length === 0) {
                appendIncompleteWarning = true;
                break;
              }

              const quotedCols = dbColumns.map((c) => `"${c}"`).join(', ');
              const quotedUniqueCols = safeUniqueCols.map((c) => `"${c}"`).join(', ');
              const useConflict = safeUniqueCols.length > 0 && safeUniqueCols.every((uk) => dbColumns.includes(uk) || uk === 'id');

              preparedInserts.push({
                physicalTable,
                quotedCols,
                quotedUniqueCols,
                rows: validatedRows,
                useConflict,
              });
            } catch (dbErr) {
              console.error('[API/CHAT/DB] Validation error for ' + physicalTable, dbErr);
              appendIncompleteWarning = true;
              break;
            }
          }

          if (appendIncompleteWarning || preparedInserts.length !== registeredPromptTables.length) {
            appendIncompleteWarning = true;
            console.log('[API/CHAT/DB] Aborted append — incomplete result');
          } else {
              const client = await pool.connect();
              try {
                await client.query('BEGIN');

                for (const ins of preparedInserts) {
                  if (ins.useConflict && ins.quotedUniqueCols) {
                    try {
                      await client.query(
                        `DROP INDEX IF EXISTS public."${ins.physicalTable}_sync_uidx"; DROP INDEX IF EXISTS public."${ins.physicalTable}_uidx"; CREATE UNIQUE INDEX IF NOT EXISTS "${ins.physicalTable}_sync_uidx" ON public."${ins.physicalTable}" (${ins.quotedUniqueCols})`
                      );
                    } catch (idxErr) {
                      console.warn(`[API/CHAT/DB] Could not create unique index for ${ins.physicalTable}:`, idxErr);
                    }
                  }

                  const rowValuesList: string[] = [];
                  const params: unknown[] = [userId];
                  let paramIndex = 2;

                  for (const row of ins.rows) {
                    const rowParamPlaceholders: string[] = [];
                    for (const val of row) {
                      rowParamPlaceholders.push(`$${paramIndex}`);
                      params.push(val);
                      paramIndex++;
                    }
                    rowValuesList.push(`($1, ${rowParamPlaceholders.join(', ')})`);
                  }

                  const conflictClause = ins.useConflict && ins.quotedUniqueCols
                    ? `ON CONFLICT (${ins.quotedUniqueCols}) DO NOTHING`
                    : `ON CONFLICT DO NOTHING`;

                  const insertSql = `INSERT INTO public."${ins.physicalTable}" (user_id, ${ins.quotedCols}) VALUES ${rowValuesList.join(', ')} ${conflictClause} RETURNING id`;

                  await client.query(insertSql, params);
                  console.log(`[API/CHAT/DB] Successfully inserted/synced table ${ins.physicalTable} (${ins.rows.length} rows)`);
                }

                await client.query('COMMIT');
              } catch (txErr) {
                await client.query('ROLLBACK');
                console.error('[API/CHAT/DB] Transaction error, rolled back:', txErr);
                appendIncompleteWarning = true;
              } finally {
                client.release();
              }
            }
          }
        }

        let finalContentToSave = text && text.trim().length > 0 ? text : `⚠️ Gemini API Error: No text generated (Finish reason: ${finishReason || 'unknown'})`;
        if (appendIncompleteWarning) {
          finalContentToSave += "\n\n⚠️ *Incomplete prompt output — no data was appended to the database. Please retry.*";
        }

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const parts: Array<any> = [];
        if (text && text.trim().length > 0) {
          parts.push({ type: 'text', text });
        }
        if (steps) {
          for (const step of steps) {
            if (step.toolResults) {
              for (const tr of step.toolResults) {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const trAny = tr as any;
                const resVal = trAny.output ?? trAny.result;
                const argVal = trAny.input ?? trAny.args;
                parts.push({
                  type: `tool-${trAny.toolName}`,
                  toolName: trAny.toolName,
                  output: resVal,
                  args: argVal,
                  toolInvocation: {
                    toolName: trAny.toolName,
                    result: resVal,
                    args: argVal,
                    state: 'result',
                  }
                });
              }
            } else if (step.toolCalls) {
              for (const tc of step.toolCalls) {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const tcAny = tc as any;
                const argVal = tcAny.input ?? tcAny.args;
                parts.push({
                  type: `tool-${tcAny.toolName}`,
                  toolName: tcAny.toolName,
                  input: argVal,
                  toolInvocation: {
                    toolName: tcAny.toolName,
                    args: argVal,
                    state: 'call',
                  }
                });
              }
            }
          }
        }
        if (toolResults) {
          for (const tr of toolResults) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const trAny = tr as any;
            const resVal = trAny.output ?? trAny.result;
            const argVal = trAny.input ?? trAny.args;
            if (!parts.some((p) => p.output === resVal || p.input === argVal)) {
              parts.push({
                type: `tool-${trAny.toolName}`,
                toolName: trAny.toolName,
                output: resVal,
                args: argVal,
                toolInvocation: {
                  toolName: trAny.toolName,
                  result: resVal,
                  args: argVal,
                  state: 'result',
                }
              });
            }
          }
        }

        if (parts.length === 0) {
          parts.push({ type: 'text', text: finalContentToSave });
        }

        let activePromptTitleForMsg: string | null = null;
        if (promptId) {
          const pRec = await sql`SELECT title FROM saved_prompts WHERE id = ${Number(promptId)}`;
          if (pRec.length > 0) {
            activePromptTitleForMsg = pRec[0].title;
          }
        }

        const assistantMsgId = crypto.randomUUID();
        await sql`
          INSERT INTO messages (id, thread_id, role, content, sources, parts, prompt_id, prompt_title) 
          VALUES (${assistantMsgId}, ${threadId}, 'assistant', ${finalContentToSave}, ${JSON.stringify(fetchedSources)}, ${JSON.stringify(parts)}, ${promptId ? Number(promptId) : null}, ${activePromptTitleForMsg})
        `;
      },
    });

    console.log('[API/CHAT] Returning UI message stream response');
    const responseStream = result.toUIMessageStreamResponse();
    return responseStream;
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    console.error('[API/CHAT] Error:', err);
    const assistantMsgId = crypto.randomUUID();
    const errText = `⚠️ Gemini API Error: ${errorMessage}`;
    const errParts = [{ type: 'text', text: errText }];
    await sql`
      INSERT INTO messages (id, thread_id, role, content, sources, parts) VALUES (${assistantMsgId}, ${threadId}, 'assistant', ${errText}, ${JSON.stringify([])}, ${JSON.stringify(errParts)})
    `.catch((dbErr) => console.error('[API/CHAT] Failed to persist error message:', dbErr));

    return new NextResponse(`⚠️ Gemini API Error: ${errorMessage}`, {
      status: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

