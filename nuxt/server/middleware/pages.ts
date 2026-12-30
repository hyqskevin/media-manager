import { defineEventHandler, getMethod, getRequestURL, proxyRequest, setResponseStatus } from 'h3'

export default defineEventHandler(async (event) => {
  const method = getMethod(event)
  if (method !== 'GET' && method !== 'HEAD') return
  const url = getRequestURL(event)
  let decoded: string
  try { decoded = decodeURIComponent(url.pathname) } catch { setResponseStatus(event, 400); return '无效路径' }
  if (/^\/hub\/api(?:\/|$)/i.test(decoded) || decoded.includes('\\')) { setResponseStatus(event, 404); return '资源不存在' }
  const key = url.pathname.split('/')[1]
  const config = useRuntimeConfig(event)
  const destinations: Record<string, string> = {
    crawl: config.browseUrl, hub: config.hubPageUrl, edit: config.editUrl,
    generate: config.generateUrl, monitor: config.monitorUrl, notify: config.notifyUrl,
  }
  const upstream = destinations[key]
  if (!upstream) return
  try { return await proxyRequest(event, new URL(url.pathname + url.search, upstream).toString(), { fetchOptions: { signal: AbortSignal.timeout(30000) } }) }
  catch { setResponseStatus(event, 503); return '该模块暂时不可用，请稍后重试。' }
})
