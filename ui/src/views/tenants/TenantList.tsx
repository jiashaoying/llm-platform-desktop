import { useState } from 'react'
import {
  Ban,
  ChevronRight,
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react'
import type { Tenant } from '../../api/types'
import { CopyButton } from '../../components/CopyButton'
import { Badge, Button, EmptyState, Stat } from '../../components/primitives'
import {
  filterTenants,
  formatNumber,
  formatTime,
  maskKey,
  sortOptions,
  statusFilters,
  type TenantSortKey,
  type TenantStatusFilter,
} from './utils'

interface TenantListProps {
  tenants: Tenant[]
  /** 当前在抽屉中查看的租户，用于行高亮 */
  activeId?: string | null
  revealed: Set<string>
  onToggleReveal: (id: string) => void
  onOpen: (tenant: Tenant) => void
  onCreate: () => void
  onRefresh: () => void
  onEdit: (tenant: Tenant) => void
  onRotate: (tenant: Tenant) => void
  onDelete: (tenant: Tenant) => void
  onToggleEnabled: (tenant: Tenant) => void
}

export function TenantList({
  tenants,
  activeId,
  revealed,
  onToggleReveal,
  onOpen,
  onCreate,
  onRefresh,
  onEdit,
  onRotate,
  onDelete,
  onToggleEnabled,
}: TenantListProps) {
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<TenantStatusFilter>('all')
  const [sort, setSort] = useState<TenantSortKey>('last_used')

  const visible = filterTenants(tenants, { search, status, sort })
  const enabled = tenants.filter((tenant) => tenant.enabled).length
  const requests = tenants.reduce((sum, tenant) => sum + tenant.request_count, 0)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="title-text">租户管理</h1>
          <p className="muted-text mt-1.5">为不同客户端签发独立 Key，查看调用量、错误率与模型分布</p>
        </div>
        <Button onClick={onCreate}>
          <Plus className="h-4 w-4" /> 新建租户
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Stat label="租户总数" value={formatNumber(tenants.length)} />
        <Stat
          label="启用中"
          value={
            <span className="flex items-center gap-2">
              {formatNumber(enabled)}
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            </span>
          }
        />
        <Stat label="累计调用" value={formatNumber(requests)} />
      </div>

      <section className="panel overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4 dark:border-slate-800">
          <div className="relative min-w-[200px] flex-1 max-w-sm">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索名称、备注或 Key 前缀"
              className="field-input pl-9"
            />
          </div>
          <div className="flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
            {statusFilters.map((item) => (
              <button
                key={item.value}
                type="button"
                onClick={() => setStatus(item.value)}
                className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  status === item.value
                    ? 'bg-white text-brand-600 shadow-sm dark:bg-slate-700 dark:text-brand-200'
                    : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            排序
            <select
              value={sort}
              onChange={(event) => setSort(event.target.value as TenantSortKey)}
              className="field-input w-28 cursor-pointer py-2 text-xs"
            >
              {sortOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <Button variant="ghost" onClick={onRefresh} className="ml-auto">
            <RefreshCw className="h-4 w-4" /> 刷新
          </Button>
        </div>

        {visible.length === 0 ? (
          <div className="p-5">
            <EmptyState
              title={tenants.length === 0 ? '还没有租户' : '没有匹配的租户'}
              detail={tenants.length === 0 ? '点击右上角「新建租户」签发第一个 API Key' : '调整搜索关键词或状态筛选后再试'}
            />
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {visible.map((tenant) => {
              const visibleKey = revealed.has(tenant.id)
              const active = activeId === tenant.id
              return (
                <div
                  key={tenant.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpen(tenant)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      onOpen(tenant)
                    }
                  }}
                  className={`group flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4 transition focus:outline-none ${
                    active
                      ? 'bg-brand-50/70 shadow-[inset_2px_0_0_0_#4F46E5] dark:bg-brand-500/10'
                      : 'hover:bg-slate-50/70 focus:bg-brand-50/40 dark:hover:bg-slate-800/40 dark:focus:bg-brand-500/5'
                  }`}
                >
                  <div className="min-w-[170px] flex-1">
                    <div className="flex items-center gap-2">
                      <KeyRound className="h-4 w-4 shrink-0 text-brand-500" />
                      <span className="truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{tenant.name}</span>
                      <Badge tone={tenant.enabled ? 'success' : 'neutral'}>{tenant.enabled ? '启用' : '已禁用'}</Badge>
                    </div>
                    <p className="muted-text mt-1 truncate">{tenant.note || '无备注'}</p>
                  </div>

                  <div className="flex min-w-[240px] items-center gap-2" onClick={(event) => event.stopPropagation()}>
                    <code className="rounded-lg bg-slate-50 px-2 py-1 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {visibleKey ? tenant.key : maskKey(tenant.key)}
                    </code>
                    <button
                      type="button"
                      aria-label={visibleKey ? '隐藏 Key' : '显示 Key'}
                      onClick={() => onToggleReveal(tenant.id)}
                      className="cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-brand-600 dark:hover:bg-slate-700"
                    >
                      {visibleKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                    <CopyButton value={tenant.key} label="复制" />
                  </div>

                  <div className="w-40 text-xs text-slate-400">
                    <p className="truncate">最近使用：{formatTime(tenant.last_used_at)}</p>
                    <p>调用 {formatNumber(tenant.request_count)} 次</p>
                  </div>

                  <div className="flex items-center gap-1" onClick={(event) => event.stopPropagation()}>
                    <button type="button" title="编辑" onClick={() => onEdit(tenant)} className="cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:bg-brand-50 hover:text-brand-600 dark:hover:bg-slate-700"><Pencil className="h-4 w-4" /></button>
                    <button type="button" title="轮换 Key" onClick={() => onRotate(tenant)} className="cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:bg-amber-50 hover:text-amber-600 dark:hover:bg-slate-700"><RefreshCw className="h-4 w-4" /></button>
                    <button type="button" title={tenant.enabled ? '禁用' : '启用'} onClick={() => onToggleEnabled(tenant)} className="cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-700"><Ban className="h-4 w-4" /></button>
                    <button type="button" title="删除" onClick={() => onDelete(tenant)} className="cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-slate-700"><Trash2 className="h-4 w-4" /></button>
                  </div>

                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-500 dark:text-slate-600" />
                </div>
              )
            })}
          </div>
        )}

        <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-xs text-slate-400 dark:border-slate-800">
          <span>共 {visible.length} 个租户{visible.length !== tenants.length ? `（已筛选，全部 ${tenants.length} 个）` : ''}</span>
          <span>列表每 20 秒自动刷新</span>
        </div>
      </section>
    </div>
  )
}
