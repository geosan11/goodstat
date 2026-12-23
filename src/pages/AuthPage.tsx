import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { BrandLockup } from '../components/BrandMark'
import { GoogleSignInButton, OrDivider } from '../components/GoogleSignInButton'
import { takeOAuthCallbackMessage } from '../lib/oauth'

type Mode = 'signin' | 'signup' | 'magic'

export function AuthPage() {
  const auth = useAuth()
  const [mode, setMode] = useState<Mode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  // An OAuth error returned in the URL, or one found by the app shell on another route.
  const [msg, setMsg] = useState<string | null>(() => takeOAuthCallbackMessage())
  const [busy, setBusy] = useState(false)


  async function onSubmit(e: FormEvent) {
    e.preventDefault()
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

  return (
    <section className="space-y-5">
      <BrandLockup variant="stacked" className="mx-auto h-32 w-auto" />
      <h1 className="text-2xl font-black">Your pickup stats</h1>
      {!auth.configured ? (
        <div className="card space-y-3">
          <button type="button" disabled
            className="flex min-h-12 w-full items-center justify-center gap-3 rounded-[0.625rem] border border-[#747775] bg-white px-4 py-2.5 text-base font-semibold text-[#1f1f1f] opacity-60">
            Continue with Google
          </button>
          <p className="font-semibold">Accounts are not set up in this build.</p>
          <p className="text-sm text-muted">You can still try the app locally. Your profile and games are saved on this device only.</p>
          <Link to="/profile" className="btn inline-block">Set up a local profile</Link>
        </div>
      ) : (
        <div className="card space-y-3">
          <GoogleSignInButton onError={setMsg} disabled={busy} />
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
            <input className="input" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          {mode !== 'magic' && (
            <label className="block text-sm font-semibold">Password
              <input className="input" type="password" required minLength={8}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
          )}
          <button className="btn w-full" disabled={busy} type="submit">
            {busy ? 'Please wait…' : mode === 'magic' ? 'Send magic link' : mode === 'signup' ? 'Create account' : 'Sign in'}
          </button>
        </form>
          {msg && <p role="alert" className="text-sm">{msg}</p>}
        </div>
      )}
      <p className="text-center text-xs text-muted">
        <Link to="/privacy" className="underline underline-offset-2">Privacy Policy</Link>
      </p>
    </section>
  )
}
