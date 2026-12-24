import { type ButtonHTMLAttributes, createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { calendarDay, describe, time } from './labels'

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
  down: 'M6 9l6 6 6-6',
  up: 'M6 15l6-6 6 6',
  next: 'M6 5l9 7-9 7zM19 5v14',
  sidebar: 'M4 5h16v14H4zM9 5v14',
  exit: 'M14 4h5v16h-5M10 8l-4 4 4 4M6 12h9',
  call: 'M7 3.500l2.500.5 1.200 4-2 1.700a12 12 0 005.600 5.600l1.700-2 4 1.200.5 2.500c.1 1.100-.8 2-1.900 2C11.300 19 5 12.700 5 5.400c0-1.100.9-2 2-1.900z',
  waves: 'M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4',
  mic: 'M12 15a3 3 0 003-3V6a3 3 0 10-6 0v6a3 3 0 003 3zM6 11v1a6 6 0 0012 0v-1M12 18v3',
  micOff: 'M12 15a3 3 0 003-3V6a3 3 0 10-6 0v6a3 3 0 003 3zM6 11v1a6 6 0 0012 0v-1M12 18v3M4 3l16 18',
  keys: 'M3 7h18v11H3zM7 11h.01M11 11h.01M15 11h.01M8 15h8',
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
    element?.querySelector<HTMLElement>('[data-focus], input')?.focus()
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

export function useMedia(query: string) {
  const media = useMemo(() => matchMedia(query), [query])
  return useSyncExternalStore(
    (changed) => {
      media.addEventListener('change', changed)
      return () => media.removeEventListener('change', changed)
    },
    () => media.matches,
  )
}

export const Spinner = () => <span className="spinner" aria-hidden />

export function ActionButton({ busy, disabled, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { busy: boolean }) {
  return (
    <button {...rest} disabled={disabled || busy} aria-busy={busy}>
      {busy && <Spinner />}
      {children}
    </button>
  )
}

export const Bones = ({ widths }: { widths: string[] }) => (
  <span className="bones" aria-hidden>
    {widths.map((width, index) => (
      <i key={index} style={{ width }} />
    ))}
  </span>
)

export interface Question {
  title: string
  body: ReactNode
  action?: { label: string; run: () => unknown; danger?: boolean }
  choices?: { label: string; note: string; run: () => unknown }[]
}

export function Ask({ question, onClose }: { question: Question; onClose: () => void }) {
  const { title, body, action, choices = [] } = question
  const [busy, setBusy] = useState<string | null>(null)
  const run = async (label: string, work: () => unknown) => {
    setBusy(label)
    await work()
    onClose()
  }
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="question">
        {body}
        {choices.map((choice) => (
          <ActionButton key={choice.label} className="choice" busy={busy === choice.label} disabled={busy !== null} onClick={() => run(choice.label, choice.run)}>
            <span>
              <strong>{choice.label}</strong>
              <small>{choice.note}</small>
            </span>
          </ActionButton>
        ))}
        <footer>
          <button data-focus={action && !action.danger ? undefined : true} disabled={busy !== null} onClick={onClose}>
            Cancel
          </button>
          {action && (
            <ActionButton className={action.danger ? 'danger' : 'primary'} data-focus={action.danger ? undefined : true} busy={busy === action.label} onClick={() => run(action.label, action.run)}>
              {action.label}
            </ActionButton>
          )}
        </footer>
      </div>
    </Sheet>
  )
}

export function Menu({ label, trigger, up = false, children }: { label: string; trigger: ReactNode; up?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => !box.current?.contains(event.target as Node) && setOpen(false)
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false)
    addEventListener('pointerdown', outside)
    addEventListener('keydown', escape)
    return () => {
      removeEventListener('pointerdown', outside)
      removeEventListener('keydown', escape)
    }
  }, [open])
  return (
    <div className={up ? 'menu up' : 'menu'} ref={box}>
      <button type="button" className="quiet" aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}>
        {trigger}
      </button>
      {open && (
        <div className="menu-items" onClick={(event) => (event.target as HTMLElement).closest('button') && setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  )
}

export const Ring = ({ done, total }: { done: number; total: number }) => (
  <svg className="ring" viewBox="0 0 20 20" width={16} height={16} aria-hidden>
    <circle cx="10" cy="10" r="8" />
    <circle cx="10" cy="10" r="8" pathLength={100} strokeDasharray={`${(done / total) * 100} 100`} />
  </svg>
)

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
      {steps.map((event, index) => {
        const { title, note, tone } = describe(event)
        const date = calendarDay(event.at)
        return (
          <li key={event.id} className={tone}>
            {(index === 0 || date !== calendarDay(steps[index - 1]!.at)) && <h3>{date}</h3>}
            <span>{title}</span>
            <time>{time(event.at)}</time>
            {note && <small>{note}</small>}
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
      if (event.metaKey || event.ctrlKey || event.altKey || typing(event.target) || document.querySelector('dialog[open]')) return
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
            <Icon name={toast.tone === 'bad' ? 'cross' : 'check'} />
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
