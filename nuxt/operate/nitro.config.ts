export default defineNitroConfig({
  compatibilityDate: '2025-07-01',
  preset: 'node-server',
  runtimeConfig: {
    operateDatabaseUrl: '',
    editUrl: 'http://127.0.0.1:8102',
    generateUrl: 'http://127.0.0.1:8103',
    serviceToken: '',
  },
})
