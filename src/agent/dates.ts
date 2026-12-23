import type { Slot } from '../types'

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
export const MAX_DAYS_AHEAD = 3
export const SLOTS: Slot[] = ['morning', 'afternoon', 'evening']
const SLOT_END_HOUR: Record<Slot, number> = { morning: 12, afternoon: 16, evening: 20 }

export type SlotProblem = 'past' | 'too_far' | 'sunday' | 'slot_passed'

export function istDate(now: Date): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10)
}

export function istHour(now: Date): number {
  return new Date(now.getTime() + IST_OFFSET_MS).getUTCHours()
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)
}

export function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay()
}

export function checkDate(date: string, now: Date): SlotProblem | null {
  const offset = daysBetween(istDate(now), date)
  if (offset < 0) return 'past'
  if (offset > MAX_DAYS_AHEAD) return 'too_far'
  if (weekday(date) === 0) return 'sunday'
  if (offset === 0 && istHour(now) >= SLOT_END_HOUR.evening) return 'slot_passed'
  return null
}

export function checkSlot(date: string, slot: Slot, now: Date): SlotProblem | null {
  const problem = checkDate(date, now)
  if (problem) return problem
  if (date === istDate(now) && istHour(now) >= SLOT_END_HOUR[slot]) return 'slot_passed'
  return null
}

export function bookableDates(now: Date): string[] {
  const today = istDate(now)
  return Array.from({ length: MAX_DAYS_AHEAD + 1 }, (_, i) => addDays(today, i)).filter(
    (date) => checkDate(date, now) === null,
  )
}

export type DayRef =
  | { kind: 'offset'; days: number }
  | { kind: 'weekday'; weekday: number }
  | { kind: 'date'; day: number; month: number | null }

export function resolveDay(ref: DayRef, now: Date): string | null {
  const today = istDate(now)
  if (ref.kind === 'offset') return addDays(today, ref.days)
  if (ref.kind === 'weekday') {
    const ahead = (ref.weekday - weekday(today) + 7) % 7
    return addDays(today, ahead)
  }
  if (ref.day < 1 || ref.day > 31) return null
  const [year, month] = today.split('-').map(Number) as [number, number]
  const candidates =
    ref.month === null
      ? [
          [year, month],
          month === 12 ? [year + 1, 1] : [year, month + 1],
        ]
      : [
          [year, ref.month],
          [year + 1, ref.month],
        ]
  for (const [y, m] of candidates as [number, number][]) {
    const date = `${y}-${String(m).padStart(2, '0')}-${String(ref.day).padStart(2, '0')}`
    const parsed = new Date(`${date}T00:00:00Z`)
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) continue
    if (daysBetween(today, date) >= 0) return date
  }
  return null
}
