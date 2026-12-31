# Project Map

## Routes & Pages
- `/` — Home
- `/events` — Events list (host view)
- `/events/create` — Create event (EventLaunchChatbot, CompetitionRulesFields, EventsPage)
- `/events/:eventId` — EventDetailPage (tabs: Overview, Teams, Organizers, Bracket)
- `/events/:eventId/team-join/:token` — EventTeamJoinPage
- `/events/team-join/:token` — Team join flow
- `/profile` — Profile page
- `/marketplace` — MarketplacePage
- `/games` — GamesPage
- `/highlights` — HighlightsPage
- `/courts` — Courts page

## API Endpoints & Paystack Flow
- `POST /api/paystack/initialize` — `processPaystackInitialize` (products: subscription, event_ticket, event_team_registration, marketplace_order)
- `POST /api/paystack/verify` — `processPaystackVerify` (server verification)
- `POST /api/paystack/webhook` — `processPaystackWebhook` (HMAC-SHA512, idempotency via `paystack_webhook_events`)
- `GET /api/ai/extract-form` — AI event form extraction (DeepSeek primary, Gemini standby)

## Supabase Tables & RPCs
| Table | Purpose | Key Columns |
|-------|---------|-------------|
| `events` | Tournament config | `registration_fee_ngn`, `prize_percent`, `roster_min/max_players`, `registration_closes_at`, `roster_locks_at`, ticket prices/caps |
| `event_divisions` | Per-division config | `team_cap`, `entry_fee_ngn`, `min/max_players`, `coach_counts_toward_cap` |
| `event_team_registrations` | Team entries | `amount_ngn` (null=unconfigured, 0=free, >0=paid), `payment_status`, `delegate_user_id`, `captain_email/phone` |
| `event_team_registration_members` | Roster | `role` (player/coach), `user_id`, `joined_at` |
| `event_ticket_orders` | Spectator orders | `items` (jsonb), `total_kobo` (>=0), `reference` (PK) |
| `tickets` | QR passes | `hmac_secret`, `payload_hmac`, `payload`, `gate_checked_in`, `snack_redeemed` |
| `bracket_matches` | Bracket | `round`, `match_index`, `team_a/b_id`, `linked_game_id` (FK→games) |
| `games` | Game logs | `home/away_score`, `period_mode`, `status` |
| `teams` / `team_members` | Pickup teams | Owner, members, roles |

**Key RPCs**:
- `upsert_event_division(p_event_id, p_division, p_team_cap, p_entry_fee_ngn, p_min_players, p_max_players, p_coach_counts_toward_cap)`
- `create_event_team_registration(p_event_id, p_division, p_team_name, p_captain_email?, p_captain_phone?)`
- `check_event_team_checkout_eligibility(p_registration_id)`
- `confirm_event_team_payment(p_registration_id, p_payment_reference, p_amount_ngn?)`
- `reserve_event_ticket_order(p_reference, p_order_id, p_event_id, p_user_id, p_items, p_total_kobo)`
- `complete_event_ticket_order(p_reference)`
- `confirm_event_team_payment`, `create_event_team_registration`, `join_event_team_by_token`

## Key Components
| Component | Purpose |
|-----------|---------|
| `EventTeamRegistrationsSection` | Division edit, team create, checkout, roster management |
| `CompetitionRulesFields` | Prize %, roster min/max, team counts, custom rules |
| `EventTicketsSection` | Spectator ticket purchase, QR pass display |
| `EventDetailPage` | Event overview, tabs, organizer threshold panel |
| `EventLaunchChatbot` | AI-assisted event creation |
| `EventTeamJoinPage` | Team invite acceptance flow |

## Test Files by Area
| Area | Test Files |
|-------|------------|
| Payment | `api/_lib/paystack*.test.ts` |
| SQL | `scripts/sql-test.mjs` |
| Division/Team | `src/components/EventTeamRegistrationsSection.test.tsx` |
| Competition Rules | `src/components/CompetitionRulesBlock.test.tsx` |
| Event Detail | `src/pages/EventDetailPage.prizeWarning.test.tsx` |
| Events Page | `src/pages/EventsPage.rules.test.tsx` |
| Home | `src/pages/HomePage.sync.test.tsx` |
| Profile | `src/components/ProfilePage.sync.test.tsx` |

## Scripts
| Script | Purpose |
|--------|---------|
| `scripts/sql-test.mjs` | Full schema/RPC/RLS/constraint verification |
| `scripts/check-fast.mjs` | `tsc -b` + `oxlint` parallel |
| `scripts/check-changed.mjs` | Path-based check selection |
| `scripts/db-preflight.mjs` | Read-only preflight checklist |
| `scripts/db-baseline.mjs` | Schema diff (live vs expected) |
| `scripts/seed-test-event.mjs` | Dry-run test event seeding |
| `scripts/gen-icons.mjs` | Icon generation |
| `scripts/reconcile-payments.ts` | Payment reconciliation |
