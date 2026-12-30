<script setup lang="ts">
const session = useSessionStore()
const links = [
  ['/crawl', '多源采集'], ['/hub', '聚合选题'], ['/edit', '图文创作'], ['/generate', '海报生成'],
  ['/manage', '矩阵分发'], ['/monitor', '运行监控'], ['/notify', '通知告警'],
]
const error = ref('')
onMounted(() => { void session.restore() })
async function changeTeam(event: Event) {
  const target = event.target as HTMLSelectElement
  try { await session.switchTeam(target.value); error.value = '' } catch { target.value = session.teamId; error.value = '切换团队失败' }
}
</script>
<template>
  <div class="shell">
    <header><a class="brand" href="/manage">Media Matrix</a><div class="actions"><select v-if="session.teams.length" aria-label="切换团队" :value="session.teamId" @change="changeTeam"><option v-for="team in session.teams" :key="team.team_id" :value="team.team_id">{{ team.team_name }}</option></select><a v-if="!session.accessToken" href="/login">登录</a><button v-else @click="session.logout()">退出</button></div></header>
    <nav aria-label="模块导航"><a v-for="link in links" :key="link[0]" :href="link[0]">{{ link[1] }}</a></nav>
    <main><p v-if="error" role="alert">{{ error }}</p><slot /></main>
  </div>
</template>
<style>
*{box-sizing:border-box}body{margin:0;color:#171717;background:#fff;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}.shell header{height:64px;border-bottom:1px solid #e5e5e5;display:flex;align-items:center;justify-content:space-between;padding:0 24px}.brand{font-weight:700;color:#1e88e5}.actions{display:flex;align-items:center;gap:12px}nav{position:absolute;width:220px;display:flex;flex-direction:column;gap:4px;padding:16px;border-right:1px solid #e5e5e5;min-height:calc(100vh - 64px)}a{color:inherit;text-decoration:none}nav a{padding:12px;border-radius:8px}nav a:hover{background:#e3f2fd;color:#1e88e5}main{margin-left:220px;padding:32px}button,select,input{font:inherit;padding:8px;border:1px solid #e5e5e5;border-radius:4px}button{cursor:pointer;background:#1e88e5;color:#fff}label{display:grid;gap:8px;margin-bottom:16px}@media(max-width:768px){nav{position:static;min-height:auto;width:auto;overflow:auto;flex-direction:row;border-right:0;border-bottom:1px solid #e5e5e5}nav a{white-space:nowrap}main{margin:0;padding:16px}}
</style>
