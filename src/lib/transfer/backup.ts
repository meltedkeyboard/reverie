import type { SQLiteDatabase } from 'expo-sqlite'

import { backgroundToneOf, CHARACTER_COLUMNS, DEFAULT_SAMPLING, insertCharacter, type BackgroundEffect, type BackgroundTone, type ThinkingMode } from '@/db/characters'
import { MESSAGE_COLUMNS } from '@/db/messages'
import { DEFAULT_MEMBER, DEFAULT_ROOM, insertRoom, ROOM_COLUMNS, type FloorMode } from '@/db/rooms'
import { addServer, DEFAULT_SERVER, loadServers, loadSettings } from '@/db/prefs/settings'
import { t } from '@/i18n'
import { pickBackupFile } from '@/lib/transfer/pickBackup'
import { avatarByteSize, readAvatarBytes, removeAllAvatars, writeAvatarBase64, writeAvatarBytes, type ImageKind } from '@/lib/images/avatars'
import { isArchive, packArchive, unpackArchive } from '@/lib/transfer/backupArchive'
import { addToGallery, type NewGalleryItem } from '@/db/gallery'
import { loadDrafts, saveDrafts } from '@/db/drafts'
import { insertGroup } from '@/db/groups'
import { insertPersona, notifyPersonasChanged } from '@/db/personas'
import { dumpLorebooks, writeLorebook, type LoreEntryFields, type LoreLinks } from '@/db/lorebooks'
import { applySelection, buildTree, type BackupTree, type Selection } from '@/lib/transfer/backupSelection'
import { saveFile } from '@/lib/transfer/download'
import { fromByteArray } from 'base64-js'
import { strFromU8 } from 'fflate'

import { extensionOf } from '@/lib/images/media'
import { errorMessage } from '@/lib/core/errors'
import { notifyTransferDone } from '@/lib/notifications/events'
import { withBackgroundTask } from '@/lib/notifications/service'

// 18: each chat's unsent draft. 17: the user's notes on each persona. 16: the user's notes on each room. 15: whether a character is in the archive. 14: each character's gallery. 13: a room member's secret and feelings, a room's plot twists, where each scene stands,
// each chat's long memory and direction, and lorebooks. 12: the wishes replies were refined with. 11: the user's notes on each character. 10: personas, and the chats point at theirs. 9: a zip of JSON files and pictures. Up to 8
// it was one JSON file with the pictures in base64.
const BACKUP_VERSION = 18

export type BackupProgressStage = 'idle' | 'packing' | 'done'

export type BackupProgress = {
  active: boolean
  stage: BackupProgressStage
  progress: number
}

const LONG_MEDIA_BYTES = 15 * 1024 * 1024
const LONG_FILE_COUNT = 30
const LONG_MESSAGE_COUNT = 2000
const LONG_ENTITY_COUNT = 100

let currentBackupProgress: BackupProgress = { active: false, stage: 'idle', progress: 0 }
let backupProgressTimer: ReturnType<typeof setTimeout> | undefined
let backupRunId = 0
const backupProgressListeners = new Set<() => void>()

export function getBackupProgress(): BackupProgress {
  return currentBackupProgress
}

export function subscribeBackupProgress(fn: () => void): () => void {
  backupProgressListeners.add(fn)
  return () => {
    backupProgressListeners.delete(fn)
  }
}

function setBackupProgress(next: BackupProgress) {
  clearTimeout(backupProgressTimer)
  currentBackupProgress = next
  backupProgressListeners.forEach((fn) => fn())
}

type BackupCharacter = {
  id: number
  name: string
  avatar: string | null
  // Backups from before originals were kept leave these out.
  avatarOriginal?: string | null
  avatarCrop?: string | null
  systemPrompt: string
  greeting: string
  // Backups from before notes leave them out.
  notes?: string
  temperature: number
  maxTokens: number
  // Backups from before the thinking budget leave it out.
  reasoningBudget?: number
  topP: number
  replyLimit: number | null
  thinking?: ThinkingMode
  // Backups from before chat backgrounds leave these out.
  background?: string | null
  backgroundOriginal?: string | null
  backgroundCrop?: string | null
  backgroundEffect?: BackgroundEffect
  backgroundIntensity?: number
  backgroundBubbleTransparency?: number
  backgroundBubbleGlass?: boolean
  // Backups from before the tone leave it out.
  backgroundTone?: BackgroundTone
  createdAt: number
  // The group the character was in and its place there, top down. Backups from before
  // groups leave it out.
  group?: BackupGroupSlot
  // Version 14: the pictures and videos of its gallery, in their order.
  gallery?: BackupGalleryItem[]
  // Version 15: when it was put in the archive, which it goes back into.
  archivedAt?: number | null
}

type BackupGalleryItem = { file: string; width: number | null; height: number | null }

type BackupGroupSlot = { id: number; name: string | null; position: number }

