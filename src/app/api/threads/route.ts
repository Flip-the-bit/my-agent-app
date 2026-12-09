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

    const url = new URL(request.url);
    const threadId = url.searchParams.get('threadId');

    if (threadId) {
      const threadCheck = await pool.query(
        'SELECT id FROM chat_threads WHERE id =  AND user_id = ',
        [threadId, userId]
      );
      if (threadCheck.rows.length === 0) {
        return NextResponse.json({ error: 'Thread not found' }, { status: 404 });
      }

      const msgResult = await pool.query(
        'SELECT id, role, content, sources, created_at FROM agent_messages WHERE thread_id =  ORDER BY created_at ASC',
        [threadId]
      );

      return NextResponse.json({ messages: msgResult.rows });
    } else {
      const threadResult = await pool.query(
        'SELECT id, title, created_at FROM chat_threads WHERE user_id =  ORDER BY updated_at DESC',
        [userId]
      );

      return NextResponse.json({ threads: threadResult.rows });
    }
  } catch (error: any) {
    console.error('Threads API error:', error);
    return NextResponse.json({ error: error?.message || 'Internal server error' }, { status: 500 });
  }
}
