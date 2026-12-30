import { defineEventHandler, getHeader, getMethod, getRequestURL, readBody, setResponseStatus } from 'h3'
import { ContractError, errorResponse } from '@media-matrix/media-common'
import { operateServiceInstance } from '../../../lib/runtime.mjs'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const success = (data: unknown) => ({ code: 0, data, message: 'ok' })

function requiredUuid(value: unknown, message = 'Invalid identifier') {
  if (typeof value !== 'string' || !uuid.test(value)) throw new ContractError(3002)
  return value
}

function context(event: any) {
  const team = getHeader(event, 'x-team-id')
  const user = getHeader(event, 'x-user-id')
  if (!team) throw new ContractError(1003)
  if (!user) throw new ContractError(1001)
  requiredUuid(team)
  requiredUuid(user)
  return { team, user }
}

const body = async (event: any) => {
  const parsed = await readBody(event).catch(() => ({}))
  return parsed && typeof parsed === 'object' ? parsed : {}
}

export default defineEventHandler(async (event) => {
  try {
    const url = getRequestURL(event)
    const method = getMethod(event)
    const path = url.pathname.replace(/^\/api\/v1\/operate/, '')
    const service = operateServiceInstance()
    const { team, user } = context(event)

    if (path === '/accounts' && method === 'GET') {
      return success(await service.accounts(team))
    }
    if (path === '/accounts' && method === 'POST') {
      const input = await body(event)
      setResponseStatus(event, 201)
      return success(await service.createAccount(team, input))
    }
    const accountGroups = /^\/accounts\/([^/]+)\/groups$/.exec(path)
    if (accountGroups) {
      const id = requiredUuid(accountGroups[1])
      if (method === 'GET') return success(await service.groups(team))
      if (method === 'POST') {
        const input = await body(event)
        setResponseStatus(event, 201)
        return success(await service.createGroup(team, input))
      }
    }
    const accountCheck = /^\/accounts\/([^/]+)\/check-auth$/.exec(path)
    if (accountCheck && method === 'POST') {
      const id = requiredUuid(accountCheck[1])
      return success(await service.checkAuth(team, id))
    }
    const accountItem = /^\/accounts\/([^/]+)$/.exec(path)
    if (accountItem && method === 'GET') {
      const id = requiredUuid(accountItem[1])
      return success(await service.account(team, id))
    }

    if (path === '/workflow/tasks' && method === 'GET') {
      return success(await service.tasks(team))
    }
    if (path === '/workflow/tasks' && method === 'POST') {
      const input = await body(event)
      setResponseStatus(event, 201)
      return success(await service.createTask(team, input, user))
    }
    const taskItem = /^\/workflow\/tasks\/([^/]+)$/.exec(path)
    if (taskItem && method === 'GET') {
      const id = requiredUuid(taskItem[1])
      return success(await service.getTask(team, id))
    }
    const taskStage = /^\/workflow\/tasks\/([^/]+)\/stage$/.exec(path)
    if (taskStage && method === 'PATCH') {
      const id = requiredUuid(taskStage[1])
      const input = await body(event)
      if (typeof input.stage !== 'string') throw new ContractError(3001)
      return success(await service.move(team, id, input.stage, input.target_account_ids))
    }

    if (path === '/publish' && method === 'POST') {
      const input = await body(event)
      const result = await service.publish(team, input)
      return success({ publish_tasks: result })
    }
    if (path === '/publish/records' && method === 'GET') {
      return success(await service.records(team, url.searchParams.get('workflow_task_id') ?? undefined))
    }
    const publishTask = /^\/publish\/tasks\/([^/]+)$/.exec(path)
    if (publishTask && method === 'GET') {
      const id = requiredUuid(publishTask[1])
      return success(await service.record(team, id))
    }
    const publishRetry = /^\/publish\/tasks\/([^/]+)\/retry$/.exec(path)
    if (publishRetry && method === 'POST') {
      const id = requiredUuid(publishRetry[1])
      return success(await service.retry(team, id))
    }
    const publishReconcile = /^\/publish\/tasks\/([^/]+)\/reconcile$/.exec(path)
    if (publishReconcile && method === 'POST') {
      const id = requiredUuid(publishReconcile[1])
      return success(await service.reconcile(team, id, await body(event)))
    }
    const publishReceipt = /^\/publish\/tasks\/([^/]+)\/receipt$/.exec(path)
    if (publishReceipt && method === 'POST') {
      const id = requiredUuid(publishReceipt[1])
      await service.receipt(url.searchParams.get('media_account_id') ?? '', id, await body(event))
      return success({ accepted: true })
    }

    throw new ContractError(3004)
  } catch (error: any) {
    if (error instanceof ContractError) {
      const response = errorResponse(error.code)
      setResponseStatus(event, response.status)
      return response.body
    }
    if (typeof error?.code === 'number' && error.code >= 1000 && error.code < 5000) {
      const response = errorResponse(error.code)
      setResponseStatus(event, response.status)
      return response.body
    }
    throw error
  }
})
