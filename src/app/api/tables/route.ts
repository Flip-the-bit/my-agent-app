import { NextResponse } from 'next/server';
import { sql, ensureTables } from '@/lib/db';
import { auth } from '@/lib/auth/server';

export async function GET() {
  const { data: session } = await auth.getSession();
  const user = session?.user;
  if (!user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  await ensureTables();
  const userId = user.id;

  // Query prompt_tables joined with saved_prompts
  const ptRecords = await sql`
    SELECT 
      pt.id AS table_id,
      pt.prompt_id,
      pt.logical_name,
      pt.physical_table,
      pt.headers,
      pt.unique_keys,
      sp.title AS prompt_title
    FROM prompt_tables pt
    JOIN saved_prompts sp ON pt.prompt_id = sp.id
    ORDER BY pt.created_at DESC
  `;

  // Also query any legacy custom_% tables or tables matching prompt_%
  const dbTables = await sql`
    SELECT table_name 
    FROM information_schema.tables 
    WHERE table_schema = 'public' 
      AND (table_name LIKE 'prompt_%' OR table_name LIKE 'custom_%')
      AND table_name != 'prompt_tables'
  `;

  const physicalTableMap = new Map<string, { prompt_title: string; logical_name: string; physical_table: string; headers: string[]; unique_keys: string[] }>();

  for (const r of ptRecords) {
    physicalTableMap.set(String(r.physical_table), {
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
        headers: ['id', 'user_id', 'created_at'],
        unique_keys: ['id'],
      });
    }
  }

  const results = [];
  for (const [, meta] of physicalTableMap) {
    try {
      // Fetch columns of physical table to ensure we select existing columns
      const colRows = await sql`
        SELECT column_name 
        FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = ${meta.physical_table}
      `;
      let cols = colRows.map((c) => String(c.column_name));
      if (cols.length === 0) {
        cols = meta.headers.length > 0 ? meta.headers : ['id', 'user_id', 'created_at'];
      }

      let rows: Record<string, unknown>[] = [];
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const queryResult = await (sql as any).unsafe(`
          SELECT * FROM public."${meta.physical_table}" WHERE user_id = $1 ORDER BY id ASC
        `, [userId]);
        rows = Array.isArray(queryResult) ? queryResult : [];
      } catch {
        // Table might not issue query successfully
        rows = [];
      }

      results.push({
        ...meta,
        columns: cols,
        rows,
      });
    } catch (err) {
      console.error(`Failed to fetch rows for table ${meta.physical_table}:`, err);
      results.push({
        ...meta,
        columns: meta.headers.length > 0 ? meta.headers : ['id', 'user_id', 'created_at'],
        rows: [],
      });
    }
  }

  return NextResponse.json({ tables: results });
}

