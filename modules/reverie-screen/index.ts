import { requireOptionalNativeModule } from 'expo'

type ScreenModule = {
  cornerRadius(): number
}

// Missing in Expo Go and non-Apple platforms.
const screen = requireOptionalNativeModule<ScreenModule>('ReverieScreen')

export function displayCornerRadius(): number {
  return screen?.cornerRadius() ?? 0
}
