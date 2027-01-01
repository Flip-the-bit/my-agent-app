import { NextResponse } from 'next/server';
import { sql, ensureTables } from '@/lib/db';
import { auth } from '@/lib/auth/server';
import { tableHasUserIdInIndex } from '@/lib/db/table-scope';

function isDatabaseOwner(userId: string): boolean {
  const ADMIN_USER_IDS = (process.env.ADMIN_USER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (ADMIN_USER_IDS.includes(userId)) {
    return true;
  }
  return false;
}

async function canManageTable(tableName: string, userId: string): Promise<boolean> {
  if (isDatabaseOwner(userId)) {
    return true;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await (sql as any).query(
      `SELECT sp.manager_user_id, sp.user_id FROM prompt_tables pt JOIN saved_prompts sp ON pt.prompt_id = sp.id WHERE pt.physical_table = $1`,
      [tableName]
    );
    const rows = Array.isArray(res) ? res : (res?.rows ?? []);
    if (rows.length > 0) {
      const r = rows[0];
      const managerId = r.manager_user_id || r.user_id;
      return managerId === userId;
    }
    return true;
  } catch (err) {
    console.error('canManageTable error:', err);
    return false;
  }
}

export async function POST(request: Request) {
  const { data: session } = await auth.getSession();
  const user = session?.user;
  if (!user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  await ensureTables();
  const userId = user.id;

  const body = await request.json().catch(() => ({}));
  const { table, values } = body;

  if (!table || typeof table !== 'string' || !values || typeof values !== 'object') {
    return NextResponse.json({ error: 'Invalid request payload (table and values required)' }, { status: 400 });
  }

  const tableRegex = /^(prompt_[0-9]+_|custom_)[a-z0-9_]+$/;
  if (!tableRegex.test(table)) {
    return NextResponse.json({ error: 'Invalid table name format' }, { status: 400 });
  }

  const allowed = await canManageTable(table, userId);
  if (!allowed) {
    return NextResponse.json({ error: 'Forbidden: Only the prompt manager or database owner can insert rows into this table' }, { status: 403 });
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const colRes = await (sql as any).query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name NOT IN ('id', 'user_id', 'created_at', 'updated_at') ORDER BY ordinal_position`,
      [table]
    );
    const colRows = Array.isArray(colRes) ? colRes : (colRes?.rows ?? []);
    const dbColumns = colRows.map((c: Record<string, unknown>) => String(c.column_name));

    const validCols = Object.keys(values).filter((col) => dbColumns.includes(col));
    if (validCols.length === 0) {
      return NextResponse.json({ error: 'No valid columns provided for insertion' }, { status: 400 });
    }

    const quotedCols = validCols.map((col) => `"${col}"`).join(', ');
    const params: unknown[] = [userId];
    const placeholders: string[] = [];

    validCols.forEach((col, idx) => {
      placeholders.push(`$${idx + 2}`);
      const val = values[col];
      params.push(val !== null && val !== undefined ? String(val) : '');
    });

    const insertSql = `INSERT INTO public."${table}" (user_id, ${quotedCols}) VALUES ($1, ${placeholders.join(', ')}) RETURNING id`;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const insertRes = await (sql as any).query(insertSql, params);
    const insertedRows = Array.isArray(insertRes) ? insertRes : (insertRes?.rows ?? []);

    return NextResponse.json({ success: true, insertedRow: insertedRows[0] || null });
  } catch (err: unknown) {
    console.error('[API/TABLES POST] Error inserting row:', err);
    const pgErr = err as { code?: string };
    if (pgErr?.code === '23505') {
      return NextResponse.json({ error: 'A row with this unique key already exists.' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Failed to insert row' }, { status: 500 });
  }
}

export async function GET(request: Request) {
  const { data: session } = await auth.getSession();
  const user = session?.user;
  if (!user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  await ensureTables();
  const userId = user.id;

  const urlObj = new URL(request.url);
  const promptIdParam = urlObj.searchParams.get('promptId');
  const targetPromptId = promptIdParam ? Number(promptIdParam) : null;

  // Query prompt_tables joined with saved_prompts for accessible prompts (shared OR manager OR admin owner)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ptRes = await (sql as any).query(`
    SELECT 
      pt.id AS table_id,
      pt.prompt_id,
      pt.logical_name,
      pt.physical_table,
      pt.headers,
      pt.unique_keys,
      sp.title AS prompt_title,
      sp.is_shared,
      sp.manager_user_id,
      sp.user_id AS prompt_owner_id
    FROM prompt_tables pt
    JOIN saved_prompts sp ON pt.prompt_id = sp.id
    WHERE (sp.is_shared = TRUE OR sp.manager_user_id = $1 OR sp.user_id = $1 ${isDatabaseOwner(userId) ? 'OR 1=1' : ''})
    ${targetPromptId ? 'AND pt.prompt_id = $2' : ''}
    ORDER BY pt.created_at DESC
  `, targetPromptId ? [userId, targetPromptId] : [userId]);
  const ptRecords = Array.isArray(ptRes) ? ptRes : (ptRes?.rows ?? []);

  // Also query any legacy custom_% tables or tables matching prompt_% if no targetPromptId
  let dbTables: Array<Record<string, unknown>> = [];
  if (!targetPromptId) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const dbRes = await (sql as any).query(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' 
        AND (table_name LIKE 'prompt_%' OR table_name LIKE 'custom_%')
        AND table_name != 'prompt_tables'
    `);
    dbTables = Array.isArray(dbRes) ? dbRes : (dbRes?.rows ?? []);
  }

  const physicalTableMap = new Map<string, { prompt_id?: number; prompt_title: string; logical_name: string; physical_table: string; headers: string[]; unique_keys: string[] }>();

  for (const r of ptRecords) {
    physicalTableMap.set(String(r.physical_table), {
      prompt_id: Number(r.prompt_id),
      prompt_title: String(r.prompt_title || 'Prompt # ' + r.prompt_id),
      logical_name: String(r.logical_name),
      physical_table: String(r.physical_table),
      headers: Array.isArray(r.headers) ? r.headers.map(String) : [],
      unique_keys: Array.isArray(r.unique_keys) ? r.unique_keys.map(String) : [],
    });
  }

  for (const t of dbTables) {
    const tName = String(t.table_name);
    if (!physicalTableMap.has(tName)) {
      physicalTableMap.set(tName, {
        prompt_title: tName.startsWith('custom_') ? 'Custom Tables' : 'Unlinked Prompt Tables',
        logical_name: tName,
        physical_table: tName,
        headers: [],
        unique_keys: ['id'],
      });
    }
  }

  const results = [];
  for (const [, meta] of physicalTableMap) {
    try {
      // Fetch columns of physical table to ensure we select existing columns
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const colRes = await (sql as any).query(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
        [meta.physical_table]
      );
      const colRows = Array.isArray(colRes) ? colRes : (colRes?.rows ?? []);
      const dbColumns = colRows.map((c: Record<string, unknown>) => String(c.column_name));

      let rows: Record<string, unknown>[] = [];
      try {
        const isCustomTable = meta.physical_table.startsWith('custom_');
        const filterByUser = await tableHasUserIdInIndex(meta.physical_table);
        let queryResult;
        if (isCustomTable || filterByUser) {
          if (!userId) {
            return NextResponse.json({ error: 'Unauthorized: User ID required for user-scoped table view' }, { status: 401 });
          }
          queryResult = await sql.query(
            `SELECT * FROM public."${meta.physical_table}" WHERE "user_id" = $1 ORDER BY id ASC`,
            [userId]
          );
        } else {
          queryResult = await sql.query(
            `SELECT * FROM public."${meta.physical_table}" ORDER BY id ASC`,
            []
          );
        }
        rows = Array.isArray(queryResult) ? queryResult : ((queryResult as { rows?: Record<string, unknown>[] }).rows ?? []);
      } catch {
        // Table might not issue query successfully
        rows = [];
      }

      // Determine columns based on rule 2:
      // Object.keys(rows[0] || {}).filter(k => !['id', 'user_id', 'created_at', 'updated_at'].includes(k)), or queried from information_schema.columns via sql.query when rows.length === 0
      let dataColumns: string[] = [];
      if (rows.length > 0) {
        dataColumns = Object.keys(rows[0] || {}).filter(
          (k) => !['id', 'user_id', 'created_at', 'updated_at'].includes(k)
        );
      } else {
        dataColumns = dbColumns.filter(
          (k: string) => !['id', 'user_id', 'created_at', 'updated_at'].includes(k)
        );
      }
      if (dataColumns.length === 0) {
        dataColumns = dbColumns.length > 0 ? dbColumns : meta.headers;
      }

      // Map headers: the human-readable column headers from prompt_tables.headers aligned 1-to-1 with columns
      // If meta.headers has length matching dataColumns, use them; otherwise fallback or map index by index
      const headers = dataColumns.map((col, idx) => {
        if (meta.headers && meta.headers[idx]) {
          return meta.headers[idx];
        }
        // Format column name nicely if no explicit header
        return col.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase());
      });

      console.log(`[API/TABLES] Loaded: physicalTable=${meta.physical_table}, rows.length=${rows.length}`);

      const canManage = await canManageTable(meta.physical_table, userId);

      results.push({
        ...meta,
        columns: dataColumns,
        headers,
        rows,
        canManage,
      });
    } catch (err) {
      console.error(`Failed to fetch rows for table ${meta.physical_table}:`, err);
      results.push({
        ...meta,
        columns: [],
        headers: meta.headers,
        rows: [],
        canManage: false,
      });
    }
  }

  return NextResponse.json({ tables: results });
}

