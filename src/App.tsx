import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { useEffect } from 'react'
import { AuthProvider, useAuth } from './auth/AuthProvider'
import { Layout } from './components/Layout'
import { HomePage } from './pages/HomePage'
import { GameLogPage } from './pages/GameLogPage'
import { TeamsPage } from './pages/TeamsPage'
import { ProfilePage } from './pages/ProfilePage'
import { AuthPage } from './pages/AuthPage'
import { installSyncTriggers } from './lib/sync'

function SyncBoot() {
  const { user } = useAuth()
  useEffect(() => installSyncTriggers(() => Boolean(user)), [user])
  return null
}

export default function App() {
  return (
    <AuthProvider>
      <SyncBoot />
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<HomePage />} />
            <Route path="games/:gameId" element={<GameLogPage />} />
            <Route path="teams" element={<TeamsPage />} />
            <Route path="profile" element={<ProfilePage />} />
            <Route path="auth" element={<AuthPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}
