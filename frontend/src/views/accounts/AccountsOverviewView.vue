<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { api } from '@/api/client'

interface Account {
  id: number
  name: string
  platform: string
  enabled: boolean
  login_status: string
  priority: number
  daily_quota_seconds: number
  last_login_check_at: string | null
}

const accounts = ref<Account[]>([])
const loading = ref(false)

const total = computed(() => accounts.value.length)
const enabledCount = computed(() => accounts.value.filter(a => a.enabled).length)
const disabledCount = computed(() => total.value - enabledCount.value)
const abnormalCount = computed(() =>
  accounts.value.filter(a => a.login_status === 'expired' || a.login_status === 'logged_out' || a.login_status === 'cookie_invalid').length,
)
const platformCount = computed(() => new Set(accounts.value.map(a => a.platform)).size)

const enabledQuotaSec = computed(() =>
  accounts.value
    .filter(a => a.enabled)
    .reduce((sum, a) => sum + (a.daily_quota_seconds || 0), 0),
)
const platforms = computed(() => {
  const map = new Map<string, number>()
  for (const a of accounts.value) map.set(a.platform, (map.get(a.platform) || 0) + 1)
  return Array.from(map.entries()).map(([id, count]) => ({ id, count, pct: total.value ? Math.round((count / total.value) * 100) : 0 }))
})

async function load() {
  loading.value = true
  try {
    const res = await api.platformAccounts()
    accounts.value = res.data as Account[]
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="page-container" v-loading="loading">
    <div class="kpi-grid">
      <ElCard shadow="never" class="kpi-card">
        <span class="kpi-label">账号总数</span>
        <span class="kpi-value">{{ total }}</span>
      </ElCard>
      <ElCard shadow="never" class="kpi-card">
        <span class="kpi-label">启用账号</span>
        <span class="kpi-value">{{ enabledCount }}</span>
      </ElCard>
      <ElCard shadow="never" class="kpi-card">
        <span class="kpi-label">禁用账号</span>
        <span class="kpi-value">{{ disabledCount }}</span>
      </ElCard>
      <ElCard shadow="never" class="kpi-card">
        <span class="kpi-label">异常账号</span>
        <span class="kpi-value" :class="{ 'kpi-abnormal': abnormalCount > 0 }">{{ abnormalCount }}</span>
      </ElCard>
    </div>

    <ElCard shadow="never" class="section-card">
      <template #header>
        <div class="card-header">
          <span>平台分布</span>
          <ElTag size="small" type="info">{{ platformCount }} 平台</ElTag>
        </div>
      </template>
      <div class="platform-dist">
        <div v-for="p in platforms" :key="p.id" class="dist-row">
          <span class="dist-name">{{ p.id }}</span>
          <ElProgress :percentage="p.pct" :stroke-width="14" />
        </div>
        <div v-if="!platforms.length" class="empty">暂无账号</div>
      </div>
    </ElCard>

    <ElCard shadow="never" class="section-card">
      <template #header>
        <div class="card-header">
          <span>每日配额汇总</span>
          <ElTag size="small">启用账号总配额</ElTag>
        </div>
      </template>
      <div class="quota-row">
        <span class="quota-value">{{ (enabledQuotaSec / 3600).toFixed(1) }} h</span>
        <span class="quota-label">可用养号时长</span>
      </div>
    </ElCard>
  </div>
</template>

<style scoped>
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
.kpi-label {
  font-size: 13px;
  color: var(--el-text-color-secondary);
}
.kpi-value {
  font-size: 24px;
  font-weight: 600;
  color: var(--el-text-color-primary);
  line-height: 1.2;
}
.kpi-abnormal { color: var(--el-color-danger); }
.section-card { margin-bottom: 12px; }
.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.platform-dist {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.dist-row {
  display: grid;
  grid-template-columns: 100px 1fr;
  align-items: center;
  gap: 12px;
}
.dist-name {
  font-size: 13px;
  color: var(--el-text-color-regular);
  text-transform: uppercase;
}
.empty {
  color: var(--el-text-color-placeholder);
  font-size: 13px;
  text-align: center;
  padding: 12px;
}
.quota-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.quota-value {
  font-size: 22px;
  font-weight: 600;
  color: var(--el-color-primary);
}
.quota-label {
  font-size: 13px;
  color: var(--el-text-color-secondary);
}
</style>