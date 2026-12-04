import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { Button } from './primitives'

interface ModalProps {
  open: boolean
  title: string
  description?: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
}

export function Modal({ open, title, description, onClose, children, footer }: ModalProps) {
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = previousOverflow
    }
  }, [open, onClose])

  if (!open || typeof document === 'undefined') return null

  // 必须挂到 body 上：祖先的 animate-fade-up 保留了 transform，会形成新的包含块，
  // 让 fixed inset-0 的遮罩只铺满内容区（表现为一块灰色矩形而不是全屏蒙层）。
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-40 flex items-center justify-center overflow-y-auto bg-slate-950/45 p-6 backdrop-blur-sm"
    >
      <div className="animate-fade-up w-full max-w-md rounded-2xl border border-white/40 bg-white p-6 shadow-float dark:border-slate-700 dark:bg-slate-900">
        <div className="mb-5 flex items-start justify-between gap-4">
          <div>
            <h2 className="subtitle-text">{title}</h2>
            {description && <p className="muted-text mt-1">{description}</p>}
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="cursor-pointer rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-4">{children}</div>
        {footer && <div className="mt-6 flex justify-end gap-2">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export function ConfirmDialog({
  open,
  title,
  detail,
  onCancel,
  onConfirm,
  danger = true,
  loading = false,
}: {
  open: boolean
  title: string
  detail: string
  onCancel: () => void
  onConfirm: () => void
  danger?: boolean
  loading?: boolean
}) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      footer={<>
        <Button variant="ghost" onClick={onCancel}>取消</Button>
        <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} loading={loading}>确认</Button>
      </>}
    >
      <p className="muted-text">{detail}</p>
    </Modal>
  )
}
