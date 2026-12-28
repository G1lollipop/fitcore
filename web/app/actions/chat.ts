'use server';

import { z } from 'zod';
import { supabase } from '@/lib/supabaseClient';
import type { Json } from '@/lib/database.types';
import { authedUserId } from '@/lib/auth/require-user';
import { asAnswerInfo, type AnswerInfo } from '@/lib/ai/coach/answer-info';
import { RESEARCH_MAX_CHARS } from '@/lib/ai/coach-limits';
import { conversationTitle } from '@/lib/ai/coach/conversation-title';
import type { Citation } from '@/lib/ai/types';
import { ActionError } from '@/lib/errors';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  /** What the page showed with an answer. Not there for a question or an older answer. */
  stored?: AnswerInfo & { serverMessageId: string; rating?: 1 | -1 };
}

/** `id` and what follows are not there when only the text could be read. */
interface StoredMessage {
  role: string | null;
  content: string | null;
  id?: string;
  answer_info?: Json;
  chat_message_feedback?: { rating: number }[];
}

export interface ChatConversationSummary {
  conversationId: string;
  /** When the user last wrote in it. */
  lastAt: string;
  /** What the user first asked about; null when they wrote nothing readable. */
  title: string | null;
}

/** As many rows as one read gives. */
const PAGE = 1000;

/** The user's own messages, newest first: the answers are longer, and the list needs none of them. */
async function readQuestions(userId: string) {
  const rows: { conversation_id: string | null; created_at: string | null; content: string | null }[] = [];
  for (;;) {
    const { data, error } = await supabase
      .from('chat_messages')
      .select('conversation_id, created_at, content')
      .eq('user_id', userId)
      .not('conversation_id', 'is', null)
      .or('role.is.null,role.neq.assistant')
      .order('created_at', { ascending: false })
      .order('id')
      .range(rows.length, rows.length + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}

/** Every conversation of the user, by the time of its last question, newest first. */
export async function listChatConversations(): Promise<{
  success: boolean;
  conversations?: ChatConversationSummary[];
  error?: string;
}> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  try {
    // The first row of a conversation dates it, and its messages are collected in reverse.
    const map = new Map<string, { lastAt: string; userMessages: string[] }>();
    for (const { conversation_id: id, created_at, content } of await readQuestions(a.userId)) {
      if (!id) continue;
      let entry = map.get(id);
      if (!entry) map.set(id, (entry = { lastAt: created_at ?? '', userMessages: [] }));
      if (content) entry.userMessages.push(content);
    }
    const conversations = Array.from(map, ([conversationId, { lastAt, userMessages }]) => ({
      conversationId,
      lastAt,
      title: conversationTitle(userMessages.reverse()),
    }));
    return { success: true, conversations };
  } catch (error) {
    console.error('[listChatConversations] Error:', error);
    return { success: false, error: 'Failed to fetch conversation list' };
  }
}

export async function getChatHistory(
  conversationId: string,
  limit: number = 50
): Promise<{ success: boolean; messages?: ChatMessage[]; error?: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  const userId = a.userId;
  try {
    if (!conversationId.trim()) {
      return { success: true, messages: [] };
    }

    // Fetch the newest `limit` rows, then flip back to chronological order —
    // ascending + limit would pin a long conversation to its oldest messages.
    const safeLimit = Math.min(Math.max(Math.trunc(limit) || 50, 1), 200);
    const read = (columns: string) =>
      supabase
        .from('chat_messages')
        .select(columns)
        .eq('user_id', userId)
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: false })
        .limit(safeLimit)
        .overrideTypes<StoredMessage[], { merge: false }>();
    const full = await read('id, role, content, answer_info, chat_message_feedback(rating)');
    // Without the column (42703) or the link to the ratings (PGRST200) the text is still there.
    const textOnly = ['42703', 'PGRST200'].includes(full.error?.code ?? '');
    const { data, error } = textOnly ? await read('role, content') : full;

    if (error) {
      console.error('[getChatHistory] Query error:', error);
      return { success: false, error: 'Failed to fetch message history' };
    }

    const messages: ChatMessage[] = (data ?? []).reverse().map((row) => {
      const role = row.role === 'assistant' ? 'assistant' : 'user';
      const info = role === 'assistant' ? asAnswerInfo(row.answer_info) : null;
      if (!info || !row.id) return { role, content: row.content || '' };
      const rating = row.chat_message_feedback?.[0]?.rating;
      return {
        role,
        content: row.content || '',
        stored: {
          ...info,
          serverMessageId: row.id,
          ...(rating === 1 || rating === -1 ? { rating } : {}),
        },
      };
    });

    return { success: true, messages };
  } catch (error) {
    console.error('[getChatHistory] Error:', error);
    return { success: false, error: 'Failed to fetch message history' };
  }
}

