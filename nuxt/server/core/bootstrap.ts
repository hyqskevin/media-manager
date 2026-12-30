import { randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import type pg from 'pg'
import { z } from 'zod'
const inputSchema = z.object({ email:z.string().email(), username:z.string().min(2).max(32), password:z.string().min(8).max(72), teamName:z.string().min(2).max(100) })
export async function bootstrap(pool: pg.Pool, input: z.infer<typeof inputSchema>) {
  const data = inputSchema.parse(input)
  const passwordHash = await bcrypt.hash(data.password, 12)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(1470001)')
    const count = await client.query('SELECT count(*)::int AS n FROM users')
    if (count.rows[0].n !== 0) throw new Error('Bootstrap is only permitted on an empty manager database')
    const userId = randomUUID(), teamId = randomUUID(), roleId = randomUUID()
    const resources = ['browse','edit','generate','operate','monitor','notify']
    const permissions = resources.flatMap(resource => ['read','write','delete','manage'].map(action => ({ resource, action })))
    const viewer = resources.map(resource => ({ resource, action:'read' }))
    const editor = [...viewer, ...['browse','edit','generate','operate'].map(resource => ({resource, action:'write'}))]
    const operator = [...viewer, {resource:'operate', action:'write'}]
    await client.query('INSERT INTO users (id,username,email,password_hash,is_admin) VALUES ($1,$2,$3,$4,true)', [userId,data.username,data.email,passwordHash])
    await client.query('INSERT INTO teams (id,name) VALUES ($1,$2)', [teamId,data.teamName])
    await client.query("INSERT INTO team_members (team_id,user_id,role) VALUES ($1,$2,'owner')", [teamId,userId])
    await client.query("INSERT INTO roles (id,name,description,permissions,is_system) VALUES ($1,'admin','Administrator',$2,true)", [roleId,JSON.stringify(permissions)])
    for (const [name, grants] of [['viewer',viewer], ['editor',editor], ['operator',operator]] as const) {
      await client.query('INSERT INTO roles (name,permissions,is_system) VALUES ($1,$2,true)', [name,JSON.stringify(grants)])
    }
    await client.query('INSERT INTO user_roles (user_id,team_id,role_id) VALUES ($1,$2,$3)', [userId,teamId,roleId])
    await client.query('COMMIT')
    return { userId, teamId }
  } catch (error) { await client.query('ROLLBACK'); throw error }
  finally { client.release() }
}
