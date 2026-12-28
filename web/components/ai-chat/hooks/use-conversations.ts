'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  clearChatHistory,
  getChatHistory,
  listChatConversations,
  type ChatConversationSummary,
} from '@/app/actions/chat'
import {
  createConversationId,
  loadOrCreateConversationId,
  persistConversationId,
} from '@/lib/ai/coach/conversation-id'
import { useToast } from '@/hooks/use-toast'
import { useT } from '@/lib/i18n/provider'
import type { Dictionary } from '@/lib/i18n'
import { tError } from '@/lib/i18n'
import { isUnanswered, settle } from '@/lib/utils/settle'
import type { Message } from '../types'
import { nowLabel } from '../utils'

/** Message shown right after the user clears their conversation. */
function clearedMessage(t: Dictionary): Message {
  return {
    id: '0',
    role: 'assistant',
    content: t.aiChat.cleared,
    timestamp: nowLabel(),
  }
}

export interface UseConversationsResult {
  conversationId: string
  sessionOptions: ChatConversationSummary[]
  messages: Message[]
  /** Exposed so the streaming hook can append assistant tokens into state. */
  setMessages: React.Dispatch<React.SetStateAction<Message[]>>
  /** True until the first open has loaded the conversation, and while switching. */
  isLoadingHistory: boolean
  /** The conversation could not be read, so what it holds is not known. */
  historyFailed: boolean
  retryHistory: () => void
  switchConversation: (cid: string) => void
  startNewChat: () => void
  clearHistory: () => Promise<void>
  refreshSummaries: () => Promise<void>
}

/**
 * Owns conversation-level state: the current conversation id (persisted in
 * localStorage), the list of sibling conversations for the picker, the
 * currently loaded message list, and history loading state.
 *
 * Nothing is read from the server until `isOpen` is first true: server actions
 * run one at a time, so loading the coach with the page would hold up a log.
 */
export function useConversations(userId: string, isOpen: boolean): UseConversationsResult {
  const t = useT()
  const { toast } = useToast()
  // Lazy-init from persisted storage (this hook only runs client-side — the
  // widget is dynamically imported with ssr:false), avoiding a setState in the
  // mount effect.
  const [conversationId, setConversationId] = useState(() =>
    userId ? loadOrCreateConversationId(userId) : ''
  )
  const [conversations, setConversations] = useState<ChatConversationSummary[]>([])
  const [messages, setMessages] = useState<Message[]>([])
  const [isLoadingHistory, setIsLoadingHistory] = useState(true)
  const [historyFailed, setHistoryFailed] = useState(false)

  const refreshSummaries = useCallback(async () => {
    // Without an answer the picker keeps the list it has.
    const r = await settle(listChatConversations())
    if (r.success && r.conversations) setConversations(r.conversations)
  }, [])

  // Only the latest load may write: a new or another conversation can be picked
  // while one is still on its way.
  const latestLoad = useRef(0)

  const loadHistoryFor = useCallback(
    async (cid: string) => {
      if (!cid) return
      const load = ++latestLoad.current
      setIsLoadingHistory(true)
      const result = await getChatHistory(cid, 80).catch((error: unknown) => {
        console.error('[useConversations] history load failed:', error)
        return null
      })
      if (load !== latestLoad.current) return
      // After a failure the page keeps what was asked meanwhile.
      if (result?.success) {
        setMessages(
          (result.messages ?? []).map((m, i) => ({
            id: `history-${i}`,
            role: m.role,
            content: m.content,
            timestamp: '',
            ...m.stored,
          }))
        )
      }
      setHistoryFailed(!result?.success)
      setIsLoadingHistory(false)
    },
    []
  )

  /** Show a conversation with nothing to load, dropping any load in progress. */
  const showLocal = useCallback((next: Message[]) => {
    latestLoad.current++
    setMessages(next)
    setHistoryFailed(false)
    setIsLoadingHistory(false)
  }, [])

  // First open: load the conversation, then the sibling list (the header's
  // title and list can fill in later). Switching conversations does its own loading.
  const loadedOnce = useRef(false)
  useEffect(() => {
    if (!userId || !isOpen || loadedOnce.current) return
    loadedOnce.current = true
    void loadHistoryFor(loadOrCreateConversationId(userId))
    void refreshSummaries()
  }, [userId, isOpen, loadHistoryFor, refreshSummaries])

  /**
   * The picker's options always include the active conversation, even when
   * it isn't yet in the persisted list (e.g. brand new chat). We unshift a
   * synthetic entry for that case.
   */
  const sessionOptions = useMemo(() => {
    const base = [...conversations]
    if (conversationId && !base.some((c) => c.conversationId === conversationId)) {
      base.unshift({
        conversationId,
        lastAt: new Date().toISOString(),
        title: t.aiChat.newSession,
      })
    }
    return base
  }, [conversations, conversationId, t])

  const switchConversation = useCallback(
    (cid: string) => {
      if (!cid || cid === conversationId) return
      persistConversationId(userId, cid)
      setConversationId(cid)
      setMessages([])
      void loadHistoryFor(cid)
      void refreshSummaries()
    },
    [conversationId, userId, loadHistoryFor, refreshSummaries]
  )

  const startNewChat = useCallback(() => {
    const next = createConversationId(userId)
    persistConversationId(userId, next)
    setConversationId(next)
    showLocal([])
    void refreshSummaries()
  }, [userId, showLocal, refreshSummaries])

  const clearHistory = useCallback(async () => {
    if (!conversationId) return
    if (!confirm(t.aiChat.confirmClear)) return

    const result = await settle(clearChatHistory(conversationId))
    if (!result.success) {
      toast({
        variant: 'destructive',
        title: t.aiChat.clearFailed,
        description: isUnanswered(result) ? tError(t, result.error) : t.logForm.edit.tryLater,
      })
      return
    }

    const next = createConversationId(userId)
    persistConversationId(userId, next)
    setConversationId(next)
    showLocal([clearedMessage(t)])
    void refreshSummaries()
  }, [userId, conversationId, showLocal, refreshSummaries, t, toast])

  return {
    conversationId,
    sessionOptions,
    messages,
    setMessages,
    isLoadingHistory,
    historyFailed,
    retryHistory: () => void loadHistoryFor(conversationId),
    switchConversation,
    startNewChat,
    clearHistory,
    refreshSummaries,
  }
}
