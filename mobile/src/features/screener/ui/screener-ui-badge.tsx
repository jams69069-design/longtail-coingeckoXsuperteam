import { Text, View } from 'react-native'

import type { Badge } from '@/lib/screener'

const styles: Record<Badge, string> = {
  LONG: 'bg-emerald-100 dark:bg-emerald-950',
  SHORT: 'bg-rose-100 dark:bg-rose-950',
  WAIT: 'bg-neutral-200 dark:bg-neutral-800',
}
const text: Record<Badge, string> = {
  LONG: 'text-emerald-800 dark:text-emerald-300',
  SHORT: 'text-rose-800 dark:text-rose-300',
  WAIT: 'text-neutral-700 dark:text-neutral-300',
}

export function ScreenerUiBadge({ badge }: { badge: Badge }) {
  return (
    <View accessibilityLabel={`Signal ${badge}`} className={`rounded-md px-2 py-0.5 ${styles[badge]}`}>
      <Text className={`text-xs font-bold tracking-wide ${text[badge]}`}>{badge}</Text>
    </View>
  )
}
