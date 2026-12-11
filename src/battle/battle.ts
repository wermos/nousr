import type { PeriodModule } from '../periods/period'
import type { ModeScore, StageModeInstance, StageModeSetup } from '../modes/mode'
import type { AbilityUse, EngineEvents, TurnInfo, UnitId } from '../engine/events'
import type { EquipmentInstance, MemberEquipment } from '../equipment/equipment'
import { attackerEquipmentState, createEquipment, teammateEquipmentState } from '../equipment/equipment'
import type { Modifier, ModifierSpec } from '../engine/modifiers'
import { CHANCE_EPSILON } from '../engine/modifiers'
import { Timeline } from '../engine/timeline'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import type { CombatStats, DamageKernel, DamageRequest, DamageResult, ExtraHit, HitResult, InjectedBuff, KernelBuild, KernelTeammate, KernelUnit } from '../kernel/types'
import { EXTRA_ABILITY } from '../kernel/types'
import type { Kit, KitInstance } from '../kits/kit'
import type { LevelView } from '../levels/levels'
import type { RunWarning } from '../run/warnings'
import type { Condition, Element, Rule } from '../scenario/types'
import { BREAK_BASE_DELAY, ENTANGLEMENT_DELAY, Enemies, IMPRISONMENT_DELAY, IMPRISONMENT_SLOW } from './enemies'
import type { EnemyReport, EnemySpec, TargetStrategy } from './enemies'
import { type BigHelp, bigHelpInjectedBuffs } from '../stage/mechanics'
import { AHA_ID, Elation } from './elation'
import { checkHitSplit, critHitWeights, drawBounces, drawCritFactor, drawEvenly, RandomDraws, realizeRandomGroups } from './randomDraws'
import { EnemyMechanics } from './enemyMechanics'
import { GlobalPassives, type ActiveGlobalPassive, type GlobalPassiveRecord } from './globalPassives'
import { BASE_AGGRO, Party, removeDownedFromTimeline } from './party'

/**
 * Runs one team against N copies of an enemy profile for a number of cycles.
 *
 * Turn flow:
 * - Between any two actions, and before the first turn, the Ultimate window opens: the policy is
 *   read top to bottom and the first 'ultimate' rule that applies is used, repeatedly, until none does.
 * - On an ally's turn, the first non-Ultimate rule for that ally that applies is used. If none
 *   applies the battle stops with an error (DESIGN.md, S4). A kit whose `continuesTurn` says so keeps the turn open: the
 *   Ultimate window opens and the policy is read again for the same turn (Archer's Circuit Connection).
 * - On an enemy's turn it uses the next attack in its pattern.
 *
 * Damage: a kit says which enemies an attack hits, which hit of the kernel's ability each part is
 * (ability kind plus position in the kernel's hit list) and with what multiple. The kernel prices
 * every hit on its own, with that hit's own buffs. The runner turns a hit into damage per 100% of its
 * scaling stat (the kernel's damage over the multiple the kernel used for that hit), then multiplies
 * by the part's multiple (DESIGN.md, S9, K1, K11). An ability or hit the kernel does not have is an
 * error. The primary target is the middle enemy (K3). A bounce is split evenly across the enemies.
 *
 * Enemy HP (K10): every hit lowers the hit enemy's current HP, which may go below 0.
 *
 * Stages (local fork, 2026-12-04; `BattleSetup.stage`, framework/endgame/stage-sim-spec.md): every enemy has its own profile,
 * weaknesses and RES (the kernel is asked per enemy), enemies die at 0 HP and waves follow (`Enemies.settle`, run after every
 * top-level action and after every turn; an enemy brought to 0 HP leaves the field at once and a bounce's later hits go to the others,
 * see `attack` and DESIGN.md "Death"), the primary target follows `Targeting` (and a policy rule's `enemyTarget` for its own action), a
 * part aimed at an enemy that has left is re-aimed at the primary, and the battle ends when the last wave is cleared or every
 * character is downed. Enemy-profile battles are unchanged.
 */

export const MAX_SKILL_POINTS = 5

/** Guard on `KitInstance.continuesTurn`: more actions than this in one turn is a kit that never ends its turn. */
export const MAX_ACTIONS_PER_TURN = 50

/** The shared Imprisoned state (K24): a break's Imprisonment, Welt's Ultimate and technique all apply this one modifier. */
export const IMPRISONED = 'status.imprisoned'
/** Entanglement (a Quantum break), a debuff for 1 turn while it lasts (K24). */
export const ENTANGLED = 'status.entangled'
/** Freeze (an Ice break), a debuff until the frozen enemy's skipped turn ends (K24). */
export const FROZEN = 'status.frozen'

/** A presence probability counts as certain at this distance from 1. Inside a priced world every read is exactly 0 or 1. */
export const CERTAIN = 1 - 1e-9

/** Whether a probability from `Battle.presence`, `debuffChance` or `anyPresent` is a certainty (for a kernel switch built in a priced world). */
export function certain(probability: number): boolean {
  return probability >= CERTAIN
}

/** The expected value of `min(cap, N)` for a count N with `distribution` (`Battle.debuffCountDistribution`). */
export function expectedCapped(distribution: readonly number[], cap: number): number {
  return distribution.reduce((sum, p, k) => sum + p * Math.min(cap, k), 0)
}

/** More uncertain modifiers than this around one enemy make the debuff states too many to enumerate (2^n). */
export const MAX_UNCERTAIN_MODIFIERS = 14

/** Fribbels' id for Cyrene: its `cyreneActionExists` looks for this character in the request's team. */
export const CYRENE_KERNEL_ID = '1415'

/** Cyrene's ally-specific memosprite-skill effect on one ally (`Battle.cyreneEffect`). */
export interface CyreneEffect {
  /** Fribbels' `cyreneSpecialEffect` switch for the ally. */
  active: boolean
  /** Cyrene is E3 or above: the skill's Lv+1 values (Fribbels' `cyreneSpecialEffectEidolonUpgraded`). */
  upgraded: boolean
}

const worldKey = (modifier: Modifier): string => `${modifier.target}\u0000${modifier.id}`

export interface MemberSetup {
  /** The member's key from the scenario. Doubles as its unit id. */
  key: string
  kit: Kit
  eidolon: number
  affinitiveEidolon: boolean
  /**
   * The member's ability levels and traces (K15) with the character's level table, for a kit that models them. Left out (tests,
   * hand-built setups): everything at maximum, which a kit reads through `levelsOf`.
   */
  levels?: LevelView
  /**
   * Whether this member uses their technique before the battle (K31). Left out, `BattleSetup.start.techniques` decides, which is
   * the default for every member; a scenario run always sets it from the member's resolved `technique`.
   */
  technique?: boolean
  /** Out-of-combat stats. In-combat changes come from kits and modifiers. */
  stats: {
    maxHp: number
    def: number
    baseSpd: number
    spdFlat?: number
    energyRegen?: number
    /** Basic (out-of-combat) Effect RES as a fraction, from the kernel's basic stats. For equipment modules (Broken Keel). */
    effectRes?: number
    /**
     * Basic (out-of-combat) CRIT DMG as a fraction (0.5 base + traces + light cone + relics + always-on set parts), from the kernel's
     * basic stats. For a kit that reads the game's `CriticalDamageBase` (Bronya's Ultimate).
     */
    critDmg?: number
  }
  /** How the damage kernel knows this member. */
  kernel: { unit: KernelUnit, build: KernelBuild }
  /**
   * The modules for this member's light cone and sets (K4), from `resolveEquipment`. Left out, the member
   * has no modules and the kernel's own defaults stand, which switch conditional effects on: only for
   * tests whose kernel is fake or whose items have no conditional. A scenario run always resolves it, and
   * stops when an item has no module.
   */
  equipment?: MemberEquipment
}

export interface Member extends MemberSetup {
  /** Position in the party, 0 at the left. */
  index: number
  instance: KitInstance
  /** What this member's light cone and sets supply, one instance per module. Created before the kits. */
  equipmentInstances: EquipmentInstance[]
}

/**
 * An untargetable summon with its own action gauge (DESIGN.md, K6, first kind): Jing Yuan's Lightning-Lord.
 * It is a timeline unit owned by one member. It has no HP, no aggro and no place in the party, so enemies
 * never choose it and nothing damages it. Its turn is run by the owner's kit through `takeTurn`, never by the
 * policy; the Ultimate window opens before and after it as it does around an ally's turn. What it deals is
 * asked from the kernel as the owner's ability (`performAction` and `attack` with `attacker: owner`), so the
 * damage and the action log are credited to the owner. It leaves the timeline when the owner is downed, or
 * when the kit calls `removeSummon`.
 */
export interface SummonSpec {
  /** Its timeline unit id. Must not collide with a member or an enemy. Convention: `${owner}.${name}`. */
  id: UnitId
  /** The member that owns it, by key. */
  owner: string
  /**
   * The member the game counts it as a battle event OF, when that is not `owner` (the data's battle-event owner: Dan Heng PT's
   * Souldragon is created with `SpecifyCaster` = the Bondmate and moved with `ChangeBattleEventOwner` to each new one). Read only by
   * `summonsHeldBy` (what leaves the field with a member: Phainon's transformation sends away "teammates `.WithBattleEvent`"); the
   * kit that runs it, the credit for its damage, `ownerOf` and `summonsOf` stay with `owner`. Defaults to `owner`; changed with
   * `setSummonHolder`.
   */
  holder?: string
  /** The SPD that percentage buffs scale from. */
  baseSpd: number
  /**
   * A live base SPD (`UnitInit.baseSpdFn`): Khaslana's countdown, whose speed follows E1's kills. `baseSpd` is still the value for
   * the record. A change in what it returns keeps the gauge and rescales the time left.
   */
  baseSpdFn?: () => number
  spdPct?: number
  spdFlat?: number
  /** Starting gauge. Defaults to a full gauge. */
  gauge?: number
  /** Runs the summon's turn. Called with the gauge already refilled, like an ally's turn. */
  takeTurn(turn: TurnInfo): void
}

/**
 * Memosprites whose default is untargetable (DESIGN.md K6, second kind). The key is `MemospriteSpec.name`.
 * - netherwing: settled by Smitty (2026-11-14): enemies cannot target it; its in-game status is "Backup" (tooltip, 2026-11-15).
 *   It has real HP (it bears HP loss for allies).
 * - summer_songbirds: NOT in the set. Settled by Smitty (2026-11-15): no Backup / Out-of-Bounds tag, and a boss's "Target
 *   Locked On" and two enemy DoTs were on them in Memory of Chaos. The 2026-11-14 note ("cannot be targeted") was wrong.
 * - little_ica: NOT in the set. Settled by Smitty (2026-11-15, seen in Memory of Chaos): enemies target Little Ica and hit
 *   it (hsr-simulator marks it "backup", untargetable; that is wrong).
 * - demiurge: its own text says it "is considered as Out-of-Bounds" while on the field, and it has no SPD; untargetable.
 * A kit overrides it per memosprite with `MemospriteSpec.targetable`, and `Battle.setMemospriteTargetable` switches it later.
 */
export const UNTARGETABLE_MEMOSPRITES: Set<string> = new Set(['netherwing', 'demiurge'])

/**
 * A memosprite (DESIGN.md, K6, second kind): a party member with its own HP and aggro, and, when it has SPD, a unit on the
 * timeline. Its turn is run by the owner's kit through `takeTurn`, never by the policy. What it deals is priced as the owner's
 * ability: the kit calls `performAction(spec.id, ...)` (the log's actor is the memosprite, with the owner recorded) and
 * `attack({ attacker: owner, ability: 'MEMO_SKILL', ... })`, so the kernel prices it with the owner's stats and the damage is
 * credited to the owner. The Ultimate window opens before and after its turn as around an ally's. It leaves when its HP reaches
 * 0 (`memospriteRemoved` with reason 'hp'; it is not a downed character), when its owner is downed, or when the kit calls
 * `removeMemosprite`.
 *
 * With no `baseSpd` it is not on the timeline and acts only through extra turns its owner grants (`Battle.grantExtraTurn`):
 * Little Ica, Cyrene's Demiurge.
 */
export interface MemospriteSpec {
  /** Its unit id; collides with nothing. Convention: `${owner}.${name}`. */
  id: UnitId
  /** The member that owns it, by key. */
  owner: string
  /** Which memosprite it is, for the targetability default (`UNTARGETABLE_MEMOSPRITES`): 'netherwing', 'little_ica', ... */
  name: string
  /** Max HP, as the owner's kit computes it from the owner's stats. */
  maxHp: number
  /** Starting HP. Defaults to max HP. */
  hp?: number
  /** Defaults to the owner's DEF. */
  def?: number
  /** In BASE_AGGRO points: the game data's memosprite Aggro over 25 (Netherwing's 100 is 4). */
  baseAggro: number
  /** SPD that percentage buffs scale from. Leave out for a memosprite that is not on the timeline (acts only on extra turns). */
  baseSpd?: number
  spdPct?: number
  spdFlat?: number
  /** Starting gauge. Defaults to a full gauge. */
  gauge?: number
  /**
   * Put it on the timeline suspended (`Timeline.suspend`): it has its gauge but no place in the order until the kit calls
   * `timeline.resume(id)`. Needs `baseSpd`. For a memosprite that only joins the Action Order later (Summer Songbirds: in Fever).
   */
  suspended?: boolean
  /** Whether enemies can choose it. Defaults from `UNTARGETABLE_MEMOSPRITES` by `name`. */
  targetable?: boolean
  /** Position in the line (blasts); defaults to just after its owner (owner index + 0.5). */
  position?: number
  /** Runs its turn: a regular one when it has SPD, or an extra one. Called with the gauge already refilled, like an ally's turn. */
  takeTurn(turn: TurnInfo): void
}

/**
 * A battle-event unit: a unit on the action bar that is neither an ally nor an enemy and belongs to no member (Aha, the Elation
 * path's, src/battle/elation.ts). No HP, no aggro, no policy: its module runs its turn. The Ultimate window opens before and after its
 * turn as around any turn. It may be registered without a place on the timeline (`onTimeline: false`) and shown later
 * (`Battle.showBattleEvent`); extra turns granted to it (`Battle.grantExtraTurn`) are taken either way.
 */
/** What debuffs on an enemy do to any attacker's hit (`Battle.registerEnemyDebuffs`), as fractions: 0.2 is "takes 20% more DMG". */
export interface EnemyDebuffEffects {
  vulnerability: number
  defReduction: number
  resReduction: number
}

export interface BattleEventSpec {
  /** Its unit id. Must not collide with a member, summon, memosprite or enemy: use a dotted id ('elation.aha'). */
  id: UnitId
  baseSpd: number
  /** A live base SPD (`UnitInit.baseSpdFn`). */
  baseSpdFn?: () => number
  /** Put it on the timeline now (default true), with a full gauge. */
  onTimeline?: boolean
  takeTurn(turn: TurnInfo): void
}

/** A stage battle (`BattleSetup.stage`). */
export interface StageBattleSetup {
  id: string
  /** The waves, in battle order; each enemy with its own profile, weaknesses and RES. */
  waves: EnemySpec[][]
  targeting: TargetStrategy
  /** The mode's cycle limit for this stage, for `StageResult.withinLimit`. */
  cycleLimit?: number
  /** Aha's Big Help for every ally (the stage's values, `AHA_BIG_HELP_LV3`); left out, none. */
  bigHelp?: BigHelp
  /** The game mode's rules and score (Pure Fiction, Apocalyptic Shadow: src/modes); left out, a plain stage (MoC). */
  mode?: StageModeSetup
  /** Energy for a kill (the stage file's `kill_energy`); left out, `KILL_ENERGY`. */
  killEnergy?: KillEnergy
}

/**
 * Energy a character regenerates when its hit defeats an enemy (datamine audit 2026-12 B4). Game data:
 * Config/ConfigAbility/Avatar/Avatar_Common_Ability.json `Avatar_Common_PassiveSkill` adds `Local_SPAdd` (MDF_AddValue 10) to every
 * character; its OnTriggerDeath runs `ModifySPNew AddValue` (Energy Regeneration Rate applies) on the modifier's owner, the unit that
 * landed the killing blow, once per enemy defeated. A stage can change the amount (Pure Fiction: 5, `Local_SPAdd_Modify` of
 * BattleEvent 31001), which the generator writes as `kill_energy` (tools/gamedata/stages/kill-energy.mjs).
 * Memosprites (local fork, 2026-12-08): every memosprite config (Config/ConfigCharacter/Servant/Servant_*_Config.json `AbilityList`:
 * Aglaea's, Castorice's, Cyrene's, Evernight's, Hyacine's, Mem's, Robin's) runs `Avatar_Common_PassiveSkill` next to
 * `Servant_Common_PassiveSkill` (which only removes the memosprite with its owner), and Pure Fiction re-adds its 5 to every ally a
 * summon creates (`OnListenCharacterCreate`). So a memosprite's kill gives the same amount, and it goes to its owner: READING, the
 * memosprite shares its owner's energy bar (configs sync every property but SPD / HP to it, `SyncPropertyExceptList`, and team-wide
 * energy targets `AllTeammateOnlyAddSPOnceForServant`); IN-GAME CHECK KE2. No once-per-action limit: owner and memosprite killing in
 * one action each give it per kill.
 */
export interface KillEnergy {
  value: number
  scaledByErr: boolean
}
export const KILL_ENERGY: KillEnergy = { value: 10, scaledByErr: true }

/** What a stage battle adds to the result. */
export interface StageResult {
  id: string
  targeting: TargetStrategy
  cleared: boolean
  /** Action value when the last enemy was defeated. */
  clearedAt?: number
  /** The cycle the stage was cleared in (the in-game "cycles used"). */
  clearCycle?: number
  cycleLimit?: number
  /** Cleared, and in a cycle no later than the limit (true when cleared and the stage has no limit). */
  withinLimit: boolean
  waves: { wave: number, clearedAt?: number, cycle?: number }[]
  enemies: EnemyReport[]
  /** Damage that landed on enemies already at 0 HP or below. */
  overkill: number
  /** Aha's Big Help was on. */
  bigHelp: boolean
  /** The mode's score (Pure Fiction, Apocalyptic Shadow), when the stage has a mode module. */
  score?: ModeScore
}

export interface BattleSetup {
  members: MemberSetup[]
  policy: Rule[]
  profile: EnemyProfile
  enemyCount: number
  weaknesses: 'all' | Element[]
  cycles: number
  start: { energy: number, skillPoints: number, techniques: boolean }
  kernel: DamageKernel
  /** The MoC period module (src/periods) to attach after the kits are created; none when left out. */
  period?: PeriodModule
  /**
   * A real stage instead of `enemyCount` copies of `profile` (local fork). With it, `profile` and `enemyCount` are only
   * echoed in the result, and `weaknesses` is what `Battle.weaknesses` returns (the run passes the stage's common weaknesses);
   * every enemy's own list is `Battle.weaknessesOf`.
   */
  stage?: StageBattleSetup
  /**
   * The Monte Carlo option (local fork, 2026-12-09; DESIGN.md "Random targets on crowds"): random enemy targets are drawn with this
   * seed instead of split by their chance. Left out: expected value, unchanged.
   */
  random?: {
    seed: number
    /**
     * Also draw each damage hit's crit from the CRIT Rate the kernel priced it with (`HitResult.crit`; local fork 2026-12-10, DESIGN.md
     * "Crits and enemy targets drawn"). Off: crits stay expected value, as in the random-targets option alone.
     */
    crits?: boolean
    /** Also draw which ally an enemy's attack lands on, by aggro (`Enemies.drawAllyTargets`). Off: every ally takes its share. */
    allyTargets?: boolean
    /**
     * Also draw enemy crowd control on allies (local fork 2026-12-10, framework ledger 162; DESIGN.md "Ally Imprisonment"): an
     * attack's `allyImprison` rolls per hit on the ally; a landed one delays it, bars its Ultimate and costs its next turn. Off: none.
     */
    allyCc?: boolean
  }
  /**
   * The characters' account-wide passives this battle has (src/battle/globalPassives.ts, `resolveGlobalPassives`; local fork
   * 2026-12-10, DESIGN.md "Global passives"): attached after the kits, the period, the mode and the enemy mechanics. Left out: none.
   */
  globalPassives?: ActiveGlobalPassive[]
}

/**
 * Where an attack part lands. `scaling` is the multiple of the hit's scaling stat that the part
 * deals to an enemy it reaches (1.6 is 160%), as the in-game text gives it.
 */
export type HitShape =
  /** One enemy. Defaults to the primary target. */
  | { shape: 'single', scaling: number, target?: UnitId }
  /** One enemy at `scaling` and the enemies next to it at `adjacent`. */
  | { shape: 'blast', scaling: number, adjacent: number, target?: UnitId }
  /** Every enemy. */
  | { shape: 'aoe', scaling: number }
  /** `hits` hits of `scaling`, each on a random enemy: split evenly. */
  | { shape: 'bounce', scaling: number, hits: number }

/**
 * One part of an attack. `hit` is the position, from 0, of the kernel hit that sets this part's
 * buffs and damage per 100%, in the list the kernel returns for the attack's ability. Several parts
 * may share a hit (Acheron's Ultimate is one kernel hit made of many in-game hits).
 */
