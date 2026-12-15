import { DarkTheme, DefaultTheme, Stack, ThemeProvider, type Theme } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { Suspense, useEffect, useMemo, type ReactNode } from 'react'
import { StyleSheet, useWindowDimensions, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { KeyboardProvider } from 'react-native-keyboard-controller'
import Animated, { interpolate, useAnimatedStyle, useSharedValue } from 'react-native-reanimated'

import { useSheetTones } from '@/components/overlays/BottomSheet'
import { DialogHost } from '@/components/overlays/DialogHost'
import { Sidebar } from '@/components/chrome/Sidebar'
import { SplashOverlay } from '@/components/startup/SplashOverlay'
import { StartupBoundary } from '@/components/startup/StartupBoundary'
import { TabBar } from '@/components/chrome/TabBar'
import { TitleBar } from '@/components/chrome/TitleBar'
import { ToastHost } from '@/components/overlays/ToastHost'
import { TopProgressHost } from '@/components/overlays/TopProgressHost'
import { IslandWatermark } from '@/components/chrome/IslandWatermark'
import { isConfirmDeleteEnabled } from '@/db/prefs/confirmDelete'
import { loadGalleryLayout } from '@/db/prefs/galleryLook'
import { loadListLook } from '@/db/prefs/listLook'
import { loadLongMemory } from '@/db/prefs/memory'
import { isAttachTimerEnabled, isDirectionEnabled, isPersonasEnabled } from '@/db/prefs/features'
import { isHapticsEnabled, isStreamHapticsEnabled, isSuggestionHapticsEnabled } from '@/db/prefs/haptics'
import { DatabaseProvider, useDatabase } from '@/db/provider'
import { loadLocalePreference, loadThemeMode, loadThemeName, saveLocalePreference, saveThemeMode, saveThemeName } from '@/db/prefs/settings'
import { CloudSyncProvider } from '@/hooks/features/useCloudSync'
import { NotificationsProvider } from '@/hooks/features/useNotifications'
import { useLayoutMode } from '@/hooks/util/useLayoutMode'
import { useScreenOrientation } from '@/hooks/util/useScreenOrientation'
import { useScreenPathname } from '@/hooks/util/useScreenPathname'
import { ViewerDepthContext } from '@/lib/images/viewer'
import { useStoredValue } from '@/hooks/util/useStoredFlag'
import { displayCornerRadius } from '../../modules/reverie-screen'
import { attachDetent, finishAttachSession } from '@/lib/chat/attachSession'
import { finishGalleryPick } from '@/lib/images/galleryPick'
import { finishSmbBrowserSession } from '@/lib/transfer/smbBrowserSession'
import { castDetent, finishCastSession } from '@/lib/chat/castSession'
import { finishThoughtSession, markThoughtClosing } from '@/lib/chat/thoughtSession'
import { ThoughtSheetHost } from '@/components/chat/ThoughtSheet'
import { SmbBrowserSheetHost } from '@/components/sync/SmbFolderBrowser'
import { cropSheetDetents, cropSheetDown } from '@/lib/images/avatarCropLook'
import { lookSheetDetents, lookSheetDown } from '@/lib/images/backgroundLook'
import { ChatTextProvider } from '@/lib/chat/chatText'
import { isElectron, isWeb } from '@/lib/core/platform'
import { liquidGlass } from '@/lib/ui/nativeUI'
import { LocaleContextProvider, type LocalePreference } from '@/i18n'
import { colors as darkColors, ThemeContextProvider, useTheme, type ThemeMode, type ThemeName } from '@/theme'
import { AccentProvider, useAppDynamicAccent } from '@/components/chrome/ChatChrome'

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={styles.root}>
      <StartupBoundary>
        <KeyboardProvider>
          <Suspense fallback={<View style={styles.root} />}>
            <DatabaseProvider>
              <ThemedApp />
            </DatabaseProvider>
          </Suspense>
        </KeyboardProvider>
      </StartupBoundary>
    </GestureHandlerRootView>
  )
}

