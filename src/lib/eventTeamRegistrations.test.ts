import { describe, expect, it } from 'vitest'
import {
  buildTeamInviteUrl,
  formatTeamRegError,
  isMigrationMissingError,
  TEAM_PLAYER_CAP,
} from './eventTeamRegistrations'

describe('eventTeamRegistrations helpers', () => {
  it('keeps the 10-player cap constant', () => {
    expect(TEAM_PLAYER_CAP).toBe(10)
  })

  it('builds encoded invite URLs using /events/team-join/:token', () => {
    expect(buildTeamInviteUrl('abc123def', 'https://goodstat.app')).toBe(
      'https://goodstat.app/events/team-join/abc123def',
    )
    expect(buildTeamInviteUrl('a/b c', 'https://goodstat.app')).toBe(
      'https://goodstat.app/events/team-join/a%2Fb%20c',
    )
  })

  it('maps server RPC error codes to clear user-facing copy', () => {
    expect(formatTeamRegError(new Error('division_full'))).toMatch(/division is full/i)
    expect(formatTeamRegError(new Error('display_name_required'))).toMatch(/display name/i)
    expect(formatTeamRegError(new Error('coach_slot_filled'))).toMatch(/already has a coach/i)
    expect(formatTeamRegError(new Error('roster_full'))).toMatch(/maximum capacity/i)
    expect(formatTeamRegError(new Error('already_in_division'))).toMatch(/another team in this event and division/i)
    expect(formatTeamRegError(new Error('division_locked_after_payment'))).toMatch(/after payment/i)
    expect(formatTeamRegError(new Error('cannot_self_confirm_payment'))).toMatch(/cannot mark their own team as paid/i)
    expect(formatTeamRegError(new Error('team_not_paid'))).toMatch(/complete payment/i)
  })

  it('detects missing migration errors cleanly', () => {
    expect(isMigrationMissingError(new Error('PGRST205: could not find the table'))).toBe(true)
    expect(isMigrationMissingError(new Error('42883: function does not exist'))).toBe(true)
    expect(isMigrationMissingError(new Error('division_full'))).toBe(false)
  })
})
