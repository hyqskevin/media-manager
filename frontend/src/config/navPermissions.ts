/** 侧边栏导航权限配置(v0.7 调整)。
 * 与 AppLayout.vue 的 isTopVisible / isSubVisible 契约兼容。
 * v0.7 调整：
 *  - 顺序：账号总览 → 养号任务 → 媒体账号 → 管理台配置（养号前移）
 *  - 媒体账号扁平化：只 1 级（/accounts/list）
 *  - 删 /accounts/sessions（整合到账号列表"登录/登出"）
 *  - 删 /accounts/activity（移到养号页统计卡片）
 *  - 删 /accounts/risk（改成账号级弹框）
 */
export interface SubItem {
  index: string
  label: string
  permission: string | null
}

export interface TopItem {
  index: string
  label: string
  hasChildren: boolean
  topLevelPermission: string | null
  children?: SubItem[]
}

export const NAV_ITEMS: TopItem[] = [
  {
    index: '/accounts',
    label: '账号总览',
    hasChildren: false,
    topLevelPermission: null,
  },
  {
    index: '/nurture',
    label: '养号任务',
    hasChildren: true,
    topLevelPermission: null,
    children: [
      { index: '/nurture/running', label: '执行中', permission: null },
      { index: '/nurture/history', label: '历史', permission: null },
      { index: '/nurture/schedules', label: '定时任务', permission: null },
      { index: '/nurture/actions', label: '动作集', permission: null },
      { index: '/nurture/favorites', label: '我的收藏夹', permission: null },
    ],
  },
  {
    // v0.7 扁平化：直接 1 级，不再有子菜单
    index: '/accounts/list',
    label: '媒体账号',
    hasChildren: false,
    topLevelPermission: null,
  },
  {
    index: '/admin',
    label: '管理台配置',
    hasChildren: true,
    topLevelPermission: null,
    children: [
      { index: '/admin/platforms', label: '平台配置', permission: null },
      { index: '/admin/notifications', label: '通知中心', permission: null },
      { index: '/admin/audit', label: '操作日志', permission: null },
      { index: '/admin/operators', label: '操作员管理', permission: null },
    ],
  },
]