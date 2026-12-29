import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'

export function SignOutButton() {
  const { signOut } = useAuth()
  const navigate = useNavigate()
  const pending = useRef(false)
  const [signingOut, setSigningOut] = useState(false)

  async function onClick() {
    if (pending.current) return
    pending.current = true
    setSigningOut(true)
    try {
      await signOut()
      navigate('/', { replace: true })
    } catch (e) {
      pending.current = false
      setSigningOut(false)
      throw e
    }
  }

  return (
    <button
      type="button"
      onClick={() => void onClick()}
      disabled={signingOut}
      className="inline-flex min-h-9 shrink-0 items-center whitespace-nowrap rounded-full border border-line bg-surface px-3 text-[11px] font-bold text-fg transition-colors hover:bg-surface-2 disabled:opacity-60"
    >
      Sign out
    </button>
  )
}
