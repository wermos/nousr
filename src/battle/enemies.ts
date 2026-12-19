import type { PlannedTarget, SkipReason, TurnInfo, UnitId } from '../engine/events'
import type { Timeline } from '../engine/timeline'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import type { Element } from '../scenario/types'
import { ACTION_GAUGE } from '../engine/timeline'
import type { Barrier, EnemyInteraction } from '../stage/interactions'
import type { Corrosion, EnemyPhase, EnemyRank } from '../stage/stage'
import type { Party } from './party'
import { drawAllyHits, type RandomDraws } from './randomDraws'

/**
 * The enemy side: N copies of one profile, each with its own turns, each working through the
 * profile's attack pattern.
 *
 * No randomness. Where the game would pick a target at random by aggro, every standing ally takes
 * its share instead (DESIGN.md, decision 4):
 * - single: each ally is hit `share` times, where share = its aggro / the team's aggro.
 * - bounce: the same, once per hit.
 * - blast: each ally takes the main hit `share` times and the adjacent hit once for each
 *   neighbour's share (the chance that neighbour was the main target).
 * - aoe: every ally is hit once.
 *
 * Damage taken = enemy ATK x multiplier x (1 - DEF / (DEF + 200 + 10 x enemy level)) x the ally's
 * damage reductions, with no crits (DESIGN.md, decision 8).
 * Source: https://www.prydwen.gg/star-rail/guides/damage-formula
 *
 * HP (DESIGN.md, K10 and S6): every enemy has max HP from the profile and a current HP that every hit
 * lowers. With an enemy PROFILE enemies never die: current HP can go below 0 and nothing reacts to it. A profile without
 * `hp` still runs; the error comes only when something asks for an enemy's HP.
 *
 * Stages (local fork, 2026-12-04; framework/endgame/stage-sim-spec.md): with `EnemyWaves` every enemy has its own profile,
 * weaknesses and RES, dies at 0 HP (`settle`, called by the battle after every action and turn; overkill is wasted), and the
 * next wave appears when the current one is cleared. Voracity Corrosion: `Corrosion` (src/stage/stage.ts) and `takeDamage` / `settle`.
 * Fatal damage (local fork, 2026-12-05, ledger row 45): an enemy whose HP reaches 0 and that will be defeated or change phase leaves
 * the field AT ONCE ("limbo": `has` is false, it is not in `ids`, later hits of the same action cannot pick it), and `settle` then
 * defeats it or brings it back in its next phase at its old place in the line. A Voracity-Corroded enemy that will revive or re-lock,
 * and an enemy held by a barrier's HP floor, stay on the field (the game's HP lock keeps them targetable). Evidence: Silver Wolf
 * LV.999's text ("bounce onto random enemies ... When dealing fatal damage to all enemies on the field, this ability ends") and
 * recording 21.56.14.24 4:14-4:23.5 (her Enhanced Basic ATK stopped at Yabuli's phase change and went on after it).
 * Turn order in a stage: `opening`, then `pattern` repeating; `conditional` swaps an attack when the field is full; `extraActions`
 * follow at once in the same turn; a `kind: 'summon'` turn brings the spec's `summons` onto the field (at most 5 enemies).
 *
 * Choices made here that sources do not settle:
 * - Copies of the same profile start their patterns together, so they all use the AoE on the same turn.
 * - Energy from being hit is scaled by the ally's Energy Regeneration Rate.
 */
/**
 * Toughness (DESIGN.md, K7 and K7b). Every enemy has a bar of `profile.toughness` in internal units (3 x the
 * in-game bar; a Basic ATK removes 30 of them, shown as 10 in game and in Fribbels' `toughnessDmg`).
 * `reduceToughness` takes an amount already scaled by Weakness Break Efficiency. At 0 or less the enemy is
 * Weakness Broken: the bar stays at 0 and further reductions do nothing until it recovers. The bar refills
 * and the broken state ends at the start of that enemy's next turn, before it acts. Sources are on the
 * constants below.
 *
 * Toughness layers (local fork 2026-12-07, `EnemySpec.toughnessLayers`): an enemy with N layers has N bars of `profile.toughness`
 * each (the game's MonsterTemplateConfig `StanceCount`; the bar shows "xN"). Emptying a layer that is not the last puts the next one,
 * full, in its place and is no break: no delay, no break effect, no `weaknessBroken`, only `toughnessLayerDepleted`, and the Break DMG
 * of whoever reduced it: an ally attack's attacker (the battle), or the enemy itself for its own reductions (`reduceToughness` `by`,
 * `EnemySpec.ownBreak`). Only emptying the last layer is the Weakness Break. Recovery and a phase change refill every layer.
 * See `TOUGHNESS_LAYER_CARRY_OVER`.
 */

/**
 * Action delay a Weakness Break gives the broken enemy, as a share of a full gauge; not scaled by Break Effect.
 * KQM speed guide, https://hsr.keqingmains.com/misc/speed-guide/ : "25% Action Delay ... not affected by Break
 * Effect%". srsim and hsr-simulator use the same 25% (srsim `modifyGaugeAfterWeaknessBreak`; hsr-simulator
 * `av_delayed` 2500).
 */
export const BREAK_BASE_DELAY = 0.25
/**
 * The damage multiplier of an enemy that is not broken: every enemy holds `MonsterAllDamageReduce` (AllDamageReduce 0.1,
 * GlobalModifier_Common_Specific.json) until it is broken (Fribbels' `baseUniversalMulti` 0.9 / 1.0). The kernel applies it from the
 * enemy's broken flag; the battle applies it itself where the game's order differs from that flag (`Battle.weaknessBreak`).
 */
export const UNBROKEN_DMG_MULTIPLIER = 0.9
/**
 * Entanglement (Quantum break): extra delay 20% x (1 + Break Effect of the breaker). KQM speed guide (same page).
 * The Entanglement damage over time is out of scope (K7b).
 */
export const ENTANGLEMENT_DELAY = 0.2
/**
 * Imprisonment (Imaginary break): extra delay 30% x (1 + Break Effect) and a 10% SPD reduction for 1 turn that
 * Break Effect does not scale. KQM speed guide (same page); the HoYoLAB wiki table gives the same
 * (https://wiki.hoyolab.com/m/hsr/entry/1099). srsim's older code uses 20% for the delay; the current guides say 30%.
 */
export const IMPRISONMENT_DELAY = 0.3
export const IMPRISONMENT_SLOW = 0.1
/** The modifier id prefix of an enemy debuff on an ally (`EnemyAttack.allyDebuff`): `enemy-debuff:<modifier>:<enemy>`. */
export const ALLY_DEBUFF = 'enemy-debuff:'
/**
 * Freeze (Ice break): the enemy's next turn is skipped, and the turn after it starts 50% advanced. KQM speed
 * guide: "unable to act for that turn, and receives a 50% Advance Forward on its next turn". The Freeze damage
 * over time is out of scope (K7b).
 */
export const THAW_ADVANCE = 0.5
/**
 * Does a frozen enemy's skipped turn leave it Weakness Broken, with the bar refilling at the turn after?
 * hsr-simulator checks Freeze before it restores toughness and returns, so the broken state lasts through the
 * skipped turn (`engine/core/combat_engine.py`, enemy turn, steps 0 and 1). No page read says so.
 * IN-GAME CHECK: set false to refill at the skipped turn's start like any other turn.
 */
export const FREEZE_HOLDS_BREAK = true

/** Remaining toughness this close to 0 counts as 0, so a chain of float sums that should hit 0 breaks. */
export const TOUGHNESS_EPSILON = 1e-9

/**
 * Does Toughness reduction past what a layer has left carry into the next layer? The data does not say: the countdown is engine code
 * (`DamageStance` with `TriggerCountDown`, the `OnTriggerStanceCountDown` event on the attacker); the configs only show what follows a
 * countdown (the attacker's `TriggerStanceCountDown_Test` (Avatar_Common_PassiveSkill) or, for an enemy, `TriggerStanceCountDown_Monster`
 * (Monster_Common_PassiveSkill_StanceBreak_Action): while the target still has a layer, GlobalTaskListTemplate
 * `StanceCountDown_<element>` deals the attacker's Break DMG). YES, settled by measurement (framework ledger 89, TL1): the excess
 * goes into the next layer, so one big reduction can empty several layers (each its Break DMG) and break; 10 layer changes in the J3
 * and Phainon MoC 12 node 3 recordings showed the excess, none against, for ally attacks and the Judge's own reductions alike (first
 * chosen on the two Judge anchors, ledger 84). `false` is the other reading (one layer per reduction).
 */
export const TOUGHNESS_LAYER_CARRY_OVER = true

/**
 * How a stage picks the primary target (the enemy single-target and blast attacks aim at, `Battle.primary`; local fork,
 * framework/endgame/stage-sim-spec.md). The choice is STICKY: it is made when needed (the wave starts, or the previous primary is
 * defeated) and kept until that enemy is defeated, the way a player keeps a target selected.
 * - 'middle': the middle enemy of a fixed line (enemy profiles, K3). Enemies never die there, so it never changes.
 * - 'highest-hp' (stage default): the highest rank first (boss, elite, minion), then the highest current HP, then standing order.
 * - 'lowest-hp-first': the lowest current HP, then standing order.
 * - 'lowest-max-hp-first': the lowest Max HP, then the lowest current HP, then standing order (clear the adds first).
 * - 'lowest-toughness-first' (local fork 2026-12-18, framework job as-n2-calib round 2; DESIGN.md "Survival-aware play"): the enemy
 *   closest to a Weakness Break, by the Toughness left (internal units) among those whose Toughness can be reduced now (not broken, no
 *   Toughness Protection, no barrier), then standing order. For a policy rule the Toughness left is divided by the chance that the
 *   enemy is weak to the acting character's Type (`Battle.weaknessChance`; 0 counts as not breakable). With nothing breakable it
 *   picks as 'highest-hp'.
 * A policy rule may override it for one action (`Rule.enemyTarget`: a strategy, evaluated fresh, or an enemy; `Enemies.choose`,
 * `setPrimaryOverride`).
 */
export type Targeting = 'middle' | TargetStrategy
/** The stage targeting strategies (scenario `enemies.targeting`, a policy rule's `enemy_target`). */
export type TargetStrategy = 'highest-hp' | 'lowest-hp-first' | 'lowest-max-hp-first' | 'lowest-toughness-first'
export const TARGET_STRATEGIES: readonly TargetStrategy[] = ['highest-hp', 'lowest-hp-first', 'lowest-max-hp-first', 'lowest-toughness-first']

/** `EnemySpec.ownBreak`: the enemy's own Break DMG for a layer its own Toughness reduction empties. */
export interface OwnBreak {
  element: Element
  multiplier: number
  baseDamage: number
}

/** One enemy as a stage places it: its own profile, weaknesses, RES and behaviours. */
export interface EnemySpec {
  profile: EnemyProfile
  /** For people and the result: the stage file's enemy key, or the profile id. */
  name: string
  /** Elements it is weak to. Left out (enemy profiles), the battle's `weaknesses` setting decides. */
  weaknesses?: readonly Element[]
  /**
   * Toughness layers, each a full bar of `profile.toughness` (the game's MonsterTemplateConfig `StanceCount`, the "xN" on the bar).
   * Only emptying the last layer is a Weakness Break; see the Toughness notes above. Left out: 1.
   */
  toughnessLayers?: number
  /**
   * The Break DMG this enemy deals when a Toughness reduction of its own (the game's `DamageStance` with `TriggerCountDown`, attacker
   * itself: the Judge's 180 per Pheasant defeated, its Teethgrind / Saw on a Shield) empties a layer that is not the last: the
   * countdown event goes to the attacker, here the enemy, whose `TriggerStanceCountDown_Monster` (Monster_Common_PassiveSkill_StanceBreak_Action)
   * runs GlobalTaskListTemplate `StanceCountDown_<its StanceType>`. `element`: MonsterTemplateConfig StanceType; `multiplier`: that
   * template's element factor; `baseDamage`: AvatarBreakDamage at the enemy's level (`own_break` in the stage file). See
   * `Enemies.reduceToughness` (`by`).
   */
  ownBreak?: OwnBreak
  /** DMG RES per element when not weak to it; elements left out use `profile.res`. */
  res?: Partial<Record<Element, number>>
  /** Effect RES as a fraction for the kernel; left out, the kernel's default. */
  effectRes?: number
  rank?: EnemyRank
  /** Voracity Corrosion (src/stage/stage.ts `Corrosion`). For a summon with `voracityPattern`, only the summons the pattern picks. */
  corrosion?: Corrosion
  /** More than 1: a multi-phase enemy (Voracity's revive uses `reviveMultiPhase`). Its phase changes run when `phases` is set. */
  maxPhase?: number
  /**
   * The phases of a multi-phase enemy, phase 1 first (src/stage/stage.ts `EnemyPhase`, decoded from game data). At 0 HP before its
   * last phase it does not die: after the action, it enters the next phase (`Enemies.settle`): Max HP = profile HP x the phase's
   * `hpRatio`, full HP, a full and unbroken bar (the listed toughness x the phase's `stanceRatio`), then what the phase's `enter` says (gauge, dispel, summons killed, actions); its
   * turns follow the phase's `opening` and `pattern` from the start. Voracity Corrosion works in the last phase only.
   */
  phases?: readonly EnemyPhase[]
  /** Actions used once before `profile.pattern` repeats. */
  opening?: readonly EnemyAttack[]
  /** After the attack with this id the enemy acts again at once, in the same turn. */
  extraActions?: Readonly<Record<string, readonly EnemyAttack[]>>
  /**
   * After the attack with this id the enemy takes this many more actions at once, in the same turn, each the NEXT action of its own
   * order (a lock-on's attack first, then its pattern), so the pattern advances (the game's OneMore / OneMoreCount; local fork
   * 2026-12-05). An action taken this way may give more.
   */
  extraTurns?: Readonly<Record<string, ExtraTurns>>
  /**
   * Using the attack with this id locks on (`LockOn`): its next actions are `attacks`, in order, before its pattern goes on; while
   * the lock-on lasts its SPD is up by `spdPct`. A Weakness Break or a phase change ends it (the attacks left are not used).
   */
  lockOn?: Readonly<Record<string, LockOn>>
  /**
   * The attack with this id, on an ally holding a Shield, costs this enemy this much Toughness (internal units) instead, never
   * below 1 (Hemotort Teethgrind / Saw: "If the target has Shield, reduce this unit's Toughness instead"). In expected value: times
   * the share of the attack's main hits that land on shielded allies. The DMG is still dealt. The reduction is the enemy's own
   * (`DamageStance` with `TriggerCountDown`, MMonster_W4_Serpent_01_Passive OnModifierAdd of `_Passive_StanceDamage`): it crosses
   * layers like any other (carry-over), each layer emptied deals its `ownBreak`, and "not below 1" holds on the last layer only (no
   * Weakness Break). Measured: framework ledger 89, docs/in-game-checks.md TL3.
   */
  shieldToughness?: Readonly<Record<string, number>>
  /** States its kind shares, by key (`SharedState`). */
  sharedStates?: Readonly<Record<string, SharedState>>
  /** An extra action every turn, after its own (the game's OneMorePerTurn with an "if OneMore" decision: the Guide's Skill01). */
  perTurn?: EnemyAttack
  /**
   * A holder of the game's OneMorePerTurn (local fork 2026-12-07, framework ledger 74; decoded by tools/gamedata/stages/extra-actions.mjs):
   * from phase `fromPhase` (default 1) every turn has `extra` more actions, each the NEXT of its own order, and after an attack with
   * `extraTurns` n the turn has max(the extra actions left, n) more. An attack in `endsTurn` ends the turn's extra actions; one in
   * `stops` ends them and the extra actions of later turns, until an attack in `restarts` (from its next turn).
   */
  oneMorePerTurn?: OneMorePerTurn
  /**
   * Locks on to an ally under Strong Reverberation (local fork 2026-12-13, job pf-cc; the Spectral Envoy's Soul Warrant,
   * `MMonster_W2_Valkyrie02_00_RemoveOneMore`): see `Enemies.allyStronglyReverberated`. While locked it holds no OneMorePerTurn;
   * its next action is `held` on that ally if the ally still holds Strong Reverberation, else `else` (no `held`: its AI never uses
   * the attack, so the lock lasts until it is Weakness Broken).
   */
  strongReverberationLock?: { held?: EnemyAttack, else?: EnemyAttack }
  /** Attack id to the attack used instead when fewer than `fieldBelow` enemies is not true. */
  conditional?: Readonly<Record<string, { else: EnemyAttack, fieldBelow: number }>>
  /** What a `kind: 'summon'` attack brings: each spec `count` times, while the field has room (5). */
  summons?: readonly { spec: EnemySpec, count: number }[]
  /** For a summoned kind: which summons carry `corrosion`, 1 / 0 per summon of this kind in order, repeating. */
  voracityPattern?: readonly number[]
  /**
   * Its first turn after this many full action gauges when it appears (MonsterTemplateConfig InitialDelayRatio; datamine audit B7):
   * at a wave's start, a respawn, a summon without its own delay. Left out: 1 (a full gauge, as every unit).
   */
  initialDelay?: number
  /**
   * For a multi-phase enemy WITHOUT `phases` (an older stage file): at 0 HP before its last phase it enters the next phase at its
   * listed Max HP and a full, unbroken toughness bar, keeping its turn pattern (Apocalyptic Shadow bosses set it,
   * src/modes/apocalypticShadow.ts). With `phases` the phases decide and this is not read. Left out with no `phases`, a multi-phase
   * enemy fights its whole life on its listed HP, as before.
   */
  phaseRefill?: boolean
  /**
   * Enemy-side mechanics decoded from game data (src/stage/interactions.ts). `Enemies` runs the barrier and HP loss; the battle's
   * `EnemyMechanics` (src/battle/enemyMechanics.ts) runs the rest. Left out: none (an enemy profile never has any).
   */
  interactions?: readonly EnemyInteraction[]
}