export async function PATCH(request: Request) {
  const { data: session } = await auth.getSession();
  const user = session?.user;
  if (!user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  await ensureTables();
  const userId = user.id;

  const body = await request.json().catch(() => ({}));
  const { table, rowId, updates } = body;

  if (!table || rowId === undefined || !updates || typeof updates !== 'object') {
    return NextResponse.json({ error: 'Invalid request payload (table, rowId, updates required)' }, { status: 400 });
  }

  const allowed = await canManageTable(table, userId);
  if (!allowed) {
    return NextResponse.json({ error: 'Forbidden: Only the prompt manager or database owner can edit this table' }, { status: 403 });
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const colRes = await (sql as any).query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
      [table]
    );
    const colRows = Array.isArray(colRes) ? colRes : (colRes?.rows ?? []);
    const validCols = new Set(colRows.map((c: Record<string, unknown>) => String(c.column_name)));

    const setClauses: string[] = [];
    const params: unknown[] = [rowId];
    let pIdx = 2;

    for (const [col, val] of Object.entries(updates)) {
      if (validCols.has(col) && !['id', 'user_id', 'created_at', 'updated_at'].includes(col)) {
        setClauses.push(`"${col}" = $${pIdx}`);
        params.push(val !== null && val !== undefined ? String(val) : '');
        pIdx++;
      }
    }

    if (setClauses.length === 0) {
      return NextResponse.json({ error: 'No valid columns to update' }, { status: 400 });
    }

    const updateSql = `UPDATE public."${table}" SET ${setClauses.join(', ')} WHERE id = $1 RETURNING *`;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const updateRes = await (sql as any).query(updateSql, params);
    const updatedRows = Array.isArray(updateRes) ? updateRes : (updateRes?.rows ?? []);

    return NextResponse.json({ success: true, updatedRow: updatedRows[0] || null });
  } catch (err) {
    console.error('[API/TABLES PATCH] Error updating row:', err);
    return NextResponse.json({ error: 'Failed to update row' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const { data: session } = await auth.getSession();
  const user = session?.user;
  if (!user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  await ensureTables();
  const userId = user.id;

  const urlObj = new URL(request.url);
  const promptIdParam = urlObj.searchParams.get('promptId');
  const promptId = promptIdParam ? Number(promptIdParam) : null;
  const tableParam = urlObj.searchParams.get('table');
  const rowIdParam = urlObj.searchParams.get('rowId');

  const ADMIN_USER_IDS = (process.env.ADMIN_USER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const isOwner = ADMIN_USER_IDS.includes(userId);

  // Single-row deletion
  if (tableParam && rowIdParam) {
    const allowed = await canManageTable(tableParam, userId);
    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden: Only the prompt manager or database owner can delete rows from this table' }, { status: 403 });
    }

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (sql as any).query(
        `DELETE FROM public."${tableParam}" WHERE id = $1`,
        [Number(rowIdParam)]
      );
      return NextResponse.json({ success: true, deletedRowId: Number(rowIdParam) });
    } catch (err) {
      console.error('[API/TABLES DELETE] Error deleting row:', err);
      return NextResponse.json({ error: 'Failed to delete row' }, { status: 500 });
    }
  }

  // Clear All Tables for promptId
  if (!promptId) {
    return NextResponse.json({ error: 'promptId or (table and rowId) is required' }, { status: 400 });
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const promptRes = await (sql as any).query(
      `SELECT manager_user_id, user_id FROM saved_prompts WHERE id = $1`,
      [promptId]
    );
    const promptRows = Array.isArray(promptRes) ? promptRes : (promptRes?.rows ?? []);
    if (promptRows.length === 0) {
      return NextResponse.json({ error: 'Prompt not found' }, { status: 404 });
    }
    const p = promptRows[0];
    const managerId = p.manager_user_id || p.user_id;
    if (!isOwner && managerId !== userId) {
      return NextResponse.json({ error: 'Forbidden: Only the prompt manager or database owner can clear tables for this prompt' }, { status: 403 });
    }
  } catch (err) {
    console.error('[API/TABLES DELETE] Prompt auth check error:', err);
    return NextResponse.json({ error: 'Authorization check failed' }, { status: 500 });
  }

  // Query physical_table from prompt_tables
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ptRes = await (sql as any).query(
    `SELECT physical_table FROM prompt_tables WHERE prompt_id = $1`,
    [promptId]
  );
  const tables = Array.isArray(ptRes) ? ptRes : (ptRes?.rows ?? []);

  const tablePattern = /^prompt_[0-9]+_[a-z0-9_]+$/;
  let clearedCount = 0;

  for (const t of tables) {
    const physicalTable = String(t.physical_table);
    if (tablePattern.test(physicalTable)) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (sql as any).query(
          `DELETE FROM public."${physicalTable}" WHERE user_id = $1`,
          [userId]
        );
        clearedCount++;
      } catch (err) {
        console.error(`[API/TABLES] Error clearing table ${physicalTable}:`, err);
      }
    } else {
      console.warn(`[API/TABLES] Skipped clearing table due to invalid name format: ${physicalTable}`);
    }
  }

  console.log(`[API/TABLES] Cleared all tables for prompt ${promptId}`);
  return NextResponse.json({ success: true, clearedCount });
}