export type HitPart = HitShape & {
  hit: number
  /**
   * Marks the part as one slice of random-target hits (K17), so the battle can tell how likely each enemy is to be
   * hit at least once. Its damage and toughness are not changed: the kit still states them as the expected share.
   * Parts of one group (default group 'random') are the disjoint choices of ONE random hit, one part per possible
   * target: `chance` is the probability, per hit, that this part is the one that lands (1 / enemies), and `hits`
   * is how many such random hits the family stands for (it may be fractional). The enemies a part reaches (its
   * target, plus the neighbours if it is a blast with adjacent damage) are each hit by it with probability
   * `chance` per hit. A 'bounce' needs none of this: it is random by shape.
   */
  random?: { hits: number, chance: number, group?: string }
  /**
   * Toughness this part removes from each enemy it reaches (the main target, for a blast; each hit, for a
   * bounce, split evenly like its damage), in INTERNAL units, the unit of the profile's `toughness` and of the
   * three-number "toughness a/b/c" that `node tools/gamedata/kit-text.mjs` prints (a Basic ATK is 30; in game
   * and in Fribbels' `toughnessDmg` it is 10, so multiply those by 3). In that list a is the designated
   * target, b every enemy and c the adjacent ones. Left out: 0. Before Weakness Break Efficiency.
   */
  toughness?: number
  /** Blast only: toughness the adjacent enemies lose (c in the in-game list). Left out: 0. */
  adjacentToughness?: number
  /**
   * The part removes toughness whatever the enemy's weaknesses (Acheron's Ultimate always, and at E6 her Basic
   * ATK and Skill). Without it, the part removes toughness only from an enemy weak to the attacker's element.
   */
  ignoresWeakness?: boolean
  /**
   * The part is Additional DMG (Welt's Talent, Tribbie's Zone, Dan Heng PT's Bondmate hits, ...): damage that rides on
   * an attack or follows it but is not itself an attack. Listeners that react to "an ally attacked" skip these parts.
   * It changes no number: the damage is whatever kernel hit the part names.
   */
  additional?: boolean
  /**
   * A multiplier on this part's `scaling` that depends on the debuff state (K22), read once in each state ("world") the
   * enemy's debuffs can be in, with `Battle.presence`, `debuffCount` and the like returning exact 0 / 1 values there. The
   * part deals `scaling x weight` priced in that state, and the states are averaged by their probabilities. Use it for a
   * part that exists only in some states or scales with something random: Welt's Talent hit only against a Slowed enemy
   * (weight 1 or 0), Silver Wolf's E4 hit at 20% per debuff (weight min(5, debuffs)). That prices the hit in the state that
   * triggers it, which a plain `scaling` times a chance (the price averaged over all states) does not. The recorded
   * `damageDealt.scaling` is `scaling` times the mean weight. Must not ask the kernel.
   */
  worldWeight?: () => number
  /**
   * The in-game hits this part deals to each enemy it reaches (local fork 2026-12-11; DESIGN.md "One crit per in-game hit"): each
   * one's share of the part's multiple, in order, summing to 1, as the game splits the damage (`HitSplitRatio` of each damage task in
   * the ability config; a loop of N tasks at 1 / N is N equal shares). For a bounce, the hits of ONE bounce hit; for a random-target
   * part (K17), of one random hit. Left out: one in-game hit. Read only by the Monte Carlo crit draw (`BattleSetup.random.crits`: one
   * draw per in-game hit); the expected value, toughness and every other reader ignore it.
   */
  hitSplit?: readonly number[]
}

export interface AttackSpec {
  attacker: string
  /** Kernel ability kind whose hits the parts name: 'BASIC', 'SKILL', 'ULT', 'FUA', ... */
  ability: string
  parts: HitPart[]
  /**
   * The chance the attack happened at all (a proc in expected value: Silver Wolf LV.999's Top Loot Box; default 1). The parts already
   * state the expected damage and Toughness; this lowers every enemy's hit chance (`damageDealt.chance`, the action's hit record) to
   * chance x that, so what counts hits by chance (a tally state, a counter's 50% cut) sees a box that triggered with 8% as 8% of a hit.
   */
  chance?: number
  /**
   * An attack of its own inside another action (Silver Wolf LV.999's Top Loot Box from the Zone, during the ally action that spent the
   * Skill Point): mechanics that count per game attack count it apart from the action's other hits (`EnemyMechanics.tallyAttack`).
   */
  standalone?: boolean
  /**
   * The memosprite that deals this attack in game, when the kernel prices it as an ability of the owner that is not a `MEMO_` one
   * (local fork, 2026-12-07: Trailblazer (Remembrance)'s Ultimate is Mem's attack, priced as her `ULT`; the Mem half of her Enhanced
   * Basic ATK is her `BASIC` hit 1). `attacker` stays the owner, who is credited. A kill by it is a memosprite's kill
   * (`enemyDefeated.killer.memosprite`), as a `MEMO_` ability's is: its kill energy goes to the owner like any other (`KillEnergy`,
   * 2026-12-08), but "the wearer's kill" effects do not count it; and `attackResolved` carries it so that effects on "the memosprite
   * attacks" (Hero of Triumphant Song) see it. Left out: the attack is the attacker's own, unless its ability starts with `MEMO_`.
   */
  dealtBy?: UnitId
}

/**
 * Who attacks with which ability and hit, for a choice between enemies that depends on how the hit would be
 * priced against each of them (`Battle.highestHpAmong`). `hit` is the position from 0 in the kernel's list for
 * `ability`, as in `HitPart`.
 */
export interface HitPricing {
  attacker: string
  ability: string
  hit: number
}

/** Two prices are the same when they differ by less than this, as a share of the larger one. */
export const PRICE_TIE = 1e-9

/** Two enemies' HP are tied when they differ by less than this, as a share of the larger (at least 1). */
export const HP_TIE = 1e-9

export interface BattleResult {
  cycles: number
  enemyCount: number
  totalDamage: number
  /** Index 0 is cycle 1. */
  damageByCycle: number[]
  damageByMember: Record<string, number>
  /**
   * Damage that belongs to no logged action: booked with no action in progress and no `actionUsed` being answered (a Technique at
   * battle start, a reaction to an enemy's turn). `actions[].damage` summed plus this equals `totalDamage` (K35).
   */
  unattributedDamage: number
  /** Every ally action in order. */
  actions: EngineEvents['actionUsed'][]
  /** Allies that were downed. Non-empty fails the "no downed characters" objective. */
  downed: string[]
  /** The same allies as `downed`, in the same order, with the action value and cycle they were downed at. */
  downedAt: { member: string, at: number, cycle: number }[]
  /**
   * Damage per member and ability name, as `damageDealt.ability` names it (Break DMG and flat amounts included; a memosprite's
   * damage is under its owner). Every member of the team has an entry, possibly empty. Sums to `damageByMember`.
   */
  damageByAbility: Record<string, Record<string, number>>
  kernelCalls: number
  /** A stage battle's clear time, waves and enemies (`BattleSetup.stage`); absent for an enemy-profile battle. */
  stage?: StageResult
  /**
   * What the run says about its own numbers (K19). Today: an undecided "highest HP" tie that changed the
   * price of a hit (`Battle.highestHpAmong`), code `undecided-tie`. No team or enemy count is set here: the
   * runner in src/run adds them.
   */
  warnings: RunWarning[]
  /** What each global passive did (`BattleSetup.globalPassives`), in setup order; absent when the battle has none. */
  globalPassives?: GlobalPassiveRecord[]
  /**
   * Enemy Crowd Control on allies (the Monte Carlo option `random.allyCc`): landed, blocked by Firewall, resisted by a kit (immunity,
   * debuff block, guard), and removed by a dispel after landing; absent when it is off.
   */
  allyCrowdControl?: { landed: number, blocked: number, resisted: number, dispelled: number }
}

/** An undecided "highest HP" tie that priced differently, kept once per (attacker, ability, hit, tied set). */
interface TieRecord {
  pricing: HitPricing
  tied: UnitId[]
  prices: number[]
  chosen: UnitId
  at: number
  cycle: number
  count: number
}

/** Per debuffed enemy of a use, the probability that at least one debuff landed on it (K22). */
function debuffChances(frame: UseFrame): Record<UnitId, number> {
  const chances: Record<UnitId, number> = {}
  for (const enemy of frame.debuffed) chances[enemy] = Math.min(1, Math.max(0, 1 - (frame.debuffMiss.get(enemy) ?? 1)))
  return chances
}

/** An ability use the debuffs applied during it are recorded against (an action, an enemy action, a Technique entry). */
interface UseFrame {
  use: AbilityUse
  debuffed: Set<UnitId>
  /** Per enemy, the probability that NO debuff has landed on it so far in the use (K22). Absent: none applied. */
  debuffMiss: Map<UnitId, number>
}

interface ActionInProgress extends UseFrame {
  serial: number
  /** Who is acting (the `performAction` actor): the default `by` of skill point changes made inside it. */
  actor: UnitId
  at: number
  cycle: number
  skillPointsBefore: number
  /** Damage booked while this was the innermost action in progress. */
  damage: number
  enemiesHit: Set<UnitId>
  /** Per enemy, the probability that NO part of the action so far hit it (K17). Absent: not hit. */
  miss: Map<UnitId, number>
}

export class Battle {
  readonly timeline = new Timeline()
  readonly party: Party
  readonly enemies: Enemies
  readonly members: Member[]
  /**
   * The enemy that single-target and blast attacks aim at: the middle one for an enemy profile (K3); for a stage, `Targeting`
   * (it changes as enemies die and waves come, and a policy rule's `enemyTarget` overrides it for its action).
   */
  get primary(): UnitId {
    return this.enemies.primary
  }

  /** Team-wide buffs the battle itself adds to every kernel request (Aha's Big Help). Empty for an enemy-profile battle. */
  private readonly fieldBuffs: InjectedBuff[] = []
  /** The stage's game mode (Pure Fiction, Apocalyptic Shadow), created after the period; undefined otherwise. */
  private mode: StageModeInstance | undefined
  /** A stage's enemy-side mechanics (src/stage/interactions.ts) outside `Enemies`; none without any. */
  private enemyMechanics: EnemyMechanics | undefined
  /** The battle's global passives at work (`BattleSetup.globalPassives`). */
  private readonly globalPassives: GlobalPassives | undefined

  /** The global passives this battle has (`BattleSetup.globalPassives`; empty: none). */
  get activeGlobalPassives(): readonly ActiveGlobalPassive[] {
    return this.setup.globalPassives ?? []
  }

  private skillPointCount: number
  /** Skill Points the action in progress may use without paying (`waiveSkillPointCost`). */
  private waivedSkillPoints = 0
  private skillPointLimit = MAX_SKILL_POINTS
  private actionSerial = 0
  private current: ActionInProgress | undefined
  /**
   * The innermost ability use in progress, which the debuffs applied now are recorded against (DESIGN.md "Debuffs inflicted and ability
   * uses"): the action in progress, or an enemy action / Technique entry opened by `abilityUse` (which may sit inside an action).
   */
  private useFrame: UseFrame | undefined
  /** Serials of the ability uses that are not ally actions (enemy actions, Technique entries), from 1. */
  private useSerial = 0
  /**
   * The logged action whose `actionUsed` listeners are running: damage booked now, outside any action of its own, is a reaction
   * to it and is added to its `damage` (K35). Cleared inside a nested action's body, which books its own damage.
   */
  private reactingTo: { damage: number, serial: number } | undefined
  /** Damage booked with no action in progress and no `actionUsed` being answered (battle start, enemy turns). */
  private unattributed = 0
  private readonly kernelCache = new Map<string, DamageResult>()
  private kernelCalls = 0
  private readonly damageByCycle: number[]
  private readonly damageByMember: Record<string, number> = {}
  private readonly actionLog: EngineEvents['actionUsed'][] = []
  /** Per action serial: the DMG factors `scaleActionDamage` set on it, kept until its `actionUsed` listeners have run. */
  private readonly actionDamageScales = new Map<number, Array<{ attacker: string, factor: () => number }>>()
  /** `registerEnemyDebuffs`: kit and module debuffs on enemies, for hits no character makes. */
  private readonly enemyDebuffSources: Array<{ source: string, read: (enemy: UnitId) => Partial<EnemyDebuffEffects> }> = []
  /** `addWeaknessSource`: kit-applied Weaknesses (implants), as the chance an enemy holds one of an element now. */
  private readonly weaknessSources: Array<{ source: string, chance: (enemy: UnitId, element: Element) => number }> = []
  private readonly downed: string[] = []
  private readonly downedAt: { member: string, at: number, cycle: number }[] = []
  private readonly damageByAbility: Record<string, Record<string, number>> = {}
  private readonly tieRecords = new Map<string, TieRecord>()
  private readonly summonMap = new Map<UnitId, SummonSpec>()
  /** Cyrene's effect per ally (`cyreneEffect`, `setCyreneEffect`). */
  private readonly cyreneEffects = new Map<string, { active: boolean, source: string }>()
  private readonly memospriteMap = new Map<UnitId, MemospriteSpec>()
  private readonly battleEvents = new Map<UnitId, BattleEventSpec>()
  /**
   * The Elation path's shared state (src/battle/elation.ts, docs/elation.md): Punchline, Aha, Elation Skills, Certified Banger.
   * Created with the battle, before equipment and kits; it does nothing at all for a team that never gains Punchline.
   */
  readonly elation: Elation
  /** True while `kernelResult` is collecting the kits' and modules' state: the kernel must not be asked from there. */
  private collectingState = false
  /**
   * The debuff state ("world") being priced: the keys of the uncertain modifiers (presence below 1) that are present in
   * it. Set only while `kernelResult` collects state; undefined means reads give probabilities.
   */
  private world: ReadonlySet<string> | undefined
  /**
   * The Monte Carlo option's generator (`BattleSetup.random`; DESIGN.md "Random targets on crowds"); undefined in expected value.
   * Modes and kits that draw a random choice of their own read it; with undefined they keep their expected-value code.
   */
  readonly random: RandomDraws | undefined

  constructor(private readonly setup: BattleSetup) {
    if (setup.members.length === 0) throw new Error('A battle needs at least one member')
    this.random = setup.random === undefined ? undefined : new RandomDraws(setup.random.seed)
    this.party = new Party(this.timeline.bus, () => this.timeline.now)
    this.skillPointCount = Math.min(setup.start.skillPoints, MAX_SKILL_POINTS)
    this.damageByCycle = new Array<number>(setup.cycles).fill(0)

    // Allies first, so an ally wins an action-value tie against an enemy.
    // Aha's Big Help (stages with Voracity Corrosion): flat SPD, Max HP and DEF here; every stat also reaches the kernel as a
    // team-wide injected buff (`fieldBuffs`), so the priced damage and `combatStats` see them.
    const help = setup.stage?.bigHelp
    if (help) this.fieldBuffs.push(...bigHelpInjectedBuffs(help))
    setup.members.forEach((m, index) => {
      this.timeline.addUnit({ id: m.key, baseSpd: m.stats.baseSpd, spdFlat: (m.stats.spdFlat ?? 0) + (help?.spd ?? 0) })
      this.party.add({
        id: m.key,
        maxHp: m.stats.maxHp + (help?.hp ?? 0),
        def: m.stats.def + (help?.def ?? 0),
        baseAggro: BASE_AGGRO[m.kit.path],
        position: index,
        maxEnergy: m.kit.maxEnergy,
        energy: m.kit.maxEnergy * setup.start.energy,
        energyRegen: m.stats.energyRegen ?? 0,
      })
      this.damageByMember[m.key] = 0
      this.damageByAbility[m.key] = {}
    })
    this.enemies = setup.stage === undefined
      ? new Enemies(this.timeline, this.party, setup.profile, setup.enemyCount)
      : new Enemies(this.timeline, this.party, setup.profile, setup.enemyCount, { waves: setup.stage.waves, targeting: setup.stage.targeting })
    if (this.random !== undefined && setup.random?.allyTargets === true) this.enemies.drawAllyTargets(this.random)
    if (this.random !== undefined && setup.random?.allyCc === true) this.enemies.setImprisonSink((ally, _enemy, imprison, hits) => this.imprisonAlly(ally, imprison, hits))
    this.timeline.bus.on('unitDowned', ({ unit }) => this.imprisonedAllies.delete(unit))
    // `<member>.ultimates_this_wave` (policy quantity): counted per actor, restarted at each new wave.
    this.timeline.bus.on('actionUsed', (e) => {
      if (e.kind === 'ultimate') this.ultimatesThisWave.set(e.actor, (this.ultimatesThisWave.get(e.actor) ?? 0) + 1)
    })
    this.timeline.bus.on('waveStarted', () => this.ultimatesThisWave.clear())
    removeDownedFromTimeline(this.timeline)
    // Memory of Chaos (a plain stage, no mode module): a new wave starts the action order and the cycle in progress over. Every
    // unit's gauge is full again and the cycle ends one full cycle (150 AV in the first) after the wave appears; the cycle number
    // does not change. Seen in game (recording 2026.12.04 21.56.14.24, MoC 12 Node 2; framework/validation/ledger.md row 41): at
    // the wave change Silver Wolf LV.999 moved ahead of Yao Guang on the bar, and after the wave Yao Guang, Pearl, Aha and Sparxie
    // each took two more turns before the bar's cycle marker, which only fits a fresh 150 AV. A wave change in a later cycle also
    // gives a fresh 150 AV (recording 2026.12.04 20.54.45.18, 2:48, Archer team in cycle 2: Rin, SPD 143 and not advanced, took two
    // turns before the marker; ledger row 48). Suspended units (Phainon's transformation) get full gauges too and keep them when
    // they come back. Pure Fiction and Apocalyptic Shadow (mode modules) are left as they were.
    // Aha keeps its gauge (local fork, 2026-12-09; framework ledger, hoolay-gaps rows): in the MoC 1036 Node 1 6-cost showcase Aha (SPD 80, a
    // team with no Elation character) joins the bar at 125 AV and acts on that schedule across the wave change. IN-GAME CHECK EL-W1.
    if (setup.stage !== undefined && setup.stage.mode === undefined) {
      this.timeline.bus.on('waveStarted', ({ enemies: added }) => {
        this.timeline.resetGauges([AHA_ID])
        this.timeline.restartCycle()
        // The new wave's enemies keep their own first-turn delay (InitialDelayRatio; datamine audit B7).
        this.enemies.applyInitialDelay(added)
      }, { priority: 1000 })
    }
    this.timeline.bus.on('unitDowned', (e) => {
      this.downed.push(e.unit)
      this.downedAt.push({ member: e.unit, at: e.at, cycle: this.timeline.cycle })
      // A summon leaves with its owner (Lightning-Lord's text: "when Jing Yuan is knocked down ... disappear").
      for (const summon of [...this.summonMap.values()]) if (summon.owner === e.unit) this.removeSummon(summon.id)
      // A memosprite leaves with its owner. IN-GAME CHECK: assumed, as for the summon.
      for (const memosprite of [...this.memospriteMap.values()]) if (memosprite.owner === e.unit) this.removeMemosprite(memosprite.id, 'ownerDowned')
    })
    // Energy for a kill (`KillEnergy`): the character whose hit defeated the enemy, or whose memosprite's hit did; not a forced defeat.
    if (setup.stage !== undefined) {
      const kill = setup.stage.killEnergy ?? KILL_ENERGY
      this.timeline.bus.on('enemyDefeated', ({ killer }) => {
        if (killer === undefined || !this.party.has(killer.unit)) return
        this.party.gainEnergy(killer.unit, kill.value, { fixed: !kill.scaledByErr })
      })
    }
    // A memosprite at 0 HP is removed, and it is not a downed character (the objective is about characters).
    // Low priority: other listeners (a kit's Newbud, a relic) see the defeated memosprite before it is taken off the field.
    this.timeline.bus.on('memospriteDefeated', (e) => this.removeMemosprite(e.unit, 'hp'), { priority: -100 })

    this.elation = new Elation(this)
    // An enemy attack that "grants the target team Punchline" (stage attack field `punchline`): the team's pool.
    this.enemies.setPunchlineSink((n, enemy) => this.elation.gainPunchline(n, enemy))
    // Each enemy action is one ability use: debuffs inflicted in it (Jiaoqiu's Zone, a light cone's Burn on the attacker) count for it.
    this.enemies.setAbilityUseFrame((enemy, body) => { this.abilityUse('enemyAction', enemy, body) })
    // Kits are created last: they may look at the whole field and subscribe to events.
    this.members = setup.members.map((m, index) => ({
      ...m,
      index,
      instance: undefined as unknown as KitInstance,
      equipmentInstances: [] as EquipmentInstance[],
    }))
    // Equipment first: a kit may look at what the field already has. Modules read the kits' instances only
    // when they are asked for state, never while they are created.
    for (const member of this.members) member.equipmentInstances = createEquipment(this, member)
    for (const member of this.members) member.instance = member.kit.create(this, member)
    // The period last: it may look at every kit and equipment module.
    setup.period?.create(this)
    // The stage's game mode after the period (it may listen to the same events and adds its own battle events).
    this.mode = setup.stage?.mode?.create(this)
    // Enemy-side mechanics from the stage data (summon timers, super armor, ...), after the mode.
    this.enemyMechanics = setup.stage !== undefined && EnemyMechanics.needed(this) ? new EnemyMechanics(this) : undefined
    this.globalPassives = setup.globalPassives !== undefined && setup.globalPassives.length > 0 ? new GlobalPassives(this, setup.globalPassives) : undefined
    this.checkPolicy()
  }

  /**
   * The stage mode's rules on `enemy` that do not depend on the attacker (Steadfast Safeguard, ...): for a hit no kit prices (an ally
   * battle event's, an enemy's own death blast; src/battle/enemyMechanics.ts). Buffs aimed at one damage type are left out.
   */
  modeBuffsOn(enemy: UnitId): InjectedBuff[] {
    return (this.mode?.injectedBuffs?.('', enemy) ?? []).filter((b) => b.damageType === undefined && b.abilityKind === undefined)
  }

  // ---------------------------------------------------------------- what kits use

  /** The team's Skill Points, plus any that `waiveSkillPointCost` lets the action in progress use without paying. */
  get skillPoints(): number {
    return this.skillPointCount + this.waivedSkillPoints
  }

  /**
   * Runs `body` (a kit action's `use`) with up to `points` Skill Points of its cost waived (local fork, 2026-12-10, for Cerydra's
   * Coup de Main: of the Skill and its copy, one costs none; the data's `BPNeed` 0): while it runs, `skillPoints` counts them as
   * available and `spendSkillPoints` takes them first. A waived point is not consumed: it changes nothing and emits no
   * `skillPointsChanged`, so effects that count consumed Skill Points do not count it. Whatever `body` leaves unused is dropped.
   */
  waiveSkillPointCost<T>(points: number, body: () => T): T {
    if (!(points >= 0)) throw new Error(`waiveSkillPointCost needs a non-negative amount, got ${points}`)
    const outer = this.waivedSkillPoints
    this.waivedSkillPoints = points
    try {
      return body()
    } finally {
      this.waivedSkillPoints = outer
    }
  }