/**
 * A lock-on (`EnemySpec.lockOn`): the attacks it brings, in order, and its SPD up while it lasts (a fraction). It decides ONE action
 * per turn: the action right after the one that started it, then the first action of each later turn; other actions of a turn follow
 * the pattern (the Judge's Charge01 sets AttackFlag at its OnCreate and OnListenTurnBegin only, and each lock-on attack clears it).
 */
export interface LockOn {
  attacks: readonly EnemyAttack[]
  spdPct: number
}

/**
 * A state an enemy kind shares (`EnemySpec.sharedStates`; local fork 2026-12-08, stage `shared_state`): using `enteredBy` puts every
 * enemy on the field of the same kind (the same stage key) that lacks it and is neither Weakness Broken nor Frozen into the state,
 * until it is Weakness Broken (`endsOnBreak`);
 * nothing else ends it. Its AI reads it with a "holds=<state>?a:b" branch step. `assist`: the holder's `attack` deals `multiplier` x
 * ATK more to its target for every OTHER holder on the field that can act (not Weakness Broken, not Frozen), at most `max` of them,
 * each such hit giving the ally `energyRatio` x the attack's Energy. Hemotort Resonance (Monster_W4_Turkey_00_Ability.json:
 * Skill02_Phase02 adds MMonster_W4_Turkey_00_Skill02_Power to every Pheasant lacking it, OnBeingBreak RemoveSelfModifier;
 * Skill01_Phase02: every other Pheasant with Power and without STAT_CTRL / DisableAction / Break assists, up to 4, each assist one
 * more hit of Skill01[1], SPHitRatio 0.4).
 */
export interface SharedState {
  name: string
  enteredBy: string
  endsOnBreak: boolean
  assist?: { attack: string, multiplier: number, max: number, energyRatio: number }
}

/** Where an enemy attack's crowd control on allies goes (`Enemies.setAllyCcSink`). */
export interface AllyCcSink {
  hit: (ally: UnitId, enemy: UnitId, attack: EnemyAttack, hits: number) => void
  done: (enemy: UnitId, attack: EnemyAttack, hits: ReadonlyMap<UnitId, number>) => void
}

/** A OneMorePerTurn holder's extra actions every turn (`EnemySpec.oneMorePerTurn`). */
export interface OneMorePerTurn {
  extra: number
  fromPhase?: number
  endsTurn?: readonly string[]
  stops?: readonly string[]
  restarts?: readonly string[]
}

/** The timeline modifier id of a lock-on's SPD up. */
export const LOCK_ON_SPD = 'enemy-lock-on-spd'

/** An enemy DoT on an ally (`EnemyAttack.dot`): the chance the ally holds it (expected value) and what it deals. */
interface AllyDot {
  chance: number
  multiplier: number
  hpScale: number
  atk: number
  enemy: UnitId
  /** A layered DoT (`dot.layers`): its expected layers (the DMG multiple instead of `chance`) and the ally turns it has left. */
  layers?: number
  turnsLeft?: number
}

/** A barrier standing on an enemy (`Barrier`): what is left of it, its size, and the share its timer took when it finished it. */
interface BarrierRun {
  def: Barrier
  /** Crossed the threshold in the current action: the barrier comes after it. */
  pending: boolean
  /** Up: what is left and the size. */
  left?: number
  size?: number
  /** Gone (this phase): the floor no longer holds. */
  done: boolean
}

/**
 * A game mode's hook into a stage's waves (Pure Fiction's respawning queues, src/modes/pureFiction.ts). `afterSettle` runs inside
 * `Enemies.settle`, after the deaths of one pass are resolved and before the "wave cleared" check; it may spawn (`reinforce`),
 * defeat (`forceDefeat`) or damage (`takeDamage`) enemies, and returns true when it did, so `settle` resolves again.
 */
export interface WaveController {
  afterSettle(): boolean
}

/** A stage's enemies (`Enemies` in stage mode): waves of `EnemySpec`s, in battle order, and the targeting rule. */
export interface EnemyWaves {
  waves: readonly (readonly EnemySpec[])[]
  targeting: TargetStrategy
}

/** What an enemy with nothing to use in its phase does on a turn it gets anyway: nothing. */
const IDLE: EnemyAttack = { id: 'idle', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0 }

/** The unit whose hit took an enemy to 0 HP: a character, or a character's memosprite (its MEMO_* hits). */
export interface Killer {
  unit: UnitId
  memosprite: boolean
}

/**
 * HP left at or below this share of Max HP (at least of 1 HP) after a hit counts as 0. Game HP is a whole number; the engine's
 * expected values are not, and a bounce shared out exactly up to an enemy's HP (`shareBounces`) can stop ~1e-16 short (seen at HP 1,
 * 10 and 100), which kept the enemy on the field until the next hit. 1e-9 x Max HP is under 1 HP for any enemy below 1e9 HP.
 */
export const HP_ROUNDING = 1e-9

/** At most this many enemies stand on the field; a summon past it does not happen. */
export const MAX_FIELD = 5
/**
 * What a skill gives in `EnemySpec.extraTurns`: a count, or (a OneMorePerTurn holder's skill that branches on "holds OneMore": review
 * EA-2, the Judge's Glower) `first` when the action holds `OneMore`, `other` when not, and `holdsAfter`: how many of the actions after it
 * then hold `OneMore` (a `OneMore` it adds with a LifeTime), per branch. Decoded by tools/gamedata/stages/extra-actions.mjs.
 */
export type ExtraTurns = number | { readonly first: number, readonly other: number, readonly holdsAfter?: { readonly first: number, readonly other: number } }

/** At most this many actions in one enemy turn (`extraTurns`): a guard against stage data that would never end a turn. */
const MAX_ACTIONS_PER_TURN = 8

const RANK_ORDER: Record<EnemyRank, number> = { boss: 2, elite: 1, minion: 0 }

/** What a stage run reports per enemy. */
export interface EnemyReport {
  id: UnitId
  name: string
  wave: number
  /** Max HP at the end (a revived corroded enemy: its shrunken Max HP). */
  maxHp: number
  /** HP left, 0 when defeated. */
  hp: number
  defeatedAt?: number
  /** Voracity Corrosion: the AV it first revived at. */
  revivedAt?: number
  /** Voracity Corrosion: how many times it was healed back up by a re-lock after its revive. */
  relocks?: number
  /** Set for a summoned enemy: who summoned it. */
  summoner?: UnitId
  /** Set for a multi-phase enemy that reached a later phase: the phase it ended in. */
  phase?: number
}

interface EnemyState {
  spec: EnemySpec
  /** From 1. */
  wave: number
  /** Max HP; after a Voracity revive, the revived Max HP (suppression not taken off: see `suppressed`). */
  maxHp: number | undefined
  /** On the field and not defeated. */
  alive: boolean
  /** Its Voracity Corrosion, when this enemy carries it (a summon only when its `voracityPattern` picks it). */
  corrosion?: Corrosion
  revivedAt?: number
  /** Voracity: Max HP suppressed ("dirty") since the revive. */
  suppressed: number
  relocks: number
  defeatedAt?: number
  summoner?: UnitId
  /** From 1; advances for an enemy with `phases` (or `phaseRefill`). */
  phase: number
  /** Fatal damage taken, waiting for `settle` (defeat or next phase): off the field, not targetable. */
  limbo?: boolean
  /** Place in the line (spawn order, or between its summoner's neighbours for a summon placed before / after it). */
  order: number
  /** A linked summon in its summoner's HP shared group (`LinkedSummons.sharedHp`): hits on it take the summoner's HP. */
  sharesHpWith?: UnitId
  /** Who dealt the hit that last took its HP from above 0 to 0 or below (the kill credit, `enemyDefeated.killer`). */
  killer?: Killer
}

/**
 * Max HP per phase, phase 1 first: profile HP x each phase's `hpRatio` (`EnemySpec.phases`); for a `phaseRefill` enemy without
 * phases, the listed HP `maxPhase` times; otherwise the listed HP once. A mode that scores HP over every phase reads it.
 */
export function phaseMaxHps(spec: EnemySpec): number[] {
  const hp = spec.profile.hp ?? 0
  if (spec.phases !== undefined && spec.phases.length > 0) return spec.phases.map((p) => hp * p.hpRatio)
  if (spec.phaseRefill === true) return Array.from({ length: Math.max(1, spec.maxPhase ?? 1) }, () => hp)
  return [hp]
}

export class Enemies {
  /**
   * The enemies on the field, in standing order: for an enemy profile the fixed N copies; for a stage the current wave's enemies
   * that are not defeated. The SAME array is updated in place when an enemy is defeated or a wave starts, so a reference a kit
   * keeps follows the field; read it again rather than copying it when you need it later.
   */
  readonly ids: readonly UnitId[]
  /** The first enemy's profile. For an enemy profile run every enemy has it; read `profileOf` for a given enemy. */
  readonly profile: EnemyProfile
  /** True for a stage: enemies die at 0 HP and waves follow (`EnemyWaves`). False for an enemy profile (S6: they never die). */
  readonly mortal: boolean
  private readonly field: UnitId[] = []
  private readonly states = new Map<UnitId, EnemyState>()
  private readonly toughnessLeft = new Map<UnitId, number>()
  /** Toughness layers left per enemy, the one being reduced included (the bar's "xN"); 0 while Weakness Broken. */
  private readonly layersLeft = new Map<UnitId, number>()
  private readonly broken = new Set<UnitId>()
  private readonly frozen = new Set<UnitId>()
  /** Enemies whose next turn is skipped for a reason other than Freeze, with that reason (no thaw advance). */
  private readonly skipping = new Map<UnitId, Exclude<SkipReason, 'frozen'>>()
  /** Rules that may keep a broken enemy broken when its turn comes (`addRecoveryHold`). */
  private readonly recoveryHolds: Array<(enemy: UnitId) => number | undefined> = []
  /** Enemies a recovery hold kept broken at this turn's start, with the gauge (share of a full one) their next turn comes after. */
  private readonly held = new Map<UnitId, number>()
  private readonly turnsTaken = new Map<UnitId, number>()
  private readonly forcedTargets = new Map<UnitId, UnitId>()
  /** Per enemy: an ally its single-target / blast choices avoid while another stands (`setAvoidedTarget`). */
  private readonly avoidedTargets = new Map<UnitId, UnitId>()
  /** Enemies alive but off the line for now (`setOffLine`): no ally can select or hit them; they keep their turns. */
  private readonly offLine = new Set<UnitId>()
  /** Current HP per enemy. Empty when the profile has no HP. May go below 0 (never, once settled, for a stage). */
  private readonly currentHp = new Map<UnitId, number>()
  private readonly targeting: Targeting
  private readonly waves: readonly (readonly EnemySpec[])[]
  private waveIndex = 0
  private spawned = 0
  private primaryId: UnitId | undefined
  /** Summons made so far per spec name (`voracityPattern`). */
  private readonly summonedOfKind = new Map<string, number>()
  private override: UnitId | undefined
  /** Damage that landed on an enemy already at 0 HP or below (overkill), per enemy. */
  private readonly wastedDamage = new Map<UnitId, number>()
  private readonly waveClears: { wave: number, at: number, cycle: number }[] = []
  private clearedAt: { at: number, cycle: number } | undefined
  private controller: WaveController | undefined
  /** Enemies' own Shields (`setShield`): what is left. */
  private readonly shields = new Map<UnitId, number>()
  /** Per enemy with a `barrier` interaction in its current phase: the barrier's state. */
  private readonly barriers = new Map<UnitId, BarrierRun>()
  /** Enemies whose Toughness cannot be reduced now (Toughness Protection, `ChargeState`), unless forced. */
  private readonly toughnessProtected = new Set<UnitId>()
  /** Run at the start of every `settle` (after an action or turn): what enemy mechanics do "after the action". */
  private readonly settleHooks: (() => void)[] = []
  /** Per enemy with a lock-on in progress (`EnemySpec.lockOn`): the attacks it still has to use. */
  private readonly lockQueue = new Map<UnitId, EnemyAttack[]>()
  /** Per enemy: the keys of the shared states it holds (`SharedState`). */
  private readonly sharedHeld = new Map<UnitId, Set<string>>()
  /** Enemies that used a lock-on attack in the turn in progress (one per turn: see `LockOn`). */
  private readonly lockUsed = new Set<UnitId>()
  /** OneMorePerTurn holders whose `stops` attack ended their extra actions (until a `restarts` attack). */
  private readonly oneMoreStopped = new Set<UnitId>()
  /** OneMorePerTurn a mechanic gives (`grantOneMorePerTurn`), over the enemy's own. */
  private readonly oneMoreGrants = new Map<UnitId, OneMorePerTurn>()
  /** Enemy DoTs on allies, per ally and DoT key (`EnemyAttack.dot`). */
  private readonly allyDots = new Map<UnitId, Map<string, AllyDot>>()
  /** Per enemy: a turn order set by a mechanic (`setRotation`, a `tally-state`), used instead of its phase's or spec's. */
  private readonly rotations = new Map<UnitId, { opening: readonly EnemyAttack[], pattern: readonly EnemyAttack[] }>()
  /** Whether an enemy is in its charge state (`maxHpRatioInState`); set by `EnemyMechanics`. Default: never. */
  private inState: (enemy: UnitId) => boolean = () => false

