import { NextResponse } from 'next/server';


import { z } from 'zod';
import { getPool, initDatabase } from '@/lib/db';
import { createAuthClient } from '@neon/auth';

const neonAuth = createAuthClient(process.env.NEON_AUTH_BASE_URL || '');

export async function POST(request: Request) {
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

    const currentCount = usageResult.rows.length > 0 ? usageResult.rows[0].request_count : 0;
    if (currentCount >= 20) {
      return NextResponse.json(
        { error: 'Daily request limit of 20 reached. Please try again tomorrow.' },
        { status: 429 }
      );
    }

    if (usageResult.rows.length === 0) {
      await pool.query(
        'INSERT INTO daily_usage (user_id, usage_date, request_count) VALUES (, , 1)',
        [userId, today]
      );
    } else {
      await pool.query(
        'UPDATE daily_usage SET request_count = request_count + 1 WHERE user_id =  AND usage_date = ',
        [userId, today]
      );
    }

    const { prompt, threadId } = await request.json();
    if (!prompt) {
      return NextResponse.json({ error: 'Prompt is required' }, { status: 400 });
    }

    let activeThreadId = threadId;
    if (!activeThreadId) {
      activeThreadId = 'thread_' + Math.random().toString(36).substring(2, 11);
      const title = prompt.length > 30 ? prompt.substring(0, 30) + '...' : prompt;
      await pool.query(
        'INSERT INTO chat_threads (id, user_id, title) VALUES (, , )',
        [activeThreadId, userId, title]
      );
    } else {
      const threadCheck = await pool.query(
        'SELECT id FROM chat_threads WHERE id =  AND user_id = ',
        [activeThreadId, userId]
      );
      if (threadCheck.rows.length === 0) {
        return NextResponse.json({ error: 'Thread not found or unauthorized' }, { status: 403 });
      }
    }

    const userMsgId = 'msg_' + Math.random().toString(36).substring(2, 11);
    await pool.query(
      'INSERT INTO agent_messages (id, thread_id, role, content) VALUES (, , , )',
      [userMsgId, activeThreadId, 'user', prompt]
    );

    const historyResult = await pool.query(
      'SELECT role, content FROM agent_messages WHERE thread_id =  ORDER BY created_at ASC',
      [activeThreadId]
    );

    const messages = historyResult.rows.map((row) => ({
      role: row.role as 'user' | 'assistant',
      content: row.content,
    }));

    const { google } = await import('@ai-sdk/google');
    const { tool } = await import('ai');
    
    const { streamText } = await import('ai');

    const urlScraperTool = (tool as any)({
      description: 'Extract clean text content from any public URL provided by the user.',
      inputSchema: z.object({
        url: z.string().url().describe('The public URL to fetch and extract clean text from.'),
      }),
      execute: async (args: { url: string }) => {
        try {
          const resp = await fetch(args.url, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Compatible; NeonAgentBot/1.0)',
            },
            signal: AbortSignal.timeout(8000),
          });
          if (!resp.ok) {
            return 'Failed to fetch URL: ' + resp.status + ' ' + resp.statusText;
          }
          const html = await resp.text();
          const cleanText = html
            .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, ' ')
            .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          return cleanText.substring(0, 15000);
        } catch (err: any) {
          return 'Error fetching URL content: ' + (err?.message || String(err));
        }
      },
    });

    const result = streamText({
      model: google('gemini-2.5-flash'),
      messages,
      tools: {
        googleSearch: google.tools.googleSearch({}),
        scrapeUrl: urlScraperTool,
      },
      onFinish: async ({ text, response }: { text: string; response: any }) => {
        let sources: any[] = [];
        try {
          const messagesArr = response.messages;
          if (messagesArr) {
            for (const msg of messagesArr) {
              const providerMeta = (msg as any).providerMetadata;
              if (providerMeta && providerMeta.google && providerMeta.google.groundingMetadata) {
                const chunks = providerMeta.google.groundingMetadata.groundingChunks;
                if (chunks) {
                  sources = sources.concat(
                    chunks.map((c: any) => ({
                      title: c.web?.title || c.retrievedContext?.title || 'Web Source',
                      url: c.web?.uri || c.retrievedContext?.uri || '#',
                    }))
                  );
                }
              }
            }
          }
        } catch (e) {
          console.error('Error extracting sources:', e);
        }

        const assistantMsgId = 'msg_' + Math.random().toString(36).substring(2, 11);
        await pool.query(
          'INSERT INTO agent_messages (id, thread_id, role, content, sources) VALUES (, , , , )',
          [assistantMsgId, activeThreadId, 'assistant', text, JSON.stringify(sources)]
        );
      },
    });

    return result.toUIMessageStreamResponse({
      headers: {
        'X-Thread-ID': activeThreadId,
      },
    });
  } catch (error: any) {
    console.error('Agent API error:', error);
    return NextResponse.json(
      { error: error?.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
