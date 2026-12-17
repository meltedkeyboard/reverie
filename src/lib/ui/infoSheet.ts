import { router } from 'expo-router'
import type { InfoPanelProps } from '@/components/common/InfoPanel'

let current: InfoPanelProps | null = null

export function showInfoPanel(props: InfoPanelProps) {
  current = props
  router.push('/info-sheet')
}

export function getInfoPanel() {
  return current
}