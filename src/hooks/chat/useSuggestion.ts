import { useCallback, useEffect, useRef, useState } from 'react'

import type { Message, MessageImage } from '@/db/messages'
import { useDatabase } from '@/db/provider'
import { loadSettings } from '@/db/prefs/settings'
import {
  isSuggestionImagesReferenceEnabled,
  loadSuggestionContextMode,
  loadSuggestionMessages,
  loadSuggestionMode,
  loadSuggestionTokens,
  type SuggestionMode,
} from '@/db/prefs/suggestions'
import type { AsideScene } from '@/lib/chat/aside'
import { suggestReply, type SuggestionRefine } from '@/lib/chat/suggest'
import { isSuggestionOverflowed, setSuggestionOverflowed, suggestionFinishAsync } from '@/lib/ui/haptics'

const CONTINUE_DEBOUNCE_MS = 5000

// A guess at the user's next message, asked for once the characters have finished their
// turn and streamed into the field as it is written. A failed request just leaves the
// field without a suggestion.
export function useSuggestion(
  scene: AsideScene,
  messages: Message[],
  enabled: boolean,
  direction?: string | null,
  getComposerImages?: () => MessageImage[],
  draftText?: string
) {
  const db = useDatabase()
  const [suggestion, setSuggestion] = useState<string | null>(null)
  const suggestionRef = useRef<string | null>(null)
  const sceneRef = useRef(scene)
  sceneRef.current = scene
  const messagesRef = useRef(messages)
  messagesRef.current = messages
  const directionRef = useRef(direction)
  directionRef.current = direction
  const getComposerImagesRef = useRef(getComposerImages)
  getComposerImagesRef.current = getComposerImages
  const ctrlRef = useRef<AbortController | null>(null)
  const refineRef = useRef<SuggestionRefine | null>(null)
  const [refineCycle, setRefineCycle] = useState(0)
  // Lasts until the screen is left: the hook lives and dies with the chat.
  const [dismissed, setDismissed] = useState(false)

  const [mode, setMode] = useState<SuggestionMode>('full')
  const [debouncedDraft, setDebouncedDraft] = useState<string | null>(null)

  useEffect(() => {
    if (!enabled) return
    loadSuggestionMode(db).then(setMode)
  }, [db, enabled])

  const prevDirection = useRef(direction)
  useEffect(() => {
    if (prevDirection.current !== direction) {
      prevDirection.current = direction
      setDismissed(false)
    }
  }, [direction])

  useEffect(() => {
    if (mode !== 'continue') {
      setDebouncedDraft(null)
      return
    }
    ctrlRef.current?.abort()
    suggestionRef.current = null
    setSuggestion(null)
    setSuggestionOverflowed(false)
    setDebouncedDraft(null)
    setDismissed(false)
    refineRef.current = null

    if (!enabled || !draftText?.trim()) return
    const timer = setTimeout(() => {
      setDebouncedDraft(draftText)
    }, CONTINUE_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [mode, enabled, draftText])

  const last = messages[messages.length - 1]
  const hasAssistantSource = enabled && !dismissed && last?.role === 'assistant' && last.content.trim()
  const source =
    mode === 'continue'
      ? enabled && !dismissed && !!debouncedDraft?.trim() && last
        ? last
        : null
      : hasAssistantSource
        ? last
        : null
  const lastSourceId = useRef<number | null>(null)

  useEffect(() => {
    if (lastSourceId.current !== source?.id) {
      lastSourceId.current = source?.id ?? null
      refineRef.current = null
    }
  }, [source?.id])

  useEffect(() => {
    setSuggestion(null)
    setSuggestionOverflowed(false)
    if (!source) return
    const ctrl = new AbortController()
    ctrlRef.current = ctrl
    const show = (text: string | null) => {
      if (!ctrl.signal.aborted) {
        suggestionRef.current = text
        setSuggestion(text)
      }
    }
    const currentRefine = refineRef.current
    Promise.all([
      loadSettings(db),
      loadSuggestionTokens(db),
      loadSuggestionContextMode(db),
      loadSuggestionMessages(db),
      isSuggestionImagesReferenceEnabled(db),
    ])
      .then(([cfg, maxTokens, contextMode, messageCount, imagesRefEnabled]) => {
        const composerImages = imagesRefEnabled
          ? (currentRefine?.images ?? getComposerImagesRef.current?.() ?? [])
          : []
        return suggestReply(
          cfg,
          maxTokens,
          contextMode,
          messageCount,
          sceneRef.current,
          messagesRef.current,
          ctrl.signal,
          show,
          directionRef.current,
          currentRefine,
          composerImages,
          mode === 'continue' ? debouncedDraft : undefined
        )
      })
      .then((finalText) => {
        show(finalText)
        if (finalText && !ctrl.signal.aborted && isSuggestionOverflowed()) {
          suggestionFinishAsync()
        }
      })
      .catch(() => show(null))
      .finally(() => {
        setSuggestionOverflowed(false)
      })
    return () => {
      ctrl.abort()
      setSuggestionOverflowed(false)
    }
  }, [db, source?.id, source?.content, direction, refineCycle, mode, debouncedDraft])

  // Taking a suggestion that is still streaming must stop it, or it would come back.
  const clear = useCallback(() => {
    ctrlRef.current?.abort()
    suggestionRef.current = null
    setSuggestion(null)
    setSuggestionOverflowed(false)
  }, [])

  const dismiss = useCallback(() => {
    clear()
    setDismissed(true)
  }, [clear])

  const refine = useCallback(
    (wish: string, images?: MessageImage[]) => {
      if (!source || (!wish.trim() && !images?.length)) return
      refineRef.current = { original: suggestionRef.current ?? '', wish: wish.trim(), images }
      setDismissed(false)
      setRefineCycle((c) => c + 1)
    },
    [source]
  )

  return [suggestion, clear, dismiss, refine] as const
}
