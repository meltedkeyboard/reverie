import { Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useRouter } from 'expo-router'

import { useTranslation } from '@/i18n'
import { FONTS } from '@/lib/core/platform'
import { selectionAsync } from '@/lib/ui/haptics'
import { type Colors, ON_ACCENT, useStyles } from '@/theme'

export default function LanguageSheetScreen() {
  const { t } = useTranslation()
  const styles = useStyles(makeStyles)
  const insets = useSafeAreaInsets()
  const router = useRouter()

  const handleOpenSettings = () => {
    selectionAsync()
    router.back()
    void Linking.openSettings()
  }

  return (
    <View style={[styles.container, { paddingBottom: Math.max(insets.bottom, 24) }]}>
      <View style={styles.content}>
        <Text style={styles.title}>{t('settings.languageSheetTitle')}</Text>
        <Text style={styles.body}>{t('settings.languageSheetBody')}</Text>
      </View>

      <Pressable onPress={handleOpenSettings} style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}>
        <Text style={styles.buttonText}>{t('settings.openSystemSettings')}</Text>
      </Pressable>
    </View>
  )
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    container: {
      flex: 1,
      justifyContent: 'space-between',
      paddingHorizontal: 20,
      paddingTop: 24,
    },
    content: {
      gap: 12,
    },
    title: {
      color: colors.text,
      fontFamily: FONTS.prose,
      fontSize: 24,
      lineHeight: 30,
      textAlign: 'center',
    },
    body: {
      color: colors.textMuted,
      fontSize: 17,
      lineHeight: 24,
    },
    button: {
      height: 48,
      borderRadius: 26,
      backgroundColor: colors.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    buttonPressed: {
      opacity: 0.85,
    },
    buttonText: {
      color: ON_ACCENT,
      fontSize: 16,
      fontWeight: '600',
    },
  })
