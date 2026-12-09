import { NextResponse } from 'next/server';
import { getPool, initDatabase } from '@/lib/db';
import { createAuthClient } from '@neon/auth';

const neonAuth = createAuthClient(process.env.NEON_AUTH_BASE_URL || '');

export async function DELETE(request: Request) {
  try {
    const session = await (neonAuth as any).getSession({
      headers: request.headers,
    });

    if (!session || !session.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const userId = session.user.id;
    const url = new URL(request.url);
    const parts = url.pathname.split('/');
    const threadId = parts[parts.length - 1];

    if (!threadId) {
      return NextResponse.json({ error: 'threadId is required' }, { status: 400 });
    }

    await initDatabase();
    const pool = getPool();

    const res = await pool.query(
      'DELETE FROM chat_threads WHERE id =  AND user_id =  RETURNING id',
      [threadId, userId]
    );

    if (res.rows.length === 0) {
      return NextResponse.json({ error: 'Thread not found or unauthorized' }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('Delete Thread API error:', error);
    return NextResponse.json({ error: error?.message || 'Internal server error' }, { status: 500 });
  }
}
