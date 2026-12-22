import { expect, test } from '@playwright/test'

test.describe('Goodstat E2E critical paths', () => {
  test('1. Onboarding flow + player profile setup persists to Dexie', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByTestId('onboarding-flow')).toBeVisible()
    await page.getByRole('button', { name: 'Set up my player card' }).click()
    await page.getByLabel('Onboarding handle').fill('lagos_baller')
    await page.getByLabel('Onboarding display name').fill('Tunde')
    await page.getByLabel('Onboarding position').selectOption('PG')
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
    await page.getByLabel('Court name').fill('Rowe Park')
    await page.getByRole('button', { name: /Start game/ }).click()

    await expect(page.getByRole('heading', { name: 'Sunday 5v5' })).toBeVisible()

    // Quick-add two players (Home & Away)
    await page.getByLabel('Quick-add player name').fill('Chidi')
    await page.getByRole('button', { name: '+ Add player to game' }).click()
    await page.getByLabel('Quick-add player name').fill('Bola')
    await page.getByLabel('Player side').selectOption('away')
    await page.getByRole('button', { name: '+ Add player to game' }).click()

    // Select Home player Chidi and rapid-tap all stats
    await page.getByRole('button', { name: /Chidi/ }).click()
    for (const label of ['+1', '+2', '+3', '+2', '+3', 'REB', 'AST', 'STL', 'BLK', 'FOUL', 'TOV']) {
      await page.getByRole('button', { name: label, exact: true }).click()
    }
    await expect(page.getByTestId('home-score')).toHaveText('11')

    // Select Away player Bola and log +3
    await page.getByRole('button', { name: /Bola/ }).click()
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
    await page.getByRole('button', { name: /End game/ }).click()
    await expect(page.getByRole('button', { name: /Final · Resume/ })).toBeVisible()
  })

  test('3. Offline logging persists across reload and reconnects cleanly', async ({ page, context }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Skip' }).click()
    await page.getByLabel('Game title').fill('Offline Court Run')
    await page.getByRole('button', { name: /Start game/ }).click()
    await page.getByLabel('Quick-add player name').fill('Femi')
    await page.getByRole('button', { name: '+ Add player to game' }).click()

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
    await page.getByLabel('Select team').selectOption({ label: 'Victoria Island Ballers' })
    await page.getByRole('button', { name: /Start game/ }).click()
    await expect(page.getByText(/Team game/)).toBeVisible()
  })

  test('5. Free-tier 2-game limit gates game #3 behind Upgrade to Pro CTA', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Skip' }).click()

    // Log 2 free test games
    for (const title of ['Test Run 1', 'Test Run 2']) {
      await page.getByLabel('Game title').fill(title)
      await page.getByRole('button', { name: /Start game/ }).click()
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
    await page.getByRole('button', { name: /Start game/ }).click()
    await page.getByLabel('Quick-add player name').fill('Dami')
    await page.getByRole('button', { name: '+ Add player to game' }).click()

    // No document horizontal overflow
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
    expect(overflow).toBe(false)

    // Quick-Log tap targets must be >= 44px tall for mid-range Android thumbs
    for (const label of ['+1', '+2', '+3', 'REB', 'AST', 'STL', 'BLK', 'FOUL', 'TOV', 'Undo']) {
      const box = await page.getByRole('button', { name: label, exact: true }).boundingBox()
      expect(box).not.toBeNull()
      expect(box!.height).toBeGreaterThanOrEqual(44)
    }
  })
})
