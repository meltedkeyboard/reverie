import { useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { Platform, StyleSheet, View, useWindowDimensions } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { StatusBar } from 'expo-status-bar'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import Animated, { useAnimatedReaction, useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'

import { Avatar } from '@/components/visuals/Avatar'
import { CharacterProfile, NativeProfileList } from '@/components/cast/CharacterProfile'
import { ProfileGallery } from '@/components/cast/ProfileGallery'
import { ButtonCell, InputCell, ListFooter, ListSection, SegmentCell, SliderCell, TextCell } from '@/components/lists/GroupedList'
import { BackgroundSection, BackgroundThumbCell, ChipRowCell, SourceCell } from '@/components/lists/PictureCells'
import { NativeActionRow, NativeForm, NativeHostedRow, NativeSection, NativeSegmentRow, NativeSliderRow, NativeTextRow, nativeForm } from '@/components/lists/NativeForm'
import { ExpandingAvatar, usePhotoNameSpot, useSpreadPush } from '@/components/cast/ExpandingAvatar'
import { glowTop, hexRgb, profileCardColor, ProfileGlow, profileTint } from '@/components/cast/ProfileGlow'
import { BarButton, DrawnFormScreenHeader, useAvatarHandOff } from '@/components/chrome/FormScreenHeader'
import { useHeaderHeight, useScreenPadding } from '@/components/chrome/GlassHeader'
import {
  DEFAULT_SAMPLING,
  deleteCharacter,
  getCharacter,
  saveCharacter,
  type BackgroundEffect,
  type BackgroundTone,
  type ThinkingMode,
} from '@/db/characters'
import type { GalleryItem } from '@/db/gallery'
import { clearGenSession } from '@/db/genSessions'
import { useDatabase } from '@/db/provider'
import { useCardExport } from '@/hooks/features/useCardExport'
import { useGalleryPicks } from '@/hooks/features/useGalleryPicks'
import { useImageSlot } from '@/hooks/features/useImageSlot'
import { useTranslation } from '@/i18n'
import * as Haptics from '@/lib/ui/haptics'
import { setAvatarCropDraft } from '@/lib/images/avatarCrop'
import { setGenDraft } from '@/lib/chat/genDraft'
import { acceptMoving, checkBackground, pickAvatar, pickBackground, type CropRect } from '@/lib/images/avatars'
import { galleryUri } from '@/lib/images/gallery'
import { setGalleryPick } from '@/lib/images/galleryPick'
import { movingKind } from '@/lib/images/media'
import { avatarTint } from '@/lib/images/initial'
import { usePictureColor } from '@/lib/images/pictureColor'
import { setBackgroundDraft } from '@/lib/images/backgroundDraft'
import type { ImageSource } from '@/lib/images/images'
import { confirmDeletion } from '@/lib/settings/confirmDelete'
import { confirm } from '@/lib/ui/dialogs'
import { countLabel } from '@/lib/core/format'
import { alertError } from '@/lib/transfer/report'
import { type Colors, HEADER_ROW_HEIGHT, useColors, useStyles, useTheme } from '@/theme'
import { isAndroid } from '@/lib/core/platform'

// The profile's details are the system's own list where the list can tell how tall it is (iOS 18).
const nativeProfile = nativeForm !== null && Number.parseInt(String(Platform.Version), 10) >= 18

export default function CharacterEditorScreen() {
  const { id, profile } = useLocalSearchParams<{ id: string; profile?: string }>()
  const isNew = id === 'new'
  // Opened as the character's profile, it is only looked at until the pencil turns it
  // into the editor, and saving turns it back.
  const asProfile = profile === '1' && !isNew
  const [editing, setEditing] = useState(!asProfile)
  const db = useDatabase()
  const router = useRouter()
  const padding = useScreenPadding('form')
  const colors = useColors()
  const { scheme } = useTheme()
  const styles = useStyles(createStyles)
  const { t, locale } = useTranslation()
  const { exportTargets } = useCardExport()

  const THINKING_OPTIONS: { value: ThinkingMode; label: string }[] = [
    { value: 'off', label: t('editor.thinkingOff') },
    { value: 'on', label: t('editor.thinkingOn') },
  ]

  const [ready, setReady] = useState(isNew)
  // While a tile of the gallery is in the air, the page holds still under the finger.
  const [galleryDrag, setGalleryDrag] = useState(false)
  const [saving, setSaving] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const confirmingLeave = useRef(false)
  const [name, setName] = useState('')
  const [systemPrompt, setSystemPrompt] = useState('')
  const [greeting, setGreeting] = useState('')
  const [notes, setNotes] = useState('')
  const [avatar, setAvatar] = useState<string | null>(null)
  // The stored copy that is shown, the original beside it and the frame between them. A
  // fresh pick is kept apart as temporary files until Save.
  const [avatarOriginal, setAvatarOriginal] = useState<string | null>(null)
  const [avatarCrop, setAvatarCrop] = useState<string | null>(null)
  const avatarSlot = useImageSlot('avatars')
  // The avatar as it was before Remove, put back by Return until another one is picked or
  // the editor is saved.
  const [removedAvatar, setRemovedAvatar] = useState<{
    file: string | null
    original: string | null
    crop: string | null
    picked: ReturnType<typeof avatarSlot.snapshot>
  } | null>(null)
  const [temperature, setTemperature] = useState<number>(DEFAULT_SAMPLING.temperature)
  const [maxTokens, setMaxTokens] = useState<number>(DEFAULT_SAMPLING.maxTokens)
  const [reasoningBudget, setReasoningBudget] = useState<number>(DEFAULT_SAMPLING.reasoningBudget)
  const [topP, setTopP] = useState<number>(DEFAULT_SAMPLING.topP)
  const [replyLimit, setReplyLimit] = useState<number | null>(null)
  const [thinking, setThinking] = useState<ThinkingMode>('off')
  const [background, setBackground] = useState<string | null>(null)
  const [backgroundOriginal, setBackgroundOriginal] = useState<string | null>(null)
  const [backgroundCrop, setBackgroundCrop] = useState<string | null>(null)
  const bgSlot = useImageSlot('backgrounds')
  const [bgEffect, setBgEffect] = useState<BackgroundEffect>('blur')
  const [bgIntensity, setBgIntensity] = useState(0.5)
  const [bgBubbleTransparency, setBgBubbleTransparency] = useState(0.3)
  const [bgBubbleGlass, setBgBubbleGlass] = useState(false)
  const [bgTone, setBgTone] = useState<BackgroundTone>('auto')
  // The greeting before the generated one replaced it, until it is edited by hand.
  const [beforeGreeting, setBeforeGreeting] = useState<string | null>(null)
  // What the prompt was before the last AI result replaced it, until the user edits the
  // prompt by hand.
  const [beforeGen, setBeforeGen] = useState<string | null>(null)

  useEffect(() => {
    if (isNew) return
    getCharacter(db, Number(id)).then((found) => {
      if (!found) return router.back()
      setName(found.name)
      setSystemPrompt(found.systemPrompt)
      setGreeting(found.greeting)
      setNotes(found.notes)
      setAvatar(found.avatar)
      setAvatarOriginal(found.avatarOriginal)
      setAvatarCrop(found.avatarCrop)
      setTemperature(found.temperature)
      setMaxTokens(found.maxTokens)
      setReasoningBudget(found.reasoningBudget)
      setTopP(found.topP)
      setReplyLimit(found.replyLimit)
      setThinking(found.thinking)
      setBackground(found.background)
      setBackgroundOriginal(found.backgroundOriginal)
      setBackgroundCrop(found.backgroundCrop)
      setBgEffect(found.backgroundEffect)
      setBgIntensity(found.backgroundIntensity)
      setBgBubbleTransparency(found.backgroundBubbleTransparency)
      setBgBubbleGlass(found.backgroundBubbleGlass ?? false)
      setBgTone(found.backgroundTone)
      avatarSlot.remember({ file: found.avatar, original: found.avatarOriginal })
      bgSlot.remember({ file: found.background, original: found.backgroundOriginal })
      setReady(true)
    })
  }, [db, id, isNew, router])

  const canSave = ready && !saving && name.trim().length > 0

  const hasDraft = isNew && (
    name.length > 0 ||
    systemPrompt.length > 0 ||
    greeting.length > 0 ||
    notes.length > 0 ||
    avatarSlot.uri !== null ||
    avatar !== null ||
    avatarOriginal !== null ||
    avatarCrop !== null ||
    bgSlot.uri !== null ||
    background !== null ||
    backgroundOriginal !== null ||
    backgroundCrop !== null ||
    temperature !== DEFAULT_SAMPLING.temperature ||
    maxTokens !== DEFAULT_SAMPLING.maxTokens ||
    reasoningBudget !== DEFAULT_SAMPLING.reasoningBudget ||
    topP !== DEFAULT_SAMPLING.topP ||
    replyLimit !== null ||
    thinking !== 'off' ||
    bgEffect !== 'blur' ||
    bgIntensity !== 0.5 ||
    bgBubbleTransparency !== 0.3 ||
    bgBubbleGlass !== false ||
    bgTone !== 'auto'
  )

  // Always uses confirm() directly instead of confirmDeletion() so the user's "confirm
  // before deleting" setting cannot bypass unsaved-draft protection on character creation.
  const disableLeaveGuard = usePreventRemove(hasDraft && !leaving, ({ repeat }) => {
    if (confirmingLeave.current) return
    confirmingLeave.current = true
    confirm({
      title: t('editor.discardConfirmTitle'),
      message: t('editor.discardConfirmMessage'),
      confirmLabel: t('editor.discardLeave'),
      cancelLabel: t('editor.discardKeep'),
      destructive: true,
      onConfirm: () => {
        confirmingLeave.current = false
        avatarSlot.clearPicked()
        bgSlot.clearPicked()
        clearGenSession(db, `prompt:character:${id}`)
        clearGenSession(db, `greeting:character:${id}`)
        setLeaving(true)
        repeat()
      },
      onCancel: () => {
        confirmingLeave.current = false
      },
    })
  })

  // The gallery the photo and the background can be taken from, asked for again each time
  // the editor opens, so what was just added in the profile is there.
  const gallery = useGalleryPicks(editing && !isNew ? Number(id) : null, true)

  // Frames a still picture on its own screen. `original` is what gets stored beside the
  // framed copy: a temporary file for a fresh pick, or null when the stored one is reframed.
  const openCrop = (uri: string, crop: CropRect | null, original: string | null) => {
    setAvatarCropDraft({
      uri,
      crop,
      onDone: (framed, rect) => {
        setRemovedAvatar(null)
        avatarSlot.setFramed(framed, rect, original)
        if (original) setAvatarOriginal(null)
      },
    })
    router.push('/avatar-crop')
  }

  // A GIF or a video keeps its motion, so it skips the crop and is shown by its middle.
  const takeAvatar = (file: string) => {
    if (acceptMoving(file)) {
      setRemovedAvatar(null)
      avatarSlot.setUnframed(file)
      setAvatarOriginal(null)
      return
    }
    openCrop(file, null, file)
  }

  const onPickAvatar = async (source: ImageSource) => {
    try {
      const file = await pickAvatar(source)
      if (file) takeAvatar(file)
    } catch (err) {
      alertError(t('editor.avatarFailedTitle'), err)
    }
  }

  // Taken from the gallery as a picked one would be; the copy the avatar keeps is made on
  // Save, so the gallery's file stays its own.
  const onAvatarFromGallery = (item: GalleryItem) => {
    try {
      takeAvatar(galleryUri(item.file))
    } catch (err) {
      alertError(t('editor.avatarFailedTitle'), err)
    }
  }

  const onRecropAvatar = () => {
    const source = avatarSlot.adjustSource({ file: avatar, original: avatarOriginal, crop: avatarCrop })
    if (source) openCrop(source.uri, source.crop, source.original)
  }

  const onClearAvatar = () => {
    setRemovedAvatar({ file: avatar, original: avatarOriginal, crop: avatarCrop, picked: avatarSlot.snapshot() })
    avatarSlot.clearPicked()
    setAvatar(null)
    setAvatarOriginal(null)
  }

  const onRestoreAvatar = () => {
    if (!removedAvatar) return
    setAvatar(removedAvatar.file)
    setAvatarOriginal(removedAvatar.original)
    setAvatarCrop(removedAvatar.crop)
    avatarSlot.restore(removedAvatar.picked)
    setRemovedAvatar(null)
  }

  // The picture now behind the chat: a fresh pick, else the one already stored.
  const backgroundUri = bgSlot.shown(background)

  // The effect is tried out on its own screen; what it returns is kept until Save.
  // `original` is what gets stored beside the framed copy, as for the avatar.
  const openBackground = (uri: string, crop: CropRect | null, original: string | null) => {
    setBackgroundDraft({
      uri,
      crop,
      characterName: name.trim(),
      effect: bgEffect,
      intensity: bgIntensity,
      bubbleTransparency: bgBubbleTransparency,
      bubbleGlass: bgBubbleGlass,
      tone: bgTone,
      onDone: (result) => {
        bgSlot.setFramed(result.uri, result.crop, original)
        if (original) setBackgroundOriginal(null)
        setBgEffect(result.effect)
        setBgIntensity(result.intensity)
        setBgBubbleTransparency(result.bubbleTransparency)
        setBgBubbleGlass(result.bubbleGlass ?? false)
        setBgTone(result.tone)
      },
    })
    router.push('/background')
  }

  const onPickBackground = async (source: ImageSource) => {
    try {
      const uri = await pickBackground(source)
      if (uri) openBackground(uri, null, uri)
    } catch (err) {
      alertError(t('background.failedTitle'), err)
    }
  }

  // A picture or video of the gallery goes to the same screen as a picked one; the copy kept
  // behind the chat is made on Save, so the gallery's file stays its own.
  const onBackgroundFromGallery = (item: GalleryItem) => {
    try {
      const uri = galleryUri(item.file)
      checkBackground(uri)
      openBackground(uri, null, uri)
    } catch (err) {
      alertError(t('background.failedTitle'), err)
    }
  }

  // The gallery opens as a sheet over the editor, app/gallery-pick.tsx.
  const openGallery = (onPick: (item: GalleryItem) => void) => {
    setGalleryPick({ title: t('gallery.title'), items: gallery, onPick: ([item]) => onPick(item) })
    router.push('/gallery-pick')
  }

  const onAdjustBackground = () => {
    const source = bgSlot.adjustSource({ file: background, original: backgroundOriginal, crop: backgroundCrop })
    if (source) openBackground(source.uri, source.crop, source.original)
  }

  const onClearBackground = () => {
    bgSlot.clearPicked()
    setBackground(null)
    setBackgroundOriginal(null)
  }

  const onSave = async () => {
    if (!canSave) return
    setSaving(true)
    try {
      const nextAvatarValue = await avatarSlot.persist({ file: avatar, original: avatarOriginal, crop: avatarCrop })
      const nextBackgroundValue = await bgSlot.persist({ file: background, original: backgroundOriginal, crop: backgroundCrop })
      const { file: nextAvatar, original: nextAvatarOriginal, crop: nextAvatarCrop } = nextAvatarValue
      const { file: nextBackground, original: nextBackgroundOriginal, crop: nextBackgroundCrop } = nextBackgroundValue
      await saveCharacter(db, isNew ? null : Number(id), {
        name,
        avatar: nextAvatar,
        avatarOriginal: nextAvatarOriginal,
        avatarCrop: nextAvatarCrop,
        systemPrompt,
        greeting,
        notes,
        temperature,
        maxTokens,
        reasoningBudget,
        topP,
        replyLimit,
        thinking,
        background: nextBackground,
        backgroundOriginal: nextBackgroundOriginal,
        backgroundCrop: nextBackgroundCrop,
        backgroundEffect: bgEffect,
        backgroundIntensity: bgIntensity,
        backgroundBubbleTransparency: bgBubbleTransparency,
        backgroundBubbleGlass: bgBubbleGlass,
        backgroundTone: bgTone,
      })
      avatarSlot.settle(nextAvatarValue)
      setRemovedAvatar(null)
      bgSlot.settle(nextBackgroundValue)
      if (!asProfile) {
        // Lift the unsaved-character guard before navigating back after a successful save.
        setLeaving(true)
        disableLeaveGuard()
        return router.back()
      }
      // Back to the profile, now showing what was saved.
      setAvatar(nextAvatar)
      setAvatarOriginal(nextAvatarOriginal)
      setAvatarCrop(nextAvatarCrop)
      setBackground(nextBackground)
      setBackgroundOriginal(nextBackgroundOriginal)
      setBackgroundCrop(nextBackgroundCrop)
      setSaving(false)
      setEditing(false)
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    } catch (err) {
      setSaving(false)
      alertError(t('editor.saveFailedTitle'), err)
    }
  }

  const confirmDelete = () => {
    confirmDeletion({
      title: t('editor.deleteConfirmTitle'),
      message: t('editor.deleteConfirmMessage'),
      onConfirm: async () => {
        await deleteCharacter(db, Number(id))
        avatarSlot.removeStored()
        bgSlot.removeStored()
        router.dismissTo('/')
      },
    })
  }

  // The generators open as a form sheet of the stack, app/generate.tsx.
  const openPromptGen = () => {
    setGenDraft({
      kind: 'prompt',
      target: `character:${id}`,
      name,
      characterId: isNew ? null : Number(id),
      currentPrompt: systemPrompt,
      currentGreeting: greeting,
      onApply: applyGenerated,
    })
    router.push('/generate')
  }

  const openGreetingGen = () => {
    setGenDraft({ kind: 'greeting', target: `character:${id}`, name, characterId: isNew ? null : Number(id), systemPrompt, currentGreeting: greeting, onApply: applyGreeting })
    router.push('/generate')
  }

  const applyGreeting = (text: string) => {
    setBeforeGreeting(greeting)
    setGreeting(text)
  }

  const undoGreeting = () => {
    if (beforeGreeting === null) return
    setGreeting(beforeGreeting)
    setBeforeGreeting(null)
  }

  const applyGenerated = (prompt: string) => {
    setBeforeGen(systemPrompt)
    setSystemPrompt(prompt)
  }

  const undoGenerated = () => {
    if (beforeGen === null) return
    setSystemPrompt(beforeGen)
    setBeforeGen(null)
  }

  const photoUri = avatarSlot.shown(avatar)
  const hasPhoto = Boolean(photoUri)
  const canRecrop = hasPhoto && !movingKind(photoUri!)
  // The profile's glow takes the photo's average color, or without a photo the tint the
  // initial stands on. A video measures to nothing and has no glow.
  const photoColor = usePictureColor(editing ? null : photoUri ?? null)
  const average = editing ? null : hasPhoto ? photoColor : hexRgb(avatarTint(name))
  const glowColor = average ? profileTint(average) : null
  const linkColor = glowColor ? `#${glowColor.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}` : undefined
  const cardColor = glowColor ? profileCardColor(glowColor, scheme) : undefined
  // The character's own name heads the screen once it has one.
  const title = name.trim() || (isNew ? t('editor.newCharacterTitle') : t('editor.characterTitle'))

  const thinkingLabel = THINKING_OPTIONS.find((option) => option.value === thinking)?.label ?? ''
  const replyLengthLabel = replyLimit
    ? countLabel(replyLimit, 'paragraph', locale)
    : t('editor.unlimited')

  const scrollY = useSharedValue(0)
  const dragging = useSharedValue(false)
  const photoSpread = useSharedValue(0)
  // The profile's avatar stands a little lower under the header than the editor's form.
  // The open photo still reaches the top of the screen, whatever this is.
  const contentPadding = editing ? padding : { ...padding, paddingTop: padding.paddingTop + PROFILE_TOP_GAP }
  const pushed = useSpreadPush(photoSpread, contentPadding.paddingTop, scrollY)
  const sideLeft = padding.paddingLeft ?? padding.paddingHorizontal
  const sideRight = padding.paddingRight ?? padding.paddingHorizontal
  const nameSpot = usePhotoNameSpot(sideLeft, sideRight)
  // Scrolled past, the profile's avatar goes up into the header beside the title.
  const handOff = useAvatarHandOff(photoSpread, scrollY)
  const { width: screenWidth, height: screenHeight } = useWindowDimensions()
  const headerHeight = useHeaderHeight()
  const avatarCenterY = contentPadding.paddingTop + AVATAR_SIZE / 2
  const headerAvatar = editing
    ? undefined
    : {
        node: <Avatar name={name} file={avatar} uri={avatar ? undefined : photoUri} size={AVATAR_SIZE} />,
        size: AVATAR_SIZE,
        centerX: sideLeft + (screenWidth - sideLeft - sideRight) / 2,
        centerY: avatarCenterY,
      }
  // A short profile (a small prompt, no greeting) would stop scrolling before the avatar
  // reaches the header and leave it halfway, so the page always has room for the whole way up.
  const scrollRoom = editing
    ? contentPadding
    : { ...contentPadding, minHeight: screenHeight + avatarCenterY - (headerHeight - HEADER_ROW_HEIGHT / 2) }
  // The system's list and the profile's scroll view take turns, and each comes up at its top:
  // what the header follows of the scroll starts there again.
  useEffect(() => {
    if (!nativeForm) return
    scrollY.value = 0
    photoSpread.value = 0
  }, [editing, scrollY, photoSpread])
  // Over the open photo the status bar turns light, whatever the theme.
  const [photoOpen, setPhotoOpen] = useState(false)
  useAnimatedReaction(
    () => photoSpread.value > 0.5,
    (open, was) => {
      if (open !== was) scheduleOnRN(setPhotoOpen, open)
    }
  )
  // Android has no overscroll to pull on, so a downward drag that starts with the page at its
  // top is told apart from a scroll by hand: the gesture only takes the touch then, and
  // leaves ordinary scrolling alone.
  const pull = useSharedValue(0)
  const touchFrom = useSharedValue({ x: 0, y: 0 })
  const androidPull = Gesture.Pan()
    .manualActivation(true)
    .enabled(hasPhoto)
    .onTouchesDown((e) => {
      const touch = e.allTouches[0]
      touchFrom.value = { x: touch.absoluteX, y: touch.absoluteY }
    })
    .onTouchesMove((e, manager) => {
      const touch = e.allTouches[0]
      const dx = touch.absoluteX - touchFrom.value.x
      const dy = touch.absoluteY - touchFrom.value.y
      if (scrollY.value <= 1 && dy > 12 && dy > 2 * Math.abs(dx)) manager.activate()
      else if (Math.abs(dx) > 12 || dy < -8) manager.fail()
    })
    .onUpdate((e) => {
      pull.value = Math.max(0, e.translationY)
    })
    .onFinalize(() => {
      pull.value = 0
    })
  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollY.value = event.contentOffset.y
    },
    onBeginDrag: () => {
      dragging.value = true
    },
    onEndDrag: () => {
      dragging.value = false
    },
  })

  // The editor's photo: the circle on the left and what is done with it on the right.
  const editorPhoto = (
    <View style={styles.editorAvatar}>
      <Avatar name={name} file={avatar} uri={avatarSlot.uri} size={96} viewable={hasPhoto} />
      <View style={styles.editorAvatarActions}>
        <ListSection>
          <SourceCell
            label={hasPhoto ? t('editor.changePhoto') : t('editor.choosePhoto')}
            onPick={onPickAvatar}
            onGallery={gallery.length > 0 ? () => openGallery(onAvatarFromGallery) : undefined}
          />
          {hasPhoto || removedAvatar ? (
            <ChipRowCell
              actions={[
                ...(canRecrop
                  ? [{ label: t('editor.recropPhoto'), icon: { symbol: 'crop', fallback: 'crop-outline' } as const, onPress: onRecropAvatar }]
                  : []),
                removedAvatar
                  ? {
                      label: t('editor.restorePhoto'),
                      icon: { symbol: 'arrow.uturn.backward', fallback: 'arrow-undo-outline' } as const,
                      onPress: onRestoreAvatar,
                    }
                  : {
                      label: t('editor.removePhoto'),
                      icon: { symbol: 'trash', fallback: 'trash-outline' } as const,
                      onPress: onClearAvatar,
                      ink: colors.danger,
                    },
              ]}
            />
          ) : null}
        </ListSection>
      </View>
    </View>
  )

  // The long texts as previews that open the editor over the whole screen.
  const promptText = (
    <TextCell
      title={t('editor.systemPromptLabel')}
      value={systemPrompt}
      placeholder={t('editor.systemPromptPlaceholder')}
      onChangeText={(v) => {
        setSystemPrompt(v)
        setBeforeGen(null)
      }}
      lines={6}
    />
  )
  const greetingText = (
    <TextCell
      title={t('editor.greetingLabel')}
      value={greeting}
      placeholder={t('editor.greetingPlaceholder')}
      onChangeText={(v) => {
        setGreeting(v)
        setBeforeGreeting(null)
      }}
    />
  )
  const notesText = (
    <TextCell
      title={t('editor.notesLabel')}
      value={notes}
      placeholder={t('editor.notesPlaceholder')}
      onChangeText={setNotes}
    />
  )

  // The editor as the system's own list (iOS with SwiftUI). The photo, the long texts'
  // previews, the background's thumbnail and the button that brings up its sources stay
  // React Native views in rows of their own; the profile is React Native throughout.
  const renderNative = () => (
    <NativeForm>
      <NativeSection inset={HEADER_ROW_HEIGHT}>
        <NativeHostedRow clear>{editorPhoto}</NativeHostedRow>
      </NativeSection>

      <NativeSection>
        <NativeTextRow label={t('editor.nameLabel')} value={name} onChangeText={setName} placeholder={t('editor.namePlaceholder')} />
      </NativeSection>

      <NativeSection title={t('editor.systemPromptLabel')} footer={t('editor.systemPromptHint')}>
        <NativeHostedRow>{promptText}</NativeHostedRow>
        <NativeActionRow label={systemPrompt.trim() ? t('editor.improveWithAi') : t('editor.generateWithAi')} onPress={openPromptGen} />
        {beforeGen !== null ? <NativeActionRow label={t('editor.undoGenerated')} onPress={undoGenerated} /> : null}
      </NativeSection>

      <NativeSection title={t('editor.greetingLabel')} footer={t('editor.greetingHint')}>
        <NativeHostedRow>{greetingText}</NativeHostedRow>
        {/* Written from the system prompt, so there must be one first. */}
        <NativeActionRow label={greeting.trim() ? t('editor.improveWithAi') : t('editor.generateGreeting')} onPress={openGreetingGen} disabled={!systemPrompt.trim()} />
        {beforeGreeting !== null ? <NativeActionRow label={t('editor.undoGenerated')} onPress={undoGreeting} /> : null}
      </NativeSection>

      <NativeSection title={t('editor.notesLabel')} footer={t('editor.notesHint')}>
        <NativeHostedRow>{notesText}</NativeHostedRow>
      </NativeSection>

      <NativeSection title={t('background.title')}>
        {backgroundUri ? (
          <NativeHostedRow>
            <BackgroundThumbCell uri={backgroundUri} crop={bgSlot.shownCrop(backgroundCrop)} effect={bgEffect} intensity={bgIntensity} />
          </NativeHostedRow>
        ) : null}
        {/* A new view once the thumbnail comes or goes above it: the list remakes the rows
            below the ones it adds or takes away, and a view hosted in one of them goes away
            with the row it was in, leaving the new one blank. */}
        <NativeHostedRow key={backgroundUri ? 'under' : 'alone'}>
          <SourceCell
            label={backgroundUri ? t('background.change') : t('background.choose')}
            onPick={onPickBackground}
            onGallery={gallery.length > 0 ? () => openGallery(onBackgroundFromGallery) : undefined}
          />
        </NativeHostedRow>
        {backgroundUri ? <NativeActionRow label={t('background.adjust')} onPress={onAdjustBackground} /> : null}
        {backgroundUri ? <NativeActionRow label={t('background.remove')} destructive onPress={onClearBackground} /> : null}
      </NativeSection>

      <NativeSection
        title={t('editor.genParamsSection')}
        footer={[{ text: t('editor.replyLengthHint') }, { text: t('editor.thinkingHint') }, { text: t('editor.reasoningBudgetHint') }]}
      >
        <NativeSliderRow
          label={t('editor.temperature')}
          value={temperature}
          min={0}
          max={2}
          step={0.05}
          format={(v) => v.toFixed(2)}
          onChange={(v) => setTemperature(Math.round(v * 100) / 100)}
        />
        <NativeSliderRow label={t('editor.maxTokens')} value={maxTokens} min={100} max={16384} step={1} onChange={(v) => setMaxTokens(Math.round(v))} />
        <NativeSliderRow
          label={t('editor.topP')}
          value={topP}
          min={0.1}
          max={1}
          step={0.01}
          format={(v) => v.toFixed(2)}
          onChange={(v) => setTopP(Math.round(v * 100) / 100)}
        />
        <NativeSliderRow
          label={t('editor.paragraphLimit')}
          value={replyLimit ?? 0}
          min={0}
          max={6}
          step={1}
          format={(v) => (v === 0 ? t('editor.unlimited') : countLabel(v, 'paragraph', locale))}
          onChange={(v) => setReplyLimit(Math.round(v) === 0 ? null : Math.round(v))}
        />
        <NativeSegmentRow label={t('editor.thinkingSection')} options={THINKING_OPTIONS} value={thinking} onChange={setThinking} />
        {/* Kept with thinking off too: a chat can still turn it on for itself. */}
        <NativeSliderRow
          label={t('editor.reasoningBudget')}
          value={reasoningBudget}
          min={256}
          max={16384}
          step={256}
          onChange={(v) => setReasoningBudget(Math.round(v / 256) * 256)}
        />
      </NativeSection>

      {!isNew ? (
        <NativeSection>
          <NativeActionRow label={t('editor.deleteCharacter')} destructive onPress={confirmDelete} />
        </NativeSection>
      ) : null}
    </NativeForm>
  )

  return (
    <View style={styles.screen}>
      {ready ? (
        <ProfileGlow color={glowColor} height={screenHeight + GLOW_BELOW} scrollY={scrollY} spread={photoSpread} />
      ) : null}
      {ready && editing && nativeForm ? (
        renderNative()
      ) : ready ? (
        <PullHost gesture={isAndroid ? androidPull : null}>
        <KeyboardAwareScrollView
          bottomOffset={24}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentContainerStyle={scrollRoom}
          onScroll={onScroll}
          scrollEnabled={!galleryDrag}
          // Over the open photo a further pull scrolls under a page that stays put (pinOpen),
          // and the indicator would give it away.
          showsVerticalScrollIndicator={!photoOpen}
        >
          <View style={styles.avatarBlock}>
            {/* In the profile a tap on the photo opens it and a pull spreads it out. */}
            {editing ? (
              // In the editor the circle stands on the left and what is done with it on
              // the right; the spreading photo is the profile's.
              editorPhoto
            ) : photoUri ? (
              <Animated.View style={[styles.spreadHost, handOff]}>
                <ExpandingAvatar
                  name={name}
                  uri={photoUri}
                  file={avatar}
                  scrollY={scrollY}
                  dragging={dragging}
                  progress={photoSpread}
                  pull={isAndroid ? pull : undefined}
                  top={contentPadding.paddingTop}
                  sideLeft={sideLeft}
                  sideRight={sideRight}
                />
              </Animated.View>
            ) : (
              <Animated.View style={handOff}>
                <Avatar name={name} file={avatar} size={AVATAR_SIZE} viewable={false} />
              </Animated.View>
            )}
          </View>
          {/* Pushed down by a transform while the photo spreads: animating the height of
              the block above would lay out the whole form again on every frame. */}
          <Animated.View style={pushed}>
            {editing ? (
              <>
                <ListSection>
                  <InputCell
                    label={t('editor.nameLabel')}
                    value={name}
                    onChangeText={setName}
                    placeholder={t('editor.namePlaceholder')}
                    autoCapitalize="sentences"
                  />
                </ListSection>

                <ListSection header={t('editor.systemPromptLabel')} footer={t('editor.systemPromptHint')}>
                  {promptText}
                  <ButtonCell
                    label={systemPrompt.trim() ? t('editor.improveWithAi') : t('editor.generateWithAi')}
                    onPress={openPromptGen}
                  />
                  {beforeGen !== null ? <ButtonCell label={t('editor.undoGenerated')} onPress={undoGenerated} /> : null}
                </ListSection>

                <ListSection header={t('editor.greetingLabel')} footer={t('editor.greetingHint')}>
                  {greetingText}
                  {/* Written from the system prompt, so there must be one first. */}
                  <ButtonCell
                    label={greeting.trim() ? t('editor.improveWithAi') : t('editor.generateGreeting')}
                    onPress={openGreetingGen}
                    disabled={!systemPrompt.trim()}
                  />
                  {beforeGreeting !== null ? <ButtonCell label={t('editor.undoGenerated')} onPress={undoGreeting} /> : null}
                </ListSection>

                <ListSection header={t('editor.notesLabel')} footer={t('editor.notesHint')}>
                  {notesText}
                </ListSection>

                <BackgroundSection
                  uri={backgroundUri}
                  crop={bgSlot.shownCrop(backgroundCrop)}
                  effect={bgEffect}
                  intensity={bgIntensity}
                  onPick={onPickBackground}
                  onAdjust={onAdjustBackground}
                  onClear={onClearBackground}
                  onGallery={gallery.length > 0 ? () => openGallery(onBackgroundFromGallery) : undefined}
                />

                <ListSection
                  header={t('editor.genParamsSection')}
                  footer={
                    <>
                      <ListFooter>{t('editor.replyLengthHint')}</ListFooter>
                      <ListFooter>{t('editor.thinkingHint')}</ListFooter>
                      <ListFooter>{t('editor.reasoningBudgetHint')}</ListFooter>
                    </>
                  }
                >
                  <SliderCell
                    label={t('editor.temperature')}
                    value={temperature}
                    min={0}
                    max={2}
                    step={0.05}
                    digits={2}
                    onChange={(v) => setTemperature(Math.round(v * 100) / 100)}
                  />
                  <SliderCell label={t('editor.maxTokens')} value={maxTokens} min={100} max={16384} step={1} onChange={setMaxTokens} />
                  <SliderCell
                    label={t('editor.topP')}
                    value={topP}
                    min={0.1}
                    max={1}
                    step={0.01}
                    digits={2}
                    onChange={(v) => setTopP(Math.round(v * 100) / 100)}
                  />
                  <SliderCell
                    label={t('editor.paragraphLimit')}
                    value={replyLimit ?? 0}
                    min={0}
                    max={6}
                    step={1}
                    formatValue={(v) => (v === 0 ? t('editor.unlimited') : countLabel(v, 'paragraph', locale))}
                    onChange={(v) => setReplyLimit(v === 0 ? null : v)}
                  />
                  {/* Segments rather than a menu: the system menu jumps as it closes on iOS 26 and 27. */}
                  <SegmentCell label={t('editor.thinkingSection')} options={THINKING_OPTIONS} value={thinking} onChange={setThinking} />
                  {/* Kept with thinking off too: a chat can still turn it on for itself. */}
                  <SliderCell
                    label={t('editor.reasoningBudget')}
                    value={reasoningBudget}
                    min={256}
                    max={16384}
                    step={256}
                    onChange={setReasoningBudget}
                  />
                </ListSection>

                {!isNew ? (
                  <ListSection>
                    <ButtonCell danger label={t('editor.deleteCharacter')} onPress={confirmDelete} />
                  </ListSection>
                ) : null}
              </>
            ) : (
              <ShownProfile
                greeting={greeting}
                systemPrompt={systemPrompt}
                notes={notes}
                params={[
                  { label: t('editor.temperature'), value: temperature.toFixed(2) },
                  { label: t('editor.topP'), value: topP.toFixed(2) },
                  { label: t('editor.maxTokens'), value: String(maxTokens) },
                  { label: t('editor.thinkingSection'), value: thinkingLabel },
                  { label: t('editor.reasoningBudget'), value: String(reasoningBudget) },
                  { label: t('editor.paragraphLimit'), value: replyLengthLabel },
                ]}
                background={backgroundUri ? { uri: backgroundUri, crop: bgSlot.shownCrop(backgroundCrop), effect: bgEffect, intensity: bgIntensity } : null}
                // Saves the card as it is stored, so edits not yet saved are not in it.
                exportItems={isNew ? undefined : exportTargets(() => getCharacter(db, Number(id)))}
                gallery={isNew ? null : <ProfileGallery characterId={Number(id)} system={nativeProfile} color={linkColor} onDragging={setGalleryDrag} />}
                // The system's list keeps margins of its own, so it is taken out to the edges.
                style={{ marginLeft: -sideLeft, marginRight: -sideRight }}
                cardColor={cardColor}
                linkColor={linkColor}
              />
            )}
          </Animated.View>
        </KeyboardAwareScrollView>
        </PullHost>
      ) : null}

      {photoOpen ? <StatusBar style="light" /> : null}
      {/* Opened with a zoom from the character list, so the header is drawn here rather
          than by the native bar; see DrawnFormScreenHeader. */}
      <DrawnFormScreenHeader
        title={title}
        overPhoto={photoSpread}
        profileHeader
        scrollY={scrollY}
        // A name of its own moves down onto the photo; a fallback title only gives way.
        nameSpot={name.trim() ? nameSpot : undefined}
        avatar={headerAvatar}
        clearAtTop={!editing}
        fadeRgb={glowColor ? glowTop(glowColor, colors.bgRgb, scheme) : undefined}
        right={
          <View style={styles.headerButtons}>
            {/* One button that turns from the pencil into the checkmark, so the change is
                the symbol's own transition rather than a swap. */}
            <BarButton
              symbol={editing ? 'checkmark' : 'pencil'}
              fallback={editing ? 'checkmark' : 'pencil'}
              disabled={editing ? !canSave : !ready}
              onPress={editing ? onSave : () => setEditing(true)}
              accessibilityLabel={editing ? t('common.save') : t('action.edit')}
              prominent={editing}
              animateChange
            />
          </View>
        }
      />
    </View>
  )
}

