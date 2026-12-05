import { Text, View } from 'react-native'

/** Required on every screen that shows data. */
export function ScreenerUiAttribution({ fetchedAt }: { fetchedAt?: string | null }) {
  return (
    <View className="gap-1 py-4">
      <Text className="text-center text-xs font-semibold text-neutral-700 dark:text-neutral-300">
        Data by Coingecko API
      </Text>
      <Text className="text-center text-xs text-neutral-500 dark:text-neutral-400">
        Not financial advice.{fetchedAt ? ` Fetched ${new Date(fetchedAt).toLocaleString('en-US')}.` : ''}
      </Text>
    </View>
  )
}