  /** The current skill point limit: MAX_SKILL_POINTS plus every `raiseSkillPointCap` (Archer, Rin Tohsaka, Sparkle). */
  get skillPointCap(): number {
    return this.skillPointLimit
  }

  /** Raises the skill point limit for the rest of the battle (a kit's "increases the maximum Skill Points by n"). */
  raiseSkillPointCap(by: number): void {
    if (!(by >= 0)) throw new Error(`raiseSkillPointCap needs a non-negative amount, got ${by}`)
    this.skillPointLimit += by
  }

  /**
   * `by`: the unit that recovers them; left out, the actor of the action in progress (undefined outside one).
   * Emits `skillPointsChanged` with the amount actually added (capped), also when that is 0.
   */
  gainSkillPoints(n: number, by?: UnitId): void {
    const before = this.skillPointCount
    this.skillPointCount = Math.min(this.skillPointLimit, this.skillPointCount + n)
    this.timeline.bus.emit('skillPointsChanged', {
      by: by ?? this.current?.actor, requested: n, delta: this.skillPointCount - before, before, after: this.skillPointCount,
      at: this.timeline.now,
    })
  }

  /**
   * Skill Points consumed from `by`'s own offset resource instead of the team's pool ("Thrill ... can be used to offset Sparxie's Skill
   * Point consumption. Consuming Thrill is considered as consuming Skill Points"). The pool does not change; `skillPointsChanged` is
   * emitted with `delta: -n`, `offset: resource` and the pool as `before` / `after`, so every effect that counts consumed Skill
   * Points (Tengoku@Livestream, Sparkle's Figment) counts these. The kit keeps the resource itself.
   */
  consumeSkillPointOffset(n: number, by: UnitId, resource: string): void {
    if (!(n > 0)) throw new Error(`consumeSkillPointOffset needs a positive amount, got ${n}`)
    this.timeline.bus.emit('skillPointsChanged', {
      by, requested: -n, delta: -n, before: this.skillPointCount, after: this.skillPointCount, at: this.timeline.now, offset: resource,
    })
  }

  /** `by` as for `gainSkillPoints`. Emits `skillPointsChanged` with a negative delta. */
  spendSkillPoints(n: number, by?: UnitId): void {
    // Points waived for the action in progress (`waiveSkillPointCost`) go first, and are not consumed.
    const waived = Math.min(n, this.waivedSkillPoints)
    this.waivedSkillPoints -= waived
    n -= waived
    if (n <= 1e-9) return
    if (n > this.skillPointCount + 1e-9) throw new Error(`Tried to spend ${n} skill points with ${this.skillPointCount}`)
    const before = this.skillPointCount
    this.skillPointCount = Math.max(0, this.skillPointCount - n)
    this.timeline.bus.emit('skillPointsChanged', {
      by: by ?? this.current?.actor, requested: -n, delta: this.skillPointCount - before, before, after: this.skillPointCount,
      at: this.timeline.now,
    })
  }

  /** Puts an untargetable summon on the timeline (see `SummonSpec`). */
  addSummon(spec: SummonSpec): void {
    if (!this.members.some((m) => m.key === spec.owner)) throw new Error(`Summon ${spec.id}: no member "${spec.owner}" to own it`)
    if (this.party.get(spec.owner).downed) throw new Error(`Summon ${spec.id}: its owner ${spec.owner} is downed`)
    if (this.summonMap.has(spec.id) || this.timeline.has(spec.id)) throw new Error(`Summon ${spec.id}: that unit is already on the timeline`)
    if (spec.holder !== undefined && !this.members.some((m) => m.key === spec.holder)) throw new Error(`Summon ${spec.id}: no member "${spec.holder}" to hold it`)
    this.summonMap.set(spec.id, { ...spec })
    this.timeline.addUnit({
      id: spec.id,
      baseSpd: spec.baseSpd,
      ...(spec.baseSpdFn !== undefined && { baseSpdFn: spec.baseSpdFn }),
      ...(spec.spdPct !== undefined && { spdPct: spec.spdPct }),
      ...(spec.spdFlat !== undefined && { spdFlat: spec.spdFlat }),
      ...(spec.gauge !== undefined && { gauge: spec.gauge }),
    })
  }

  /** Takes a summon off the timeline. A summon that is already gone is ignored. */
  removeSummon(id: UnitId): void {
    if (!this.summonMap.delete(id)) return
    if (this.timeline.has(id)) this.timeline.removeUnit(id)
  }

  isSummon(id: UnitId): boolean {
    return this.summonMap.has(id)
  }

  /** Moves a summon to another member as its battle-event holder (`SummonSpec.holder`). A summon that is gone is ignored. */
  setSummonHolder(id: UnitId, holder: string): void {
    const summon = this.summonMap.get(id)
    if (!summon) return
    if (!this.members.some((m) => m.key === holder)) throw new Error(`Summon ${id}: no member "${holder}" to hold it`)
    summon.holder = holder
  }

  /**
   * The ids of the summons on the field that the game counts as `member`'s battle events (`SummonSpec.holder`, else the owner).
   * Read-only.
   */
  summonsHeldBy(member: string): UnitId[] {
    return [...this.summonMap.values()].filter((s) => (s.holder ?? s.owner) === member).map((s) => s.id)
  }

  /** Registers a battle-event unit (see `BattleEventSpec`). */
  addBattleEvent(spec: BattleEventSpec): void {
    if (this.battleEvents.has(spec.id) || this.timeline.has(spec.id) || this.setup.members.some((m) => m.key === spec.id)) {
      throw new Error(`Battle event ${spec.id}: that unit id is already in use`)
    }
    this.battleEvents.set(spec.id, spec)
    if (spec.onTimeline ?? true) this.showBattleEvent(spec.id)
  }

  /** Puts a registered battle event on the timeline with a full gauge. One that is already there is left alone. */
  showBattleEvent(id: UnitId): void {
    const spec = this.battleEvents.get(id)
    if (!spec) throw new Error(`${id} is not a battle event`)
    if (this.timeline.has(id)) return
    this.timeline.addUnit({ id, baseSpd: spec.baseSpd, ...(spec.baseSpdFn !== undefined && { baseSpdFn: spec.baseSpdFn }) })
  }

  isBattleEvent(id: UnitId): boolean {
    return this.battleEvents.has(id)
  }

  /**
   * Puts a memosprite on the field (see `MemospriteSpec`): a party member, and a timeline unit when it has SPD. A kit calls it
   * when its ability summons one, and again for each new summoning (a removed id may be added again). Emits `memospriteAdded`.
   */
  addMemosprite(spec: MemospriteSpec): void {
    const owner = this.members.find((m) => m.key === spec.owner)
    if (!owner) throw new Error(`Memosprite ${spec.id}: no member "${spec.owner}" to own it`)
    if (this.party.get(spec.owner).downed) throw new Error(`Memosprite ${spec.id}: its owner ${spec.owner} is downed`)
    if (this.memospriteMap.has(spec.id) || this.summonMap.has(spec.id) || this.timeline.has(spec.id) || this.party.has(spec.id)) {
      throw new Error(`Memosprite ${spec.id}: that unit is already on the field`)
    }
    if (spec.suspended && spec.baseSpd === undefined) {
      throw new Error(`Memosprite ${spec.id}: suspended needs a baseSpd (it is not on the timeline)`)
    }
    this.party.add({
      id: spec.id,
      kind: 'memosprite',
      maxHp: spec.maxHp,
      def: spec.def ?? this.party.get(spec.owner).def,
      baseAggro: spec.baseAggro,
      position: spec.position ?? owner.index + 0.5,
      targetable: spec.targetable ?? !UNTARGETABLE_MEMOSPRITES.has(spec.name),
      ...(spec.hp !== undefined && { hp: spec.hp }),
    })
    this.memospriteMap.set(spec.id, spec)
    if (spec.baseSpd !== undefined) {
      this.timeline.addUnit({
        id: spec.id,
        baseSpd: spec.baseSpd,
        ...(spec.spdPct !== undefined && { spdPct: spec.spdPct }),
        ...(spec.spdFlat !== undefined && { spdFlat: spec.spdFlat }),
        ...(spec.gauge !== undefined && { gauge: spec.gauge }),
      })
      if (spec.suspended) this.timeline.suspend(spec.id)
    }
    this.timeline.bus.emit('memospriteAdded', { unit: spec.id, owner: spec.owner, at: this.timeline.now })
  }

  /** Takes a memosprite off the field and drops its modifiers, redirect and backup rules and queued extra turns. One that is already gone is ignored. */
  removeMemosprite(id: UnitId, reason: EngineEvents['memospriteRemoved']['reason'] = 'removed'): void {
    const spec = this.memospriteMap.get(id)
    if (!spec) return
    this.memospriteMap.delete(id)
    if (this.timeline.has(id)) this.timeline.removeUnit(id)
    else {
      this.timeline.cancelExtraTurns(id)
      this.timeline.modifiers.removeAllOn(id)
    }
    if (this.party.has(id)) this.party.remove(id)
    this.timeline.bus.emit('memospriteRemoved', { unit: id, owner: spec.owner, reason, at: this.timeline.now })
  }

  /**
   * Whether a Technique effect the config gates on `ByIsMazeSkillAffectCurrentWave` reaches wave `wave` (1 = the first) (local fork,
   * 2026-12-07). Such effects sit in an `OnEnterBattle` callback, which the game runs at every wave's entry; a kit whose config also
   * checks `ByCompareWaveCount` (Archer's Charge, Fu Xuan's Matrix, her A2 trace) stays first-wave only, while one with only this
   * predicate (Trailblazer (Remembrance)'s 50% delay) asks here for each later wave. Wave 1: always. A later wave of a Memory of Chaos
   * stage (no mode module): yes, seen in two showcase recordings (framework/validation/showcases archer-3cost-hoolay /
   * archer-6cost-hoolay: Hoolay's first turn at 57 = 1.5 x 37.9 AV at wave 2, and the Technique's Ice hit). A Pure Fiction or
   * Apocalyptic Shadow stage's later waves: no (not seen; IN-GAME CHECK). A battle with no stage has one wave.
   */
  techniqueAffectsWave(wave: number): boolean {
    if (wave <= 1) return true
    return this.setup.stage !== undefined && this.setup.stage.mode === undefined
  }

  /** Whether enemies can choose the memosprite from now on (the per-memosprite switch; see `UNTARGETABLE_MEMOSPRITES`). */
  setMemospriteTargetable(id: UnitId, targetable: boolean): void {
    if (!this.memospriteMap.has(id)) throw new Error(`${id} is not a memosprite on the field`)
    this.party.setTargetable(id, targetable)
  }

  isMemosprite(id: UnitId): boolean {
    return this.memospriteMap.has(id)
  }

  /** The member key that owns a member (itself), a summon or a memosprite; undefined for anything else. */
  ownerOf(id: UnitId): string | undefined {
    if (this.members.some((m) => m.key === id)) return id
    return this.summonMap.get(id)?.owner ?? this.memospriteMap.get(id)?.owner
  }

  /** The ids of the memosprites on the field that `owner` owns. Read-only. */
  memospritesOf(owner: string): UnitId[] {
    return [...this.memospriteMap.values()].filter((s) => s.owner === owner).map((s) => s.id)
  }

  /** Inserted actions queued at battle entry (`insertAtBattleStart`); undefined once they have run. */
  private battleStartInserts: Array<() => void> | undefined = []

  /**
   * The turn in progress (any unit's, regular or extra) and whether its unit, a character, has taken an action in it yet; undefined
   * outside a turn (battle entry). Read by the policy quantity `<member>.acted_this_turn` (local fork, 2026-12-09).
   */
  private turnInProgress: { unit: UnitId, acted: boolean } | undefined

  /**
   * Queues an action the game inserts when the battle is entered (K37: `TurnInsertAction` from an `OnEnterBattle` callback, e.g. Dan
   * Heng • Permansor Terrae's Technique Skill). Call it from `onBattleStart`. The queued bodies run in queue order after every
   * member's `onBattleStart` (so after every battle-start effect a kit models there) and before the first Ultimate window and the
   * first turn; each body performs its own action (`performAction`) or a Technique hit (`techniqueAttack`). It is not a turn: no
   * gauge, no turn events.
   */
  insertAtBattleStart(body: () => void): void {
    if (this.battleStartInserts === undefined) throw new Error('insertAtBattleStart: the battle has already started (call it from onBattleStart)')
    this.battleStartInserts.push(body)
  }

  /**
   * An ally's Technique hit at the start of wave `wave` (the game: `DamageByAttackProperty` with AttackType Maze in an `OnEnterBattle`
   * callback, e.g. the Trailblazer (Remembrance)'s): `spec` is dealt outside any action (its damage is unattributed: no `actionUsed`,
   * no energy, no Skill Point), then `techniqueAttack` is emitted for kits that react to any attack of a teammate (Archer's Talent).
   * Call it at battle entry from an `insertAtBattleStart` body (after every member's `onBattleStart`), or from a `waveStarted` listener.
   */
  techniqueAttack(spec: AttackSpec, wave: number): number {
    if (this.current !== undefined) throw new Error(`techniqueAttack: ${spec.attacker}'s Technique hit came inside an action`)
    const dealt = this.attack(spec)
    this.timeline.bus.emit('techniqueAttack', { attacker: spec.attacker, wave, at: this.timeline.now })
    return dealt
  }

  /**
   * Declares that the action in progress, by `actor`, is aimed at the ally `target` (an ability "on one ally character"): emits
   * `allyTargeted`. For equipment that reacts to it (Elation Brimming With Blessings). Must be called inside the actor's action.
   */
  targetAlly(actor: UnitId, target: UnitId): void {
    const serial = this.current?.serial
    if (serial === undefined) throw new Error(`targetAlly: ${actor} declared a target outside an action`)
    if (!this.isAlly(target)) throw new Error(`targetAlly: ${target} is not an ally`)
    this.timeline.bus.emit('allyTargeted', { actor, target, serial, at: this.timeline.now })
  }

  /**
   * Gives a unit (a member, a summon or a memosprite) an extra turn: taken right after the action in progress resolves, with
   * the Ultimate window around it like any turn, and without touching its gauge. For a memosprite with no SPD it is the only
   * way it acts. Several grants queue in order. A unit that has left the field by then does not take it.
   */
  grantExtraTurn(unit: UnitId): void {
    if (!this.isAlly(unit) && !this.summonMap.has(unit) && !this.battleEvents.has(unit)) {
      throw new Error(`Extra turn for ${unit}: not an ally, memosprite, summon or battle event`)
    }
    this.timeline.grantExtraTurn(unit)
  }

  /** The ids of the summons on the field that `owner` (a member key) owns, from each summon's `SummonSpec.owner`. Read-only. */
  summonsOf(owner: string): UnitId[] {
    return [...this.summonMap.values()].filter((s) => s.owner === owner).map((s) => s.id)
  }

  /**
   * The scenario's enemy weaknesses: 'all', or the list of elements every enemy is weak to. Read-only. For a stage, the
   * elements EVERY enemy of the stage is weak to (the run passes that); one enemy's own list is `weaknessesOf`.
   */
  get weaknesses(): 'all' | readonly Element[] {
    return this.setup.weaknesses
  }

  /** The elements `enemy` is weak to: its own list in a stage, the scenario's setting for an enemy profile. */
  weaknessesOf(enemy: UnitId): 'all' | readonly Element[] {
    if (!this.enemies.known(enemy)) return this.setup.weaknesses
    // A stage enemy whose Weakness its mechanics set (`WeaknessFromSummons`: its own, plus what broken summons lend).
    return this.enemyMechanics?.weaknessesOf(enemy) ?? this.enemies.specOf(enemy).weaknesses ?? this.setup.weaknesses
  }

  /**
   * Whether `enemy` is weak to `element` by its own list (`weaknessesOf`). RES reads this one: an applied Weakness (an implant,
   * `addWeaknessSource`) changes no RES by itself (the game's `MCommon_WeakType_<Type>` lowers RES only when the caster passes a
   * value, which Anaxa's talent does not). Toughness reads `weaknessChance`.
   */
  isWeakTo(enemy: UnitId, element: Element): boolean {
    const w = this.weaknessesOf(enemy)
    return w === 'all' || w.includes(element)
  }

  /**
   * A source of applied Weaknesses (local fork, 2026-12-09; DESIGN.md "Applied Weaknesses"): `chance(enemy, element)` is the chance
   * that `enemy` holds a Weakness to `element` that the source applied and that is alive now (0 to 1; an expected value when the
   * applied Type was random, K22). The game attaches such a Weakness with the same `StackWeakness` as an enemy's own, so it lets
   * hits of that element remove toughness (`weaknessChance`). Anaxa's talent implants and his Sublimation register one.
   */
  addWeaknessSource(source: string, chance: (enemy: UnitId, element: Element) => number): void {
    this.weaknessSources.push({ source, chance })
  }

  /**
   * Each source's chance (0 to 1) that `enemy` holds an applied Weakness to `element` now, by source, `except` left out. An invalid
   * chance stops the run (fail fast, ledger 112).
   */
  appliedWeaknessChances(enemy: UnitId, element: Element, except?: string): Array<{ source: string, chance: number }> {
    const out: Array<{ source: string, chance: number }> = []
    for (const { source, chance } of this.weaknessSources) {
      if (source === except) continue
      const p = chance(enemy, element)
      if (!(p >= 0 && p <= 1 + CHANCE_EPSILON)) throw new Error(`Weakness source ${source} gave ${enemy} a ${element} Weakness chance of ${p}`)
      out.push({ source, chance: Math.min(1, p) })
    }
    return out
  }

  /**
   * The chance that `enemy` is weak to `element` for toughness: 1 when its own list has it (`isWeakTo`), else the chance that an
   * applied Weakness (`addWeaknessSource`) of that element is on it. A hit removes toughness times this chance (expected value; whole
   * when nothing is random). `except`: leave that source out (a kit that counts its own applied Weaknesses itself asks for everyone
   * else's: `weaknessTypes.ts`).
   * The sources are DISJOINT (local fork, 2026-12-11): min(1, the sum of their chances). Every source so far adds only a Type the enemy
   * lacks (Anaxa's talent: a lacking Type; Silver Wolf's implant: a lacking team Type; Sublimation: every Type, so the sum caps at 1),
   * reading the others' Weaknesses as held, so their Weaknesses of one Type exclude each other (until 2026-12-11: independent,
   * 1 - prod(1 - p), which undercounts them: 0.25 and 0.75 gave 0.8125, where the game has 1). With one source or none the value
   * is computed as before (1 - (1 - p)), to the bit. A future source that does not pick lacking Types breaks this reading: say so here.
   */
  weaknessChance(enemy: UnitId, element: Element, except?: string): number {
    if (this.isWeakTo(enemy, element)) return 1
    const applied = this.appliedWeaknessChances(enemy, element, except).filter(({ chance }) => chance > 0)
    const weak = applied.length <= 1 ? 1 - (1 - (applied[0]?.chance ?? 0)) : Math.min(1, applied.reduce((sum, { chance }) => sum + chance, 0))
    return weak < CHANCE_EPSILON ? 0 : weak > 1 - CHANCE_EPSILON ? 1 : weak
  }

  /** `enemy` when it is on the field, else the primary target (a part or price aimed at an enemy that was defeated). */
  private onFieldOrPrimary(enemy: UnitId): UnitId {
    // An enemy in limbo (fatal damage earlier in this action) keeps the part: its hits are wasted, as the game's single-target hits are.
    return this.enemies.has(enemy) || this.enemies.inLimbo(enemy) || !this.enemies.known(enemy) ? enemy : this.primary
  }

  member(key: string): Member {
    const m = this.members.find((x) => x.key === key)
    if (!m) throw new Error(`No member "${key}"`)
    return m
  }

  /**
   * A character or a memosprite: anything on the allied side that "ally targets" covers. Summons are not (Lightning-Lord is
   * not an ally). Use `isCharacter` where only the party's characters qualify.
   */
  isAlly(id: UnitId): boolean {
    return this.members.some((m) => m.key === id) || this.memospriteMap.has(id)
  }

  /** A party character (a member of the scenario), not a memosprite or a summon. */
  isCharacter(id: UnitId): boolean {
    return this.members.some((m) => m.key === id)
  }

  /** The enemies standing next to this one. */
  adjacentEnemies(enemy: UnitId): UnitId[] {
    const i = this.enemies.ids.indexOf(enemy)
    if (i < 0 && this.enemies.known(enemy)) return []
    if (i < 0) throw new Error(`${enemy} is not an enemy`)
    return [this.enemies.ids[i - 1], this.enemies.ids[i + 1]].filter((x): x is UnitId => x !== undefined)
  }

  /**
   * The member's in-combat stats as the kernel reports them for that member as the attacker against the primary enemy,
   * in the state it is in now: ATK, HP, DEF, SPD, CRIT Rate (`CR`), CRIT DMG (`CD`), Effect RES (`RES`), Break Effect
   * (`BE`) and the rest of `CombatStats`. It reads the same cached kernel result that `attack` prices with, so the
   * numbers a kit sizes a shield or a buff from are the numbers the damage uses. Returns a copy.
   *
   * RECURSION HAZARD: building that result asks every kit's `attackerState` and `teammateState` (and every equipment
   * module's state) for the member. A kit must therefore not call this from its own `attackerState` or `teammateState`:
   * those run while the request is being built, so the call would need the request it is part of. The battle detects
   * it and throws a clear error instead of looping. Call it from actions and event listeners.
   *
   * Fribbels fills its stats once per action and the kernel reports them after the last default action, so a stat that
   * only some action's conditionals change reflects the last one. For ATK, HP, DEF, SPD and the CRIT stats that is the
   * attacker's own state either way.
   */
  combatStats(member: string): CombatStats {
    return { ...this.kernelResult(this.member(member), this.primary).stats }
  }

  /**
   * Where the extra hit `id` (an `ExtraHit` that `attacker`'s own `attackerState` or a teammate's `teammateState` gives, K23) stands
   * in the kernel's 'EXTRA' hit list for `attacker`, for a part's `hit`. Stops with an error when nothing gives that hit now.
   */
  extraHitIndex(attacker: string, id: string, enemy: UnitId = this.primary): number {
    const index = this.collectExtraHits(this.member(attacker), enemy).findIndex((hit) => hit.id === id)
    if (index < 0) throw new Error(`No extra hit "${id}" for ${attacker}: neither its attackerState nor a teammate's teammateState gives it in the current state`)
    return index
  }

