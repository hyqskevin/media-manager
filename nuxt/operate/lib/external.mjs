/**
 * @param {{ editUrl: string, generateUrl: string, serviceToken: string, bridgeDispatch: (account: any, message: any) => Promise<boolean>, bridgeCheckAuth: (account: any) => Promise<boolean> }} config
 */
export function createExternal(config) {
  const json = async (response) => {
    const payload = await response.json().catch(() => null)
    if (!response.ok) {
      const code = typeof payload?.code === 'number' ? payload.code : 5003
      throw Object.assign(new Error(payload?.message ?? 'Upstream request failed'), { code })
    }
    return payload?.data ?? payload
  }

  // Service-to-service calls carry the team context and a service identity token.
  const internal = async (path, team, init = {}) => {
    const response = await fetch(`${config.editUrl}${path}`, {
      ...init,
      headers: {
        'content-type': 'application/json',
        'x-team-id': team,
        authorization: `Bearer ${config.serviceToken}`,
        ...(init.headers ?? {}),
      },
    })
    return json(response)
  }

  const readThrough = async (base, path, team) => {
    const response = await fetch(`${base}${path}`, {
      headers: { 'x-team-id': team, authorization: `Bearer ${config.serviceToken}` },
    })
    if (response.status === 404) return null
    return json(response)
  }

  return {
    draft: (team, id) => readThrough(config.editUrl, `/api/v1/edit/drafts/${id}`, team),
    poster: (team, id) => readThrough(config.generateUrl, `/api/v1/generate/posters/${id}`, team),
    checkAuth: account => config.bridgeCheckAuth(account),
    lock: async (team, draftId, lockedBy) => {
      await internal(`/api/v1/edit/drafts/${draftId}/lock`, team, {
        method: 'POST',
        body: JSON.stringify({ locked_by: lockedBy, ttl_seconds: 3600 }),
      })
    },
    unlock: async (team, draftId, lockedBy) => {
      await internal(`/api/v1/edit/drafts/${draftId}/unlock`, team, {
        method: 'POST',
        body: JSON.stringify({ locked_by: lockedBy }),
      })
    },
    confirm: async (team, draftId, workflowId, publishTaskIds, publishedAt) => {
      await internal(`/api/v1/edit/drafts/${draftId}/publish-confirm`, team, {
        method: 'POST',
        body: JSON.stringify({
          locked_by: workflowId,
          publish_task_ids: publishTaskIds,
          published_at: publishedAt,
        }),
      })
    },
    dispatch: (account, message) => config.bridgeDispatch(account, message),
  }
}