const PROFILE_TOP_GAP = 14
const AVATAR_SIZE = 96
// How far past the bottom of the screen the profile's glow runs out, so the details on the
// first screen all stand in it.
const GLOW_BELOW = 120

// The profile's details, in the system's list or in the grouped look of the editor.
function ShownProfile({ style, linkColor, cardColor, ...profile }: React.ComponentProps<typeof NativeProfileList>) {
  return nativeProfile ? <NativeProfileList {...profile} style={style} linkColor={linkColor} cardColor={cardColor} /> : <CharacterProfile {...profile} linkColor={linkColor} cardColor={cardColor} />
}

// Android only: carries the gesture that stands in for the overscroll pull of iOS. Elsewhere
// it renders its children as they are.
function PullHost({ gesture, children }: { gesture: ReturnType<typeof Gesture.Pan> | null; children: React.ReactNode }) {
  if (!gesture) return <>{children}</>
  return (
    <GestureDetector gesture={gesture}>
      <View style={{ flex: 1 }}>{children}</View>
    </GestureDetector>
  )
}

const createStyles = (colors: Colors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.bg },
    headerButtons: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    avatarBlock: { alignItems: 'center', marginBottom: 24 },
    spreadHost: { alignSelf: 'stretch' },
    editorAvatar: { flexDirection: 'row', alignItems: 'center', gap: 16, alignSelf: 'stretch' },
    // The group's own bottom margin is the block's.
    editorAvatarActions: { flex: 1, marginBottom: -28 },
  })
