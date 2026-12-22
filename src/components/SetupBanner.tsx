export function SetupBanner() {
  return (
    <div role="status" className="border-b border-warn/40 bg-warn/10 px-4 py-2 text-sm text-fg">
      <strong>Local preview.</strong> Supabase is not configured, so sign-in and sync are off. Data stays on this device.
      Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> to enable accounts.
    </div>
  )
}
