import { defineNitroPlugin } from 'nitropack/runtime'
import { operateService } from '../lib/runtime.mjs'
import { createExternal } from '../lib/external.mjs'
import { requestBridgeAction, bridgeSessions } from '../lib/bridge.mjs'

export default defineNitroPlugin((nitro) => {
  nitro.hooks.hook('request', () => {})
  const config = useRuntimeConfig()
  const external = createExternal({
    editUrl: String(config.editUrl ?? 'http://127.0.0.1:8102'),
    generateUrl: String(config.generateUrl ?? 'http://127.0.0.1:8103'),
    serviceToken: String(config.serviceToken ?? ''),
    bridgeDispatch: (account, message) => requestBridgeAction(account.id, message),
    bridgeCheckAuth: async account => {
      if (!bridgeSessions().has(account.id)) return false
      return requestBridgeAction(account.id, { type: 'check-auth' }, 10000)
    },
  })
  operateService(external)
})
