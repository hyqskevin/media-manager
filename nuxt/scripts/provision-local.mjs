// Creates only new mm14_* databases/roles in the dedicated validation container.
// Refuses to overwrite existing databases, roles, or local credential files.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const root = new URL('../../../', import.meta.url)
const specs = [
  ['manager','media-manager/nuxt','NUXT_DATABASE_URL'], ['browse','ai-info-crawl/nuxt','DATABASE_URL'],
  ['edit','ai-article-edit/nuxt','DATABASE_URL'], ['generate','ai-poster-generate/nuxt','DATABASE_URL'],
  ['operate','media-manager/nuxt/operate','OPERATE_DATABASE_URL'], ['monitor','monitor-service/nuxt','DATABASE_URL'],
  ['notify','notify-service/nuxt','DATABASE_URL'],
]
const psql = (db, input) => execFileSync('docker', ['exec','-i','media-matrix-pg16','psql','-v','ON_ERROR_STOP=1','-U','matrix','-d',db,'-At'], { input, encoding:'utf8' })
const plans = specs.map(([name, project, key]) => {
  const migrationRoot = name === 'operate' ? 'media-manager/nuxt' : project
  const read = file => readFileSync(new URL(`${migrationRoot}/migrations/${name}/${file}`, root), 'utf8')
  const env = fileURLToPath(new URL(`${project}/.env.local`, root))
  if (existsSync(env)) throw new Error(`Refusing to overwrite ${env}`)
  return { name, key, db:`mm14_${name}`, role:`mm14_${name}_app`, env, up:read('001_up.sql'), upgrade:read('002_up.sql'), third:name === 'manager' ? read('003_up.sql') : '', fourth:name === 'manager' ? read('004_up.sql') : '', fifth:name === 'manager' ? read('005_up.sql') : '', grants:read('runtime_role.sql') }
})
const existingDbs = new Set(psql('matrix', 'SELECT datname FROM pg_database;').trim().split('\n'))
const existingRoles = new Set(psql('matrix', 'SELECT rolname FROM pg_roles;').trim().split('\n'))
for (const plan of plans) if (existingDbs.has(plan.db) || existingRoles.has(plan.role)) throw new Error(`Refusing to overwrite database or role for ${plan.name}`)
// This dedicated container initially contains only the matrix superuser. Do not alter other clusters.
for (const db of ['matrix','postgres','template0','template1']) psql('matrix', `REVOKE CONNECT ON DATABASE "${db}" FROM PUBLIC;`)
for (const plan of plans) {
  const password = randomBytes(24).toString('hex')
  psql('matrix', `CREATE DATABASE "${plan.db}";`)
  psql(plan.db, plan.up); psql(plan.db, plan.upgrade); if (plan.third) psql(plan.db, plan.third); if (plan.fourth) psql(plan.db, plan.fourth); if (plan.fifth) psql(plan.db, plan.fifth)
  psql(plan.db, plan.grants.replaceAll(':"app_role"', `"${plan.role}"`).replaceAll(':"db_name"', `"${plan.db}"`))
  // The runtime role may create isolated schemas inside its own database so tests can
  // use a private schema, but it still cannot create objects in the public schema.
  psql('matrix', `GRANT CREATE ON DATABASE "${plan.db}" TO "${plan.role}";`)
  psql(plan.db, `ALTER ROLE "${plan.role}" PASSWORD '${password}';`)
  const connectionString = `postgresql://${plan.role}:${password}@127.0.0.1:15432/${plan.db}`
  writeFileSync(plan.env, `${plan.key}=${connectionString}\n`, { mode:0o600, flag:'wx' })
  const pool = new pg.Pool({ connectionString })
  try {
    const row = (await pool.query('SELECT current_database() AS db, current_user AS role')).rows[0]
    if (row.db !== plan.db || row.role !== plan.role) throw new Error(`Incorrect login identity for ${plan.name}`)

  } finally { await pool.end() }
  console.log(`${plan.name}: database, migration, role and local configuration created`)
}

for (const plan of plans) {
  const env = readFileSync(plan.env, 'utf8').trim().split('=')[1]
  const pool = new pg.Pool({ connectionString:env })
  try {
    for (const other of plans.filter(other => other.db !== plan.db)) {
      const allowed = (await pool.query('SELECT has_database_privilege(current_user, $1, $2) AS allowed', [other.db, 'CONNECT'])).rows[0].allowed
      if (allowed) throw new Error(`Cross-database access: ${plan.name} -> ${other.name}`)
    }
    const allowed = (await pool.query("SELECT has_database_privilege(current_user, 'matrix', 'CONNECT') AS allowed")).rows[0].allowed
    if (allowed) throw new Error(`Unexpected administrative database access: ${plan.name}`)
    const canCreateSchema = (await pool.query("SELECT has_database_privilege(current_user, current_database(), 'CREATE') AS allowed")).rows[0].allowed
    if (!canCreateSchema) throw new Error(`Runtime role cannot create an isolated test schema: ${plan.name}`)
    const publicCreate = (await pool.query("SELECT has_schema_privilege(current_user, 'public', 'CREATE') AS allowed")).rows[0].allowed
    if (publicCreate) throw new Error(`Runtime role can create objects in the public schema: ${plan.name}`)
  } finally { await pool.end() }
}
console.log('All seven runtime accounts are isolated from the other six databases and matrix.')
