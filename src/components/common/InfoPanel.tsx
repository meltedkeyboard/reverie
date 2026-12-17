import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SymbolView } from 'expo-symbols'

import { FONTS } from '@/lib/core/platform'
import { selectionAsync } from '@/lib/ui/haptics'
import { type Colors, ON_ACCENT, useStyles } from '@/theme'

export interface InfoPanelProps {
  title: string
  text: string
  buttons?: Array<{
    label: string
    onPress: () => void
  }>
  icon?: React.ReactNode
}

export function InfoPanel({ title, text, buttons = [], icon }: InfoPanelProps) {
  const styles = useStyles(makeStyles)
  const insets = useSafeAreaInsets()

  return (
    <View style={[styles.container, { paddingBottom: Math.max(insets.bottom, 24) }]}>
      <Text style={styles.title}>{title}</Text>

      <View style={styles.middle}>
        {icon && (
          <View pointerEvents="none" style={styles.iconLayer}>
            <View style={{ opacity: 0.16 }}>
              {icon}
            </View>
          </View>
        )}
        <Text style={styles.body}>{text}</Text>
      </View>

      {buttons.length > 0 && (
        <View style={styles.buttonsContainer}>
          {buttons.map((button, index) => (
            <Pressable
              key={index}
              onPress={() => {
                selectionAsync()
                button.onPress()
              }}
              style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
            >
              <Text style={styles.buttonText}>{button.label}</Text>
            </Pressable>
          ))}
        </View>
      )}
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
    iconLayer: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      alignItems: 'center',
      justifyContent: 'center',
    },
    body: {
      width: '100%',
      color: colors.textMuted,
      fontSize: 17,
      lineHeight: 24,
      textAlign: 'center',
      zIndex: 1,
    },
    buttonsContainer: {
      gap: 12,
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