<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus, Refresh } from '@element-plus/icons-vue'
import { api } from '@/api/client'

interface Account {
  id: number
  name: string
  platform: string
  enabled: boolean
}
interface NurtureTask {
  id: number
  celery_task_id: string
  account_id: number
  platform: string
  actions: string[]
  duration_minutes: number
  status: string
  current_action: string | null
  progress_pct: number
  started_at: string | null
  finished_at: string | null
  error: string | null
  items_collected: number
  created_at: string
}
interface NurtureLog {
  id: number
  task_id: number
  action: string
  status: string
  sequence: number
  started_at: string | null
  finished_at: string | null
  result: object
  error: string | null
}

const items = ref<NurtureTask[]>([])
const accounts = ref<Account[]>([])
const stats = ref({ total: 0, running: 0, completed: 0, failed: 0, notes: 0 })
const loading = ref(false)
const drawerVisible = ref(false)
const detail = ref<NurtureTask | null>(null)
const logs = ref<NurtureLog[]>([])
let timer: ReturnType<typeof setInterval> | null = null

// v0.7 R7: 新建养号任务对话框
const newVisible = ref(false)
const newForm = reactive({ accountId: 0, actions: ['browse_home'], duration_minutes: 30 })
// v0.8 Task 32: fetch_favorites 时可选目标收藏夹
const newFormBoard = ref<string>('')
const boards = ref<Array<{ name: string; note_count: number }>>([])
const ACTION_OPTIONS = [
  { value: 'browse_home', label: '浏览首页' },
  { value: 'like_post', label: '点赞帖子' },
  { value: 'favorite_post', label: '收藏帖子' },
  { value: 'fetch_favorites', label: '抓取收藏夹' },
]
const enabledAccounts = computed(() => accounts.value.filter(a => a.enabled))
const showBoardSelect = computed(() => newForm.actions.includes('fetch_favorites'))

async function load() {
  loading.value = true
  try {
    const res = await api.nurtureRunning()
    items.value = (res.data as { items: NurtureTask[] }).items ?? []
  } finally {
    loading.value = false
  }
}
async function loadAccounts() {
  const res = await api.platformAccounts()
  accounts.value = res.data as Account[]
}
async function loadBoardsFor(accountId: number) {
  if (!accountId) {
    boards.value = []
    return
  }
  const acc = accounts.value.find(a => a.id === accountId)
  if (!acc || acc.platform !== 'xhs') {
    boards.value = []
    return
  }
  try {
    const res = await api.accountBoards(accountId)
    boards.value = (res.data as { boards: Array<{ name: string; note_count: number }> }).boards || []
  } catch {
    boards.value = []
  }
}
async function loadStats() {
  // 简版统计：调 nurture/history 取总数 / 成功 / 失败
  try {
    const res = await api.nurtureHistory({ page: 1, page_size: 200 })
    const list = (res.data as { items: NurtureTask[] }).items ?? (res.data as unknown as NurtureTask[])
    stats.value = {
      total: list.length,
      running: list.filter((t: NurtureTask) => t.status === 'running').length,
      completed: list.filter((t: NurtureTask) => t.status === 'completed').length,
      failed: list.filter((t: NurtureTask) => t.status === 'failed').length,
      notes: list.reduce((sum: number, t: NurtureTask) => sum + (t.items_collected || 0), 0),
    }
  } catch {
    /* ignore */
  }
}
function openNew() {
  if (enabledAccounts.value.length === 0) {
    ElMessage.warning('请先在「媒体账号」里启用至少 1 个账号')
    return
  }
  Object.assign(newForm, { accountId: enabledAccounts.value[0].id, actions: ['browse_home'], duration_minutes: 30 })
  newFormBoard.value = ''
  loadBoardsFor(newForm.accountId)
  newVisible.value = true
}
async function submitNew() {
  try {
    // v0.8 Task 32: fetch_favorites 时把 board_name 一起发（API 当前不接受，存于额外字段；nurture_task 暂用）
    const payload: Record<string, unknown> = {
      actions: newForm.actions,
      duration_minutes: newForm.duration_minutes,
    }
    if (newForm.actions.includes('fetch_favorites') && newFormBoard.value) {
      payload.board_name = newFormBoard.value
    }
    const res = await api.nurturePlatformAccount(newForm.accountId, payload)
    ElMessage.success(`养号任务已入队 #${(res.data as { task_id: string }).task_id}`)
    newVisible.value = false
    load()
    loadStats()
  } catch {
    ElMessage.error('发起失败')
  }
}

async function cancelTask(t: NurtureTask) {
  await ElMessageBox.confirm(`确认取消任务 #${t.id}？`, '取消确认', { type: 'warning' })
  await api.cancelNurtureTask(t.id)
  ElMessage.success('已取消')
  load()
}

async function openDetail(t: NurtureTask) {
  detail.value = t
  drawerVisible.value = true
  const [taskRes, logRes] = await Promise.all([api.nurtureTask(t.id), api.nurtureTaskLogs(t.id)])
  detail.value = taskRes.data as NurtureTask
  logs.value = (logRes.data as { items: NurtureLog[] })?.items ?? (logRes.data as NurtureLog[])
}

onMounted(() => {
  load()
  loadAccounts()
  loadStats()
  timer = setInterval(() => {
    load()
    loadStats()
  }, 5000)
})
onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
})
</script>

