import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { ProfilePage } from '../pages/ProfilePage'
import { db, saveProfileLocal } from '../db/dexie'
import {
  HANDLE_TAKEN_MSG, escapeLikePattern, findDuplicateHandlesLocally, isHandleTaken, isHandleTakenLocally,
} from './handleUniqueness'

const ts = '2026-12-01T10:00:00.000Z'

async function putProfile(id: string, handle: string | null) {
  await db.profiles.put({
    id, handle, display_name: id, position: null, height_cm: null, jersey_number: null, bio: null, avatar_url: null,
    plan_tier: 'free', subscription_status: 'free', paystack_customer_code: null, paystack_subscription_code: null,
    subscription_updated_at: null, created_at: ts, updated_at: ts,
  } as never)
}

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('unique usernames', () => {
  it('detects duplicates case-insensitively and ignores @ and surrounding spaces', async () => {
    await putProfile('a', 'george')
    expect(await isHandleTakenLocally('George', 'b')).toBe(true)
    expect(await isHandleTakenLocally('  @GEORGE ', 'b')).toBe(true)
    expect(await isHandleTaken('GEORGE', 'b')).toBe(true)
    expect(await isHandleTaken('george2', 'b')).toBe(false)
    expect(escapeLikePattern('geo_rge')).toBe('geo\\_rge')
  })

  it('allows a user to keep or re-case their own handle', async () => {
    await putProfile('a', 'george')
    expect(await isHandleTaken('george', 'a')).toBe(false)
    expect(await isHandleTaken('George', 'a')).toBe(false)
    const saved = await saveProfileLocal({ ...(await db.profiles.get('a'))!, handle: 'george' })
    expect(saved.handle).toBe('george')
  })

  it('rejects a new duplicate on profile save with a clear message (signup/onboarding and profile edit share this save)', async () => {
    await putProfile('a', 'george')
    await putProfile('b', null)
    await expect(saveProfileLocal({ ...(await db.profiles.get('b'))!, handle: 'GEORGE' })).rejects.toThrow(HANDLE_TAKEN_MSG)
    expect((await db.profiles.get('b'))!.handle).toBeNull()
    expect(HANDLE_TAKEN_MSG).toBe('That username is already taken. Try another one.')
  })

  it('does not auto-rename existing duplicates and lets those users keep their handle', async () => {
    await putProfile('a', 'dup_user')
    await putProfile('b', 'Dup_User')
    const dups = await findDuplicateHandlesLocally()
    expect(dups).toEqual([{ handle: 'dup_user', profileIds: expect.arrayContaining(['a', 'b']) }])
    await saveProfileLocal({ ...(await db.profiles.get('b'))!, display_name: 'Bee', handle: 'Dup_User' })
    expect((await db.profiles.get('a'))!.handle).toBe('dup_user')
    expect((await db.profiles.get('b'))!.handle).toBe('Dup_User')
    // A third account still cannot take it.
    await putProfile('c', null)
    await expect(saveProfileLocal({ ...(await db.profiles.get('c'))!, handle: 'dup_user' })).rejects.toThrow(HANDLE_TAKEN_MSG)
  })

  it('shows the inline rejection on profile edit', async () => {
    await putProfile('a', 'george')
    render(<AuthProvider><MemoryRouter><ProfilePage /></MemoryRouter></AuthProvider>)
    const input = await screen.findByLabelText(/handle/i)
    await userEvent.clear(input)
    await userEvent.type(input, 'George')
    // Signed-out local profile id differs from 'a', so george belongs to another account.
    const form = input.closest('form')!
    const saveBtn = form.querySelector('button[type="submit"]') as HTMLButtonElement
    await userEvent.click(saveBtn)
    expect(await screen.findByText(HANDLE_TAKEN_MSG)).toBeInTheDocument()
  })
})
