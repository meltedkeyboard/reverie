import { Linking } from 'react-native'
import { useRouter } from 'expo-router'
import { SymbolView } from 'expo-symbols'

import { InfoPanel } from '@/components/common/InfoPanel'
import { useHomeWallpaperAccent } from '@/components/chrome/ChatChrome'
import { useTranslation } from '@/i18n'
import { useColors } from '@/theme'

export default function LanguageSheetScreen() {
  const { t } = useTranslation()
  const router = useRouter()
  const colors = useColors()
  // The app's accent, whatever mode it is in: theme, custom color, or dynamic wallpaper.
  const wallpaperAccent = useHomeWallpaperAccent()
  const accentColor = wallpaperAccent?.accent ?? colors.accent

  const handleOpenSettings = () => {
    router.back()
    void Linking.openSettings()
  }

  return (
    <InfoPanel
      title={t('settings.languageSheetTitle')}
      text={t('settings.languageSheetBody')}
      icon={<SymbolView name="globe" tintColor={accentColor} style={{ width: 132, height: 132 }} />}
      buttons={[{ label: t('settings.openSystemSettings'), onPress: handleOpenSettings }]}
    />
  )
}