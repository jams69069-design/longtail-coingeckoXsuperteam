import { useMutation } from '@tanstack/react-query'
import type { useMobileWallet } from '@wallet-ui/react-native-kit'
import { Button } from 'heroui-native/button'
import { Card } from 'heroui-native/card'
import { Text } from 'react-native'

import { ellipsify } from '@/features/wallet/util/ellipsify'
import { executeWalletSignMessage } from '@/features/wallet/util/execute-wallet-sign-message'
import { formatError } from '@/features/wallet/util/format-error'

/** M1: sign a plain message with the connected wallet over MWA (no transaction, no funds). */
export function WalletFeatureSignMessage({
  address,
  signMessages,
}: {
  address: string
  signMessages: ReturnType<typeof useMobileWallet>['signMessages']
}) {
  const message = `MacroStrategy devnet check for ${address}`
  const { data, error, isPending, mutate } = useMutation({
    mutationFn: () => executeWalletSignMessage({ signMessages, text: message }),
  })

  return (
    <Card className="gap-3 p-5">
      <Card.Title>Sign message</Card.Title>
      <Card.Description selectable>{message}</Card.Description>
      <Button isDisabled={isPending} onPress={() => mutate()}>
        <Button.Label>{isPending ? 'Waiting for wallet…' : 'Sign with wallet'}</Button.Label>
      </Button>
      {data ? (
        <Text selectable className="text-xs text-green-600">
          Signed payload (base64): {ellipsify(data, 10)}
        </Text>
      ) : null}
      {error ? <Text className="text-xs text-red-500">{formatError(error)}</Text> : null}
    </Card>
  )
}
