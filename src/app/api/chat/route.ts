import { NextResponse } from 'next/server';
import { sql, ensureTables } from '@/lib/db';
import { auth } from '@/lib/auth/server';
import { streamText, generateText, stepCountIs, tool } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { z } from 'zod';

if (!process.env.GEMINI_API_KEY && process.env.GEMINI_API) {
  process.env.GEMINI_API_KEY = process.env.GEMINI_API;
}

const google = createGoogleGenerativeAI({
  apiKey: process.env.GEMINI_API_KEY || process.env.GEMINI_API,
});

export async function POST(request: Request) {
  console.log('[API/CHAT] POST request received');
  const { data: session } = await auth.getSession();
  const user = session?.user;
  if (!user?.id) {
    console.warn('[API/CHAT] Unauthorized');
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  console.log('[API/CHAT] User authenticated:', user.id);

  await ensureTables();
  const userId = user.id;
  const ADMIN_USER_IDS = (process.env.ADMIN_USER_IDS || '').split(',').map((id) => id.trim()).filter(Boolean);
  const adminOwner = ADMIN_USER_IDS.length > 0 && ADMIN_USER_IDS.includes(userId);

  const usageResult = await sql`
    SELECT request_count FROM daily_usage WHERE user_id = ${userId} AND usage_date = CURRENT_DATE
  `;
  const currentCount = usageResult.length > 0 ? usageResult[0].request_count : 0;
  console.log('[API/CHAT] Daily usage count:', currentCount);

  if (currentCount >= 100) {
    return NextResponse.json(
      { error: 'Daily request limit of 100 requests reached. Resets at 00:00 UTC.' },
      { status: 429 }
    );
  }

  const body = await request.json().catch(() => ({}));
  const { messages, threadId, promptId } = body;
  if (!threadId || !messages || !Array.isArray(messages)) {
    return NextResponse.json({ error: 'Invalid request payload' }, { status: 400 });
  }

  let promptTextToCombine: string | null = null;
  if (promptId) {
    const promptRecord = await sql`
      SELECT id, user_id, manager_user_id, title, prompt_text, is_shared FROM saved_prompts WHERE id = ${Number(promptId)}
    `;
    if (promptRecord.length > 0) {
      const p = promptRecord[0] as { user_id?: string; manager_user_id?: string; prompt_text?: string; is_shared?: boolean };
      const managerId = p.manager_user_id || p.user_id;
      const allowed = managerId === userId || Boolean(p.is_shared) || adminOwner;
      if (allowed) {
        promptTextToCombine = p.prompt_text || null;
      }
    }
  }

  const existingThread = await sql`
    SELECT id, title FROM threads WHERE id = ${threadId} AND user_id = ${userId}
  `;

  if (existingThread.length === 0) {
    await sql`
      INSERT INTO threads (id, user_id, title) VALUES (${threadId}, ${userId}, 'New Conversation')
    `;
    console.log('[API/CHAT] Created thread:', threadId);
  }

  const latestMessage = messages[messages.length - 1];
  if (latestMessage?.role === 'user') {
    const userMsgId = crypto.randomUUID();
    await sql`
      INSERT INTO messages (id, thread_id, role, content, sources) VALUES (${userMsgId}, ${threadId}, 'user', ${latestMessage.content}, ${JSON.stringify([])})
    `;

    const threadRecord = await sql`
      SELECT title FROM threads WHERE id = ${threadId} AND user_id = ${userId}
    `;
    const currentTitle = threadRecord.length > 0 ? threadRecord[0].title : 'New Conversation';
    if (!currentTitle || currentTitle === 'New Conversation') {
      const userPrompt = latestMessage.content;
      let newTitle = typeof userPrompt === 'string' ? userPrompt.slice(0, 40) : 'New Conversation';
      try {
        const { text: generatedText } = await generateText({
          model: google('gemini-3.5-flash-lite'),
          prompt: `Generate a concise 3-to-5 word title (no quotes, no punctuation, no intro) summarizing this user prompt: "${userPrompt}"`,
        });
        if (generatedText && generatedText.trim()) {
          newTitle = generatedText.trim().replace(/['".,\/#!$%\^&\*;:{}=\-_`~()]/g, '').slice(0, 50);
        }
      } catch (err) {
        console.error('[API/CHAT] Failed to generate AI title, falling back:', err);
      }
      await sql`
        UPDATE threads SET title = ${newTitle} WHERE id = ${threadId} AND user_id = ${userId}
      `;
    }
  }

  if (usageResult.length === 0) {
    await sql`
      INSERT INTO daily_usage (user_id, usage_date, request_count) VALUES (${userId}, CURRENT_DATE, 1)
    `;
  } else {
    await sql`
      UPDATE daily_usage SET request_count = request_count + 1 WHERE user_id = ${userId} AND usage_date = CURRENT_DATE
    `;
  }

  const fetchedSources: string[] = [];

  const fetchUrlTool = tool({
    description: 'Fetch text content from a public URL.',
    inputSchema: z.object({ url: z.string().url() }),
    execute: async ({ url }: { url: string }) => {
      try {
        console.log('[API/CHAT/TOOL] Fetching URL:', url);
        const res = await fetch(url, {
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(6000),
        });
        if (!res.ok) return { error: 'Could not fetch URL' };
        const html = await res.text();
        const text = html
          .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, ' ')
          .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 6000);
        fetchedSources.push(url);
        return { url, citedLink: url, content: text };
      } catch (err: unknown) {
        console.error('[API/CHAT/TOOL] Error fetching URL:', err);
        return { error: 'Could not fetch URL' };
      }
    },
  });

  const aiMessages = messages.map((m: { role: string; content: string }, index: number) => {
    if (index === messages.length - 1 && m.role === 'user' && promptTextToCombine) {
      let rawInput = m.content;
      const match = rawInput.match(/^\[Using: [^\]]+\]\n?([\s\S]*)$/);
      if (match) {
        rawInput = match[1].trim();
      }
      let combined = promptTextToCombine;
      if (combined.includes('[INPUT]')) {
        combined = combined.replace('[INPUT]', rawInput);
      } else {
        combined = rawInput ? `${combined}\n\n${rawInput}` : combined;
      }
      return { role: m.role, content: combined };
    }
    return m;
  });

  try {
    console.log('[API/CHAT] Calling streamText with gemini-3.5-flash-lite. Key present:', !!process.env.GEMINI_API_KEY);
    const result = await streamText({
      model: google('gemini-3.5-flash-lite'),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      messages: aiMessages as any,
      system: 'You are a helpful AI assistant. When generating large tables or detailed lists, always provide complete, unabridged rows and details rather than truncating early. When you use the fetchUrl tool to retrieve content from a URL, always synthesize the information and write a clear, thorough, and helpful final text answer to the user. Whenever a user asks for a map or location view of a place, output a fenced code block with language "map" containing valid JSON: `{"lat": number, "lng": number, "label": "Place Name"}` in addition to a short helpful description. If saveTableToNeonTool is used, keep tool arguments clean without redundant whitespace.',
      tools: { fetchUrl: fetchUrlTool },
      maxOutputTokens: 16384,
      stopWhen: stepCountIs(10),
      onStepFinish: (step) => {
        const s = step as Record<string, unknown>;
        console.log('[API/CHAT] finish:', {
          finishReason: s.finishReason,
          usage: s.usage,
        });
        console.log('[API/CHAT] stepFinish:', {
          stepType: s.stepType,
          finishReason: s.finishReason,
          toolCalls: Array.isArray(s.toolCalls) ? s.toolCalls.length : undefined,
          toolResults: Array.isArray(s.toolResults) ? s.toolResults.length : undefined,
          textLength: typeof s.text === 'string' ? s.text.length : undefined,
        });
      },
      onError: ({ error }) => {
        console.error('[API/CHAT] streamText onError:', error);
      },
      onFinish: async ({ text, finishReason, usage }) => {
        console.log('[API/CHAT] finish:', { finishReason, usage });
        console.log('[API/CHAT] streamText onFinish. Length:', text?.length || 0);
        if (text) {
          const assistantMsgId = crypto.randomUUID();
          await sql`
            INSERT INTO messages (id, thread_id, role, content, sources) VALUES (${assistantMsgId}, ${threadId}, 'assistant', ${text}, ${JSON.stringify(fetchedSources)})
          `;
        }
      },
    });

    console.log('[API/CHAT] Returning text stream response');
    return result.toTextStreamResponse();
  } catch (err: unknown) {
    const errorDetails = err instanceof Error ? err.stack || err.message : String(err);
    console.error('[API/CHAT] Error:', err);
    return NextResponse.json({ error: errorDetails }, { status: 500 });
  }
}
