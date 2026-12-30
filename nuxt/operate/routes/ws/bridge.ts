import { defineWebSocketHandler } from 'h3'
import { operatePool } from '../../lib/runtime.mjs'
import { bridgeSessionsForSocket, registerBridge, resolveBridgeReceipt, tokenMatches, unregisterBridge } from '../../lib/bridge.mjs'

export default defineWebSocketHandler({
  async open(peer) {
    const request = peer.request as unknown as { url?: string }
    const url = new URL(request?.url ?? 'ws://localhost/', 'ws://localhost')
    const token = url.searchParams.get('token') ?? ''
    const accountId = url.searchParams.get('account_id') ?? ''
    if (!token || !accountId) {
      peer.close(1008, 'Missing token or account')
      return
    }
    try {
      const pool = operatePool(useRuntimeConfig().operateDatabaseUrl as string)
      const result = await pool.query(
        'SELECT id, team_id, token_hash FROM operate_accounts WHERE id=$1',
        [accountId],
      )
      const account = result.rows[0]
      if (!account || !tokenMatches(account.token_hash, token)) {
        peer.close(1008, 'Invalid bridge token')
        return
      }
      registerBridge({ accountId: account.id, teamId: account.team_id, socket: peer })
    } catch {
      peer.close(1011, 'Bridge unavailable')
    }
  },
  message(peer, message) {
    let payload: any
    try {
      const raw = (message as any)?.rawData ?? (message as any)?.text
      payload = JSON.parse(typeof raw === 'string' ? raw : String(raw ?? ''))
    } catch {
      return
    }
    if (payload?.type === 'receipt' && typeof payload.id === 'string') {
      resolveBridgeReceipt(payload.id, payload.status !== 'failed')
    }
  },
  close(peer) {
    for (const [accountId] of bridgeSessionsForSocket(peer)) unregisterBridge(accountId)
  },
})
