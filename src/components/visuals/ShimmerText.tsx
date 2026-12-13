import { StyleSheet, View, type LayoutChangeEvent, type StyleProp, type TextStyle } from 'react-native'
import Animated, {
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'
import { useEffect, useMemo, useState, type ReactNode } from 'react'

import { useColors } from '@/theme'

// Balanced beam width so even compact UI labels show a distinct traveling wave.
const WIDTH = 3.6
const SPEED_PX_PER_SEC = 100
const MIN_SWEEP_MS = 2000
const PAUSE_MS = 600
// How far the glint leans: each line down meets it this much of a line height later.
const SLANT = 0.25

type RGBA = { r: number; g: number; b: number; a: number }

function parseColor(color: string): RGBA | null {
  const trimmed = color.trim()
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1)
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16)
      const g = parseInt(hex[1] + hex[1], 16)
      const b = parseInt(hex[2] + hex[2], 16)
      const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1
      if ([r, g, b, a].some(Number.isNaN)) return null
      return { r, g, b, a }
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16)
      const g = parseInt(hex.slice(2, 4), 16)
      const b = parseInt(hex.slice(4, 6), 16)
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1
      if ([r, g, b, a].some(Number.isNaN)) return null
      return { r, g, b, a }
    }
    return null
  }
  const match = trimmed.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i)
  if (match) {
    const r = Number(match[1])
    const g = Number(match[2])
    const b = Number(match[3])
    const a = match[4] !== undefined ? Number(match[4]) : 1
    if ([r, g, b, a].some(Number.isNaN)) return null
    return { r, g, b, a }
  }
  return null
}

