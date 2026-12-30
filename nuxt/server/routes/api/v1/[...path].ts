import { defineEventHandler, getHeader, getMethod, getRequestURL, proxyRequest, readBody, setHeader, setResponseStatus } from 'h3'
import { createHash } from 'node:crypto'
import { ContractError, errorResponse, pagination, verifyAccessToken, LoginRequest, RefreshRequest, TeamSwitchRequest, RoleInput } from '@media-matrix/media-common'
import { z } from 'zod'
import { database } from '../../../core/database'
import { InvalidCredentials, login, refresh } from '../../../core/auth'
import { authorize, csrfIssue, csrfVerify, resolveRoute } from '../../../core/gateway'
import { consumeToken, redisConnection } from '../../../core/rate-limit'
import { CircuitBreaker } from '../../../core/protection'

const breakers = new Map<string, CircuitBreaker>()
const uuid = z.string().uuid()
const success = (data: unknown) => ({ code: 0, data, message: 'ok' })
export default defineEventHandler(async (event) => {
  try {
    const config = useRuntimeConfig(event)
    const url = getRequestURL(event), path = url.pathname, method = getMethod(event)
    let redis
    try { redis = await redisConnection(config.redisUrl) } catch { throw new ContractError(5003) }
    const ip = event.node.req.socket.remoteAddress ?? 'unknown'
    const rejectRate = (retry: number, limit: number, burst: number) => {
      setResponseStatus(event,429); setHeader(event,'Retry-After',retry)
      return { code:4290, data:null, message:'Rate limit exceeded', details:{retry_after:retry,limit,burst} }
    }
    try {
      if (!await consumeToken(redis, `rate_limit:${ip}`)) return rejectRate(1,100,200)
      if (path === '/api/v1/auth/login' && method === 'POST' && !await consumeToken(redis, `rate_limit:login:${ip}`, 10, 10/60)) return rejectRate(60,10,10)
    } catch { throw new ContractError(5003) }
    if (method === 'POST' && (path === '/api/v1/auth/login' || path === '/api/v1/auth/refresh')) {
      const body = await readBody(event)
      if (path.endsWith('/login')) {
        const data = LoginRequest.safeParse(body)
        if (!data.success) throw new ContractError(3001)
        const accountKey = `login_fail:${createHash('sha256').update(data.data.email.toLowerCase()).digest('hex')}`
        try {
          if (Number(await redis.get(accountKey) ?? '0') >= 5) { setResponseStatus(event,423); return {code:4003,data:null,message:'Account temporarily locked',details:{retry_after:900}} }
        } catch { throw new ContractError(5003) }
        try {
          const result = await login(database(config.databaseUrl), data.data.email, data.data.password, config.jwtSecret)
          await redis.del(accountKey)
          return success(result)
        } catch (error) {
          if (error instanceof InvalidCredentials) {
            try { await redis.eval("local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],900) end; return n", {keys:[accountKey],arguments:[]}) }
            catch { throw new ContractError(5003) }
          }
          throw error
        }
      }
      const data = RefreshRequest.safeParse(body)
      if (!data.success) throw new ContractError(3001)
      return success(await refresh(database(config.databaseUrl), data.data.refresh_token, config.jwtSecret))
    }
    const header = getHeader(event, 'authorization')
    if (!header) throw new ContractError(1001)
    if (!header.startsWith('Bearer ')) throw new ContractError(1005)
    const token = await verifyAccessToken(header.slice(7), new TextEncoder().encode(config.jwtSecret))
    if (!token.sub || typeof token.jti !== 'string') throw new ContractError(1005)
    const pool = database(config.databaseUrl)
    const active = await pool.query('SELECT is_active,is_admin FROM users WHERE id=$1', [token.sub])
    if (!active.rows[0]?.is_active) throw new ContractError(1008)
    const membership = async (user: string, team: string) => {
      if (!uuid.safeParse(team).success) return false
      const result = await pool.query('SELECT 1 FROM team_members m JOIN teams t ON t.id=m.team_id WHERE m.user_id=$1 AND m.team_id=$2 AND t.is_active=true', [user, team])
      return !!result.rowCount
    }
    const permissions = async (user: string, team: string) => {
      const result = await pool.query('SELECT r.permissions FROM roles r JOIN user_roles ur ON ur.role_id=r.id WHERE ur.user_id=$1 AND (ur.team_id=$2 OR ur.team_id IS NULL)', [user, team])
      return result.rows.flatMap(row => Array.isArray(row.permissions) ? row.permissions : [])
    }
    if (path === '/api/v1/csrf-token' && method === 'GET') return success({ csrf_token: csrfIssue(token.jti, config.csrfSecret), expires_in: 28800 })
    if (path === '/api/v1/teams' && method === 'GET') {
      if (['page','size','limit'].some(key => url.searchParams.getAll(key).length > 1)) throw new ContractError(3003)
      const { page, size } = pagination({page:url.searchParams.get('page') ?? undefined, size:url.searchParams.get('size') ?? undefined, limit:url.searchParams.get('limit') ?? undefined})
      const total = await pool.query('SELECT count(*)::int AS n FROM teams t JOIN team_members m ON m.team_id=t.id WHERE m.user_id=$1 AND t.is_active=true', [token.sub])
      const result = await pool.query('SELECT t.id,t.name,t.description,t.is_active,t.created_at,(SELECT count(*)::int FROM team_members x WHERE x.team_id=t.id) AS member_count FROM teams t JOIN team_members m ON m.team_id=t.id WHERE m.user_id=$1 AND t.is_active=true ORDER BY t.name LIMIT $2 OFFSET $3', [token.sub,size,(page-1)*size])
      return success({items:result.rows,total:total.rows[0].n,page,size})
    }
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && !csrfVerify(getHeader(event, 'x-csrf-token') ?? '', token.jti, config.csrfSecret)) throw new ContractError(1004)
    if (path === '/api/v1/auth/switch-team' && method === 'POST') {
      const data = TeamSwitchRequest.safeParse(await readBody(event))
      if (!data.success) throw new ContractError(3001)
      if (!await membership(token.sub, data.data.team_id)) throw new ContractError(1007)
      return success({ team_id: data.data.team_id, permissions: await permissions(token.sub, data.data.team_id) })
    }
    const team = getHeader(event, 'x-team-id')
    if (path === '/api/v1/teams' && method === 'POST') {
      const data = z.object({name:z.string().min(2).max(100),description:z.string().optional()}).safeParse(await readBody(event))
      if (!data.success) throw new ContractError(3001)
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const result = await client.query('INSERT INTO teams (name,description) VALUES ($1,$2) RETURNING id,name,description,is_active,created_at', [data.data.name,data.data.description ?? null])
        const id = result.rows[0].id
        const role = await client.query("SELECT id FROM roles WHERE name='admin' AND is_system=true")
        if (!role.rowCount) throw new Error('Missing system administrator role')
        await client.query("INSERT INTO team_members (team_id,user_id,role) VALUES ($1,$2,'owner')", [id,token.sub])
        await client.query('INSERT INTO user_roles (team_id,user_id,role_id) VALUES ($1,$2,$3)', [id,token.sub,role.rows[0].id])
        await client.query('COMMIT'); setResponseStatus(event,201); return success(result.rows[0])
      } catch (error: any) {
        await client.query('ROLLBACK')
        if (error?.code === '23505') { setResponseStatus(event,409); return {code:4001,data:null,message:'Team name already exists',details:{}} }
        throw error
      } finally { client.release() }
    }
    const membersPath = /^\/api\/v1\/teams\/([0-9a-f-]+)\/members(?:\/([0-9a-f-]+))?$/i.exec(path)
    if (membersPath) {
      const targetTeam = membersPath[1], targetUser = membersPath[2]
      if (!uuid.safeParse(targetTeam).success || (targetUser && !uuid.safeParse(targetUser).success)) throw new ContractError(3002)
      if (!team) throw new ContractError(1003)
      if (team !== targetTeam || !await membership(token.sub,targetTeam)) throw new ContractError(1007)
      const actor = await pool.query('SELECT role FROM team_members WHERE team_id=$1 AND user_id=$2', [team,token.sub])
      const actorRole = actor.rows[0]?.role
      if (!targetUser && method === 'GET') {
        const {page,size} = pagination({page:url.searchParams.get('page') ?? undefined,size:url.searchParams.get('size') ?? undefined,limit:url.searchParams.get('limit') ?? undefined})
        const count = await pool.query('SELECT count(*)::int AS n FROM team_members WHERE team_id=$1', [team])
        const result = await pool.query(`SELECT u.id AS user_id,u.username,u.email,u.avatar_url,m.role AS team_role,m.joined_at,
          COALESCE((SELECT jsonb_agg(jsonb_build_object('role_id',r.id,'role_name',r.name)) FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id AND ur.team_id=m.team_id),'[]'::jsonb) AS rbac_roles
          FROM team_members m JOIN users u ON u.id=m.user_id WHERE m.team_id=$1 ORDER BY m.joined_at LIMIT $2 OFFSET $3`, [team,size,(page-1)*size])
        return success({items:result.rows,total:count.rows[0].n,page,size})
      }
      if (!['owner','admin'].includes(actorRole)) throw new ContractError(1002)
      if (!targetUser && method === 'POST') {
        const data = z.object({user_id:uuid,role:z.enum(['owner','admin','member']).default('member')}).safeParse(await readBody(event))
        if (!data.success) throw new ContractError(3001)
        if (data.data.role === 'owner' && actorRole !== 'owner') throw new ContractError(1002)
        const exists = await pool.query('SELECT 1 FROM users WHERE id=$1', [data.data.user_id]); if (!exists.rowCount) throw new ContractError(2001)
        try {
          const result = await pool.query('INSERT INTO team_members (team_id,user_id,role) VALUES ($1,$2,$3) RETURNING team_id,user_id,role,joined_at', [team,data.data.user_id,data.data.role])
          setResponseStatus(event,201); return success(result.rows[0])
        } catch (error: any) { if (error?.code === '23505') {setResponseStatus(event,409);return {code:4001,data:null,message:'Member already exists',details:{}}} throw error }
      }
      if (targetUser && method === 'DELETE') {
        const client = await pool.connect()
        try {
          await client.query('BEGIN')
          const all = await client.query('SELECT user_id,role FROM team_members WHERE team_id=$1 FOR UPDATE', [team])
          const target = all.rows.find(row => row.user_id === targetUser)
          if (!target) throw new ContractError(2001)
          if (target.role === 'owner' && (actorRole !== 'owner' || all.rows.filter(row => row.role === 'owner').length <= 1)) throw new ContractError(1002)
          await client.query('DELETE FROM user_roles WHERE team_id=$1 AND user_id=$2', [team,targetUser])
          await client.query('DELETE FROM team_members WHERE team_id=$1 AND user_id=$2', [team,targetUser])
          await client.query('COMMIT'); return success(null)
        } catch (error) { await client.query('ROLLBACK'); throw error } finally { client.release() }
      }
      throw new ContractError(2001)
    }
    if (path === '/api/v1/auth/me' && method === 'GET') {
      const user = await pool.query('SELECT id,username,email,avatar_url FROM users WHERE id=$1', [token.sub])
      const teams = await pool.query('SELECT t.id AS team_id,t.name AS team_name,m.role FROM teams t JOIN team_members m ON m.team_id=t.id WHERE m.user_id=$1 AND t.is_active=true', [token.sub])
      return success({ ...user.rows[0], teams: teams.rows })
    }
    const rolePath = /^\/api\/v1\/roles(?:\/([0-9a-f-]+))?$/i.exec(path)
    const userRolePath = /^\/api\/v1\/users\/([0-9a-f-]+)\/roles(?:\/([0-9a-f-]+))?$/i.exec(path)
    if (rolePath || userRolePath) {
      if (!team) throw new ContractError(1003)
      if (!await membership(token.sub, team)) throw new ContractError(1007)
      const isAdmin = active.rows[0].is_admin === true
      const fail = (status: number, code: number, message: string) => { setResponseStatus(event, status); return { code, data: null, message, details: {} } }
      if (rolePath && !rolePath[1] && method === 'GET') {
        if (['page','size','limit'].some(key => url.searchParams.getAll(key).length > 1)) throw new ContractError(3003)
        const {page,size} = pagination({page:url.searchParams.get('page') ?? undefined,size:url.searchParams.get('size') ?? undefined,limit:url.searchParams.get('limit') ?? undefined})
        const count = await pool.query('SELECT count(*)::int AS n FROM roles')
        const rows = await pool.query('SELECT id,name,description,is_system,permissions,created_at FROM roles ORDER BY name LIMIT $1 OFFSET $2', [size,(page-1)*size])
        const items = url.searchParams.get('include_permissions') === 'true' ? rows.rows : rows.rows.map(({ permissions: _permissions, ...row }) => row)
        return success({ items,total:count.rows[0].n,page,size })
      }
      if (rolePath && !rolePath[1] && method === 'POST') {
        if (!isAdmin) throw new ContractError(1002)
        const data = RoleInput.safeParse(await readBody(event))
        if (!data.success) throw new ContractError(3001)
        try {
          const result = await pool.query('INSERT INTO roles (name,description,permissions) VALUES ($1,$2,$3) RETURNING id,name,description,is_system,permissions,created_at', [data.data.name,data.data.description ?? null,JSON.stringify(data.data.permissions)])
          setResponseStatus(event,201); return success(result.rows[0])
        } catch (error: any) { if (error?.code === '23505') return fail(409,4001,'Role name already exists'); throw error }
      }
      if (rolePath?.[1] && ['PUT','DELETE'].includes(method)) {
        if (!isAdmin) throw new ContractError(1002)
        if (!uuid.safeParse(rolePath[1]).success) throw new ContractError(3002)
        const result = await pool.query('SELECT id,name,is_system FROM roles WHERE id=$1', [rolePath[1]])
        const role = result.rows[0]
        if (!role) throw new ContractError(2001)
        if (method === 'DELETE') {
          if (role.is_system) return fail(422,4002,'Cannot delete system role')
          const used = await pool.query('SELECT 1 FROM user_roles WHERE role_id=$1 LIMIT 1', [role.id])
          if (used.rowCount) return fail(409,4003,'Role is in use')
          await pool.query('DELETE FROM roles WHERE id=$1', [role.id]); return success(null)
        }
        const data = RoleInput.partial().safeParse(await readBody(event))
        if (!data.success) throw new ContractError(3001)
        if (role.is_system && data.data.name && data.data.name !== role.name) return fail(409,4001,'Cannot modify system role name')
        try {
          const updated = await pool.query('UPDATE roles SET name=COALESCE($2,name),description=COALESCE($3,description),permissions=COALESCE($4::jsonb,permissions) WHERE id=$1 RETURNING id,name,description,is_system,permissions,created_at', [role.id,data.data.name ?? null,data.data.description ?? null,data.data.permissions ? JSON.stringify(data.data.permissions) : null])
          return success(updated.rows[0])
        } catch (error: any) { if (error?.code === '23505') return fail(409,4001,'Role name already exists'); throw error }
      }
      if (userRolePath) {
        const targetUser = userRolePath[1], targetRole = userRolePath[2]
        if (!uuid.safeParse(targetUser).success || (targetRole && !uuid.safeParse(targetRole).success)) throw new ContractError(3002)
        if (!isAdmin && targetUser !== token.sub) throw new ContractError(1002)
        if (!await membership(targetUser, team)) throw new ContractError(1007)
        if (!targetRole && method === 'GET') {
          const rows = await pool.query('SELECT ur.team_id,t.name AS team_name,r.id AS role_id,r.name AS role_name,r.is_system,ur.created_at AS assigned_at FROM user_roles ur JOIN roles r ON r.id=ur.role_id JOIN teams t ON t.id=ur.team_id WHERE ur.user_id=$1 AND ur.team_id=$2', [targetUser,team])
          return success({ user_id:targetUser, roles:rows.rows })
        }
        if (!isAdmin) throw new ContractError(1002)
        if (!targetRole && method === 'POST') {
          const data = z.object({ role_id:uuid, team_id:uuid.optional() }).safeParse(await readBody(event))
          if (!data.success) throw new ContractError(3001)
          if (data.data.team_id && data.data.team_id !== team) throw new ContractError(1007)
          const exists = await pool.query('SELECT 1 FROM roles WHERE id=$1', [data.data.role_id]); if (!exists.rowCount) throw new ContractError(2001)
          const result = await pool.query('INSERT INTO user_roles (user_id,team_id,role_id) VALUES ($1,$2,$3) ON CONFLICT (user_id,team_id,role_id) DO UPDATE SET role_id=EXCLUDED.role_id RETURNING user_id,team_id,role_id,created_at AS assigned_at', [targetUser,team,data.data.role_id])
          setResponseStatus(event,201); return success(result.rows[0])
        }
        if (targetRole && method === 'DELETE') {
          if (url.searchParams.get('team_id') !== team) throw new ContractError(1007)
          await pool.query('DELETE FROM user_roles WHERE user_id=$1 AND team_id=$2 AND role_id=$3', [targetUser,team,targetRole]); return success(null)
        }
      }
      throw new ContractError(2001)
    }
    const route = resolveRoute(path + url.search)
    if (!route) { setResponseStatus(event, 404); return errorResponse(2001).body }
    const isRead = method === 'GET' || method === 'HEAD'
    const personalNotify = route.resource === 'notify' && (/^\/api\/v1\/notify\/notifications\/[^/]+\/read$/.test(path) || path === '/api/v1/notify/preferences')
    const action = (route.resource === 'monitor' || route.resource === 'notify') ? (isRead || personalNotify ? 'read' : 'manage') : undefined
    await authorize(token.sub, team, route.resource, method, membership, permissions, action)
    let normalizedSize: number | undefined
    if (['page', 'size', 'limit'].some(key => url.searchParams.has(key))) {
      if (['page', 'size', 'limit'].some(key => url.searchParams.getAll(key).length > 1)) throw new ContractError(3003)
      const parsed = pagination({ page: url.searchParams.get('page') ?? undefined, size: url.searchParams.get('size') ?? undefined, limit: url.searchParams.get('limit') ?? undefined })
      if (url.searchParams.has('size') || url.searchParams.has('limit')) normalizedSize = parsed.size
    }
    const upstream = { browse: config.browseUrl, hub: config.hubUrl, edit: config.editUrl, generate: config.generateUrl, operate: config.operateUrl, notify: config.notifyUrl, monitor: config.monitorUrl }[route.service]
    const target = new URL(route.path, upstream)
    if (normalizedSize !== undefined) { target.searchParams.delete('limit'); target.searchParams.set('size', String(normalizedSize)) }
    let breaker = breakers.get(route.service)
    if (!breaker) { breaker = new CircuitBreaker(); breakers.set(route.service, breaker) }
    if (!breaker.allow()) {
      setResponseStatus(event,503)
      return errorResponse(5004,{subsystem:route.service,circuit_state:'open',retry_after:60}).body
    }
    try {
      const upstreamFetch: typeof fetch = async (input, init) => {
        const response = await fetch(input, { ...init, redirect:'manual' })
        if (response.status >= 500) { breaker!.failure(); throw new Error('Upstream unavailable') }
        breaker!.success()
        const headers = new Headers(response.headers); headers.delete('set-cookie')
        return new Response(response.body, {status:response.status,statusText:response.statusText,headers})
      }
      return await proxyRequest(event, target.toString(), { fetch:upstreamFetch, fetchOptions: { signal: AbortSignal.timeout(30000), headers: { 'x-user-id': token.sub, 'x-team-id': team! } } })
    } catch (error: any) {
      // A transport error has not yet been recorded by upstreamFetch.
      if (error?.cause?.message !== 'Upstream unavailable') breaker.failure()
      const cause = error?.cause ?? error
      const timeout = cause?.name === 'TimeoutError' || cause?.name === 'AbortError'
      const response = errorResponse(timeout ? 5005 : 5004)
      setResponseStatus(event, response.status); return response.body
    }
  } catch (error) {
    if (error instanceof ContractError) { const response = errorResponse(error.code); setResponseStatus(event, response.status); return response.body }
    if (error instanceof InvalidCredentials) { setResponseStatus(event, error.status); return { code: error.code, data: null, message: error.message, details: {} } }
    setResponseStatus(event, 500); return errorResponse(5001).body
  }
})