function ThemedApp() {
  const db = useDatabase()
  const { fontScale } = useWindowDimensions()
  const [localePreference, setLocalePreference] = useStoredValue<LocalePreference>(loadLocalePreference, saveLocalePreference, 'system')

  useEffect(() => {
    isHapticsEnabled(db)
    isStreamHapticsEnabled(db)
    isSuggestionHapticsEnabled(db)
    isPersonasEnabled(db)
    isDirectionEnabled(db)
    isAttachTimerEnabled(db)
    isConfirmDeleteEnabled(db)
    loadLongMemory(db)
    loadListLook(db)
    loadGalleryLayout(db)
  }, [db])

  return (
    <LocaleContextProvider preference={localePreference} setPreference={setLocalePreference}>
      <ChatTextProvider>
        <AccentProvider>
          <StoredTheme>
            <CloudSyncProvider>
              <NotificationsProvider>
                {/* A new text size doesn't always reach the layout of screens already shown, so
                    the screens are built anew for it. The database and sync stay. */}
                <AppShell key={fontScale} />
                <SplashOverlay />
              </NotificationsProvider>
            </CloudSyncProvider>
          </StoredTheme>
        </AccentProvider>
      </ChatTextProvider>
    </LocaleContextProvider>
  )
}

// The theme's state is kept apart from ThemedApp, so that a pick leaves the tree the app is
// built from as it is and reaches only the views that read the theme.
function StoredTheme({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useStoredValue<ThemeName>(loadThemeName, saveThemeName, 'default')
  const [mode, setMode] = useStoredValue<ThemeMode>(loadThemeMode, saveThemeMode, 'system')
  const appAccent = useAppDynamicAccent()
  return (
    <ThemeContextProvider theme={theme} setTheme={setTheme} mode={mode} setMode={setMode} accent={appAccent}>
      {children}
    </ThemeContextProvider>
  )
}

// Full-screen routes that go over the sidebar rather than beside it. The viewer goes over it
// see-through instead, the screen under it keeping its sidebar.
const WITHOUT_SIDEBAR = ['/onboarding', '/background', '/background-look', '/avatar-crop', '/avatar-crop-look']

function AppShell() {
  useScreenOrientation()
  const { colors, scheme } = useTheme()
  const sheetTones = useSheetTones({ noGlass: true })
  const wide = useLayoutMode() === 'wide'
  const pathname = useScreenPathname()
  const sidebar = wide && !WITHOUT_SIDEBAR.includes(pathname)
  const screenRadius = useMemo(() => displayCornerRadius() || 20, [])
  const viewerDepth = useSharedValue(0)
  const shellDepthStyle = useAnimatedStyle(() => {
    if (isWeb) return {}
    const d = viewerDepth.value
    if (d <= 0) return { transform: [{ scale: 1 }], borderRadius: 0 }
    return {
      transform: [{ scale: interpolate(d, [0, 1], [1, 0.92]) }],
      borderRadius: interpolate(d, [0, 1], [0, screenRadius]),
      borderCurve: 'continuous' as const,
      overflow: 'hidden',
    }
  })
  const navigationTheme: Theme = useMemo(
    () => ({
      ...(scheme === 'light' ? DefaultTheme : DarkTheme),
      colors: {
        ...(scheme === 'light' ? DefaultTheme.colors : DarkTheme.colors),
        background: colors.bg,
        card: colors.surface,
        text: colors.text,
        border: colors.border,
        primary: colors.accent,
      },
    }),
    [colors, scheme]
  )

  return (
    <ViewerDepthContext.Provider value={viewerDepth}>
      <View style={styles.stage}>
        <StatusBar style={scheme === 'light' ? 'dark' : 'light'} />
        <ThemeProvider value={navigationTheme}>
          {isElectron ? <TitleBar sidebar={sidebar} pathname={pathname} /> : null}
          <Animated.View style={[styles.shell, shellDepthStyle]}>
          {sidebar ? <Sidebar /> : null}
          <View style={styles.main}>
            {/* Tabs only where there is a pointer to drive them; the desktop app has them in its title bar. */}
            {sidebar && isWeb && !isElectron ? <TabBar pathname={pathname} /> : null}
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
              {/* Over the screen it opens from, which shows through as a picture is pulled away.
                  The picture grows out of its thumbnail and goes back by itself, so the route
                  has no animation of its own, nor the swipe back. */}
              <Stack.Screen
                name="viewer"
                options={{
                  presentation: 'transparentModal',
                  animation: 'none',
                  gestureEnabled: false,
                  contentStyle: { backgroundColor: 'transparent' },
                }}
              />
              <Stack.Screen name="background" options={{ animation: 'fade' }} />
              <Stack.Screen name="avatar-crop" options={{ animation: 'fade' }} />
              {/* The controls of /background (iOS): open in full, and let down from anywhere on
                  it low over the picture, which stays bright and takes the fingers under it; not
                  swiped away, it goes with the screen. */}
              <Stack.Screen
                name="background-look"
                options={() => ({
                  presentation: 'formSheet',
                  sheetAllowedDetents: lookSheetDetents(),
                  sheetInitialDetentIndex: 'last',
                  sheetLargestUndimmedDetentIndex: 'last',
                  sheetGrabberVisible: true,
                  gestureEnabled: false,
                  headerShown: false,
                  contentStyle: { backgroundColor: sheetTones.sheet },
                })}
                listeners={{
                  sheetDetentChange: (e) => lookSheetDown.set(e.data.index === 0),
                }}
              />
              {/* The controls of /avatar-crop (iOS), the same sheet with less on it. */}
              <Stack.Screen
                name="avatar-crop-look"
                options={() => ({
                  presentation: 'formSheet',
                  sheetAllowedDetents: cropSheetDetents(),
                  sheetInitialDetentIndex: 'last',
                  sheetLargestUndimmedDetentIndex: 'last',
                  sheetGrabberVisible: true,
                  gestureEnabled: false,
                  headerShown: false,
                  contentStyle: { backgroundColor: sheetTones.sheet },
                })}
                listeners={{
                  sheetDetentChange: (e) => cropSheetDown.set(e.data.index === 0),
                }}
              />
              {/* The system sheet with a grabber, pulled down to close; its bar is set by the screen. */}
              <Stack.Screen
                name="generate"
                options={{
                  presentation: 'formSheet',
                  // Until the sheet sets its own title, rather than the name of the route.
                  title: '',
                  sheetAllowedDetents: [1],
                  sheetGrabberVisible: true,
                  sheetExpandsWhenScrolledToEdge: false,
                  headerShown: true,
                  headerBackVisible: false,
                  ...(liquidGlass
                    ? { contentStyle: { backgroundColor: colors.bg } }
                    : { headerShadowVisible: false, headerStyle: { backgroundColor: colors.bg } }),
                  headerTintColor: colors.accent,
                  headerTitleStyle: { color: colors.text },
                }}
              />
              {/* A character's gallery to take a picture from: half the screen, pulled up to the
                  full height, down to close. */}
              <Stack.Screen
                name="gallery-pick"
                options={{
                  presentation: 'formSheet',
                  title: '',
                  sheetAllowedDetents: [0.6, 1],
                  sheetGrabberVisible: true,
                  headerShown: true,
                  headerBackVisible: false,
                  ...(liquidGlass
                    ? undefined
                    : { headerShadowVisible: false, headerStyle: { backgroundColor: colors.bg } }),
                  headerTintColor: colors.accent,
                  headerTitleStyle: { color: colors.text },
                  contentStyle: { backgroundColor: colors.bg },
                }}
                listeners={{
                  transitionEnd: (e) => {
                    if (e.data.closing) finishGalleryPick()
                  },
                }}
              />
              {/* The SMB folder browser, the system sheet of iOS with a stack of its own inside for folder drill-down. */}
              <Stack.Screen
                name="smb-browser"
                options={() => ({
                  presentation: 'formSheet',
                  sheetAllowedDetents: [0.75, 1],
                  sheetGrabberVisible: true,
                  sheetExpandsWhenScrolledToEdge: false,
                  headerShown: false,
                  contentStyle: { backgroundColor: colors.bg },
                })}
                listeners={{
                  transitionEnd: (e) => {
                    if (e.data.closing) finishSmbBrowserSession()
                  },
                }}
              />
              {/* The composer's attach menu, the system sheet of iOS: half the screen, pulled up
                  to the full height, down to close, with a stack of its own inside. */}
              <Stack.Screen
                name="attach"
                options={() => ({
                  presentation: 'formSheet',
                  sheetAllowedDetents: [attachDetent(), 1],
                  sheetGrabberVisible: true,
                  headerShown: false,
                  // Solid, not the glass a partial sheet has on iOS 26.
                  contentStyle: { backgroundColor: sheetTones.sheet },
                })}
                listeners={{
                  transitionEnd: (e) => {
                    if (e.data.closing) finishAttachSession()
                  },
                }}
              />
              {/* A scene's cast sheet, the system sheet of iOS as the attach menu is: as tall as
                  the cast needs, pulled up to the full height, down to close. */}
              <Stack.Screen
                name="cast"
                options={() => ({
                  presentation: 'formSheet',
                  sheetAllowedDetents: castDetent() < 1 ? [castDetent(), 1] : [1],
                  sheetGrabberVisible: true,
                  headerShown: false,
                  contentStyle: { backgroundColor: sheetTones.sheet },
                })}
                listeners={{
                  transitionEnd: (e) => {
                    if (e.data.closing) finishCastSession()
                  },
                }}
              />
              {/* A message's thought/reasoning sheet, the system sheet of iOS:
                  pulled up to full height, down to close. Content scrolls freely without expanding. */}
              <Stack.Screen
                name="thought"
                options={() => ({
                  presentation: 'formSheet',
                  title: '',
                  sheetAllowedDetents: [0.7, 1],
                  sheetExpandsWhenScrolledToEdge: false,
                  sheetGrabberVisible: true,
                  headerShown: true,
                  headerBackVisible: false,
                  // Leaving transparency and blur unset on iOS 26 activates UIKit's native scroll-edge bar.
                  ...(liquidGlass
                    ? undefined
                    : {
                        headerTransparent: true,
                        headerBlurEffect: 'regular' as const,
                        headerLargeStyle: { backgroundColor: 'transparent' },
                        headerStyle: { backgroundColor: 'transparent' },
                      }),
                  headerTintColor: colors.text,
                  headerTitleStyle: { color: colors.text },
                  contentStyle: { backgroundColor: sheetTones.sheet },
                })}
                listeners={{
                  transitionStart: (e) => {
                    if (e.data.closing) markThoughtClosing()
                  },
                  transitionEnd: (e) => {
                    if (e.data.closing) finishThoughtSession()
                  },
                }}
              />
              <Stack.Screen
                name="language-sheet"
                options={{
                  presentation: 'formSheet',
                  sheetAllowedDetents: [0.38],
                  sheetExpandsWhenScrolledToEdge: false,
                  sheetGrabberVisible: true,
                  headerShown: false,
                  contentStyle: { backgroundColor: sheetTones.sheet },
                }}
              />
            </Stack>
          </View>
        </Animated.View>
        <DialogHost />
        <ToastHost />
        <ThoughtSheetHost />
        <SmbBrowserSheetHost />
        <TopProgressHost />
        <IslandWatermark />
      </ThemeProvider>
      </View>
    </ViewerDepthContext.Provider>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: darkColors.bg },
  stage: { flex: 1, backgroundColor: '#000' },
  shell: { flex: 1, flexDirection: 'row' },
  main: { flex: 1 },
})
