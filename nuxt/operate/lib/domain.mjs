const stages = ['todo', 'in_progress', 'review', 'ready_to_publish', 'done']

export function nextStage(current, target) {
  const i = stages.indexOf(current)
  if (i < 0 || i === stages.length - 1 || stages[i + 1] !== target) {
    throw Object.assign(new Error('Workflow stage transition invalid'), { code: 4010 })
  }
  return target
}

export function classifyReceipt(receipt) {
  if (receipt?.status === 'success') return 'success'
  if (receipt?.status === 'failed') return 'failed'
  return 'unknown'
}

export function canRetry(status) {
  return status === 'failed'
}

export function sameReview(a, b) {
  if (!a || !b || a.version == null || b.version == null || !Array.isArray(a.assets) || !Array.isArray(b.assets) || !Array.isArray(a.target_account_ids) || !Array.isArray(b.target_account_ids)) return false
  const sorted = values => JSON.stringify([...values].sort())
  return a.version === b.version && sorted(a.assets) === sorted(b.assets) && sorted(a.target_account_ids) === sorted(b.target_account_ids)
}