function toRgbaString({ r, g, b }: RGBA, alpha: number): string {
  const clamped = Math.max(0, Math.min(1, alpha))
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${clamped})`
}

function mixWithWhite(rgba: RGBA, amount: number): RGBA {
  return {
    r: rgba.r + (255 - rgba.r) * amount,
    g: rgba.g + (255 - rgba.g) * amount,
    b: rgba.b + (255 - rgba.b) * amount,
    a: rgba.a,
  }
}

function adjustAlpha(rgba: RGBA, factor: number): RGBA {
  return {
    r: rgba.r,
    g: rgba.g,
    b: rgba.b,
    a: Math.max(0, Math.min(1, rgba.a * factor)),
  }
}

function relativeLuminance({ r, g, b }: RGBA): number {
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255
}

// A glint that sweeps across the text in waves. Without a native mask each letter is its
// own Text, brightened and given a soft radial glow by how close the glint is to it; the
// one shared value drives them all. The glint goes by where a letter sits, not by its
// place in the text, so wrapped lines light up together as one block.
export function ShimmerText({
  text,
  style,
  from,
  to,
  glowColor,
  glowIntensity = 1,
  maxFontSizeMultiplier,
  wrap = false,
}: {
  text: string
  style?: StyleProp<TextStyle>
  from?: string
  to?: string
  glowColor?: string
  glowIntensity?: number
  maxFontSizeMultiplier?: number
  // Breaks onto more lines between words instead of cutting the text off at the edge.
  wrap?: boolean
}) {
  const colors = useColors()
  const glint = useSharedValue(0)
  // The width and height of the text as laid out; zero until it is.
  const span = useSharedValue({ width: 0, height: 0 })
  const [measuredWidth, setMeasuredWidth] = useState(0)
  const sweepMs = Math.max(MIN_SWEEP_MS, Math.round((measuredWidth / SPEED_PX_PER_SEC) * 1000))
  const letters = Array.from(text)
  const flatStyle = StyleSheet.flatten(style) ?? {}
  const fontSize = flatStyle.fontSize ?? 14
  const band = WIDTH * fontSize * 0.55
  const minBand = fontSize * 1.15
  // Keep the halo tight enough on small glyphs so light concentrates around strokes
  // instead of dispersing into an invisible wide blur.
  const maxShadowRadius = Math.max(3, fontSize * 0.38) * glowIntensity

  const resolvedFrom = from ?? colors.textMuted
  const resolvedTo = to ?? colors.text

  // Precompute specular peak and matching-hue transparent/active shadow stops so color
  // interpolation never passes through muddy gray or black.
  const palette = useMemo(() => {
    const parsedFrom = parseColor(resolvedFrom)
    const parsedTo = parseColor(resolvedTo)
    const parsedGlow = glowColor ? parseColor(glowColor) : null

    const isBrightening =
      parsedFrom && parsedTo ? relativeLuminance(parsedTo) >= relativeLuminance(parsedFrom) : true

    // Soften default resting color slightly so thin small text retains strong contrast
    // against the passing specular highlight.
    const effectiveFrom =
      !from && parsedFrom
        ? toRgbaString(adjustAlpha(parsedFrom, 0.78), adjustAlpha(parsedFrom, 0.78).a)
        : resolvedFrom

    const peak = isBrightening
      ? parsedTo
        ? toRgbaString(mixWithWhite(parsedTo, 0.78), 1)
        : '#FFFFFF'
      : 'rgba(255, 255, 255, 0.96)'

    const haloBase: RGBA =
      parsedGlow ??
      (isBrightening
        ? parsedTo
          ? mixWithWhite(parsedTo, 0.65)
          : { r: 255, g: 255, b: 255, a: 1 }
        : parsedTo ?? { r: 17, g: 24, b: 39, a: 1 })

    const peakGlowAlpha = (isBrightening ? 0.95 : 0.72) * glowIntensity

    return {
      from: effectiveFrom,
      to: resolvedTo,
      peak,
      shadowFrom: toRgbaString(haloBase, 0),
      shadowTo: toRgbaString(haloBase, peakGlowAlpha),
    }
  }, [from, resolvedFrom, resolvedTo, glowColor, glowIntensity])

  useEffect(() => {
    glint.value = 0
    glint.value = withRepeat(
      withSequence(
        withTiming(1, {
          duration: sweepMs,
          easing: Easing.bezier(0.25, 0.1, 0.25, 1.0),
        }),
        withTiming(1, { duration: PAUSE_MS }),
        withTiming(0, { duration: 0 })
      ),
      -1
    )
  }, [glint, sweepMs])

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout
    span.value = { width, height }
    const rounded = Math.round(width)
    if (rounded !== measuredWidth) {
      setMeasuredWidth(rounded)
    }
  }

  const letter = (index: number, word: SharedValue<Point> | null) => (
    <Letter
      key={index}
      letter={letters[index] === ' ' ? '\u00a0' : letters[index]}
      index={index}
      count={letters.length}
      glint={glint}
      span={span}
      band={band}
      minBand={minBand}
      maxShadowRadius={maxShadowRadius}
      word={word}
      palette={palette}
      style={flatStyle}
      maxFontSizeMultiplier={maxFontSizeMultiplier}
    />
  )

  if (!wrap) {
    return (
      <View style={styles.row} onLayout={onLayout} accessible accessibilityLabel={text}>
        {letters.map((_, index) => letter(index, null))}
      </View>
    )
  }
  // Each word keeps its letters together in a row of its own, so the lines break between
  // words.
  const words: number[][] = []
  letters.forEach((char, index) => {
    const last = words[words.length - 1]
    if (!last || char === ' ' || letters[index - 1] === ' ') words.push([index])
    else last.push(index)
  })
  return (
    <View style={styles.wrap} onLayout={onLayout} accessible accessibilityLabel={text}>
      {words.map((word) => (
        <Word key={word[0]} indices={word} letter={letter} />
      ))}
    </View>
  )
}

type Point = { x: number; y: number }

type ShimmerPalette = {
  from: string
  to: string
  peak: string
  shadowFrom: string
  shadowTo: string
}

// A word's place in the text, which its letters add to their own place in it.
function Word({ indices, letter }: { indices: number[]; letter: (index: number, word: SharedValue<Point>) => ReactNode }) {
  const at = useSharedValue<Point>({ x: 0, y: 0 })
  const onLayout = (e: LayoutChangeEvent) => {
    const { x, y } = e.nativeEvent.layout
    at.value = { x, y }
  }
  return (
    <View style={styles.word} onLayout={onLayout}>
      {indices.map((index) => letter(index, at))}
    </View>
  )
}

type LetterProps = {
  letter: string
  index: number
  count: number
  glint: SharedValue<number>
  span: SharedValue<{ width: number; height: number }>
  band: number
  minBand: number
  maxShadowRadius: number
  word: SharedValue<Point> | null
  palette: ShimmerPalette
  style: TextStyle
  maxFontSizeMultiplier?: number
}

function Letter({
  letter,
  index,
  count,
  glint,
  span,
  band,
  minBand,
  maxShadowRadius,
  word,
  palette,
  style,
  maxFontSizeMultiplier,
}: LetterProps) {
  // The middle of the letter within its word, or within the text without words.
  const own = useSharedValue<Point>({ x: -1, y: 0 })
  const onLayout = (e: LayoutChangeEvent) => {
    const { x, y, width, height } = e.nativeEvent.layout
    own.value = { x: x + width / 2, y: y + height / 2 }
  }
  const lit = useAnimatedStyle(() => {
    let t: number
    const { width, height } = span.value
    if (own.value.x < 0 || width === 0) {
      // Not laid out yet: by the letter's place in the text.
      const at = glint.value * (count + 2 * WIDTH) - WIDTH
      t = Math.min(1, Math.abs(at - index) / WIDTH)
    } else {
      const x = own.value.x + (word?.value.x ?? 0)
      const y = own.value.y + (word?.value.y ?? 0)
      const lean = height * SLANT
      // Clamp beam width to a fraction of short labels so the glint visibly sweeps across
      // small UI elements instead of lighting up every glyph simultaneously.
      const effectiveBand = Math.max(minBand, Math.min(band, width * 0.3))
      // The glint starts and ends just outside the text so it enters and leaves smoothly.
      const at = glint.value * (width + lean + 2 * effectiveBand) - effectiveBand
      t = Math.min(1, Math.abs(at - x - y * SLANT) / effectiveBand)
    }

    // Raised-cosine bell curve: smooth rounded crest and zero-derivative edges
    // instead of a sharp linear spike.
    const wave = 0.5 * (1 + Math.cos(Math.PI * t))
    const core = Math.pow(wave, 1.15)

    return {
      color: interpolateColor(core, [0, 0.55, 1], [palette.from, palette.to, palette.peak]),
      textShadowColor: interpolateColor(wave, [0, 1], [palette.shadowFrom, palette.shadowTo]),
      textShadowOffset: { width: 0, height: 0 },
      textShadowRadius: wave * maxShadowRadius,
    }
  })
  return (
    <Animated.Text
      style={[style, lit]}
      onLayout={onLayout}
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      importantForAccessibility="no"
    >
      {letter}
    </Animated.Text>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', flexShrink: 1 },
  word: { flexDirection: 'row' },
})