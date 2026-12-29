import { neon } from "@neondatabase/serverless";

export const sql = neon(process.env.DATABASE_URL!);

export async function ensureTables() {
  await sql`
    CREATE TABLE IF NOT EXISTS threads (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      sources JSONB DEFAULT '[]',
      parts JSONB DEFAULT '[]',
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS daily_usage (
      user_id TEXT NOT NULL,
      usage_date DATE NOT NULL DEFAULT CURRENT_DATE,
      request_count INT NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, usage_date)
    );
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS saved_prompts (
      id SERIAL PRIMARY KEY,
      user_id TEXT NOT NULL,
      manager_user_id TEXT,
      title TEXT NOT NULL,
      prompt_text TEXT NOT NULL,
      user_instruction TEXT DEFAULT '',
      is_shared BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
  `;
  await sql`ALTER TABLE threads ADD COLUMN IF NOT EXISTS prompt_id INT REFERENCES saved_prompts(id) ON DELETE SET NULL;`;
  await sql`ALTER TABLE messages ADD COLUMN IF NOT EXISTS prompt_id INT REFERENCES saved_prompts(id) ON DELETE SET NULL;`;
  await sql`ALTER TABLE messages ADD COLUMN IF NOT EXISTS prompt_title TEXT;`;

  await sql`
    CREATE TABLE IF NOT EXISTS prompt_tables (
      id SERIAL PRIMARY KEY,
      prompt_id INT NOT NULL REFERENCES saved_prompts(id) ON DELETE CASCADE,
      logical_name TEXT NOT NULL,
      physical_table TEXT NOT NULL,
      headers JSONB NOT NULL,
      unique_keys JSONB NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(prompt_id, logical_name)
    );
  `;

  // Safely add columns / migrate if table already existed without them
  try {
    await sql`ALTER TABLE saved_prompts ADD COLUMN IF NOT EXISTS manager_user_id TEXT;`;
    await sql`ALTER TABLE saved_prompts ADD COLUMN IF NOT EXISTS is_shared BOOLEAN DEFAULT FALSE;`;
    await sql`ALTER TABLE saved_prompts ADD COLUMN IF NOT EXISTS user_instruction TEXT DEFAULT '';`;
    await sql`ALTER TABLE messages ADD COLUMN IF NOT EXISTS parts JSONB DEFAULT '[]';`;
    await sql`UPDATE saved_prompts SET manager_user_id = user_id WHERE manager_user_id IS NULL;`;
    await sql`UPDATE saved_prompts SET user_instruction = COALESCE(NULLIF(user_instruction, ''), '') WHERE user_instruction IS NULL;`;
  } catch (err) {
    console.error("Migration check error:", err);
  }
}

