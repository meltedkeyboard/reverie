import { Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useRouter } from 'expo-router'
import { SymbolView } from 'expo-symbols'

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
      <Text style={styles.title}>{t('settings.languageSheetTitle')}</Text>

      <View style={styles.middle}>
        <View pointerEvents="none" style={styles.globeLayer}>
          <SymbolView
            name="globe"
            tintColor={styles.globeIcon.tintColor}
            style={styles.globeIcon}
          />
        </View>
        <Text style={styles.body}>{t('settings.languageSheetBody')}</Text>
      </View>

      <Pressable
        onPress={handleOpenSettings}
        style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
      >
        <Text style={styles.buttonText}>{t('settings.openSystemSettings')}</Text>
      </Pressable>
    </View>
  )
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    container: {
      flex: 1,
      paddingHorizontal: 20,
      paddingTop: 24,
    },
    title: {
      color: colors.text,
      fontFamily: FONTS.prose,
      fontSize: 24,
      lineHeight: 30,
      textAlign: 'center',
    },
    middle: {
      flex: 1,
      minHeight: 156,
      paddingVertical: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    globeLayer: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      alignItems: 'center',
      justifyContent: 'center',
    },
    globeIcon: {
      width: 132,
      height: 132,
      tintColor: colors.accent,
      opacity: 0.16,
    },
    body: {
      width: '100%',
      color: colors.textMuted,
      fontSize: 17,
      lineHeight: 24,
      textAlign: 'center',
      zIndex: 1,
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