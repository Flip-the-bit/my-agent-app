import { tool } from "ai";
import { z } from "zod";
import { sql } from "@/lib/db";
import { tableHasUserIdInUniqueIndex } from "@/lib/db/table-scope";

export function createQueryTool(userId: string | null) {
  return tool({
    description: "Execute a validated read-only SQL SELECT query against accessible database tables.",
    inputSchema: z.object({
      query: z.string().describe("Read-only SQL SELECT query to execute"),
    }),
    execute: async ({ query }) => {
      const trimmed = query.trim();
      if (!/^SELECT\b/i.test(trimmed)) {
        throw new Error("Only read-only SELECT queries are allowed.");
      }

      // Extract every referenced prompt_<id>_<name> or custom_ table name in the SQL query
      // Match table names like prompt_123_table or custom_table
      const tableRegex = /\b(prompt_\d+_[a-z0-9_]+|custom_[a-z0-9_]+)\b/gi;
      const matches = Array.from(trimmed.matchAll(tableRegex));
      const referencedTables = Array.from(new Set(matches.map((m) => m[1])));

      let modifiedQuery = trimmed;
      const queryParams: unknown[] = [];
      let paramIndex = 1;

      for (const tableName of referencedTables) {
        const hasScope = await tableHasUserIdInUniqueIndex(tableName);
        if (hasScope) {
          if (!userId) {
            throw new Error(`Unauthorized: User ID required to query table "${tableName}" which enforces user uniqueness.`);
          }
          // Rewrite table reference in the query to a user-filtered subquery
          // (SELECT * FROM public."${tableName}" WHERE "user_id" = $1) AS "${tableName}"
          const paramPlaceholder = `$${paramIndex++}`;
          queryParams.push(userId);

          // Replace occurrences of public."tableName" or just "tableName" or tableName
          // Using a precise regex to replace public."tableName", "tableName", or tableName when not already part of an alias or subquery
          const tableTokenRegex = new RegExp(`\\b(public\\.)?"?${tableName}"?\\b`, "gi");
          // Be careful not to replace inside the subquery replacement itself if already processed.
          // Since we iterate table names, let's do a safe string replacement or specific token replacement.
          const subquery = `(SELECT * FROM public."${tableName}" WHERE "user_id" = ${paramPlaceholder}) AS "${tableName}"`;
          
          modifiedQuery = modifiedQuery.replace(tableTokenRegex, () => subquery);
        }
      }

      try {
        const res = await sql.query(modifiedQuery, queryParams);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const rows = (res as any).rows ?? res;
        return {
          success: true,
          query: modifiedQuery,
          rows,
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(`Database query execution failed: ${message}`);
      }
    },
  });
}

export const queryTool = createQueryTool(null);
