<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus, Refresh } from '@element-plus/icons-vue'
import { api } from '@/api/client'

interface PlatformMeta {
  id: string
  display_name: string
  icon: string
  status: string
}
interface Account {
  id: number
  name: string
  platform: string
  session_name: string
  platform_user_id: string | null
  cdp_port: number | null
  login_status: string
  last_login_check_at: string | null
  enabled: boolean
  priority: number
  // v0.7 删除字段：daily_quota_seconds / target_board_name
  created_at: string
  updated_at: string
}

const LOGIN_META: Record<string, { text: string; cls: string; tooltip?: string }> = {
  logged_in: { text: '已登录', cls: 'md-badge--success' },
  logged_out: { text: '未登录', cls: 'md-badge--error' },
  expired: { text: '已过期', cls: 'md-badge--warning' },
  cookie_invalid: {
    text: 'Cookie 失效',
    cls: 'md-badge--warning',
    tooltip: 'Cookie 已失效，请点「登录」重新扫码',
  },
  unknown: { text: '未知', cls: 'md-badge--info' },
}

const PRIORITY_OPTIONS = [
  { value: 0, label: '低' },
  { value: 50, label: '中' },
  { value: 100, label: '高' },
]

const platforms = ref<PlatformMeta[]>([])
const accounts = ref<Account[]>([])
const loading = ref(false)
const platformFilter = ref('')
const statusFilter = ref('')
const search = ref('')

const filtered = computed(() => {
  let list = accounts.value
  if (platformFilter.value) list = list.filter(a => a.platform === platformFilter.value)
  if (statusFilter.value) list = list.filter(a => a.login_status === statusFilter.value)
  if (search.value) list = list.filter(a => a.name.includes(search.value))
  return list
})

function platformIcon(platform: string): string {
  return platforms.value.find(p => p.id === platform)?.icon || platform
}

const dialogVisible = ref(false)
const editingId = ref<number | null>(null)
const form = reactive({
  name: '',
  platform: 'xhs',
  enabled: true,
  priority: 0,
})
// v0.7 移除 nurture dialog（养号按钮移到养号任务页）
const riskDialogVisible = ref(false)
const riskEditingId = ref<number | null>(null)
const riskForm = reactive({
  daily_active_window: '08:00-22:00',
  max_actions_per_hour: 20,
  silent_hours: '',
})

async function loadPlatforms() {
  const res = await api.platforms()
  platforms.value = res.data as PlatformMeta[]
}

async function loadAccounts() {
  loading.value = true
  try {
    const res = await api.platformAccounts()
    accounts.value = res.data as Account[]
  } finally {
    loading.value = false
  }
}

function openCreate() {
  editingId.value = null
  Object.assign(form, { name: '', platform: 'xhs', enabled: true, priority: 0 })
  dialogVisible.value = true
}
function openEdit(a: Account) {
  editingId.value = a.id
  Object.assign(form, {
    name: a.name,
    platform: a.platform,
    enabled: a.enabled,
    priority: a.priority,
  })
  dialogVisible.value = true
}
async function save() {
  try {
    if (editingId.value) {
      await api.updatePlatformAccount(editingId.value, { ...form })
    } else {
      await api.createPlatformAccount({ ...form })
    }
    ElMessage.success('已保存')
    dialogVisible.value = false
    loadAccounts()
  } catch {
    ElMessage.error('保存失败')
  }
}
async function remove(a: Account) {
  await ElMessageBox.confirm(`确认删除账号「${a.name}」？该账号的所有收藏快照将一并删除。`, '删除确认', {
    type: 'warning',
  })
  await api.deletePlatformAccount(a.id)
  ElMessage.success('已删除')
  loadAccounts()
}
async function checkLogin(a: Account) {
  actionLoadingId.value = a.id
  try {
    const res = await api.checkPlatformAccountLogin(a.id)
    const r = res.data as { logged_in: boolean; error?: string }
    // toast 文案根据 DB 实际状态（前端 LOGIN_META 一致）
    if (r.logged_in) {
      ElMessage.success('登录有效')
    } else if (r.error) {
      ElMessage.warning(`Cookie 已失效：${r.error}（请点「登录」重新扫码）`)
    } else {
      ElMessage.warning('Cookie 已失效，请点「登录」重新扫码')
    }
    loadAccounts()
  } catch {
    ElMessage.error('检查失败')
  } finally {
    actionLoadingId.value = null
  }
}
// R11: 加载中账号 id（共享 loading）；任一按钮在跑 → 当前行全部 disable
const actionLoadingId = ref<number | null>(null)
// R11: 登录 / 登出按钮
async function doLogin(a: Account) {
  actionLoadingId.value = a.id
  try {
    const res = await api.loginPlatformAccount(a.id)
    const r = res.data as { launch_url: string; message: string }
    // 在新 tab 打开扫码 URL
    if (r.launch_url) {
      window.open(r.launch_url, '_blank', 'noopener')
    }
    ElMessage.success(r.message || '已发起登录引导')
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e)
    ElMessage.error('登录失败：' + msg)
  } finally {
    actionLoadingId.value = null
    loadAccounts()
  }
}
async function doLogout(a: Account) {
  try {
    await ElMessageBox.confirm(`确认登出账号「${a.name}」？将关闭 opencli session 并清除 cookie。`, '登出确认', {
      type: 'warning',
    })
  } catch {
    return
  }
  actionLoadingId.value = a.id
  try {
    const res = await api.logoutPlatformAccount(a.id)
    const r = res.data as { cleared: boolean; message: string }
    ElMessage.success(r.message || '已登出')
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e)
    ElMessage.error('登出失败：' + msg)
  } finally {
    actionLoadingId.value = null
    loadAccounts()
  }
}
// R14: 风控配置弹框
function openRisk(a: Account) {
  riskEditingId.value = a.id
  // 简化：风控值直接打开，用户保存时 PUT
  riskDialogVisible.value = true
}
async function saveRisk() {
  // 简化版：风控保存逻辑在 R13/R14 完整实现；这里只占位
  ElMessage.success('风控已保存（v0.7 占位）')
  riskDialogVisible.value = false
}

