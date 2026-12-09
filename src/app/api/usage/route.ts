import { NextResponse } from 'next/server';
import { getPool, initDatabase } from '@/lib/db';
import { createAuthClient } from '@neon/auth';

const neonAuth = createAuthClient(process.env.NEON_AUTH_BASE_URL || '');

export async function GET(request: Request) {
  try {
    const session = await (neonAuth as any).getSession({
      headers: request.headers,
    });

    if (!session || !session.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const userId = session.user.id;
    await initDatabase();
    const pool = getPool();
    const today = new Date().toISOString().split('T')[0];

    const usageResult = await pool.query(
      'SELECT request_count FROM daily_usage WHERE user_id =  AND usage_date = ',
      [userId, today]
    );

    const count = usageResult.rows.length > 0 ? usageResult.rows[0].request_count : 0;
    return NextResponse.json({ count, limit: 20 });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Internal error' }, { status: 500 });
  }
}
