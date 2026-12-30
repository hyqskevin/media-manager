import { createHmac, timingSafeEqual } from 'node:crypto'
import { ContractError } from '@media-matrix/media-common'

type Service = 'browse' | 'hub' | 'edit' | 'generate' | 'operate' | 'notify' | 'monitor'
type Permission = { resource: string, action: string }
type Membership = (user: string, team: string) => Promise<boolean>
type Permissions = (user: string, team: string) => Promise<Permission[]>

export function resolveRoute(raw: string): { service: Service, path: string, resource: string } | null {
  let parsed: URL
  try { parsed = new URL(raw, 'http://localhost') } catch { return null }
  const segments = parsed.pathname.split('/')
  if (segments[1] !== 'api' || segments[2] !== 'v1' || !segments[3]) return null
  let decoded: string[]
  try { decoded = segments.map(decodeURIComponent) } catch { return null }
  if (decoded.some(s => s.includes('/') || s.includes('\\') || s === '.' || s === '..')) return null
  const prefix = decoded[3]
  const mapped: Record<string, { service: Service, resource: string }> = {
    browse: { service: 'browse', resource: 'browse' }, crawl: { service: 'browse', resource: 'browse' }, dedup: { service: 'browse', resource: 'browse' },
    hub: { service: 'hub', resource: 'browse' }, edit: { service: 'edit', resource: 'edit' }, generate: { service: 'generate', resource: 'generate' },
    operate: { service: 'operate', resource: 'operate' }, notify: { service: 'notify', resource: 'notify' }, monitor: { service: 'monitor', resource: 'monitor' },
  }
  const route = mapped[prefix]
  if (!route || (prefix === 'hub' && decoded[4]?.toLowerCase() === 'auth')) return null
  const path = prefix === 'hub' ? `/api/v1/${segments.slice(4).join('/')}` : parsed.pathname
  return { ...route, path: path + parsed.search }
}

export async function authorize(user: string | null, team: string | undefined, resource: string, method: string, member: Membership, permissions: Permissions, requiredAction?: string) {
  if (!user) throw new ContractError(1001)
  if (!team) throw new ContractError(1003)
  if (!await member(user, team)) throw new ContractError(1007)
  const action = requiredAction ?? (method === 'GET' || method === 'HEAD' ? 'read' : method === 'DELETE' ? 'delete' : 'write')
  const available = await permissions(user, team)
  if (!available.some(p => p.resource === resource && (p.action === action || p.action === 'manage'))) throw new ContractError(1002)
}

export function csrfIssue(session: string, secret: string, now = Math.floor(Date.now() / 1000)): string {
  if (Buffer.byteLength(secret) < 32) throw new Error('CSRF secret must be at least 32 bytes')
  const body = `${session}:${now + 28800}`
  return `${body}.${createHmac('sha256', secret).update(body).digest('hex')}`
}
export function csrfVerify(token: string, session: string, secret: string, now = Math.floor(Date.now() / 1000)): boolean {
  if (Buffer.byteLength(secret) < 32) return false
  const match = /^([0-9a-f-]+):(\d+)\.([0-9a-f]{64})$/i.exec(token)
  if (!match || match[1] !== session || Number(match[2]) <= now || Number(match[2]) > now + 28800) return false
  const expected = createHmac('sha256', secret).update(`${match[1]}:${match[2]}`).digest()
  return timingSafeEqual(expected, Buffer.from(match[3], 'hex'))
}
