import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { onAuthStateChanged, signOut as firebaseSignOut, type User } from 'firebase/auth'
import { AuthContext, type AuthContextValue, type AuthStatus } from '@/app/authContext'
import { getAuthInstance, isFirebaseConfigured } from '@/lib/firebase'
import { watchProfile } from '@/services/users'
import type { AppUser } from '@/types/models'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>(
    isFirebaseConfigured ? 'loading' : 'unconfigured',
  )
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null)
  const [profile, setProfile] = useState<AppUser | null>(null)

  useEffect(() => {
    if (!isFirebaseConfigured) return
    let unsubscribeProfile: (() => void) | null = null

    const unsubscribeAuth = onAuthStateChanged(
      getAuthInstance(),
      (user) => {
        unsubscribeProfile?.()
        unsubscribeProfile = null
        setFirebaseUser(user)
        setErrorMessage(null)
        if (!user) {
          setProfile(null)
          setStatus('signedOut')
          return
        }
        setStatus('loading')
        unsubscribeProfile = watchProfile(
          user.uid,
          (nextProfile) => {
            setProfile(nextProfile)
            if (!nextProfile) setStatus('no-profile')
            else if (nextProfile.isActive === false) setStatus('inactive')
            else setStatus('signedIn')
          },
          (error) => {
            setErrorMessage(error instanceof Error ? error.message : String(error))
            setStatus('error')
          },
        )
      },
      (error) => {
        setErrorMessage(error.message)
        setStatus('error')
      },
    )

    return () => {
      unsubscribeAuth()
      unsubscribeProfile?.()
    }
  }, [])

  const signOut = useCallback(async () => {
    await firebaseSignOut(getAuthInstance())
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({ status, errorMessage, firebaseUser, profile, signOut }),
    [status, errorMessage, firebaseUser, profile, signOut],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
