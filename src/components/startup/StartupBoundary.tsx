import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite'
import * as SplashScreen from 'expo-splash-screen'
import { Component, useState, type ReactNode } from 'react'
import { Alert, Pressable, Share, StyleSheet, Text, View } from 'react-native'

import { BackupTreeSheet } from '@/components/overlays/BackupTreeSheet'
import { ShimmerText } from '@/components/visuals/ShimmerText'
import { LocaleContextProvider, t } from '@/i18n'
import { databaseDirectory, eraseDatabaseFiles } from '@/lib/core/storage'
import { buildBackupArchive } from '@/lib/transfer/backup'
import { buildTree, type BackupTree, type Selection } from '@/lib/transfer/backupSelection'
import { saveFile } from '@/lib/transfer/download'
import { colors, fonts, ThemeContextProvider } from '@/theme'

type Props = { children: ReactNode }
type State = { error: Error | null }

// The database opens before anything can render, and DatabaseProvider reports a
// failure by throwing. Without this the screen would just stay empty, with the
// reason visible only in the console.
export class StartupBoundary extends Component<Props, State> {
  state: State = { error: null }

  // The splash waits for the app to draw; an app that failed to start never will.
  componentDidCatch() {
    SplashScreen.hideAsync().catch(() => {})
  }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  reload = () => {
    this.setState({ error: null })
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    return <StartupErrorView error={error} onReload={this.reload} />
  }
}

function StartupErrorView({ error, onReload }: { error: Error; onReload: () => void }) {
  const [exportState, setExportState] = useState<{ db: SQLiteDatabase; tree: BackupTree } | null>(null)
  const [exporting, setExporting] = useState(false)

  const reportError = () => {
    const details = [error.name, error.message, error.stack].filter(Boolean).join('\n\n')
    Share.share({ message: details }).catch(() => {})
  }

  const openExportSheet = async () => {
    let db: SQLiteDatabase | null = null
    try {
      db = await openDatabaseAsync('reverie.db', { useNewConnection: true }, databaseDirectory())
      const [characters, rooms, chats, personas] = await Promise.all([
        db.getAllAsync<{ id: number; name: string; avatar: string | null; groupId: number | null; groupName: string | null }>(
          `SELECT c.id, c.name, c.avatar, c.group_id AS groupId, g.name AS groupName
           FROM characters c LEFT JOIN character_groups g ON g.id = c.group_id
           ORDER BY COALESCE(g.sort_order, c.sort_order), c.group_id IS NULL DESC, c.sort_order, c.id`
        ),
        db.getAllAsync<{ id: number; name: string }>('SELECT id, name FROM rooms ORDER BY sort_order, id'),
        db.getAllAsync<{ id: number; characterId: number | null; roomId: number | null; personaId: number | null; title: string | null }>(
          'SELECT id, character_id AS characterId, room_id AS roomId, persona_id AS personaId, title FROM chats ORDER BY id'
        ),
        db.getAllAsync<{ id: number; name: string; avatar: string | null; isDefault: number }>(
          'SELECT id, name, avatar, is_default AS isDefault FROM personas ORDER BY id'
        ),
      ])
      const tree = buildTree({
        characters: characters.map((c) => ({
          ...c,
          group: c.groupId ? { id: c.groupId, name: c.groupName } : undefined,
        })),
        rooms,
        chats,
        personas,
      })
      setExportState({ db, tree })
    } catch (err) {
      await db?.closeAsync().catch(() => {})
      Alert.alert(t('startup.exportFailed'), err instanceof Error ? err.message : String(err))
    }
  }

  const closeExportSheet = () => {
    const db = exportState?.db
    setExportState(null)
    db?.closeAsync().catch(() => {})
  }

  const confirmExport = async (selection: Selection) => {
    const db = exportState?.db
    setExportState(null)
    if (!db) return
    setExporting(true)
    try {
      const zip = await buildBackupArchive(db, selection)
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      await saveFile(`reverie-backup-${stamp}.zip`, zip, 'application/zip')
    } catch (err) {
      Alert.alert(t('startup.exportFailed'), err instanceof Error ? err.message : String(err))
    } finally {
      setExporting(false)
      db.closeAsync().catch(() => {})
    }
  }

  const eraseDatabase = () => {
    Alert.alert(
      t('startup.eraseTitle'),
      t('startup.eraseMessage'),
      [
        { text: t('startup.eraseCancel'), style: 'cancel' },
        {
          text: t('startup.eraseConfirm'),
          style: 'destructive',
          onPress: () => {
            try {
              eraseDatabaseFiles()
              onReload()
            } catch (err) {
              Alert.alert(t('startup.eraseFailed'), err instanceof Error ? err.message : String(err))
            }
          },
        },
      ]
    )
  }

  return (
    <View style={styles.screen}>
      <Text style={styles.title}>{t('startup.dbFailedTitle')}</Text>
      <Text style={styles.text}>{error.message}</Text>
      <View style={styles.actions}>
        <Pressable style={styles.primaryButton} onPress={onReload}>
          <Text style={styles.primaryLabel}>Reload</Text>
        </Pressable>
        <Pressable style={styles.secondaryButton} onPress={reportError}>
          <Text style={styles.secondaryLabel}>Report error</Text>
        </Pressable>
      </View>
      <View style={styles.footer}>
        <Text style={styles.footerHint}>{t('startup.recoveryHint')}</Text>
        <View style={styles.links}>
          <Pressable style={styles.linkButton} onPress={openExportSheet} disabled={exporting}>
            {exporting ? (
              <ThemeContextProvider theme="default" setTheme={() => {}} mode="system" setMode={() => {}} accent={null}>
                <ShimmerText text={t('startup.exportBackup')} style={styles.linkLabel} />
              </ThemeContextProvider>
            ) : (
              <Text style={styles.linkLabel}>{t('startup.exportBackup')}</Text>
            )}
          </Pressable>
          <Pressable style={styles.linkButton} onPress={eraseDatabase}>
            <Text style={styles.linkLabel}>{t('startup.eraseDatabase')}</Text>
          </Pressable>
        </View>
      </View>
      <LocaleContextProvider preference="system" setPreference={() => {}}>
        <ThemeContextProvider theme="default" setTheme={() => {}} mode="system" setMode={() => {}} accent={null}>
          <BackupTreeSheet
            tree={exportState?.tree ?? null}
            confirmLabel={t('startup.exportLabel')}
            onConfirm={confirmExport}
            onClose={closeExportSheet}
          />
        </ThemeContextProvider>
      </LocaleContextProvider>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 32,
    backgroundColor: colors.bg,
  },
  title: { color: colors.text, fontFamily: fonts.prose, fontSize: 21, textAlign: 'center' },
  text: { color: colors.textMuted, fontSize: 15, lineHeight: 21, textAlign: 'center' },
  actions: { flexDirection: 'row', gap: 12, marginTop: 8, width: '100%' },
  primaryButton: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: colors.accent,
  },
  primaryLabel: { color: colors.bg, fontSize: 15, fontWeight: '600' },
  secondaryButton: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.textFaint,
  },
  secondaryLabel: { color: colors.text, fontSize: 15, fontWeight: '500' },
  footer: {
    position: 'absolute',
    bottom: 40,
    left: 32,
    right: 32,
    alignItems: 'center',
    gap: 6,
  },
  footerHint: { color: colors.textFaint, fontSize: 12, textAlign: 'center' },
  links: { flexDirection: 'row', gap: 20 },
  linkButton: { paddingVertical: 6, paddingHorizontal: 4 },
  linkLabel: { color: colors.textMuted, fontSize: 14 },
})