  /**
   * Every hit of `attacker`'s `ability` as the kernel builds it now, against `enemy` (default: the primary target) in its current
   * state: the list a part's `hit` indexes into (`HitPart.hit`), with each hit's damage, `scaling` and `output`. It reads the same
   * cached kernel result `attack` prices with (the debuff states averaged, K22). For a kit that has to FIND a hit whose position
   * depends on the state (Yao Guang's Great Boon, which Fribbels appends after the attacker's own hits and other teammates' hits),
   * e.g. by reading the list with and without a switch of its own. Returns copies. Stops with an error when the kernel has no such
   * ability for the attacker.
   *
   * Same recursion rule as `combatStats`: call it from actions and listeners, never from `attackerState` or `teammateState`.
   */
  kernelHits(attacker: string, ability: string, enemy: UnitId = this.primary): HitResult[] {
    if (!this.enemies.known(enemy)) throw new Error(`Battle.kernelHits: ${enemy} is not an enemy on the field`)
    enemy = this.onFieldOrPrimary(enemy)
    return this.abilityHits(this.member(attacker), ability, enemy).map((hit) => ({ ...hit }))
  }

  /**
   * What one heal hit of `healer`'s heals for, as the kernel prices it now: the amount for ONE target, with the healer's
   * live stats (Max HP, ATK, DEF), Outgoing Healing Boost (relics, light cones, set effects, buffs) and heal boosts
   * in it. `ability` and `hit` name the kernel's heal hit the way `attack` names a damage hit: Fribbels' ability kinds
   * ('SKILL_HEAL', 'ULT_HEAL', 'TALENT_HEAL', ...) and the hit's position in that ability's list. The kit applies the amount
   * itself, to whoever the text says, with `party.heal(target, amount, source)`.
   *
   * A heal hit has no ATK/HP/DEF multiple in the result (`HitResult.scaling` is undefined for it, K11), so it is never priced per
   * 100%; the hit's `damage` field IS the healed amount (`HitResult.output === 'HEAL'`). Stops with an error when the named hit is
   * not a heal hit, so a damage hit is never read as a heal.
   *
   * Same recursion rule as `combatStats`: call it from actions and listeners, never from `attackerState` or `teammateState`.
   */
  healAmount(healer: string, ability: string, hit = 0, enemy: UnitId = this.primary): number {
    const member = this.member(healer)
    const hits = this.abilityHits(member, ability, enemy)
    const found = hits[hit]
    if (found === undefined) {
      throw new Error(`${healer}'s ${ability} has no hit ${hit} in the kernel's answer (it has ${hits.length}); a heal is read with Battle.healAmount(healer, ability, hit)`)
    }
    if (found.output !== 'HEAL') {
      throw new Error(`${healer}'s ${ability} hit ${hit} is not a heal hit in the kernel's answer (output: ${found.output ?? 'damage'}), so Battle.healAmount cannot read it`)
    }
    return found.damage
  }

  // ---------------------------------------------------------------- Cyrene's ally-specific effects

  /**
   * What Cyrene's memosprite skill "This Ode, to All Lives" family has done to `ally`, for the ally's kit to read (default: off).
   * Fribbels keeps each ally-specific effect inside that ally's own conditionals behind a switch named `cyreneSpecialEffect`, and
   * a second fact, whether Cyrene is at E3 or above (`upgraded`: the skill's Lv+1 values), which it reads from Cyrene's own request
   * entry. A kit that has such an effect passes `active` as that switch (`attackerState` or `teammateState`, whichever Fribbels
   * reads it in) and applies the effect's attack multiplier itself where Fribbels does not price it. `upgraded` is for the values a kit
   * supplies itself (Fribbels' own switch already picks its numbers from Cyrene's eidolon).
   *
   * Reads only the battle's own state, so it is safe to call from `attackerState` and `teammateState`.
   */
  cyreneEffect(ally: string): CyreneEffect {
    const entry = this.cyreneEffects.get(ally)
    if (entry === undefined || !entry.active) return { active: false, upgraded: false }
    return { active: true, upgraded: this.member(entry.source).eidolon >= 3 }
  }

  /**
   * Turns Cyrene's effect on `ally` on or off. For a Cyrene kit (`source` is her member key). Fribbels' effects only
   * exist while a Cyrene is in the request's team (`cyreneActionExists`), so `source` must be a member whose kernel character is
   * Cyrene (1415) and the ally another member: anything else would switch the effect on in the kit while Fribbels leaves it out.
   */
  setCyreneEffect(ally: string, active: boolean, source: string): void {
    const cyrene = this.member(source)
    if (cyrene.kernel.unit.characterId !== CYRENE_KERNEL_ID) {
      throw new Error(`setCyreneEffect: ${source} is not Cyrene (kernel character ${cyrene.kernel.unit.characterId}, expected ${CYRENE_KERNEL_ID}), and Fribbels only has the effect for a Cyrene in the team`)
    }
    if (ally === source) throw new Error(`setCyreneEffect: Cyrene's effect is on a teammate, not on ${source} itself`)
    this.member(ally)
    this.cyreneEffects.set(ally, { active, source })
  }

  /**
   * Wraps one Basic ATK, Skill, Ultimate or follow-up. Everything the body does counts as that one
   * action; `actionUsed` is emitted when it has fully resolved.
   */
  performAction(actor: string, action: string, kind: EngineEvents['actionUsed']['kind'], body: () => void): void {
    // A departed unit takes no action (`setDeparted`, review-fixes E1): a kit that triggers one anyway is a bug, stopped before the body.
    const departedHint = this.departedUnits.get(actor)
    // A summon that stayed on the field acts in its own turn as its owner (Dan Heng PT's Souldragon with Phainon as the Bondmate).
    const turnUnit = this.timeline.activeTurn?.unit
    const stayedSummon = turnUnit !== undefined && turnUnit !== actor && this.isSummon(turnUnit) && this.ownerOf(turnUnit) === actor && !this.departedUnits.has(turnUnit)
    if (departedHint !== undefined && !stayedSummon) {
      throw new Error(
        `${actor} used "${action}" while it has departed the field (departed units take no action, inserted ones included)` +
          (departedHint === '' ? '' : `: ${departedHint}`),
      )
    }
    const outer = this.current
    const outerFrame = this.useFrame
    const serial = ++this.actionSerial
    const mine: ActionInProgress = {
      use: { kind: 'action', actor, serial },
      serial,
      actor,
      at: this.timeline.now,
      cycle: this.timeline.cycle,
      skillPointsBefore: this.skillPointCount,
      damage: 0,
      enemiesHit: new Set(),
      debuffed: new Set(),
      miss: new Map(),
      debuffMiss: new Map(),
    }
    const outerReaction = this.reactingTo
    const target = this.enemies.mortal && this.enemies.ids.length > 0 ? this.primary : undefined
    // Every action is its own advance group: allies it makes ready keep their order (timeline tie rule).
    this.timeline.newAdvanceGroup()
    this.current = mine
    this.useFrame = mine
    this.reactingTo = undefined
    try {
      const startOwner = this.memospriteMap.get(actor)?.owner
      // A new action (also one inside another: a memosprite's attack in its owner's Skill) picks a target that is still standing.
      this.enemies.dropLimboTargets()
      this.timeline.bus.emit('actionStarted', { actor, ...(startOwner !== undefined && { owner: startOwner }), action, kind, serial: mine.serial, at: mine.at })
      body()
    } catch (error) {
      this.actionDamageScales.delete(mine.serial)
      throw error
    } finally {
      this.current = outer
      this.useFrame = outerFrame
      this.reactingTo = outerReaction
    }
    const hitChance: Record<UnitId, number> = {}
    let expectedEnemiesHit = 0
    for (const enemy of mine.enemiesHit) {
      const chance = Math.min(1, Math.max(0, 1 - (mine.miss.get(enemy) ?? 0)))
      hitChance[enemy] = chance
      expectedEnemiesHit += chance
    }
    const debuffChance = debuffChances(mine)
    const owner = this.memospriteMap.get(actor)?.owner
    const event = {
      actor,
      ...(owner !== undefined && { owner }),
      action,
      kind,
      serial: mine.serial,
      at: mine.at,
      cycle: mine.cycle,
      damage: mine.damage,
      skillPointsBefore: mine.skillPointsBefore,
      skillPointsAfter: this.skillPointCount,
      enemiesHit: [...mine.enemiesHit],
      hitChance,
      expectedEnemiesHit,
      debuffed: [...mine.debuffed],
      debuffChance,
      ...(target !== undefined && { target }),
    }
    this.actionLog.push(event)
    // K35: damage the listeners book in reaction (Tribbie's Zone, a follow-up's own reactions) is credited to this action. A
    // reaction to a reaction books while this is still set, so it lands here too. A listener that performs an action of its own
    // clears it for that body (above) and gets its own line.
    this.reactingTo = event
    try {
      this.timeline.bus.emit('actionUsed', event)
    } finally {
      this.reactingTo = outerReaction
      this.actionDamageScales.delete(mine.serial)
    }
    // A stage: enemies at 0 HP leave (or revive) once a top-level action has fully resolved (`Enemies.settle`).
    if (outer === undefined) this.enemies.settle()
  }

  /**
   * Puts a debuff on an enemy and records it against the action in progress. `spec.chance` (default 1) is the
   * probability the debuff landed on this enemy (K22): a random-target hit applies it with the chance it hit there. The
   * action's `debuffChance` for the enemy combines the action's applications as independent ones.
   */
  applyDebuff(spec: Omit<ModifierSpec, 'debuff'>): void {
    if (!this.enemies.has(spec.target)) {
      // A defeated enemy (a stage): nothing to apply.
      if (this.enemies.known(spec.target)) return
      throw new Error(`${spec.target} is not an enemy`)
    }
    const chance = spec.chance ?? 1
    if (!(Number.isFinite(chance) && chance >= 0)) throw new Error(`applyDebuff: ${spec.id} on ${spec.target} has chance ${chance} (fail fast: a chance must be a finite number >= 0)`)
    if (chance <= CHANCE_EPSILON) return
    this.timeline.modifiers.apply({ ...spec, debuff: true })
    this.recordDebuffLanding(spec.target, spec.id, spec.source, chance)
  }

  /**
   * One random debuff from a list ("1 random Bug": ATK, DEF or SPD), all on one enemy. Each option is present with the
   * chance `landing / options.length` (K22); the application counts once in the action's `debuffChance`, at `landing`
   * (the chance the application happened at all: 1 for an attack that always hits the enemy). The options are applied
   * as independent modifiers, not as mutually exclusive ones (DESIGN.md, K22): their expected count is exact, the chance
   * that at least one is present is not (3 options at 1/3 each give 1 - (2/3)^3 = 0.70 where one is surely there).
   * `optionChance` replaces the per-option presence (`landing / options.length`) for a caller that has already accounted
   * for earlier applications of the same draw (Silver Wolf's E2, one Bug per enemy per action over several attack calls).
   */
  applyRandomDebuff(
    options: ReadonlyArray<Omit<ModifierSpec, 'debuff' | 'chance'>>,
    landing = 1,
    optionChance = landing / options.length,
  ): void {
    const first = options[0]
    if (first === undefined) throw new Error('applyRandomDebuff needs at least one option')
    if (options.some((o) => o.target !== first.target)) throw new Error('applyRandomDebuff: every option must be on the same enemy')
    if (!this.enemies.has(first.target)) {
      if (this.enemies.known(first.target)) return
      throw new Error(`${first.target} is not an enemy`)
    }
    if (!(landing >= 0 && landing <= 1)) throw new Error(`applyRandomDebuff: landing must be in [0, 1], got ${landing}`)
    if (landing <= CHANCE_EPSILON) return
    for (const option of options) this.timeline.modifiers.apply({ ...option, debuff: true, chance: Math.min(1, optionChance) })
    this.recordDebuffLanding(first.target, first.id, first.source, landing)
  }

  /** Records a debuff against the innermost ability use in progress (none outside every use) and emits `debuffInflicted`. */
  private recordDebuffLanding(enemy: UnitId, id: string, source: UnitId, chance: number): void {
    const frame = this.useFrame
    if (frame !== undefined) {
      frame.debuffed.add(enemy)
      frame.debuffMiss.set(enemy, (frame.debuffMiss.get(enemy) ?? 1) * (1 - Math.min(1, chance)))
    }
    this.timeline.bus.emit('debuffInflicted', {
      enemy,
      id,
      source,
      chance: Math.min(1, chance),
      ...(frame !== undefined && { use: frame.use }),
      at: this.timeline.now,
    })
  }

  /**
   * Runs `body` as one ability use that is not an ally action (DESIGN.md "Debuffs inflicted and ability uses"): an enemy action
   * ('enemyAction', opened by `Enemies` around each action) or a Technique's effect on entering combat ('technique', through
   * `techniqueEntry`). Debuffs applied inside it (by listeners too) are recorded against it, unless an ally action nested in it takes
   * them; when it ends, `abilityUseEnded` reports them. Returns the use.
   */
  abilityUse(kind: 'enemyAction' | 'technique', actor: UnitId, body: () => void): AbilityUse {
    const frame: UseFrame = { use: { kind, actor, serial: ++this.useSerial }, debuffed: new Set(), debuffMiss: new Map() }
    const outer = this.useFrame
    this.useFrame = frame
    try {
      body()
    } finally {
      this.useFrame = outer
    }
    this.timeline.bus.emit('abilityUseEnded', { use: frame.use, debuffed: [...frame.debuffed], debuffChance: debuffChances(frame), at: this.timeline.now })
    return frame.use
  }

  /**
   * One Technique's effect on entering combat, as one ability use (the game: a `StageAbility_Maze_*` / `SkillMaze_*` modifier's
   * `OnEnterBattle`, inside the battle's `MazeSkillEnterBattle` callbacks): wrap the Technique's hit (`techniqueAttack`) and every
   * debuff it applies, so a debuff it inflicts counts as inflicted during an ability use (Acheron's Talent). Outside any action: at
   * battle entry from `onBattleStart` / an `insertAtBattleStart` body, or from a `waveStarted` listener.
   */
  techniqueEntry(member: UnitId, body: () => void): AbilityUse {
    if (this.current !== undefined) throw new Error(`techniqueEntry: ${member}'s Technique came inside an action`)
    this.member(member)
    return this.abilityUse('technique', member, body)
  }

  /**
   * Imprisons an enemy (DESIGN.md, K24): the one shared Imprisoned state, whoever imprisons (a break, Welt's Ultimate or
   * technique). It is a debuff for 1 turn with the Imprisonment SPD cut; applying it again refreshes it and never stacks
   * the SPD cut. The delay stays separate, as the text says for each source: it is applied every time.
   * `inflicted` is whether this counts as a debuff an ability inflicted during the action in progress (an ability's own
   * Imprison does; a Weakness Break's does not, see `weaknessBreak`).
   */
  imprison(enemy: UnitId, source: UnitId, delay: number, inflicted: boolean): void {
    if (!this.enemies.has(enemy) && this.enemies.known(enemy)) return
    const spec = { id: IMPRISONED, target: enemy, source, spdPct: -IMPRISONMENT_SLOW, duration: { turns: 1, tick: 'turnEnd' } as const }
    if (inflicted) this.applyDebuff(spec)
    else this.timeline.modifiers.apply({ ...spec, debuff: true })
    this.timeline.delay(enemy, delay)
  }

  // ---- debuff state: probabilities, and certain facts inside a priced world (see `kernelResult`)

  private chanceOf(modifier: Modifier): number {
    if (this.world === undefined || modifier.chance >= 1) return modifier.chance
    return this.world.has(worldKey(modifier)) ? 1 : 0
  }

  /**
   * The probability that modifier `id` is on `unit` (K22): its chance, or 0 when it is not there. While the battle is
   * building a kernel request (inside a kit's or module's `attackerState` / `teammateState`) the debuff states are
   * enumerated one at a time and this returns exactly 0 or 1, so a kernel switch is `certain(battle.presence(...))`.
   */
  presence(unit: UnitId, id: string): number {
    const modifier = this.timeline.modifiers.get(unit, id)
    return modifier === undefined ? 0 : this.chanceOf(modifier)
  }

  /** The probability that at least one modifier on `unit` that `matches` is present (independent modifiers). Exactly 0 or 1 in a priced world. */
  anyPresent(unit: UnitId, matches: (modifier: Modifier) => boolean): number {
    let none = 1
    for (const modifier of this.timeline.modifiers.on(unit)) if (matches(modifier)) none *= 1 - this.chanceOf(modifier)
    return none <= CHANCE_EPSILON ? 1 : 1 - none
  }

  /**
   * The expected number of modifiers on `unit` that `matches` (each at its presence probability, K22): a whole number in a priced
   * world. `debuffCount` for any kind of modifier, e.g. those with a behavior flag (`ModifierSpec.flags`; local fork 2026-12-10).
   */
  countPresent(unit: UnitId, matches: (modifier: Modifier) => boolean): number {
    let count = 0
    for (const modifier of this.timeline.modifiers.on(unit)) if (matches(modifier)) count += this.chanceOf(modifier)
    return count
  }

  /** The probability that an enemy has at least one debuff, from any source (K22). Exactly 0 or 1 in a priced world. */
  debuffChance(enemy: UnitId): number {
    return this.anyPresent(enemy, (m) => m.debuff)
  }

  /** The expected number of debuffs an enemy has, from any source (K22). A whole number in a priced world. */
  debuffCount(enemy: UnitId): number {
    let count = 0
    for (const modifier of this.timeline.modifiers.on(enemy)) if (modifier.debuff) count += this.chanceOf(modifier)
    return count
  }

  /**
   * Registers what a kit's or module's debuffs on enemies do to ANY attacker's hit (local fork, 2026-12-09, framework ledger 128): the
   * kernel prices them as the attacker's Vulnerability / DEF / RES conditionals (Fribbels' switches), so a hit no character makes (Aha's
   * "Let There Be Laughter", src/battle/elation.ts) reads them here instead. `read(enemy)` gives the live, expected values: the
   * Vulnerability ("takes X% more DMG"), the DEF reduction and the RES reduction (all types) it puts on that enemy now. Only effects the
   * game shows on the enemy belong here; an ally-side "ignores DEF" does not. Call from `create`.
   */
  registerEnemyDebuffs(source: string, read: (enemy: UnitId) => Partial<EnemyDebuffEffects>): void {
    this.enemyDebuffSources.push({ source, read })
  }

  /** The sum of every registered source's effects on `enemy` (`registerEnemyDebuffs`); 0s when none. */
  enemyDebuffs(enemy: UnitId): EnemyDebuffEffects {
    const out: EnemyDebuffEffects = { vulnerability: 0, defReduction: 0, resReduction: 0 }
    for (const { source, read } of this.enemyDebuffSources) {
      const e = read(enemy)
      for (const k of ['vulnerability', 'defReduction', 'resReduction'] as const) {
        const v = e[k] ?? 0
        if (!Number.isFinite(v)) throw new Error(`enemyDebuffs: ${source} gave ${k} ${v} on ${enemy}`)
        out[k] += v
      }
    }
    return out
  }

  /** The sources registered with `registerEnemyDebuffs`, for run notes. */
  get enemyDebuffSourceNames(): string[] {
    return this.enemyDebuffSources.map((s) => s.source)
  }

  /**
   * The distribution of an enemy's debuff count: `result[k]` is the probability of exactly k debuffs, k = 0 to the
   * number of debuff modifiers on it (independent presences, so a Poisson-binomial). For a cap on a count whose
   * expectation is not the cap of the expectation (`expectedCapped`). Not for use inside a priced world.
   */
  debuffCountDistribution(enemy: UnitId): number[] {
    let distribution = [1]
    for (const modifier of this.timeline.modifiers.on(enemy)) {
      if (!modifier.debuff) continue
      const p = this.chanceOf(modifier)
      const next = new Array<number>(distribution.length + 1).fill(0)
      distribution.forEach((q, k) => {
        next[k]! += q * (1 - p)
        next[k + 1]! += q * p
      })
      distribution = next
    }
    return distribution
  }

  /**
   * Scales the DMG `attacker` (default: the actor) deals while the action in progress resolves: every `attack` by that unit credited
   * to this action (`creditedActionSerial`): its body, and the bare attacks its `actionUsed` listeners book for it (Yao Guang's Great
   * Boon, Pearl's proc: damage another kit makes that unit deal). Not a nested action with a serial of its own, not `dealFlatDamage`
   * (True / flat DMG), not Break DMG. `factor` is read at each attack (a value that changes during the action counts from the next
   * attack), and multiplies each part's multiple, not its Toughness. Several factors on one action multiply.
   * The game's pattern: a modifier on the attacker for the ability's span with `OnBeforeHitAll` -> `ModifyDamageData`
   * (`Attacker_BaseDamageMultiRatio`); `OnBeforeHitAll` fires before every hit the modifier's owner deals (relic 4-pieces use it for the
   * wearer's own hits), whoever's ability made the hit. Silver Wolf LV.999's Enhanced Basic ATK (`_M_SilverWolf999_00_IsDuringSkill11`).
   */
  scaleActionDamage(factor: () => number, attacker?: string): void {
    const current = this.current
    if (current === undefined) throw new Error('scaleActionDamage: no action in progress')
    const unit = attacker ?? current.actor
    const list = this.actionDamageScales.get(current.serial) ?? []
    list.push({ attacker: unit, factor })
    this.actionDamageScales.set(current.serial, list)
  }

  /** The product of the `scaleActionDamage` factors on `attacker`'s attacks now (1 when none). */
  private actionDamageFactor(attacker: string): number {
    const serial = this.creditedActionSerial
    const list = serial === undefined ? undefined : this.actionDamageScales.get(serial)
    if (list === undefined) return 1
    let product = 1
    for (const scale of list) {
      if (scale.attacker !== attacker) continue
      const f = scale.factor()
      if (!(f >= 0) || !Number.isFinite(f)) throw new Error(`scaleActionDamage: ${attacker}'s factor must be a finite number >= 0, got ${f}`)
      product *= f
    }
    return product
  }

