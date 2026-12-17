import { useState } from 'react'

import { BackupTreeSheet } from '@/components/overlays/BackupTreeSheet'
import { useDatabase } from '@/db/provider'
import { useTranslation } from '@/i18n'
import { importBackup, markExistingPersonas, readBackup, type OpenedBackup } from '@/lib/transfer/backup'
import type { Selection } from '@/lib/transfer/backupSelection'
import { reportError } from '@/lib/transfer/report'
import { showInfoPanel } from '@/lib/ui/infoSheet'

// Bringing backups in: the opened files, the sheet with what to take from each, and the done panel.
// `pick` asks for a file; `open` takes ones that came by themselves (several characters
// dropped at once, a file opened from Files), whose sheets then come one after another.
export function useBackupImport(onImported?: () => void) {
  const db = useDatabase()
  const { t } = useTranslation()
  const [queue, setQueue] = useState<OpenedBackup[]>([])
  const [importing, setImporting] = useState(false)
  const current = queue[0] ?? null

  const open = async (read: () => Promise<OpenedBackup[]>) => {
    setImporting(true)
    try {
      // The personas the device has already are marked: the import takes those instead.
      const opened = await Promise.all((await read()).map((backup) => markExistingPersonas(db, backup)))
      setQueue((prev) => [...prev, ...opened])
    } catch (err) {
      reportError(t('settings.importFailedTitle'), err)
    } finally {
      setImporting(false)
    }
  }

  const next = () => setQueue((prev) => prev.slice(1))

  const run = async (selection: Selection) => {
    const backup = current
    next()
    if (!backup) return
    setImporting(true)
    try {
      const res = await importBackup(db, backup, selection)
      showInfoPanel({
        title: t('settings.importDoneTitle'),
        text: t('settings.importDoneMessage', { characters: res.characters, rooms: res.rooms, chats: res.chats, personas: res.personas }),
        buttons: [{ label: t('common.done'), onPress: () => {} }],
      })
      onImported?.()
    } catch (err) {
      reportError(t('settings.importFailedTitle'), err)
    } finally {
      setImporting(false)
    }
  }

  const sheet = <BackupTreeSheet tree={current?.tree ?? null} confirmLabel={t('settings.importJson')} onConfirm={run} onClose={next} />

  return {
    importing,
    pick: () => open(async () => {
      const opened = await readBackup()
      return opened ? [opened] : []
    }),
    open,
    sheet,
  }
}