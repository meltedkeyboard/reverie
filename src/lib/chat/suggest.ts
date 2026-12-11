import type { ContentPart } from '@/api/llm'
import type { Message, MessageImage } from '@/db/messages'
import type { ServerSettings } from '@/db/prefs/settings'
import type { SuggestionContextMode } from '@/db/prefs/suggestions'
import type { AsideScene } from '@/lib/chat/aside'
import { runReplyStream } from '@/lib/chat/replyStream'
import { attachmentUri } from '@/lib/images/attachments'

const LINE_MAX = 800

const STYLE_RULES = [
  'Write in the first person, in the user\'s voice, and strictly in the language of the transcript (no switching or mixing languages).',
  'Keep it casual, human, and unpolished—short, snappy, in-the-moment reactions instead of formal or essay-like phrasing.',
  'Match the format the user has used so far (actions in *asterisks*, speech, length), keeping it to 1-3 short, punchy lines.',
  'If images are attached as reference, write a message that naturally accompanies, reacts to, or refers to them as the user sending them.',
  'Reply with the message text only: no outer quotes around the whole message, no labels, no explanations, and do not write for the characters.',
]

const SYSTEM = [
  'You predict what the user will write next in a roleplay chat.',
  'You get a brief of the scene and a transcript of its latest lines. Write the next message the user would most plausibly send.',
  ...STYLE_RULES,
].join('\n')

const CONTINUE_SYSTEM = [
  'You continue or complete a partial message the user is currently writing in a roleplay chat.',
  'You get a brief of the scene, a transcript of its latest lines, and the partial message the user has written so far.',
  'Write ONLY the continuation that comes immediately after the user\'s partial text: finish their current sentence if it is incomplete, or add 1-2 natural follow-up sentences/actions.',
  'Do NOT repeat or rewrite any part of the user\'s partial text.',
  ...STYLE_RULES,
].join('\n')

const REFINE_SYSTEM = [
  'You rewrite or expand a suggested user reply in a roleplay chat based on the user\'s input.',
  'The user\'s input can be an editing instruction (e.g. change tone, add an action), a rough draft/raw message to format and expand into the scene\'s style, or a mix of both.',
  'The user\'s input is mandatory and overrides the previous suggestion: if they wrote a draft or specific phrase/action, make it the core of the reply and shape it to fit the style; if they gave instructions, apply every single requested change. Do not cling to the previous suggestion\'s idea or phrasing when it conflicts with the user\'s input.',
  ...STYLE_RULES,
].join('\n')

export interface SuggestionRefine {
  original: string
  wish: string
  images?: MessageImage[]
}

// onText gets everything streamed so far, once per frame; the finished text is returned.
// maxTokens is the limit set in Settings.
export async function suggestReply(
  cfg: ServerSettings,
  maxTokens: number,
  contextMode: SuggestionContextMode,
  messageCount: number,
  scene: AsideScene,
  history: Message[],
  signal: AbortSignal,
  onText: (text: string) => void,
  direction?: string | null,
  refine?: SuggestionRefine | null,
  images?: MessageImage[],
  draft?: string | null
) {
  const lines = contextMode === 'all' ? history : history.slice(-Math.max(1, messageCount))
  const transcript = lines
    .map((m) => `${scene.label(m)}: ${m.content.trim().slice(0, LINE_MAX)}${m.images.length ? ' [photo]' : ''}`.trim())
    .join('\n\n')
  const steer = direction?.trim()
    ? `\n\n---\n\nUser's direction for their reply (steer the message according to this):\n${direction.trim()}`
    : ''
  const attachedImages = refine?.images ?? images ?? []
  const pictures: ContentPart[] = attachedImages.map((image) => ({
    type: 'image_url' as const,
    image_url: { url: attachmentUri(image.file) },
  }))
  const imageNote = pictures.length
    ? `\n\n---\n\nThe user has attached ${pictures.length === 1 ? 'this photo' : `${pictures.length} photos`} to their message as reference.`
    : ''
  const partialDraft = draft?.trim()
  const draftBlock = partialDraft
    ? `\n\n---\n\nUser's partial message so far (do NOT repeat this, only write what comes immediately after):\n${partialDraft}`
    : ''
  const wish = refine?.wish.trim()
  const refineInstruction = wish || (pictures.length ? 'Incorporate and react to the attached photo(s) naturally in character.' : '')
  const refineBlock = refineInstruction
    ? `\n\n---\n\nPrevious suggestion (discard or change anything that conflicts with the user's input below):\n${refine?.original.trim() || '(none)'}\n\nUser's input (rewrite instruction and/or rough draft to expand into the reply):\n${refineInstruction}`
    : ''
  const taskLine = refineInstruction
    ? `Produce the ${partialDraft ? 'continuation' : "user's message"} now, fully following the user's input (whether it is a rewrite instruction, a rough draft to format/expand, or both)${pictures.length ? ' and incorporating the attached photo(s)' : ''}.`
    : partialDraft
      ? `Write ONLY the continuation that follows immediately after the user's partial message.`
      : `Write the user's next message.`
  const promptText = `Scene brief:\n${scene.brief}\n\n---\n\nTranscript of the latest lines:\n${transcript}${steer}${imageNote}${draftBlock}${refineBlock}\n\n---\n\n${taskLine}`
  const userContent: string | ContentPart[] = pictures.length
    ? [...pictures, { type: 'text' as const, text: promptText }]
    : promptText

  const systemPrompt = refineInstruction ? REFINE_SYSTEM : partialDraft ? CONTINUE_SYSTEM : SYSTEM

  const req = {
    messages: [
      { role: 'system' as const, content: systemPrompt },
      {
        role: 'user' as const,
        content: userContent,
      },
    ],
    temperature: 0.8,
    maxTokens,
    topP: 0.95,
    // A guess needs no thinking, and a model that thinks anyway would burn the short budget.
    thinking: 'off' as const,
  }
  const streamed = await runReplyStream(
    cfg,
    req,
    signal,
    { onFrame: (frame) => onText(clean(frame.text)) },
    { interactive: false, suggestion: true },
  )
  if (streamed.error) throw streamed.error
  return clean(streamed.text) || null
}

function clean(raw: string) {
  // Some templates open <think> themselves, so only the closing tag shows up.
  const parts = raw.split(/<\/think>/i)
  const answer = parts.length > 1 ? parts[parts.length - 1] : raw.replace(/<think>[\s\S]*$/i, '')
  const text = answer.trim()
  // Quotes are taken off only when they wrap the whole message: one that ends a line of
  // speech, as in *nods* "Let's go.", belongs to it.
  const wrapped = /^(["\u201c\u00ab])([^"\u201c\u201d\u00ab\u00bb]*)(["\u201d\u00bb])$/.exec(text)
  return wrapped ? wrapped[2].trim() : text
}
