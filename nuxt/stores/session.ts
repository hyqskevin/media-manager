import { defineStore } from 'pinia'
import { switchTeamContext } from '~/utils/team-switch'

type Team = { team_id: string, team_name: string, role: string }
type Permission = { resource: string, action: string }
type Envelope<T> = { code: number, data: T, message: string }
type Tokens = { access_token: string, refresh_token: string, user: { teams: Team[] } }
export const useSessionStore = defineStore('session', {
  state: () => ({ accessToken: '', refreshToken: '', csrfToken: '', teamId: '', teams: [] as Team[], permissions: [] as Permission[] }),
  actions: {
    persist() {
      if (import.meta.client) sessionStorage.setItem('media-matrix-session', JSON.stringify({ accessToken: this.accessToken, refreshToken: this.refreshToken, csrfToken: this.csrfToken, teamId: this.teamId, teams: this.teams }))
    },
    async restore() {
      if (!import.meta.client || this.accessToken) return
      const raw = sessionStorage.getItem('media-matrix-session')
      if (!raw) return
      try {
        const saved = JSON.parse(raw)
        this.accessToken = saved.accessToken || ''; this.refreshToken = saved.refreshToken || ''; this.teamId = saved.teamId || ''; this.teams = saved.teams || []
        if (this.accessToken) {
          try { await this.loadCsrf() } catch (error: any) {
            if (error?.statusCode === 401 && this.refreshToken) await this.refresh()
            else throw error
          }
        }
      } catch { this.$reset(); sessionStorage.removeItem('media-matrix-session') }
    },
    async loadCsrf() {
      const result = await $fetch<Envelope<{csrf_token:string}>>('/api/v1/csrf-token', { headers: { Authorization: `Bearer ${this.accessToken}` } })
      this.csrfToken = result.data.csrf_token
    },
    async login(email: string, password: string) {
      const result = await $fetch<Envelope<Tokens>>('/api/v1/auth/login', { method: 'POST', body: { email, password } })
      this.accessToken = result.data.access_token; this.refreshToken = result.data.refresh_token; this.teams = result.data.user.teams
      this.teamId = this.teams[0]?.team_id || ''; await this.loadCsrf(); this.persist()
    },
    async refresh() {
      const result = await $fetch<Envelope<Tokens>>('/api/v1/auth/refresh', { method: 'POST', body: { refresh_token: this.refreshToken } })
      this.accessToken = result.data.access_token; this.refreshToken = result.data.refresh_token
      await this.loadCsrf(); this.persist()
    },
    async switchTeam(teamId: string) {
      await switchTeamContext(teamId, async id => {
        const result = await $fetch<Envelope<{team_id:string, permissions:Permission[]}>>('/api/v1/auth/switch-team', { method: 'POST', headers: { Authorization: `Bearer ${this.accessToken}`, 'X-Team-Id': this.teamId, 'X-CSRF-Token': this.csrfToken }, body: { team_id: id } })
        return result.data
      }, () => { clearNuxtData(); clearNuxtState() }, (id, result) => { this.teamId = id; this.permissions = result.permissions; this.persist() })
    },
    logout() { this.$reset(); if (import.meta.client) { sessionStorage.removeItem('media-matrix-session'); clearNuxtData(); clearNuxtState() } },
  },
})