export interface SubmitFeedbackInput {
  /** chat_messages.id of the assistant reply being rated. */
  messageId: string;
  /** +1 thumbs up, -1 thumbs down. */
  rating: 1 | -1;
  /** Citations snapshot from the rated answer (for the training flywheel). */
  citations?: Citation[];
}

/**
 * The works under an answer. Each carries a short part of a passage that the model was given
 * (kept for the training, not shown), so together they never hold more than all the research
 * one answer can get.
 */
const citationsSchema = z
  .array(
    z.object({
      id: z.string().nullish(),
      title: z.string(),
      source: z.string(),
      snippet: z.string(),
      score: z.number().nullish(),
    })
  )
  .refine((citations) => JSON.stringify(citations).length <= RESEARCH_MAX_CHARS);

/**
 * Record a thumbs up / down on an assistant message.
 *
 * The message id is verified to belong to the caller (never trust a client id),
 * and the prompting user turn is resolved server-side as the training `query`.
 * Upserts so a user toggling the rating overwrites the previous one. Feeds
 * `rag/training/export_feedback.py` (hard-negative mining + eval-set growth).
 */
export async function submitMessageFeedback(
  input: SubmitFeedbackInput
): Promise<{ success: boolean; error?: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  const userId = a.userId;

  const messageId = input.messageId?.trim();
  if (!messageId) return { success: false, error: 'messageId is required' };
  if (input.rating !== 1 && input.rating !== -1) {
    return { success: false, error: 'rating must be 1 or -1' };
  }
  const citations = citationsSchema.safeParse(input.citations ?? []);
  if (!citations.success) return { success: false, error: ActionError.VALIDATION_FAILED };

  try {
    // Verify the assistant message belongs to this user before recording.
    const { data: msg, error: msgErr } = await supabase
      .from('chat_messages')
      .select('id, content, conversation_id, created_at, role')
      .eq('id', messageId)
      .eq('user_id', userId)
      .maybeSingle();

    if (msgErr) {
      console.error('[submitMessageFeedback] lookup error:', msgErr);
      return { success: false, error: 'Failed to record feedback' };
    }
    if (!msg || msg.role !== 'assistant') {
      return { success: false, error: 'Message not found' };
    }

    // Resolve the user turn that prompted this answer (the training query):
    // the most recent user message before it in the same conversation.
    let query: string | null = null;
    if (msg.conversation_id) {
      const { data: prior } = await supabase
        .from('chat_messages')
        .select('content, created_at')
        .eq('user_id', userId)
        .eq('conversation_id', msg.conversation_id)
        .eq('role', 'user')
        .lt('created_at', msg.created_at)
        .order('created_at', { ascending: false })
        .limit(1);
      query = prior?.[0]?.content ?? null;
    }

    const { error } = await supabase.from('chat_message_feedback').upsert(
      {
        user_id: userId,
        message_id: messageId,
        conversation_id: msg.conversation_id,
        rating: input.rating,
        query,
        answer: msg.content,
        citations: citations.data as Json,
      },
      { onConflict: 'user_id,message_id' }
    );

    if (error) {
      console.error('[submitMessageFeedback] upsert error:', error);
      return { success: false, error: 'Failed to record feedback' };
    }
    return { success: true };
  } catch (error) {
    console.error('[submitMessageFeedback] Error:', error);
    return { success: false, error: 'Failed to record feedback' };
  }
}

/** Deletes one conversation. */
export async function clearChatHistory(
  conversationId: string
): Promise<{ success: boolean; error?: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  const userId = a.userId;
  try {
    const { error } = await supabase
      .from('chat_messages')
      .delete()
      .eq('user_id', userId)
      .eq('conversation_id', conversationId);

    if (error) {
      console.error('[clearChatHistory] Clear error:', error);
      return { success: false, error: 'Failed to clear history' };
    }

    return { success: true };
  } catch (error) {
    console.error('[clearChatHistory] Error:', error);
    return { success: false, error: 'Failed to clear history' };
  }
}