// Backups from before rooms have no roomId, and every chat has a character.
type BackupChat = {
  id: number
  characterId: number | null
  roomId?: number | null
  title: string | null
  createdAt: number
  thinking?: ThinkingMode | null
  // Backups from before personas leave it out.
  personaId?: number | null
  // Version 13: where a scene stands now.
  sceneState?: string | null
  // Version 13: the long memory, the id of the last message it covers, and the direction.
  recap?: string | null
  recapUpto?: number
  direction?: string | null
  suggestionDirection?: string | null
  // Version 18: what was typed into the chat's field and not sent yet.
  draft?: string | null
}

// Version 13.
type BackupLorebook = {
  id: number
  name: string
  description: string
  scanDepth: number
  budget: number
  createdAt: number
  entries: LoreEntryFields[]
  links: LoreLinks
}

type BackupPersona = {
  id: number
  name: string
  avatar: string | null
  avatarOriginal: string | null
  avatarCrop: string | null
  description: string
  // Version 17: the user's own notes on the persona.
  notes?: string
  isDefault: boolean | number
  createdAt: number
}

type BackupRoom = {
  id: number
  name: string
  scenario: string
  opening: string
  // Version 16: the user's own notes on the room.
  notes?: string
  userName: string
  floor: FloorMode
  maxChain: number
  director: number | boolean
  // Version 13.
  plot?: number
  background: string | null
  backgroundOriginal?: string | null
  backgroundCrop?: string | null
  backgroundEffect: BackgroundEffect
  backgroundIntensity: number
  backgroundBubbleTransparency: number
  backgroundBubbleGlass?: boolean
  backgroundTone?: BackgroundTone
  createdAt: number
}

type BackupMember = {
  roomId: number
  characterId: number
  position: number
  talkativeness: number
  perception: number
  triggers: string
  muted: number
  present: number
  // Version 13.
  secret?: string
  bonds?: string
}

type BackupMessage = {
  id: number
  chatId: number
  role: string
  content: string
  // Version 9: a list of files in the zip's attachments folder. Up to 8 a JSON string with
  // the pictures in base64.
  images?: string | { file: string; width: number; height: number }[] | null
  // Backups from before a message could have several pictures hold one.
  image?: string | null
  imageWidth?: number | null
  imageHeight?: number | null
  variants: string | null
  variant: number
  thoughts: string | null
  // Version 12: the wishes the versions were refined with.
  refines?: string | null
  createdAt: number
  // Room fields; character ids inside them are remapped on import.
  speakerId?: number | null
  kind?: string
  addressees?: string | null
  audience?: string | null
  overheard?: string | null
  absent?: string | null
}

type Backup = {
  app: string
  characters: BackupCharacter[]
  rooms?: BackupRoom[]
  roomMembers?: BackupMember[]
  chats: BackupChat[]
  messages: BackupMessage[]
  personas?: BackupPersona[]
  lorebooks?: BackupLorebook[]
  // Only in the old single-file backups: the pictures by name, in base64.
  avatars?: Record<string, string>
  settings?: { baseUrl?: string; model?: string }
}

// The personas as the export takes them: top down like their screen.
const PERSONA_ROWS = `SELECT id, name, avatar, avatar_original AS avatarOriginal, avatar_crop AS avatarCrop, description, notes,
  is_default AS isDefault, created_at AS createdAt FROM personas ORDER BY sort_order DESC, id DESC`

// The tree the export sheet shows: characters and rooms with their chats and the personas, from the database.
export async function loadBackupTree(db: SQLiteDatabase): Promise<BackupTree> {
  // Top down like the home list, so a group stands where it does there.
  const rows = await db.getAllAsync<{ id: number; name: string; avatar: string | null; archivedAt: number | null; groupId: number | null; groupName: string | null }>(
    `SELECT c.id, c.name, c.avatar, c.archived_at AS archivedAt, c.group_id AS groupId, g.name AS groupName
     FROM characters c LEFT JOIN character_groups g ON g.id = c.group_id
     ORDER BY COALESCE(g.sort_order, c.sort_order) DESC, c.group_id IS NULL, c.sort_order DESC, c.id DESC`
  )
  const characters = rows.map(({ groupId, groupName, ...c }) => ({ ...c, group: groupId === null ? null : { id: groupId, name: groupName } }))
  const rooms = await db.getAllAsync<{ id: number; name: string }>('SELECT id, name FROM rooms ORDER BY sort_order, id')
  const chats = await db.getAllAsync<{
    id: number
    characterId: number | null
    roomId: number | null
    personaId: number | null
    title: string | null
    messageCount: number
  }>(
    `SELECT ch.id, ch.character_id AS characterId, ch.room_id AS roomId, ch.persona_id AS personaId, ch.title,
            (SELECT COUNT(*) FROM messages m WHERE m.chat_id = ch.id) AS messageCount
     FROM chats ch ORDER BY ch.sort_order, ch.id`
  )
  const personas = await db.getAllAsync<BackupPersona>(PERSONA_ROWS)
  return buildTree({ characters, rooms, chats, personas })
}

