<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus, Refresh } from '@element-plus/icons-vue'
import { api } from '@/api/client'

interface Account {
  id: number
  name: string
  platform: string
}
interface Snapshot {
  id: number
  account_id: number
  platform: string
  captured_at: string | null
  item_count: number
  items: Array<Record<string, unknown>>
  error: string | null
}
interface Board {
  name: string
  note_count: number
}
interface SnapshotItem {
  note_id?: string
  title?: string
  url?: string
  author?: string
}

const accounts = ref<Account[]>([])
const snapshots = ref<Snapshot[]>([])
const boards = ref<Board[]>([])
const accountFilter = ref<number | undefined>()
const loading = ref(false)
const xhsAccounts = computed(() => accounts.value.filter(a => a.platform === 'xhs'))
const currentAccount = computed<Account | undefined>(() => {
  if (!accountFilter.value) return xhsAccounts.value[0]
  return accounts.value.find(a => a.id === accountFilter.value)
})

// v0.8 Task 30: 新建收藏夹
const newBoardVisible = ref(false)
const newBoardForm = reactive({ name: '', is_public: true })
// v0.8 Task 31: 再收藏到指定 board
const collectVisible = ref(false)
const collectItem = ref<SnapshotItem | null>(null)
const collectBoardName = ref('')

async function loadAccounts() {
  const res = await api.platformAccounts()
  accounts.value = res.data as Account[]
}

async function loadSnapshots() {
  loading.value = true
  try {
    const all: Snapshot[] = []
    const source = accountFilter.value
      ? accounts.value.filter(a => a.id === accountFilter.value)
      : accounts.value
    for (const a of source) {
      try {
        const res = await api.favoriteSnapshots(a.id)
        all.push(res.data as Snapshot)
      } catch {
        /* 无快照则跳过 */
      }
    }
    snapshots.value = all
  } finally {
    loading.value = false
  }
}

async function loadBoards() {
  if (!currentAccount.value || currentAccount.value.platform !== 'xhs') {
    boards.value = []
    return
  }
  try {
    const res = await api.accountBoards(currentAccount.value.id)
    boards.value = (res.data as { boards: Board[] }).boards || []
  } catch (e) {
    boards.value = []
  }
}

function openNewBoard() {
  if (!currentAccount.value) {
    ElMessage.warning('请先选择一个 xhs 账号')
    return
  }
  if (currentAccount.value.platform !== 'xhs') {
    ElMessage.warning('只有 xhs 账号支持收藏夹管理')
    return
  }
  Object.assign(newBoardForm, { name: '', is_public: true })
  newBoardVisible.value = true
}

async function submitNewBoard() {
  if (!currentAccount.value) return
  try {
    await api.createAccountBoard(currentAccount.value.id, { ...newBoardForm })
    ElMessage.success(`已创建收藏夹：${newBoardForm.name}`)
    newBoardVisible.value = false
    loadBoards()
  } catch (e: unknown) {
    ElMessage.error('创建失败：' + (e instanceof Error ? e.message : String(e)))
  }
}

function openCollect(item: SnapshotItem) {
  if (!currentAccount.value || currentAccount.value.platform !== 'xhs') {
    ElMessage.warning('只有 xhs 账号支持收藏到指定 board')
    return
  }
  if (boards.value.length === 0) {
    ElMessage.warning('请先加载收藏夹列表（点刷新）')
    return
  }
  collectItem.value = item
  collectBoardName.value = boards.value[0]?.name || ''
  collectVisible.value = true
}

async function submitCollect() {
  if (!currentAccount.value || !collectItem.value) return
  const noteRef = collectItem.value.note_id || collectItem.value.url
  if (!noteRef) {
    ElMessage.error('这条 item 缺 note_id/url，无法收藏')
    return
  }
  try {
    await api.collectNoteToBoard(currentAccount.value.id, {
      note_id_or_url: noteRef,
      board_name: collectBoardName.value,
    })
    ElMessage.success(`已收藏到「${collectBoardName.value}」`)
    collectVisible.value = false
  } catch (e: unknown) {
    ElMessage.error('收藏失败：' + (e instanceof Error ? e.message : String(e)))
  }
}

async function refreshAll() {
  await Promise.all([loadBoards(), loadSnapshots()])
}

watch(accountFilter, () => {
  loadSnapshots()
  loadBoards()
})

onMounted(async () => {
  await loadAccounts()
  refreshAll()
})
</script>

