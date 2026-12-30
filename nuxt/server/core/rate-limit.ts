import { createClient } from 'redis'
type EvalClient = { eval(script: string, options: { keys: string[], arguments: string[] }): Promise<unknown> }
const script = `
local key, capacity, rate = KEYS[1], tonumber(ARGV[1]), tonumber(ARGV[2])
local clock = redis.call('TIME')
local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
local bucket = redis.call('HMGET', key, 'tokens', 'last')
local tokens = tonumber(bucket[1]) or capacity
local last = tonumber(bucket[2]) or now
tokens = math.min(capacity, tokens + math.max(0, now - last) * rate / 1000)
local allowed = 0
if tokens >= 1 then tokens = tokens - 1; allowed = 1 end
redis.call('HSET', key, 'tokens', tokens, 'last', now)
redis.call('EXPIRE', key, 60)
return allowed
`
export async function consumeToken(client: EvalClient, key: string, capacity = 200, rate = 100): Promise<boolean> {
  return Number(await client.eval(script, {keys:[key],arguments:[String(capacity),String(rate)]})) === 1
}
let connection: Promise<ReturnType<typeof createClient>> | undefined
export function redisConnection(url: string): Promise<ReturnType<typeof createClient>> {
  if (!url) throw new Error('NUXT_REDIS_URL is required')
  if (!connection) {
    const client = createClient({ url, socket:{connectTimeout:2000,reconnectStrategy:false} })
    client.on('error', () => {})
    connection = client.connect().then(() => client).catch(error => { connection = undefined; throw error })
  }
  return connection
}