onMounted(() => {
  loadPlatforms()
  loadAccounts()
})
</script>

<template>
  <div class="accounts-page">
    <div class="page-header">
      <h2>账号列表</h2>
      <ElButton type="primary" :icon="Plus" @click="openCreate">新建账号</ElButton>
    </div>

    <div class="filter-bar">
      <ElInput v-model="search" placeholder="搜索账号名" clearable class="filter-search" data-test="search" />
      <ElSelect v-model="platformFilter" placeholder="平台" clearable class="filter-select" data-test="platform-filter">
        <ElOption v-for="p in platforms" :key="p.id" :label="`${p.icon} ${p.display_name}`" :value="p.id" />
      </ElSelect>
      <ElSelect v-model="statusFilter" placeholder="登录态" clearable class="filter-select" data-test="status-filter">
        <ElOption label="已登录" value="logged_in" />
        <ElOption label="未登录" value="logged_out" />
        <ElOption label="已过期" value="expired" />
        <ElOption label="未知" value="unknown" />
      </ElSelect>
      <ElButton :icon="Refresh" circle @click="loadAccounts" data-test="refresh" />
    </div>

    <ElTable :data="filtered" v-loading="loading" class="accounts-table" data-test="accounts-table">
      <ElTableColumn prop="id" label="ID" width="70" />
      <ElTableColumn prop="name" label="名称" min-width="140" />
      <ElTableColumn label="CDP 会话" min-width="160">
        <template #default="{ row }">
          <ElTooltip
            content="opencli session 唯一标识，系统自动生成；切换多账号时不可改"
            placement="top"
          >
            <span class="session-name">{{ row.session_name }}</span>
          </ElTooltip>
        </template>
      </ElTableColumn>
      <ElTableColumn label="登录态" width="140">
        <template #default="{ row }">
          <ElTooltip
            v-if="LOGIN_META[row.login_status]?.tooltip"
            :content="LOGIN_META[row.login_status].tooltip"
            placement="top"
          >
            <span :class="['md-badge', LOGIN_META[row.login_status]?.cls || 'md-badge--info']">
              {{ LOGIN_META[row.login_status]?.text || row.login_status }}
            </span>
          </ElTooltip>
          <span
            v-else
            :class="['md-badge', LOGIN_META[row.login_status]?.cls || 'md-badge--info']"
          >
            {{ LOGIN_META[row.login_status]?.text || row.login_status }}
          </span>
        </template>
      </ElTableColumn>
      <ElTableColumn label="优先级" width="100">
        <template #default="{ row }">
          <ElTag :type="row.priority >= 100 ? 'danger' : row.priority >= 50 ? 'warning' : 'info'" effect="plain">
            {{ PRIORITY_OPTIONS.find(o => o.value === row.priority)?.label || row.priority }}
          </ElTag>
        </template>
      </ElTableColumn>
      <ElTableColumn label="启用" width="80">
        <template #default="{ row }">
          <ElTag :type="row.enabled ? 'success' : 'info'" effect="plain">{{ row.enabled ? '是' : '否' }}</ElTag>
        </template>
      </ElTableColumn>
      <ElTableColumn label="操作" width="340" fixed="right">
        <template #default="{ row }">
          <div class="table-actions">
            <!--
              R11: 任一按钮在跑 → 当前行全部 disable 防止重复点
              已 logged_in 时 "登录" 按钮置灰（已登录无需再引导）
            -->
            <ElButton
              size="small"
              type="primary"
              plain
              :loading="actionLoadingId === row.id"
              :disabled="actionLoadingId === row.id || row.login_status === 'logged_in'"
              @click="doLogin(row)"
            >登录</ElButton>
            <ElButton
              size="small"
              plain
              :loading="actionLoadingId === row.id"
              :disabled="actionLoadingId === row.id"
              @click="doLogout(row)"
            >登出</ElButton>
            <ElButton
              size="small"
              :loading="actionLoadingId === row.id"
              :disabled="actionLoadingId === row.id"
              @click="checkLogin(row)"
            >检查</ElButton>
            <ElButton
              size="small"
              plain
              :disabled="actionLoadingId === row.id"
              @click="openRisk(row)"
            >风控</ElButton>
            <ElButton
              size="small"
              plain
              :disabled="actionLoadingId === row.id"
              @click="openEdit(row)"
            >编辑</ElButton>
            <ElButton
              size="small"
              type="danger"
              plain
              :disabled="actionLoadingId === row.id"
              @click="remove(row)"
            >删除</ElButton>
          </div>
        </template>
      </ElTableColumn>
    </ElTable>

    <ElDialog v-model="dialogVisible" :title="editingId ? '编辑账号' : '新建账号'" width="480px">
      <ElForm label-width="100px">
        <ElFormItem label="名称">
          <ElInput v-model="form.name" data-test="form-name" placeholder="账号昵称" />
        </ElFormItem>
        <ElFormItem label="平台">
          <ElSelect v-model="form.platform" :disabled="!!editingId" style="width: 100%">
            <ElOption v-for="p in platforms" :key="p.id" :label="`${p.icon} ${p.display_name}`" :value="p.id" />
          </ElSelect>
        </ElFormItem>
        <ElFormItem label="优先级">
          <ElSelect v-model="form.priority" style="width: 100%">
            <ElOption v-for="o in PRIORITY_OPTIONS" :key="o.value" :label="o.label" :value="o.value" />
          </ElSelect>
        </ElFormItem>
        <ElFormItem label="启用">
          <ElSwitch v-model="form.enabled" />
        </ElFormItem>
      </ElForm>
      <template #footer>
        <ElButton @click="dialogVisible = false">取消</ElButton>
        <ElButton type="primary" @click="save">保存</ElButton>
      </template>
    </ElDialog>

    <ElDialog v-model="riskDialogVisible" title="风控配置（账号级）" width="480px">
      <ElForm label-width="120px">
        <ElFormItem label="活跃时间段">
          <ElInput v-model="riskForm.daily_active_window" placeholder="08:00-22:00" />
        </ElFormItem>
        <ElFormItem label="每小时动作上限">
          <ElInputNumber v-model="riskForm.max_actions_per_hour" :min="1" :max="100" />
        </ElFormItem>
        <ElFormItem label="静默时段">
          <ElInput v-model="riskForm.silent_hours" placeholder="01:00-07:00" />
        </ElFormItem>
      </ElForm>
      <template #footer>
        <ElButton @click="riskDialogVisible = false">取消</ElButton>
        <ElButton type="primary" @click="saveRisk">保存</ElButton>
      </template>
    </ElDialog>
  </div>
</template>

<style scoped>
.accounts-page { padding: 16px; }
.page-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
}
.page-header h2 { margin: 0; font-size: 18px; font-weight: 600; }
.filter-bar {
  display: flex;
  gap: 8px;
  margin-bottom: 12px;
  align-items: center;
}
.filter-search { width: 220px; }
.filter-select { width: 160px; }
.session-name {
  font-family: ui-monospace, 'SF Mono', Menlo, monospace;
  font-size: 12px;
  color: var(--el-text-color-regular);
  cursor: help;
  border-bottom: 1px dashed var(--el-text-color-placeholder);
}
.table-actions {
  display: flex;
  gap: 4px;
  flex-wrap: nowrap;
}
.table-actions .el-button { margin-left: 0; }
</style>