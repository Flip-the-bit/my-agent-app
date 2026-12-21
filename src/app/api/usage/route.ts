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

  const usageResult = await sql`
    SELECT request_count FROM daily_usage WHERE user_id = ${userId} AND usage_date = CURRENT_DATE
  `;
  const used = usageResult.length > 0 ? usageResult[0].request_count : 0;
  const remaining = Math.max(0, 100 - used);

  return NextResponse.json({ used, limit: 100, remaining });
}
