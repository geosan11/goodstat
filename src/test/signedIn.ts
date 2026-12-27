/**
 * Test helper: seed a local Supabase session so <App /> passes the mandatory sign-in gate.
 * getSession() reads this from storage without a network call while it is unexpired.
 */
export const TEST_USER_ID = '99999999-9999-4999-8999-999999999999'

export function signInForTest(userId: string = TEST_USER_ID) {
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim()
  if (!url) return
  const ref = new URL(url).hostname.split('.')[0]
  const expiresAt = Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 365
  const session = {
    access_token: 'test-access-token',
    refresh_token: 'test-refresh-token',
    token_type: 'bearer',
    expires_in: 60 * 60 * 24 * 365,
    expires_at: expiresAt,
    user: {
      id: userId,
      aud: 'authenticated',
      role: 'authenticated',
      email: 'tester@example.com',
      app_metadata: {},
      user_metadata: {},
      created_at: new Date(0).toISOString(),
    },
  }
  localStorage.setItem('sb-' + ref + '-auth-token', JSON.stringify(session))
}

export function signOutForTest() {
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim()
  if (!url) return
  const ref = new URL(url).hostname.split('.')[0]
  localStorage.removeItem('sb-' + ref + '-auth-token')
}