<template>
  <div class="favorites-page">
    <div class="page-header">
      <h2>我的收藏夹</h2>
      <div class="header-actions">
        <ElButton
          type="primary"
          :icon="Plus"
          :disabled="!currentAccount || currentAccount.platform !== 'xhs'"
          @click="openNewBoard"
          data-test="new-board"
        >新建收藏夹</ElButton>
        <ElButton :icon="Refresh" @click="refreshAll" data-test="refresh">刷新</ElButton>
      </div>
    </div>

    <div class="filter-bar">
      <ElSelect v-model="accountFilter" placeholder="选择账号" clearable style="width: 220px" data-test="account-filter">
        <ElOption v-for="a in accounts" :key="a.id" :label="`#${a.id} ${a.name} (${a.platform})`" :value="a.id" />
      </ElSelect>

      <span v-if="currentAccount && currentAccount.platform === 'xhs'" class="board-hint">
        共 {{ boards.length }} 个收藏夹：<b>{{ boards.map(b => b.name).join(' / ') }}</b>
      </span>
    </div>

    <div v-loading="loading" class="snapshot-grid">
      <ElCard v-for="s in snapshots" :key="s.id" shadow="hover" class="snapshot-card" data-test="snapshot-card">
        <template #header>
          <span>#{{ s.id }} · {{ accounts.find(a => a.id === s.account_id)?.name || `账号#${s.account_id}` }}</span>
        </template>
        <p>平台：{{ s.platform }}</p>
        <p>捕获时间：{{ s.captured_at || '—' }}</p>
        <p><b>{{ s.item_count }} 条</b></p>
        <details v-if="s.items.length > 0" class="items-details">
          <summary>查看明细</summary>
          <ul class="items-list">
            <li v-for="(it, idx) in (s.items as SnapshotItem[]).slice(0, 20)" :key="idx" class="item-row">
              <span class="item-title">{{ it.title || it.note_id || it.url || `item#${idx}` }}</span>
              <ElButton
                v-if="s.platform === 'xhs' && (it.note_id || it.url)"
                size="small"
                type="primary"
                plain
                @click="openCollect(it)"
                data-test="recollect"
              >再收藏到...</ElButton>
            </li>
          </ul>
          <p v-if="s.items.length > 20" class="md-typescale-body-small">... 共 {{ s.items.length }} 条</p>
        </details>
      </ElCard>
      <ElEmpty v-if="!loading && snapshots.length === 0" description="暂无收藏快照" />
    </div>

    <ElDialog v-model="newBoardVisible" title="新建收藏夹" width="420px">
      <ElForm label-width="100px">
        <ElFormItem label="名称">
          <ElInput v-model="newBoardForm.name" placeholder="如 ai / 画书影音" maxlength="32" data-test="new-board-name" />
        </ElFormItem>
        <ElFormItem label="公开">
          <ElSwitch v-model="newBoardForm.is_public" />
        </ElFormItem>
      </ElForm>
      <template #footer>
        <ElButton @click="newBoardVisible = false">取消</ElButton>
        <ElButton type="primary" :disabled="!newBoardForm.name" @click="submitNewBoard" data-test="new-board-submit">创建</ElButton>
      </template>
    </ElDialog>

    <ElDialog v-model="collectVisible" title="收藏到指定收藏夹" width="420px">
      <ElForm label-width="100px">
        <ElFormItem label="目标收藏夹">
          <ElSelect v-model="collectBoardName" style="width: 100%" data-test="collect-board-select">
            <ElOption v-for="b in boards" :key="b.name" :label="`${b.name} [${b.note_count}篇]`" :value="b.name" />
          </ElSelect>
        </ElFormItem>
        <ElFormItem label="笔记">
          <span class="note-preview">{{ collectItem?.title || collectItem?.note_id || collectItem?.url }}</span>
        </ElFormItem>
      </ElForm>
      <template #footer>
        <ElButton @click="collectVisible = false">取消</ElButton>
        <ElButton type="primary" :disabled="!collectBoardName" @click="submitCollect" data-test="collect-submit">收藏</ElButton>
      </template>
    </ElDialog>
  </div>
</template>

<style scoped>
.favorites-page { padding: 16px; }
.page-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
}
.page-header h2 { margin: 0; font-size: 18px; font-weight: 600; }
.header-actions { display: flex; gap: 8px; }
.filter-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}
.board-hint {
  font-size: 13px;
  color: var(--el-text-color-secondary);
}
.snapshot-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 12px;
}
.snapshot-card p { margin: 4px 0; }
.items-details { margin-top: 8px; }
.items-details summary {
  cursor: pointer;
  font-size: 13px;
  color: var(--el-text-color-secondary);
}
.items-list {
  list-style: none;
  padding: 0;
  margin: 8px 0 0;
  max-height: 300px;
  overflow-y: auto;
}
.item-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 4px 0;
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.item-title {
  flex: 1;
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-right: 8px;
}
.note-preview {
  font-size: 13px;
  color: var(--el-text-color-regular);
  word-break: break-all;
}
</style>