  /** Serial of the action in progress, or undefined between actions (a bare attack). */
  get actionSerialInProgress(): number | undefined {
    return this.current?.serial
  }

  /**
   * Serial of the action the damage booked now is credited to: a listener's reaction to an action (K35: its `actionUsed`
   * listeners) counts as that action; otherwise the action in progress. Undefined between actions.
   */
  get creditedActionSerial(): number | undefined {
    return this.reactingTo !== undefined ? this.reactingTo.serial : this.current?.serial
  }

  private bouncesLeftOfLastAttack: number[] = []

  /**
   * After `attack` in a stage: per bounce part of that attack, in order, the (expected) hits that found no enemy left standing (every
   * enemy took fatal damage first). A kit whose text carries them over reads this (Silver Wolf LV.999); otherwise they are lost.
   */
  get bouncesLeft(): readonly number[] {
    return this.bouncesLeftOfLastAttack
  }

  /**
   * Deals an attack's damage. Returns the total across all enemies.
   *
   * In a stage, a bounce is shared out hit by hit among the enemies still standing (`shareBounces`, in expected value): an enemy
   * that takes fatal damage leaves the field at once (`Enemies`, limbo), and the bounce's later hits land on the others. Game text:
   * "bounce onto random enemies"; Silver Wolf LV.999 "When dealing fatal damage to all enemies on the field, this ability ends"
   * (ledger row 45). With an enemy profile (enemies never die) a bounce is split evenly as before.
   */
  attack(spec: AttackSpec): number {
    // An action-scoped DMG factor (`scaleActionDamage`) multiplies every part's multiple.
    const factor = this.actionDamageFactor(spec.attacker)
    if (factor !== 1) {
      spec = {
        ...spec,
        parts: spec.parts.map((part) => (part.shape === 'blast'
          ? { ...part, scaling: part.scaling * factor, adjacent: part.adjacent * factor }
          : { ...part, scaling: part.scaling * factor })),
      }
    }
    // The Monte Carlo option: the kits' random-target groups are drawn here, so every reader of the attack sees the drawn parts.
    if (this.random !== undefined && spec.parts.some((part) => part.random !== undefined && part.shape !== 'bounce')) {
      spec = { ...spec, parts: realizeRandomGroups(spec.parts, this.primary, this.random, `${spec.attacker}'s ${spec.ability} attack`) }
    }
    const outer = this.attackSpecInProgress
    this.attackSpecInProgress = spec
    try {
      return this.resolveAttack(spec)
    } finally {
      this.attackSpecInProgress = outer
    }
  }

  private attackSpecInProgress: AttackSpec | undefined
  /** Per actor: Ultimates used since the current wave began (`<member>.ultimates_this_wave`). */
  private readonly ultimatesThisWave = new Map<UnitId, number>()
  /** Allies Imprisoned now (`imprisonAlly`): their next turn is lost and they cannot use an Ultimate until it passes. */
  private readonly imprisonedAllies = new Set<UnitId>()
  /** How many Imprisonments landed on allies in this battle (the Monte Carlo option with `random.allyCc`). */
  allyImprisonments = 0
  /** How many enemy Crowd Controls on allies a global passive blocked (Firewall). */
  allyCrowdControlBlocked = 0
  /** How many enemy Crowd Controls held by allies a dispel removed (`removeEnemyCrowdControl`: Firewall, a kit's dispel). */
  allyCrowdControlDispelled = 0

  /** Allies holding an enemy Crowd Control now (today the drawn Imprisonment, `imprisonAlly`). */
  enemyCrowdControlled(): UnitId[] {
    return [...this.imprisonedAllies].filter((u) => this.party.has(u) && !this.party.get(u).downed)
  }

  /**
   * Removes the enemy Crowd Control `ally` holds (a cleanse: Firewall under READING FW-C, or a kit's dispel of an ally's debuff). An
   * Imprisoned ally keeps the action delay it took and gets back its next turn and its Ultimate (seen for Firewall, framework recording
   * 2026-12-09, GP3; a kit's dispel removes the same modifier, so the same rule). Returns whether there was one.
   *
   * A kit's "dispels 1 debuff" (`DispelStatus` Count 1, Order LastAdded: Lynx's Ultimate, Luocha's B1, Gallagher's E2) calls this: the
   * Imprisonment is the only enemy debuff on an ally the engine keeps as an object (enemy DoTs on allies are priced, not held), so it is
   * taken as the newest one (DESIGN.md "Ally Crowd Control").
   */
  removeEnemyCrowdControl(ally: UnitId): boolean {
    const had = this.imprisonedAllies.delete(ally)
    if (had) this.allyCrowdControlDispelled++
    return had
  }

  /** Crowd-control guards by ally, in the order they were added (`addCrowdControlGuard`). */
  private readonly crowdControlGuards = new Map<UnitId, Map<string, () => boolean>>()

  /**
   * A kit's resistance to enemies' crowd control on `ally` (local fork, 2026-12-10: Aventurine's "When Aventurine has 'Fortified
   * Wager,' he can resist Crowd Control debuffs. This effect can trigger again after 2 turn(s)."). Consulted only where an enemy's
   * crowd control lands on an ally, which today is the Monte Carlo's Imprisonment (`imprisonAlly`, `--random-draw ally-cc`; the
   * expected-value run draws none): after the roll has landed, the ally's guards are asked in the order they were added, and the
   * first that returns true resists it (the guard keeps its own cooldown). A guard that returns false lets it land. Adding a guard
   * under an id the ally already has replaces it.
   */
  addCrowdControlGuard(ally: UnitId, id: string, resists: () => boolean): void {
    let guards = this.crowdControlGuards.get(ally)
    if (guards === undefined) this.crowdControlGuards.set(ally, (guards = new Map()))
    guards.set(id, resists)
  }

  /** How many enemy crowd-control debuffs a guard, an immunity or a debuff block resisted in this battle. */
  allyCrowdControlResisted = 0

  private resistsCrowdControl(ally: UnitId): boolean {
    for (const resists of this.crowdControlGuards.get(ally)?.values() ?? []) {
      if (resists()) {
        this.allyCrowdControlResisted++
        return true
      }
    }
    return false
  }

  /** Crowd Control RES sources by ally (`addCrowdControlRes`). */
  private readonly crowdControlRes = new Map<UnitId, Map<string, () => number>>()

  /**
   * A Crowd Control RES source on `ally` (local fork 2026-12-11, framework job review-fixes; the game's `StackStatusResistance` with
   * `STAT_CTRL`: Lynx's Exploration Techniques +35%, Luocha's Through the Valley +70%). Separate from Effect RES: an enemy Crowd Control
   * debuff lands at base x (1 + Effect Hit Rate) x (1 - Effect RES) x (1 - Crowd Control RES), the sources summed (each `StackStatusResistance`
   * adds to the one property; the product form is READING CC-1, IN-GAME CHECK CC-1). `value` is read at the roll (a number or a live
   * value); `undefined` removes the source. A value outside [0, 1] stops the run when it is read (fail fast).
   */
  addCrowdControlRes(ally: UnitId, id: string, value: number | (() => number) | undefined): void {
    let sources = this.crowdControlRes.get(ally)
    if (value === undefined) {
      sources?.delete(id)
      return
    }
    if (sources === undefined) this.crowdControlRes.set(ally, (sources = new Map()))
    sources.set(id, typeof value === 'number' ? () => value : value)
  }

  /** `ally`'s Crowd Control RES now: the sum of its sources (`addCrowdControlRes`). */
  crowdControlResOf(ally: UnitId): number {
    let sum = 0
    for (const [id, value] of this.crowdControlRes.get(ally) ?? []) {
      const v = value()
      if (!(v >= 0 && v <= 1)) throw new Error(`Crowd Control RES source "${id}" on ${ally} is ${v}; it must be between 0 and 1`)
      sum += v
    }
    return sum
  }

  /** Crowd Control immunities by ally (`setCrowdControlImmunity`). */
  private readonly crowdControlImmunity = new Map<UnitId, Map<string, () => boolean>>()

  /**
   * A kit's immunity of `ally` to enemies' Crowd Control (local fork 2026-12-11; the game's `EnduranceLogicOnly` / ImmuneCTRL flags:
   * Evey always, Evernight at 16 or more Memoria and in Darkest Riddle). `immune` is a flag or a live condition read when a Crowd
   * Control would land; `undefined` clears it. An immune ally holds none: the landed roll is resisted (`allyCrowdControlResisted`) and
   * no debuff block or guard is spent. Immunity does not remove one already held (a kit dispels it: `removeEnemyCrowdControl`).
   */
  setCrowdControlImmunity(ally: UnitId, id: string, immune: boolean | (() => boolean) | undefined): void {
    let flags = this.crowdControlImmunity.get(ally)
    if (immune === undefined) {
      flags?.delete(id)
      return
    }
    if (flags === undefined) this.crowdControlImmunity.set(ally, (flags = new Map()))
    flags.set(id, typeof immune === 'boolean' ? () => immune : immune)
  }

  /** True while a kit makes `ally` immune to enemies' Crowd Control (`setCrowdControlImmunity`). */
  isCrowdControlImmune(ally: UnitId): boolean {
    for (const immune of this.crowdControlImmunity.get(ally)?.values() ?? []) if (immune()) return true
    return false
  }

  /** Debuff blocks by ally, in the order they were set (`setDebuffBlock`): how many debuffs each still resists. */
  private readonly debuffBlocks = new Map<UnitId, Map<string, number>>()

  /**
   * A kit's debuff block on `ally`: it resists the next `count` debuffs that would land, one each (local fork 2026-12-11; the game's
   * `ImmuneDebuff` modifier removed `OnImmuneDebuff`: Lynx's E2 on the Survival Response holder, 1). Setting it again replaces the count;
   * 0 or `undefined` removes it. Asked after a landed roll, before the kit guards (`addCrowdControlGuard`), in the order the blocks were
   * set; the debuffs the engine lands on allies are its enemy Crowd Control (READING CC-2: the block is spent only by a debuff whose roll
   * landed, as Aventurine's guard, IN-GAME CHECK AV-6 / CC-2).
   */
  setDebuffBlock(ally: UnitId, id: string, count: number | undefined): void {
    if (count !== undefined && !(Number.isInteger(count) && count >= 0)) throw new Error(`Debuff block "${id}" on ${ally}: count ${count} is not a whole number of 0 or more`)
    let blocks = this.debuffBlocks.get(ally)
    if (count === undefined || count === 0) {
      blocks?.delete(id)
      return
    }
    if (blocks === undefined) this.debuffBlocks.set(ally, (blocks = new Map()))
    blocks.set(id, count)
  }

  /** How many debuffs the block `id` on `ally` still resists (0 when it has none). */
  debuffBlocksLeft(ally: UnitId, id: string): number {
    return this.debuffBlocks.get(ally)?.get(id) ?? 0
  }

  /** Spends one debuff block of `ally`, the first set; false when it has none. */
  private spendDebuffBlock(ally: UnitId): boolean {
    const blocks = this.debuffBlocks.get(ally)
    if (blocks === undefined) return false
    for (const [id, left] of blocks) {
      if (left <= 1) blocks.delete(id)
      else blocks.set(id, left - 1)
      return true
    }
    return false
  }

  /** True while `unit` (a character or a memosprite) is Imprisoned by an enemy (`imprisonAlly`). */
  isImprisoned(unit: UnitId): boolean {
    return this.imprisonedAllies.has(unit)
  }

  /** Allies that have departed the field (`setDeparted`), with the hint the error names when one acts anyway. */
  private readonly departedUnits = new Map<UnitId, string>()

  /**
   * Marks an ally (a character or a memosprite) as departed from the field, or back on it (local fork, review-fixes 2026-12-11, E1).
   * The game's `AttachEntityDeparted` with the config group `MuteEntityAction` (Phainon's transformation,
   * `MAvatar_Phainon_00_Ultra_TeamStealth`; GameCoreConstValue `DepartedConfigGroups.MuteEntityAction` = { HideEntity, MuteEntityAction }):
   * a departed unit takes no action, inserted ones included. A kit whose abilities run outside its own turn (an automatic Skill, a
   * Follow-Up ATK on a trigger) checks `isDeparted` and drops the trigger (READING DEP-1: dropped, not queued until the unit returns;
   * IN-GAME CHECK DEP-1); an insert the data makes wait (`DisableActionInsertMark`, Luocha's Zone) waits for `allyDeparted` with
   * `departed: false`. `performAction` stops the run when a departed unit acts anyway, naming `hint` (what to guard), so a kit that misses
   * the check fails before the action rather than after it. Emits `allyDeparted` when the state changes.
   */
  setDeparted(unit: UnitId, departed: boolean, hint = ''): void {
    if (departed === this.departedUnits.has(unit)) {
      if (departed) this.departedUnits.set(unit, hint)
      return
    }
    if (departed) this.departedUnits.set(unit, hint)
    else this.departedUnits.delete(unit)
    this.timeline.bus.emit('allyDeparted', { unit, departed, at: this.timeline.now })
  }

  /** Whether an ally (a character or a memosprite) has departed the field (see `setDeparted`). */
  isDeparted(unit: UnitId): boolean {
    return this.departedUnits.has(unit)
  }

  /**
   * An enemy attack's Imprisonment roll on an ally it hit `hits` times (`EnemyAttack.allyImprison`, the game's MCommon_Confine; framework
   * ledger 162). Each roll lands at min(1, chance x (1 + the enemy's Effect Hit Rate) x (1 - the ally's Effect RES) x (1 - its Crowd
   * Control RES)); a memosprite counts Effect RES 0 (its own is not priced) and its own Crowd Control RES sources. The game adds it only
   * to a target not already holding one from that caster: here, not to an ally Imprisoned by anyone. A landed one is then stopped, in
   * this order, by Firewall (blocked), a kit's immunity, a debuff block, a kit's guard (resisted); else it delays the ally by `delay` of
   * a full gauge at once (ModifyActionDelay AddNormalizedValue), bars its Ultimate (AttachSkillTypeDisable Ultra) and takes its next turn
   * (DisableAction until ModifierPhase1End of that turn). A dispel before that turn (`removeEnemyCrowdControl`: Firewall, Lynx's
   * Ultimate, Luocha's B1, Gallagher's E2, Evernight at 16 Memoria) gives the turn back; the delay stays.
   */
  private imprisonAlly(ally: UnitId, imprison: NonNullable<EnemyAttack['allyImprison']>, hits: number): void {
    if (this.random === undefined || !(hits > 0) || this.imprisonedAllies.has(ally)) return
    const res = this.members.some((m) => m.key === ally) ? this.combatStats(ally).RES : 0
    const p = Math.min(1, imprison.chance * (1 + imprison.effectHitRate) * Math.max(0, 1 - res) * (1 - this.crowdControlResOf(ally)))
    if (!(p > 0)) return
    const landed = 1 - (1 - p) ** (hits * imprison.rolls)
    if (!(this.random.uniform() < landed)) return
    // Drawn first and then blocked, so a blocked one moves no other draw of the seed (Firewall, src/battle/globalPassives.ts).
    // Firewall's immunity is asked before a kit's guard, so an ally already immune does not spend the guard's cooldown (integration
    // acct-integration, 2026-12-11; the game's order of the two is not seen: Aventurine's IN-GAME CHECK list).
    if (this.globalPassives?.blocks(ally) === true) {
      this.allyCrowdControlBlocked++
      return
    }
    // A kit's immunity costs nothing; a debuff block is spent before a guard's cooldown (both answer the game's OnImmuneDebuff).
    if (this.isCrowdControlImmune(ally) || this.spendDebuffBlock(ally)) {
      this.allyCrowdControlResisted++
      return
    }
    // A landed one is resisted by a crowd-control guard of the ally (`addCrowdControlGuard`: Aventurine's Fortified Wager). A resisted
    // one never lands, so it does not trigger Firewall (`crowdControlLanded` below).
    if (this.resistsCrowdControl(ally)) return
    this.imprisonedAllies.add(ally)
    this.allyImprisonments++
    if (imprison.delay > 0) this.timeline.delay(ally, imprison.delay)
    this.globalPassives?.crowdControlLanded(ally)
  }

  /**
   * The `Battle.attack` call being resolved (its attacker, ability and parts, read-only), undefined outside one. For an equipment module
   * or kit that prices a hit by the attack it belongs to while the kernel request is built (The Ashblazing Grand Duke counts the
   * attack's own hits: `hitsOfParts`).
   */
  get attackInProgress(): Readonly<AttackSpec> | undefined {
    return this.attackSpecInProgress
  }

