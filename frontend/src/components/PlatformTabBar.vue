<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
import { usePlatformStore } from '@/stores/platform'

const PLATFORMS = [
  { id: 'xhs', label: '小红书' },
  { id: 'weibo', label: '微博' },
  { id: 'douyin', label: '抖音' },
  { id: 'zhihu', label: '知乎' },
  { id: 'twitter', label: 'Twitter' },
  { id: 'bilibili', label: 'B站' },
  { id: 'xiaoyuzhou', label: '小宇宙' },
  { id: 'wechat-official', label: '公众号' },
]

const route = useRoute()
const router = useRouter()
const platformStore = usePlatformStore()

function select(platform: { id: string; label: string }) {
  if (platform.id !== 'xhs') return // 其余平台 v0.3 规划
  platformStore.setActivePlatform(platform.id)
  router.replace({ query: { ...route.query, platform: platform.id } })
}
</script>

<template>
  <div class="platform-tab-bar" role="toolbar" aria-label="平台筛选">
    <button
      v-for="p in PLATFORMS"
      :key="p.id"
      class="platform-tab"
      :class="{
        active: platformStore.activePlatform === p.id,
        disabled: p.id !== 'xhs',
      }"
      :disabled="p.id !== 'xhs'"
      :aria-pressed="platformStore.activePlatform === p.id"
      @click="select(p)"
    >
      <ElTooltip v-if="p.id !== 'xhs'" content="v0.3 规划中" placement="bottom">
        <span>{{ p.label }}</span>
      </ElTooltip>
      <span v-else>{{ p.label }}</span>
    </button>
  </div>
</template>

<style scoped>
.platform-tab-bar {
  display: flex;
  gap: 4px;
  padding: 0 16px;
  height: 40px;
  align-items: stretch;
  border-bottom: 1px solid var(--el-border-color-lighter);
  background: #fff;
  position: sticky;
  top: 0;
  z-index: 20;
  overflow-x: auto;
}
.platform-tab {
  border: none;
  background: transparent;
  padding: 0 12px;
  font-size: 14px;
  color: var(--el-text-color-regular);
  border-bottom: 2px solid transparent;
  cursor: pointer;
  white-space: nowrap;
}
.platform-tab.active {
  color: var(--el-color-primary);
  border-bottom-color: var(--el-color-primary);
  font-weight: 500;
}
.platform-tab.disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>