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

async function openFormat(page: Page) {
  await page.goto('/')
  const skip = page.getByRole('button', { name: 'Skip' })
  if (await skip.isVisible().catch(() => false)) await skip.click()
  await page.getByTestId('court-picker-field').click()
  await page.getByTestId('court-picker-sheet').getByTestId('court-picker-option').first().click()
  await page.getByRole('button', { name: /Create game/ }).click()
    await page.getByTestId('game-setup-modal').waitFor()
}

async function addPlayers(page: Page) {
  await page.getByLabel('Quick-add player name').fill('Marcus')
  await page.getByRole('button', { name: '+ Add player to game' }).click()
  await page.getByLabel('Quick-add player name').fill('Kunle')
  await page.getByLabel('Player side').click()
    await page.getByRole('option', { name: 'Away', exact: true }).click()
  await page.getByRole('button', { name: '+ Add player to game' }).click()
}

async function readGame(page: Page) {
  return page.evaluate(async () => {
    const req = indexedDB.open('goodstat')
    const db: IDBDatabase = await new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error) })
    const all = <T,>(store: string) => new Promise<T[]>((res, rej) => {
      const r = db.transaction(store).objectStore(store).getAll()
      r.onsuccess = () => res(r.result as T[])
      r.onerror = () => rej(r.error)
    })
    const games = await all<Record<string, unknown>>('games')
    const events = await all<Record<string, unknown>>('game_events')
    db.close()
    return { game: games[0], events }
  })
}

