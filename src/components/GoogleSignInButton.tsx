import { useRef, useState } from 'react'
import { useAuth } from '../auth/AuthProvider'

/** Official multi-colour Google "G" mark. */
export function GoogleGIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  )
}

/**
 * Prominent "Continue with Google" button. White surface with dark text and a
 * neutral border so it reads cleanly on both light and dark themes.
 */
export function GoogleSignInButton({ onError, disabled }: { onError: (msg: string) => void; disabled?: boolean }) {
  const auth = useAuth()
  const [redirecting, setRedirecting] = useState(false)
  const started = useRef(false)

  async function start() {
    if (started.current || disabled) return
    started.current = true
    setRedirecting(true)
    const err = await auth.signInWithGoogle()
    if (err) {
      onError(err)
      started.current = false
      setRedirecting(false)
    }
    // On success the browser navigates to Google; keep the loading state.
  }

  return (
    <button
      type="button"
      onClick={() => void start()}
      disabled={redirecting || disabled}
      aria-busy={redirecting}
      className="flex min-h-12 w-full items-center justify-center gap-3 rounded-[0.625rem] border border-[#747775] bg-white px-4 py-2.5 text-base font-semibold text-[#1f1f1f] shadow-sm transition hover:bg-[#f7f8f8] disabled:opacity-60"
    >
      <GoogleGIcon />
      {redirecting ? (
        <>
          <svg className="w-5 h-5 animate-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="12" cy="12" r="10" strokeOpacity="0.25" />
            <path d="M12 2a10 10 0 0 1 10 10" strokeLinecap="round" />
          </svg>
          <span>Redirecting to Google…</span>
        </>
      ) : (
        <span>Continue with Google</span>
      )}
    </button>
  )
}

/** "or" divider between Google and the email form. */
export function OrDivider() {
  return (
    <div className="flex items-center gap-3 text-xs font-bold uppercase tracking-wide text-muted" aria-hidden="true">
      <span className="h-px flex-1 bg-line" />
      <span>or</span>
      <span className="h-px flex-1 bg-line" />
    </div>
  )
}
