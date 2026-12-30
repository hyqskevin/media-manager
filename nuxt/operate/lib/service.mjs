import { randomUUID, createHash, randomBytes } from 'node:crypto'
import { EventEnvelope } from '@media-matrix/media-common'
import { nextStage, sameReview } from './domain.mjs'

const fail = (code, message) => { throw Object.assign(new Error(message), { code }) }
const one = r => r.rows[0]
const hash = value => createHash('sha256').update(value).digest('hex')
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const requiredId = value => { if (!uuid.test(value || '')) fail(3001,'Invalid ID'); return value }
const ids = list => { if (!Array.isArray(list) || !list.length || new Set(list).size !== list.length) fail(3001,'Invalid target accounts'); return list.map(requiredId).sort() }
export class OperateService {
  constructor(pool, external) { this.pool=pool; this.external=external }
  async transaction(fn) { const c=await this.pool.connect(); try { await c.query('BEGIN'); const r=await fn(c); await c.query('COMMIT'); return r } catch(e) { await c.query('ROLLBACK'); throw e } finally { c.release() } }
  async createGroup(team, input) { requiredId(team); if(!input.name?.trim()) fail(3001,'Name required'); return one(await this.pool.query('INSERT INTO operate_account_groups(id,team_id,name) VALUES($1,$2,$3) RETURNING *',[randomUUID(),team,input.name.trim()])) }
  async groups(team) { return (await this.pool.query('SELECT * FROM operate_account_groups WHERE team_id=$1 ORDER BY name',[requiredId(team)])).rows }
  async createAccount(team, input) {
    requiredId(team); if(!input.platform?.trim() || !input.account_name?.trim()) fail(3001,'Platform and name required')
    if(input.group_id) { const g=await this.pool.query('SELECT id FROM operate_account_groups WHERE team_id=$1 AND id=$2',[team,requiredId(input.group_id)]); if(!g.rowCount) fail(2001,'Group not found') }
    const token=randomBytes(32).toString('base64url')
    const row=one(await this.pool.query('INSERT INTO operate_accounts(id,team_id,group_id,platform,account_name,token_hash) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,team_id,group_id,platform,account_name,status,created_at',[randomUUID(),team,input.group_id||null,input.platform,input.account_name,hash(token)]))
    return {...row,bridge_token:token}
  }
  async accounts(team) { return (await this.pool.query('SELECT id,team_id,group_id,platform,account_name,status,last_auth_at,created_at FROM operate_accounts WHERE team_id=$1 ORDER BY created_at',[requiredId(team)])).rows }
  async account(team,id,c=this.pool) { const a=one(await c.query('SELECT id,team_id,group_id,platform,account_name,status,last_auth_at FROM operate_accounts WHERE team_id=$1 AND id=$2',[requiredId(team),requiredId(id)])); if(!a) fail(2001,'Account not found'); return a }
  async checkAuth(team,id) { const a=await this.account(team,id); const valid=await this.external.checkAuth(a); await this.pool.query('UPDATE operate_accounts SET status=$3,last_auth_at=now() WHERE team_id=$1 AND id=$2',[team,id,valid?'active':'relogin_required']); return {is_valid:!!valid,checked_at:new Date().toISOString()} }
  async createTask(team,input,userId) { requiredId(team); if(!input.title?.trim()) fail(3001,'Title required'); for(const key of ['draft_id','poster_id','assignee_id']) if(input[key]) requiredId(input[key]); if(input.scheduled_at && isNaN(Date.parse(input.scheduled_at))) fail(3001,'Invalid schedule'); const creator=userId||input.assignee_id||null; if(creator) requiredId(creator); return one(await this.pool.query('INSERT INTO operate_workflow_tasks(id,team_id,title,draft_id,poster_id,scheduled_at,assignee_id,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',[randomUUID(),team,input.title.trim(),input.draft_id||null,input.poster_id||null,input.scheduled_at||null,input.assignee_id||null,creator])) }
  async setCreator(team,id,userId) { requiredId(team); requiredId(userId); const t=await this.getTask(team,id); if(t.created_by) return t; return one(await this.pool.query('UPDATE operate_workflow_tasks SET created_by=$3 WHERE team_id=$1 AND id=$2 RETURNING *',[team,id,userId])) }
  async getTask(team,id,c=this.pool,lock=false) { const task=one(await c.query('SELECT * FROM operate_workflow_tasks WHERE team_id=$1 AND id=$2'+(lock?' FOR UPDATE':''),[requiredId(team),requiredId(id)])); if(!task) fail(2001,'Workflow not found'); return task }
  async tasks(team) { return (await this.pool.query('SELECT * FROM operate_workflow_tasks WHERE team_id=$1 ORDER BY created_at DESC',[requiredId(team)])).rows }
  async snapshot(team,task,accountIds) {
    const targets=ids(accountIds); for (const id of targets) await this.account(team,id)
    if(!task.draft_id) fail(3001,'Draft required')
    const draft=await this.external.draft(team,task.draft_id)
    if(!draft || draft.status!=='ready_to_publish' || draft.version==null) fail(4002,'Draft must be ready with a version')
    const poster=task.poster_id ? await this.external.poster(team,task.poster_id) : null
    if(task.poster_id && (!poster || poster.status!=='completed' || !poster.image_url)) fail(4002,'Poster is not ready')
    if(poster && this.external.assetReadable && !await this.external.assetReadable(poster.image_url)) fail(4002,'Asset unavailable')
    return {version:draft.version,assets:poster?[`${task.poster_id}:${poster.image_url}`]:[],target_account_ids:targets, draft, poster}
  }
  async move(team,id,target,accountIds) { return this.transaction(async c=>{ const t=await this.getTask(team,id,c,true); nextStage(t.stage,target); if(target==='done') fail(4010,'Completion requires publication confirmation'); let snapshot=null; if(target==='ready_to_publish') snapshot=await this.snapshot(team,t,accountIds); return one(await c.query('UPDATE operate_workflow_tasks SET stage=$3,review_version=coalesce($4,review_version),review_snapshot=coalesce($5,review_snapshot),updated_at=now() WHERE team_id=$1 AND id=$2 RETURNING *',[team,id,target,snapshot?String(snapshot.version):null,snapshot?JSON.stringify(snapshot):null])) }) }
  async publish(team,input) {
    requiredId(team); requiredId(input.workflow_task_id)
    let changed=false, dispatch=[]
    const result=await this.transaction(async c=>{
      const t=await this.getTask(team,input.workflow_task_id,c,true)
      const existing=(await c.query('SELECT * FROM operate_publish_tasks WHERE team_id=$1 AND workflow_task_id=$2 AND review_version=$3 ORDER BY media_account_id',[team,t.id,t.review_version])).rows
      if(existing.length) { if(input.target_account_ids && JSON.stringify(ids(input.target_account_ids))!==JSON.stringify(ids(existing.map(x=>x.media_account_id)))) fail(3001,'Target mismatch'); return existing }
      if(t.stage!=='ready_to_publish'||!t.review_snapshot) fail(4010,'Review required')
      const targets=input.target_account_ids ? ids(input.target_account_ids) : ids(t.review_snapshot.target_account_ids)
      const snap=await this.snapshot(team,t,targets)
      if(!sameReview(t.review_snapshot,snap)) { await c.query("UPDATE operate_workflow_tasks SET stage='review',review_snapshot=NULL WHERE team_id=$1 AND id=$2",[team,t.id]); changed=true; return [] }
      const accounts=[]; for(const id of targets) {const a=await this.account(team,id,c); if(!await this.external.checkAuth(a)) fail(4004,'Account authentication unavailable'); accounts.push(a)}
      await this.external.lock(team,t.draft_id,t.id)
      const out=[]
      for(const a of accounts) { const p=one(await c.query("INSERT INTO operate_publish_tasks(id,team_id,workflow_task_id,review_version,media_account_id,platform,status) VALUES($1,$2,$3,$4,$5,$6,'publishing') RETURNING *",[randomUUID(),team,t.id,t.review_version,a.id,a.platform])); out.push(p); dispatch.push([a,p,snap]) }
      return out
    })
    if(changed) fail(4010,'Review changed')
    for (const [a,p,snap] of dispatch) { try { if(!await this.external.dispatch(a,{type:'publish',task_id:p.id,adapter:a.platform,payload:{article:snap.draft,images:snap.poster?[snap.poster.image_url]:[]}})) await this.disconnect(a.id) } catch { await this.disconnect(a.id) } }
    return result
  }
  async records(team,workflowId) { const values=[requiredId(team)]; let filter=''; if(workflowId){filter=' AND workflow_task_id=$2';values.push(requiredId(workflowId))}; return (await this.pool.query('SELECT * FROM operate_publish_tasks WHERE team_id=$1'+filter+' ORDER BY created_at',values)).rows }
  async record(team,id) { const p=one(await this.pool.query('SELECT * FROM operate_publish_tasks WHERE team_id=$1 AND id=$2',[requiredId(team),requiredId(id)])); if(!p) fail(2001,'Publish task not found'); return p }
  async disconnect(accountId) { await this.pool.query("UPDATE operate_publish_tasks SET status='unknown',updated_at=now() WHERE media_account_id=$1 AND status='publishing'",[requiredId(accountId)]) }
  async receipt(accountId,id,payload) {
    requiredId(accountId); requiredId(id)
    if(!['success','failed'].includes(payload?.status)) { await this.pool.query("UPDATE operate_publish_tasks SET status='unknown',updated_at=now() WHERE id=$1 AND media_account_id=$2 AND status='publishing'",[id,accountId]); return }
    const p=await this.transaction(async c=>{
      const r=one(await c.query("UPDATE operate_publish_tasks SET status=$3,platform_post_id=$4,platform_post_url=$5,error_message=$6,published_at=CASE WHEN $3='success' THEN now() ELSE NULL END,updated_at=now() WHERE id=$1 AND media_account_id=$2 AND status='publishing' RETURNING *",[id,accountId,payload.status,payload.post_id||null,payload.post_url||null,payload.error?String(payload.error).slice(0,500):null])); if(!r)return null
      const t=await this.getTask(r.team_id,r.workflow_task_id,c); const event=EventEnvelope.parse({event_id:randomUUID(),channel:'publish.completed',source:'media-manager',timestamp:new Date().toISOString(),payload:{user_id:t.created_by||t.assignee_id,publish_task_id:r.id,workflow_task_id:t.id,draft_id:t.draft_id,platform:r.platform,status:r.status==='failed'?'failure':'success',post_url:r.platform_post_url,error:r.error_message}})
      await c.query('INSERT INTO operate_event_outbox(event_id,team_id,event) VALUES($1,$2,$3)',[event.event_id,r.team_id,JSON.stringify(event)]); return r
    }); if(p) await this.finishIfComplete(p.team_id,p.workflow_task_id)
  }
  async finishIfComplete(team,id) {
    const ready=await this.transaction(async c=>{ const t=await this.getTask(team,id,c,true); const records=(await c.query('SELECT * FROM operate_publish_tasks WHERE team_id=$1 AND workflow_task_id=$2 AND review_version=$3',[team,id,t.review_version])).rows; if(!records.length||records.some(x=>x.status!=='success')) return null; const ids=records.map(x=>x.id).sort(); const p=one(await c.query("INSERT INTO operate_pending_confirmations(id,team_id,workflow_task_id,draft_id,publish_task_ids,published_at) VALUES($1,$2,$3,$4,$5,now()) ON CONFLICT(workflow_task_id,publish_task_ids) DO UPDATE SET workflow_task_id=EXCLUDED.workflow_task_id RETURNING *",[randomUUID(),team,id,t.draft_id,ids])); return p }); if(ready) await this.confirm(ready)
  }
  async confirm(p) { try { if(p.state==='pending') { await this.external.confirm(p.team_id,p.draft_id,p.workflow_task_id,p.publish_task_ids,p.published_at); await this.pool.query("UPDATE operate_pending_confirmations SET state='confirmed',last_error=NULL WHERE id=$1 AND state='pending'",[p.id]) }; await this.external.unlock(p.team_id,p.draft_id,p.workflow_task_id); await this.transaction(async c=>{await c.query("UPDATE operate_pending_confirmations SET state='unlocked' WHERE id=$1",[p.id]); await c.query("UPDATE operate_workflow_tasks SET stage='done',updated_at=now() WHERE id=$1 AND team_id=$2",[p.workflow_task_id,p.team_id])}) } catch { await this.pool.query("UPDATE operate_pending_confirmations SET last_error='REST confirmation pending',updated_at=now() WHERE id=$1",[p.id]) } }
  async retryConfirmations() { for(const p of (await this.pool.query("SELECT * FROM operate_pending_confirmations WHERE state<>'unlocked' ORDER BY updated_at LIMIT 50")).rows) await this.confirm(p) }
  async reconcile(team,id,input) { if(!['success','failed'].includes(input?.status)||!input.note?.trim()) fail(3001,'Manual evidence required'); const p=await this.record(team,id); if(p.status!=='unknown') fail(4003,'Task is not awaiting reconciliation'); await this.pool.query("UPDATE operate_publish_tasks SET status='publishing' WHERE team_id=$1 AND id=$2 AND status='unknown'",[team,id]); await this.receipt(p.media_account_id,id,input) }
  async retry(team,id) { const p=await this.record(team,id); if(p.status!=='failed') fail(4003,'Only confirmed failures may be retried'); const t=await this.getTask(team,p.workflow_task_id); const a=await this.account(team,p.media_account_id); if(!await this.external.checkAuth(a)) fail(4004,'Account authentication unavailable'); const snap=await this.snapshot(team,t,t.review_snapshot.target_account_ids); if(!sameReview(t.review_snapshot,snap)) fail(4010,'Review changed'); const changed=await this.pool.query("UPDATE operate_publish_tasks SET status='publishing',updated_at=now() WHERE team_id=$1 AND id=$2 AND status='failed' RETURNING *",[team,id]); if(!changed.rowCount) fail(4003,'Already running'); try { if(!await this.external.dispatch(a,{type:'publish',task_id:p.id,adapter:a.platform,payload:{article:snap.draft,images:snap.poster?[snap.poster.image_url]:[]}})) await this.disconnect(a.id) } catch { await this.disconnect(a.id) } return changed.rows[0] }
  async runDue(team) { const rows=(await this.pool.query("SELECT id FROM operate_workflow_tasks WHERE team_id=$1 AND stage='ready_to_publish' AND scheduled_at<=now() ORDER BY scheduled_at",[requiredId(team)])).rows; for(const t of rows) { try { await this.publish(team,{workflow_task_id:t.id}) } catch {} } }
}
