import pg from 'pg'
let pool: pg.Pool | undefined
export function database(url: string): pg.Pool {
  if (!url) throw new Error('NUXT_DATABASE_URL is required')
  pool ??= new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 3000 })
  return pool
}
