import { useCallback, useEffect, useRef, useState, type DependencyList } from 'react'

export interface AsyncData<T> {
  data: T | null
  loading: boolean
  error: Error | null
  /** Re-runs the loader and keeps the previous data visible while it does. */
  reload: () => void
}

function sameDeps(a: DependencyList | null, b: DependencyList): boolean {
  if (a === null || a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (!Object.is(a[i], b[i])) return false
  }
  return true
}

/**
 * Small data-loading hook for screens: one loader, explicit dependencies, a
 * loading flag, the error, and a reload that keeps the last good data on screen.
 */
export function useAsyncData<T>(load: () => Promise<T>, deps: DependencyList): AsyncData<T> {
  const loadRef = useRef(load)
  const prevDepsRef = useRef<DependencyList | null>(null)
  const prevNonceRef = useRef(0)
  const requestIdRef = useRef(0)

  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<Error | null>(null)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    loadRef.current = load
  })

  useEffect(() => {
    return () => {
      requestIdRef.current += 1
      prevDepsRef.current = null
    }
  }, [])

  useEffect(() => {
    const depsChanged = !sameDeps(prevDepsRef.current, deps)
    const nonceChanged = prevNonceRef.current !== nonce
    if (!depsChanged && !nonceChanged) return

    prevDepsRef.current = deps
    prevNonceRef.current = nonce
    const requestId = ++requestIdRef.current

    void Promise.resolve().then(async () => {
      if (requestIdRef.current !== requestId) return
      setLoading(true)
      setError(null)
      try {
        const result = await loadRef.current()
        if (requestIdRef.current !== requestId) return
        setData(result)
        setLoading(false)
      } catch (reason: unknown) {
        if (requestIdRef.current !== requestId) return
        setError(reason instanceof Error ? reason : new Error(String(reason)))
        setLoading(false)
      }
    })
  })

  const reload = useCallback(() => setNonce((value) => value + 1), [])

  return { data, loading, error, reload }
}

/** Delays a fast-changing value (search boxes) so lists do not filter on every keystroke. */
export function useDebouncedValue<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs)
    return () => window.clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}