  /**
   * Adds `count` copies of `profile` to the timeline (an enemy profile run), or with `stage` the stage's first wave (then
   * `profile` and `count` are not used for the field). Create this after the allies so allies win AV ties.
   */
  constructor(
    private readonly timeline: Timeline,
    private readonly party: Party,
    profile: EnemyProfile,
    count: number,
    stage?: EnemyWaves,
  ) {
    this.ids = this.field
    if (stage === undefined) {
      if (!Number.isInteger(count) || count < 1) throw new Error(`Enemy count must be a positive whole number, got ${count}`)
      this.mortal = false
      this.targeting = 'middle'
      this.profile = profile
      this.waves = [Array.from({ length: count }, () => ({ profile, name: profile.id }))]
    } else {
      if (stage.waves.length === 0 || stage.waves.some((w) => w.length === 0)) throw new Error('A stage needs at least one wave, each with at least one enemy')
      if (stage.waves.some((w) => w.some((e) => e.profile.hp === undefined))) throw new Error('Every stage enemy needs an HP')
      this.mortal = true
      this.targeting = stage.targeting
      this.waves = stage.waves
      this.profile = stage.waves[0]![0]!.profile
    }
    this.spawnWave(0)
    // The bar refills when the enemy's turn starts, before it acts.
    timeline.bus.on('turnStart', (turn) => {
      if (this.has(turn.unit)) {
        this.recover(turn.unit, true)
        // A new turn: its lock-on (if any) decides its first action again.
        this.lockUsed.delete(turn.unit)
      }
      else if (this.allyDots.has(turn.unit)) this.tickDots(turn.unit)
    })
    // A Weakness Break ends a lock-on (the Judge's MMonster_W4_Serpent_01_Charge01: OnBeingBreak RemoveSelfModifier).
    timeline.bus.on('weaknessBroken', ({ enemy }) => {
      if (this.lockQueue.has(enemy)) this.endLock(enemy)
      // A Strong Reverberation lock ends too, and its OneMorePerTurn comes back (RemoveOneMore OnBeingBreak).
      if (this.ccLocks.delete(enemy)) this.oneMoreStopped.delete(enemy)
      // A shared state that ends on a break (Hemotort Resonance: OnBeingBreak RemoveSelfModifier).
      const held = this.sharedHeld.get(enemy)
      if (held !== undefined) for (const k of [...held]) if (this.specOf(enemy).sharedStates?.[k]?.endsOnBreak === true) held.delete(k)
    })
    // An enemy debuff on an ally ends (its turns ran out, a dispel, the ally left): its DEF / DMG taken back (`debuffAlly`).
    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (!modifier.id.startsWith(ALLY_DEBUFF) || !this.party.has(modifier.target)) return
      this.party.setDefReduction(modifier.target, modifier.id, undefined)
      this.party.setDamageReduction(modifier.target, modifier.id, undefined)
    })
  }

  /** `EnemyMechanics` tells which enemies are in their charge state (for `EnemyAttack.maxHpRatioInState`). */
  /** Multiplier of an enemy's own DMG dealt (1 + its "DMG dealt" boosts), from the stage's enemy mechanics. */
  private outgoing: ((enemy: UnitId) => number) | undefined
  setOutgoingProbe(probe: (enemy: UnitId) => number): void {
    this.outgoing = probe
  }

  /** Where an enemy attack's Punchline for the team goes (`EnemyAttack.punchline`; the battle sets it to the Elation pool). */
  private punchlineSink: ((n: number, enemy: UnitId) => void) | undefined
  /** The Monte Carlo option's generator when enemy targets of allies are drawn (`drawAllyTargets`); undefined: expected value. */
  private allyDraws: RandomDraws | undefined

  /**
   * Draw which ally each enemy attack lands on (by aggro, `drawAllyHits`) instead of giving every ally its share (local fork 2026-12-10,
   * `BattleSetup.random.allyTargets`; DESIGN.md "Crits and enemy targets drawn"). Downs, energy from hits and on-hit triggers then
   * follow the drawn ally. Set once, by the battle, before it runs.
   */
  drawAllyTargets(draws: RandomDraws): void {
    this.allyDraws = draws
  }
  setPunchlineSink(sink: (n: number, enemy: UnitId) => void): void {
    this.punchlineSink = sink
  }

  /**
   * Where an attack's Imprisonment of an ally goes (`EnemyAttack.allyImprison`): `hits` is how many of its hits landed on that ally
   * (a whole number when the enemy targets are drawn, its expected share otherwise). The battle sets it only in the Monte Carlo option
   * with `random.allyCc`; unset, nothing happens (the expected-value run leaves the Imprisonment out).
   */
  private imprisonSink: ((ally: UnitId, enemy: UnitId, imprison: NonNullable<EnemyAttack['allyImprison']>, hits: number) => void) | undefined
  setImprisonSink(sink: (ally: UnitId, enemy: UnitId, imprison: NonNullable<EnemyAttack['allyImprison']>, hits: number) => void): void {
    this.imprisonSink = sink
  }

  /**
   * Enemy crowd control on allies other than Imprisonment (local fork 2026-12-13, job pf-cc; DESIGN.md "Ally crowd control"): `hit`
   * for every ally an attack hits (after its damage), `done` once after all of them with the hits per ally. Set by the battle only in
   * the Monte Carlo option with `random.allyCc`; unset, nothing happens.
   */
  private allyCcSink: AllyCcSink | undefined
  setAllyCcSink(sink: AllyCcSink): void {
    this.allyCcSink = sink
  }

  /** Per enemy with `strongReverberationLock`: the ally it is locked on to (`allyStronglyReverberated`). */
  private readonly ccLocks = new Map<UnitId, UnitId>()
  /** The enemy whose own turn is in progress, if any (an enemy does not lock on during its own turn: ByIsTurnActionEntity). */
  private actingEnemy: UnitId | undefined
  /** The enemy that just used its lock's attack (`takeAction`), for the turn loop. */
  private ccLockSpent: UnitId | undefined

  /**
   * An ally just got Strong Reverberation (MCommon_Shake). Every enemy with `strongReverberationLock` that is not locked yet, not in
   * its own turn, not Weakness Broken and not Frozen locks on to a random ally holding it (`MMonster_W2_Valkyrie02_00_RemoveOneMore`
   * OnListenModifierAdd -> TurnInsertAbility Skill04_Insert; the game prefers allies whose ActionDelay is above a value: not modelled).
   * At the end of such an enemy's own turn the same happens if an ally holds it (OnPhase2). `shaken` lists the allies holding it now;
   * `pick` draws an index below n.
   */
  allyStronglyReverberated(shaken: readonly UnitId[], pick: (n: number) => number): void {
    for (const enemy of this.field) this.tryCcLock(enemy, shaken, pick)
  }

  private tryCcLock(enemy: UnitId, shaken: readonly UnitId[], pick: (n: number) => number): void {
    if (shaken.length === 0 || this.specOf(enemy).strongReverberationLock === undefined || this.ccLocks.has(enemy)) return
    if (this.actingEnemy === enemy || this.isBroken(enemy) || this.isFrozen(enemy)) return
    this.ccLocks.set(enemy, shaken[shaken.length === 1 ? 0 : pick(shaken.length)]!)
  }

  /** The ally `enemy` is locked on to (`strongReverberationLock`), if any. */
  ccLockOf(enemy: UnitId): UnitId | undefined {
    return this.ccLocks.get(enemy)
  }

  /** The battle's view of the allies holding Strong Reverberation and its draw, for the lock at an enemy's turn end. */
  private ccLockQuery: { shaken: () => UnitId[], pick: (n: number) => number, holds: (ally: UnitId) => boolean } | undefined
  setCcLockQuery(q: { shaken: () => UnitId[], pick: (n: number) => number, holds: (ally: UnitId) => boolean }): void {
    this.ccLockQuery = q
  }

  /** Asked at each enemy turn's start: true = it leaves the field now (forced) instead of acting (`LeavesOnTurn`). */
  private leaveProbe: ((enemy: UnitId) => boolean) | undefined
  /** Rules that keep an enemy from acting outside its own turn (`addActionBlock`). */
  private readonly actionBlocks: ((enemy: UnitId) => boolean)[] = []

  /**
   * A rule that keeps an enemy from acting OUTSIDE its own turn while it returns true (the game's `DisableAction` from a state that ends
   * at the enemy's turn start: Anaxa's Sublimation on an enemy with Control RES 0). Out-of-turn actions (`useAttack`: a counter, an
   * inserted skill) ask `canActOutOfTurn`; the enemy's own turns are not affected.
   */
  addActionBlock(rule: (enemy: UnitId) => boolean): void {
    this.actionBlocks.push(rule)
  }

  /** Whether the enemy can act outside its turn now: on the field and no `addActionBlock` rule blocks it. */
  canActOutOfTurn(enemy: UnitId): boolean {
    return this.has(enemy) && !this.actionBlocks.some((rule) => rule(enemy))
  }
  setLeaveProbe(probe: (enemy: UnitId) => boolean): void {
    this.leaveProbe = probe
  }

  setStateProbe(probe: (enemy: UnitId) => boolean): void {
    this.inState = probe
  }

  /**
   * Asked for an enemy's per-turn extra action (`EnemySpec.perTurn`) as it comes: another of its attacks, null for none this turn,
   * undefined for its own (`ChargeStateAi`: the Guide's Fragrance of Death).
   */
  private perTurnProbe: ((enemy: UnitId) => EnemyAttack | null | undefined) | undefined
  setPerTurnProbe(probe: (enemy: UnitId) => EnemyAttack | null | undefined): void {
    this.perTurnProbe = probe
  }

  /** Attacks a mechanic set as an enemy's next action (`setNextAttack`). */
  private readonly nextSet = new Map<UnitId, EnemyAttack>()

  /**
   * A mechanic sets the enemy's next action to one of its attacks (the game's AIFlag set by a passive: the Corroded Axe's Bitter
   * Fracture, src/battle/revengeAction.ts); undefined clears it. Used once, its own order does not move. Returns whether it is set.
   */
  setNextAttack(enemy: UnitId, attackId: string | undefined): boolean {
    if (attackId === undefined) return this.nextSet.delete(enemy)
    const attack = this.has(enemy) ? this.profileOf(enemy).attacks.find((a) => a.id === attackId) : undefined
    if (attack === undefined) return false
    this.nextSet.set(enemy, attack)
    return true
  }

  /** The attacks a lock-on still has to use (empty: none in progress). */
  lockedAttacks(enemy: UnitId): readonly EnemyAttack[] {
    return this.lockQueue.get(enemy) ?? []
  }

  private endLock(enemy: UnitId): void {
    this.lockQueue.delete(enemy)
    this.timeline.modifiers.remove(enemy, LOCK_ON_SPD)
  }

  /** An ally's turn starts: each enemy DoT on it deals its expected DMG. */
  private tickDots(ally: UnitId): void {
    const dots = this.allyDots.get(ally)
    if (dots === undefined || !this.party.has(ally) || this.party.get(ally).downed) return
    for (const dot of dots.values()) {
      const damage = this.dotTick(ally, dot)
      // A DoT is not a hit: no `allyHit`, so nothing that reacts to being attacked sees it.
      if (damage > 0) this.party.takeDamage(ally, damage, dot.enemy)
      if (!this.party.has(ally) || this.party.get(ally).downed) return
    }
    // A layered DoT's time (its LifeTime counts the holder's turns): gone after its last tick.
    for (const [key, dot] of [...dots]) {
      if (dot.turnsLeft === undefined) continue
      dot.turnsLeft -= 1
      if (dot.turnsLeft <= 0) dots.delete(key)
    }
  }

  /**
   * Additional DMG from `enemy` to `ally` outside an attack (local fork 2026-12-13, job pf-cc: a Freeze's tick at the frozen turn's
   * start, AttackType Pursued): `multiplier` x the enemy's ATK, through the ally's DEF, its DMG taken and the enemy's DMG dealt, as an
   * attack's damage. Not a hit (no `allyHit`). An enemy that has left keeps its numbers (the game snapshots the caster).
   */
  allyAdditionalDamage(ally: UnitId, enemy: UnitId, multiplier: number, maxHpRatio = 0): void {
    if (!this.party.has(ally) || this.party.get(ally).downed || !(multiplier > 0 || maxHpRatio > 0)) return
    const known = this.known(enemy)
    const atk = (known ? this.profileOf(enemy) : this.profile).atk
    const damage = (atk * multiplier + this.party.get(ally).maxHp * maxHpRatio) * this.defMultiplier(ally, known ? enemy : undefined) * this.party.damageTakenMultiplier(ally) * (known ? (this.outgoing?.(enemy) ?? 1) : 1)
    if (damage > 0) this.party.takeDamage(ally, damage, enemy)
  }

  /** "afflicted?a:b" branch steps (job pf-cc): whether an ally holds Happiness or is a Puppet (src/battle/happiness.ts). */
  private afflictedProbe: (() => boolean) | undefined
  setAfflictedProbe(probe: () => boolean): void {
    this.afflictedProbe = probe
  }

  /** Heals `enemy` by `amount`, up to its Max HP (Siphon Woe). */
  heal(enemy: UnitId, amount: number): void {
    const hp = this.currentHp.get(enemy)
    if (hp === undefined || !(amount > 0) || !this.state(enemy).alive || hp <= 0) return
    this.currentHp.set(enemy, Math.min(this.maxHp(enemy), hp + amount))
  }

  private spawnWave(index: number): void {
    this.waveIndex = index
    const added = this.waves[index]!.map((spec) => this.spawn(spec))
    if (index > 0) this.timeline.bus.emit('waveStarted', { wave: index + 1, enemies: added, at: this.timeline.now })
  }

  /**
   * Puts one enemy on the field with a full gauge: at the end of the line, or with `place` just before or after its summoner (a
   * linked summon, `LinkedSummons`).
   */
  private spawn(
    spec: EnemySpec, summoner?: UnitId, place?: 'before' | 'after', sharesHp = false, gauge = spec.initialDelay ?? 1, hpRatio = 1,
    slot?: { order: number, at: number },
  ): UnitId {
    const id = `enemy${++this.spawned}`
    let corrosion = spec.corrosion
    if (corrosion !== undefined && summoner !== undefined && spec.voracityPattern !== undefined && spec.voracityPattern.length > 0) {
      const n = this.summonedOfKind.get(spec.name) ?? 0
      this.summonedOfKind.set(spec.name, n + 1)
      if (spec.voracityPattern[n % spec.voracityPattern.length] !== 1) corrosion = undefined
    }
    const firstPhase = spec.phases?.[0]
    const maxHp = spec.profile.hp === undefined ? undefined : spec.profile.hp * (firstPhase?.hpRatio ?? 1) * hpRatio
    // Its place in the line: a summon placed before / after its summoner goes between the summoner and its neighbour.
    let order = this.spawned
    let at = this.field.length
    if (summoner !== undefined && place !== undefined && this.field.includes(summoner)) {
      const i = this.field.indexOf(summoner)
      const own = this.state(summoner).order
      const neighbour = this.field[place === 'before' ? i - 1 : i + 1]
      const other = neighbour === undefined ? own + (place === 'before' ? -1 : 1) : this.state(neighbour).order
      order = (own + other) / 2
      at = place === 'before' ? i : i + 1
    }
    if (slot !== undefined) ({ order, at } = slot)
    this.states.set(id, {
      spec, wave: this.waveIndex + 1, maxHp, alive: true, suppressed: 0, relocks: 0, phase: 1, order,
      ...(corrosion !== undefined && { corrosion }),
      ...(summoner !== undefined && { summoner }),
      ...(sharesHp && summoner !== undefined && { sharesHpWith: summoner }),
    })
    this.timeline.addUnit({ id, baseSpd: spec.profile.spd })
    this.setGauge(id, gauge)
    // A first phase without actions (no turns, e.g. SPD 0): off the action order until a later phase puts it back.
    if (firstPhase?.acts === false) this.timeline.suspend(id)
    this.turnsTaken.set(id, 0)
    if (maxHp !== undefined) this.currentHp.set(id, maxHp)
    this.refillToughness(id)
    // An untargetable enemy (`Untargetable`) is alive but not in the line.
    if (!untargetable(spec)) this.field.splice(at, 0, id)
    this.armBarrier(id, 1)
    return id
  }

  /** The barrier of `phase` (`Barrier` interaction), if the enemy has one: armed from the phase's start (its HP floor holds). */
  private armBarrier(id: UnitId, phase: number): void {
    this.barriers.delete(id)
    const def = this.state(id).spec.interactions?.find((x): x is Barrier => x.kind === 'barrier' && x.phase === phase)
    if (def !== undefined) this.barriers.set(id, { def, pending: false, done: false })
  }

  // ---------------------------------------------------------------- who is where

  /** An enemy on the field: not defeated, in the current wave, and not waiting in limbo after fatal damage. */
  has(id: UnitId): boolean {
    const s = this.states.get(id)
    return s !== undefined && s.alive && s.limbo !== true
  }

  /** A new action begins: a primary target (or override) in limbo is dropped, so the action aims at an enemy still standing. */
  dropLimboTargets(): void {
    if (this.primaryId !== undefined && this.inLimbo(this.primaryId)) this.primaryId = undefined
  }

  /** The untargetable enemies of the current wave still standing (`Untargetable`: alive, not in `ids`), in spawn order. */
  untargetableStanding(): UnitId[] {
    return [...this.states.entries()].filter(([, s]) => s.alive && s.limbo !== true && s.wave === this.waveIndex + 1 && untargetable(s.spec)).map(([id]) => id)
  }

  /** Fatal damage taken in the action in progress, not resolved yet (`settle`): off the field, but its own hits still land (wasted). */
  inLimbo(id: UnitId): boolean {
    return this.states.get(id)?.limbo === true
  }

  /** The enemies waiting in limbo (fatal damage in the action in progress, not resolved yet), in standing order. */
  get limbo(): UnitId[] {
    return [...this.states.entries()].filter(([, s]) => s.alive && s.limbo === true).sort((a, b) => a[1].order - b[1].order).map(([id]) => id)
  }

  /**
   * Whether an enemy waiting in limbo will come back in its next phase (a multi-phase enemy or a phase-refill boss) rather than be
   * defeated: the game's HP lock (`MCommon_LockHPThresholdReached_Mark`), under which it stays alive until its phase change.
   */
  changesPhase(id: UnitId): boolean {
    return this.states.get(id)?.limbo === true && this.locksAtZero(id)
  }

  /** Whether this enemy, alive, will be held by its phase change's HP lock at 0 HP (more phases to come) rather than be defeated. */
  locksAtZero(id: UnitId): boolean {
    const state = this.states.get(id)
    if (state === undefined || !state.alive) return false
    const phases = state.spec.phases
    if (phases !== undefined) return state.phase < phases.length
    return state.spec.phaseRefill === true && state.phase < (state.spec.maxPhase ?? 1)
  }

  /** Any enemy the battle has had, defeated ones included. */
  known(id: UnitId): boolean {
    return this.states.has(id)
  }

  /** The enemy's own profile (stats, attacks). */
  profileOf(enemy: UnitId): EnemyProfile {
    return this.state(enemy).spec.profile
  }

  /** The enemy as the stage placed it. */
  specOf(enemy: UnitId): EnemySpec {
    return this.state(enemy).spec
  }

  /** The current wave, from 1. */
  get wave(): number {
    return this.waveIndex + 1
  }

  get waveCount(): number {
    return this.waves.length
  }

  /** Every wave is cleared (a stage only). */
  get cleared(): boolean {
    return this.clearedAt !== undefined
  }

  /** When the last enemy of the last wave was defeated. */
  get clearTime(): { at: number, cycle: number } | undefined {
    return this.clearedAt
  }

  /** When each cleared wave was cleared, in order. */
  get waveClearTimes(): readonly { wave: number, at: number, cycle: number }[] {
    return this.waveClears
  }

  /** Total damage that landed on enemies already at 0 HP or below (overkill). */
  get overkill(): number {
    let total = 0
    for (const v of this.wastedDamage.values()) total += v
    return total
  }

  /** Every enemy the battle has had, in the order they appeared. */
  report(): EnemyReport[] {
    return [...this.states.entries()].map(([id, s]) => ({
      id,
      name: s.spec.name,
      wave: s.wave,
      maxHp: (s.maxHp ?? 0) - s.suppressed,
      hp: Math.max(0, this.currentHp.get(id) ?? 0),
      ...(s.defeatedAt !== undefined && { defeatedAt: s.defeatedAt }),
      ...(s.revivedAt !== undefined && { revivedAt: s.revivedAt, relocks: s.relocks }),
      ...(s.summoner !== undefined && { summoner: s.summoner }),
      ...(s.phase > 1 && { phase: s.phase }),
    }))
  }

  /** The phase an enemy is in, from 1 (only an enemy with `phases` or `phaseRefill` moves past 1). */
  phaseOf(enemy: UnitId): number {
    return this.state(enemy).phase
  }

  /** Installs a game mode's wave controller (`WaveController`); a stage only. */
  setController(controller: WaveController): void {
    if (!this.mortal) throw new Error('A wave controller needs a stage (enemies that die)')
    this.controller = controller
  }

  /**
   * Puts one more enemy of the current wave on the field (Pure Fiction's respawns), at the end of the line, its first turn after
   * `gauge` x a full gauge (left out: its own `initialDelay`), when the field has room (`MAX_FIELD`). Returns its id, or undefined
   * when the field is full. A stage only.
   */
  reinforce(spec: EnemySpec, gauge?: number): UnitId | undefined {
    if (!this.mortal) throw new Error('Reinforcements need a stage (enemies that die)')
    if (this.field.length >= MAX_FIELD || this.cleared) return undefined
    return gauge === undefined ? this.spawn(spec) : this.spawn(spec, undefined, undefined, false, gauge)
  }

  /** Defeats an enemy on the field now, whatever its HP (a mode's rule: Pure Fiction clears the wave when its Boss falls). */
  forceDefeat(enemy: UnitId): void {
    if (!this.has(enemy)) return
    this.defeat(enemy, true)
  }

  /**
   * The enemy single-target and blast attacks aim at (see `Targeting`): a policy rule's override while its action runs
   * (`setPrimaryOverride`), else the sticky choice. The last one chosen when the field is empty.
   */
  get primary(): UnitId {
    if (this.targeting === 'middle') return this.field[Math.floor(this.field.length / 2)]!
    if (this.override !== undefined && this.has(this.override)) return this.override
    // Sticky, also while it waits in limbo inside the action that brought it to 0 HP: the action's later single-target hits on it are wasted.
    if (this.primaryId !== undefined && (this.has(this.primaryId) || this.inLimbo(this.primaryId))) return this.primaryId
    if (this.field.length === 0) return this.primaryId ?? [...this.states.keys()].at(-1)!
    this.primaryId = this.choose(this.targeting)!
    return this.primaryId
  }

  /**
   * The enemy a strategy picks now among those on the field (not sticky). Undefined when the field is empty. `breakCost` (for
   * 'lowest-toughness-first' only): what a Break costs the acting character on each enemy, in place of the Toughness left (a policy
   * rule's; see `TargetStrategy`); Infinity = not breakable.
   */
  choose(strategy: TargetStrategy, breakCost?: (enemy: UnitId) => number): UnitId | undefined {
    if (this.field.length === 0) return undefined
    if (strategy === 'lowest-toughness-first') {
      const cost = breakCost ?? ((id: UnitId) => (this.toughnessReducible(id) ? this.toughness(id) : Infinity))
      let best: UnitId | undefined
      let bestCost = Infinity
      for (const id of this.field) {
        const c = cost(id)
        if (Number.isNaN(c)) throw new Error(`Break cost of ${id} is not a number`)
        if (c < bestCost) {
          best = id
          bestCost = c
        }
      }
      return best ?? this.choose('highest-hp')
    }
    const hp = (id: UnitId) => this.currentHp.get(this.hpHolder(id)) ?? 0
    const max = (id: UnitId) => this.state(this.hpHolder(id)).maxHp ?? 0
    const rank = (id: UnitId) => RANK_ORDER[this.state(id).spec.rank ?? 'elite']
    const order = this.field.map((id, i) => ({ id, i }))
    order.sort((a, b) => {
      switch (strategy) {
        case 'highest-hp': return rank(b.id) - rank(a.id) || hp(b.id) - hp(a.id) || a.i - b.i
        case 'lowest-hp-first': return hp(a.id) - hp(b.id) || a.i - b.i
        case 'lowest-max-hp-first': return max(a.id) - max(b.id) || hp(a.id) - hp(b.id) || a.i - b.i
        default: throw new Error(`Unhandled targeting strategy ${strategy}`)
      }
    })
    return order[0]!.id
  }

  /**
   * The enemy a policy rule's `enemy_target` names now: a strategy, a unit id ('enemy3') or a stage enemy key (the first of that
   * key on the field). Undefined when it names nothing on the field (the rule then uses the default primary).
   */
  resolveTarget(target: string, breakCost?: (enemy: UnitId) => number): UnitId | undefined {
    if ((TARGET_STRATEGIES as readonly string[]).includes(target)) return this.choose(target as TargetStrategy, breakCost)
    if (this.has(target)) return target
    return this.field.find((id) => this.state(id).spec.name === target)
  }

  /** Whether `enemy_target` could ever name something in this battle (a strategy, a unit id of the stage, a stage enemy key, summons included). */
  isTargetName(target: string): boolean {
    if ((TARGET_STRATEGIES as readonly string[]).includes(target)) return true
    if (/^enemy[1-9][0-9]*$/.test(target)) return Number(target.slice(5)) <= this.waves.reduce((n, w) => n + w.length, 0)
    // A stage enemy key: one of the waves' enemies or something they summon.
    return this.anySpec((e) => e.name === target)
  }

  /** The primary-target override in force (a policy rule's or a mechanic's for the action in progress), if any. */
  get primaryOverride(): UnitId | undefined {
    return this.override
  }

  /** Makes `enemy` the primary target until cleared (undefined), for one policy rule's action. Ignored for enemy profiles. */
  setPrimaryOverride(enemy: UnitId | undefined): void {
    this.override = this.targeting === 'middle' ? undefined : enemy
  }

  // ---------------------------------------------------------------- toughness

  /**
   * The enemy's bar, in internal units: the listed toughness x its current phase's `stanceRatio` (the character config's
   * `PhaseStanceRatio`; 1 when not given). Break DMG reads it too (`Battle` passes it to the kernel).
   */
  maxToughness(enemy: UnitId): number {
    const s = this.state(enemy)
    return s.spec.profile.toughness * (s.spec.phases?.[s.phase - 1]?.stanceRatio ?? 1)
  }

  /** Toughness left on the current layer, in internal units. 0 while broken. */
  toughness(enemy: UnitId): number {
    this.requireEnemy(enemy)
    return this.toughnessLeft.get(enemy)!
  }

  /** How many Toughness layers the enemy has when full (`EnemySpec.toughnessLayers`; 1 for most). */
  toughnessLayers(enemy: UnitId): number {
    return this.state(enemy).spec.toughnessLayers ?? 1
  }

  /** Toughness layers left, the one being reduced included (the bar's "xN" in game); 0 while Weakness Broken. */
  toughnessLayersLeft(enemy: UnitId): number {
    this.requireEnemy(enemy)
    return this.layersLeft.get(enemy)!
  }

  /** Every layer full (a new enemy, recovery, a phase change). Leaves the broken state to the caller. */
  private refillToughness(enemy: UnitId): void {
    this.toughnessLeft.set(enemy, this.maxToughness(enemy))
    this.layersLeft.set(enemy, this.toughnessLayers(enemy))
  }

  /** Empties the bar, every layer: Weakness Broken. */
  private emptyToughness(enemy: UnitId): void {
    this.toughnessLeft.set(enemy, 0)
    this.layersLeft.set(enemy, 0)
    this.broken.add(enemy)
  }

  isBroken(enemy: UnitId): boolean {
    this.requireEnemy(enemy)
    return this.broken.has(enemy)
  }

  isFrozen(enemy: UnitId): boolean {
    this.requireEnemy(enemy)
    return this.frozen.has(enemy)
  }

  /**
   * Removes `amount` (internal units, already scaled by the attacker's Weakness Break Efficiency) and returns
   * true if this is the reduction that broke the enemy. A broken enemy has nothing left to remove; nor has a defeated one.
   * On an enemy with a layer left after the current one, emptying the current layer is no break: the next layer comes in full
   * (with the excess: `TOUGHNESS_LAYER_CARRY_OVER`), `toughnessLayerDepleted` is emitted per layer emptied and this returns false
   * unless the last one empties too; compare `toughnessLayersLeft` before
   * and after to tell (for an ally attack the battle deals the layer's Break DMG).
   * - `by`: the enemy whose own Toughness reduction this is (the game's `DamageStance` with `TriggerCountDown` and that enemy as the
   *   attacker): each layer emptied carries it in `toughnessLayerDepleted` (`by`), and src/battle/enemyMechanics.ts deals its
   *   `ownBreak`. Left out: an ally attack (the battle prices the attacker's Break DMG) or a mechanic with no Break DMG decoded.
   * - `floor`: the reduction never takes the LAST layer below this ("will not reduce Toughness below 1"), so it is never a Weakness
   *   Break; layers before the last still empty (with carry-over) as for any reduction (measured, framework ledger 89, TL3). Toughness
   *   already below the floor stays.
   */
  reduceToughness(enemy: UnitId, amount: number, options: { throughProtection?: boolean, by?: UnitId, floor?: number } = {}): boolean {
    this.requireEnemy(enemy)
    if (!(amount >= 0)) throw new Error(`Toughness reduction must not be negative, got ${amount}`)
    if (this.broken.has(enemy) || amount === 0 || !this.has(enemy)) return false
    // A barrier standing on it: "Toughness cannot be reduced" (`Barrier`).
    if (this.barrierUp(enemy)) return false
    // Toughness Protection (`ChargeState`), unless the mechanic lifts it for this reduction (`PartBroken`).
    if (this.toughnessProtected.has(enemy) && options.throughProtection !== true) return false
    const floor = options.floor ?? 0
    let before = this.toughnessLeft.get(enemy)!
    let rest = before - amount
    let layers = this.layersLeft.get(enemy)!
    for (;;) {
      // The last layer under a floor: down to the floor at most, never a break.
      if (layers <= 1 && floor > 0) {
        this.toughnessLeft.set(enemy, Math.max(Math.min(before, floor), rest))
        return false
      }
      if (rest > TOUGHNESS_EPSILON) {
        this.toughnessLeft.set(enemy, rest)
        return false
      }
      if (layers <= 1) break
      // Not the last layer: the next one comes in; with carry-over (TOUGHNESS_LAYER_CARRY_OVER) it takes the excess, which can empty
      // it too, else it starts full.
      layers -= 1
      before = this.maxToughness(enemy)
      rest = TOUGHNESS_LAYER_CARRY_OVER ? rest + before : before
      this.layersLeft.set(enemy, layers)
      this.toughnessLeft.set(enemy, Math.max(0, rest))
      this.timeline.bus.emit('toughnessLayerDepleted', { enemy, layersLeft: layers, at: this.timeline.now, ...(options.by !== undefined && { by: options.by }) })
    }
    this.emptyToughness(enemy)
    return true
  }

  /** Toughness Protection on or off (`ChargeState`): while on, attacks do not reduce its Toughness. */
  setToughnessProtection(enemy: UnitId, on: boolean): void {
    this.requireEnemy(enemy)
    if (on) this.toughnessProtected.add(enemy)
    else this.toughnessProtected.delete(enemy)
  }

  toughnessProtection(enemy: UnitId): boolean {
    return this.toughnessProtected.has(enemy)
  }

  /** Whether an attack could reduce `enemy`'s Toughness now: on the field, not broken, no Toughness Protection, no barrier (`reduceToughness`). */
  toughnessReducible(enemy: UnitId): boolean {
    return this.has(enemy) && !this.broken.has(enemy) && !this.toughnessProtected.has(enemy) && !this.barrierUp(enemy)
  }

  /**
   * Breaks an enemy on the field now whatever Toughness it has left (the game's DamageStance of its current Toughness by a mechanic,
   * `ChargeState`, `SuperArmor.followsSummoner`), every layer with it (no enemy with layers has such a mechanic in the data).
   * Returns true when it was not broken before. The caller applies what a break does.
   */
  breakNow(enemy: UnitId): boolean {
    this.requireEnemy(enemy)
    if (this.broken.has(enemy) || !this.has(enemy)) return false
    this.emptyToughness(enemy)
    return true
  }

  /**
   * Ends a Weakness Break now and refills the bar, every layer (the game's ExitBreakState + ResetStance: a summon's break ending
   * with its summoner's, a summon reset by its summoner's phase change; no summon in the data has layers). `toughnessRecovered` when
   * it was broken.
   */
  resetToughness(enemy: UnitId): void {
    this.requireEnemy(enemy)
    if (!this.broken.has(enemy)) {
      this.refillToughness(enemy)
      return
    }
    this.frozen.delete(enemy)
    this.recover(enemy)
  }

  /** Freeze: this enemy skips its next turn (see `FREEZE_HOLDS_BREAK`, `THAW_ADVANCE`). */
  freeze(enemy: UnitId): void {
    this.requireEnemy(enemy)
    this.frozen.add(enemy)
  }

  /**
   * Crowd control that is not Freeze (Anaxa's Sublimation, K29): the enemy's next turn passes without an action, with
   * no thaw advance and no step in its attack pattern. Whether the enemy can be controlled at all (its Control RES,
   * `profile.controlRes`) is the caller's rule. Applying it again before that turn changes nothing.
   */
  skipNextTurn(enemy: UnitId, reason: Exclude<SkipReason, 'frozen'>): void {
    this.requireEnemy(enemy)
    this.skipping.set(enemy, reason)
  }

  /** Whether the enemy's next turn is skipped by `skipNextTurn` (Freeze is `isFrozen`). */
  willSkipTurn(enemy: UnitId): boolean {
    this.requireEnemy(enemy)
    return this.skipping.has(enemy)
  }

  /**
   * A rule asked when a Weakness Broken enemy's turn comes and it would recover (not when a mechanic ends the break, `resetToughness`,
   * and not at a frozen turn, which keeps the break anyway: `FREEZE_HOLDS_BREAK`). A rule that returns a number keeps the enemy Weakness
   * Broken: its turn passes without an action (`enemyTurnSkipped`, reason 'break-extended'; the turn itself still starts and ends, so
   * durations counted on its turns tick, as at a frozen turn) and its next turn comes after that share of a full gauge, counted from 0
   * (a delay of 0.46 at the moment it would have acted: 4,600 gauge). It recovers at that next turn unless a rule holds it again. The
   * first rule that returns a number decides; the rule does the rest of its effect itself (its Break DMG). Ruan Mei's Thanatoplum
   * Rebloom: "When these enemies attempt to recover from Weakness Break, Thanatoplum Rebloom is triggered, extending the duration of
   * their Weakness Break, delaying their action by an amount equal to 20% of Ruan Mei's Break Effect plus 10%".
   * IN-GAME CHECK: the held turn counts as a turn of the enemy's (durations on it tick), as Freeze's skipped turn does here.
   */
  addRecoveryHold(rule: (enemy: UnitId) => number | undefined): void {
    this.recoveryHolds.push(rule)
  }

  /** Whether a recovery hold kept this enemy broken at the start of the turn in progress (its turn will pass without an action). */
  isHeld(enemy: UnitId): boolean {
    return this.held.has(enemy)
  }

  /** The start of the enemy's turn (`atTurnStart`), or a mechanic ending the break: refill the bar and end the broken state. */
  private recover(enemy: UnitId, atTurnStart = false): void {
    if (!this.broken.has(enemy)) return
    if (FREEZE_HOLDS_BREAK && this.frozen.has(enemy)) return
    if (atTurnStart) {
      for (const rule of this.recoveryHolds) {
        const gauge = rule(enemy)
        // The rule's own Break DMG may have defeated it: no hold on an enemy that is gone.
        if (!this.has(enemy)) return
        if (gauge === undefined) continue
        if (!(gauge >= 0)) throw new Error(`A recovery hold on ${enemy} returned ${gauge}: the delay must be a share of a full gauge, 0 or more`)
        this.held.set(enemy, gauge)
        return
      }
    }
    this.broken.delete(enemy)
    this.refillToughness(enemy)
    this.timeline.bus.emit('toughnessRecovered', { enemy, at: this.timeline.now })
  }

  // ---------------------------------------------------------------- HP, death and waves

  /** An enemy's max HP (a revived Voracity-Corroded enemy: its revived Max HP less what is suppressed). Stops with an error when the profile has none. */
  maxHp(enemy: UnitId): number {
    const state = this.state(this.hpHolder(enemy))
    if (state.maxHp === undefined) {
      throw new Error(
        `Enemy HP was asked for, but enemy profile "${state.spec.profile.id}" has no "hp". Add one to the profile to use effects that read enemy HP.`,
      )
    }
    return state.maxHp - state.suppressed
  }

  /**
   * The Max HP its own death passives read (framework DP1): `maxHp` x `profile.deathHpRatio` (the Max HP that modifiers removed at its
   * death added is gone: Pure Fiction's wave HP). IN-GAME CHECK (Voracity): whether the suppressed part (DirtyHPRatio) is also back.
   */
  maxHpAtDeath(enemy: UnitId): number {
    return this.maxHp(enemy) * (this.state(this.hpHolder(enemy)).spec.profile.deathHpRatio ?? 1)
  }

  /** The enemy's Voracity Corrosion, when it carries one. */
  corrosionOf(enemy: UnitId): Corrosion | undefined {
    return this.state(enemy).corrosion
  }

  /** An enemy's current HP. For an enemy profile it goes below 0 once it has taken more than its max HP (S6). */
  hp(enemy: UnitId): number {
    this.maxHp(enemy)
    return this.currentHp.get(this.hpHolder(enemy))!
  }

  /** Whose HP an enemy's hits take: its summoner's for a summon in its HP shared group (`LinkedSummons.sharedHp`), else its own. */
  hpHolder(enemy: UnitId): UnitId {
    return this.states.get(enemy)?.sharesHpWith ?? enemy
  }

  /** Whether the enemy has Voracity Corrosion and has already revived. */
  isRevived(enemy: UnitId): boolean {
    return this.state(enemy).revivedAt !== undefined
  }

  /**
   * Lowers an enemy's HP by one hit's damage. Does nothing when the profile has no HP. In a stage, a defeated enemy takes nothing,
   * and damage past 0 HP is overkill (wasted, recorded): the enemy is resolved after the action (`settle`), so the rest of the
   * action's damage on it is lost, as the game's HP lock does for Voracity. A revived Voracity-Corroded enemy loses
   * d + min(d x p, HP_before x p / (1 + p)) per hit of d, p = `extra` (`extraElation` for the Elation DMG share, mixed linearly for
   * a hit that is partly Elation), the extra part suppressing its Max HP (`Corrosion`; framework/endgame/data-report.md).
   */
  takeDamage(enemy: UnitId, amount: number, elationShare = 0, by?: Killer): void {
    // A summon in its summoner's HP shared group: the hit (priced against the summon) takes the summoner's HP.
    const holder = this.states.get(enemy)?.sharesHpWith
    if (holder !== undefined && this.mortal) {
      if (this.state(enemy).alive) this.takeDamage(holder, amount, elationShare, by)
      else this.waste(enemy, amount)
      return
    }
    const state = this.state(enemy)
    const hp = this.currentHp.get(enemy)
    if (hp === undefined) return
    if (!this.mortal) {
      this.currentHp.set(enemy, hp - amount)
      return
    }
    if (!state.alive || hp <= 0) {
      this.waste(enemy, amount)
      return
    }
    // Its own Shield (`setShield`) takes the hit first, whole (local fork 2026-12-18).
    const shield = this.shields.get(enemy) ?? 0
    if (shield > 0) {
      const absorbed = Math.min(shield, amount)
      this.shields.set(enemy, shield - absorbed)
      amount -= absorbed
      if (!(amount > 0)) return
    }
    const barrier = this.barriers.get(enemy)
    if (barrier?.left !== undefined) {
      // The barrier takes the hit first, reduced unless it is exempt (Elation DMG); what gets past it reaches HP, still reduced.
      const e = Math.min(1, Math.max(0, elationShare))
      const kept = 1 - barrier.def.reduction
      const dealt = amount * (barrier.def.exempt === 'elation' ? (1 - e) * kept + e : kept)
      const absorbed = Math.min(barrier.left, dealt)
      barrier.left -= absorbed
      if (barrier.left <= 1e-9) this.endBarrier(enemy, barrier, 0)
      const rest = dealt - absorbed
      if (!(rest > 0)) return
      this.hpDamage(enemy, state, rest, elationShare, by)
      return
    }
    this.hpDamage(enemy, state, amount, elationShare, by)
  }

  /** Damage that reaches HP: Voracity Corrosion's extra loss, overkill, and an armed barrier's HP floor. */
  private hpDamage(enemy: UnitId, state: EnemyState, amount: number, elationShare: number, by?: Killer): void {
    const before = this.currentHp.get(enemy)!
    this.hpLoss(enemy, state, amount, elationShare)
    // The kill credit: the hit that takes it from above 0 to 0 or below (a later revive / re-lock and the next crossing replace it).
    if (before > 0 && this.currentHp.get(enemy)! <= 0) state.killer = by
    this.holdFloor(enemy)
    if (this.currentHp.get(enemy)! <= 0 && state.alive && state.limbo !== true && this.leavesAtZero(state)) {
      // Fatal damage: off the field at once; `settle` defeats it or brings it back in its next phase.
      state.limbo = true
      const at = this.field.indexOf(enemy)
      if (at >= 0) this.field.splice(at, 1)
    }
  }

  /** At 0 HP, whether `settle` will take the enemy off the field or into its next phase (not a Voracity revive or re-lock). */
  private leavesAtZero(state: EnemyState): boolean {
    const phases = state.spec.phases
    if (phases !== undefined) {
      if (state.phase < phases.length) return true
    } else if (state.spec.phaseRefill === true && state.phase < (state.spec.maxPhase ?? 1)) return true
    const c = state.corrosion
    if (c === undefined) return true
    if (state.revivedAt === undefined) return false
    return !(state.suppressed < c.dieAt * state.maxHp! - 1e-9)
  }

  /** Puts an enemy back from limbo (its next phase) at its old place in the line (spawn order). */
  private backFromLimbo(id: UnitId, state: EnemyState): void {
    if (state.limbo !== true) return
    state.limbo = false
    if (untargetable(state.spec)) return
    const after = this.field.findIndex((other) => this.state(other).order > state.order)
    if (after < 0) this.field.push(id)
    else this.field.splice(after, 0, id)
  }

  /**
   * HP loss that is not an attack ("loses n% of its Max HP": a summon defeated, a barrier's end): a standing barrier takes it first
   * when `consumeBarrier` (not reduced); never below `floor` HP. Stage only; nothing for a defeated enemy.
   */
  loseHp(enemy: UnitId, amount: number, options: { consumeBarrier?: boolean, floor?: number } = {}): void {
    const holder = this.states.get(enemy)?.sharesHpWith
    if (holder !== undefined) {
      if (this.state(enemy).alive) this.loseHp(holder, amount, options)
      return
    }
    const state = this.state(enemy)
    const hp = this.currentHp.get(enemy)
    if (!this.mortal || hp === undefined || !state.alive || hp <= 0 || !(amount > 0)) return
    let rest = amount
    const barrier = this.barriers.get(enemy)
    if (options.consumeBarrier === true && barrier?.left !== undefined) {
      const absorbed = Math.min(barrier.left, rest)
      barrier.left -= absorbed
      rest -= absorbed
      if (barrier.left <= 1e-9) this.endBarrier(enemy, barrier, 0)
      if (!(rest > 0)) return
    }
    const floor = options.floor ?? 0
    const now = this.currentHp.get(enemy)!
    if (floor > 0 && now - rest < floor) {
      this.currentHp.set(enemy, Math.max(Math.min(now, floor), now - rest))
      return
    }
    this.hpDamage(enemy, state, rest, 0)
  }

  /** Before its barrier: HP cannot go below the floor (the rest is wasted), and crossing the threshold brings the barrier after the action. */
  private holdFloor(enemy: UnitId): void {
    const barrier = this.barriers.get(enemy)
    if (barrier === undefined || barrier.done || barrier.left !== undefined) return
    const max = this.maxHp(enemy)
    const hp = this.currentHp.get(enemy)!
    const floor = barrier.def.hpFloor * max
    if (hp < floor) {
      // Overkill below 0 is already booked by `hpLoss`; book the part between 0 and the floor here.
      this.waste(enemy, floor - Math.max(0, hp))
      this.currentHp.set(enemy, floor)
    }
    if (this.currentHp.get(enemy)! <= barrier.def.threshold * max + 1e-9) barrier.pending = true
  }

  /**
   * Stage only: how much more damage (as dealt, before a barrier's reduction) of the given Elation DMG share takes this enemy off the
   * field (`has` false: defeated or into its next phase). Infinity when no amount does now: an enemy profile, an HP floor that holds
   * (a barrier not raised yet), or a Voracity revive / re-lock (it stays on the field). 0 for an enemy not on the field. For a
   * standing barrier: what breaks it, then the HP left after the barrier's end loss. Used to share out random hits (bounces) among the
   * enemies still standing (`Battle.attack`).
   */
  damageToFatal(enemy: UnitId, elationShare = 0): number {
    if (!this.mortal) return Infinity
    if (!this.has(enemy)) return 0
    // A summon sharing its summoner's HP never leaves by damage (the HP lock); only its summoner's defeat takes it.
    if (this.states.get(enemy)?.sharesHpWith !== undefined) return Infinity
    const state = this.state(enemy)
    const hp = this.currentHp.get(enemy)
    if (hp === undefined || state.maxHp === undefined) return Infinity
    if (!this.leavesAtZero(state)) return Infinity
    const b = this.barriers.get(enemy)
    if (b !== undefined && !b.done && b.left === undefined) return Infinity
    const e = Math.min(1, Math.max(0, elationShare))
    let hpBudget = Math.max(0, hp)
    const c = state.corrosion
    if (c !== undefined && state.revivedAt !== undefined) hpBudget /= 1 + ((1 - e) * c.extra + e * c.extraElation)
    if (b?.left === undefined) return hpBudget
    const kept = 1 - b.def.reduction
    const factor = b.def.exempt === 'elation' ? (1 - e) * kept + e : kept
    // The end's HP loss never takes it below 1 HP (`endBarrier`).
    const after = Math.max(Math.min(hp, 1), hp - b.def.breakHpLoss * this.maxHp(enemy))
    return b.left / factor + after
  }

  /** Whether a barrier stands on the enemy (`Barrier`). */
  barrierUp(enemy: UnitId): boolean {
    return this.barriers.get(enemy)?.left !== undefined
  }

  /** The standing barrier: what is left and its size; undefined when none stands. */
  barrierOf(enemy: UnitId): { left: number, size: number, def: Barrier } | undefined {
    const b = this.barriers.get(enemy)
    return b?.left === undefined ? undefined : { left: b.left, size: b.size!, def: b.def }
  }

  /**
   * The barrier's timer acts (`Barrier.timer`): removes (base + perCharge x `charge`) of the barrier's size, or, when no more than that
   * is left, removes the rest and ends it; the share it removed at the end makes the end's HP loss smaller.
   */
  barrierTimerTurn(enemy: UnitId, charge: number): void {
    const b = this.barriers.get(enemy)
    if (b?.left === undefined || b.def.timer === undefined || !this.has(enemy)) return
    const share = b.def.timer.base + b.def.timer.perCharge * charge
    const leftShare = b.left / b.size!
    if (leftShare <= share + 1e-12) {
      b.left = 0
      this.endBarrier(enemy, b, leftShare)
    } else b.left -= share * b.size!
  }

  /** The barrier is gone: HP loss (never below 1 HP), less the share the timer finished, and the delay. */
  private endBarrier(enemy: UnitId, barrier: BarrierRun, timerShare: number): void {
    barrier.left = undefined
    barrier.size = undefined
    barrier.done = true
    const max = this.maxHp(enemy)
    this.timeline.bus.emit('enemyBarrier', { enemy, up: false, at: this.timeline.now })
    this.loseHp(enemy, barrier.def.breakHpLoss * (1 - timerShare) * max, { floor: 1 })
    if (barrier.def.breakDelay > 0 && this.timeline.has(enemy)) this.timeline.delay(enemy, barrier.def.breakDelay)
  }

  private hpLoss(enemy: UnitId, state: EnemyState, amount: number, elationShare: number): void {
    this.hpLossRaw(enemy, state, amount, elationShare)
    // Expected-value arithmetic (a bounce shared out up to an enemy's HP, `shareBounces`) can leave float dust above 0: none is HP.
    const left = this.currentHp.get(enemy)!
    if (left > 0 && left <= HP_ROUNDING * Math.max(1, state.maxHp ?? 1)) this.currentHp.set(enemy, 0)
  }

  private hpLossRaw(enemy: UnitId, state: EnemyState, amount: number, elationShare: number): void {
    const hp = this.currentHp.get(enemy)!
    const c = state.corrosion
    if (state.revivedAt === undefined || c === undefined) {
      if (amount > hp) this.waste(enemy, amount - hp)
      this.currentHp.set(enemy, hp - amount)
      return
    }
    const e = Math.min(1, Math.max(0, elationShare))
    const p = (1 - e) * c.extra + e * c.extraElation
    const extra = Math.min(amount * p, (hp * p) / (1 + p))
    state.suppressed += extra
    const left = Math.min(hp - amount - extra, state.maxHp! - state.suppressed)
    if (left < 0) this.waste(enemy, Math.min(amount, -left))
    this.currentHp.set(enemy, left)
  }

  private waste(enemy: UnitId, amount: number): void {
    this.wastedDamage.set(enemy, (this.wastedDamage.get(enemy) ?? 0) + amount)
  }

  /**
   * Stage only: resolves every enemy at 0 HP or below, in standing order. A Voracity-Corroded enemy that has not revived yet
   * revives (`enemyRevived`); any other is defeated (`enemyDefeated`): it leaves the field and the action order (suspended on the
   * timeline, so a late advance or delay on it does nothing harmful) and takes no more turns or damage. When the wave is empty the
   * next one appears with full gauges (`waveStarted`; in a MoC stage Battle then resets every gauge and the cycle), or, after the last wave, the stage is cleared
   * (`stageCleared`). The battle calls this after every action and every turn, so overkill inside one action is wasted.
   */
  settle(): void {
    if (!this.mortal || this.cleared) return
    this.settlePass()
    // A listener may change the field (Silver Wolf LV.999's held box) and call `settle` again: that call resolves at once but its
    // event follows this one instead of nesting inside it.
    if (this.emittingSettled) {
      this.settledAgain = true
      return
    }
    this.emittingSettled = true
    try {
      do {
        this.settledAgain = false
        this.timeline.bus.emit('fieldSettled', { at: this.timeline.now, standing: this.field.length })
      } while (this.settledAgain && !this.cleared)
    } finally {
      this.emittingSettled = false
    }
  }

  private emittingSettled = false
  private settledAgain = false

  /** One `settle` pass (it repeats itself while a pass changes anything). */
  private settlePass(): void {
    if (!this.mortal || this.cleared) return
    for (const hook of this.settleHooks) hook()
    // A barrier whose threshold was crossed comes after the action that crossed it (`Barrier`).
    for (const [id, b] of this.barriers) {
      if (!b.pending || b.left !== undefined || b.done || !this.has(id)) continue
      b.pending = false
      b.size = b.def.shield * this.maxHp(id)
      b.left = b.size
      this.timeline.bus.emit('enemyBarrier', { enemy: id, up: true, at: this.timeline.now })
    }
    // The line and the enemies in limbo, in standing (spawn) order.
    const pending = [...this.states.entries()].filter(([id, s]) => s.alive && (s.limbo === true || this.field.includes(id)))
    for (const [id] of pending) {
      const hp = this.currentHp.get(id)
      if (hp === undefined || hp > 0) continue
      const state = this.state(id)
      // Already off the field earlier in this pass (a summon that left with its summoner): nothing to resolve.
      if (!state.alive) continue
      const phases = state.spec.phases
      if (phases !== undefined && state.phase < phases.length) {
        this.backFromLimbo(id, state)
        this.enterPhase(id, state, phases)
        continue
      }
      if (phases === undefined && state.spec.phaseRefill === true && state.phase < (state.spec.maxPhase ?? 1)) {
        // The next phase, at full HP and a full, unbroken bar (`EnemySpec.phaseRefill`; Apocalyptic Shadow bosses).
        this.backFromLimbo(id, state)
        state.phase += 1
        this.currentHp.set(id, state.maxHp!)
        this.broken.delete(id)
        this.frozen.delete(id)
        this.held.delete(id)
        this.refillToughness(id)
        this.timeline.bus.emit('enemyRevived', { enemy: id, maxHp: state.maxHp!, at: this.timeline.now })
        continue
      }
      const c = state.corrosion
      if (c !== undefined && state.revivedAt === undefined) {
        // The first killing blow: revive with a new Max HP, healed to full.
        const maxHp = state.maxHp! * ((state.spec.maxPhase ?? 1) > 1 ? c.reviveMultiPhase : c.revive)
        this.backFromLimbo(id, state)
        state.maxHp = maxHp
        state.revivedAt = this.timeline.now
        this.currentHp.set(id, maxHp)
        this.timeline.bus.emit('enemyRevived', { enemy: id, maxHp, at: this.timeline.now })
        continue
      }
      if (c !== undefined && state.suppressed < c.dieAt * state.maxHp! - 1e-9) {
        // Not suppressed enough to die: re-locked and healed to its unsuppressed Max HP.
        // IN-GAME CHECK (not decoded): the heal is capped at the suppressed Max HP.
        const maxHp = state.maxHp! - state.suppressed
        this.backFromLimbo(id, state)
        state.relocks += 1
        this.currentHp.set(id, maxHp)
        this.timeline.bus.emit('enemyRevived', { enemy: id, maxHp, at: this.timeline.now })
        continue
      }
      this.defeat(id)
    }
    // A defeat in this pass can take another enemy to 0 HP (a summon's defeat costs its summoner HP): resolve again.
    if ([...this.states.values()].some((s) => s.alive && s.limbo === true)) {
      this.settlePass()
      return
    }
    // A mode's rules on what this pass resolved (respawns, a Boss losing HP per kill): resolve again when they changed anything.
    if (this.controller?.afterSettle() === true) {
      this.settlePass()
      return
    }
    if (this.field.length > 0) return
    // An untargetable enemy of the wave still standing (`Untargetable`) keeps the wave going.
    if ([...this.states.values()].some((s) => s.alive && s.wave === this.waveIndex + 1 && untargetable(s.spec))) return
    // So does one off the line for now (`setOffLine`).
    if ([...this.offLine].some((id) => this.has(id))) return
    const done = { wave: this.waveIndex + 1, at: this.timeline.now, cycle: this.timeline.cycle }
    this.waveClears.push(done)
    this.timeline.bus.emit('waveCleared', done)
    if (this.waveIndex + 1 < this.waves.length) {
      this.spawnWave(this.waveIndex + 1)
      return
    }
    this.clearedAt = { at: done.at, cycle: done.cycle }
    this.timeline.bus.emit('stageCleared', { at: done.at, cycle: done.cycle })
  }

  /**
   * The next phase of a multi-phase enemy (`EnemySpec.phases`, decoded from game data: src/stage/stage.ts `EnemyPhase`), after
   * the action that took its HP to 0 (the game's limbo, then the inserted phase-change ability): Max HP = profile HP x the phase's
   * `hpRatio`, full HP, a full and unbroken bar of the listed toughness x the phase's `stanceRatio` (Monster_ChangePhase), no pending Freeze or skipped turn, the turn pattern from its
   * start; then `enter`: debuffs on it dispelled, its summons killed, its gauge set (`actionDelay` 0 = it acts next), and its
   * inserted skills used at once (not turns). A phase without actions takes it off the action order; one with actions puts it back.
   */
  private enterPhase(id: UnitId, state: EnemyState, phases: readonly EnemyPhase[]): void {
    state.phase += 1
    const phase = phases[state.phase - 1]!
    const maxHp = (state.spec.profile.hp ?? 0) * phase.hpRatio
    state.maxHp = maxHp
    this.currentHp.set(id, maxHp)
    this.broken.delete(id)
    this.frozen.delete(id)
    this.held.delete(id)
    this.skipping.delete(id)
    // Monster_ChangePhase: ResetStance, then SetStanceCount (every layer back).
    this.refillToughness(id)
    this.turnsTaken.set(id, 0)
    this.rotations.delete(id)
    // A phase change ends a lock-on (the Judge's ChangePhaseController removes MMonster_W4_Serpent_01_Charge01).
    if (this.lockQueue.has(id)) this.endLock(id)
    this.armBarrier(id, state.phase)
    const enter = phase.enter
    if (enter?.dispel === true) {
      for (const m of [...this.timeline.modifiers.on(id)]) if (m.debuff) this.timeline.modifiers.remove(id, m.id)
      // Debuffs a kit keeps as its own state (Anaxa's implants: J3 recording, the Judge's phase change shows only its own Weaknesses).
      this.timeline.bus.emit('enemyDebuffsDispelled', { enemy: id, at: this.timeline.now })
    }
    if (enter?.killSummons === true) {
      for (const [other, s] of this.states) if (s.summoner === id && s.alive) this.defeat(other, true)
    }
    const suspended = this.timeline.isSuspended(id)
    // A turn-linked enemy (`TurnLink`) takes its turns only after its leader's: the phase does not put it on the action order.
    if (turnLinked(state.spec)) {
      // nothing: its turns come from its leader (src/battle/enemyMechanics.ts)
    } else if (!phase.acts) {
      if (!suspended) this.timeline.suspend(id)
    } else if (suspended) {
      this.timeline.resume(id, { gauge: (enter?.actionDelay ?? 1) * ACTION_GAUGE })
    } else if (enter?.actionDelay !== undefined) {
      const target = enter.actionDelay * ACTION_GAUGE
      const now = this.timeline.gauge(id)
      if (now > target) this.timeline.advance(id, (now - target) / ACTION_GAUGE)
      else if (now < target) this.timeline.delay(id, (target - now) / ACTION_GAUGE)
    }
    this.timeline.bus.emit('enemyPhaseChanged', { enemy: id, phase: state.phase, maxHp, at: this.timeline.now })
    for (const attack of enter?.actions ?? []) if (this.has(id)) this.act(id, attack)
  }

  /**
   * Takes an enemy off the field: suspended on the timeline (a late advance or delay on it does nothing harmful), no more turns or
   * damage. Its summons leave with it (IN-GAME CHECK: summons are read as leaving when their summoner is defeated).
   */
  private defeat(id: UnitId, forced = false): void {
    const state = this.state(id)
    if (!state.alive) return
    state.alive = false
    state.limbo = false
    state.defeatedAt = this.timeline.now
    this.currentHp.set(id, 0)
    const at = this.field.indexOf(id)
    if (at >= 0) this.field.splice(at, 1)
    this.offLine.delete(id)
    this.avoidedTargets.delete(id)
    this.broken.delete(id)
    this.frozen.delete(id)
    this.held.delete(id)
    this.skipping.delete(id)
    this.forcedTargets.delete(id)
    this.ccLocks.delete(id)
    this.barriers.delete(id)
    this.toughnessProtected.delete(id)
    this.timeline.cancelExtraTurns(id)
    if (this.lockQueue.has(id)) this.endLock(id)
    if (this.timeline.has(id)) this.timeline.suspend(id)
    this.timeline.bus.emit('enemyDefeated', {
      enemy: id, wave: state.wave, at: this.timeline.now, cycle: this.timeline.cycle, ...(forced && { forced: true }),
      ...(!forced && state.killer !== undefined && { killer: state.killer }),
    })
    for (const [other, s] of this.states) if (s.summoner === id && s.alive) this.defeat(other, true)
  }

  /** Runs `hook` at the start of every `settle` (after each action and turn): enemy mechanics that act "after the action". */
  onSettle(hook: () => void): void {
    this.settleHooks.push(hook)
  }

  /**
   * Puts one of `owner`'s summons on the field next to it (`LinkedSummons`): `place` before or after it in the line, sharing its HP
   * when `sharedHp`. Not limited by the field's room (the game summons them with the boss). Returns the new enemy.
   */
  summonLinked(owner: UnitId, spec: EnemySpec, place: 'before' | 'after', sharedHp: boolean): UnitId | undefined {
    if (!this.has(owner)) return undefined
    return this.spawn(spec, owner, place, sharedHp)
  }

  /** Whether any enemy this battle can field (every wave, and what they summon) matches. */
  anySpec(test: (spec: EnemySpec) => boolean): boolean {
    const seen = new Set<EnemySpec>()
    const visit = (spec: EnemySpec): boolean => {
      if (seen.has(spec)) return false
      seen.add(spec)
      return test(spec) || (spec.summons ?? []).some((s) => visit(s.spec))
    }
    return this.waves.some((w) => w.some(visit))
  }

  /** Who summoned this enemy (undefined for a stage's own enemy). */
  summonerOf(enemy: UnitId): UnitId | undefined {
    return this.state(enemy).summoner
  }

  /**
   * A summon not made by an attack (a summon timer, `SummonTimer`): `count` of each of `owner`'s `summons`, while the field has room.
   * Returns the new enemies.
   */
  summonFor(owner: UnitId, count: number): UnitId[] {
    if (!this.has(owner)) return []
    const out: UnitId[] = []
    for (const { spec } of this.specOf(owner).summons ?? []) {
      for (let i = 0; i < count && this.field.length < MAX_FIELD; i++) out.push(this.spawn(spec, owner))
    }
    return out
  }

  /**
   * A summon not made by an attack (`PhaseSummons`): one `spec` for `owner`, at the end of the line, while the field has room; its first
   * turn comes after `gauge` x a full action gauge (the game's SummonMonster DelayRatio). Returns the new enemy, or undefined.
   */
  summonOne(owner: UnitId, spec: EnemySpec, gauge: number, hpRatio = 1): UnitId | undefined {
    if (!this.has(owner) || this.field.length >= MAX_FIELD) return undefined
    if (!(gauge >= 0)) throw new Error(`A summon's first-turn gauge must be 0 or more, got ${gauge}`)
    if (!(hpRatio > 0)) throw new Error(`A summon's Max HP ratio must be above 0, got ${hpRatio}`)
    return this.spawn(spec, owner, undefined, false, gauge, hpRatio)
  }

  /**
   * Gives `enemy` a Shield of `amount`, replacing what is left of its last one (the game's InitShield on a Stacking Replace modifier;
   * `SelfShield`, local fork 2026-12-18). Hits on it take the Shield first (`takeDamage`); HP loss that is not a hit does not.
   */
  setShield(enemy: UnitId, amount: number): void {
    if (!(amount >= 0)) throw new Error(`An enemy Shield must be 0 or more, got ${amount}`)
    this.shields.set(enemy, amount)
  }

  /** What is left of `enemy`'s own Shield (`setShield`). */
  shieldOf(enemy: UnitId): number {
    return this.shields.get(enemy) ?? 0
  }

  /** Whether `dead` stood leftmost: no enemy in the line now stood left of it (`DeathSplit.swapUnlessLeft`). */
  stoodLeftmost(dead: UnitId): boolean {
    const own = this.state(dead).order
    return this.field.every((id) => this.state(id).order > own)
  }

  /**
   * One child of a defeated enemy's split (`DeathSplit`): `spec` just `place` before / after where `dead` stood (next to it, inside the
   * children placed earlier), with no summoner (the dead unit's leaving does not take it, and the wave needs it defeated), its first turn
   * after `gauge` full gauges, at `hpRatio` of its own Max HP and `toughnessRatio` of its full bar. While the field has room. Returns the
   * new enemy, or undefined.
   */
  splitChild(dead: UnitId, spec: EnemySpec, place: 'before' | 'after', gauge: number, hpRatio: number, toughnessRatio: number): UnitId | undefined {
    if (this.field.length >= MAX_FIELD) return undefined
    if (!(gauge >= 0) || !(hpRatio > 0 && hpRatio <= 1) || !(toughnessRatio >= 0 && toughnessRatio <= 1)) {
      throw new Error(`A split child needs a gauge of 0 or more and ratios in (0, 1], got ${gauge} / ${hpRatio} / ${toughnessRatio}`)
    }
    const own = this.state(dead).order
    const left = this.field.filter((id) => this.state(id).order < own).map((id) => this.state(id).order)
    const right = this.field.filter((id) => this.state(id).order > own).map((id) => this.state(id).order)
    const order = place === 'before'
      ? (own + (left.length > 0 ? Math.max(...left) : own - 1)) / 2
      : (own + (right.length > 0 ? Math.min(...right) : own + 1)) / 2
    const at = this.field.filter((id) => this.state(id).order < order).length
    const id = this.spawn(spec, undefined, undefined, false, gauge, 1, { order, at })
    const state = this.state(id)
    if (state.maxHp !== undefined) this.currentHp.set(id, state.maxHp * hpRatio)
    this.toughnessLeft.set(id, this.maxToughness(id) * toughnessRatio)
    return id
  }

  /**
   * A linked summon enters its own next phase with its owner (`LinkedSummons.followsPhase`): as its own phase change (Max HP, a full
   * bar, its order from the start, its phase's `enter`). Nothing when it is not on the field or has no later phase.
   */
  followPhase(id: UnitId): void {
    const state = this.states.get(id)
    const phases = state?.spec.phases
    if (state === undefined || !this.has(id) || phases === undefined || state.phase >= phases.length) return
    this.enterPhase(id, state, phases)
  }

  /** Crowd control on an enemy ends now (a dispel of its STAT_CTRL): a pending Freeze or skipped turn, a recovery hold. */
  dispelControl(enemy: UnitId): void {
    this.requireEnemy(enemy)
    this.frozen.delete(enemy)
    this.skipping.delete(enemy)
    this.held.delete(enemy)
  }

  /**
   * What an attack deals as an enemy mechanic changes it (`AbsorbSummons`): read right after the attack's `enemyAction` (so an absorb
   * at its start counts). Returns the attack to use for its hits (multiplier / maxHpRatio changed), or the same one. Several scalers
   * apply in the order they were added (`StackShield`'s charge adds one).
   */
  addAttackScaler(scaler: (enemy: UnitId, attack: EnemyAttack) => EnemyAttack): void {
    this.attackScalers.push(scaler)
  }

  private readonly attackScalers: ((enemy: UnitId, attack: EnemyAttack) => EnemyAttack)[] = []

  /** Which allies an attack's Imprisonment may land on (`PairedSummons.mark`); default: every ally it hits. */
  setImprisonFilter(filter: (enemy: UnitId, attackId: string, ally: UnitId) => boolean): void {
    this.imprisonFilter = filter
  }

  private imprisonFilter: ((enemy: UnitId, attackId: string, ally: UnitId) => boolean) | undefined

  /**
   * From a full gauge, its next turn after `gauge` x a full action gauge (an appearance's InitialDelayRatio, a skill's DelayRatio);
   * `from`: the ratio already applied this turn (an extra action's DelayRatio replaces the earlier action's, keeping other changes).
   */
  private setGauge(id: UnitId, gauge: number, from = 1): void {
    if (gauge > from) this.timeline.delay(id, gauge - from)
    else if (gauge < from) this.timeline.advance(id, from - gauge)
  }

  /**
   * A new wave's enemies after the battle reset every gauge (a MoC wave change): each one's first turn after its `initialDelay` again.
   */
  applyInitialDelay(ids: readonly UnitId[]): void {
    for (const id of ids) if (this.has(id)) this.setGauge(id, this.specOf(id).initialDelay ?? 1)
  }

  /**
   * A mechanic sets the enemy's turn order (`TallyState`): `opening` once, then `pattern` repeating, from its next action (the game's
   * AIFlag set by an ability). Undefined puts its own order back (from the start).
   */
  setRotation(enemy: UnitId, rotation: { opening: readonly EnemyAttack[], pattern: readonly EnemyAttack[] } | undefined): void {
    this.requireEnemy(enemy)
    if (rotation === undefined) this.rotations.delete(enemy)
    else this.rotations.set(enemy, rotation)
    this.turnsTaken.set(enemy, 0)
  }

  /**
   * A mechanic moves the enemy's order (the game's AIFlag set by a Weakness Break, `BreakRotation`): from its next action `then` (its
   * attack ids) once, then its current pattern from step `at` (0: the start), then the pattern repeating.
   */
  jumpRotation(enemy: UnitId, then: readonly string[], at: number): void {
    const spec = this.specOf(enemy)
    const phase = spec.phases?.[this.state(enemy).phase - 1]
    const pattern = this.rotations.get(enemy)?.pattern ?? phase?.pattern ?? spec.profile.pattern
    const attacks = then.map((id) => {
      const a = spec.profile.attacks.find((x) => x.id === id)
      if (a === undefined) throw new Error(`${spec.name}: rotation jump attack "${id}" is not one of its attacks`)
      return a
    })
    this.setRotation(enemy, { opening: [...attacks, ...pattern.slice(Math.max(0, at))], pattern })
  }

  // ---------------------------------------------------------------- turns

  /**
   * This enemy's single-target / blast choices avoid `ally` while another ally stands (local fork 2026-12-14: the Harbinger's command
   * "Sam01CommandCaster" targets characters without Nemesis). Undefined clears it.
   */
  setAvoidedTarget(enemy: UnitId, ally: UnitId | undefined): void {
    this.requireEnemy(enemy)
    if (ally === undefined) this.avoidedTargets.delete(enemy)
    else this.avoidedTargets.set(enemy, ally)
  }

  /**
   * Takes an enemy off the line for now (`off`: no ally can select or hit it; it keeps its turns and keeps the wave going) or puts it
   * back at its place (spawn order). Local fork 2026-12-14: the Harbinger's Stings are selectable only during the Nemesis holder's
   * actions (src/battle/swarmState.ts).
   */
  setOffLine(id: UnitId, off: boolean): void {
    if (!this.has(id)) {
      this.offLine.delete(id)
      return
    }
    const at = this.field.indexOf(id)
    if (off) {
      if (at >= 0) {
        this.field.splice(at, 1)
        this.offLine.add(id)
      }
      return
    }
    if (!this.offLine.delete(id) || at >= 0) return
    const order = this.state(id).order
    const after = this.field.findIndex((other) => this.state(other).order > order)
    if (after < 0) this.field.push(id)
    else this.field.splice(after, 0, id)
  }

  /** The enemies off the line for now (`setOffLine`) still standing, in spawn order. */
  offLineStanding(): UnitId[] {
    return [...this.offLine].filter((id) => this.has(id)).sort((a, b) => this.state(a).order - this.state(b).order)
  }

  /** The attack ids of its pattern now (a mechanic's order, else its phase's, else its profile's). */
  patternIdsOf(enemy: UnitId): string[] {
    const spec = this.specOf(enemy)
    const phase = spec.phases?.[this.state(enemy).phase - 1]
    return (this.rotations.get(enemy)?.pattern ?? phase?.pattern ?? spec.profile.pattern).map((a) => a.id)
  }

  /** Taunt: this enemy's single-target choices all go to `ally` while it stands. Undefined clears it. */
  setForcedTarget(enemy: UnitId, ally: UnitId | undefined): void {
    this.requireEnemy(enemy)
    if (ally === undefined) this.forcedTargets.delete(enemy)
    else this.forcedTargets.set(enemy, ally)
  }

  /**
   * The attack this enemy will use on its next action: a lock-on's next attack (`lockOn`), else `opening` first, then the
   * pattern; a failed `conditional` swaps it.
   */
  nextAttack(enemy: UnitId, first = true): EnemyAttack {
    const locked = this.lockQueue.get(enemy)
    if (locked !== undefined && locked.length > 0 && !this.lockUsed.has(enemy)) return locked[0]!
    const set = this.nextSet.get(enemy)
    if (set !== undefined) return set
    return this.decide(enemy, this.rawStep(enemy), first && this.oneMoreOf(enemy) !== undefined).attack
  }

  /** The next step of its own order as written (opening, then pattern), before any condition is evaluated. */
  private rawStep(enemy: UnitId): EnemyAttack {
    const taken = this.requireEnemy(enemy)
    const spec = this.specOf(enemy)
    const phase = spec.phases?.[this.state(enemy).phase - 1]
    const set = this.rotations.get(enemy)
    const opening = set?.opening ?? phase?.opening ?? spec.opening ?? []
    const pattern = set?.pattern ?? phase?.pattern ?? spec.profile.pattern
    if (taken >= opening.length && pattern.length === 0) return IDLE
    return taken < opening.length ? opening[taken]! : pattern[(taken - opening.length) % pattern.length]!
  }

  /**
   * What a step of its order does now: a branch step (`EnemyAttack.branch`) picks its branch (`holdsOneMore`: the action is the first
   * of a turn that started holding OneMorePerTurn) and says whether the step is used up; any other step is used up, a failed
   * `conditional` swapped.
   */
  private decide(enemy: UnitId, step: EnemyAttack, holdsOneMore: boolean): { attack: EnemyAttack, advance: boolean } {
    const b = step.branch
    if (b === undefined) return { attack: this.swapped(enemy, step), advance: true }
    const yes = b.when === 'first-action' ? holdsOneMore
      : b.when === 'holds-state' ? this.holdsState(enemy, b.state ?? '')
        : b.when === 'allies-afflicted' ? this.afflictedProbe?.() === true
          : this.field.length < (b.fieldBelow ?? MAX_FIELD)
    const picked = yes ? b.then : b.else
    // A nested branch step (in the else position, without its own `!`) decides in turn; the outer branch says whether the step stays.
    const attack = picked.branch !== undefined ? this.decide(enemy, picked, holdsOneMore).attack : picked
    return { attack, advance: b.repeat !== (yes ? 'then' : 'else') }
  }

  /**
   * A mechanic used up the enemy's next step when it is `attackId` (the charge's release that its end cancels: `StackCounter`; the
   * game's AIFlag moved past it). A branch step counts by either branch. Returns whether a step was skipped.
   */
  skipStep(enemy: UnitId, attackId: string): boolean {
    if (!this.has(enemy)) return false
    const step = this.rawStep(enemy)
    const leaves = (s: EnemyAttack): string[] => (s.branch !== undefined ? [...leaves(s.branch.then), ...leaves(s.branch.else)] : [s.id])
    const ids = leaves(step)
    if (!ids.includes(attackId)) return false
    this.turnsTaken.set(enemy, this.requireEnemy(enemy) + 1)
    return true
  }

  /** Whether the enemy holds its shared state `key` (`SharedState`). */
  holdsState(enemy: UnitId, key: string): boolean {
    return this.sharedHeld.get(enemy)?.has(key) === true
  }

  /** `SharedState.enteredBy`: every enemy of this one's kind on the field that lacks a state this attack enters gets it. */
  private enterSharedStates(enemy: UnitId, attackId: string): void {
    const spec = this.specOf(enemy)
    for (const [key, st] of Object.entries(spec.sharedStates ?? {})) {
      if (st.enteredBy !== attackId) continue
      for (const other of this.field) {
        // The state is given by an ability on each one that aborts on STAT_CTRL / DisableAction / Break (Skill02_Phase02
        // AbortBehaviorFlags): a broken or frozen one does not get it (recording 06.42.19.30 8:04-8:10: the Pheasant still broken at the
        // other's Resonance used its own after its recovery).
        if (this.specOf(other).name !== spec.name || this.isBroken(other) || this.isFrozen(other)) continue
        let held = this.sharedHeld.get(other)
        if (held === undefined) this.sharedHeld.set(other, held = new Set())
        held.add(key)
      }
    }
  }

  /** `SharedState.assist`: how many other holders join this attack (they hold the state and can act), at most `max`; 0 for none. */
  assistsFor(enemy: UnitId, attack: EnemyAttack): { count: number, multiplier: number, energyRatio: number } {
    const spec = this.specOf(enemy)
    for (const [key, st] of Object.entries(spec.sharedStates ?? {})) {
      if (st.assist === undefined || st.assist.attack !== attack.id) continue
      const count = this.field.filter((o) => o !== enemy && this.specOf(o).name === spec.name && this.holdsState(o, key) &&
        !this.isBroken(o) && !this.isFrozen(o)).length
      return { count: Math.min(st.assist.max, count), multiplier: st.assist.multiplier, energyRatio: st.assist.energyRatio }
    }
    // `FamilyAssist` (Joy Ascendant's Jubilation): every other family member that can act adds `perMember` mini hits per main hit
    // (IN-GAME CHECK J37-5: "can act" read as not broken, not Frozen, no crowd control).
    for (const x of spec.interactions ?? []) {
      if (x.kind !== 'family-assist' || x.attack !== attack.id) continue
      const able = this.field.filter((o) => o !== enemy && x.family.includes(this.specOf(o).name) && !this.isBroken(o) && !this.isFrozen(o) && this.canActOutOfTurn(o)).length
      return { count: Math.min(x.max, x.perMember * able), multiplier: x.ratio * attack.multiplier, energyRatio: x.ratio }
    }
    return { count: 0, multiplier: 0, energyRatio: 0 }
  }

  /** A failed `conditional` swaps the attack (fewer than `fieldBelow` enemies on the field: the attack itself). */
  private swapped(enemy: UnitId, attack: EnemyAttack): EnemyAttack {
    const swap = this.specOf(enemy).conditional?.[attack.id]
    const step = swap !== undefined && !(this.field.length < swap.fieldBelow) ? swap.else : attack
    for (const rule of this.attackSwaps) {
      const id = rule(enemy, step.id)
      if (id === undefined) continue
      const other = this.profileOf(enemy).attacks.find((a) => a.id === id)
      if (other === undefined) throw new Error(`${this.specOf(enemy).name}: a mechanic swaps ${step.id} for "${id}", not one of its attacks`)
      return other
    }
    return step
  }

  /** Rules a mechanic adds that swap an enemy's next step for another of its attacks (an AI decision on a state of the mechanic). */
  private readonly attackSwaps: ((enemy: UnitId, attack: string) => string | undefined)[] = []

  /** Adds a swap rule: it returns the attack id to use instead of `attack`, or undefined to keep it (local fork 2026-12-14: Devour). */
  addAttackSwap(rule: (enemy: UnitId, attack: string) => string | undefined): void {
    this.attackSwaps.push(rule)
  }

  /** Resolves one enemy turn. Call from the timeline's turn handler when the unit is an enemy. */
  takeTurn(turn: TurnInfo): void {
    const enemy = turn.unit
    const hold = this.held.get(enemy)
    if (hold !== undefined) {
      // Kept Weakness Broken by a recovery hold: no action, and the next turn comes after the hold's delay (the gauge refilled by now).
      this.held.delete(enemy)
      // A pending skip ("unable to act until the start of its turn") ends with this turn, as at a frozen turn.
      this.skipping.delete(enemy)
      this.timeline.bus.emit('enemyTurnSkipped', { enemy, reason: 'break-extended' })
      this.setGauge(enemy, hold)
      return
    }
    if (this.frozen.has(enemy)) {
      // Frozen: no action this turn, and the next turn comes sooner. The gauge has refilled by now.
      this.frozen.delete(enemy)
      // A pending skip ("unable to act until the start of its turn") ends with this turn as well.
      this.skipping.delete(enemy)
      this.timeline.bus.emit('enemyTurnSkipped', { enemy, reason: 'frozen' })
      this.timeline.advance(enemy, THAW_ADVANCE)
      return
    }
    const skipped = this.skipping.get(enemy)
    if (skipped !== undefined) {
      // Unable to act until this turn starts: the turn passes. Freeze takes precedence above (it also clears it).
      this.skipping.delete(enemy)
      this.timeline.bus.emit('enemyTurnSkipped', { enemy, reason: skipped })
      return
    }
    if (this.leaveProbe?.(enemy) === true) {
      this.defeat(enemy, true)
      return
    }
    const spec = this.specOf(enemy)
    this.actingEnemy = enemy
    try {
      this.takeTurnActions(enemy, spec)
    } finally {
      this.actingEnemy = undefined
    }
    // Its turn end (OnPhase2): a lock on an ally holding Strong Reverberation, if none yet (`allyStronglyReverberated`).
    if (this.ccLockQuery !== undefined && this.has(enemy)) this.tryCcLock(enemy, this.ccLockQuery.shaken(), this.ccLockQuery.pick)
  }

  private takeTurnActions(enemy: UnitId, spec: EnemySpec): void {
    // Actions owed in this turn after the current one (`extraTurns`, `oneMorePerTurn`, `perTurn`); a cap guards against data that would loop.
    const holder = this.oneMoreOf(enemy)
    let owed = 1 + (holder?.extra ?? 0)
    // Actions from here that hold the game's `OneMore`: OneMorePerTurn adds it at the turn start, gone at the end of that action (LifeTime 1),
    // so the first action holds it; a skill that adds one with a longer LifeTime covers the actions after it (`ExtraTurns.holdsAfter`).
    let holding = holder !== undefined ? 1 : 0
    // The DelayRatio applied this turn so far: every action of the turn sets it in turn, so the last action's decides when the next turn
    // comes, as in a chain (local fork 2026-12-18, framework job as-n3-followups: recording rec-0023, the Silver Knight's [Skill11 1.5 +
    // Skill14 1.6] turn at RAV 15 -> next turn 130 = 15 + 1.6 x 72.15 AV, its [Skill02 1.0 + Skill05 1.25] turn at 319 -> 405 =
    // 319 + 1.25 x 68.7; the first action's ratio would give 123 / 388). A ratio left out is 1.
    const delay = { applied: 1 }
    for (let n = 0; owed > 0 && n < MAX_ACTIONS_PER_TURN && this.has(enemy); n++) {
      owed -= 1
      const holds = holding > 0
      holding = Math.max(0, holding - 1)
      const attack = this.takeAction(enemy, holds, delay)
      // A OneMore chain begun while holding the per-turn OneMore: the chain's own OneMore (the AI's AddModifier before its first skill)
      // merges with the held one (OneMore is Stacking Merge, LifeTime 1: GlobalModifier_Common_Specific.json), so the chain is that
      // extra action and no other follows (local fork 2026-12-18, framework job as-n3-calib: the Silver Knight's [Skill16 + Skill12 +
      // Skill15] turn alone in recording rec-0023, its plain turns with one Extra Action).
      if (attack.chain !== undefined && holds && holder !== undefined) owed = Math.max(0, owed - 1)
      const x = spec.extraTurns?.[attack.id] ?? 0
      const count = typeof x === 'number' ? x : holds ? x.first : x.other
      if (typeof x !== 'number') holding = Math.max(holding, (holds ? x.holdsAfter?.first : x.holdsAfter?.other) ?? 0)
      // A holder's OneMoreCount is SET by the skill (the extra actions left after it); otherwise the skill's actions add up.
      owed = holder !== undefined ? Math.max(owed, count) : owed + count
      // Its own OneMorePerTurn's removals and re-adds apply whether or not it holds it now (a stopped holder restarts).
      const own = spec.oneMorePerTurn
      if (holder !== undefined && (own?.stops?.includes(attack.id) === true || own?.endsTurn?.includes(attack.id) === true)) owed = 0
      this.applySkillOneMore(enemy, attack.id)
      // A Strong Reverberation lock's attack: its OneMorePerTurn is back from the next turn (the data's `stops` on Skill04 is the lock's
      // own removal, which OnPhase2 undoes once no lock is left).
      if (this.ccLockSpent === enemy) {
        this.oneMoreStopped.delete(enemy)
        this.ccLockSpent = undefined
        owed = 0
      }
    }
    if (spec.perTurn !== undefined && this.has(enemy)) {
      const pick = this.perTurnProbe?.(enemy)
      if (pick !== null) this.act(enemy, pick ?? spec.perTurn)
    }
  }

  /**
   * What using its skill `attackId` does to the enemy's own OneMorePerTurn for later turns (`OneMorePerTurn.stops` / `restarts`): as
   * its own action (`takeTurn`) or as the skill's abilities a mechanic inserts outside its turn (a state entered at a summon or by a
   * teammate's skill, a state's end: `TallyState.enteredBy` / `exitedBy`). A removal is applied before a re-add, as in the game's task order.
   */
  applySkillOneMore(enemy: UnitId, attackId: string): void {
    const own = this.specOf(enemy).oneMorePerTurn
    if (own?.stops?.includes(attackId) === true) this.oneMoreStopped.add(enemy)
    if (own?.restarts?.includes(attackId) === true) this.oneMoreStopped.delete(enemy)
  }

  /** A mechanic adds the enemy's own OneMorePerTurn back (its state's end re-adds the modifier: `StackCounter`), from its next turn. */
  restartOneMore(enemy: UnitId): void {
    this.oneMoreStopped.delete(enemy)
  }

  /**
   * The OneMorePerTurn this enemy holds now: a mechanic's grant (`grantOneMorePerTurn`), else its own (`EnemySpec.oneMorePerTurn`) from
   * its phase `fromPhase` and while no `stops` attack ended it; undefined when none.
   */
  oneMoreOf(enemy: UnitId): OneMorePerTurn | undefined {
    const granted = this.oneMoreGrants.get(enemy)
    if (granted !== undefined) return granted
    const own = this.specOf(enemy).oneMorePerTurn
    // A Strong Reverberation lock removed it (Skill04_Insert_Phase02, and OnPhase2 while the lock lasts).
    if (own === undefined || this.oneMoreStopped.has(enemy) || this.ccLocks.has(enemy) || this.state(enemy).phase < (own.fromPhase ?? 1)) return undefined
    return own
  }

  /**
   * A mechanic gives this enemy OneMorePerTurn (`extra` extra actions every turn: Hoolay's wolftroopers in Moon Rage), or takes the grant
   * away (undefined).
   */
  grantOneMorePerTurn(enemy: UnitId, extra: number | undefined): void {
    this.requireEnemy(enemy)
    if (extra === undefined || extra <= 0) this.oneMoreGrants.delete(enemy)
    else this.oneMoreGrants.set(enemy, { extra })
  }

  /**
   * One action from the enemy's own order: a lock-on's next attack, else the next pattern step (the step counts). Then what the
   * attack sets off: a lock-on it starts (`lockOn`) and the stage's `extra_actions` (acted at once).
   */
  private takeAction(enemy: UnitId, holdsOneMore: boolean, delay: { applied: number }): EnemyAttack {
    // Its DelayRatio sets when its next turn comes: from the full gauge at the turn's first action, after that relative to the ratio the
    // turn's earlier actions set; anything an action does to the gauge afterwards (a phase change's delay, a mechanic) stays on top.
    const setDelay = (attack: EnemyAttack): void => {
      const ratio = attack.delayRatio ?? 1
      this.setGauge(enemy, ratio, delay.applied)
      delay.applied = ratio
    }
    const spec = this.specOf(enemy)
    const ccLocked = this.ccLocks.get(enemy)
    const lockAttack = spec.strongReverberationLock
    if (ccLocked !== undefined && lockAttack?.held !== undefined) {
      // Heaven's Fall (UseSkill04, score 0.75 while locked): Skill04 on the locked ally if it still holds Strong Reverberation, else
      // Skill06; its AI counter does not move, so its pattern step is not used up. Then the lock ends and OneMorePerTurn comes back at
      // this turn's end (OnPhase2 re-adds it when no ally is left to lock on to).
      // An ally off the field (not targetable: Phainon's transformation) counts as gone: Skill06 by aggro (job pf-cc, [Design · small]).
      const standing = this.party.standing().includes(ccLocked)
      const attack = standing && this.ccLockQuery?.holds(ccLocked) === true ? lockAttack.held : (lockAttack.else ?? lockAttack.held)
      setDelay(attack)
      const before = this.forcedTargets.get(enemy)
      if (standing) this.forcedTargets.set(enemy, ccLocked)
      try {
        this.act(enemy, attack)
      } finally {
        if (before === undefined) this.forcedTargets.delete(enemy)
        else this.forcedTargets.set(enemy, before)
      }
      this.ccLocks.delete(enemy)
      this.ccLockSpent = enemy
      return attack
    }
    const locked = this.lockQueue.get(enemy)
    let attack: EnemyAttack
    const set = this.nextSet.get(enemy)
    if (locked !== undefined && locked.length > 0 && !this.lockUsed.has(enemy)) {
      attack = locked.shift()!
      this.lockUsed.add(enemy)
    } else if (set !== undefined) {
      // A mechanic's AIFlag (`setNextAttack`): this action only, its own order does not move.
      attack = set
      this.nextSet.delete(enemy)
    } else {
      const step = this.decide(enemy, this.rawStep(enemy), holdsOneMore)
      attack = step.attack
      if (step.advance) this.turnsTaken.set(enemy, this.requireEnemy(enemy) + 1)
    }
    setDelay(attack)
    this.act(enemy, attack)
    if (locked !== undefined && locked.length === 0 && this.lockQueue.get(enemy) === locked) this.endLock(enemy)
    const lock = spec.lockOn?.[attack.id]
    if (lock !== undefined && this.has(enemy) && lock.attacks.length > 0) {
      this.lockQueue.set(enemy, [...lock.attacks])
      this.lockUsed.delete(enemy)
      if (lock.spdPct !== 0) this.timeline.modifiers.apply({ id: LOCK_ON_SPD, target: enemy, source: enemy, spdPct: lock.spdPct })
    }
    // "acts again at once" (a stage's `extra_actions`): in the same turn.
    for (const extra of spec.extraActions?.[attack.id] ?? []) {
      if (this.has(enemy)) this.act(enemy, extra)
    }
    return attack
  }

  /** One enemy action: an attack, or a turn without damage (`target: 'none'`; a summon brings its `summons`). */
  private act(enemy: UnitId, attack: EnemyAttack): void {
    if (attack.chain !== undefined) {
      // One turn of several actions (a OneMore chain): each in order, each with its own condition checked when it comes.
      for (const part of attack.chain) if (this.has(enemy)) this.act(enemy, this.swapped(enemy, part))
      return
    }
    // Every action, with or without damage (a mechanic entered by one of its skills listens: `TallyState.enteredBy`).
    this.timeline.bus.emit('enemyAction', { enemy, attack: attack.id })
    this.enterSharedStates(enemy, attack.id)
    if (attack.punchline !== undefined && attack.punchline > 0) this.punchlineSink?.(attack.punchline, enemy)
    if (attack.target === 'none') {
      // A summon turn brings its summons, unless the stage's `skill-summons` says what this skill summons (src/battle/enemyMechanics.ts).
      const bySkill = this.specOf(enemy).interactions?.some((x) => (x.kind === 'skill-summons' || x.kind === 'paired-summons') && x.skill === attack.id) === true
      if (attack.kind === 'summon' && !bySkill) {
        for (const { spec, count } of this.specOf(enemy).summons ?? []) {
          for (let i = 0; i < count && this.field.length < MAX_FIELD; i++) this.spawn(spec, enemy)
        }
      }
      return
    }
    // `charactersOnly` (job pf-cc): AllLightTeam.RemoveServant, no memosprites.
    const allies = attack.charactersOnly === true ? this.party.standing().filter((u) => this.party.get(u).kind === 'character') : this.party.standing()
    if (allies.length === 0) return
    // An enemy mechanic's change to what it deals (`addAttackScaler`), then "distributed evenly among the targets" (`splitEvenly`):
    // the total multiplier (and Vulnerability) over the N units it hits, read now (the data's count of the alive targets).
    for (const scale of this.attackScalers) attack = scale(enemy, attack)
    if (attack.splitEvenly === true) {
      const n = allies.length
      attack = { ...attack, multiplier: attack.multiplier / n, ...(attack.allyDebuff !== undefined && { allyDebuff: { ...attack.allyDebuff, value: attack.allyDebuff.value / n } }) }
    }
    // (Neither changes the target; this keeps the type narrowed after the reassignment.)
    if (attack.target === 'none') return
    this.timeline.bus.emit('enemyAttack', { enemy, attack: attack.id })

    const shares = this.shares(enemy)
    const atk = this.profileOf(enemy).atk
    // Drawn targets (`drawAllyTargets`, the Monte Carlo option): the hits each ally takes in this attack, drawn by aggro.
    const drawn = this.allyDraws === undefined ? undefined : drawAllyHits(attack.target, allies.map((a) => shares.get(a) ?? 0), this.allyDraws, {
      hits: attack.hits, ...(attack.randomTargets !== undefined && { randomTargets: attack.randomTargets }), withMain: attack.target === 'aoe' && attack.mainMultiplier !== undefined,
    })
    // Holders of a shared state that join the attack (`SharedState.assist`): each one more hit on the same target.
    const assist = this.assistsFor(enemy, attack)
    const extraMain = assist.count * assist.multiplier
    // Work out every ally's share before applying any of it, so an ally downed by this attack
    // does not change what the others take from the same attack.
    const plan = allies.map((ally, i) => {
      const share = shares.get(ally) ?? 0
      let mainHits = 0
      let adjacentHits = 0
      if (drawn !== undefined) {
        mainHits = drawn[i]!.main
        adjacentHits = drawn[i]!.adjacent
      } else switch (attack.target) {
        case 'single':
          mainHits = share
          break
        case 'bounce':
          mainHits = share * attack.hits
          break
        case 'aoe':
          // "N random targets": each standing ally is one of them with chance min(1, N / allies).
          mainHits = attack.randomTargets !== undefined ? Math.min(1, attack.randomTargets / allies.length) : 1
          break
        case 'none':
          break
        case 'blast': {
          mainHits = share
          const left = allies[i - 1]
          const right = allies[i + 1]
          adjacentHits = (left ? shares.get(left) ?? 0 : 0) + (right ? shares.get(right) ?? 0 : 0)
          break
        }
      }
      const mitigation = (attack.ignoresDef === true ? 1 : this.defMultiplier(ally, enemy)) * this.party.damageTakenMultiplier(ally) * (this.outgoing?.(enemy) ?? 1)
      // An AoE with a main target (`mainMultiplier`): this ally is the main one with its aggro share.
      const main = attack.target === 'aoe' && attack.mainMultiplier !== undefined ? (drawn !== undefined ? (drawn[i]!.isMain ? 1 : 0) : share) * (attack.mainMultiplier - attack.multiplier) : 0
      const maxHp = this.party.get(ally).maxHp
      const byMaxHp = (attack.maxHpRatio ?? 0) + (attack.maxHpRatioInState !== undefined && this.inState(enemy) ? attack.maxHpRatioInState : 0)
      // The Max-HP part: a hit (mitigated), or fixed DMG (`fixedMaxHp`, the game's Atrophy DMG: no mitigation, past shields and redirects).
      const hpShare = mainHits * byMaxHp + adjacentHits * (attack.adjacentMaxHpRatio ?? 0)
      const fixed = attack.fixedMaxHp === true ? maxHp * hpShare : 0
      const damage = atk * mitigation * (mainHits * (attack.multiplier + extraMain) + adjacentHits * attack.adjacentMultiplier + main) +
        (attack.fixedMaxHp === true ? 0 : maxHp * mitigation * hpShare)
      const shielded = this.party.shield(ally) > 0
      // At least one hit: the bounce's hits each pick a target by aggro (independent); every other shape hits an ally at most once.
      const targeted = drawn !== undefined ? Math.min(1, mainHits + adjacentHits) : attack.target === 'bounce' ? 1 - (1 - share) ** attack.hits : Math.min(1, mainHits + adjacentHits)
      return { ally, hits: mainHits + adjacentHits, mainHits, damage, fixed, shielded, chance: Math.min(1, mainHits + adjacentHits), targeted }
    })

    if (this.timeline.bus.listened('enemyAttackPlanned')) this.emitPlanned(enemy, attack, allies, atk, extraMain)

    // "If the target has Shield, reduce this unit's Toughness instead" (`shieldToughness`), in expected value over the main hits: its
    // own reduction (layers cross, its own Break DMG per layer), "not below 1" on the last layer.
    const selfToughness = this.specOf(enemy).shieldToughness?.[attack.id]
    if (selfToughness !== undefined && selfToughness > 0) {
      const totalMain = plan.reduce((t, p) => t + p.mainHits, 0)
      const onShields = plan.reduce((t, p) => t + (p.shielded ? p.mainHits : 0), 0)
      if (totalMain > 0 && onShields > 0) this.reduceToughness(enemy, selfToughness * (onShields / totalMain), { floor: 1, by: enemy })
    }

    for (const { ally, hits, mainHits, damage, fixed, chance, targeted } of plan) {
      if (hits <= 0) continue
      // A memosprite that left earlier in this same attack (its owner downed by an earlier hit) is skipped.
      if (!this.party.has(ally)) continue
      this.party.takeDamage(ally, damage, enemy)
      if (fixed > 0 && this.party.has(ally)) this.party.takeFixedDamage(ally, fixed, enemy)
      // A memosprite defeated by this very attack has left the party: it gains no energy.
      if (this.party.has(ally)) this.party.gainEnergy(ally, hits * attack.energy + mainHits * assist.count * assist.energyRatio * attack.energy)
      this.timeline.bus.emit('allyHit', { unit: ally, enemy, attack: attack.id, hits, damage: damage + fixed, targeted })
      if (attack.dot !== undefined && this.party.has(ally) && !this.party.get(ally).downed) this.addDot(ally, enemy, attack.dot, chance)
      if (attack.allyDelay !== undefined && this.party.has(ally) && !this.party.get(ally).downed && this.timeline.has(ally)) this.timeline.delay(ally, attack.allyDelay * chance)
      if (attack.allyImprison !== undefined && this.party.has(ally) && !this.party.get(ally).downed && this.timeline.has(ally) &&
        this.imprisonFilter?.(enemy, attack.id, ally) !== false) this.imprisonSink?.(ally, enemy, attack.allyImprison, hits)
      if (this.allyCcSink !== undefined && this.party.has(ally) && !this.party.get(ally).downed && this.timeline.has(ally)) this.allyCcSink.hit(ally, enemy, attack, hits)
      if (attack.allyDebuff !== undefined && this.party.has(ally) && !this.party.get(ally).downed && this.timeline.has(ally)) this.debuffAlly(ally, enemy, attack.allyDebuff, chance)
    }
    if (this.allyCcSink !== undefined) this.allyCcSink.done(enemy, attack, new Map(plan.filter((p) => p.hits > 0).map((p) => [p.ally, p.hits])))
    this.timeline.bus.emit('enemyAttackDone', { enemy, attack: attack.id })
  }

  /**
   * `enemyAttackPlanned`: what one hit of each kind would deal to each ally, by the same formula `act` uses for its expected-value
   * shares (kept separate so the expected-value numbers do not move by a rounding).
   */
  private emitPlanned(enemy: UnitId, attack: EnemyAttack, allies: readonly UnitId[], atk: number, extraMain = 0): void {
    const forced = this.forcedTargets.get(enemy)
    const byMaxHp = (attack.maxHpRatio ?? 0) + (attack.maxHpRatioInState !== undefined && this.inState(enemy) ? attack.maxHpRatioInState : 0)
    const targets = allies.map((ally): PlannedTarget => {
      const m = this.party.get(ally)
      const mitigation = (attack.ignoresDef === true ? 1 : this.defMultiplier(ally, enemy)) * this.party.damageTakenMultiplier(ally) * (this.outgoing?.(enemy) ?? 1)
      const redirects = this.party.activeRedirects(ally)
      // `fixedMaxHp`: the Max-HP part unmitigated (as `act`); otherwise the expression as before (no rounding moves).
      const fixed = attack.fixedMaxHp === true
      return {
        ...(redirects.length > 0 && { redirects }),
        unit: ally,
        position: m.position,
        aggro: this.party.aggro(ally),
        main: fixed ? mitigation * atk * (attack.multiplier + extraMain) + m.maxHp * byMaxHp : mitigation * (atk * (attack.multiplier + extraMain) + m.maxHp * byMaxHp),
        adjacent: fixed ? mitigation * atk * attack.adjacentMultiplier + m.maxHp * (attack.adjacentMaxHpRatio ?? 0)
          : mitigation * (atk * attack.adjacentMultiplier + m.maxHp * (attack.adjacentMaxHpRatio ?? 0)),
        mainExtra: attack.target === 'aoe' && attack.mainMultiplier !== undefined ? mitigation * atk * (attack.mainMultiplier - attack.multiplier) : 0,
        ...(fixed && m.maxHp * byMaxHp > 0 && { mainFixed: m.maxHp * byMaxHp }),
        ...(fixed && m.maxHp * (attack.adjacentMaxHpRatio ?? 0) > 0 && { adjacentFixed: m.maxHp * (attack.adjacentMaxHpRatio ?? 0) }),
      }
    })
    const live = forced !== undefined && this.party.has(forced) && !this.party.get(forced).downed ? forced : undefined
    this.timeline.bus.emit('enemyAttackPlanned', { enemy, attack, at: this.timeline.now, ...(live !== undefined && { forced: live }), allies: targets })
  }

  /**
   * The enemy uses one of its attacks now, outside its turn order (a mechanic's inserted skill: a charge state's entry,
   * `ChargeState.enterAttack`; a counter, `StackCounter`; a rage counter's attack). Returns whether it acted: nothing happens if it is
   * not on the field, it has no such attack, or (unless `unblockable`) an `addActionBlock` rule blocks it.
   * The game's inserted ATTACKS (TurnInsertAbility at MonsterInsertAttackSelf / Others priority) carry `AbortBehaviorFlags`
   * [STAT_CTRL, Break, DisableAction]: under `DisableAction` the insert is aborted, not queued (Monster_W2_LycanKing_00 Skill05_Insert,
   * Monster_W4_Serpent_00 Skill05_Insert / Skill05ToStb_Insert; review EA-4). A state change inserted at MonsterChangePhase /
   * ChangeState priority without those flags (the Guide's Fragrance of Death, Monster_W4_Pollux_00_IF_Skill05_Phase01) runs anyway:
   * its caller passes `unblockable`.
   */
  useAttack(enemy: UnitId, attackId: string, options: { unblockable?: boolean } = {}): boolean {
    if (!this.has(enemy) || (options.unblockable !== true && !this.canActOutOfTurn(enemy))) return false
    const attack = this.profileOf(enemy).attacks.find((a) => a.id === attackId)
    if (attack === undefined) return false
    this.act(enemy, attack)
    return true
  }

  /**
   * An enemy debuff lands on an ally the attack hit with chance `hitChance` (`EnemyAttack.allyDebuff`, local fork 2026-12-13): the chance it
   * holds that enemy's debuff becomes 1 - (1 - before)(1 - p), p = `hitChance` x min(1, chance x (1 + Effect Hit Rate) x (1 - its Effect
   * RES)); the party carries value x that chance (DEF down: `Party.setDefReduction`; DMG taken up: a negative damage reduction) while the
   * modifier lasts (`turns` of its own turns, counted at their ends: IN-GAME CHECK ED1).
   */
  private debuffAlly(ally: UnitId, enemy: UnitId, d: NonNullable<EnemyAttack['allyDebuff']>, hitChance: number): void {
    const p = d.certain === true ? hitChance : hitChance * Math.min(1, d.chance * (1 + d.effectHitRate) * Math.max(0, 1 - this.allyEffectRes(ally)))
    if (!(p > 0)) return
    const id = `${ALLY_DEBUFF}${d.modifier}:${enemy}`
    const before = this.timeline.modifiers.has(ally, id) ? (this.debuffChance.get(`${ally}|${id}`) ?? 0) : 0
    const held = 1 - (1 - before) * (1 - p)
    // The modifier first: re-applying it may drop the old one (its listener clears the party's value), then the value.
    this.timeline.modifiers.apply({ id, target: ally, source: enemy, debuff: true, duration: { turns: d.turns, tick: 'turnEnd' } })
    this.debuffChance.set(`${ally}|${id}`, held)
    if (d.stat === 'def') this.party.setDefReduction(ally, id, d.value * held)
    else this.party.setDamageReduction(ally, id, -d.value * held)
  }

  /** An ally's Effect RES, for enemy debuffs (`debuffAlly`; the battle sets it from the kernel's stats; default 0). */
  private allyEffectRes: (ally: UnitId) => number = () => 0
  private readonly debuffChance = new Map<string, number>()
  setAllyEffectRes(read: (ally: UnitId) => number): void {
    this.allyEffectRes = read
  }

  /** One tick of an enemy DoT on an ally, in expected value (its layers, or the chance it holds it), after DEF and DMG taken. */
  private dotTick(ally: UnitId, dot: AllyDot): number {
    const m = this.party.get(ally)
    const hpShare = m.maxHp > 0 ? Math.max(0, m.hp) / m.maxHp : 0
    const level = this.known(dot.enemy) ? this.profileOf(dot.enemy).level : this.profile.level
    const def = this.party.effectiveDef(ally)
    const defMult = 1 - def / (def + 200 + 10 * level)
    return (dot.layers ?? dot.chance) * dot.atk * dot.multiplier * (1 + dot.hpScale * hpShare) * defMult * this.party.damageTakenMultiplier(ally)
  }

  /**
   * An enemy DoT from outside an attack's hits (`ally-dots`, local fork 2026-12-14: MoC 1037's Present Inebriated in Revelry), landing
   * with chance `chance` (the caller's aggro share, landing chance and pick already in it).
   */
  applyAllyDot(ally: UnitId, enemy: UnitId, dot: NonNullable<EnemyAttack['dot']>, chance: number): void {
    if (!this.party.has(ally) || this.party.get(ally).downed) return
    this.addDot(ally, enemy, dot, chance)
  }

  /** The chance an enemy debuff with base chance `base` and Effect Hit Rate `ehr` lands on an ally (its Effect RES; at most 1). */
  landChance(ally: UnitId, base: number, ehr: number): number {
    return Math.min(1, base * (1 + ehr) * Math.max(0, 1 - this.allyEffectRes(ally)))
  }

  /** Each enemy DoT on an ally deals `ratio` x one tick at once (a detonation); `keys` limits it to those DoTs. Returns the DMG dealt. */
  detonateAllyDots(ally: UnitId, ratio: number, keys?: readonly string[]): number {
    const dots = this.allyDots.get(ally)
    if (dots === undefined || !this.party.has(ally) || this.party.get(ally).downed) return 0
    let total = 0
    for (const [key, dot] of [...dots]) {
      if (keys !== undefined && !keys.includes(key)) continue
      const damage = ratio * this.dotTick(ally, dot)
      if (damage > 0) this.party.takeDamage(ally, damage, dot.enemy)
      total += damage
      if (!this.party.has(ally) || this.party.get(ally).downed) break
    }
    return total
  }

  /** Every enemy DoT on an ally is dispelled. */
  dispelAllyDots(ally: UnitId): void {
    this.allyDots.delete(ally)
  }

  /** The chance some ally holds an enemy DoT now (1 - the product of the chances each holds none). */
  anyAllyDotChance(): number {
    let none = 1
    for (const [ally, dots] of this.allyDots) {
      if (!this.party.has(ally) || this.party.get(ally).downed) continue
      for (const dot of dots.values()) none *= 1 - Math.min(1, dot.chance)
    }
    return 1 - none
  }

  /** The aggro share of each ally for `enemy`'s single-target attack now (its forced and avoided targets in it). */
  targetSharesOf(enemy: UnitId): ReadonlyMap<UnitId, number> {
    return this.shares(enemy)
  }

  /** An enemy DoT lands on an ally with chance `chance`: the chance it holds that DoT becomes 1 - (1 - before)(1 - chance). */
  private addDot(ally: UnitId, enemy: UnitId, dot: NonNullable<EnemyAttack['dot']>, chance: number): void {
    if (!(chance > 0)) return
    let dots = this.allyDots.get(ally)
    if (dots === undefined) this.allyDots.set(ally, (dots = new Map()))
    const old = dots.get(dot.key)
    const before = old?.chance ?? 0
    const layered = dot.layers !== undefined && dot.maxLayers !== undefined && dot.turns !== undefined
      ? { layers: Math.min(dot.maxLayers, (old?.layers ?? 0) + chance * dot.layers), turnsLeft: dot.turns }
      : {}
    dots.set(dot.key, { chance: 1 - (1 - before) * (1 - chance), multiplier: dot.multiplier, hpScale: dot.hpScale, atk: this.profileOf(enemy).atk, enemy, ...layered })
  }

  /** The chance an ally holds the enemy DoT `key` (0: none). */
  dotChance(ally: UnitId, key: string): number {
    return this.allyDots.get(ally)?.get(key)?.chance ?? 0
  }

  /** The expected layers of a layered enemy DoT `key` on an ally and its turns left (undefined: none, or not layered). */
  dotLayers(ally: UnitId, key: string): { layers: number, turnsLeft: number } | undefined {
    const dot = this.allyDots.get(ally)?.get(key)
    return dot?.layers === undefined || dot.turnsLeft === undefined ? undefined : { layers: dot.layers, turnsLeft: dot.turnsLeft }
  }

  /** The share of an enemy's damage that gets past an ally's DEF (the enemy's level; default: the first enemy's). */
  defMultiplier(ally: UnitId, enemy?: UnitId): number {
    const def = this.party.effectiveDef(ally)
    const level = enemy === undefined ? this.profile.level : this.profileOf(enemy).level
    return 1 - def / (def + 200 + 10 * level)
  }

  private shares(enemy: UnitId): Map<UnitId, number> {
    const forced = this.forcedTargets.get(enemy)
    // A forced target that cannot be targeted now (off the field: Phainon's transformation) leaves the attack to aggro (job pf-cc).
    const standing = this.party.standing()
    if (forced !== undefined && standing.includes(forced)) return new Map(standing.map((id) => [id, id === forced ? 1 : 0]))
    const shares = this.party.targetShares()
    const avoided = this.avoidedTargets.get(enemy)
    if (avoided === undefined || !shares.has(avoided)) return shares
    const rest = [...shares].filter(([id]) => id !== avoided).reduce((sum, [, x]) => sum + x, 0)
    if (!(rest > 0)) return shares
    return new Map([...shares].map(([id, x]) => [id, id === avoided ? 0 : x / rest]))
  }

  private state(id: UnitId): EnemyState {
    const state = this.states.get(id)
    if (state === undefined) throw new Error(`${id} is not an enemy`)
    return state
  }

  private requireEnemy(id: UnitId): number {
    const taken = this.turnsTaken.get(id)
    if (taken === undefined) throw new Error(`${id} is not an enemy`)
    return taken
  }
}

/** An enemy off the line for the whole fight (`Untargetable`). */
function untargetable(spec: EnemySpec): boolean {
  return spec.interactions?.some((x) => x.kind === 'untargetable') === true
}

/** An enemy whose turns follow its linked summon's (`TurnLink`). */
function turnLinked(spec: EnemySpec): boolean {
  return spec.interactions?.some((x) => x.kind === 'turn-link') === true
}
