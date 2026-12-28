import type { ReactNode } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { rememberReturnPath } from '../lib/authReturn'
import { takeOAuthCallbackMessage } from '../lib/oauth'

/** Full-screen loader shown while the session is being restored (covers the app chrome, no content leak). */
export function AuthLoadingScreen() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading"
      data-testid="auth-loading"
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg text-fg"
    >
      <span aria-hidden className="h-10 w-10 animate-spin rounded-full border-4 border-[#DAD9D4] border-t-[#E63D3A]" />
      <span className="sr-only">Loading</span>
    </div>
  )
}

/**
 * Route gate: every protected route renders only for a signed-in user.
 * While the session loads → full-screen loader. Signed out → /auth (remembering where they were headed).
 */
export function RequireAuth({ children }: { children?: ReactNode }) {
  const { user, loading } = useAuth()
  const location = useLocation()
  if (loading) return <AuthLoadingScreen />
  if (!user) {
    const from = location.pathname + location.search + location.hash
    rememberReturnPath(from)
    // Layout no longer mounts for signed-out visitors, so stash any Google/OAuth error
    // returned on this URL here; the redirect to /auth drops the query/hash.
    takeOAuthCallbackMessage()
    return <Navigate to="/auth" replace state={{ from }} />
  }
  return children ?? <Outlet />
}
