import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

import { CallFeatureTake } from '@/features/call/call-feature-take'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import type { ScreenerRow, SessionAsset } from '@/lib/api-types'
import { EMPTY, compactUsd, plain, reserveUsd, shortAddress, signed, usd } from '@/lib/format'
import {
  badgeOf,
  convictionText,
  factorLines,
  hasReading,
  liquidityText,
  moveOf,
  priceLabel,
  sourceLabel,
  tapePath,
  topDriver,
  liquidityChangeText,
  tradesText,
} from '@/lib/screener'
import { errorText, useSessionAsset, useScreener, useTape } from './data-access/api-client'
import { ScreenerUiAttribution } from './ui/screener-ui-attribution'
import { ScreenerUiBadge } from './ui/screener-ui-badge'
import { ScreenerUiError, ScreenerUiLoading } from './ui/screener-ui-state'

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <View className="gap-2 rounded-2xl border border-neutral-200 p-4 dark:border-neutral-800">
      <Text className="text-base font-bold text-neutral-900 dark:text-white">{title}</Text>
      {children}
      {note ? <Text className="text-xs leading-5 text-neutral-500 dark:text-neutral-400">{note}</Text> : null}
    </View>
  )
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row items-start justify-between gap-4">
      <Text className="flex-1 text-sm text-neutral-600 dark:text-neutral-400">{label}</Text>
      <Text className="text-right text-sm font-semibold text-neutral-900 dark:text-white" selectable>
        {value}
      </Text>
    </View>
  )
}

export function ScreenerFeatureDetail({ id }: { id: string }) {
  const screener = useScreener('all')
  const row = screener.data?.rows.find((r) => r.id === id) ?? null

  if (screener.isPending) return <ScreenerUiLoading label="Loading the screener…" />
  // A failed background refresh keeps the cached body on screen; the error shows only when there is nothing.
  if (!screener.data)
    return <ScreenerUiError message={errorText(screener.error)} onRetry={() => void screener.refetch()} />
  if (!row) return <ScreenerUiError message="This asset is not in the screener right now." />

  return <Detail fetchedAt={screener.data.fetchedAt} row={row} updatedAt={screener.dataUpdatedAt} />
}

