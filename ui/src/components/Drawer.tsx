import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

interface DrawerProps {
  open: boolean
  title: ReactNode
  subtitle?: ReactNode
  /** 固定在标题栏下方、不参与滚动的操作区 */
  toolbar?: ReactNode
  /** 标题栏右侧的附加操作 */
  action?: ReactNode
  onClose: () => void
  children: ReactNode
  /** 面板最大宽度，默认 560px，窄屏退化为整宽 */
  widthClass?: string
}

export function Drawer({
  open,
  title,
  subtitle,
  toolbar,
  action,
  onClose,
  children,
  widthClass = 'sm:max-w-[560px]',
}: DrawerProps) {
  const panelRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    panelRef.current?.focus()
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = previousOverflow
    }
  }, [open, onClose])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        aria-hidden="true"
        onClick={onClose}
        className="animate-in fade-in absolute inset-0 bg-slate-950/45 backdrop-blur-sm duration-200"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawer-title"
        tabIndex={-1}
        className={`animate-in slide-in-from-right relative flex h-full w-full flex-col border-l border-slate-200/80 bg-white shadow-float outline-none duration-300 ease-out dark:border-slate-700/60 dark:bg-slate-900 ${widthClass}`}
      >
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <h2 id="drawer-title" className="subtitle-text">{title}</h2>
            {subtitle && <p className="muted-text mt-1">{subtitle}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {action}
            <button
              type="button"
              aria-label="关闭抽屉"
              title="关闭"
              onClick={onClose}
              className="cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>
        {toolbar && (
          <div className="shrink-0 border-b border-slate-100 px-5 py-3 dark:border-slate-800">{toolbar}</div>
        )}
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>,
    document.body,
  )
}
