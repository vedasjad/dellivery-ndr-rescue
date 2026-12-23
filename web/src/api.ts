import { useCallback, useEffect, useRef, useState } from 'react'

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
  }).catch(() => {
    throw new ApiError(0, 'Cannot reach the server')
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new ApiError(response.status, data?.error?.message ?? 'Something went wrong')
  return data as T
}

export function usePolled<T>(path: string | null, everyMs: number) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const latest = useRef(path)
  latest.current = path

  const refresh = useCallback(async () => {
    if (!path) return
    try {
      const next = await api<T>(path)
      if (latest.current !== path) return
      setData(next)
      setError(null)
    } catch (problem) {
      if (latest.current === path) setError(problem as ApiError)
    }
  }, [path])

  useEffect(() => {
    void refresh()
    const timer = setInterval(() => document.visibilityState === 'visible' && void refresh(), everyMs)
    return () => clearInterval(timer)
  }, [refresh, everyMs])

  return { data, error, refresh }
}
