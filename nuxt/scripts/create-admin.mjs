import pg from 'pg'
import { bootstrap } from '../server/core/bootstrap.ts'
const { NUXT_DATABASE_URL, BOOTSTRAP_EMAIL, BOOTSTRAP_USERNAME, BOOTSTRAP_PASSWORD, BOOTSTRAP_TEAM } = process.env
if (![NUXT_DATABASE_URL, BOOTSTRAP_EMAIL, BOOTSTRAP_USERNAME, BOOTSTRAP_PASSWORD, BOOTSTRAP_TEAM].every(Boolean)) throw new Error('Missing database URL or bootstrap environment variables')
const pool = new pg.Pool({ connectionString: NUXT_DATABASE_URL })
try {
  await bootstrap(pool, { email:BOOTSTRAP_EMAIL, username:BOOTSTRAP_USERNAME, password:BOOTSTRAP_PASSWORD, teamName:BOOTSTRAP_TEAM })
  console.log('Initial administrator and team created')
} finally { await pool.end() }