<template>
  <div class="running-page">
    <div class="page-header">
      <h2>执行中</h2>
      <div class="header-actions">
        <ElButton type="primary" :icon="Plus" @click="openNew" data-test="new-nurture">新建养号</ElButton>
        <ElButton :icon="Refresh" @click="load">刷新</ElButton>
      </div>
    </div>

    <div class="kpi-grid">
      <ElCard shadow="never" class="kpi-card">
        <span class="kpi-label">运行中</span>
        <span class="kpi-value" :class="{ 'kpi-running': stats.running > 0 }">{{ stats.running }}</span>
      </ElCard>
      <ElCard shadow="never" class="kpi-card">
        <span class="kpi-label">已完成</span>
        <span class="kpi-value">{{ stats.completed }}</span>
      </ElCard>
      <ElCard shadow="never" class="kpi-card">
        <span class="kpi-label">失败</span>
        <span class="kpi-value" :class="{ 'kpi-fail': stats.failed > 0 }">{{ stats.failed }}</span>
      </ElCard>
      <ElCard shadow="never" class="kpi-card">
        <span class="kpi-label">总采集笔记</span>
        <span class="kpi-value">{{ stats.notes }}</span>
      </ElCard>
    </div>

    <div v-loading="loading">
      <ElTable :data="items" empty-text="暂无执行中的养号任务">
        <ElTableColumn prop="id" label="ID" width="70" />
        <ElTableColumn prop="platform" label="平台" width="110" />
        <ElTableColumn prop="account_id" label="账号ID" width="100" />
        <ElTableColumn label="当前动作" width="140">
          <template #default="{ row }">{{ row.current_action || '—' }}</template>
        </ElTableColumn>
        <ElTableColumn label="进度" min-width="180">
          <template #default="{ row }">
            <ElProgress :percentage="row.progress_pct" :stroke-width="10" />
          </template>
        </ElTableColumn>
        <ElTableColumn prop="items_collected" label="已采集" width="90" />
        <ElTableColumn label="操作" width="180" fixed="right">
          <template #default="{ row }">
            <ElButton size="small" plain @click="openDetail(row)" data-test="detail">详情</ElButton>
            <ElButton size="small" type="danger" plain @click="cancelTask(row)" data-test="cancel">取消</ElButton>
          </template>
        </ElTableColumn>
      </ElTable>
    </div>

    <ElDialog v-model="newVisible" title="新建养号任务" width="480px">
      <ElForm label-width="100px">
        <ElFormItem label="账号">
          <ElSelect
            v-model="newForm.accountId"
            style="width: 100%"
            data-test="new-account"
            @change="loadBoardsFor(newForm.accountId)"
          >
            <ElOption v-for="a in enabledAccounts" :key="a.id" :label="a.name" :value="a.id" />
          </ElSelect>
        </ElFormItem>
        <ElFormItem label="动作">
          <ElSelect v-model="newForm.actions" multiple style="width: 100%">
            <ElOption v-for="o in ACTION_OPTIONS" :key="o.value" :label="o.label" :value="o.value" />
          </ElSelect>
        </ElFormItem>
        <ElFormItem v-if="showBoardSelect" label="目标收藏夹">
          <ElSelect
            v-model="newFormBoard"
            style="width: 100%"
            clearable
            placeholder="不选 = 默认收藏夹"
            data-test="new-board-select"
          >
            <ElOption v-for="b in boards" :key="b.name" :label="`${b.name} [${b.note_count}篇]`" :value="b.name" />
          </ElSelect>
        </ElFormItem>
        <ElFormItem label="时长(分钟)">
          <ElInputNumber v-model="newForm.duration_minutes" :min="5" :max="240" />
        </ElFormItem>
      </ElForm>
      <template #footer>
        <ElButton @click="newVisible = false">取消</ElButton>
        <ElButton type="primary" @click="submitNew" data-test="new-submit">发起</ElButton>
      </template>
    </ElDialog>

    <ElDrawer v-model="drawerVisible" title="任务详情" size="480px">
      <ElDescriptions v-if="detail" :column="1" border>
        <ElDescriptionsItem label="任务ID">#{{ detail.id }}</ElDescriptionsItem>
        <ElDescriptionsItem label="平台">{{ detail.platform }}</ElDescriptionsItem>
        <ElDescriptionsItem label="账号ID">{{ detail.account_id }}</ElDescriptionsItem>
        <ElDescriptionsItem label="动作">{{ (detail.actions || []).join('、') }}</ElDescriptionsItem>
        <ElDescriptionsItem label="进度">{{ detail.progress_pct }}%</ElDescriptionsItem>
        <ElDescriptionsItem label="已采集">{{ detail.items_collected }}</ElDescriptionsItem>
        <ElDescriptionsItem label="错误">{{ detail.error || '—' }}</ElDescriptionsItem>
      </ElDescriptions>
      <h4 class="md-typescale-title-medium">动作日志</h4>
      <ElTimeline v-if="logs.length">
        <ElTimelineItem v-for="l in logs" :key="l.id" :type="l.status === 'failed' ? 'danger' : 'primary'">
          <div class="log-item">
            <b>{{ l.action }}</b>
            <span v-if="l.status">（{{ l.status }}）</span>
            <p v-if="l.error" class="log-error">{{ l.error }}</p>
          </div>
        </ElTimelineItem>
      </ElTimeline>
      <ElEmpty v-else description="暂无动作日志" />
    </ElDrawer>
  </div>
</template>

<style scoped>
.running-page { padding: 16px; }
.page-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
}
.page-header h2 { margin: 0; font-size: 18px; font-weight: 600; }
.header-actions { display: flex; gap: 8px; }
.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
  margin-bottom: 12px;
}
.kpi-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.kpi-label { font-size: 13px; color: var(--el-text-color-secondary); }
.kpi-value { font-size: 24px; font-weight: 600; color: var(--el-text-color-primary); line-height: 1.2; }
.kpi-running { color: var(--el-color-primary); }
.kpi-fail { color: var(--el-color-danger); }
.log-item p { margin: 4px 0 0; }
.log-error { color: var(--el-color-danger); }
</style>