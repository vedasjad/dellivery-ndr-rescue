import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'

let offline = false
const listeners = new Set<() => void>()
function setOffline(next: boolean) {
  if (next === offline) return
  offline = next
  listeners.forEach((listener) => listener())
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
export const useOffline = () => useSyncExternalStore(subscribe, () => offline)

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export async function api<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  }).catch(() => null)
  const unreachable = !response || (response.status >= 502 && !response.headers.get('content-type')?.includes('json'))
  setOffline(unreachable)
  if (unreachable) throw new ApiError(0, 'No connection to the server. Please try again.')
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new ApiError(response.status, data?.error?.message ?? 'Something went wrong')
  return data as T
}

export function usePolled<T>(path: string | null, everyMs: number) {
  const [loaded, setLoaded] = useState<{ path: string; data: T } | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const latest = useRef(path)
  latest.current = path

  const refresh = useCallback(async (): Promise<T | null> => {
    if (!path) return null
    try {
      const next = await api<T>(path)
      if (latest.current !== path) return null
      setLoaded({ path, data: next })
      setError(null)
      return next
    } catch (problem) {
      if (latest.current === path) setError(problem as ApiError)
      return null
    }
  }, [path])

  useEffect(() => {
    void refresh()
    const timer = setInterval(() => document.visibilityState === 'visible' && void refresh(), everyMs)
    return () => clearInterval(timer)
  }, [refresh, everyMs])

  return { data: loaded?.data ?? null, stale: loaded !== null && loaded.path !== path, error, refresh }
}
