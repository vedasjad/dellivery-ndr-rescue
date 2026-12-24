import { type ReactNode, useEffect, useRef } from 'react'
import { Icon, Spinner } from './ui'
import type { CallInfo, CallState } from './useCall'

interface Words {
  ui: Record<string, string>
}

export function Incoming({ ui, brand, onAccept, onDecline }: Words & { brand: string; onAccept: () => void; onDecline: () => void }) {
  return (
    <div className="incoming" role="dialog" aria-modal aria-label={`${brand} ${ui.calling}`}>
      <span className="avatar">{brand[0]}</span>
      <strong>{brand}</strong>
      <p>{ui.calling}</p>
      <small>{ui.callNote}</small>
      <div>
        <button className="hang-up" onClick={onDecline}>
          <Icon name="call" size={26} />
          <span>{ui.decline}</span>
        </button>
        <button className="pick-up" onClick={onAccept} autoFocus>
          <Icon name="call" size={26} />
          <span>{ui.accept}</span>
        </button>
      </div>
    </div>
  )
}

interface PanelProps extends Words {
  state: Exclude<CallState, 'ringing'>
  info: CallInfo | null
  seconds: number
  muted: boolean
  hasMic: boolean
  trouble: boolean
  level: () => number
  onMute: () => void
  onEnd: () => void
}

export function CallPanel({ ui, state, info, seconds, muted, hasMic, trouble, level, onMute, onEnd }: PanelProps) {
  const message =
    state !== 'listening' ? ui[state] : !hasMic ? ui.noMic : info?.micOff ? ui.typeIt : muted ? ui.muted : trouble ? ui.tryTyping : ui.listening
  const micLive = hasMic && !muted && !info?.micOff
  return (
    <section className={`on-call ${state}`} aria-label={ui.call}>
      <Meter level={level} active={state === 'speaking' || (state === 'listening' && micLive)}>
        {state === 'connecting' || state === 'thinking' ? <Spinner /> : <Icon name={state === 'speaking' ? 'sound' : micLive ? 'waves' : 'micOff'} size={20} />}
      </Meter>
      <div>
        <strong role="status">{message}</strong>
        <small>
          <time>{clock(seconds)}</time> · {state === 'connecting' ? ui.allowMic : info?.micOff ? ui.callNote : ui.notStored}
        </small>
      </div>
      {hasMic && !info?.micOff && (
        <button className="round" onClick={onMute} aria-pressed={muted} aria-label={muted ? ui.unmute : ui.mute} title={muted ? ui.unmute : ui.mute}>
          <Icon name={muted ? 'micOff' : 'mic'} size={20} />
        </button>
      )}
      <button className="round hang-up" onClick={onEnd} aria-label={ui.hangUp} title={ui.hangUp}>
        <Icon name="call" size={20} />
      </button>
    </section>
  )
}

function Meter({ level, active, children }: { level: () => number; active: boolean; children: ReactNode }) {
  const ring = useRef<HTMLSpanElement>(null)
  const read = useRef(level)
  read.current = level
  useEffect(() => {
    if (!active) return ring.current?.style.setProperty('--level', '0')
    let frame = 0
    let shown = 0
    const draw = () => {
      shown += (Math.min(1, read.current() * 7) - shown) * 0.3
      ring.current?.style.setProperty('--level', shown.toFixed(3))
      frame = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [active])
  return (
    <span ref={ring} className="voice-level">
      {children}
    </span>
  )
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