  private resolveAttack(spec: AttackSpec): number {
    const attacker = this.member(spec.attacker)
    const ids = [...this.enemies.ids]
    if (ids.length === 0 && !this.enemies.inLimbo(this.primary)) {
      // A stage whose last wave is cleared: nothing left to hit.
      this.timeline.bus.emit('attackResolved', { attacker: spec.attacker, ability: spec.ability, parts: spec.parts, ...(spec.dealtBy !== undefined && { dealtBy: spec.dealtBy }) })
      return 0
    }
    /** Per enemy: the multiple each kernel hit is asked for, plain and with a debuff-state weight (`HitPart.worldWeight`). */
    interface Asked { plain: number, weighted: Array<{ scaling: number, weight: () => number }> }
    const multiples = new Map<UnitId, Map<number, Asked>>()
    /**
     * Per enemy and kernel hit: the parts asking it, each with its multiple, how many times it landed (a bounce's landed hits; 1 per other
     * part) and its in-game hits (`HitPart.hitSplit`), for crit draws (`critHitWeights`).
     */
    const hitCounts = new Map<UnitId, Map<number, Array<{ multiple: number, count: number, split?: readonly number[] }>>>()
    const drawsCrits = this.random !== undefined && this.setup.random?.crits === true
    /** Enemies a deterministic part reaches. */
    const certain = new Set<UnitId>()
    /** Random-target groups (K17): per group, the hits it stands for and each enemy's chance per hit. */
    const randomGroups = new Map<string, { hits: number, perHit: Map<UnitId, number> }>()
    const add = (
      enemy: UnitId,
      hit: number,
      scaling: number,
      random?: { hits: number, chance: number, group?: string },
      weight?: () => number,
      count = 1,
      split?: readonly number[],
    ) => {
      // Fail fast (user, 2026-12-08; framework ledger 112): a NaN, infinite or negative multiple is a kit bug, never "no damage".
      if (!Number.isFinite(scaling) || scaling < 0) {
        throw new Error(`${spec.attacker}'s ${spec.ability} attack: hit ${hit} asks for a multiple of ${scaling}; a multiple must be a finite number of 0 or more`)
      }
      if (scaling === 0) return
      const byHit = multiples.get(enemy) ?? new Map<number, Asked>()
      const asked = byHit.get(hit) ?? { plain: 0, weighted: [] }
      if (weight === undefined) asked.plain += scaling
      else asked.weighted.push({ scaling, weight })
      byHit.set(hit, asked)
      multiples.set(enemy, byHit)
      if (drawsCrits) {
        const counts = hitCounts.get(enemy) ?? new Map<number, Array<{ multiple: number, count: number, split?: readonly number[] }>>()
        const list = counts.get(hit) ?? []
        list.push({ multiple: scaling, count, ...(split !== undefined && { split }) })
        counts.set(hit, list)
        hitCounts.set(enemy, counts)
      }
      if (random === undefined) {
        certain.add(enemy)
        return
      }
      const key = random.group ?? 'random'
      const group = randomGroups.get(key) ?? { hits: random.hits, perHit: new Map<UnitId, number>() }
      if (group.hits !== random.hits) {
        throw new Error(`${spec.attacker}'s ${spec.ability} attack: random group "${key}" has parts with different hit counts`)
      }
      randomGroups.set(key, group)
      group.perHit.set(enemy, (group.perHit.get(enemy) ?? 0) + random.chance)
    }
    /** A stage's bounce parts, shared out after the other parts are known. */
    const stageBounces: HitPart[] = []
    /** Per bounce part: the hits each enemy takes (a stage's `shareBounces`, or drawn with the Monte Carlo option), for toughness. */
    const bounceHits = new Map<HitPart, Map<UnitId, number>>()
    for (const part of spec.parts) {
      if (!Number.isInteger(part.hit) || part.hit < 0) {
        throw new Error(`${spec.attacker}'s ${spec.ability} attack names hit ${part.hit}: a hit is a position from 0`)
      }
      checkHitSplit(part.hitSplit, `${spec.attacker}'s ${spec.ability} attack, hit ${part.hit}`)
      const split = part.hitSplit
      switch (part.shape) {
        case 'single':
          add(this.onFieldOrPrimary(part.target ?? this.primary), part.hit, part.scaling, part.random, part.worldWeight, 1, split)
          break
        case 'blast': {
          const target = this.onFieldOrPrimary(part.target ?? this.primary)
          add(target, part.hit, part.scaling, part.random, part.worldWeight, 1, split)
          for (const neighbour of this.adjacentEnemies(target)) add(neighbour, part.hit, part.adjacent, part.random, part.worldWeight, 1, split)
          break
        }
        case 'aoe':
          for (const enemy of ids) add(enemy, part.hit, part.scaling, undefined, part.worldWeight, 1, split)
          break
        case 'bounce':
          // A stage: shared out below among the enemies still standing (`shareBounces`).
          if (this.enemies.mortal) {
            stageBounces.push(part)
            break
          }
          // The Monte Carlo option: each hit on one enemy, drawn; the hits each enemy got are certain.
          if (this.random !== undefined) {
            const landed = drawEvenly(part.hits, ids.length, this.random)
            bounceHits.set(part, new Map(ids.map((enemy, i) => [enemy, landed[i]!])))
            ids.forEach((enemy, i) => {
              if (landed[i]! > 0) add(enemy, part.hit, part.scaling * landed[i]!, undefined, part.worldWeight, landed[i]!, split)
            })
            break
          }
          // Each of the bounce's hits lands on a given enemy with probability 1 / enemies. One group per part.
          for (const enemy of ids) {
            add(
              enemy,
              part.hit,
              (part.scaling * part.hits) / ids.length,
              { hits: part.hits, chance: 1 / ids.length, group: `bounce:${spec.parts.indexOf(part)}` },
              part.worldWeight,
            )
          }
          break
      }
    }

    // `OnBeforeHit` effects (`attackLanding`): before any hit of this attack is priced, so they count for it.
    if (certain.size > 0 && this.timeline.bus.listened('attackLanding')) {
      this.timeline.bus.emit('attackLanding', { attacker: spec.attacker, ability: spec.ability, enemies: [...certain], chance: Math.min(1, spec.chance ?? 1) })
    }

    // The kernel's answer per enemy, asked once per attack.
    const pricing = new Map<UnitId, { worlds: KernelWorld[], result: DamageResult, hits: HitResult[] }>()
    const priced = (enemy: UnitId) => {
      let p = pricing.get(enemy)
      if (p === undefined) {
        const worlds = this.kernelWorlds(attacker, enemy)
        const result = mixWorlds(worlds)
        p = { worlds, result, hits: this.hitsOf(attacker, spec.ability, result) }
        pricing.set(enemy, p)
      }
      return p
    }
    /** One enemy's damage and scaling for the multiples asked of each kernel hit. */
    const priceAsked = (enemy: UnitId, byHit: ReadonlyMap<number, Asked>, critFactor?: (index: number) => number): { damage: number, scaling: number } => {
      const { worlds, hits } = priced(enemy)
      let scaling = 0
      let damage = 0
      for (const [index, asked] of byHit) {
        // The Monte Carlo option's crit draw for this enemy and hit (1 in expected value): scales the hit's price in every world.
        const f = critFactor === undefined ? 1 : critFactor(index)
        if (asked.plain > 0) {
          damage += f * this.damagePerUnitScaling(attacker, spec.ability, index, hits) * asked.plain
          scaling += asked.plain
        }
        for (const { scaling: multiple, weight } of asked.weighted) {
          // Priced state by state: the part's weight is read in each world, and so is the hit's own price there.
          for (const world of worlds) {
            const w = world.weight * this.readInWorld(world.present, weight)
            if (!Number.isFinite(w) || w < 0) {
              throw new Error(`${spec.attacker}'s ${spec.ability} attack: hit ${index} has a debuff-state weight of ${w}; a weight must be a finite number of 0 or more`)
            }
            if (w === 0) continue
            const worldHits = this.hitsOf(attacker, spec.ability, world.result)
            damage += f * w * multiple * this.damagePerUnitScaling(attacker, spec.ability, index, worldHits)
            scaling += w * multiple
          }
        }
      }
      return { damage, scaling }
    }

    this.bouncesLeftOfLastAttack = []
    if (stageBounces.length > 0) {
      // What each enemy can still take before it leaves the field, less what the attack's other parts deal it (read as landing
      // first: an approximation of the order inside one attack).
      const room = new Map<UnitId, number>()
      for (const enemy of ids) {
        const elation = stageBounces.some((p) => priced(enemy).hits[p.hit]?.elation === true) ? 1 : 0
        const before = multiples.has(enemy) ? priceAsked(enemy, multiples.get(enemy)!).damage : 0
        room.set(enemy, this.enemies.damageToFatal(enemy, elation) - before)
      }
      // An enemy held by its phase change's HP lock stays a bounce target (`Bounce_SelectTarget`, ConfigGlobalTaskListTemplate: a
      // random target among those with HP > 0, limbo included; the lock keeps its HP above 0): one already held takes bounces with no
      // room left, and one this bounce takes to its lock stays among the targets. Its hits are wasted (framework review SWK-R3).
      const lockedBefore = this.enemies.limbo.filter((enemy) => this.enemies.changesPhase(enemy))
      for (const enemy of lockedBefore) room.set(enemy, 0)
      const targets = [...ids, ...lockedBefore]
      const held = new Set(targets.filter((enemy) => lockedBefore.includes(enemy) || this.enemies.locksAtZero(enemy)))
      for (const part of stageBounces) {
        if (part.shape !== 'bounce') continue
        const perHit = new Map<UnitId, number>()
        for (const enemy of targets) {
          const one = new Map<number, Asked>([[part.hit, part.worldWeight === undefined
            ? { plain: part.scaling, weighted: [] }
            : { plain: 0, weighted: [{ scaling: part.scaling, weight: part.worldWeight }] }]])
          perHit.set(enemy, priceAsked(enemy, one).damage)
        }
        const { hits: landed, left } = this.random === undefined
          ? shareBounces(part.hits, targets, perHit, room, held)
          : drawBounces(part.hits, targets, perHit, room, held, this.random)
        bounceHits.set(part, landed)
        this.bouncesLeftOfLastAttack.push(left)
        const group = `bounce:${spec.parts.indexOf(part)}`
        for (const [enemy, h] of landed) {
          if (!(h > 0)) continue
          // Drawn (the Monte Carlo option): the hits it got are certain.
          add(enemy, part.hit, part.scaling * h, this.random === undefined ? { hits: part.hits, chance: h / part.hits, group } : undefined, part.worldWeight, h, part.hitSplit)
        }
      }
    }

    if (spec.chance !== undefined && !(spec.chance >= 0 && spec.chance <= 1 + 1e-12)) throw new Error(`${spec.attacker}'s ${spec.ability} attack: chance must be in [0, 1], got ${spec.chance}`)
    const happens = Math.min(1, spec.chance ?? 1)
    /** The probability that none of this attack's parts hit the enemy (K17), with the chance the attack happened at all (`chance`). */
    const missChance = (enemy: UnitId): number => {
      let miss = certain.has(enemy) ? 0 : 1
      if (!certain.has(enemy)) {
        for (const group of randomGroups.values()) {
          const perHit = group.perHit.get(enemy)
          if (perHit !== undefined) miss *= (1 - Math.min(1, perHit)) ** group.hits
        }
      }
      // Exactly the old value for an attack that surely happened (no rounding moves an existing result).
      return happens === 1 ? miss : 1 - (1 - miss) * happens
    }

    const toughness = this.toughnessByEnemy(attacker, spec.parts, bounceHits)

    let total = 0
    // The field, then any enemy in limbo a part still aims at (its damage is booked as wasted).
    const booked = [...ids, ...[...multiples.keys(), ...toughness.keys()].filter((e, i, all) => !ids.includes(e) && all.indexOf(e) === i)]
    for (const enemy of booked) {
      const byHit = multiples.get(enemy)
      const byPartHit = toughness.get(enemy)
      if (byHit === undefined && byPartHit === undefined) continue
      // The kernel's state for this enemy as it is when the attack lands: a hit that breaks the enemy is
      // priced as against an enemy that is not yet broken, like every other hit of the same attack.
      const { result } = priced(enemy)
      if (byHit !== undefined) {
        const { hits } = priced(enemy)
        // Crits drawn (BattleSetup.random.crits): one draw per enemy and in-game hit when the attack lands (each weighing its share of its
        // part's multiple: `critHitWeights`, DESIGN.md "One crit per in-game hit"); the room and bounce sharing above stay on expected
        // prices (an approximation: a bounce is shared out as if every hit dealt its expected damage).
        const random = this.random
        const critFactor = random !== undefined && drawsCrits
          ? (index: number) => {
              const entries = hitCounts.get(enemy)?.get(index)
              return drawCritFactor(hits[index]?.crit, entries === undefined ? 1 : critHitWeights(entries), random)
            }
          : undefined
        const { damage, scaling } = priceAsked(enemy, byHit, critFactor)
        total += damage
        if (this.current) {
          this.current.enemiesHit.add(enemy)
          this.current.miss.set(enemy, (this.current.miss.get(enemy) ?? 1) * missChance(enemy))
        }
        // The Elation DMG share matters for Voracity Corrosion and for a barrier that Elation DMG is exempt from.
        const enemySpec = this.enemies.specOf(enemy)
        const elation = (enemySpec.corrosion === undefined && !(enemySpec.interactions ?? []).some((x) => x.kind === 'barrier')) || !(damage > 0)
          ? 0
          : this.elationShare(attacker, spec.ability, byHit, hits, damage)
        const elationHit = [...byHit.keys()].some((i) => hits[i]?.elation === true)
        this.recordDamage(attacker, enemy, spec.ability, scaling, damage, 1 - missChance(enemy), undefined, elation, elationHit)
      }
      // Weakness Break Efficiency raises what the attack removes (K7), each part's by the Break Efficiency of the entity dealing its kernel
      // hit (`HitResult.breakEfficiency`: a memosprite's own for its hits, framework review EV #26), else the attacker's (`stats`).
      // Toughness vulnerability is not modelled.
      // Summed per Break Efficiency in the parts' order, so an attack whose hits share one value removes exactly base x (1 + it).
      let base = 0
      let removed = 0
      if (byPartHit !== undefined) {
        const own = this.hitsOfOrUndefined(spec.ability, result)
        const byFactor = new Map<number, number>()
        for (const [hit, amount] of byPartHit) {
          base += amount
          const factor = 1 + (own?.[hit]?.breakEfficiency ?? result.stats.breakEfficiency ?? 0)
          byFactor.set(factor, (byFactor.get(factor) ?? 0) + amount)
        }
        for (const [factor, amount] of byFactor) removed += amount * factor
      }
      if (base > 0) {
        const layers = this.enemies.has(enemy) ? this.enemies.toughnessLayersLeft(enemy) : 0
        const broke = this.enemies.reduceToughness(enemy, removed)
        // Every layer emptied before the last is its own countdown and Break DMG (with carry-over one attack can empty several).
        const after = broke || !this.enemies.has(enemy) ? 0 : this.enemies.toughnessLayersLeft(enemy)
        const layerBreaks = broke ? layers - 1 : Math.max(0, layers - after)
        for (let i = 0; i < layerBreaks; i++) total += this.layerBreak(attacker, enemy)
        if (broke) total += this.weaknessBreak(attacker, enemy)
      }
    }
    this.timeline.bus.emit('attackResolved', { attacker: spec.attacker, ability: spec.ability, parts: spec.parts, ...(spec.dealtBy !== undefined && { dealtBy: spec.dealtBy }) })
    return total
  }

  /**
   * Per enemy, the base toughness (internal units, before Weakness Break Efficiency) each part removes, with the part's kernel hit
   * (`HitPart.hit`), in the parts' order.
   * A part removes toughness only from an enemy weak to the attacker's element, unless it ignores weakness;
   * with `weaknesses: 'all'` every element is a weakness (S5). A Weakness applied at a chance (`weaknessChance`, an implant)
   * removes that share of the part's toughness. An enemy no part touches has no entry.
   */
  private toughnessByEnemy(attacker: Member, parts: readonly HitPart[], bounceHits?: ReadonlyMap<HitPart, ReadonlyMap<UnitId, number>>): Map<UnitId, Array<[number, number]>> {
    const out = new Map<UnitId, Array<[number, number]>>()
    const ids = this.enemies.ids
    let ignores = false
    let hit = 0
    const add = (enemy: UnitId, amount: number | undefined) => {
      if (amount === undefined) return
      if (!(amount >= 0)) throw new Error(`${attacker.key} has a part with negative toughness ${amount}`)
      // Per enemy (a stage has its own list per enemy): only an enemy weak to the attacker's element, unless the part ignores it.
      // An applied Weakness (an implant) counts at the chance it is there (`weaknessChance`).
      const weak = ignores ? 1 : this.weaknessChance(enemy, attacker.kit.element)
      if (weak === 0) return
      let list = out.get(enemy)
      if (list === undefined) out.set(enemy, (list = []))
      list.push([hit, amount * weak])
    }
    for (const part of parts) {
      ignores = part.ignoresWeakness === true
      hit = part.hit
      switch (part.shape) {
        case 'single':
          add(this.onFieldOrPrimary(part.target ?? this.primary), part.toughness)
          break
        case 'blast': {
          const target = this.onFieldOrPrimary(part.target ?? this.primary)
          add(target, part.toughness)
          for (const neighbour of this.adjacentEnemies(target)) add(neighbour, part.adjacentToughness)
          break
        }
        case 'aoe':
          for (const enemy of ids) add(enemy, part.toughness)
          break
        case 'bounce': {
          // A stage's bounce: the hits each enemy took (`shareBounces`, or drawn); otherwise split evenly.
          const landed = bounceHits?.get(part)
          if (landed !== undefined) for (const [enemy, h] of landed) add(enemy, part.toughness === undefined ? undefined : part.toughness * h)
          else for (const enemy of ids) add(enemy, part.toughness === undefined ? undefined : (part.toughness * part.hits) / ids.length)
          break
        }
      }
    }
    return out
  }

  /** Books one enemy's damage: its HP, the attacker's and the cycle's totals, and the `damageDealt` event. */
  private recordDamage(
    attacker: Member,
    enemy: UnitId,
    ability: string,
    scaling: number,
    damage: number,
    chance: number,
    kind?: EngineEvents['damageDealt']['kind'],
    elationShare = 0,
    elationHit = false,
  ): void {
    // Fail fast (user, 2026-12-08; framework ledger 112): a negative or non-finite amount booked as damage is a bug upstream (a kit's
    // injection, a kernel price), never "less damage". It would lower the member's and the run's totals silently (review-fixes E2).
    if (!Number.isFinite(damage) || damage < 0) {
      throw new Error(`${attacker.key}'s ${ability} damage on ${enemy} is ${damage}; damage must be a finite number of 0 or more`)
    }
    // `enemyHpChanged` (HP-threshold effects): only for an enemy whose profile has HP.
    const hpBefore = this.enemies.specOf(this.enemies.hpHolder(enemy)).profile.hp === undefined ? undefined : this.enemies.hp(enemy)
    this.enemies.takeDamage(enemy, damage, elationShare, { unit: attacker.key, memosprite: ability.startsWith('MEMO_') || this.attackSpecInProgress?.dealtBy !== undefined })
    this.damageByMember[attacker.key]! += damage
    const byAbility = this.damageByAbility[attacker.key]!
    byAbility[ability] = (byAbility[ability] ?? 0) + damage
    if (this.reactingTo) this.reactingTo.damage += damage
    else if (this.current) this.current.damage += damage
    else this.unattributed += damage
    const cycleIndex = Math.min(this.timeline.cycle, this.setup.cycles) - 1
    this.damageByCycle[cycleIndex]! += damage
    this.timeline.bus.emit('damageDealt', {
      attacker: attacker.key,
      enemy,
      ability,
      scaling,
      damage,
      ...(kind !== undefined && { kind }),
      chance,
      ...(elationHit && { elation: true as const }),
      at: this.timeline.now,
      cycle: this.timeline.cycle,
    })
    if (hpBefore !== undefined) {
      this.timeline.bus.emit('enemyHpChanged', {
        enemy,
        attacker: attacker.key,
        ability,
        before: hpBefore,
        after: this.enemies.hp(enemy),
        maxHp: this.enemies.maxHp(enemy),
        at: this.timeline.now,
      })
    }
  }

  /**
   * Deals a stated amount of damage that the kernel does not price (Robin Summeretto's E1 True DMG, computed from a tally).
   * Booked like any hit: it lowers the enemy's HP, counts in the attacker's and the cycle's totals, and emits `damageDealt`
   * (`ability` is `label`, `scaling` 0, `chance` 1, and `kind` says it was flat so tallies of "non-True DMG" can skip it).
   * Nothing multiplies it and it takes no toughness. `attacker` is a member key; damage dealt by a summon or memosprite is
   * credited to its owner as everywhere else. Returns the amount dealt.
   */
  dealFlatDamage(spec: { attacker: string, enemy: UnitId, amount: number, kind: 'TRUE' | 'FLAT', label: string }): number {
    const attacker = this.member(spec.attacker)
    if (!this.enemies.known(spec.enemy)) throw new Error(`dealFlatDamage: "${spec.enemy}" is not an enemy`)
    // A defeated stage enemy: the amount goes nowhere.
    if (!this.enemies.has(spec.enemy)) return 0
    if (!(spec.amount >= 0)) throw new Error(`dealFlatDamage: amount must not be negative, got ${spec.amount}`)
    if (spec.amount === 0) return 0
    this.recordDamage(attacker, spec.enemy, spec.label, 0, spec.amount, 1, spec.kind)
    return spec.amount
  }

  /**
   * One damage-over-time tick (local fork, 2026-12-11; DESIGN.md "Damage over time on enemies"): `scaling` (1.8 is 180% of the
   * scaling stat) of the attacker's kernel hit `hit` of ability 'DOT', priced against `enemy` as it stands now (its debuff states
   * weighted as for any hit, K22) and booked as the attacker's 'DOT' damage. A DoT is not an attack and not a hit: no toughness, no
   * `attackResolved`, no action record, and its `damageDealt` carries `kind: 'DOT'` so that what reacts to an enemy being hit skips
   * it. It never crits (the kernel's DoT price has no CRIT). Inside an action its damage is credited to that action like any other
   * (K35); at an enemy's turn start (the usual case) it is unattributed. A defeated or unknown enemy takes nothing. Returns the damage.
   * The kernel's landing factor (`HitResult.dotLanding`) is divided out, state by state (K22): the debuff that ticks has landed
   * (framework review JQ #7; DESIGN.md "Damage over time on enemies").
   */
  dealDot(spec: { attacker: string, enemy: UnitId, scaling: number, hit?: number }): number {
    const attacker = this.member(spec.attacker)
    if (!this.enemies.known(spec.enemy)) throw new Error(`dealDot: "${spec.enemy}" is not an enemy`)
    if (!Number.isFinite(spec.scaling) || spec.scaling < 0) {
      throw new Error(`${spec.attacker}'s DOT tick asks for a multiple of ${spec.scaling}; a multiple must be a finite number of 0 or more`)
    }
    if (!this.enemies.has(spec.enemy) || spec.scaling === 0) return 0
    const index = spec.hit ?? 0
    let perUnit = 0
    for (const world of this.kernelWorlds(attacker, spec.enemy)) {
      const hits = this.hitsOf(attacker, 'DOT', world.result)
      const landing = hits[index]?.dotLanding ?? 1
      if (!(landing > 0 && landing <= 1)) {
        throw new Error(`${spec.attacker}'s DOT hit ${index} has a landing factor of ${landing} from the kernel; it must be above 0 and at most 1`)
      }
      perUnit += world.weight * this.damagePerUnitScaling(attacker, 'DOT', index, hits) / landing
    }
    const damage = perUnit * spec.scaling
    this.recordDamage(attacker, spec.enemy, 'DOT', spec.scaling, damage, 1, 'DOT')
    return damage
  }

  /**
   * The share of one enemy's damage from an attack that is Elation DMG, for Voracity Corrosion (`CORROSION_RULES`): the parts priced
   * from kernel hits Fribbels tags as Elation DMG (`HitResult.elation`: Elation Skills, Pearl's procs, Silver Wolf LV.999's Top Loot
   * Box, ...). Weighted parts count at their plain multiple here.
   */
  private elationShare(
    attacker: Member,
    ability: string,
    byHit: ReadonlyMap<number, { plain: number, weighted: Array<{ scaling: number, weight: () => number }> }>,
    hits: readonly HitResult[],
    damage: number,
  ): number {
    let elation = 0
    let all = 0
    for (const [index, asked] of byHit) {
      const multiple = asked.plain + asked.weighted.reduce((sum, w) => sum + w.scaling, 0)
      const price = this.damagePerUnitScaling(attacker, ability, index, hits) * multiple
      all += price
      if (hits[index]?.elation === true) elation += price
    }
    return all > 0 && damage > 0 ? Math.min(1, elation / all) : 0
  }

  /**
   * An enemy has just been broken by `attacker` (K7, K7b). In order: Break DMG, the base delay, the element's
   * effect, then the `weaknessBroken` event. Returns the Break DMG.
   *
   * Break DMG is the kernel's own BREAK number for this attacker against this enemy, priced with the enemy
   * broken (the multiplier 1.0 instead of 0.9; srsim reads the enemy's toughness, now 0, when the Break DMG
   * lands). Fribbels' BREAK ability has no ATK-style multiple, so it does not go through the per-100% path.
   * IN-GAME CHECK: Break DMG at x1.0 (broken). Fribbels' own default prices its BREAK number at 0.9.
   * Damage over time (Bleed, Burn, Shock, Wind Shear, Entanglement's and Freeze's damage) is out of scope.
   *
   * Break effects are debuffs while they last (K24): Entanglement (Entangled, 1 turn), Imprisonment (the shared Imprisoned
   * state, with its SPD cut) and Freeze (Frozen, until the skipped turn ends) are modifiers with `debuff: true`, so every
   * debuff count and "against debuffed" check sees them. They ARE recorded as debuffs inflicted during the action that
   * broke the enemy (`actionUsed.debuffed`), so they trigger Acheron's talent: checked in game by Smitty 2026-11-15
   * (a Quantum break by Fu Xuan's Basic ATK, which applies no debuff of its own, gave Acheron a Slashed Dream).
   * The damage-over-time break effects (Shock, Burn, Bleed, Wind Shear) are not modelled at all, not even as debuffs.
   */
  private weaknessBreak(attacker: Member, enemy: UnitId): number {
    const result = this.kernelResult(attacker, enemy)
    const breakHits = result.hits.BREAK
    if (breakHits === undefined) {
      throw new Error(
        `The kernel has no BREAK ability for ${attacker.key}, so its Break DMG cannot be priced (it has: ${Object.keys(result.hits).join(', ')})`,
      )
    }
    const damage = breakHits.reduce((sum, hit) => sum + hit.damage, 0)
    this.recordDamage(attacker, enemy, 'BREAK', 0, damage, 1)

    const be = result.stats.BE
    this.timeline.delay(enemy, BREAK_BASE_DELAY)
    const element = attacker.kit.element
    switch (element) {
      case 'Quantum':
        this.timeline.delay(enemy, ENTANGLEMENT_DELAY * (1 + be))
        this.applyDebuff({
          id: ENTANGLED,
          target: enemy,
          source: attacker.key,
          duration: { turns: 1, tick: 'turnEnd' },
        })
        break
      case 'Imaginary':
        this.imprison(enemy, attacker.key, IMPRISONMENT_DELAY * (1 + be), true)
        break
      case 'Ice':
        this.enemies.freeze(enemy)
        // The frozen enemy's skipped turn is its next one; the debuff ends with it.
        this.applyDebuff({
          id: FROZEN,
          target: enemy,
          source: attacker.key,
          duration: { turns: 1, tick: 'turnEnd' },
        })
        break
      default:
        break
    }
    this.timeline.bus.emit('weaknessBroken', {
      enemy,
      attacker: attacker.key,
      element,
      at: this.timeline.now,
      cycle: this.timeline.cycle,
    })
    return damage
  }

