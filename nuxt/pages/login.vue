<script setup lang="ts">
const session = useSessionStore()
const email = ref(''), password = ref(''), error = ref(''), busy = ref(false)
async function submit() {
  busy.value = true; error.value = ''
  try { await session.login(email.value, password.value); await navigateTo('/manage') }
  catch { error.value = '登录失败，请检查账号和密码。' }
  finally { busy.value = false }
}
</script>
<template><section style="max-width:400px"><h1>登录 Media Matrix</h1><form @submit.prevent="submit"><label>邮箱<input v-model="email" type="email" autocomplete="username" required></label><label>密码<input v-model="password" type="password" autocomplete="current-password" required></label><p v-if="error" role="alert">{{ error }}</p><button :disabled="busy">{{ busy ? '登录中…' : '登录' }}</button></form></section></template>