// One character with all its chats and the personas they are held in, for a card dragged out of the list.
export async function characterSelection(db: SQLiteDatabase, id: number): Promise<Selection> {
  const chats = await db.getAllAsync<{ id: number; personaId: number | null }>(
    'SELECT id, persona_id AS personaId FROM chats WHERE character_id = ? AND room_id IS NULL',
    id
  )
  return {
    characters: new Set([id]),
    rooms: new Set(),
    chats: new Set(chats.map((chat) => chat.id)),
    personas: new Set(chats.flatMap((chat) => (chat.personaId ? [chat.personaId] : []))),
  }
}

// One room with its cast, its scenes and the personas they are held in. The members come as
// characters without their own chats: a room member without its character would drop out.
export async function roomSelection(db: SQLiteDatabase, id: number): Promise<Selection> {
  const members = await db.getAllAsync<{ characterId: number }>('SELECT character_id AS characterId FROM room_members WHERE room_id = ?', id)
  const scenes = await db.getAllAsync<{ id: number; personaId: number | null }>(
    'SELECT id, persona_id AS personaId FROM chats WHERE room_id = ?',
    id
  )
  return {
    characters: new Set(members.map((m) => m.characterId)),
    rooms: new Set([id]),
    chats: new Set(scenes.map((scene) => scene.id)),
    personas: new Set(scenes.flatMap((scene) => (scene.personaId ? [scene.personaId] : []))),
  }
}

