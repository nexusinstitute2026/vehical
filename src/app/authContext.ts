import { createContext, useContext } from 'react'
import type { User } from 'firebase/auth'
import type { AppUser, Role } from '@/types/models'

export type AuthStatus =
  | 'unconfigured'
  | 'loading'
  | 'signedOut'
  | 'no-profile'
  | 'inactive'
  | 'error'
  | 'signedIn'

export interface AuthContextValue {
  status: AuthStatus
  errorMessage: string | null
  firebaseUser: User | null
  profile: AppUser | null
  signOut: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

/** Where each role lands after sign-in (§1). */
export function homeFor(role: Role): string {
  return role === 'driver' ? '/daily/add' : '/'
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside AuthProvider')
  return value
}

/** For screens behind RequireAuth: returns the signed-in profile or throws. */
export function useProfile(): AppUser {
  const { profile } = useAuth()
  if (!profile) throw new Error('useProfile used outside an authenticated screen')
  return profile
}
