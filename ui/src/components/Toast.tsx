import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { CheckCircle2, Info, X } from 'lucide-react'

type ToastKind = 'success' | 'error' | 'info'

interface ToastItem {
  id: number
  kind: ToastKind
  message: string
}

interface ToastContextValue {
  toast: (message: string, kind?: ToastKind) => void
}

const ToastContext = createContext<ToastContextValue>({ toast: () => undefined })

export function useToast(): ToastContextValue {
  return useContext(ToastContext)
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])

  const toast = useCallback((message: string, kind: ToastKind = 'success') => {
    const id = Date.now() + Math.random()
    setItems((current) => [...current, { id, kind, message }])
    setTimeout(() => setItems((current) => current.filter((item) => item.id !== id)), 3200)
  }, [])

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div className="fixed bottom-5 right-5 z-50 flex w-80 flex-col gap-2">
        {items.map((item) => (
          <div
            key={item.id}
            className="animate-fade-up flex items-start gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-float dark:border-slate-700 dark:bg-slate-800"
          >
            {item.kind === 'success'
              ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              : <Info className={`mt-0.5 h-4 w-4 shrink-0 ${item.kind === 'error' ? 'text-rose-500' : 'text-brand-500'}`} />}
            <p className="flex-1 text-sm text-slate-700 dark:text-slate-200">{item.message}</p>
            <button
              type="button"
              aria-label="关闭提示"
              onClick={() => setItems((current) => current.filter((value) => value.id !== item.id))}
              className="cursor-pointer text-slate-400 transition hover:text-slate-700 dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
