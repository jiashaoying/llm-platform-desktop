import { Copy } from 'lucide-react'
import { useToast } from './Toast'

export function CopyButton({
  value,
  label = '复制',
  className = '',
}: {
  value: string
  label?: string
  className?: string
}) {
  const { toast } = useToast()

  const copy = (): void => {
    navigator.clipboard.writeText(value).then(
      () => toast(`${label}成功`),
      (error) => {
        console.error('复制失败：', error)
        toast('复制失败，请手动选择文本', 'error')
      },
    )
  }

  return (
    <button
      type="button"
      onClick={copy}
      title={label}
      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-slate-500 transition hover:bg-brand-50 hover:text-brand-600 dark:text-slate-400 dark:hover:bg-slate-800 ${className}`}
    >
      <Copy className="h-3.5 w-3.5" />
      {label}
    </button>
  )
}
