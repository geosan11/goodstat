import type { EventType, GameEvent } from './types'

export interface BoxScore {
  game_player_id: string
  pts: number
  reb: number
  reb_off: number
  reb_def: number
  ast: number
  stl: number
  blk: number
  tov: number
  pf: number
  fgm: number
  fga: number
  tpm: number
  tpa: number
  ftm: number
  fta: number
  fg_pct: number | null
  tp_pct: number | null
  ft_pct: number | null
}

export interface SeasonAverages {
  games: number
  ppg: number
  rpg: number
  apg: number
  spg: number
  bpg: number
  fg_pct: number | null
  tp_pct: number | null
  ft_pct: number | null
}

const pct = (made: number, att: number) => (att === 0 ? null : Math.round((made / att) * 1000) / 10)
const avg = (total: number, n: number) => (n === 0 ? 0 : Math.round((total / n) * 10) / 10)

function emptyBox(id: string): BoxScore {
  return {
    game_player_id: id, pts: 0, reb: 0, reb_off: 0, reb_def: 0, ast: 0, stl: 0, blk: 0, tov: 0, pf: 0,
    fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0, fg_pct: null, tp_pct: null, ft_pct: null,
  }
}

function apply(b: BoxScore, t: EventType) {
  switch (t) {
    case 'fg2_made': b.pts += 2; b.fgm++; b.fga++; break
    case 'fg2_miss': b.fga++; break
    case 'fg3_made': b.pts += 3; b.fgm++; b.fga++; b.tpm++; b.tpa++; break
    case 'fg3_miss': b.fga++; b.tpa++; break
    case 'ft_made': b.pts += 1; b.ftm++; b.fta++; break
    case 'ft_miss': b.fta++; break
    case 'reb_off': b.reb_off++; b.reb++; break
    case 'reb_def': b.reb_def++; b.reb++; break
    case 'ast': b.ast++; break
    case 'stl': b.stl++; break
    case 'blk': b.blk++; break
    case 'tov': b.tov++; break
    case 'pf': b.pf++; break
  }
}

function finish(b: BoxScore) {
  b.fg_pct = pct(b.fgm, b.fga)
  b.tp_pct = pct(b.tpm, b.tpa)
  b.ft_pct = pct(b.ftm, b.fta)
  return b
}

/** Client-side aggregation from local Dexie events. Voided (undone) events are ignored. */
export function boxScores(events: Pick<GameEvent, 'game_player_id' | 'event_type' | 'voided'>[], playerIds: string[] = []): Map<string, BoxScore> {
  const out = new Map<string, BoxScore>()
  for (const id of playerIds) out.set(id, emptyBox(id))
  for (const e of events) {
    if (e.voided) continue
    let b = out.get(e.game_player_id)
    if (!b) { b = emptyBox(e.game_player_id); out.set(e.game_player_id, b) }
    apply(b, e.event_type)
  }
  for (const b of out.values()) finish(b)
  return out
}

export function teamPoints(events: Pick<GameEvent, 'game_player_id' | 'event_type' | 'voided'>[], sidePlayerIds: Set<string>): number {
  let pts = 0
  for (const e of events) {
    if (e.voided || !sidePlayerIds.has(e.game_player_id)) continue
    if (e.event_type === 'fg2_made') pts += 2
    else if (e.event_type === 'fg3_made') pts += 3
    else if (e.event_type === 'ft_made') pts += 1
  }
  return pts
}

/** Per-game averages for one player across several games' box scores. */
export function seasonAverages(boxes: BoxScore[]): SeasonAverages {
  const n = boxes.length
  const sum = (k: keyof BoxScore) => boxes.reduce((a, b) => a + (Number(b[k]) || 0), 0)
  return {
    games: n,
    ppg: avg(sum('pts'), n),
    rpg: avg(sum('reb'), n),
    apg: avg(sum('ast'), n),
    spg: avg(sum('stl'), n),
    bpg: avg(sum('blk'), n),
    fg_pct: pct(sum('fgm'), sum('fga')),
    tp_pct: pct(sum('tpm'), sum('tpa')),
    ft_pct: pct(sum('ftm'), sum('fta')),
  }
}
