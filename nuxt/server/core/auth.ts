import { createHash, randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { SignJWT, jwtVerify, errors as jwtErrors } from 'jose'
import type pg from 'pg'
import { ContractError } from '@media-matrix/media-common'

export class InvalidCredentials extends Error {
  readonly code = 4003
  readonly status = 422
  constructor() { super('Invalid credentials') }
}
function key(secret: string): Uint8Array {
  const bytes = new TextEncoder().encode(secret)
  if (bytes.length < 32) throw new Error('JWT secret must be at least 32 bytes')
  return bytes
}
function digest(value: string): string { return createHash('sha256').update(value).digest('hex') }
async function makeTokens(userId: string, secret: string) {
  const make = (kind: 'access' | 'refresh', seconds: number) => new SignJWT({ token_use: kind })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' }).setSubject(userId).setJti(randomUUID()).setIssuedAt().setExpirationTime(`${seconds}s`).sign(key(secret))
  const [access_token, refresh_token] = await Promise.all([make('access', 1800), make('refresh', 604800)])
  return { access_token, refresh_token, token_type: 'Bearer', expires_in: 1800, refresh_expires_in: 604800 }
}
export async function login(pool: pg.Pool, email: string, password: string, secret: string) {
  const users = await pool.query('SELECT id, username, email, avatar_url, password_hash, is_active FROM users WHERE lower(email) = lower($1)', [email])
  const user = users.rows[0]
  const valid = await bcrypt.compare(password, user?.password_hash ?? '$2b$12$.YK954l/dGanJ.9MtoC48.VTXMfpftq4mmcLJ7tdwadFk5U6ItSlW')
  if (!user || !valid) throw new InvalidCredentials()
  if (!user.is_active) throw new ContractError(1008)
  const teams = await pool.query('SELECT t.id AS team_id, t.name AS team_name, m.role FROM team_members m JOIN teams t ON t.id=m.team_id WHERE m.user_id=$1 AND t.is_active=true ORDER BY t.name', [user.id])
  const tokens = await makeTokens(user.id, secret)
  await pool.query("INSERT INTO refresh_sessions (user_id, token_hash, expires_at) VALUES ($1,$2,NOW()+INTERVAL '7 days')", [user.id, digest(tokens.refresh_token)])
  return { ...tokens, user: { id: user.id, username: user.username, email: user.email, avatar_url: user.avatar_url, teams: teams.rows } }
}
export async function refresh(pool: pg.Pool, token: string, secret: string) {
  let sub: string
  try {
    const { payload } = await jwtVerify(token, key(secret), { algorithms: ['HS256'], requiredClaims: ['sub', 'exp', 'jti', 'token_use'] })
    if (payload.token_use !== 'refresh' || typeof payload.sub !== 'string') throw new ContractError(1005)
    sub = payload.sub
  } catch (error) {
    if (error instanceof jwtErrors.JWTExpired) throw new ContractError(1006)
    if (error instanceof Error && error.message === 'JWT secret must be at least 32 bytes') throw error
    throw new ContractError(1005)
  }
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const row = await client.query('UPDATE refresh_sessions SET revoked_at=NOW() WHERE user_id=$1 AND token_hash=$2 AND revoked_at IS NULL AND expires_at>NOW() RETURNING user_id', [sub, digest(token)])
    if (!row.rowCount) throw new ContractError(1005)
    const user = await client.query('SELECT is_active FROM users WHERE id=$1', [sub])
    if (!user.rows[0]?.is_active) throw new ContractError(1008)
    const tokens = await makeTokens(sub, secret)
    await client.query("INSERT INTO refresh_sessions (user_id,token_hash,expires_at) VALUES ($1,$2,NOW()+INTERVAL '7 days')", [sub, digest(tokens.refresh_token)])
    await client.query('COMMIT')
    return tokens
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally { client.release() }
}
