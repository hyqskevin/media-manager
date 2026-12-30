export default defineNitroConfig({
  compatibilityDate: '2025-07-01',
  preset: 'node-server',
  runtimeConfig: {
    operateDatabaseUrl: process.env.NUXT_OPERATE_DATABASE_URL ?? process.env.OPERATE_DATABASE_URL ?? '',
    editUrl: 'http://127.0.0.1:8102',
    generateUrl: 'http://127.0.0.1:8103',
    serviceToken: process.env.NUXT_SERVICE_TOKEN ?? process.env.SERVICE_TOKEN ?? '',
  },
})
