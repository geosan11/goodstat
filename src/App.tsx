import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { useEffect } from 'react'
import { AuthProvider, useAuth } from './auth/AuthProvider'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Layout } from './components/Layout'
import { RequireAuth } from './components/RequireAuth'
import { HomePage } from './pages/HomePage'
import { GamesPage } from './pages/GamesPage'
import { PlayersPage } from './pages/PlayersPage'
import { GameLogPage } from './pages/GameLogPage'
import { TeamsPage } from './pages/TeamsPage'
import { ProfilePage } from './pages/ProfilePage'
import { AuthPage } from './pages/AuthPage'
import { PrivacyPage } from './pages/PrivacyPage'
import { FeedPage } from './pages/FeedPage'
import { MarketplacePage } from './pages/MarketplacePage'
import { StandingsPage } from './pages/StandingsPage'
import { PlayerStatsPage } from './pages/PlayerStatsPage'
import { EventsPage } from './pages/EventsPage'
import { EventDetailPage } from './pages/EventDetailPage'
import { EventScannerPage } from './pages/EventScannerPage'
import { EventTeamJoinPage } from './pages/EventTeamJoinPage'
import { ClaimStatsPage } from './pages/ClaimStatsPage'
import { OnboardingPage } from './pages/OnboardingPage'
import { HighlightsPage } from './pages/HighlightsPage'
import { installSyncTriggers, syncNow } from './lib/sync'
import { installGlobalErrorHandlers } from './lib/errorTracker'

function SyncBoot() {
  const { user } = useAuth()
  useEffect(() => {
    installGlobalErrorHandlers()
  }, [])
  useEffect(
    () => installSyncTriggers(() => Boolean(user), () => syncNow(undefined, { userId: user?.id ?? null })),
    [user],
  )
  return null
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <SyncBoot />
        <BrowserRouter>
          <Routes>
            {/* Public routes render outside the app shell: no header, nav or dock. */}
            <Route path="auth" element={<AuthPage />} />
            <Route path="privacy" element={<PrivacyPage />} />
            {/* Auth gate sits ABOVE Layout, so signed-out visitors never mount the app chrome. */}
            <Route element={<RequireAuth />}>
              <Route element={<Layout />}>
                <Route index element={<HomePage />} />
                <Route path="feed" element={<FeedPage />} />
                <Route path="marketplace" element={<MarketplacePage />} />
                <Route path="games" element={<GamesPage />} />
                <Route path="games/:gameId" element={<GameLogPage />} />
                <Route path="teams" element={<TeamsPage />} />
                <Route path="standings" element={<StandingsPage />} />
                <Route path="players" element={<PlayersPage />} />
                <Route path="players/:playerId" element={<PlayerStatsPage />} />
                <Route path="events" element={<EventsPage />} />
                <Route path="events/:eventId" element={<EventDetailPage />} />
                <Route path="events/:eventId/scan" element={<EventScannerPage />} />
                <Route path="events/team-join/:token" element={<EventTeamJoinPage />} />
                <Route path="highlights" element={<HighlightsPage />} />
                <Route path="highlights/:highlightId" element={<HighlightsPage />} />
                <Route path="profile" element={<ProfilePage />} />
                <Route path="onboarding" element={<OnboardingPage />} />
                <Route path="claim/:token" element={<ClaimStatsPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Route>
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ErrorBoundary>
  )
}