function Detail({ row, fetchedAt, updatedAt }: { row: ScreenerRow; fetchedAt: string; updatedAt: number }) {
  const tape = useTape(tapePath(row))
  const isRwa = row.universe === 'rwa'
  const desk = useSessionAsset(isRwa ? row.id : null)
  const asset: SessionAsset | null = isRwa ? desk.asset : null
  const move = moveOf(row)
  const reading = tape.data?.reading
  const conviction = row.conviction

  return (
    <ShellUiPage>
      <View className="gap-2 pt-2">
        <View className="flex-row items-center gap-3">
          <Text className="text-3xl font-bold text-neutral-900 dark:text-white">{row.ticker}</Text>
          <ScreenerUiBadge badge={badgeOf(row)} />
        </View>
        <Text className="text-sm text-neutral-600 dark:text-neutral-400">
          {row.name} · {row.kind} · {row.assetType}
        </Text>
        <Line label={priceLabel(row)} value={usd(row.price)} />
        <Line label={move.label} value={move.value} />
      </View>

      <Section
        title="Algorithm read (score_tape)"
        note={tape.data ? `Last closed 1D candles. Source: ${tape.data.note}.` : `Source: ${sourceLabel(row.source)}.`}
      >
        {!tapePath(row) ? (
          <Text className="text-sm text-neutral-500 dark:text-neutral-400">
            No pool or coin to read for this asset.
          </Text>
        ) : tape.isPending ? (
          <ScreenerUiLoading label="Reading the tape…" />
        ) : !tape.data ? (
          <ScreenerUiError message={errorText(tape.error)} onRetry={() => void tape.refetch()} />
        ) : reading ? (
          <>
            <Text className="text-sm leading-6 text-neutral-900 dark:text-white">{reading.line || EMPTY}</Text>
            <Line label="Tape score" value={`${reading.score}/100`} />
            <Line label="Top driver" value={topDriver(reading.factors)} />
            {factorLines(reading.factors).map((f) => (
              <Line key={f.key} label={`  ${f.label}`} value={`${f.value}/${f.max}`} />
            ))}
            {reading.risk ? (
              <Text className="text-xs text-amber-700 dark:text-amber-400">Risk: {reading.risk}</Text>
            ) : null}
          </>
        ) : null}
      </Section>

      <Section
        title="Entry and level"
        note="Reference prices from the last closed daily candle of the tape. They are not orders or targets."
      >
        <Line label="Entry" value={usd(reading ? reading.entry : row.entry)} />
        <Line label="Level" value={usd(reading ? reading.level : row.level)} />
      </Section>

      <Section title="Conviction" note="Blends the tape with market context and news sentiment.">
        <Line label="Score" value={convictionText(row)} />
        {hasReading(row) ? (
          <>
            <Line label="  Tape" value={plain(conviction.tapeComponent, 0)} />
            <Line label="  Context" value={plain(conviction.contextComponent, 0)} />
            <Line label="  Sentiment" value={plain(conviction.sentimentComponent, 0)} />
          </>
        ) : null}
      </Section>

      <Section
        title="Liquidity and pools"
        note={
          row.source === 'coingecko-spot'
            ? 'No qualifying Solana pool: the read uses CoinGecko global spot OHLC as a proxy.'
            : 'Pool reserve as reported by CoinGecko on-chain data (GeckoTerminal).'
        }
      >
        <Line label="Tape source" value={sourceLabel(row.source)} />
        <Line label="Solana pool" value={shortAddress(row.poolAddress ?? asset?.pool?.address)} />
        <Line label="Pool reserve" value={liquidityText(row)} />
        {isRwa ? (
          <>
            <Line label="Reserve at NYSE close" value={reserveUsd(asset?.pool?.reserveAtClose)} />
            <Line label="Reserve change since close" value={liquidityChangeText(asset?.pool?.liquidityRatio)} />
            {asset?.issuers?.map((issuer) => (
              <Line
                key={issuer.name}
                label={`  ${issuer.name}`}
                value={`${usd(issuer.price)} · parity ${plain(issuer.parity, 3)}`}
              />
            ))}
          </>
        ) : (
          <>
            <Line label="24h volume" value={compactUsd(row.volume24h)} />
            <Line label="Market cap" value={compactUsd(row.marketCap)} />
          </>
        )}
      </Section>

      {isRwa ? (
        <Section
          title="NYSE close and trades"
          note="The Solana price is the tokenized print, a proxy for the stock, not the official quote. Trades split the latest Solana swaps into the regular NYSE session and the hours after the close; empty when the sample does not cross the close."
        >
          {asset == null && desk.isPending ? (
            <ScreenerUiLoading label="Loading the session desk…" />
          ) : asset == null && desk.isError ? (
            <ScreenerUiError message={errorText(desk.error)} onRetry={desk.refetch} />
          ) : (
            <>
              <Line label="NYSE close" value={usd(asset?.sessionClose)} />
              <Line label="Tokenized price on Solana (proxy)" value={usd(asset?.priceNow)} />
              <Line label="Gap vs NYSE close" value={signed(asset?.gap)} />
              <Line label="Issuer spread" value={signed(asset?.paritySpan)} />
              <Line label="Trades" value={tradesText(asset?.trades)} />
            </>
          )}
        </Section>
      ) : (
        <Section title="Trades">
          <Text className="text-sm text-neutral-500 dark:text-neutral-400">
            Trade counts are tracked for tokenized RWA pools only.
          </Text>
        </Section>
      )}

      {row.risk ? (
        <Text className="text-xs text-neutral-500 dark:text-neutral-400">Screener note: {row.risk}</Text>
      ) : null}

      <CallFeatureTake
        assetId={row.id}
        note={
          row.universe === 'rwa'
            ? 'Paper call for 1 hour. The sealed price is the tokenized CoinGecko print, a proxy for the stock, not the official quote. No funds move.'
            : row.source === 'coingecko-spot'
              ? 'Paper call for 1 hour. The sealed price is the CoinGecko spot print, a proxy. No funds move.'
              : 'Paper call for 1 hour. The sealed price is the CoinGecko price on this screen. No funds move.'
        }
        price={row.price}
        rwa={row.universe === 'rwa'}
      />

      <ScreenerUiAttribution fetchedAt={fetchedAt} updatedAt={updatedAt} />
    </ShellUiPage>
  )
}
