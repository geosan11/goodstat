import { expect, test, type Page } from '@playwright/test'

/** Stat buttons live in the slide-up sheet: close any open sheet, then tap the player on the mini court. */
async function openPlayer(page: Page, name: RegExp) {
  const sheet = page.getByTestId('player-sheet')
  if (await sheet.count()) {
    await page.getByTestId('player-sheet').getByRole('button', { name: 'Done', exact: true }).click()
    await expect(sheet).toHaveCount(0)
  }
  await page.getByTestId('mini-court-lineup').getByRole('button', { name }).click()
  await expect(sheet).toBeVisible()
}

async function openSheetForActive(page: Page) {
  const sheet = page.getByTestId('player-sheet')
  if (await sheet.count()) return
  await page.locator('[data-testid="court-player"]').first().click()
  await expect(sheet).toBeVisible()
}

async function closeSheet(page: Page) {
  const sheet = page.getByTestId('player-sheet')
  if (await sheet.count()) {
    await sheet.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(sheet).toHaveCount(0)
  }
}

test.describe('Goodstat E2E critical paths', () => {
  test('1. Onboarding flow + player profile setup persists to Dexie', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByTestId('onboarding-flow')).toBeVisible()
    await page.getByRole('button', { name: 'Set up my player card' }).click()
    await page.getByLabel('Onboarding handle').fill('lagos_baller')
    await page.getByLabel('Onboarding display name').fill('Tunde')
    await page.getByLabel('Onboarding position').click()
    await page.getByRole('option', { name: 'PG', exact: true }).click()
    await page.getByRole('button', { name: 'Save & continue' }).click()
    await page.getByRole('button', { name: 'Start logging' }).click()
    await expect(page.getByTestId('onboarding-flow')).toBeHidden()

    await page.getByRole('link', { name: 'Profile' }).click()
    await expect(page.getByPlaceholder('e.g. fadeaway_g')).toHaveValue('lagos_baller')
    await expect(page.getByLabel('Display name')).toHaveValue('Tunde')
  })

  test('2. Pickup game Quick-Log rapid tapping, Live Box Score, Undo spam, and game completion', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Skip' }).click()

    await page.getByLabel('Game title').fill('Sunday 5v5')
    await page.getByTestId('court-picker-field').click()
    await page.getByTestId('court-picker-sheet').getByRole('button', { name: /Rowe Park Sports Centre/ }).click()
    await page.getByRole('button', { name: /Create game/ }).click()
    await page.getByRole('button', { name: 'Next: Assign sides' }).click()
    await page.getByRole('button', { name: 'Open Quick-Log', exact: true }).click()
    await page.getByTestId('game-start').click()

    await expect(page.getByRole('heading', { name: 'Sunday 5v5' })).toBeVisible()

    // Quick-add two players (Home & Away)
    await page.getByLabel('Quick-add player name').fill('Chidi')
    await page.getByRole('button', { name: '+ Add player to game' }).click()
    await page.getByLabel('Quick-add player name').fill('Bola')
    await page.getByLabel('Player side').click()
    await page.getByRole('option', { name: 'Away', exact: true }).click()
    await page.getByRole('button', { name: '+ Add player to game' }).click()

    // Select Home player Chidi and rapid-tap all stats
    await openPlayer(page, /^Chidi/)
    for (const label of ['+1 FT', '+2', '+3', '+2', '+3', 'REB', 'AST', 'STL', 'BLK', 'FOUL', 'TOV']) {
      await page.getByRole('button', { name: label, exact: true }).click()
    }
    await expect(page.getByTestId('home-score')).toHaveText('11')

    // Select Away player Bola and log +3
    await openPlayer(page, /^Bola/)
    await page.getByRole('button', { name: '+3', exact: true }).click()
    await expect(page.getByTestId('away-score')).toHaveText('3')

    // Verify Live Box Score shows both players and totals
    const box = page.getByTestId('live-box-score')
    await expect(box).toContainText('Chidi')
    await expect(box).toContainText('Bola')
    await expect(box.locator('tfoot')).toContainText('14')

    // Undo spam: click Undo 4 times rapidly (undoes Bola +3, Chidi TOV, FOUL, BLK)
    const undoBtn = page.getByRole('button', { name: /^Undo/ })
    for (let i = 0; i < 4; i++) {
      await undoBtn.click()
    }
    await expect(page.getByTestId('away-score')).toHaveText('0')
    await expect(page.getByTestId('home-score')).toHaveText('11')

    // End game
    await closeSheet(page)
    await page.getByRole('button', { name: 'End', exact: true }).click()
    await expect(page.getByRole('button', { name: /Final · Resume/ })).toBeVisible()
  })

  test('3. Offline logging persists across reload and reconnects cleanly', async ({ page, context }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Skip' }).click()
    await page.getByLabel('Game title').fill('Offline Court Run')
    await page.getByTestId('court-picker-field').click()
    await page.getByTestId('court-picker-sheet').getByTestId('court-picker-option').first().click()
    await page.getByRole('button', { name: /Create game/ }).click()
    await page.getByRole('button', { name: 'Next: Assign sides' }).click()
    await page.getByRole('button', { name: 'Open Quick-Log', exact: true }).click()
    await page.getByTestId('game-start').click()
    await page.getByLabel('Quick-add player name').fill('Femi')
    await page.getByRole('button', { name: '+ Add player to game' }).click()
    await openPlayer(page, /^Femi/)

    // Go offline mid-game and log stats
    await context.setOffline(true)
    for (let i = 0; i < 5; i++) {
      await page.getByRole('button', { name: '+2', exact: true }).click()
    }
    await expect(page.getByTestId('home-score')).toHaveText('10')

    // Reconnect and reload — Dexie must preserve the exact score and events
    await context.setOffline(false)
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Offline Court Run' })).toBeVisible()
    await expect(page.getByTestId('home-score')).toHaveText('10')
    await expect(page.getByTestId('live-box-score')).toContainText('Femi')
  })

  test('4. Teams owner-only invite + revoke flow and optional team selector on game start', async ({ page }) => {
    await page.goto('/teams')
    await page.getByLabel('New team name').fill('Victoria Island Ballers')
    await page.getByRole('button', { name: 'Create' }).click()
    await expect(page.getByText('Victoria Island Ballers')).toBeVisible()

    // Owner invites by handle (no join code exists)
    await page.getByLabel('Invite to Victoria Island Ballers').fill('@kemi_3pt')
    await page.getByRole('button', { name: 'Invite' }).click()
    await expect(page.getByText('@kemi_3pt')).toBeVisible()
    await expect(page.getByText('pending')).toBeVisible()

    // Owner revokes pending invite
    await page.getByRole('button', { name: 'Revoke' }).click()
    await expect(page.getByText('revoked', { exact: true })).toBeVisible()

    // Start a game attached to that team via optional team selector
    await page.getByRole('link', { name: 'Games' }).click()
    await page.getByRole('button', { name: 'Skip' }).click()
    await page.getByLabel('Select team').click()
    await page.getByRole('option', { name: 'Victoria Island Ballers', exact: true }).click()
    await page.getByTestId('court-picker-field').click()
    await page.getByTestId('court-picker-sheet').getByTestId('court-picker-option').first().click()
    await page.getByRole('button', { name: /Create game/ }).click()
    await page.getByRole('button', { name: 'Next: Assign sides' }).click()
    await page.getByRole('button', { name: 'Open Quick-Log', exact: true }).click()
    await page.getByTestId('game-start').click()
    await expect(page.getByText(/Team game/)).toBeVisible()
  })

  test('5. Free-tier 2-game limit gates game #3 behind Upgrade to Pro CTA', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Skip' }).click()

    // Log 2 free test games
    for (const title of ['Test Run 1', 'Test Run 2']) {
      await page.getByLabel('Game title').fill(title)
      await page.getByTestId('court-picker-field').click()
      await page.getByTestId('court-picker-sheet').getByTestId('court-picker-option').first().click()
      await page.getByRole('button', { name: /Create game/ }).click()
    await page.getByRole('button', { name: 'Next: Assign sides' }).click()
    await page.getByRole('button', { name: 'Open Quick-Log', exact: true }).click()
    await page.getByTestId('game-start').click()
      await expect(page.getByRole('heading', { name: title })).toBeVisible()
            await page.getByRole('link', { name: '← Games' }).click()
    }

    // 3rd game is gated behind Pro (₦2,000/mo)
    await expect(page.getByText('Free test game limit reached')).toBeVisible()
    await expect(page.getByTestId('upgrade-card')).toBeVisible()
    await expect(page.getByRole('button', { name: /Upgrade to Pro/ })).toBeVisible()
  })

  test('6. Mobile layout check (no horizontal overflow and thumb-friendly tap targets >= 44px)', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Skip' }).click()
    await page.getByLabel('Game title').fill('Mobile Check')
    await page.getByTestId('court-picker-field').click()
    await page.getByTestId('court-picker-sheet').getByTestId('court-picker-option').first().click()
    await page.getByRole('button', { name: /Create game/ }).click()
    await page.getByRole('button', { name: 'Next: Assign sides' }).click()
    await page.getByRole('button', { name: 'Open Quick-Log', exact: true }).click()
    await page.getByTestId('game-start').click()
    await page.getByLabel('Quick-add player name').fill('Dami')
    await page.getByRole('button', { name: '+ Add player to game' }).click()

    // No document horizontal overflow
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
    expect(overflow).toBe(false)

    // Quick-Log tap targets must be >= 44px tall for mid-range Android thumbs (inside the player sheet)
    await openPlayer(page, /^Dami/)
    for (const label of ['+1 FT', '+2', '+3', 'REB', 'AST', 'STL', 'BLK', 'FOUL', 'TOV', 'Undo']) {
      const box = await page.getByRole('button', { name: label, exact: true }).boundingBox()
      expect(box).not.toBeNull()
      expect(box!.height).toBeGreaterThanOrEqual(44)
    }
  })

  test('7. Phase 5: target/quarters format, period badge, team foul rollup + bonus, early End Game', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Skip' }).click()
    await page.getByTestId('court-picker-field').click()
    await page.getByTestId('court-picker-sheet').getByTestId('court-picker-option').first().click()
    await page.getByRole('button', { name: /Create game/ }).click()
    await page.getByTestId('game-setup-modal').waitFor()
    await expect(page.getByTestId('setup-format-summary')).toHaveText('Quarters · Q1 · 0–25 · Q2 · 26–50 · Q3 · 51–75 · Q4 · 76–100 · To 100')
    await page.getByRole('radio', { name: 'Halves' }).click()
    await expect(page.getByTestId('setup-format-summary')).toHaveText('Halves · H1 · 0–50 · H2 · 51–100 · To 100')
    await page.getByRole('radio', { name: 'Quarters' }).click()
    await page.getByRole('button', { name: 'Close game setup' }).click()
    await page.getByLabel('Game title').fill('To 100 Run')
    await page.getByTestId('court-picker-field').click()
    await page.getByTestId('court-picker-sheet').getByTestId('court-picker-option').first().click()
    await page.getByRole('button', { name: /Create game/ }).click()
    await page.getByRole('button', { name: 'Next: Assign sides' }).click()
    await page.getByRole('button', { name: 'Open Quick-Log', exact: true }).click()
    await page.getByTestId('game-start').click()

    await expect(page.getByTestId('period-badge')).toHaveText('Q1 · 0–25')
    await expect(page.getByTestId('target-badge')).toHaveText('To 100')

    await page.getByLabel('Quick-add player name').fill('Tunde')
    await page.getByRole('button', { name: '+ Add player to game' }).click()
    await page.getByLabel('Quick-add player name').fill('Bola')
    await page.getByLabel('Player side').click()
    await page.getByRole('option', { name: 'Away', exact: true }).click()
    await page.getByRole('button', { name: '+ Add player to game' }).click()

    // Away player commits 5 fouls -> away team bonus
    await openPlayer(page, /^Bola/)
    for (let i = 0; i < 5; i++) await page.getByRole('button', { name: 'FOUL', exact: true }).click()
    await expect(page.getByTestId('team-fouls')).toHaveText('Fouls H 0 · A 5')
    await expect(page.getByTestId('bonus-badge')).toContainText('BONUS · Free Throws')

    // Undo one foul -> bonus clears
    await closeSheet(page)
    await page.getByRole("button", { name: /^Undo/ }).click()
    await expect(page.getByTestId('bonus-badge')).toHaveCount(0)
    await openPlayer(page, /^Bola/)
    await page.getByRole('button', { name: 'FOUL', exact: true }).click()
    await expect(page.getByTestId('bonus-badge')).toBeVisible()

    // Home scores 27 -> Q2, team fouls reset, Q1 history kept
    await openPlayer(page, /^Tunde/)
    for (let i = 0; i < 9; i++) await page.getByRole('button', { name: '+3', exact: true }).click()
    await expect(page.getByTestId('home-score')).toHaveText('27')
    await expect(page.getByTestId('period-badge')).toHaveText('Q2 · 26–50')
    await expect(page.getByTestId('team-fouls')).toHaveText('Fouls H 0 · A 0')
    await expect(page.getByTestId('bonus-badge')).toHaveCount(0)
    const history = page.getByTestId('foul-history')
    await expect(history).toContainText('5(Bonus)')

    // Per-period team stats for all core stats (Q1 history kept after advancing to Q2)
    const teamStats = page.getByTestId('team-stats-history')
    await expect(teamStats).toContainText('Team stats by period')
    const ptsRow = teamStats.locator('[data-stat-row="pts"]')
    await expect(ptsRow).toContainText('27')
    await expect(teamStats.locator('[data-stat-row="pf"]').first()).toContainText('5(Bonus)')
    await closeSheet(page)
    await teamStats.getByRole('button', { name: /^Q1/ }).click()
    await expect(ptsRow).toContainText('27')
    await closeSheet(page)
    await teamStats.getByRole('button', { name: 'All', exact: true }).click()
    // Q2 active rollup starts empty; log REB/AST/STL for Tunde and see them roll up
    await openPlayer(page, /^Tunde/)
    for (const label of ['REB', 'AST', 'STL']) await page.getByRole('button', { name: label, exact: true }).click()
    const rollupHome = page.getByTestId('rollup-home')
    await expect(rollupHome.locator('[data-stat="reb"]')).toHaveText('1')
    await expect(rollupHome.locator('[data-stat="ast"]')).toHaveText('1')
    await expect(rollupHome.locator('[data-stat="stl"]')).toHaveText('1')
    await closeSheet(page)
    await teamStats.getByRole('button', { name: /^Q2/ }).click()
    await expect(teamStats.locator('[data-stat-row="reb"]')).toContainText('1')
    await closeSheet(page)
    await teamStats.getByRole('button', { name: /^Q1/ }).click()
    await expect(teamStats.locator('[data-stat-row="reb"]')).toContainText('0')
    await closeSheet(page)
    await teamStats.getByRole('button', { name: 'All', exact: true }).click()
    const overflowStats = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
    expect(overflowStats).toBe(false)

    // Undo STL, AST, REB, then the +3 back across the boundary -> Q1 restored
    await closeSheet(page)
    for (let i = 0; i < 4; i++) await page.getByRole("button", { name: /^Undo/ }).click()
    await expect(page.getByTestId('home-score')).toHaveText('24')
    await expect(page.getByTestId('period-badge')).toHaveText('Q1 · 0–25')
    await expect(page.getByTestId('bonus-badge')).toBeVisible()

    // Early end before target
    await closeSheet(page)
    await page.getByRole('button', { name: 'End', exact: true }).click()
    await expect(page.getByRole('button', { name: /Final · Resume/ })).toBeVisible()
  })

  test('8. Phase 5: every new game is ready (not started) with explicit Start', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Skip' }).click()
    await page.getByLabel('Game title').fill('Later Tip-off')
    await page.getByTestId('court-picker-field').click()
    await page.getByTestId('court-picker-sheet').getByTestId('court-picker-option').first().click()
    await page.getByRole('button', { name: /Create game/ }).click()
    await page.getByTestId('game-setup-modal').waitFor()
    await page.getByRole('radio', { name: '21', exact: true }).click()
    await page.getByRole('button', { name: 'Next: Assign sides' }).click()
    await page.getByRole('button', { name: 'Open Quick-Log', exact: true }).click()
    await expect(page.getByTestId('scheduled-banner')).toBeVisible()
    await expect(page.getByTestId('target-badge')).toHaveText('To 21')
    await page.getByTestId('game-start').click()
    await expect(page.getByTestId('scheduled-banner')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'End', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  })

  test('9. Phase 5: profile height cm <-> ft/in and offline feedback form', async ({ page }) => {
    await page.goto('/profile')
    await page.getByLabel('cm', { exact: true }).fill('185')
    await expect(page.getByLabel('ft', { exact: true })).toHaveValue('6')
    await expect(page.getByLabel('in', { exact: true })).toHaveValue('1')
    await page.getByLabel('ft', { exact: true }).fill('5')
    await page.getByLabel('in', { exact: true }).fill('7')
    await expect(page.getByLabel('cm', { exact: true })).toHaveValue('170')
    await page.getByRole('button', { name: 'Save profile' }).click()
    await expect(page.getByText(/Profile saved/)).toBeVisible()
    await page.reload()
    await expect(page.getByLabel('cm', { exact: true })).toHaveValue('170')

    const fb = page.getByTestId('feedback-form')
    await fb.getByRole('radio', { name: 'Feature request' }).click()
    await fb.getByLabel('Feedback message').fill('Please add a shot chart')
    await fb.getByRole('button', { name: 'Send feedback' }).click()
    await expect(fb.getByRole('status')).toContainText('Feedback saved')
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
    expect(overflow).toBe(false)
  })

  test('10. Demo: no-signup manual roster, stats, and avatar substitution from the bench', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Skip' }).click()

    await page.getByLabel('Game title').fill('Demo: Younger vs Veterans')
    await page.getByTestId('court-picker-field').click()
    await page.getByTestId('court-picker-sheet').getByTestId('court-picker-option').first().click()
    await page.getByRole('button', { name: /Create game/ }).click()
    const setup = page.getByTestId('game-setup-modal')
    for (const n of ['Tunde', 'Chidi', 'Femi', 'Bola', 'Seyi', 'Dapo', 'Kunle', 'Emeka', 'Yusuf']) {
      await setup.getByLabel('Add player name').fill(n)
      await setup.getByRole('button', { name: '+ Add' }).click()
    }
    await page.getByRole('button', { name: 'Next: Assign sides' }).click()
    await setup.getByLabel('Side 1 name').fill('Younger Guys')
    await setup.getByLabel('Side 2 name').fill('Veterans')
    // Home: Tunde, Femi, Bola, Seyi, Dapo + Kunle on the bench; Away: Chidi, Emeka, Yusuf
    for (const [n, side] of [['Chidi', 'Veterans'], ['Bola', 'Younger Guys'], ['Dapo', 'Younger Guys'], ['Kunle', 'Younger Guys']] as const) {
      await setup.getByRole('group', { name: 'Side for ' + n }).getByRole('button', { name: side, exact: true }).click()
    }
    await page.getByRole('button', { name: 'Open Quick-Log', exact: true }).click()
    await page.getByTestId('game-start').click()

    await expect(page.getByRole('heading', { name: 'Demo: Younger vs Veterans' })).toBeVisible()
    await expect(page.getByText(/Younger Guys vs Veterans/)).toBeVisible()

    // Starters are on court; bench player hidden and no dropdown yet
    await expect(page.getByRole('button', { name: /^Tunde/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Kunle/ })).toHaveCount(0)
    await expect(page.getByTestId('sub-dropdown')).toHaveCount(0)

    // Log stats for a starter
    await openPlayer(page, /^Tunde/)
    await page.getByRole('button', { name: '+2', exact: true }).click()
    await page.getByRole('button', { name: 'FOUL', exact: true }).click()
    await expect(page.getByTestId('home-score')).toHaveText('2')

    // Tap avatar -> scrollable bench dropdown
    await page.getByRole('button', { name: 'Substitute Tunde' }).click()
    const dropdown = page.getByTestId('sub-dropdown')
    await expect(dropdown).toBeVisible()
    await expect(dropdown).toContainText('Sub out Tunde')
    await dropdown.getByRole('button', { name: /Kunle/ }).click()
    await expect(dropdown).toHaveCount(0)
    await expect(page.getByTestId('sub-confirmation')).toContainText('Subbed in Kunle for Tunde')

    // Subbed-in player is selected; log stats for them
    await expect(page.getByRole('button', { name: /^Kunle/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: /^Tunde/ })).toHaveCount(0)
    await page.getByRole('button', { name: '+3', exact: true }).click()
    await expect(page.getByTestId('home-score')).toHaveText('5')

    // Both players keep their stats in the Live Box Score
    const box = page.getByTestId('live-box-score')
    await expect(box).toContainText('Tunde')
    await expect(box).toContainText('Kunle')

    // Persists across reload (offline-first)
    await page.reload()
    await expect(page.getByRole('button', { name: /^Kunle/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Tunde/ })).toHaveCount(0)
    await expect(page.getByTestId('home-score')).toHaveText('5')

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
    expect(overflow).toBe(false)

    // Substitution touch targets >= 44px
    await openPlayer(page, /^Kunle/)
    const subBtn = await page.getByRole('button', { name: 'Substitute Kunle' }).boundingBox()
    expect(subBtn!.height).toBeGreaterThanOrEqual(44)
    expect(subBtn!.width).toBeGreaterThanOrEqual(44)
  })
})
