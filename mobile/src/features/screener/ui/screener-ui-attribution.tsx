import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'

import { updatedAgo } from '@/lib/api-cache'

/** Re-renders every `everyMs` so "updated X ago" stays true while the screen is open. */
function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(id)
  }, [everyMs])
  return now
}

/** When the body on screen was received by this device (it may come from the saved cache). */
export function ScreenerUiUpdated({ updatedAt, refreshing }: { updatedAt?: number; refreshing?: boolean }) {
  const now = useNow(30_000)
  const label = updatedAgo(updatedAt, now)
  if (!label) return null
  return (
    <Text className="text-xs text-neutral-500 dark:text-neutral-400">
      {label}
      {refreshing ? ' · refreshing…' : ''}
    </Text>
  )
}

/** Required on every screen that shows data. */
export function ScreenerUiAttribution({ fetchedAt, updatedAt }: { fetchedAt?: string | null; updatedAt?: number }) {
  return (
    <View className="items-center gap-1 py-4">
      <Text className="text-center text-xs font-semibold text-neutral-700 dark:text-neutral-300">
        Data by Coingecko API
      </Text>
      <Text className="text-center text-xs text-neutral-500 dark:text-neutral-400">
        Not financial advice.{fetchedAt ? ` Fetched ${new Date(fetchedAt).toLocaleString('en-US')}.` : ''}
      </Text>
      <ScreenerUiUpdated updatedAt={updatedAt} />
    </View>
  )
}