  /**
   * `attacker` emptied a Toughness layer of `enemy` that was not its last (`EnemySpec.toughnessLayers`): the attacker's Break DMG and
   * nothing else (no delay, no break effect, no `weaknessBroken`). Data: the attacker's `TriggerStanceCountDown_Test` (Avatar_Common_Ability
   * Avatar_Common_PassiveSkill; OnTriggerStanceCountDown, while the target's StanceCount is still 1 or more) runs GlobalTaskListTemplate
   * `StanceCountDown_<attacker's element>`: DamageByAttackProperty ByBreakDamage, BreakDamagePercentage = element multiplier x
   * (2 + TargetStance / k) / 4 with TargetStance = the target's MaxStance (the element multipliers 2 / 2 / 1.5 / 1 / 1 / 0.5 / 0.5 of
   * a Weakness Break; with k = 30, the unresolved second hash, the usual 0.5 + MaxToughness / 120): the kernel's BREAK number, priced
   * against the enemy as it stands (not broken: x0.9). Returns the damage.
   * Checked once (J3 recording, 302.0 s): The Herta's first layer of the Judge of Oblivion, "Break 4449" in game, 4,449 here. TL4.
   */
  private layerBreak(attacker: Member, enemy: UnitId): number {
    const breakHits = this.kernelResult(attacker, enemy).hits.BREAK
    if (breakHits === undefined) throw new Error(`The kernel has no BREAK ability for ${attacker.key}, so a layer's Break DMG cannot be priced`)
    const damage = breakHits.reduce((sum, hit) => sum + hit.damage, 0)
    this.recordDamage(attacker, enemy, 'BREAK', 0, damage, 1)
    return damage
  }

  /**
   * An enemy's max HP and current HP. Current HP is below 0 once the enemy has taken more than its
   * max, because enemies do not die (S6, K10). Stops with an error if the profile has no HP.
   */
  enemyHp(enemy: UnitId): { current: number, max: number } {
    return { current: this.enemies.hp(enemy), max: this.enemies.maxHp(enemy) }
  }

  /**
   * The enemy among `candidates` with the highest current HP (K10), for effects that say "the enemy with the
   * highest HP". Enemies within `HP_TIE` of the top are tied. A tie goes to the primary target if it is among
   * the tied, else to the first in standing order.
   *
   * KNOWN APPROXIMATION, undecided (DESIGN.md, "Known approximations"): the game does not say how a tie
   * without the primary is broken. That choice changes damage once the tied enemies can differ, so it is
   * guarded: when the primary is not among the tied, the hit that `pricing` names is priced per unit multiple
   * against each tied enemy, the way `attack` prices it, and if the prices differ by more than `PRICE_TIE`
   * a warning is recorded (once per attacker, ability, hit and tied set, with a count) in `BattleResult.warnings`.
   * When the primary is tied, or nothing is tied, the rule is decided and nothing is priced.
   */
  highestHpAmong(candidates: readonly UnitId[], pricing: HitPricing): UnitId {
    const standing = this.enemies.ids
    // A stage: defeated enemies are not candidates; none left on the field (also an empty list: kits pass live field arrays
    // that the same action's kills can empty), the primary.
    if (this.enemies.mortal) {
      candidates = candidates.filter((c) => this.enemies.has(c))
      if (candidates.length === 0) return this.primary
    }
    if (candidates.length === 0) throw new Error('highestHpAmong needs at least one candidate')
    const ordered = [...candidates].sort((a, b) => standing.indexOf(a) - standing.indexOf(b))
    const hp = ordered.map((enemy) => this.enemies.hp(enemy))
    const top = Math.max(...hp)
    const tied = ordered.filter((_, i) => top - hp[i]! <= HP_TIE * Math.max(1, Math.abs(top)))
    if (tied.includes(this.primary)) return this.primary
    const chosen = tied[0]!
    if (tied.length > 1) this.guardTie(tied, chosen, pricing)
    return chosen
  }

  private guardTie(tied: UnitId[], chosen: UnitId, pricing: HitPricing): void {
    const attacker = this.member(pricing.attacker)
    const prices = tied.map((enemy) =>
      this.damagePerUnitScaling(attacker, pricing.ability, pricing.hit, this.abilityHits(attacker, pricing.ability, enemy)),
    )
    const lo = Math.min(...prices)
    const hi = Math.max(...prices)
    if (hi - lo <= PRICE_TIE * Math.max(Math.abs(hi), Math.abs(lo))) return
    const key = [pricing.attacker, pricing.ability, pricing.hit, ...tied].join('|')
    const seen = this.tieRecords.get(key)
    if (seen) {
      seen.count += 1
      return
    }
    this.tieRecords.set(key, { pricing, tied, prices, chosen, at: this.timeline.now, cycle: this.timeline.cycle, count: 1 })
  }

  private tieWarnings(): RunWarning[] {
    return [...this.tieRecords.values()].map((r): RunWarning => {
      const prices = r.tied.map((enemy, i) => `${enemy} ${r.prices[i]!.toPrecision(7)}`).join(', ')
      const message = (
        `Undecided "highest HP" tie: ${r.pricing.attacker}'s ${r.pricing.ability} hit ${r.pricing.hit} had the enemies ` +
        `${r.tied.join(', ')} tied for the highest HP, the primary target not among them, and they price it differently ` +
        `(damage per 100% of the scaling stat: ${prices}). It went to ${r.chosen} (first in standing order); the game does ` +
        `not say how such a tie is broken, so this choice changes damage. First at AV ${r.at.toFixed(1)}, cycle ${r.cycle}; ` +
        `${r.count} time${r.count === 1 ? '' : 's'} in this battle. See DESIGN.md, "Known approximations".`
      )
      return { severity: 'warning', code: 'undecided-tie', message }
    })
  }

  /** Warnings kits raised (`warn`), one per code and member. */
  private readonly kitWarnings = new Map<string, RunWarning>()

  /**
   * Records a warning for the run result (K19), once per code and member: a later call with the same code and member replaces the
   * message (so a kit can keep a count current). No team or enemy count here: the runner in src/run adds them.
   */
  warn(warning: RunWarning): void {
    this.kitWarnings.set(`${warning.code}\u0000${warning.member ?? ''}`, warning)
  }

  // ---------------------------------------------------------------- running

  run(): BattleResult {
    this.elation.onBattleStart()
    for (const member of this.members) member.instance.onBattleStart?.({ techniques: member.technique ?? this.setup.start.techniques })
    // K37: actions inserted at battle entry, after every battle-start effect and before the first Ultimate window and turn.
    const inserts = this.battleStartInserts ?? []
    this.battleStartInserts = undefined
    for (const body of inserts) body()
    this.enemies.settle()
    this.ultimateWindow()
    const stage = this.setup.stage
    this.timeline.run({
      cycles: this.setup.cycles,
      takeTurn: (turn) => {
        this.takeTurn(turn)
        this.enemies.settle()
      },
      // A stage ends when its last wave is cleared, or when no character is left standing.
      // A mode may end it earlier (Pure Fiction's cycle limit, Apocalyptic Shadow's action-value timer).
      ...(stage !== undefined && {
        stop: () => this.enemies.cleared || this.members.every((m) => this.party.get(m.key).downed) || (this.mode?.stop?.() ?? false),
      }),
    })
    return {
      cycles: this.setup.cycles,
      enemyCount: this.setup.enemyCount,
      totalDamage: this.damageByCycle.reduce((a, b) => a + b, 0),
      damageByCycle: [...this.damageByCycle],
      damageByMember: { ...this.damageByMember },
      unattributedDamage: this.unattributed,
      actions: [...this.actionLog],
      downed: [...this.downed],
      downedAt: this.downedAt.map((d) => ({ ...d })),
      damageByAbility: Object.fromEntries(Object.entries(this.damageByAbility).map(([k, v]) => [k, { ...v }])),
      kernelCalls: this.kernelCalls,
      ...(stage !== undefined && { stage: this.stageResult(stage) }),
      warnings: [...this.tieWarnings(), ...this.kitWarnings.values()],
      ...(this.globalPassives === undefined ? {} : { globalPassives: this.globalPassives.records.map((r) => ({ ...r, events: r.events.map((e) => ({ ...e, units: [...e.units] })) })) }),
      ...(this.setup.random?.allyCc === true && this.random !== undefined ? { allyCrowdControl: { landed: this.allyImprisonments, blocked: this.allyCrowdControlBlocked, resisted: this.allyCrowdControlResisted, dispelled: this.allyCrowdControlDispelled } } : {}),
    }
  }

  private stageResult(stage: StageBattleSetup): StageResult {
    const clear = this.enemies.clearTime
    const clears = this.enemies.waveClearTimes
    return {
      id: stage.id,
      targeting: stage.targeting,
      cleared: clear !== undefined,
      ...(clear !== undefined && { clearedAt: clear.at, clearCycle: clear.cycle }),
      ...(stage.cycleLimit !== undefined && { cycleLimit: stage.cycleLimit }),
      withinLimit: clear !== undefined && (stage.cycleLimit === undefined || clear.cycle <= stage.cycleLimit),
      waves: stage.waves.map((_, i) => {
        const done = clears.find((c) => c.wave === i + 1)
        return { wave: i + 1, ...(done !== undefined && { clearedAt: done.at, cycle: done.cycle }) }
      }),
      enemies: this.enemies.report(),
      overkill: this.enemies.overkill,
      bigHelp: stage.bigHelp !== undefined,
      ...(this.mode !== undefined && { score: this.mode.score() }),
    }
  }

  private takeTurn(turn: TurnInfo): void {
    this.turnInProgress = { unit: turn.unit, acted: false }
    try {
      this.runTurn(turn)
    } finally {
      this.turnInProgress = undefined
    }
  }

  private runTurn(turn: TurnInfo): void {
    if (this.enemies.known(turn.unit)) {
      // An enemy taken to 0 HP at its own turn start, outside any action (Thanatoplum Rebloom's Break DMG in a recovery hold), leaves
      // or revives first (`Enemies.settle`); a defeated one takes no turn.
      if (!this.enemies.has(turn.unit)) this.enemies.settle()
      if (this.enemies.has(turn.unit)) this.enemies.takeTurn(turn)
      this.timeline.bus.emit('turnActionsDone', turn)
      this.ultimateWindow()
      return
    }
    const event = this.battleEvents.get(turn.unit)
    if (event) {
      // Run by its module (Aha). Ultimates and extra turns asked for during it wait until it is over.
      this.ultimateWindow()
      event.takeTurn(turn)
      this.timeline.bus.emit('turnActionsDone', turn)
      this.ultimateWindow()
      return
    }
    const summon = this.summonMap.get(turn.unit)
    if (summon) {
      // The owner's kit runs it; no policy rule is read for a summon.
      this.ultimateWindow()
      if (this.summonMap.has(summon.id)) summon.takeTurn(turn)
      this.timeline.bus.emit('turnActionsDone', turn)
      this.ultimateWindow()
      return
    }
    // An Imprisoned ally (`imprisonAlly`) loses this turn: the Imprisonment ends with it (ModifierPhase1End); Ultimates may still come.
    if (this.imprisonedAllies.delete(turn.unit)) {
      this.ultimateWindow()
      this.timeline.bus.emit('turnActionsDone', turn)
      this.ultimateWindow()
      return
    }
    const memosprite = this.memospriteMap.get(turn.unit)
    if (memosprite) {
      // Run by the owner's kit, like a summon; a regular turn (it has SPD) or an extra one.
      this.ultimateWindow()
      if (this.memospriteMap.has(memosprite.id)) memosprite.takeTurn(turn)
      this.timeline.bus.emit('turnActionsDone', turn)
      this.ultimateWindow()
      return
    }
    const member = this.member(turn.unit)
    this.ultimateWindow()
    // A character downed in the window that opens its turn (an enemy's attack set off by an ally's Ultimate) takes no turn: the
    // timeline has dropped it (`removeDownedFromTimeline`), and the turn ends quietly, as after an action below.
    if (this.party.get(member.key).downed || !this.timeline.has(member.key)) return
    // A kit may keep its turn open after an action (`KitInstance.continuesTurn`, Archer's Circuit Connection): the policy is read
    // again for the same turn, with the Ultimate window between, until the kit lets the turn end.
    for (let taken = 0; ; taken++) {
      if (taken >= MAX_ACTIONS_PER_TURN) {
        throw new Error(`${member.key} took more than ${MAX_ACTIONS_PER_TURN} actions in one turn: its kit's continuesTurn never lets the turn end`)
      }
      const rule = this.setup.policy.find((r) => r.unit === member.key && r.use !== 'ultimate' && this.applies(r))
      if (!rule) {
        throw new Error(
          `No policy rule applies on ${member.key}'s turn ${turn.index}${taken > 0 ? ` (action ${taken + 1} of the same turn: its kit keeps the turn open)` : ''} ` +
            `(AV ${turn.at.toFixed(1)}, cycle ${turn.cycle}, ${this.skillPointCount} skill points). ` +
            `Add an unconditional fallback such as a basic attack${taken > 0 ? ", or the kit's action that ends the turn" : ''}.`,
        )
      }
      this.withRuleTarget(rule, () => member.instance.actions[rule.use]!.use(rule.target))
      this.turnInProgress!.acted = true
      this.ultimateWindow()
      if (this.party.get(member.key).downed || !this.timeline.has(member.key)) return
      if (!(member.instance.continuesTurn?.() ?? false)) return
    }
  }

  private ultimateWindow(): void {
    for (let used = 0; ; used++) {
      if (used > 100) throw new Error('More than 100 Ultimates in one window: an Ultimate is not using up its charge')
      const rule = this.setup.policy.find((r) => r.use === 'ultimate' && this.party.has(r.unit) && this.applies(r))
      if (!rule) return
      this.withRuleTarget(rule, () => this.member(rule.unit).instance.actions.ultimate!.use(rule.target))
    }
  }

  /**
   * Runs a policy rule's action with its `enemyTarget` (a strategy or an enemy) as the primary target, when the rule has one and
   * it names an enemy on the field (stages only; the default primary otherwise).
   */
  private withRuleTarget(rule: Rule, use: () => void): void {
    const enemy = rule.enemyTarget === undefined ? undefined : this.enemies.resolveTarget(rule.enemyTarget)
    if (enemy === undefined) {
      use()
      return
    }
    this.enemies.setPrimaryOverride(enemy)
    try {
      use()
    } finally {
      this.enemies.setPrimaryOverride(undefined)
    }
  }

  private applies(rule: Rule): boolean {
    if (this.party.get(rule.unit).downed) return false
    // An Imprisoned ally cannot use its Ultimate until its lost turn has passed (`imprisonAlly`).
    if (rule.use === 'ultimate' && this.imprisonedAllies.has(rule.unit)) return false
    // K36: a rule whose target is downed (or not on the field) does not apply, like an unmet condition.
    if (rule.target !== undefined && !this.onField(rule.target)) return false
    const action = this.member(rule.unit).instance.actions[rule.use]!
    return action.canUse() && rule.when.every((c) => this.holds(c))
  }

  /** An enemy, or an ally that is in the party and not downed. */
  private onField(target: UnitId): boolean {
    if (this.enemies.has(target)) return true
    return this.party.has(target) && !this.party.get(target).downed
  }

  private holds(condition: Condition): boolean {
    const value = this.quantity(condition.what)()
    if (typeof value === 'boolean') {
      if (condition.is === undefined) throw new Error(`Condition on "${condition.what}" needs "is": it is a yes/no value`)
      return value === condition.is
    }
    if (condition.is !== undefined) throw new Error(`Condition on "${condition.what}" cannot use "is": it is a number`)
    return (condition.min === undefined || value >= condition.min) && (condition.max === undefined || value <= condition.max)
  }

  /** Resolves a condition path to a reader, or throws if nothing publishes it. */
  private quantity(path: string): () => number | boolean {
    const [owner, ...rest] = path.split('.')
    const name = rest.join('.')
    if (owner === 'team' && name === 'skill_points') return () => this.skillPointCount
    if (owner === 'battle' && name === 'cycle') return () => this.timeline.cycle
    // The wave in progress, from 1 (a stage's waves; 1 for an enemy profile, which has one).
    if (owner === 'battle' && name === 'wave') return () => this.enemies.wave
    if (owner === 'team' && name === 'punchline') return () => this.elation.punchline
    const member = this.members.find((m) => m.key === owner)
    if (member) {
      const own = member.instance.quantities?.[name]
      if (own) return own
      const combatant = () => this.party.get(member.key)
      if (name === 'energy') return () => combatant().energy
      if (name === 'hp_share') return () => combatant().hp / combatant().maxHp
      if (name === 'ultimate_ready') return () => member.instance.actions.ultimate?.canUse() ?? false
      if (name === 'certified_banger') return () => this.elation.certifiedBanger(member.key)
      // This member's own turn (regular or extra) is in progress and it has taken an action in it: true only in the Ultimate
      // window right after its action (local fork, 2026-12-09), so a rule can hold an Ultimate to "on my turn, after my action"
      // as a player does. False in every other window (another unit's turn, an Aha Instant, an enemy turn, battle entry).
      if (name === 'acted_this_turn') return () => this.turnInProgress?.unit === member.key && this.turnInProgress.acted
      // Ultimates this member has used since the current wave began (local fork, 2026-12-10): "one Ultimate in wave 1, the other held for
      // wave 2" (framework policy variant n1_video) as a player plays it, also when energy comes early (the Monte Carlo option).
      if (name === 'ultimates_this_wave') return () => this.ultimatesThisWave.get(member.key) ?? 0
    }
    throw new Error(`Unknown quantity "${path}" in a policy condition`)
  }

  /** Fails fast on a policy that names an action or a quantity that does not exist. */
  private checkPolicy(): void {
    for (const [i, rule] of this.setup.policy.entries()) {
      const member = this.members.find((m) => m.key === rule.unit)
      if (!member) throw new Error(`policy[${i}]: no member "${rule.unit}"`)
      if (!member.instance.actions[rule.use]) {
        throw new Error(
          `policy[${i}]: ${rule.unit} has no action "${rule.use}" (it has: ${Object.keys(member.instance.actions).join(', ')})`,
        )
      }
      if (rule.enemyTarget !== undefined && !this.enemies.isTargetName(rule.enemyTarget)) {
        throw new Error(
          `policy[${i}]: enemy_target "${rule.enemyTarget}" is not a targeting strategy (highest-hp, lowest-hp-first, lowest-max-hp-first), ` +
            'an enemy unit id of this battle or a stage enemy key',
        )
      }
      for (const condition of rule.when) {
        try {
          this.quantity(condition.what)
        } catch (cause) {
          throw new Error(`policy[${i}]: ${(cause as Error).message}`)
        }
      }
    }
  }

  // ---------------------------------------------------------------- kernel

  /** Every hit of one ability for the attacker against one enemy, in the enemy's current state. */
  private abilityHits(attacker: Member, ability: string, enemy: UnitId): HitResult[] {
    return this.hitsOf(attacker, ability, this.kernelResult(attacker, enemy))
  }

  /**
   * What the kernel says for the attacker against one enemy, in the enemy's current state (cached by request).
   *
   * Debuffs are present with a probability (K22). The expected damage is the weighted mean over the debuff states
   * ("worlds"): the uncertain modifiers (presence below 1) on this enemy and on the allies are taken as independent, each
   * combination of present / absent is one world with the product of its probabilities, and the kernel prices each world
   * with every debuff read as a certain fact (`presence`, `debuffCount`, `debuffChance` return 0 or 1 there). With no
   * uncertain modifier there is one world and nothing changes. A hit that exists in only some worlds (Silver Wolf's E4
   * Additional DMG needs one debuff) is the mean over the worlds that have it, and the kit scales it by the expected
   * count. Because every consumer reads the same world, two effects that depend on the same debuff stay consistent.
   */
  private kernelResult(attacker: Member, enemy: UnitId): DamageResult {
    return mixWorlds(this.kernelWorlds(attacker, enemy))
  }

  /**
   * The debuff states of `enemy` with their probabilities and the kernel's answer in each (see `kernelResult`). States
   * that price to the same request are one entry. A single entry with `present` undefined means nothing is uncertain.
   */
  private kernelWorlds(attacker: Member, enemy: UnitId): KernelWorld[] {
    // The enemy's modifiers, then each member's in member order (plain loops: this runs for every price, perf-2026-12.md).
    const { modifiers } = this.timeline
    const uncertain: Modifier[] = []
    for (const m of modifiers.on(enemy)) if (m.chance < 1) uncertain.push(m)
    for (const member of this.members) for (const m of modifiers.on(member.key)) if (m.chance < 1) uncertain.push(m)
    if (uncertain.length === 0) return [{ weight: 1, present: undefined, result: this.priceWorld(attacker, enemy, undefined) }]
    if (uncertain.length > MAX_UNCERTAIN_MODIFIERS) {
      throw new Error(
        `${uncertain.length} uncertain modifiers (presence below 1) around ${enemy} is more than the ${MAX_UNCERTAIN_MODIFIERS} the debuff states are enumerated for`,
      )
    }
    const worlds: KernelWorld[] = []
    for (let mask = 0; mask < 1 << uncertain.length; mask++) {
      let weight = 1
      const present = new Set<string>()
      uncertain.forEach((modifier, i) => {
        if (mask & (1 << i)) {
          weight *= modifier.chance
          present.add(worldKey(modifier))
        } else weight *= 1 - modifier.chance
      })
      if (weight <= 0) continue
      worlds.push({ weight, present, result: this.priceWorld(attacker, enemy, present) })
    }
    return worlds
  }

  /** Runs `read` with the debuff state `world` in force (`presence` and the like return its exact values). */
  private readInWorld<T>(world: ReadonlySet<string> | undefined, read: () => T): T {
    const before = this.world
    this.world = world
    try {
      return read()
    } finally {
      this.world = before
    }
  }

