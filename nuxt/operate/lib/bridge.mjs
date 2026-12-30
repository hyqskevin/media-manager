import { createHash, timingSafeEqual } from 'node:crypto'

const sessions = new Map()
const pending = new Map()

export function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex')
}

export function tokenMatches(storedHash, presented) {
  const expected = Buffer.from(storedHash, 'hex')
  const actual = Buffer.from(tokenHash(presented), 'hex')
  if (expected.length !== actual.length) return false
  return timingSafeEqual(expected, actual)
}

export function registerBridge(session) {
  sessions.set(session.accountId, session)
}

export function unregisterBridge(accountId) {
  sessions.delete(accountId)
}

export function bridgeSessions() {
  return sessions
}

export function bridgeSessionsForSocket(socket) {
  const found = []
  for (const [accountId, session] of sessions) {
    if (session.socket === socket) found.push([accountId, session])
  }
  return found
}

export function requestBridgeAction(accountId, message, timeoutMs = 15000) {
  const session = sessions.get(accountId)
  if (!session) return Promise.resolve(false)
  const id = `${accountId}:${Date.now()}:${Math.random().toString(36).slice(2)}`
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      resolve(false)
    }, timeoutMs)
    pending.set(id, { resolve, timer })
    try {
      session.socket.send(JSON.stringify({ id, ...message }))
    } catch {
      clearTimeout(timer)
      pending.delete(id)
      resolve(false)
    }
  })
}

export function resolveBridgeReceipt(id, result) {
  const entry = pending.get(id)
  if (!entry) return false
  clearTimeout(entry.timer)
  pending.delete(id)
  entry.resolve(result)
  return true
}
