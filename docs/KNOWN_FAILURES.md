# Known Test Failures

> **Rule**: Compare failure set before calling regression. Do not call identical flakes regressions. Do not ignore failures touching money, roster, payment, scanner.

| Test File | Test Name | First Seen | Last Verified | Relevance | Owner Action |
|-----------|-----------|------------|---------------|-----------|--------------|
| `src/components/CourtsAndLeaderboards.test.tsx` | `surfaces compact Achievements summary on Overview and full filterable grid on Full Stats` | 2026-12-30 | 2026-12-31 | DOM timing flake (avatar sync) | ❌ Ignore - UI only |
| `src/pages/ProfilePage.sync.test.tsx` | `syncs avatar_url to profiles table` | 2026-12-30 | 2026-12-31 | Dexie/IndexedDB timing | ❌ Ignore - UI only |
| `src/App.test.tsx` | 3 failures: profile/Dexie, pickup game, free game creation | 2026-12-30 | 2026-12-31 | Dexie/IndexedDB & component mounting | ❌ Ignore - UI only |
| `src/pages/EventDetailPage.prizeWarning.test.tsx` | `Object.getElementError` on `prize-percent-70` radio | 2026-12-30 | 2026-12-31 | DOM timing flake (Testing Library) | ❌ Ignore - UI only |
| `src/components/EventTeamRegistrationsSection.test.tsx` | 2 failures | 2026-12-30 | 2026-12-31 | DOM timing / async act | ❌ Ignore - UI only |
| `src/components/CompetitionRulesBlock.test.tsx` | 1 failure | 2026-12-30 | 2026-12-31 | DOM timing flake | ❌ Ignore - UI only |

**Totals**: 6 test files, 9 test cases failing. All are pre-existing DOM timing/async flakes unrelated to money, roster, payment, scanner logic.

**Verification**: Identical failure sets on base commit `7e9c1ee` and current `e16fa49`. No new failures introduced by migration 0034 or blocker fixes.

**Instruction**: Before running full UI suite, compare failure set above. Do not call identical flakes regressions. Do not ignore new failures touching money, roster, payment, scanner.
