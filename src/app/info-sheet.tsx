import { router } from 'expo-router'

import { InfoPanel } from '@/components/common/InfoPanel'
import { getInfoPanel } from '@/lib/ui/infoSheet'

export default function InfoSheet() {
  const data = getInfoPanel()
  if (!data) return null

  return (
    <InfoPanel
      title={data.title}
      text={data.text}
      icon={data.icon}
      buttons={data.buttons?.map((btn) => ({
        label: btn.label,
        onPress: () => {
          router.back()
          btn.onPress()
        },
      }))}
    />
  )
}