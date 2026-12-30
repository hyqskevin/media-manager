import pg from 'pg'
import { useRuntimeConfig } from 'nitropack/runtime'
import { OperateService } from './service.mjs'

/**
 * @typedef {Object} OperateExternal
 * @property {(team: string, id: string) => Promise<any>} draft
 * @property {(team: string, id: string) => Promise<any>} poster
 * @property {(account: any) => Promise<boolean>} checkAuth
 * @property {(team: string, draftId: string, lockedBy: string) => Promise<void>} lock
 * @property {(team: string, draftId: string, lockedBy: string) => Promise<void>} unlock
 * @property {(team: string, draftId: string, workflowId: string, publishTaskIds: string[], publishedAt: string) => Promise<void>} confirm
 * @property {(account: any, message: any) => Promise<boolean>} dispatch
 * @property {((url: string) => Promise<boolean>)} [assetReadable]
 */

let pool
let service

export function operatePool(url) {
  if (!pool) pool = new pg.Pool({ connectionString: url })
  return pool
}

export function operateService(external) {
  const databaseUrl = useRuntimeConfig().operateDatabaseUrl
  service = new OperateService(operatePool(databaseUrl), external)
  return service
}

export function operateServiceInstance() {
  if (!service) throw new Error('Operate service is not initialised')
  return service
}
