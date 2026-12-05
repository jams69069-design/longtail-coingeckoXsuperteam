import { ActivityIndicator, Pressable, Text, View } from 'react-native'

export function ScreenerUiLoading({ label }: { label: string }) {
  return (
    <View className="items-center gap-3 py-10">
      <ActivityIndicator />
      <Text className="text-sm text-neutral-500 dark:text-neutral-400">{label}</Text>
    </View>
  )
}

export function ScreenerUiError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View className="items-center gap-3 py-10">
      <Text className="text-center text-sm text-rose-700 dark:text-rose-300">{message}</Text>
      {onRetry ? (
        <Pressable
          accessibilityRole="button"
          className="rounded-lg bg-neutral-200 px-4 py-2 dark:bg-neutral-800"
          onPress={onRetry}
        >
          <Text className="font-semibold text-neutral-900 dark:text-white">Try again</Text>
        </Pressable>
      ) : null}
    </View>
  )
}
