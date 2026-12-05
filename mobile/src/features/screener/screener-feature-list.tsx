import { useMemo, useState } from 'react'
import { FlatList, Pressable, RefreshControl, Text, View } from 'react-native'

import type { Universe } from '@/lib/api-types'
import { badgeCounts, filterRows } from '@/lib/screener'
import { errorText, useScreener } from './data-access/api-client'
import { ScreenerUiAttribution } from './ui/screener-ui-attribution'
import { ScreenerUiRow } from './ui/screener-ui-row'
import { ScreenerUiError, ScreenerUiLoading } from './ui/screener-ui-state'

const tabs: { label: string; value: Universe }[] = [
  { label: 'All', value: 'all' },
  { label: 'RWA', value: 'rwa' },
  { label: 'Solana', value: 'solana' },
  { label: 'Majors', value: 'majors' },
]

export function ScreenerFeatureList() {
  const [universe, setUniverse] = useState<Universe>('all')
  // One request for every universe; the filter runs on the device.
  const screener = useScreener('all')
  const rows = useMemo(() => filterRows(screener.data?.rows ?? [], universe), [screener.data, universe])
  const counts = badgeCounts(rows)

  const header = (
    <View className="gap-3 pb-2 pt-2">
      <View accessibilityRole="tablist" className="flex-row gap-2">
        {tabs.map((tab) => {
          const selected = tab.value === universe
          return (
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              className={`rounded-full px-3 py-1.5 ${selected ? 'bg-sky-600' : 'bg-neutral-200 dark:bg-neutral-800'}`}
              key={tab.value}
              onPress={() => setUniverse(tab.value)}
            >
              <Text
                className={`text-sm font-semibold ${selected ? 'text-white' : 'text-neutral-800 dark:text-neutral-200'}`}
              >
                {tab.label}
              </Text>
            </Pressable>
          )
        })}
      </View>
      {screener.data ? (
        <Text className="text-xs text-neutral-500 dark:text-neutral-400">
          {rows.length} assets · {counts.LONG} long · {counts.SHORT} short · {counts.WAIT} wait
          {screener.data.partial ? ' · partial: some sources did not answer' : ''}
        </Text>
      ) : null}
    </View>
  )

  return (
    <FlatList
      className="flex-1 bg-white dark:bg-black"
      contentContainerClassName="px-4"
      contentInsetAdjustmentBehavior="automatic"
      data={rows}
      keyExtractor={(row) => `${row.universe}:${row.id}`}
      ListEmptyComponent={
        screener.isPending ? (
          <ScreenerUiLoading label="Scoring RWA pools, Solana tokens, and CoinGecko majors…" />
        ) : screener.isError ? (
          <ScreenerUiError message={errorText(screener.error)} onRetry={() => void screener.refetch()} />
        ) : (
          <Text className="py-10 text-center text-sm text-neutral-500 dark:text-neutral-400">
            No assets in this view.
          </Text>
        )
      }
      ListFooterComponent={screener.data ? <ScreenerUiAttribution fetchedAt={screener.data.fetchedAt} /> : undefined}
      ListHeaderComponent={header}
      refreshControl={<RefreshControl refreshing={screener.isRefetching} onRefresh={() => void screener.refetch()} />}
      renderItem={({ item }) => <ScreenerUiRow row={item} />}
    />
  )
}