// A room as a file of its own, named after it, the way a character goes out as its card:
// the same archive a backup is, which opening it in Reverie imports.
export async function exportRoom(db: SQLiteDatabase, room: { id: number; name: string }) {
  const zip = await buildBackupArchive(db, await roomSelection(db, room.id))
  const name = room.name.replace(/[\\/:*?"<>|]/g, '').trim() || 'room'
  return saveFile(`${name}.reverie`, zip, 'application/zip')
}

// Everything when `selection` is left out.
export async function exportBackup(db: SQLiteDatabase, selection?: Selection) {
  return withBackgroundTask('reverie.backupExport', async () => {
    try {
      const zip = await buildBackupArchive(db, selection)
      const saved = await saveFile(`reverie-backup-${fileStamp(new Date())}.zip`, zip, 'application/zip')
      if (saved) {
        notifyTransferDone({
          tag: 'backup',
          ok: true,
          title: t('notifications.backupExportDoneTitle'),
          body: t('notifications.backupExportDoneBody', { name: saved.name }),
          route: '/settings',
        })
      }
      // The archive's own length is the size of what went out; where it was saved and under
      // which name the user picked are theirs to say.
      return saved ? { ...saved, bytes: zip.byteLength } : null
    } catch (err) {
      notifyTransferDone({
        tag: 'backup',
        ok: false,
        title: t('notifications.backupFailedTitle'),
        body: errorMessage(err),
        route: '/settings',
      })
      throw err
    }
  })
}

// A byte count as a person reads it: whole numbers up to a megabyte, one decimal past that.
export function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  const mb = bytes / (1024 * 1024)
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`
}

// The local date and time down to the second, so backups made the same day do not take
// each other's name. Dashes rather than colons, which Windows does not allow in a name.
function fileStamp(date: Date) {
  const two = (n: number) => String(n).padStart(2, '0')
  const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
  return `${day}_${two(date.getHours())}-${two(date.getMinutes())}-${two(date.getSeconds())}`
}

export async function buildBackupArchive(db: SQLiteDatabase, selection?: Selection) {
  await saveDrafts()
  const all = {
    characters: await db.getAllAsync<{
      id: number
      avatar: string | null
      avatarOriginal: string | null
      background: string | null
      backgroundOriginal: string | null
      groupId: number | null
      sortOrder: number
    }>(
      // Bottom up like the home list, a group's members together where the group stands: an
      // import puts each character it adds on top, and a group where its top member landed.
      // Ordered by their own sort_order alone, which in a group is only the place within it,
      // the members came in first and their groups sank to the bottom.
      `SELECT ${CHARACTER_COLUMNS}, group_id AS groupId, sort_order AS sortOrder FROM characters c
       ORDER BY COALESCE((SELECT g.sort_order FROM character_groups g WHERE g.id = c.group_id), c.sort_order),
         c.group_id IS NULL DESC, c.sort_order, c.id`
    ),
    rooms: await db.getAllAsync<{ id: number; background: string | null; backgroundOriginal: string | null }>(
      `SELECT ${ROOM_COLUMNS} FROM rooms ORDER BY sort_order, id`
    ),
    roomMembers: await db.getAllAsync<{ roomId: number; characterId: number }>(
      `SELECT room_id AS roomId, character_id AS characterId, position, talkativeness, perception, triggers, muted, present, secret, bonds
       FROM room_members ORDER BY room_id, position`
    ),
    chats: await db.getAllAsync<{
      id: number
      characterId: number | null
      roomId: number | null
      personaId: number | null
      title: string | null
      thinking?: ThinkingMode | null
    }>(
      `SELECT ch.id, ch.character_id AS characterId, ch.room_id AS roomId, ch.persona_id AS personaId, ch.title, ch.created_at AS createdAt, ch.thinking,
         ch.scene_state AS sceneState, ch.recap, ch.recap_upto AS recapUpto, ch.direction, ch.suggestion_direction AS suggestionDirection,
         d.text AS draft
       FROM chats ch
       LEFT JOIN chat_drafts d ON d.chat_id = ch.id
       ORDER BY ch.sort_order, ch.id`
    ),
    messages: await db.getAllAsync<{ id: number; chatId: number; images: string | null }>(`SELECT ${MESSAGE_COLUMNS} FROM messages ORDER BY id`),
    personas: (await db.getAllAsync<BackupPersona>(PERSONA_ROWS)).map((p) => ({ ...p, isDefault: Boolean(p.isDefault) })),
  }
  const picked = selection ? applySelection(all, selection) : all
  const { rooms = [], roomMembers = [], chats, personas = [] } = picked
  const groupSlots = selection?.keepGroups === false ? new Map<number, BackupGroupSlot>() : await loadGroupSlots(db)
  const galleries = await loadGalleries(db)
  const characters = picked.characters.map(({ groupId: _groupId, sortOrder: _sortOrder, ...character }) => {
    const group = groupSlots.get(character.id)
    const gallery = galleries.get(character.id)
    return { ...character, ...(group ? { group } : null), ...(gallery ? { gallery } : null) }
  })
  const messages = picked.messages.map((row) => (row.images ? { ...row, images: JSON.parse(row.images) } : row))
  // The lorebooks of what goes, each with only the owners that go along; all of them in a
  // whole backup, those used by nobody included.
  const characterKept = new Set(characters.map((c) => c.id))
  const roomKept = new Set(rooms.map((r) => (r as { id: number }).id))
  const lorebooks = (await dumpLorebooks(db))
    .map((book) => ({
      ...book,
      links: {
        characterIds: book.links.characterIds.filter((id) => characterKept.has(id)),
        roomIds: book.links.roomIds.filter((id) => roomKept.has(id)),
      },
    }))
    .filter((book) => !selection || book.links.characterIds.length + book.links.roomIds.length > 0)
  const { baseUrl, model } = await loadSettings(db)

  // Every picture a character or a room points at, the originals too, once each.
  const wanted = new Map<string, { kind: ImageKind; name: string; size: number }>()
  const want = (name: string | null, kind: ImageKind) => {
    if (!name) return
    const key = `${kind}/${name}`
    if (wanted.has(key)) return
    const size = avatarByteSize(name, kind)
    if (size > 0) wanted.set(key, { kind, name, size })
  }
  for (const character of characters) {
    want(character.avatar, 'avatars')
    want(character.avatarOriginal, 'avatars')
    want(character.background, 'backgrounds')
    want(character.backgroundOriginal, 'backgrounds')
    for (const item of character.gallery ?? []) want(item.file, 'gallery')
  }
  for (const persona of personas) {
    want(persona.avatar, 'avatars')
    want(persona.avatarOriginal, 'avatars')
  }
  for (const room of rooms) {
    want(room.background, 'backgrounds')
    want(room.backgroundOriginal, 'backgrounds')
  }
  for (const message of messages) {
    for (const picture of (message.images as { file?: string; moving?: string }[] | null) ?? []) {
      want(picture.file ?? null, 'attachments')
      want(picture.moving ?? null, 'attachments')
    }
  }

  let mediaBytes = 0
  for (const item of wanted.values()) mediaBytes += item.size
  const jsonEntries = 1 + characters.length + rooms.length + chats.length + personas.length + lorebooks.length
  const showProgress =
    mediaBytes >= LONG_MEDIA_BYTES ||
    wanted.size >= LONG_FILE_COUNT ||
    messages.length >= LONG_MESSAGE_COUNT ||
    jsonEntries >= LONG_ENTITY_COUNT

  const runId = ++backupRunId
  let lastPct = -1
  if (showProgress) {
    setBackupProgress({ active: true, stage: 'packing', progress: 0 })
    // Yield one tick so the top pill enters immediately before heavy packing starts.
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  }

  const files = [...wanted.values()].map(({ kind, name, size }) => ({
    path: `${kind}/${name}`,
    size,
    read: () => readAvatarBytes(name, kind),
  }))

  // The API key is left out on purpose: the file usually ends up in a cloud drive.
  const manifest = { app: 'reverie', version: BACKUP_VERSION, exportedAt: new Date().toISOString(), settings: { baseUrl, model } }
  try {
    const zip = await packArchive(
      {
        manifest,
        characters: characters as (typeof characters[number] & { name: string })[],
        rooms: rooms as (typeof rooms[number] & { id: number; name: string })[],
        roomMembers: roomMembers as { roomId: number }[],
        chats: chats as { id: number; title: string | null }[],
        messages: messages as unknown as { chatId: number }[],
        personas,
        lorebooks,
        files,
      },
      showProgress
        ? (ratio) => {
            const clamped = Math.min(0.99, Math.max(0, ratio))
            const pct = Math.round(clamped * 100)
            if (pct === lastPct) return
            lastPct = pct
            setBackupProgress({ active: true, stage: 'packing', progress: clamped })
          }
        : undefined
    )
    if (showProgress) {
      setBackupProgress({ active: true, stage: 'done', progress: 1 })
      backupProgressTimer = setTimeout(() => {
        if (backupRunId === runId) setBackupProgress({ active: false, stage: 'idle', progress: 0 })
      }, 1600)
    }
    return zip
  } catch (err) {
    if (showProgress && backupRunId === runId) {
      setBackupProgress({ active: false, stage: 'idle', progress: 0 })
    }
    throw err
  }
}

// The gallery of every character that has one, in its order.
async function loadGalleries(db: SQLiteDatabase) {
  const rows = await db.getAllAsync<BackupGalleryItem & { characterId: number }>(
    'SELECT character_id AS characterId, file, width, height FROM character_gallery ORDER BY character_id, position, id'
  )
  const galleries = new Map<number, BackupGalleryItem[]>()
  for (const { characterId, ...item } of rows) {
    const list = galleries.get(characterId) ?? []
    list.push(item)
    galleries.set(characterId, list)
  }
  return galleries
}

// Each grouped character's group and place in it, the top member first.
async function loadGroupSlots(db: SQLiteDatabase) {
  const rows = await db.getAllAsync<{ id: number; groupId: number; name: string | null }>(
    `SELECT c.id, c.group_id AS groupId, g.name FROM characters c JOIN character_groups g ON g.id = c.group_id
     ORDER BY c.group_id, c.sort_order DESC, c.id DESC`
  )
  const slots = new Map<number, BackupGroupSlot>()
  const counts = new Map<number, number>()
  for (const row of rows) {
    const position = counts.get(row.groupId) ?? 0
    counts.set(row.groupId, position + 1)
    slots.set(row.id, { id: row.groupId, name: row.name, position })
  }
  return slots
}

// What a backup file holds, whichever form it came in: the zip, or the old single JSON file.
function openBackup(bytes: Uint8Array): { dump: Backup; file: (path: string) => string | Uint8Array | undefined } {
  try {
    if (isArchive(bytes)) {
      const { manifest, file, ...rest } = unpackArchive(bytes)
      return { dump: { ...(manifest as Backup), ...(rest as unknown as Backup) }, file }
    }
    // The old file: pictures by name only, so the folder in the path is dropped.
    const dump: Backup = JSON.parse(strFromU8(bytes))
    return { dump, file: (path) => dump.avatars?.[path.slice(path.indexOf('/') + 1)] }
  } catch {
    throw new Error(t('backup.corrupted'))
  }
}

export type OpenedBackup = ReturnType<typeof openBackup> & { tree: BackupTree }

// Picks a backup (a zip, or an older JSON file) and opens it; null when cancelled.
export async function readBackup(): Promise<OpenedBackup | null> {
  const bytes = await pickBackupFile()
  return bytes === null ? null : openBackupBytes(bytes)
}

// A backup that came some other way: dropped on the list or opened from Files.
export function openBackupBytes(bytes: Uint8Array): OpenedBackup {
  const opened = openBackup(bytes)
  const { dump } = opened
  if (dump.app !== 'reverie' || !Array.isArray(dump.characters)) {
    throw new Error(t('backup.notBackup'))
  }
  const tree = buildTree({ ...dump, chats: dump.chats ?? [], messages: dump.messages ?? [] })
  for (const node of [...tree.characters, ...tree.personas]) node.avatarUri = avatarPreview(opened.file, node.avatar)
  return { ...opened, tree }
}

// A persona is the same one when its name and description are: the import then takes the one
// the device has instead of making a second.
const personaKey = (persona: { name: string; description?: string | null }) => JSON.stringify([persona.name.trim(), (persona.description ?? '').trim()])

async function existingPersonas(db: SQLiteDatabase) {
  const rows = await db.getAllAsync<{ id: number; name: string; description: string }>('SELECT id, name, description FROM personas ORDER BY id')
  const byKey = new Map<string, number>()
  for (const row of rows) if (!byKey.has(personaKey(row))) byKey.set(personaKey(row), row.id)
  return byKey
}

// Marks the backup's personas the device already has, for the sheet to say so.
export async function markExistingPersonas(db: SQLiteDatabase, opened: OpenedBackup) {
  const existing = await existingPersonas(db)
  const byId = new Map((opened.dump.personas ?? []).map((p) => [p.id, p]))
  for (const node of opened.tree.personas) {
    const persona = byId.get(node.id)
    node.exists = persona ? existing.has(personaKey(persona)) : false
  }
  return opened
}

// A small still avatar of the backup as a data URL for the list; a big or moving one would
// only slow the sheet down, so the initial stands in for it.
const PREVIEW_LIMIT = 300 * 1024
function avatarPreview(file: (path: string) => string | Uint8Array | undefined, name: string | null | undefined) {
  const data = name ? file(`avatars/${name}`) : undefined
  if (!name || !data) return null
  const ext = extensionOf(name).toLowerCase()
  const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'jpg' || ext === 'jpeg' || ext === '' ? 'image/jpeg' : null
  if (!mime) return null
  if (typeof data === 'string') return data.length < PREVIEW_LIMIT * 1.4 ? `data:${mime};base64,${data}` : null
  return data.length < PREVIEW_LIMIT ? `data:${mime};base64,${fromByteArray(data)}` : null
}

// Adds the characters, rooms, chats and messages of an opened backup that `selection` keeps
// (all of them without it) as new rows alongside whatever is already in the database —
// nothing existing is touched or replaced.
export async function importBackup(
  db: SQLiteDatabase,
  opened: OpenedBackup,
  selection?: Selection
): Promise<{ characters: number; rooms: number; chats: number; personas: number }> {
  return withBackgroundTask('reverie.backupImport', async () => {
    try {
      const result = await runImportBackup(db, opened, selection)
      notifyTransferDone({
        tag: 'backup',
        ok: true,
        title: t('notifications.backupImportDoneTitle'),
        body: t('notifications.backupImportDoneBody'),
        route: '/',
      })
      return result
    } catch (err) {
      notifyTransferDone({
        tag: 'backup',
        ok: false,
        title: t('notifications.backupFailedTitle'),
        body: errorMessage(err),
        route: '/settings',
      })
      throw err
    }
  })
}

async function runImportBackup(
  db: SQLiteDatabase,
  opened: OpenedBackup,
  selection?: Selection
): Promise<{ characters: number; rooms: number; chats: number; personas: number }> {
  const { file } = opened
  const dump = selection ? applySelection({ ...opened.dump, chats: opened.dump.chats ?? [], messages: opened.dump.messages ?? [] }, selection) : opened.dump

  const characterIds = new Map<number, number>()
  const roomIds = new Map<number, number>()
  const chatIds = new Map<number, number>()
  const personaIds = new Map<number, number>()
  // The user (0) stays 0; a character that did not come along is dropped from the list.
  const remapIds = (json: string | null | undefined) => {
    if (!json) return null
    const ids: number[] = JSON.parse(json)
    const mapped = ids.flatMap((id) => (id === 0 ? [0] : characterIds.has(id) ? [characterIds.get(id)!] : []))
    return JSON.stringify(mapped)
  }
  const avatarNames = new Map<string, string>()
  let hasDrafts = false
  if (dump.chats?.some((chat) => chat.draft?.trim())) await saveDrafts()

  await db.withTransactionAsync(async () => {
    const importImage = async (name: string | null | undefined, kind: ImageKind = 'avatars') => {
      const data = name ? file(`${kind}/${name}`) : undefined
      if (!name || !data) return null
      let stored = avatarNames.get(`${kind}/${name}`) ?? null
      if (!stored) {
        // The time goes first, as in every stored name: the sweeps of attachments and the
        // gallery read a file's age from it.
        stored = `${Date.now()}-import-${Math.round(Math.random() * 1e6)}.${extensionOf(name) || 'jpg'}`
        if (typeof data === 'string') await writeAvatarBase64(stored, data, kind)
        else writeAvatarBytes(stored, data, kind)
        avatarNames.set(`${kind}/${name}`, stored)
      }
      return stored
    }

    // Bottom up, so the ones that come new keep their order at the top of the list.
    const existing = await existingPersonas(db)
    let hasDefault = (await db.getFirstAsync('SELECT id FROM personas WHERE is_default = 1 LIMIT 1')) !== null
    for (const persona of [...(dump.personas ?? [])].reverse()) {
      const same = existing.get(personaKey(persona))
      if (same) {
        personaIds.set(persona.id, same)
        continue
      }
      // The backup's default only becomes the device's when it has none.
      const isDefault = Boolean(persona.isDefault) && !hasDefault
      if (isDefault) hasDefault = true
      const id = await insertPersona(
        db,
        {
          name: persona.name,
          avatar: await importImage(persona.avatar),
          avatarOriginal: await importImage(persona.avatarOriginal),
          avatarCrop: persona.avatarCrop ?? null,
          description: persona.description ?? '',
          notes: persona.notes ?? '',
          isDefault,
        },
        persona.createdAt
      )
      existing.set(personaKey(persona), id)
      personaIds.set(persona.id, id)
    }

    for (const character of dump.characters) {
      // Backups from before a column existed leave it out.
      const id = await insertCharacter(
        db,
        {
          ...character,
          avatar: await importImage(character.avatar),
          avatarOriginal: await importImage(character.avatarOriginal),
          avatarCrop: character.avatarCrop ?? null,
          notes: character.notes ?? '',
          replyLimit: character.replyLimit ?? null,
          thinking: character.thinking === 'on' ? 'on' : 'off',
          reasoningBudget: character.reasoningBudget ?? DEFAULT_SAMPLING.reasoningBudget,
          background: await importImage(character.background, 'backgrounds'),
          backgroundOriginal: await importImage(character.backgroundOriginal, 'backgrounds'),
          backgroundCrop: character.backgroundCrop ?? null,
          backgroundEffect: character.backgroundEffect ?? 'blur',
          backgroundIntensity: character.backgroundIntensity ?? 0.5,
          backgroundBubbleTransparency: character.backgroundBubbleTransparency ?? 0.3,
          backgroundBubbleGlass: character.backgroundBubbleGlass ?? false,
          backgroundTone: backgroundToneOf(character.backgroundTone),
        },
        character.createdAt
      )
      characterIds.set(character.id, id)
      if (character.archivedAt) await db.runAsync('UPDATE characters SET archived_at = ? WHERE id = ?', [character.archivedAt, id])
      const gallery: NewGalleryItem[] = []
      for (const item of character.gallery ?? []) {
        const file = await importImage(item.file, 'gallery')
        if (file) gallery.push({ file, width: item.width ?? null, height: item.height ?? null })
      }
      await addToGallery(db, id, gallery)
    }

    // The groups come back with whichever of their characters came along, if two or more did.
    const groups = new Map<number, { name: string | null; members: { id: number; position: number }[] }>()
    for (const character of dump.characters) {
      const slot = selection?.keepGroups === false ? undefined : character.group
      if (!slot) continue
      const group = groups.get(slot.id) ?? { name: slot.name, members: [] }
      group.members.push({ id: characterIds.get(character.id)!, position: slot.position })
      groups.set(slot.id, group)
    }
    for (const { name, members } of groups.values()) {
      if (members.length < 2) continue
      await insertGroup(db, name, members.sort((a, b) => a.position - b.position).map((m) => m.id))
    }

    for (const room of dump.rooms ?? []) {
      const id = await insertRoom(
        db,
        {
          ...DEFAULT_ROOM,
          ...room,
          director: Boolean(room.director),
          plot: room.plot ?? 0,
          notes: room.notes ?? '',
          background: await importImage(room.background, 'backgrounds'),
          backgroundOriginal: await importImage(room.backgroundOriginal, 'backgrounds'),
          backgroundCrop: room.backgroundCrop ?? null,
          backgroundTone: backgroundToneOf(room.backgroundTone),
        },
        room.createdAt
      )
      roomIds.set(room.id, id)
    }

    for (const member of dump.roomMembers ?? []) {
      const roomId = roomIds.get(member.roomId)
      const characterId = characterIds.get(member.characterId)
      if (!roomId || !characterId) continue
      await db.runAsync(
        `INSERT OR IGNORE INTO room_members
           (room_id, character_id, position, talkativeness, perception, triggers, muted, present, secret, bonds)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          roomId,
          characterId,
          member.position ?? 0,
          member.talkativeness ?? DEFAULT_MEMBER.talkativeness,
          member.perception ?? DEFAULT_MEMBER.perception,
          member.triggers ?? '',
          member.muted ? 1 : 0,
          member.present === 0 ? 0 : 1,
          member.secret ?? '',
          member.bonds ?? '',
        ]
      )
    }

    for (const chat of dump.chats ?? []) {
      const roomId = chat.roomId ? roomIds.get(chat.roomId) : undefined
      const characterId = chat.characterId ? characterIds.get(chat.characterId) : undefined
      if (!roomId && !characterId) continue
      const res = await db.runAsync(
        'INSERT INTO chats (character_id, room_id, title, created_at, thinking, persona_id, scene_state, direction, suggestion_direction) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          roomId ? null : characterId!,
          roomId ?? null,
          chat.title,
          chat.createdAt,
          chat.thinking === 'on' ? 'on' : chat.thinking === 'off' ? 'off' : null,
          chat.personaId ? (personaIds.get(chat.personaId) ?? null) : null,
          roomId ? (chat.sceneState ?? null) : null,
          chat.direction ?? null,
          chat.suggestionDirection ?? null,
        ]
      )
      chatIds.set(chat.id, res.lastInsertRowId)
      const draft = chat.draft?.trim() ? chat.draft : null
      if (draft) {
        await db.runAsync('INSERT INTO chat_drafts (chat_id, text) VALUES (?, ?)', [res.lastInsertRowId, draft])
        hasDrafts = true
      }
    }

    for (const book of dump.lorebooks ?? []) {
      const links = {
        characterIds: book.links.characterIds.flatMap((id) => (characterIds.has(id) ? [characterIds.get(id)!] : [])),
        roomIds: book.links.roomIds.flatMap((id) => (roomIds.has(id) ? [roomIds.get(id)!] : [])),
      }
      // Part of a backup brings only the books of what it brings.
      if (selection && !links.characterIds.length && !links.roomIds.length) continue
      await writeLorebook(
        db,
        null,
        { name: book.name, description: book.description ?? '', scanDepth: book.scanDepth ?? 4, budget: book.budget ?? 1024 },
        book.entries ?? [],
        links,
        book.createdAt
      )
    }

    // The message's pictures as the JSON the database keeps, whichever way the backup held
    // them: files of the zip, or base64 in the row (older backups).
    const importImages = async (message: BackupMessage) => {
      let list: { file?: string; moving?: string; base64?: string; width: number; height: number }[] = []
      if (Array.isArray(message.images)) list = message.images
      else if (message.images) list = JSON.parse(message.images)
      else if (message.image) list = [{ base64: message.image, width: message.imageWidth ?? 0, height: message.imageHeight ?? 0 }]
      const kept = []
      for (const { file: name, moving, base64, width, height } of list) {
        let stored: string | null = null
        if (name) stored = await importImage(name, 'attachments')
        else if (base64) {
          stored = `${Date.now()}-import-${Math.round(Math.random() * 1e6)}.jpg`
          await writeAvatarBase64(stored, base64, 'attachments')
        }
        if (!stored) continue
        const movingStored = moving ? await importImage(moving, 'attachments') : null
        kept.push(movingStored ? { file: stored, width, height, moving: movingStored } : { file: stored, width, height })
      }
      return kept.length ? JSON.stringify(kept) : null
    }

    const messageIds = new Map<number, number>()
    for (const message of dump.messages ?? []) {
      const chatId = chatIds.get(message.chatId)
      if (!chatId) continue
      const inserted = await db.runAsync(
        `INSERT INTO messages (chat_id, role, content, images, variants, variant, thoughts, refines, created_at,
           speaker_id, kind, addressees, audience, overheard, absent)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          chatId,
          message.role,
          message.content,
          await importImages(message),
          message.variants ?? null,
          message.variant ?? 0,
          message.thoughts ?? null,
          message.refines ?? null,
          message.createdAt,
          message.speakerId ? (characterIds.get(message.speakerId) ?? null) : null,
          message.kind ?? 'say',
          remapIds(message.addressees),
          remapIds(message.audience),
          remapIds(message.overheard),
          remapIds(message.absent),
        ]
      )
      messageIds.set(message.id, inserted.lastInsertRowId)
    }

    // A chat's memory covers its messages up to one of them, which has a new id now.
    for (const chat of dump.chats ?? []) {
      const chatId = chatIds.get(chat.id)
      if (!chatId || !chat.recap?.trim()) continue
      const covered = (dump.messages ?? []).filter((m) => m.chatId === chat.id && m.id <= (chat.recapUpto ?? 0))
      const upto = covered.length ? (messageIds.get(covered[covered.length - 1].id) ?? 0) : 0
      await db.runAsync('UPDATE chats SET recap = ?, recap_upto = ? WHERE id = ?', [chat.recap, upto, chatId])
    }
  })

  if (hasDrafts) await loadDrafts(db)
  if (personaIds.size) notifyPersonasChanged()

  if (dump.settings?.baseUrl) {
    // Brought in only onto a device that has no server yet; the key never travels in a backup.
    if (!(await loadServers(db)).length) {
      await addServer(db, { ...DEFAULT_SERVER, baseUrl: dump.settings.baseUrl, model: dump.settings.model ?? '' })
    }
  }

  return { characters: characterIds.size, rooms: roomIds.size, chats: chatIds.size, personas: personaIds.size }
}

// Deletes every room, character, persona, chat, message and avatar, plus the server settings.
// Cascades take care of chats and messages; only the app_settings table and avatar files need
// clearing by hand.
export async function wipeAllData(db: SQLiteDatabase) {
  await db.withTransactionAsync(async () => {
    await db.execAsync('DELETE FROM rooms; DELETE FROM characters; DELETE FROM character_groups; DELETE FROM personas; DELETE FROM lorebooks; DELETE FROM app_settings;')
  })
  await loadDrafts(db)
  removeAllAvatars()
  notifyPersonasChanged()
}
