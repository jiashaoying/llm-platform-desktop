import { useCallback, useState } from 'react'
import { adminApi } from '../api/client'
import type { Tenant } from '../api/types'
import { ConfirmDialog, Modal } from '../components/Modal'
import { Button, EmptyState, Field } from '../components/primitives'
import { useToast } from '../components/Toast'
import { usePolling } from '../hooks/usePolling'
import type { ViewId } from '../App'
import { TenantDetail } from './tenants/TenantDetail'
import { TenantList } from './tenants/TenantList'

export function Tenants({ authenticated, onGo }: { authenticated: boolean; onGo: (view: ViewId) => void }) {
  const [tenants, setTenants] = useState<Tenant[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [revealed, setRevealed] = useState<Set<string>>(new Set())
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [newNote, setNewNote] = useState('')
  const [editing, setEditing] = useState<Tenant | null>(null)
  const [deleting, setDeleting] = useState<Tenant | null>(null)
  const [rotating, setRotating] = useState<Tenant | null>(null)
  const [saving, setSaving] = useState(false)
  const [refreshSignal, setRefreshSignal] = useState(0)
  const { toast } = useToast()

  const load = useCallback(async () => {
    const page = await adminApi.tenants().catch((error) => {
      console.error('读取租户失败：', error)
      return null
    })
    if (page) setTenants(page.tenants)
  }, [])

  // 进入详情后暂停列表轮询，避免与详情的 10 秒轮询叠加
  usePolling(load, 20000, authenticated && !selectedId)

  const syncTenant = useCallback((tenant: Tenant) => {
    setTenants((current) => current.map((item) => (item.id === tenant.id ? tenant : item)))
    setRefreshSignal((value) => value + 1)
  }, [])

  const backToList = useCallback(() => setSelectedId(null), [])

  const toggleReveal = (id: string): void => {
    setRevealed((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const create = (): void => {
    if (!newName.trim()) {
      toast('请填写租户名称', 'error')
      return
    }
    setSaving(true)
    adminApi.createTenant({ name: newName.trim(), note: newNote.trim() })
      .then((result) => {
        setTenants((current) => [...current, result.tenant])
        setCreating(false)
        setNewName('')
        setNewNote('')
        toast('租户已创建，Key 可一键复制')
      })
      .catch((error) => toast(error instanceof Error ? error.message : '创建失败', 'error'))
      .finally(() => setSaving(false))
  }

  const saveEdit = (): void => {
    if (!editing) return
    setSaving(true)
    adminApi.updateTenant(editing.id, { name: editing.name, note: editing.note, enabled: editing.enabled })
      .then((result) => {
        syncTenant(result.tenant)
        setEditing(null)
        toast('租户信息已更新')
      })
      .catch((error) => toast(error instanceof Error ? error.message : '更新失败', 'error'))
      .finally(() => setSaving(false))
  }

  const toggleEnabled = (tenant: Tenant): void => {
    adminApi.updateTenant(tenant.id, { enabled: !tenant.enabled })
      .then((result) => {
        syncTenant(result.tenant)
        toast(result.tenant.enabled ? `已启用「${result.tenant.name}」` : `已禁用「${result.tenant.name}」`)
      })
      .catch((error) => toast(error instanceof Error ? error.message : '状态更新失败', 'error'))
  }

  const remove = (): void => {
    if (!deleting) return
    const target = deleting
    adminApi.deleteTenant(target.id)
      .then(() => {
        setTenants((current) => current.filter((item) => item.id !== target.id))
        setDeleting(null)
        if (selectedId === target.id) setSelectedId(null)
        toast('租户已删除')
      })
      .catch((error) => toast(error instanceof Error ? error.message : '删除失败', 'error'))
  }

  const rotate = (): void => {
    if (!rotating) return
    adminApi.rotateTenant(rotating.id)
      .then((result) => {
        syncTenant(result.tenant)
        setRotating(null)
        toast('新 Key 已生成，旧 Key 已失效')
      })
      .catch((error) => toast(error instanceof Error ? error.message : '轮换失败', 'error'))
  }

  if (!authenticated) {
    return (
      <div className="space-y-6">
        <h1 className="title-text">租户管理</h1>
        <EmptyState title="需要先连接上游平台" detail="请前往「扫码登录」完成企业微信认证后再管理租户" />
        <Button onClick={() => onGo('connect')}>前往扫码登录</Button>
      </div>
    )
  }

  const selected = selectedId ? tenants.find((item) => item.id === selectedId) ?? null : null

  return (
    <div className="space-y-6">
      <TenantList
        tenants={tenants}
        activeId={selectedId}
        revealed={revealed}
        onToggleReveal={toggleReveal}
        onOpen={(tenant) => setSelectedId(tenant.id)}
        onCreate={() => setCreating(true)}
        onRefresh={() => void load()}
        onEdit={(tenant) => setEditing({ ...tenant })}
        onRotate={(tenant) => setRotating(tenant)}
        onDelete={(tenant) => setDeleting(tenant)}
        onToggleEnabled={toggleEnabled}
      />

      {selectedId && (
        <TenantDetail
          tenantId={selectedId}
          fallback={selected}
          refreshSignal={refreshSignal}
          onClose={backToList}
          onSynced={syncTenant}
          onEdit={(tenant) => setEditing({ ...tenant })}
          onRotate={(tenant) => setRotating(tenant)}
          onDelete={(tenant) => setDeleting(tenant)}
          onToggleEnabled={toggleEnabled}
        />
      )}

      <Modal
        open={creating}
        title="新建租户"
        description="创建后立即生成独立的 sk-lap- API Key"
        onClose={() => setCreating(false)}
        footer={<><Button variant="ghost" onClick={() => setCreating(false)}>取消</Button><Button onClick={create} loading={saving}>创建</Button></>}
      >
        <Field label="租户名称（必填）">
          <input className="field-input" value={newName} onChange={(event) => setNewName(event.target.value)} maxLength={64} />
        </Field>
        <Field label="备注" hint="用于区分使用人或客户端，最多 200 字">
          <input className="field-input" value={newNote} onChange={(event) => setNewNote(event.target.value)} maxLength={200} />
        </Field>
      </Modal>

      <Modal
        open={Boolean(editing)}
        title="编辑租户"
        onClose={() => setEditing(null)}
        footer={<><Button variant="ghost" onClick={() => setEditing(null)}>取消</Button><Button onClick={saveEdit} loading={saving}>保存</Button></>}
      >
        {editing && <>
          <Field label="租户名称">
            <input className="field-input" value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} maxLength={64} />
          </Field>
          <Field label="备注">
            <input className="field-input" value={editing.note} onChange={(event) => setEditing({ ...editing, note: event.target.value })} maxLength={200} />
          </Field>
        </>}
      </Modal>

      <ConfirmDialog
        open={Boolean(rotating)}
        title="轮换 API Key"
        detail={`轮换后「${rotating?.name ?? ''}」的旧 Key 立即失效，请更新所有客户端配置。`}
        onCancel={() => setRotating(null)}
        onConfirm={rotate}
        danger={false}
      />
      <ConfirmDialog
        open={Boolean(deleting)}
        title="删除租户"
        detail={`删除「${deleting?.name ?? ''}」后无法恢复，使用该 Key 的客户端将立即失去访问权限。`}
        onCancel={() => setDeleting(null)}
        onConfirm={remove}
      />
    </div>
  )
}
