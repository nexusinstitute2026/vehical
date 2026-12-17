import { useEffect, useState } from 'react'
import { watchConnectionStatus, type ConnectionStatus } from '@/lib/firebase'

export function useConnectionStatus(): ConnectionStatus {
  const [status, setStatus] = useState<ConnectionStatus>(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'online',
  )

  useEffect(() => {
    return watchConnectionStatus(setStatus)
  }, [])

  return status
}
