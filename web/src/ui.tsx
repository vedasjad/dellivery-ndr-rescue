import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { describe, dayAndTime } from './labels'

const PATHS = {
  box: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
  clock: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 2',
  pin: 'M12 21s7-6.2 7-11.5A7 7 0 005 9.5C5 14.800 12 21 12 21zM12 12a2.500 2.500 0 100-5 2.500 2.500 0 000 5z',
  phone: 'M7 3h10v18H7zM11 18h2',
  cash: 'M3 7h18v10H3zM12 14.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5zM6 10v4M18 10v4',
  cross: 'M6 6l12 12M18 6L6 18',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM16 16l5 5',
  send: 'M4 12l16-8-6 16-3-7z',
  sound: 'M4 10v4h4l5 4V6L8 10zM16.500 9a4 4 0 010 6',
  person: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 3.600-6 8-6s8 2 8 6',
  inbox: 'M4 13l3-8h10l3 8v6H4zM4 13h5l1 3h4l1-3h5',
  agent: 'M5 8h14v10H5zM12 8V4M9 12.500v1M15 12.500v1',
  check: 'M5 12.500l4.500 4.500L19 7',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  filter: 'M4 6h16M7 12h10M10 18h4',
  back: 'M15 5l-7 7 7 7',
} as const
export type IconName = keyof typeof PATHS

export const Icon = ({ name, size = 18 }: { name: IconName; size?: number }) => (
  <svg className="icon" viewBox="0 0 24 24" width={size} height={size} aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={PATHS[name]} />
  </svg>
)

export function Sheet({ title, onClose, closeLabel = 'Close', children }: { title: string; onClose: () => void; closeLabel?: string; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    element?.querySelector('input')?.focus()
    return () => element?.close()
  }, [])
  return (
    <dialog ref={dialog} className="sheet" aria-label={title} onCancel={onClose} onClick={(event) => event.target === dialog.current && onClose()}>
      <div>
        <header>
          <h2>{title}</h2>
          <button className="quiet round" onClick={onClose} aria-label={closeLabel}>
            <Icon name="cross" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

export interface TimelineItem {
  id: number
  at: string
  type: string
  actor: string
  detail: Record<string, any>
}

export function Timeline({ events }: { events: TimelineItem[] }) {
  const steps = events.filter((event, index) => event.type !== 'customer_message' || events[index + 1]?.type !== 'understood')
  return (
    <ol className="timeline">
      {steps.map((event) => {
        const { title, note, tone } = describe(event)
        return (
          <li key={event.id} className={tone}>
            <span>{title}</span>
            {note && <small>{note}</small>}
            <time>{dayAndTime(event.at)}</time>
          </li>
        )
      })}
    </ol>
  )
}

const typing = (target: EventTarget | null) => target instanceof HTMLElement && target.closest('input, textarea, select, dialog') !== null

export function useKeys(keys: Record<string, () => void>) {
  const latest = useRef(keys)
  latest.current = keys
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return
      const run = latest.current[event.key]
      if (!run) return
      event.preventDefault()
      run()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
}

interface Toast {
  text: string
  tone?: 'good' | 'bad'
  action?: { label: string; run: () => void }
}
const ToastContext = createContext<(toast: Toast) => void>(() => {})
export const useToast = () => useContext(ToastContext)
const TOAST_MS = 7000

export function Toasts({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<(Toast & { id: number }) | null>(null)
  const show = useCallback((next: Toast) => setToast({ ...next, id: Date.now() }), [])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast])
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toasts" role="status">
        {toast && (
          <div className={`toast ${toast.tone ?? 'good'}`}>
            <span>{toast.text}</span>
            {toast.action && (
              <button
                onClick={() => {
                  setToast(null)
                  toast.action!.run()
                }}
              >
                {toast.action.label}
              </button>
            )}
          </div>
        )}
      </div>
    </ToastContext.Provider>
  )
}
