<script setup lang="ts">
const session = useSessionStore()
onMounted(() => { void session.restore() })
</script>
<template><section><h1>矩阵分发</h1><p v-if="!session.accessToken">请先<a href="/login" style="color:#1e88e5">登录</a>，然后选择团队。</p><p v-else>请选择左侧模块。分发业务功能将在后续阶段接入。</p></section></template>
