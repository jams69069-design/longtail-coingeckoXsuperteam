import { getBase58Decoder } from '@solana/kit'
import { useQuery } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { executeWalletSignAndSendTransaction } from '@/features/wallet/util/execute-wallet-sign-and-send-transaction'
import { formatError } from '@/features/wallet/util/format-error'
import { ellipsify } from '@/features/wallet/util/ellipsify'
import {
  AUTH_TTL_SEC,
  draftCall,
  fetchCall,
  hasSealablePrice,
  isDevnetRpc,
  memoForTerms,
  nowMs,
  randomNonce,
  resultLabel,
  shownPrice,
  sideLabel,
  signedPayload,
  submitCall,
  waitForConfirmation,
  whenText,
  SocialError,
  type CallSide,
  type StoredCall,
} from '@/lib/call'
import { SOCIAL_BASE_URL } from '@/lib/config'
import { canonical, explorerTx } from '@/lib/verify'
import { forgetCallId, readCallId, saveCallId } from './data-access/social-client'

const sides: { side: CallSide; label: string }[] = [
  { side: 'long', label: 'Long' },
  { side: 'short', label: 'Short' },
  { side: 'wait', label: 'Wait' },
]

type Step = 'idle' | 'memo' | 'confirm' | 'sign' | 'save'

const stepText: Record<Exclude<Step, 'idle'>, string> = {
  memo: 'Approve the memo in your wallet…',
  confirm: 'Waiting for devnet…',
  sign: 'Approve the call signature…',
  save: 'Saving the call…',
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row items-start justify-between gap-4">
      <Text className="flex-1 text-sm text-neutral-600 dark:text-neutral-400">{label}</Text>
      <Text className="text-right text-sm font-semibold text-neutral-900 dark:text-white" selectable>
        {value}
      </Text>
    </View>
  )
}

function OpenCall({ call }: { call: StoredCall }) {
  return (
    <View className="gap-2">
      <Text className="text-sm font-semibold text-neutral-900 dark:text-white">
        {call.result ? 'Resolved call' : 'Open call'}
      </Text>
      {call.result ? <Row label="Result" value={resultLabel(call.result)} /> : null}
      <Row label="Side" value={sideLabel(call.side)} />
      <Row label="Sealed price" value={shownPrice(call.price)} />
      {call.result ? (
        <Row
          label={call.resolveProxy ? 'Tokenized Solana price (proxy)' : 'Resolution price'}
          value={shownPrice(call.resolvePrice)}
        />
      ) : null}
      {call.resolveProxy ? (
        <Text className="text-xs leading-5 text-neutral-500 dark:text-neutral-400">
          Not the official quote. The NYSE was closed, so this is the tokenized Solana print from CoinGecko.
        </Text>
      ) : null}
      <Row label="Taken" value={whenText(call.at)} />
      <Row label="Expires" value={whenText(call.expiresAt)} />
      <Row label="Devnet memo" value={ellipsify(call.tx, 6)} />
      <Text className="text-xs text-neutral-500 dark:text-neutral-400" selectable>
        {explorerTx(call.tx)}
      </Text>
      <Text className="text-xs text-neutral-500 dark:text-neutral-400">
        Paper. No funds are in play. The wallet only pays the devnet fee for the memo.
      </Text>
    </View>
  )
}

