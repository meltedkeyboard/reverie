import { usePathname } from 'expo-router'
import { useEffect, useState } from 'react'
import { AppState, Platform, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Path } from 'react-native-svg'
import { useTheme } from '@/theme'

// Dynamic Island sits inside the top safe area; notched iPhones have insets.top >= 44.
const DYNAMIC_ISLAND_MIN_INSET = 54
const NOTCH_MIN_INSET = 44
const LETTERS_PATH =
  'M530.62 0.00C664.67 0.00 785.35 28.95 875.42 86.55C967.13 145.21 1019.78 229.50 1019.78 323.28C1019.78 417.06 967.13 501.34 875.42 560.00C824.05 592.86 762.71 616.38 694.62 630.54L1070.00 1058.00L737.32 1058.00L376.00 646.56L273.60 646.56L273.60 1058.00L0.00 1058.00L0.00 0.00L530.62 0.00ZM273.60 431.04L530.62 431.04C616.28 431.04 671.77 412.63 702.96 392.69C732.50 373.79 746.18 350.32 746.18 323.28C746.18 296.24 732.50 272.76 702.96 253.87C671.77 233.92 616.28 215.52 530.62 215.52L273.60 215.52L273.60 431.04ZM1180.00 0.00L2180.00 0.00L2180.00 215.50L1453.60 215.50L1453.60 421.25L2080.00 421.25L2080.00 636.75L1453.60 636.75L1453.60 842.50L2180.00 842.50L2180.00 1058.00L1180.00 1058.00ZM2220.00 0.00L2484.42 0.00L2840.00 760.00L3195.58 0.00L3460.00 0.00L2965.00 1058.00L2715.00 1058.00ZM3500.00 0.00L4500.00 0.00L4500.00 215.50L3773.60 215.50L3773.60 421.25L4400.00 421.25L4400.00 636.75L3773.60 636.75L3773.60 842.50L4500.00 842.50L4500.00 1058.00L3500.00 1058.00ZM5140.62 0.00C5274.67 0.00 5395.35 28.95 5485.42 86.55C5577.13 145.21 5629.78 229.50 5629.78 323.28C5629.78 417.06 5577.14 501.34 5485.42 560.00C5434.05 592.86 5372.71 616.38 5304.62 630.54L5680.00 1058.00L5347.32 1058.00L4986.00 646.56L4883.60 646.56L4883.60 1058.00L4610.00 1058.00L4610.00 0.00L5140.62 0.00ZM4883.60 431.04L5140.62 431.04C5226.28 431.04 5281.77 412.63 5312.96 392.69C5342.50 373.79 5356.18 350.32 5356.18 323.28C5356.18 296.24 5342.50 272.76 5312.96 253.87C5281.77 233.92 5226.28 215.52 5140.62 215.52L4883.60 215.52L4883.60 431.04ZM5790.00 0L6063.60 0L6063.60 1058.00L5790.00 1058.00ZM6173.60 0.00L7173.60 0.00L7173.60 215.50L6447.20 215.50L6447.20 421.25L7073.60 421.25L7073.60 636.75L6447.20 636.75L6447.20 842.50L7173.60 842.50L7173.60 1058.00L6173.60 1058.00Z'

export function IslandWatermark() {
  const { colors } = useTheme()
  const insets = useSafeAreaInsets()
  const pathname = usePathname()
  const [active, setActive] = useState(() => AppState.currentState === 'active')

  useEffect(() => {
    if (Platform.OS !== 'ios') return
    const sub = AppState.addEventListener('change', (state) => {
      setActive(state === 'active')
    })
    return () => sub.remove()
  }, [])

  const isProfile = pathname.startsWith('/character/') || pathname.startsWith('/room/')

  if (Platform.OS !== 'ios' || !active || insets.top < NOTCH_MIN_INSET) {
    return null
  }

  const isIsland = insets.top >= DYNAMIC_ISLAND_MIN_INSET
  const islandTop = Math.max(0, (insets.top - 22) / 2)

  return (
    <View
      pointerEvents="none"
      style={[
        styles.container,
        isIsland ? [styles.island, { top: islandTop }] : styles.notch,
        { backgroundColor: isProfile ? 'transparent' : colors.accent },
      ]}
    >
      <Svg viewBox="0 0 7174 1058" width={58} height={9}>
        <Path d={LETTERS_PATH} fill="#FFFFFF" />
      </Svg>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    width: 72,
    height: 22,
    zIndex: 9999,
  },
  island: {
    borderRadius: 11,
  },
  notch: {
    top: 0,
    borderBottomLeftRadius: 11,
    borderBottomRightRadius: 11,
  },
})
