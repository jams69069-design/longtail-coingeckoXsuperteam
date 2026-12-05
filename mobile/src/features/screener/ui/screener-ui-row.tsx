import { Link } from 'expo-router'
import { Pressable, Text, View } from 'react-native'

import type { ScreenerRow } from '@/lib/api-types'
import { badgeOf, convictionText, moveOf, priceText } from '@/lib/screener'
import { ScreenerUiBadge } from './screener-ui-badge'

const moveColor = {
  up: 'text-emerald-700 dark:text-emerald-400',
  down: 'text-rose-700 dark:text-rose-400',
  flat: 'text-neutral-700 dark:text-neutral-300',
  none: 'text-neutral-400 dark:text-neutral-500',
} as const

export function ScreenerUiRow({ row }: { row: ScreenerRow }) {
  const move = moveOf(row)
  return (
    <Link asChild href={{ pathname: '/screener/[id]', params: { id: row.id } }}>
      <Pressable
        accessibilityRole="button"
        className="flex-row items-center gap-3 border-b border-neutral-200 py-3 dark:border-neutral-800"
      >
        <View className="flex-1 gap-1">
          <View className="flex-row items-center gap-2">
            <Text className="text-base font-bold text-neutral-900 dark:text-white">{row.ticker}</Text>
            <ScreenerUiBadge badge={badgeOf(row)} />
            <Text className="text-xs text-neutral-500 dark:text-neutral-400">{row.assetType}</Text>
          </View>
          <Text className="text-xs text-neutral-500 dark:text-neutral-400" numberOfLines={1}>
            {row.name} · Conviction {convictionText(row)}
          </Text>
        </View>
        <View className="items-end gap-1">
          <Text className="text-sm font-semibold text-neutral-900 dark:text-white">{priceText(row)}</Text>
          <Text className={`text-xs ${moveColor[move.direction]}`}>
            {row.universe === 'rwa' ? 'Gap ' : '24h '}
            {move.value}
          </Text>
        </View>
      </Pressable>
    </Link>
  )
}
