import { describe, expect, it } from 'vitest'
import { boxScores, seasonAverages, sumBoxScores, teamPoints } from './stats'
import type { EventType } from './types'

const ev = (game_player_id: string, event_type: EventType, voided = false) => ({ game_player_id, event_type, voided })

describe('client-side stat aggregation', () => {
  it('builds a box score with points, 1PT/2PT/3PT makes, and shooting percentages', () => {
    const events = [
      ev('p1', 'fg2_made'), ev('p1', 'fg2_made'), ev('p1', 'fg2_miss'),
      ev('p1', 'fg3_made'), ev('p1', 'fg3_miss'),
      ev('p1', 'ft_made'), ev('p1', 'ft_miss'),
      ev('p1', 'reb_off'), ev('p1', 'reb_def'), ev('p1', 'reb_def'),
      ev('p1', 'ast'), ev('p1', 'stl'), ev('p1', 'blk'), ev('p1', 'tov'), ev('p1', 'pf'),
    ]
    const b = boxScores(events).get('p1')!
    expect(b.pts).toBe(8) // 2 + 2 + 3 + 1
    expect(b.ftm).toBe(1)
    expect(b.fg2m).toBe(2)
    expect(b.fg2a).toBe(3)
    expect(b.fg2_pct).toBe(66.7)
    expect(b.tpm).toBe(1)
    expect(b.reb_off).toBe(1)
    expect(b.reb_def).toBe(2)
    expect(b.reb).toBe(3)
    expect(b.ast).toBe(1)
    expect(b.stl).toBe(1)
    expect(b.blk).toBe(1)
    expect(b.tov).toBe(1)
    expect(b.pf).toBe(1)
    expect(b.fga).toBe(5)
    expect(b.fg_pct).toBe(60)
    expect(b.tp_pct).toBe(50)
    expect(b.ft_pct).toBe(50)
  })

  it('ignores voided (undone) events and sums game totals', () => {
    const events = [ev('p1', 'fg3_made'), ev('p1', 'fg3_made', true), ev('p2', 'fg2_made'), ev('p2', 'ast')]
    const map = boxScores(events, ['p1', 'p2'])
    expect(map.get('p1')!.pts).toBe(3)
    const totals = sumBoxScores([...map.values()])
    expect(totals.pts).toBe(5)
    expect(totals.tpm).toBe(1)
    expect(totals.fg2m).toBe(1)
    expect(totals.ast).toBe(1)
  })

  it('returns null percentages with no attempts and includes players with no events', () => {
    const boxes = boxScores([], ['p2'])
    expect(boxes.get('p2')!.fg_pct).toBeNull()
    expect(boxes.get('p2')!.pts).toBe(0)
  })

  it('computes team points per side', () => {
    const events = [ev('h1', 'fg3_made'), ev('h2', 'ft_made'), ev('a1', 'fg2_made')]
    expect(teamPoints(events, new Set(['h1', 'h2']))).toBe(4)
    expect(teamPoints(events, new Set(['a1']))).toBe(2)
  })

  it('computes season averages (PPG, RPG, APG, SPG, BPG)', () => {
    const g1 = boxScores([ev('p', 'fg2_made'), ev('p', 'fg3_made'), ev('p', 'reb_def'), ev('p', 'ast'), ev('p', 'stl')]).get('p')!
    const g2 = boxScores([ev('p', 'fg2_made'), ev('p', 'fg2_miss'), ev('p', 'reb_off'), ev('p', 'reb_def'), ev('p', 'ast'), ev('p', 'blk')]).get('p')!
    const s = seasonAverages([g1, g2])
    expect(s.games).toBe(2)
    expect(s.ppg).toBe(3.5)
    expect(s.rpg).toBe(1.5)
    expect(s.orpg).toBe(0.5)
    expect(s.drpg).toBe(1)
    expect(s.apg).toBe(1)
    expect(s.spg).toBe(0.5)
    expect(s.bpg).toBe(0.5)
    expect(s.fg_pct).toBe(75)
    expect(s.fg2_pct).toBe(66.7)
    expect(seasonAverages([]).ppg).toBe(0)
  })
})
