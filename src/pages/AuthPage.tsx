import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { BrandLockup } from '../components/BrandMark'
import { GoogleSignInButton, OrDivider } from '../components/GoogleSignInButton'
import { takeOAuthCallbackMessage } from '../lib/oauth'
import { AuthLoadingScreen } from '../components/RequireAuth'
import { rememberReturnPath, takeReturnPath } from '../lib/authReturn'
import type { LocalProfile } from '../db/dexie'
import { loadProfileAfterSignIn, rememberCompletedOnboarding } from '../lib/postSignInProfile'
import { clearFreshSignIn, markFreshSignIn, needsOnboarding, peekFreshSignIn } from '../lib/onboarding'

type Mode = 'signin' | 'signup' | 'magic'

export function AuthPage() {
  const auth = useAuth()
  const location = useLocation()
  const stateFrom = (location.state as { from?: unknown } | null)?.from
  // Keep the intended deep link for sign-ins that leave the page (Google OAuth, magic link, email confirmation).
  useEffect(() => {
    if (!auth.user && stateFrom !== undefined) rememberReturnPath(stateFrom)
  }, [stateFrom, auth.user])
  const [mode, setMode] = useState<Mode>('signup')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  // An OAuth error returned in the URL, or one found by the app shell on another route.
  const [msg, setMsg] = useState<string | null>(() => takeOAuthCallbackMessage())
  const [busy, setBusy] = useState(false)
  const [postAuthTo, setPostAuthTo] = useState<string | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  const emailRef = useRef<HTMLInputElement>(null)

  // Auto-focus email input on mount
  useEffect(() => {
    emailRef.current?.focus()
  }, [])

  // Handle Enter key in inputs to submit form
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      const form = e.currentTarget.closest('form')
      form?.requestSubmit()
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    markFreshSignIn()
    setBusy(true); setMsg(null)
    let err: string | null
    if (mode === 'magic') {
      err = await auth.sendMagicLink(email)
      if (!err) setMsg('Check your email for the sign-in link.')
    } else if (mode === 'signup') {
      err = await auth.signUpWithPassword(email, password)
      if (!err) setMsg('Account created. If email confirmation is on, check your inbox.')
    } else {
      err = await auth.signInWithPassword(email, password)
    }
    if (err) setMsg(err)
    setBusy(false)
  }

  const pendingDecision = useRef<{
    uid: string
    dest: string
    profile: Promise<LocalProfile | undefined>
  } | null>(null)
  const decidedFor = useRef<string | null>(null)

  useEffect(() => {
    if (auth.loading) return
    if (!auth.user) {
      pendingDecision.current = null
      decidedFor.current = null
      return
    }
    const authId = auth.user.id
    if (decidedFor.current === authId) return
    let pending = pendingDecision.current
    if (!pending || pending.uid !== authId) {
      const dest = takeReturnPath(stateFrom)
      const destPath = dest.split(/[?#]/)[0].replace(/\/+$/, '') || '/'
      if (!peekFreshSignIn() || destPath !== '/') {
        clearFreshSignIn()
        setPostAuthTo(dest)
        return
      }
      pending = { uid: authId, dest, profile: loadProfileAfterSignIn(authId) }
      pendingDecision.current = pending
    }
    let alive = true
    const decision = pending
    void decision.profile.then((profile) => {
      if (!alive || decidedFor.current === authId) return
      decidedFor.current = authId
      clearFreshSignIn()
      rememberCompletedOnboarding(profile)
      setPostAuthTo(needsOnboarding(profile) ? '/onboarding' : decision.dest)
    })
    return () => { alive = false }
  }, [auth.loading, auth.user, stateFrom])

  if (auth.loading) return <AuthLoadingScreen />
  if (auth.user) {
    if (!postAuthTo) return <AuthLoadingScreen />
    return <Navigate to={postAuthTo} replace />
  }

  return (
    <section className="space-y-5">
      <BrandLockup variant="stacked" className="mx-auto h-32 w-auto" />
      <h1 className="page-title text-center text-[2.5rem] font-black leading-none tracking-tight">Know your stats.</h1>
      {!auth.configured ? (
        <div className="card space-y-3">
          <button type="button" disabled
            className="flex min-h-12 w-full items-center justify-center gap-3 rounded-[0.625rem] border border-[#747775] bg-white px-4 py-2.5 text-base font-semibold text-[#1f1f1f] opacity-60">
            Continue with Google
          </button>
          <p className="font-semibold">Accounts are not set up in this build.</p>
          <p className="text-sm text-muted">Sign-in is unavailable until accounts are configured for this build.</p>
        </div>
      ) : (
        <div className="card space-y-3">
          <div onClickCapture={() => markFreshSignIn()}><GoogleSignInButton onError={setMsg} disabled={busy} /></div>
          <OrDivider />
        <form onSubmit={onSubmit} className="space-y-3">
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-surface p-1 text-sm font-bold">
            {(['signin', 'signup', 'magic'] as Mode[]).map((m) => (
              <button key={m} type="button" onClick={() => { setMode(m); setMsg(null) }}
                className={'rounded-md py-2 ' + (mode === m ? 'bg-fg text-bg' : 'text-muted')}>
                {m === 'signin' ? 'Sign in' : m === 'signup' ? 'Sign up' : 'Magic link'}
              </button>
            ))}
          </div>
          <label className="block text-sm font-semibold">Email
            <input
              ref={emailRef}
              className="input"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={handleKeyDown}
            />
          </label>
          {mode !== 'magic' && (
            <label className="block text-sm font-semibold relative">Password
              <input
                className="input pr-12"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={8}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={handleKeyDown}
              />
              <button
                type="button"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-fg"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? (
                  <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19M1 1l22 22"/></svg>
                ) : (
                  <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                )}
              </button>
            </label>
          )}
          <button className="btn-brand min-h-12 w-full" disabled={busy} type="submit">
            {busy ? 'Please wait…' : mode === 'magic' ? 'Send magic link' : mode === 'signup' ? 'Create account' : 'Sign in'}
          </button>
        </form>
          {msg && (
            <p role="alert" className="flex items-center gap-1.5 text-sm font-semibold text-danger">
              <svg className="w-4 h-4 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>
              {msg}
            </p>
          )}
        </div>
      )}
      <p className="text-center text-xs text-muted">
        <Link to="/privacy" className="underline underline-offset-2">Privacy Policy</Link>
      </p>
    </section>
  )
}
