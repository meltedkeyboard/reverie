import * as SplashScreen from 'expo-splash-screen'
import { Component, type ReactNode } from 'react'
import { Pressable, Share, StyleSheet, Text, View } from 'react-native'

import { t } from '@/i18n'
import { colors, fonts } from '@/theme'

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

  reportError = () => {
    const { error } = this.state
    if (!error) return
    const details = [error.name, error.message, error.stack].filter(Boolean).join('\n\n')
    Share.share({ message: details }).catch(() => {})
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    return (
      <View style={styles.screen}>
        <Text style={styles.title}>{t('startup.dbFailedTitle')}</Text>
        <Text style={styles.text}>{error.message}</Text>
        <View style={styles.actions}>
          <Pressable style={styles.primaryButton} onPress={this.reload}>
            <Text style={styles.primaryLabel}>Reload</Text>
          </Pressable>
          <Pressable style={styles.secondaryButton} onPress={this.reportError}>
            <Text style={styles.secondaryLabel}>Report error</Text>
          </Pressable>
        </View>
      </View>
    )
  }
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
})