  /** The kernel's answer for the attacker against one enemy with the debuff state `world` (undefined: probabilities, see `presence`). */
  private priceWorld(attacker: Member, enemy: UnitId, world: ReadonlySet<string> | undefined): DamageResult {
    if (this.collectingState) {
      throw new Error(
        `The kernel was asked (Battle.combatStats, attack or a price) for ${attacker.key} while the battle was collecting a ` +
          "kit's or module's attackerState / teammateState for another request. A kit must not ask the kernel from its own " +
          'attackerState or teammateState: it would loop. Read it from an action or an event listener instead.',
      )
    }
    this.collectingState = true
    this.world = world
    let state: ReturnType<KitInstance['attackerState']>
    let gear: ReturnType<typeof attackerEquipmentState>
    const injectedBuffs: InjectedBuff[] = []
    const extraHits: ExtraHit[] = []
    const teammateKeys: unknown[] = []
    let teammates: KernelTeammate[]
    try {
      state = attacker.instance.attackerState(enemy)
      // The attacker's own extra hits first (local fork, 2026-12-10: Cerydra's Additional DMG), then the teammates' (K23).
      extraHits.push(...(state.extraHits ?? []))
      gear = attackerEquipmentState(attacker.equipmentInstances, enemy, attacker.key)
      // Injected buffs (K15a): the attacker's own, then each teammate's that are aimed at the team. A teammate's
      // 'self' buff changes only that teammate, so it does not reach the attacker's damage. Extra hits (K23) are the
      // teammates' gifts to the attacker, merged in the same pass. Equipment modules' injected buffs follow the same rule as
      // the kits': all of the attacker's own gear, and a teammate's gear only where aimed at the team (after that teammate's kit).
      injectedBuffs.push(...(state.injectedBuffs ?? []), ...(gear.injectedBuffs ?? []), ...this.fieldBuffs)
      // The attacker's own gear's extra hits come first, then the teammates' (the order `collectExtraHits` lists them in).
      extraHits.push(...(gear.extraHits ?? []))
      // The stage mode's rules on this enemy (DMG taken, a Boss's DMG reduction): src/modes. Must not ask the kernel.
      if (this.mode?.injectedBuffs) injectedBuffs.push(...this.mode.injectedBuffs(attacker.key, enemy))
      if (this.enemyMechanics) injectedBuffs.push(...this.enemyMechanics.injectedBuffs(enemy, attacker.kit.element), ...this.enemyMechanics.attackerInjectedBuffs(attacker.key))
      teammates = this.members
        .filter((m) => m !== attacker)
        .map((m) => {
          const own = m.instance.teammateState(attacker, enemy)
          injectedBuffs.push(...(own.injectedBuffs ?? []).filter((b) => b.target === 'team'))
          extraHits.push(...(own.extraHits ?? []))
          const worn = teammateEquipmentState(m.equipmentInstances, attacker, enemy, m.key)
          injectedBuffs.push(...(worn.injectedBuffs ?? []).filter((b) => b.target === 'team'))
          // This teammate's part of the cache key (`askKernel`): what the request takes from its state, 0 where it takes the unit's own.
          teammateKeys.push([m.key, own.characterConditionals || 0, worn.lightConeConditionals || 0, worn.teamRelicSet === undefined ? 0 : worn.teamRelicSet, worn.teamOrnamentSet === undefined ? 0 : worn.teamOrnamentSet])
          return {
            ...m.kernel.unit,
            ...(own.characterConditionals && { characterConditionals: own.characterConditionals }),
            ...(worn.lightConeConditionals && { lightConeConditionals: worn.lightConeConditionals }),
            ...(worn.teamRelicSet !== undefined && { teamRelicSet: worn.teamRelicSet }),
            ...(worn.teamOrnamentSet !== undefined && { teamOrnamentSet: worn.teamOrnamentSet }),
          }
        })
    } finally {
      this.collectingState = false
      this.world = undefined
    }
    this.checkExtraHits(attacker, extraHits)
    const weakTo = (element: Element) => this.isWeakTo(enemy, element)
    // The enemy's own numbers: in a stage its profile, its RES to the attacker's element and the number standing in its wave; for
    // an enemy profile the profile and the scenario's count (unchanged requests, so unchanged results).
    const spec = this.enemies.specOf(enemy)
    const profile = spec.profile
    const stage = this.setup.stage !== undefined
    // FINAL_DMG_MULTIPLY (a separate DMG multiplier, src/kernel/types.ts) is applied here, after the kernel, to every damage hit:
    // the kernel's own FINAL_DMG sum (kits add to it inside the kernel) cannot take a factor of its own.
    const multiplies = injectedBuffs.filter((b) => b.stat === 'FINAL_DMG_MULTIPLY')
    const filtered = multiplies.filter((b) => (b.exceptAbilityKinds?.length ?? 0) > 0 || b.exceptElation === true)
    const multiply = multiplies.filter((b) => !filtered.includes(b)).reduce((m, b) => m * (1 + b.value), 1)
    const kernelBuffs = injectedBuffs.filter((b) => b.stat !== 'FINAL_DMG_MULTIPLY')
    // An enemy immune to some elements now (`TallyState`, `ImmunityFromSummons`): hits of those elements deal nothing.
    const immune = this.enemyMechanics?.immuneTo(enemy) ?? []
    const scaled = (r: DamageResult): DamageResult => {
      let out = multiply === 1 ? r : scaleDamage(r, multiply)
      // A multiplier gated by the hit's kind (`InjectedBuff.exceptAbilityKinds` / `exceptElation`): per hit.
      if (filtered.length > 0) {
        out = scaleHits(out, (kind, hit) => filtered.reduce((m, b) =>
          b.exceptAbilityKinds?.includes(kind) === true || (b.exceptElation === true && hit?.elation === true) ? m : m * (1 + b.value), 1))
      }
      return immune.length === 0 ? out : withoutImmune(out, attacker.kit.element, extraHits, immune)
    }
    const count = stage ? Math.max(1, this.enemies.ids.length) : this.setup.enemyCount
    const resistance = stage ? (spec.res?.[attacker.kit.element] ?? profile.res) : profile.res
    // Read once: nothing changes the battle between here and the second request below (the kernel only answers).
    const attackerWeak = weakTo(attacker.kit.element)
    const request: DamageRequest = {
      attacker: {
        ...attacker.kernel.unit,
        ...(state.characterConditionals && { characterConditionals: state.characterConditionals }),
        ...(gear.lightConeConditionals && { lightConeConditionals: gear.lightConeConditionals }),
      },
      teammates,
      build: attacker.kernel.build,
      ...(gear.setConditionals && { setConditionals: gear.setConditionals }),
      ...(kernelBuffs.length > 0 && { injectedBuffs: kernelBuffs }),
      ...(extraHits.length > 0 && { extraHits }),
      enemy: {
        count,
        level: profile.level,
        maxToughness: this.enemies.maxToughness(enemy),
        resistance,
        ...(spec.effectRes !== undefined && { effectResistance: spec.effectRes }),
        elementalWeak: attackerWeak,
        weaknessBroken: this.enemies.isBroken(enemy),
      },
    }
    // The cache key without the enemy part (`askKernel`): everything else the request is built from, the members by key.
    const keyHead = JSON.stringify([
      attacker.key, state.characterConditionals || 0, gear.lightConeConditionals || 0, teammateKeys, gear.setConditionals || 0, kernelBuffs, extraHits,
    ])
    const result = this.askKernel(request, keyHead)
    // An extra hit of another element than the attacker's (Pearl's Ice Elation DMG on the Aesthetic Archetype's stats) is priced
    // against the enemy's weakness to ITS element: the kernel has one weakness flag per request (the attacker's element's), so
    // such hits are taken from a second request with the flag flipped (K23). Nothing else is read from that request.
    const crossed = extraHits.map((hit) => hit.element !== undefined && weakTo(hit.element) !== attackerWeak)
    const own = result.hits[EXTRA_ABILITY]
    if (!crossed.includes(true) || own === undefined) return scaled(result)
    const other = this.askKernel({ ...request, enemy: { ...request.enemy, elementalWeak: !attackerWeak } }, keyHead).hits[EXTRA_ABILITY]
    if (other === undefined || other.length !== own.length) {
      throw new Error(`The kernel returned different extra hit lists for ${attacker.key} with and without the enemy's weakness`)
    }
    const hits = own.map((hit, i) => (crossed[i] ? other[i]! : hit))
    return scaled({
      ...result,
      hits: { ...result.hits, [EXTRA_ABILITY]: hits },
      damage: { ...result.damage, [EXTRA_ABILITY]: hits.reduce((sum, hit) => sum + hit.damage, 0) },
    })
  }

  /**
   * The kernel's answer for one request, cached by request (local fork, 2026-12-06; framework/optimizer/perf-2026-12.md). The key
   * is `keyHead` (`priceWorld`: the attacker's member key, the state-dependent parts of the attacker and of each teammate, the set
   * conditionals, injected buffs and extra hits) followed by the enemy part's JSON. A member's `kernel.unit` and `kernel.build` are
   * fixed for the battle (nothing writes them), so its key stands for them: equal keys mean equal requests, as with the request's
   * full JSON the key used to be (2026-12-07: the static unit and build text was ~45% of every key, hashed on every price).
   */
  private askKernel(request: DamageRequest, keyHead: string): DamageResult {
    // JSON values delimit themselves, so the concatenation is one-to-one.
    const key = keyHead + JSON.stringify(request.enemy)
    let result = this.kernelCache.get(key)
    if (!result) {
      result = this.setup.kernel.actionDamage(request)
      this.kernelCache.set(key, result)
      this.kernelCalls += 1
    }
    return result
  }

  /**
   * The extra hits `attacker` deals against `enemy` now, in the order a request lists them (`priceWorld`): its own kit's
   * (`AttackerState.extraHits`), then its own gear's (`AttackerEquipmentState.extraHits`, local fork 2026-12-11), then the ones the
   * teammates give it (K23).
   */
  private collectExtraHits(attacker: Member, enemy: UnitId): ExtraHit[] {
    if (this.collectingState) {
      throw new Error("Battle.extraHitIndex was called while the battle was collecting a kit's attackerState / teammateState: ask it from an action instead")
    }
    this.collectingState = true
    const extraHits: ExtraHit[] = []
    try {
      extraHits.push(...(attacker.instance.attackerState(enemy).extraHits ?? []))
      extraHits.push(...(attackerEquipmentState(attacker.equipmentInstances, enemy, attacker.key).extraHits ?? []))
      for (const m of this.members) if (m !== attacker) extraHits.push(...(m.instance.teammateState(attacker, enemy).extraHits ?? []))
    } finally {
      this.collectingState = false
    }
    this.checkExtraHits(attacker, extraHits)
    return extraHits
  }

  private checkExtraHits(attacker: Member, extraHits: readonly ExtraHit[]): void {
    const seen = new Set<string>()
    for (const hit of extraHits) {
      if (seen.has(hit.id)) throw new Error(`${attacker.key} has more than one extra hit with the id "${hit.id}" (its own, its items' or its teammates'): ids must be unique`)
      seen.add(hit.id)
    }
  }

  /** The kernel's hits for `ability`, or undefined when it has none (a part's toughness then reads the attacker's `stats`). */
  private hitsOfOrUndefined(ability: string, result: DamageResult): readonly HitResult[] | undefined {
    return result.hits[ability]
  }

  private hitsOf(attacker: Member, ability: string, result: DamageResult): HitResult[] {
    const hits = result.hits[ability]
    if (hits === undefined) {
      throw new Error(`The kernel has no ability "${ability}" for ${attacker.key} (it has: ${Object.keys(result.hits).join(', ')})`)
    }
    return hits
  }

  /**
   * Damage per 100% of the scaling stat for one kernel hit: the kernel's damage for the hit over the
   * multiple the kernel used for it, so a kit never supplies a reference of its own (K11).
   */
  private damagePerUnitScaling(attacker: Member, ability: string, index: number, hits: readonly HitResult[]): number {
    const hit = hits[index]
    if (hit === undefined) {
      throw new Error(
        `${attacker.key}'s ${ability} attack names hit ${index}, but the kernel has ${hits.length} ` +
          `hit${hits.length === 1 ? '' : 's'} for ${ability} in this state`,
      )
    }
    if (!(hit.scaling !== undefined && hit.scaling > 0)) {
      throw new Error(
        `${attacker.key}'s ${ability} hit ${index} has no ATK, HP or DEF multiple from the kernel, so its damage cannot be priced per 100%`,
      )
    }
    const perUnit = hit.damage / hit.scaling
    if (!Number.isFinite(perUnit) || perUnit < 0) {
      throw new Error(`${attacker.key}'s ${ability} hit ${index}: the kernel prices it at ${hit.damage} for a multiple of ${hit.scaling}; damage must be a finite number of 0 or more`)
    }
    return perUnit
  }
}

/**
 * Shares out `hits` random hits (a bounce) among `targets` in expected value, hit by hit: each hit lands on each enemy still standing
 * with equal chance, and an enemy leaves once the damage it took reaches its `room` (what takes it off the field, from
 * `Enemies.damageToFatal`, less what the attack's other parts deal it; Infinity = never). `perHit` is one hit's damage on each enemy.
 * Mean-field: the expected damage is treated as certain, so an enemy leaves at the hit where its expected damage reaches its room.
 * An enemy in `held` (a phase change's HP lock) stays a target once its room is used: it takes its share of the later hits (wasted).
 * Returns the expected hits per enemy and the hits left when no enemy stands (`room` is lowered by what each enemy took).
 * Tolerance: an enemy leaves at room <= 1e-9 x one hit's damage on it; `Enemies.hpLoss` treats HP <= 1e-9 x Max HP as 0
 * (`HP_ROUNDING`). Both only remove float dust; they can disagree only when one hit is far larger than the enemy's Max HP (SWK-R9).
 */
export function shareBounces(
  hits: number,
  targets: readonly UnitId[],
  perHit: ReadonlyMap<UnitId, number>,
  room: Map<UnitId, number>,
  held: ReadonlySet<UnitId> = new Set(),
): { hits: Map<UnitId, number>, left: number } {
  const landed = new Map<UnitId, number>(targets.map((t) => [t, 0]))
  const roomLeft = (t: UnitId) => (room.get(t) ?? Infinity) > 1e-9 * Math.max(1, perHit.get(t) ?? 0)
  let standing = targets.filter((t) => (room.get(t) ?? Infinity) > 1e-9 || held.has(t))
  let left = hits
  // Each pass either uses up the hits or takes at least one enemy off or to its lock (the guard only stops a float edge from looping).
  for (let pass = 0; left > 1e-12 && standing.length > 0 && pass <= targets.length + 1; pass++) {
    const k = standing.length
    // Hits (of all those still to come) until a standing enemy with room left has taken it: it gets 1 / k of them.
    let first = Infinity
    for (const t of standing) {
      if (!roomLeft(t)) continue
      const d = perHit.get(t) ?? 0
      const r = room.get(t) ?? Infinity
      const until = d > 0 ? (r * k) / d : Infinity
      if (until < first) first = until
    }
    const step = Math.min(left, first)
    for (const t of standing) {
      landed.set(t, landed.get(t)! + step / k)
      const r = room.get(t) ?? Infinity
      if (Number.isFinite(r)) room.set(t, r - ((perHit.get(t) ?? 0) * step) / k)
    }
    left -= step
    standing = standing.filter((t) => roomLeft(t) || held.has(t))
  }
  return { hits: landed, left: Math.max(0, left) }
}

/**
 * `shareBounces` for hits a mode or mechanic deals straight to HP (Pure Fiction's Concordant Truce), the expected-value counterpart of
 * `drawOnStanding` (src/battle/randomDraws.ts): each enemy's room is its fatal damage for Elation DMG, and an enemy its phase change's HP
 * lock will hold stays a target. Returns the expected hits per enemy.
 */
export function shareOnStanding(
  hits: number,
  ids: readonly UnitId[],
  price: ReadonlyMap<UnitId, number>,
  enemies: { damageToFatal(id: UnitId, elationShare?: number): number, locksAtZero(id: UnitId): boolean },
): Map<UnitId, number> {
  const room = new Map(ids.map((id) => [id, enemies.damageToFatal(id, 1)]))
  const held = new Set(ids.filter((id) => enemies.locksAtZero(id)))
  return shareBounces(hits, ids, price, room, held).hits
}

/** One debuff state of an enemy: its probability, the uncertain modifiers present in it, and the kernel's answer for it. */
interface KernelWorld {
  weight: number
  present: ReadonlySet<string> | undefined
  result: DamageResult
}

/** The kernel's answer averaged over the states, one result per distinct kernel answer. */
/** Every damage hit (not a heal, shield or buff) and every ability total times `factor` (FINAL_DMG_MULTIPLY). */
/**
 * A kernel answer against an enemy immune to `immune` (`EnemyMechanics.immuneTo`): every damage hit of one of those elements deals 0
 * (the attacker's element, or an extra hit's own). The game's ModifyDamageData ConstFinalDamage 0 on hits of that Type.
 */
function withoutImmune(result: DamageResult, element: Element, extraHits: readonly ExtraHit[], immune: readonly Element[]): DamageResult {
  const hits: Record<string, HitResult[]> = {}
  const damage: Record<string, number> = { ...result.damage }
  for (const [kind, list] of Object.entries(result.hits)) {
    let lost = 0
    hits[kind] = list.map((h, i) => {
      const el = kind === EXTRA_ABILITY ? (extraHits[i]?.element ?? element) : element
      if (h.output !== undefined || !immune.includes(el)) return h
      lost += h.damage
      return { ...h, damage: 0 }
    })
    if (lost > 0 && damage[kind] !== undefined) damage[kind] = Math.max(0, damage[kind]! - lost)
  }
  return { ...result, hits, damage }
}

function scaleDamage(result: DamageResult, factor: number): DamageResult {
  const hits: Record<string, HitResult[]> = {}
  const damage: Record<string, number> = {}
  for (const [kind, list] of Object.entries(result.hits)) {
    hits[kind] = list.map((h) => (h.output === undefined ? { ...h, damage: h.damage * factor } : h))
  }
  for (const [kind, total] of Object.entries(result.damage)) damage[kind] = total * factor
  return { ...result, hits, damage }
}

/**
 * Every damage hit times `factorOf(kind, hit)`; an ability's total moves with its hits (by their sum), or by `factorOf(kind)` when the
 * ability has no damage hits listed.
 */
function scaleHits(result: DamageResult, factorOf: (kind: string, hit?: HitResult) => number): DamageResult {
  const hits: Record<string, HitResult[]> = {}
  const damage: Record<string, number> = { ...result.damage }
  for (const [kind, list] of Object.entries(result.hits)) {
    let before = 0
    let after = 0
    hits[kind] = list.map((h) => {
      if (h.output !== undefined) return h
      const d = h.damage * factorOf(kind, h)
      before += h.damage
      after += d
      return { ...h, damage: d }
    })
    if (damage[kind] !== undefined) damage[kind] = before > 0 ? damage[kind]! * (after / before) : damage[kind]! * factorOf(kind)
  }
  for (const kind of Object.keys(damage)) if (result.hits[kind] === undefined) damage[kind] = damage[kind]! * factorOf(kind)
  return { ...result, hits, damage }
}

function mixWorlds(worlds: readonly KernelWorld[]): DamageResult {
  if (worlds.length === 1) return worlds[0]!.result
  const byResult = new Map<DamageResult, number>()
  for (const { weight, result } of worlds) byResult.set(result, (byResult.get(result) ?? 0) + weight)
  return byResult.size === 1 ? [...byResult.keys()][0]! : mixResults([...byResult])
}

/**
 * The weighted mean of kernel results (weights sum to 1). A number is the weighted mean over the results that have it,
 * so a hit that exists in only some debuff states is its mean over those (the kit scales it by how often it exists).
 */
function mixResults(parts: ReadonlyArray<readonly [DamageResult, number]>): DamageResult {
  const mean = (pick: (result: DamageResult) => number | undefined): number | undefined => {
    let sum = 0
    let weight = 0
    for (const [result, w] of parts) {
      const value = pick(result)
      if (value === undefined) continue
      sum += w * value
      weight += w
    }
    return weight > 0 ? sum / weight : undefined
  }
  const damage: Record<string, number> = {}
  for (const ability of new Set(parts.flatMap(([r]) => Object.keys(r.damage)))) damage[ability] = mean((r) => r.damage[ability])!
  const hits: Record<string, HitResult[]> = {}
  for (const ability of new Set(parts.flatMap(([r]) => Object.keys(r.hits)))) {
    const length = Math.max(...parts.map(([r]) => r.hits[ability]?.length ?? 0))
    hits[ability] = Array.from({ length }, (_, i) => {
      const d = mean((r) => r.hits[ability]?.[i]?.damage)!
      const scaling = mean((r) => r.hits[ability]?.[i]?.scaling)
      const output = parts.map(([r]) => r.hits[ability]?.[i]?.output).find((o) => o !== undefined)
      const elation = parts.some(([r]) => r.hits[ability]?.[i]?.elation === true)
      // Crit inputs: their weighted means over the states that have them (exact when the states share them, the usual case).
      const rate = mean((r) => r.hits[ability]?.[i]?.crit?.rate)
      const dmg = mean((r) => r.hits[ability]?.[i]?.crit?.dmg)
      const crit = rate !== undefined && dmg !== undefined ? { rate, dmg } : undefined
      const breakEfficiency = mean((r) => r.hits[ability]?.[i]?.breakEfficiency)
      return {
        damage: d,
        ...(output !== undefined && { output }),
        ...(scaling !== undefined && { scaling }),
        ...(elation && { elation: true as const }),
        ...(crit && { crit }),
        ...(breakEfficiency !== undefined && { breakEfficiency }),
      }
    })
  }
  const stats = { ...parts[0]![0].stats }
  for (const key of Object.keys(stats) as Array<keyof CombatStats>) {
    const value = mean((r) => r.stats[key])
    if (value !== undefined) stats[key] = value
  }
  return { damage, hits, stats }
}
