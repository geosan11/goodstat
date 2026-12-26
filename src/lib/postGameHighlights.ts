import { boxScores } from './stats'
import { computeGameMvpId } from './shareCards'
import { computePlayerProfileStats, computePlayerShowcase, type PlaystyleTag } from './playerProfileStats'
import type { Game, GameEvent, GamePlayer, Profile } from './types'

export interface PostGameHighlights {
  focusPlayer: GamePlayer
  playerName: string
  boxLine: {
    pts: number
    reb: number
    oreb: number
    dreb: number
    ast: number
    fgm: number
    fga: number
    fgPct: number | null
    tpm: number
    tpa: number
    tpPct: number | null
  }
  careerHighs: string[]
  playstyle: PlaystyleTag
  claimablePlayers: GamePlayer[]
}

/**
 * Computes real post-game celebration highlights strictly from local Dexie rows.
 * Career Highs are only awarded when the player has at least 1 prior completed game.
 */
export function computePostGameHighlights(input: {
  game: Game
  players: GamePlayer[]
  events: GameEvent[]
  allGames: Game[]
  allPlayers: GamePlayer[]
  allEvents: GameEvent[]
  profiles?: Profile[]
  currentUserId?: string | null
}): PostGameHighlights | null {
  if (input.players.length === 0) return null
  const boxes = boxScores(input.events, input.players.map((p) => p.id))
  const selfRow = input.currentUserId
    ? input.players.find((p) => p.user_id === input.currentUserId) ?? null
    : null
  const mvpId = computeGameMvpId(input.players, boxes)
  const focusPlayer = selfRow ?? input.players.find((p) => p.id === mvpId) ?? input.players[0]!
  const box = boxes.get(focusPlayer.id)

  const prof = focusPlayer.user_id
    ? input.profiles?.find((pr) => pr.id === focusPlayer.user_id)
    : undefined
  const playerName = prof?.display_name?.trim() || focusPlayer.guest_name?.trim() || 'Player'
  const playerKey = focusPlayer.user_id ? 'u:' + focusPlayer.user_id : 'n:' + playerName.toLowerCase()

  const pts = box?.pts ?? 0
  const reb = box?.reb ?? 0
  const oreb = box?.reb_off ?? 0
  const dreb = box?.reb_def ?? 0
  const ast = box?.ast ?? 0
  const fgm = box?.fgm ?? 0
  const fga = box?.fga ?? 0
  const fgPct = box?.fg_pct ?? null
  const tpm = box?.tpm ?? 0
  const tpa = box?.tpa ?? 0
  const tpPct = box?.tp_pct ?? null

  // Compare against prior completed games (strictly excluding this game)
  const priorGames = input.allGames.filter((g) => g.status === 'completed' && !g.is_forfeit && g.id !== input.game.id)
  const priorProfile = computePlayerProfileStats({
    playerKey,
    games: priorGames,
    gamePlayers: input.allPlayers,
    gameEvents: input.allEvents,
    profiles: input.profiles,
  })

  const careerHighs: string[] = []
  if (priorProfile.career.gamesPlayed >= 1) {
    if (pts > priorProfile.career.highs.pts && pts > 0) {
      careerHighs.push(`New Career High: ${pts} PTS`)
    }
    if (reb > priorProfile.career.highs.reb && reb > 0) {
      careerHighs.push(`New Career High: ${reb} REB`)
    }
    if (ast > priorProfile.career.highs.ast && ast > 0) {
      careerHighs.push(`New Career High: ${ast} AST`)
    }
    if (tpa >= 2 && tpPct !== null) {
      const priorBest3p = priorProfile.matches.reduce<number | null>((best, m) => {
        if (m.shooting.tpa < 2 || m.shooting.tpPct === null) return best
        return best === null || m.shooting.tpPct > best ? m.shooting.tpPct : best
      }, null)
      if (priorBest3p !== null && tpPct > priorBest3p) {
        careerHighs.push(`Best 3P%: ${tpPct.toFixed(1)}%`)
      }
    }
  }

  // Compute updated Playstyle Tag including this newly completed game
  const completedThisGame: Game = { ...input.game, status: 'completed' }
  const mergedGames = [
    ...input.allGames.filter((g) => g.id !== input.game.id),
    completedThisGame,
  ]
  const updatedProfile = computePlayerProfileStats({
    playerKey,
    games: mergedGames,
    gamePlayers: input.allPlayers,
    gameEvents: input.allEvents,
    profiles: input.profiles,
  })
  const showcase = computePlayerShowcase(updatedProfile)

  const claimablePlayers = input.players.filter((p) => p.id !== focusPlayer.id && !p.user_id)

  return {
    focusPlayer,
    playerName,
    boxLine: { pts, reb, oreb, dreb, ast, fgm, fga, fgPct, tpm, tpa, tpPct },
    careerHighs,
    playstyle: showcase.playstyle,
    claimablePlayers,
  }
}
