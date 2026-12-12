import { NextResponse } from 'next/server';
import { sql, ensureTables } from '@/lib/db';
import { auth } from '@/lib/auth/server';
import { streamText, tool } from 'ai';
import { google } from '@ai-sdk/google';
import { z } from 'zod';

function isPrivateIp(hostname: string): boolean {
  if (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return true;
  }
  const parts = hostname.split('.').map(Number);
  if (parts.length === 4 && parts.every((p) => !isNaN(p))) {
    if (parts[0] === 10) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
  }
  return false;
}

export async function POST(request: Request) {
  const session = await auth.getSession();
  const user = session && typeof session === 'object' && 'user' in session ? (session as { user?: { id: string } }).user : null;
  if (!user || !user.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  await ensureTables();
  const userId = user.id;

  const usageResult = await sql([
    'SELECT request_count FROM daily_usage WHERE user_id =  AND usage_date = CURRENT_DATE'
  ] as unknown as TemplateStringsArray, userId);

  const currentCount = usageResult.length > 0 ? usageResult[0].request_count : 0;
  if (currentCount >= 20) {
    return NextResponse.json(
      { error: 'Daily request limit of 20 reached. Please try again tomorrow.' },
      { status: 429 }
    );
  }

  const body = await request.json().catch(() => ({}));
  const { messages, threadId } = body;
  if (!threadId || !messages || !Array.isArray(messages)) {
    return NextResponse.json({ error: 'Invalid request payload' }, { status: 400 });
  }

  const existingThread = await sql([
    'SELECT id FROM threads WHERE id =  AND user_id = '
  ] as unknown as TemplateStringsArray, threadId, userId);

  if (existingThread.length === 0) {
    const latestUserText = messages[messages.length - 1]?.content || 'Chat Conversation';
    const title = typeof latestUserText === 'string' ? latestUserText.slice(0, 30) : 'New Conversation';
    await sql([
      'INSERT INTO threads (id, user_id, title) VALUES (, , )'
    ] as unknown as TemplateStringsArray, threadId, userId, title);
  }

  const latestMessage = messages[messages.length - 1];
  if (latestMessage && latestMessage.role === 'user') {
    const userMsgId = crypto.randomUUID();
    await sql([
      'INSERT INTO messages (id, thread_id, role, content, sources) VALUES (, , , , )'
    ] as unknown as TemplateStringsArray, userMsgId, threadId, 'user', latestMessage.content, JSON.stringify([]));
  }

  if (usageResult.length === 0) {
    await sql([
      'INSERT INTO daily_usage (user_id, usage_date, request_count) VALUES (, CURRENT_DATE, 1)'
    ] as unknown as TemplateStringsArray, userId);
  } else {
    await sql([
      'UPDATE daily_usage SET request_count = request_count + 1 WHERE user_id =  AND usage_date = CURRENT_DATE'
    ] as unknown as TemplateStringsArray, userId);
  }

  const fetchedSources: string[] = [];

  const fetchUrlTool = tool({
    description: 'Fetch text content from a public URL. Blocks localhost and private IPs.',
    inputSchema: z.object({
      url: z.string().url('Must be a valid URL'),
    }),
    execute: async ({ url }: { url: string }) => {
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return { error: 'Only http and https protocols are supported.' };
        }
        if (isPrivateIp(parsed.hostname)) {
          return { error: 'Access to localhost and private network IPs is blocked.' };
        }

        const res = await fetch(url, {
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NextJSAgent/1.0)' },
        });

        if (!res.ok) {
          return { error: 'Failed to fetch URL: ' + res.status + ' ' + res.statusText };
        }

        const html = await res.text();
        const text = html
          .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, ' ')
          .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 4000);

        fetchedSources.push(url);
        return { url, citedLink: url, content: text };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return { error: 'Error fetching URL: ' + msg };
      }
    },
  });

  try {
    const result = await streamText({
      model: google('gemini-2.5-flash'),
      messages,
      tools: { fetchUrl: fetchUrlTool },
      onFinish: async ({ text }) => {
        if (text) {
          const assistantMsgId = crypto.randomUUID();
          await sql([
            'INSERT INTO messages (id, thread_id, role, content, sources) VALUES (, , , , )'
          ] as unknown as TemplateStringsArray, assistantMsgId, threadId, 'assistant', text, JSON.stringify(fetchedSources));
        }
      },
    });

    return result.toTextStreamResponse();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'AI generation failed';
    console.error('AI chat streaming error:', err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