export function CallFeatureTake({
  assetId,
  price,
  note,
  rwa,
}: {
  assetId: string
  price: number | null
  note: string
  rwa: boolean
}) {
  const wallet = useMobileWallet()
  const { client, cluster } = useAppCluster()
  const account = wallet.account
  const address = account ? String(account.address) : ''
  const scope = `${address}:${assetId}`
  const [session, setSession] = useState<{ scope: string; id: string | null } | null>(null)
  const [step, setStep] = useState<Step>('idle')
  const [error, setError] = useState<string | null>(null)
  const savedId = address ? readCallId(address, assetId) : null
  const callId = session?.scope === scope ? session.id : savedId
  const devnet = cluster.id === 'solana:devnet' && isDevnetRpc(cluster.url)
  const sealable = assetId.length > 0 && assetId.length <= 80 && hasSealablePrice(price)

  const stored = useQuery({
    queryKey: ['social-call', SOCIAL_BASE_URL, callId],
    enabled: callId != null && SOCIAL_BASE_URL != null,
    refetchInterval: (query) => (callId && query.state.data?.result == null ? 15_000 : false),
    queryFn: async () => {
      try {
        return await fetchCall(SOCIAL_BASE_URL as string, callId as string)
      } catch (err) {
        if (err instanceof SocialError && err.status === 404 && address) {
          forgetCallId(address, assetId)
          setSession({ scope, id: null })
        }
        throw err
      }
    },
  })

  const visible =
    stored.data && stored.data.address === address && stored.data.asset === assetId ? stored.data : null

  async function take(side: CallSide) {
    if (!account || !SOCIAL_BASE_URL || !devnet || step !== 'idle') return
    const terms = draftCall({ asset: assetId, side, price, nowMs: nowMs() })
    if (!terms) {
      setError('No CoinGecko price, so this call cannot be sealed.')
      return
    }
    setError(null)
    try {
      setStep('memo')
      const memo = await memoForTerms(terms)
      const tx = await executeWalletSignAndSendTransaction({
        account,
        client,
        text: memo,
        getTransactionSigner: wallet.getTransactionSigner,
      })
      setStep('confirm')
      await waitForConfirmation({ rpcUrl: cluster.url, signature: tx })
      setStep('sign')
      const payload = signedPayload(terms, {
        nonce: randomNonce(),
        exp: Math.floor(nowMs() / 1000) + AUTH_TTL_SEC,
        tx,
        kind: rwa ? 'rwa' : 'crypto',
      })
      const signedBytes = await wallet.signMessages(new TextEncoder().encode(canonical(payload)))
      if (!signedBytes) throw new Error('The wallet did not return a signature.')
      setStep('save')
      const created = await submitCall(SOCIAL_BASE_URL, {
        address: String(account.address),
        signature: getBase58Decoder().decode(signedBytes),
        payload,
      })
      const confirmed = await fetchCall(SOCIAL_BASE_URL, created.id)
      saveCallId(address, assetId, confirmed.id)
      setSession({ scope, id: confirmed.id })
    } catch (err) {
      setError(formatError(err))
    } finally {
      setStep('idle')
    }
  }

  return (
    <View className="gap-3 rounded-2xl border border-neutral-200 p-4 dark:border-neutral-800">
      <Text className="text-base font-bold text-neutral-900 dark:text-white">Take a call</Text>
      <Text className="text-xs leading-5 text-neutral-500 dark:text-neutral-400">{note}</Text>
      <Row label="Price to seal" value={shownPrice(price)} />
      {visible ? <OpenCall call={visible} /> : null}
      {stored.isPending && callId ? (
        <Text className="text-sm text-neutral-500 dark:text-neutral-400">Loading your call…</Text>
      ) : null}
      {!SOCIAL_BASE_URL ? (
        <Text className="text-sm text-neutral-600 dark:text-neutral-300">
          Set EXPO_PUBLIC_SOCIAL_URL and rebuild to take a call.
        </Text>
      ) : null}
      {!devnet ? (
        <Text className="text-sm text-neutral-600 dark:text-neutral-300">Calls are devnet only.</Text>
      ) : null}
      {!account ? (
        <Pressable
          accessibilityRole="button"
          className="items-center rounded-xl bg-neutral-900 px-4 py-3 dark:bg-white"
          onPress={() => {
            setError(null)
            void wallet.connect().catch((err: unknown) => setError(formatError(err)))
          }}
        >
          <Text className="font-semibold text-white dark:text-neutral-900">Connect wallet</Text>
        </Pressable>
      ) : (
        <View className="flex-row gap-2">
          {sides.map((item) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Take ${item.label}`}
              className={`flex-1 items-center rounded-xl px-3 py-3 ${
                item.side === 'long'
                  ? 'bg-emerald-700'
                  : item.side === 'short'
                    ? 'bg-rose-700'
                    : 'bg-neutral-700'
              } ${step !== 'idle' || !sealable || !devnet ? 'opacity-40' : ''}`}
              disabled={step !== 'idle' || !sealable || !devnet}
              key={item.side}
              onPress={() => void take(item.side)}
            >
              <Text className="font-semibold text-white">{item.label}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {step !== 'idle' ? (
        <Text className="text-sm text-neutral-600 dark:text-neutral-300">{stepText[step]}</Text>
      ) : null}
      {!sealable ? (
        <Text className="text-sm text-neutral-600 dark:text-neutral-300">
          No CoinGecko price, so this call cannot be sealed.
        </Text>
      ) : null}
      {error ? <Text className="text-sm text-rose-700 dark:text-rose-300">{error}</Text> : null}
    </View>
  )
}
