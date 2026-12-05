import { useLocalSearchParams } from 'expo-router'

import { ScreenerFeatureDetail } from '@/features/screener/screener-feature-detail'

export default function ScreenerAsset() {
  const { id } = useLocalSearchParams<{ id: string }>()
  return <ScreenerFeatureDetail id={String(id)} />
}
