import { Navigate, Outlet } from 'react-router-dom'
import type { ReactNode } from 'react'
import { homeFor, useAuth } from '@/app/authContext'
import type { Role } from '@/types/models'

/** Unauthenticated visitors only ever see the login screen. */
export function RequireAuth() {
  const { status } = useAuth()
  if (status !== 'signedIn') return <Navigate to="/login" replace />
  return <Outlet />
}

/** Route-level role guard. A driver can never reach an admin/manager screen. */
export function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { profile } = useAuth()
  if (!profile) return <Navigate to="/login" replace />
  if (!roles.includes(profile.role)) {
    return <Navigate to={homeFor(profile.role)} replace />
  }
  return <>{children}</>
}
