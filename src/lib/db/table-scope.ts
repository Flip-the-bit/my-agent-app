import { sql } from "@/lib/db";

export async function tableHasUserIdInIndex(physicalTableName: string): Promise<boolean> {
  try {
    const res = await sql.query(
      `SELECT EXISTS (
        SELECT 1
        FROM pg_index i
        JOIN pg_class t ON t.oid = i.indrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
        JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(i.indkey)
        WHERE n.nspname = 'public'
          AND t.relname = $1
          AND LOWER(a.attname) = 'user_id'
      ) AS has_user_scope`,
      [physicalTableName]
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rows = (res as any).rows ?? res;
    return Boolean(rows[0]?.has_user_scope);
  } catch (err) {
    console.error("Error checking tableHasUserIdInIndex:", err);
    return false;
  }
}

export async function tableHasUserIdInUniqueIndex(physicalTableName: string): Promise<boolean> {
  return tableHasUserIdInIndex(physicalTableName);
}

