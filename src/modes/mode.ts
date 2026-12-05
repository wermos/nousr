import type { Battle } from '../battle/battle'
import type { EnemySpec } from '../battle/enemies'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import type { Stage, StageMode } from '../stage/stage'
import type { StageBuffChoice } from './stageBuffs'

/**
 * Game modes on a real stage (local fork, 2026-12-05; framework/endgame/stage-sim-spec.md, "2026-12-05 additions"): the rules of
 * Pure Fiction and Apocalyptic Shadow that a plain stage (waves, death, Voracity) does not have, and their SCORE. One module per
 * mode, chosen by the stage file's `mode`; Memory of Chaos has none (its result is the clear time). The module reads its numbers
 * from the stage file's `pf` / `as` block and `period_buff` (game data), so a new period of the same mode needs a new stage file,
 * not new code, unless its rules are new.
 *
 * Flow: `prepare` (run.ts, while the battle is set up) turns the stage into the waves the battle starts from; `create` (Battle's
 * constructor, after the kits, equipment and period) returns the instance that hooks the battle (events, battle-event units, a
 * wave controller) and, at the end, its `score`.
 */

/** One line of a score: what it is for, the points, the most it could give. */
export interface ScorePart {
  label: string
  points: number
  max: number
  /** How the points came about (HP left, the action value it was won at). */
  detail?: string
}

/** A mode's score for one node (one battle). */
export interface ModeScore {
  mode: StageMode
  /** The node's points, as the game computes them (whole points). */
  points: number
  /** The most this node can give. */
  max: number
  parts: ScorePart[]
  /**
   * Star thresholds at this node's share of the targets (the game's targets are for the total of all nodes; every node has the same
   * share: the total target / number of nodes), lowest first, and the stars this node's points reach at that pace (0-3).
   */
  paceThresholds: number[]
  stars: number
  /** The game's own targets for the total of `nodes` nodes (ChallengeStoryTargetConfig / ChallengeBossTargetConfig). */
  targets: number[]
  nodes: number
  /** Counts that explain the score (kills, Surging Grit entries, the action value the Boss fell at, ...). */
  stats?: Record<string, number>
  /** Starward's extra "Prismatic Star" target (total of all nodes), its per-node share, and whether this node reached that pace. */
  prismatic?: { target: number, pace: number, reached: boolean }
  /** The player-chosen buff the node ran with (Cacophony / Finality's Axiom), if any. */
  buff?: { id: number, name: string }
}

/** What a mode adds to a running battle. */
export interface StageModeInstance {
  /** Kernel buffs for `attacker` against `enemy` now (DMG taken, a Boss's DMG reduction). Called while pricing: must not ask the kernel. */
  injectedBuffs?(attacker: string, enemy: UnitId): InjectedBuff[]
  /** True ends the battle (the mode's time limit). */
  stop?(): boolean
  score(): ModeScore
}

/** A stage's mode, ready to attach to a battle (`StageBattleSetup.mode`). */
export interface StageModeSetup {
  id: string
  create(battle: Battle): StageModeInstance
}

/** What `prepare` returns. */
export interface PreparedMode {
  /** The waves the battle starts from (Pure Fiction: each wave's first field from its spawn queue). */
  waves: EnemySpec[][]
  setup: StageModeSetup
  /** The cycle limit the stage result checks against, when the mode has one. */
  cycleLimit?: number
}

/** The scenario's choices for a mode stage. */
export interface ModeOptions {
  /** The player-chosen buff (`enemies.stage_buff`), resolved against the node's list (src/modes/stageBuffs.ts). */
  buff?: StageBuffChoice
}

/** A mode module (src/modes/index.ts registers them by `mode`). */
export interface ModeModule {
  mode: StageMode
  /** Period ids whose rules this module implements (they are not "a period with no module"). */
  periods: readonly string[]
  /** Builds the battle's waves and the mode setup. `specOf` gives the plain stage spec of an enemy key (shared objects: copy to change). */
  prepare(stage: Stage, specOf: (key: string) => EnemySpec, options?: ModeOptions): PreparedMode
  /** Run-warning lines: rules modelled from a reading (info) and rules not modelled (warning). */
  notes(stage: Stage, options?: ModeOptions): { modelled: string[], notModelled: string[] }
}

/** Stars reached: the number of thresholds (lowest first) the points meet. */
export function starsFor(points: number, thresholds: readonly number[]): number {
  return thresholds.filter((t) => points >= t).length
}

/** Each node's share of the total targets: target / nodes, rounded to whole points. */
export function paceThresholds(targets: readonly number[], nodes: number): number[] {
  if (!(nodes >= 1)) throw new Error(`nodes must be at least 1, got ${nodes}`)
  return targets.map((t) => Math.round(t / nodes))
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
export { isRecord }

/** A stage block's `score_targets` (`[{ value }]`) as numbers, lowest first; an error names the stage when it has none. */
export function scoreTargets(block: unknown, stageId: string): number[] {
  const list = isRecord(block) && Array.isArray(block.score_targets) ? block.score_targets : undefined
  const values = (list ?? []).map((t) => (isRecord(t) && typeof t.value === 'number' ? t.value : NaN)).filter(Number.isFinite)
  if (values.length === 0) throw new Error(`Stage "${stageId}": no score_targets in its mode block`)
  return values.sort((a, b) => a - b)
}

/**
 * Starward Mode's targets (the user plays Starward: 3 nodes, 2026-12-05 screenshots), for the total of the 3 nodes, lowest first, and
 * the "Prismatic Star" target. Pure Fiction: ChallengeStoryTargetConfig 4001-4003 = 60,000 / 75,000 / 90,000, 4000 = 99,000 (game
 * text TextMapEN 4794824605320730644: "obtain 99,000 points to obtain the Prismatic Star"; user confirmed 99,000 in game, 2026-12-05). Apocalyptic Shadow:
 * ChallengeBossTargetConfig 5001-5003 = 6,000 / 7,800 / 9,900, 5000 = 10,200 (TextMapEN 7039255158974959772). Each node's share is
 * the same as the regular mode's (40,000 / 50,000 / 60,000 and 4,000 / 5,200 / 6,600 over 2 nodes): 1/3 of these.
 */
export const STARWARD: Readonly<Record<'pf' | 'as', { targets: readonly number[], prismatic: number }>> = {
  pf: { targets: [60000, 75000, 90000], prismatic: 99000 },
  as: { targets: [6000, 7800, 9900], prismatic: 10200 },
}
export const STARWARD_NODES = 3

/** A node's score fields at Starward pace: targets, pace thresholds, stars (0-3) and the Prismatic Star pace. */
export function starwardScore(mode: 'pf' | 'as', points: number): Pick<ModeScore, 'targets' | 'nodes' | 'paceThresholds' | 'stars' | 'prismatic'> {
  const { targets, prismatic } = STARWARD[mode]
  const pace = paceThresholds(targets, STARWARD_NODES)
  const prismaticPace = Math.round(prismatic / STARWARD_NODES)
  return {
    targets: [...targets],
    nodes: STARWARD_NODES,
    paceThresholds: pace,
    stars: starsFor(points, pace),
    prismatic: { target: prismatic, pace: prismaticPace, reached: points >= prismaticPace },
  }
}
