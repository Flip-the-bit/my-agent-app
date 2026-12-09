import { NextRequest, NextResponse } from 'next/server';
import { createAuthClient } from '@neon/auth';

const neonAuth = createAuthClient(process.env.NEON_AUTH_BASE_URL || '');

export async function GET(request: NextRequest) {
  try {
    const res = await (neonAuth as any).handler(request);
    return res;
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Auth error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const res = await (neonAuth as any).handler(request);
    return res;
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Auth error' }, { status: 500 });
  }
}
