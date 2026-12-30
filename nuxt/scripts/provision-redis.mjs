import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { createClient } from 'redis'
const config = '.redis.local.conf', env = '.env.local'
if (existsSync(config)) throw new Error('Refusing to overwrite Redis configuration')
if (!existsSync(env)) throw new Error('Run database provisioning first')
if (readFileSync(env,'utf8').includes('NUXT_REDIS_URL=')) throw new Error('Redis URL already configured')
const containers=execFileSync('docker',['ps','-a','--format','{{.Names}}'],{encoding:'utf8'}).split('\n')
const volumes=execFileSync('docker',['volume','ls','--format','{{.Name}}'],{encoding:'utf8'}).split('\n')
if(containers.some(name=>name.startsWith('media-matrix-redis-f0-')) || volumes.includes('media-matrix-redis-f0_redis-data')) throw new Error('Refusing to reuse existing Redis container or volume')
const password=randomBytes(32).toString('hex')
writeFileSync(config,`bind 0.0.0.0\nprotected-mode yes\nport 6379\nappendonly yes\ndir /data\nrequirepass ${password}\n`,{mode:0o600,flag:'wx'})
execFileSync('docker',['compose','-p','media-matrix-redis-f0','-f','docker-compose.redis.yml','up','-d'],{stdio:'inherit'})
const url=`redis://:${password}@127.0.0.1:16379/0`
let client
for(let i=0;i<40;i++) {
  client=createClient({url,socket:{connectTimeout:1000,reconnectStrategy:false}});client.on('error',()=>{})
  try {await client.connect();break} catch {if(i===39) throw new Error('Redis did not start');await new Promise(r=>setTimeout(r,100))}
}
if(await client.ping() !== 'PONG') throw new Error('Redis validation failed')
await client.close()
appendFileSync(env,`NUXT_REDIS_URL=${url}\n`,{mode:0o600})
console.log('Redis instance and local configuration created')
