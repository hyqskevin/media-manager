export default defineNuxtConfig({
  compatibilityDate: '2025-07-01',
  devtools: { enabled: false },
  modules: ['@pinia/nuxt'],
  runtimeConfig: {
    databaseUrl: '', redisUrl: '', jwtSecret: '', csrfSecret: '', corsOrigins: 'http://localhost:5173,http://localhost:8000',
    browseUrl: 'http://127.0.0.1:8101', hubUrl: 'http://hub:8000', hubPageUrl: 'http://hub:8000', editUrl: 'http://127.0.0.1:8102',
    generateUrl: 'http://127.0.0.1:8103', operateUrl: 'http://127.0.0.1:8104', notifyUrl: 'http://127.0.0.1:8105', monitorUrl: 'http://127.0.0.1:8106',
  },
})
