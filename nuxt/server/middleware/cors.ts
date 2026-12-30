import { defineEventHandler, getHeader, getMethod, setHeader, setResponseStatus } from 'h3'
export default defineEventHandler((event) => {
  const origin = getHeader(event, 'origin')
  if (!origin) return
  const allowed = useRuntimeConfig(event).corsOrigins.split(',').map((s: string) => s.trim()).filter(Boolean)
  setHeader(event, 'Vary', 'Origin')
  if (!allowed.includes(origin) || origin === '*') {
    setResponseStatus(event, 403)
    return { code: 1002, data: null, message: 'Origin not allowed', details: {} }
  }
  setHeader(event, 'Access-Control-Allow-Origin', origin)
  setHeader(event, 'Access-Control-Allow-Credentials', 'true')
  if (getMethod(event) === 'OPTIONS') {
    setHeader(event, 'Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
    setHeader(event, 'Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Team-Id, X-CSRF-Token, Idempotency-Key')
    setHeader(event, 'Access-Control-Max-Age', 3600)
    setResponseStatus(event, 204)
    return ''
  }
})