test.describe('Flexible period modes, timers and corrections', () => {
  test('11. Points-based periods with a >100 target records elapsed time per period', async ({ page }) => {
    await openFormat(page)
    await page.getByRole('radio', { name: '120', exact: true }).click()
    await expect(page.getByTestId('setup-format-summary')).toContainText('Q1 · 0–30 · Q2 · 31–60 · Q3 · 61–90 · Q4 · 91–120')
    await page.getByRole('radio', { name: 'Custom', exact: true }).first().click()
    await page.getByLabel('Custom target score').fill('150')
    await expect(page.getByTestId('setup-format-summary')).toContainText('Q4 · 114–150')
    await page.getByRole('radio', { name: '120', exact: true }).click()
    await page.getByRole('button', { name: 'Next: Assign sides' }).click()
    await page.getByRole('button', { name: 'Open Quick-Log', exact: true }).click()
    await page.getByTestId('game-start').click()

    await expect(page.getByTestId('target-badge')).toHaveText('To 120')
    await expect(page.getByTestId('period-badge')).toHaveText('Q1 · 0–30')
    await expect(page.getByTestId('period-clock')).toHaveAttribute('data-mode', 'points')
    await expect(page.getByTestId('period-elapsed')).toContainText('Q1 elapsed')
    await addPlayers(page)

    await openPlayer(page, /^Marcus/)
    for (let i = 0; i < 11; i++) await page.getByRole('button', { name: '+3', exact: true }).click()
    await expect(page.getByTestId('home-score')).toHaveText('33')
    await expect(page.getByTestId('period-badge')).toHaveText('Q2 · 31–60')
    await expect(page.getByTestId('period-elapsed')).toContainText('Q2 elapsed')

    // Past 100 points the game keeps going toward 120
    for (let i = 0; i < 23; i++) await page.getByRole('button', { name: '+3', exact: true }).click()
    await expect(page.getByTestId('home-score')).toHaveText('102')

    const timeRow = page.getByTestId('period-duration-row')
    await expect(timeRow).toBeVisible()
    await expect(timeRow).toContainText(/\d+m \d\ds/)
    await expect(page.getByTestId('period-durations')).toContainText(/Q1 \d+m \d\ds/)

    await closeSheet(page)
    await page.getByRole('button', { name: 'End', exact: true }).click()
    await expect(page.getByTestId('clock-state')).toContainText('Stopped')
    const { game } = await readGame(page)
    expect(game.target_score).toBe(120)
    expect((game.period_elapsed_seconds as number[]).length).toBeGreaterThanOrEqual(4)
    expect(game.clock_running).toBe(false)

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
    expect(overflow).toBe(false)
  })

  test('12. Time-based periods: setup, countdown clock, manual periods, not score-driven', async ({ page }) => {
    await openFormat(page)
    await page.getByRole('radio', { name: 'By time' }).click()
    await expect(page.getByTestId('period-duration-options')).toBeVisible()
    await page.getByRole('radio', { name: '8', exact: true }).click()
    await expect(page.getByTestId('setup-format-summary')).toContainText('8 min each')
    await expect(page.getByTestId('setup-format-summary')).toContainText('clock only')
    await page.getByRole('button', { name: 'Next: Assign sides' }).click()
    await page.getByRole('button', { name: 'Open Quick-Log', exact: true }).click()
    await page.getByTestId('game-start').click()

    const clock = page.getByTestId('period-clock')
    await expect(clock).toHaveAttribute('data-mode', 'time')
    await expect(page.getByTestId('period-badge')).toHaveText('Q1')
    await expect(page.getByTestId('target-badge')).toContainText('(advisory)')
    await expect(page.getByTestId('period-countdown')).toHaveText(/^7:5\d$|^8:00$/)
    await addPlayers(page)

    await closeSheet(page)
    await page.getByRole('button', { name: 'Pause', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible()
    await closeSheet(page)
    const paused = await page.getByTestId('period-countdown').textContent()
    await page.waitForTimeout(1200)
    await closeSheet(page)
    expect(await page.getByTestId('period-countdown').textContent()).toBe(paused)
    await closeSheet(page)
    await page.getByRole('button', { name: 'Resume', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()

    // Scoring far past the target does not change the period
    await openPlayer(page, /^Marcus/)
    for (let i = 0; i < 35; i++) await page.getByRole('button', { name: '+3', exact: true }).click()
    await expect(page.getByTestId('home-score')).toHaveText('105')
    await expect(page.getByTestId('period-badge')).toHaveText('Q1')

    await closeSheet(page)
    await page.getByRole('button', { name: 'Next period ›' }).click()
    await expect(page.getByTestId('period-badge')).toHaveText('Q2')
    await expect(page.getByTestId('period-countdown')).toHaveText('8:00')
    await openPlayer(page, /^Marcus/)
    await page.getByRole('button', { name: '+2', exact: true }).click()
    await closeSheet(page)
    await page.getByRole('button', { name: '‹ Prev period' }).click()
    await expect(page.getByTestId('period-badge')).toHaveText('Q1')

    const { game, events } = await readGame(page)
    expect(game.period_mode).toBe('time')
    expect(game.period_duration_seconds).toBe(480)
    expect(events.filter((e) => e.period_number === 2)).toHaveLength(1)
    await expect(page.getByTestId('period-duration-row')).toBeVisible()

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
    expect(overflow).toBe(false)
  })

  test('13. Time-based clock auto-advances at 0:00 and stops at the end of regulation', async ({ page }) => {
    await openFormat(page)
    await page.getByRole('radio', { name: 'By time' }).click()
    await page.getByRole('button', { name: 'Next: Assign sides' }).click()
    await page.getByRole('button', { name: 'Open Quick-Log', exact: true }).click()
    await page.getByTestId('game-start').click()
    await expect(page.getByTestId('period-badge')).toHaveText('Q1')
    // Simulate the clock having run for 61s of a 1-minute... use stored anchor: 10 min default.
    await page.evaluate(async () => {
      const req = indexedDB.open('goodstat')
      const db: IDBDatabase = await new Promise((res) => { req.onsuccess = () => res(req.result) })
      const tx = db.transaction('games', 'readwrite')
      const store = tx.objectStore('games')
      const g = await new Promise<Record<string, unknown>>((res) => { const r = store.getAll(); r.onsuccess = () => res((r.result as Record<string, unknown>[])[0]) })
      g.clock_anchor_at = new Date(Date.now() - 601_000).toISOString()
      store.put(g)
      await new Promise((res) => { tx.oncomplete = () => res(null) })
      db.close()
    })
    await page.reload()
    await expect(page.getByTestId('period-badge')).toHaveText('Q2')

    await page.evaluate(async () => {
      const req = indexedDB.open('goodstat')
      const db: IDBDatabase = await new Promise((res) => { req.onsuccess = () => res(req.result) })
      const tx = db.transaction('games', 'readwrite')
      const store = tx.objectStore('games')
      const g = await new Promise<Record<string, unknown>>((res) => { const r = store.getAll(); r.onsuccess = () => res((r.result as Record<string, unknown>[])[0]) })
      g.clock_period = 4
      g.period_elapsed_seconds = [600, 600, 600, 0]
      g.clock_running = true
      g.clock_anchor_at = new Date(Date.now() - 700_000).toISOString()
      store.put(g)
      await new Promise((res) => { tx.oncomplete = () => res(null) })
      db.close()
    })
    await page.reload()
    await expect(page.getByTestId('period-badge')).toHaveText('Q4')
    await expect(page.getByTestId('period-countdown')).toHaveText('0:00')
    await expect(page.getByTestId('regulation-over')).toContainText('Regulation over')
    await page.getByRole('button', { name: 'Start OT ›' }).click()
    await expect(page.getByTestId('period-badge')).toHaveText('OT1')
    await expect(page.getByTestId('period-countdown')).toHaveText('10:00')
  })

  test('14. Correct (−) removes a specific stat, updates rollups, keeps an audit trail; Undo still works', async ({ page }) => {
    await openFormat(page)
    await page.getByRole('button', { name: 'Next: Assign sides' }).click()
    await page.getByRole('button', { name: 'Open Quick-Log', exact: true }).click()
    await page.getByTestId('game-start').click()
    await addPlayers(page)

    await openPlayer(page, /^Marcus/)
    await page.getByRole('button', { name: '+2', exact: true }).click()
    await page.getByRole('button', { name: 'AST', exact: true }).click()
    await page.getByRole('button', { name: '+3', exact: true }).click()
    await openPlayer(page, /^Kunle/)
    for (let i = 0; i < 5; i++) await page.getByRole('button', { name: 'FOUL', exact: true }).click()
    await expect(page.getByTestId('home-score')).toHaveText('5')
    await expect(page.getByTestId('bonus-badge')).toBeVisible()

    // Correct Marcus's earlier +2 without undoing the actions after it
    await openPlayer(page, /^Marcus/)
    await page.getByTestId('correct-toggle').click()
    await expect(page.getByTestId('correct-pad')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Remove one FT from Marcus' })).toBeDisabled()
    await page.getByRole('button', { name: 'Remove one 2PT from Marcus' }).click()
    await expect(page.getByTestId('correct-confirmation')).toContainText('− Corrected 2PT · Marcus · Q1')
    await expect(page.getByTestId('home-score')).toHaveText('3')
    await expect(page.getByRole('button', { name: 'Remove one 2PT from Marcus' })).toBeDisabled()
    const audit = page.getByTestId('audit-trail')
    await expect(audit).toContainText('Corrections audit trail')
    await expect(page.getByTestId('audit-entry').first()).toContainText('−2PT · Marcus · Q1')

    // Correct one of Kunle's fouls: bonus clears, rollup updates
    await openPlayer(page, /^Kunle/)
    await page.getByRole('button', { name: 'Remove one FOUL from Kunle' }).click()
    await expect(page.getByTestId('team-fouls')).toHaveText('Fouls H 0 · A 4')
    await expect(page.getByTestId('bonus-badge')).toHaveCount(0)
    await expect(page.getByTestId('audit-entry')).toHaveCount(2)

    await page.getByTestId('correct-toggle').click()
    await expect(page.getByTestId('correct-pad')).toHaveCount(0)

    // Persists offline across reload
    await page.reload()
    await expect(page.getByTestId('home-score')).toHaveText('3')
    await expect(page.getByTestId('audit-entry')).toHaveCount(2)

    // Existing Undo still reverts the latest action (Kunle FOUL -> back to 5 fouls)
    await closeSheet(page)
    await page.getByRole("button", { name: /^Undo/ }).click()
    const { events } = await readGame(page)
    const corrections = events.filter((e) => e.void_reason === 'correction')
    expect(corrections).toHaveLength(2)
    expect(corrections.every((e) => Boolean(e.voided_at))).toBe(true)
  })
})
