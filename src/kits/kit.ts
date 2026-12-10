import type { Battle, Member } from '../battle/battle'
import type { Path } from '../battle/party'
import type { UnitId } from '../engine/events'
import type { ConditionalValues, ExtraHit, InjectedBuff } from '../kernel/types'
import type { AbilityKey } from '../levels/levels'
import type { Element } from '../scenario/types'

/**
 * A kit is one character's timing behaviour: what its actions do to skill points, stacks, the turn
 * order and the enemies, and when its passives fire. It never computes damage itself. It declares
 * what each attack hits, which hit of the kernel's ability each part is and with what multiple, and
 * tells the damage kernel what state the character is in.
 */
export interface Kit {
  /** Game character id, e.g. '1308'. */
  characterId: string
  path: Path
  element: Element
  /**
   * The ability versions this kit is written for (DESIGN.md, K13): 0 is the original kit, n > 0 the buffed
   * ("Nova Flare") version n, the scanner's `ability_version`. A scenario that resolves to any other
   * version stops with an error. Optional in the type only so that test stubs need not name one; a scenario
   * run refuses a kit that does not declare it.
   */
  abilityVersions?: readonly number[]
  /**
   * What of a member's ability levels and trace flags this kit follows (K15, K15a). A run warns (`levels-not-modelled`) for every
   * ability below its maximum level and every major trace locked that the kit does not list here, instead of silently
   * simulating the full build. Minor traces need no entry: the kernel leaves a locked one out of the stats. Left out: the
   * kit models none of it.
   */
  levelsModelled?: { abilities: readonly AbilityKey[], majorTraces: readonly (1 | 2 | 3)[] }
  /** 0 for a character with no energy bar. */
  maxEnergy: number
  /** Called once per battle, after every unit is on the field. Subscribe to events here. */
  create(battle: Battle, self: Member): KitInstance
}

export type ActionKind = 'basic' | 'skill' | 'ultimate'

export interface KitAction {
  kind: ActionKind
  /** Whether the action is available right now (enough skill points, Ultimate charged, ...). */
  canUse(): boolean
  /** `target` is an ally's key, for actions aimed at an ally. */
  use(target?: string): void
}

/**
 * What the damage kernel needs to know when this character attacks one particular enemy. Light cone and
 * set conditionals are not here: they come from the equipment modules (DESIGN.md, K4).
 */
export interface AttackerState {
  /** Fribbels conditional values for the character, laid over its defaults. */
  characterConditionals?: ConditionalValues
  /**
   * Buffs this character adds on top of the kernel's own (DESIGN.md, K15a), for example the
   * difference between its level-scaled value and the maximum-level value the kernel applied. A
   * `'self'` or `'team'` target both reach the attacker here.
   */
  injectedBuffs?: InjectedBuff[]
  /**
   * Extra Additional DMG hits the character deals on its own stats that the kernel has no hit for (local fork, 2026-12-10, for
   * Cerydra's "Cerydra additionally deals 1 instance of Wind Additional DMG equal to 60% of her ATK", which Fribbels leaves out).
   * The same `ExtraHit` as a teammate's (K23, `TeammateState.extraHits`), merged into the attacker's own request before the
   * teammates' ones; dealt the same way: a bare `battle.attack({ attacker, ability: 'EXTRA', parts: [{ ..., hit:
   * battle.extraHitIndex(attacker, id) }] })` outside any action of the attacker, so it does not count as the attacker attacking.
   */
  extraHits?: ExtraHit[]
}

/** What the damage kernel needs to know about this character when a teammate attacks. */
export interface TeammateState {
  characterConditionals?: ConditionalValues
  /**
   * Buffs this character adds on top of the kernel's own (DESIGN.md, K15a). Only those targeted at
   * the `'team'` reach the attacker; a `'self'` buff of a teammate is dropped, since it changes only
   * that teammate.
   */
  injectedBuffs?: InjectedBuff[]
  /**
   * Extra Additional or Elation DMG hits this character gives `attacker` (DESIGN.md, K23): damage that is dealt by the attacker,
   * on the attacker's own stats, because of this character ("the Bondmate deals Additional DMG equal to 80% of its ATK"; Pearl's
   * "Elation DMG ... calculated based on the Aesthetic Archetype's stats").
   * The battle merges them into the attacker's kernel request next to the team's injected buffs, and the kernel prices
   * them as hits of ability kind 'EXTRA'. To deal one, the kit makes a bare
   * `battle.attack({ attacker, ability: 'EXTRA', parts: [{ ..., hit: battle.extraHitIndex(attacker, id) }] })`, never inside a
   * `performAction` for the attacker, so that Additional DMG does not count as that ally attacking.
   */
  extraHits?: ExtraHit[]
}

export interface KitInstance {
  /** By the name a policy rule uses: 'basic', 'skill', 'ultimate', or a kit's own. */
  actions: Record<string, KitAction>
  /** Numbers and yes/no values a policy condition can read as `<member key>.<name>`. */
  quantities?: Record<string, () => number | boolean>
  /**
   * Must not call `Battle.combatStats`, `Battle.attack` or anything else that asks the kernel: the battle is building
   * the kernel request from this very call, so it would loop. The battle throws a clear error if it happens.
   */
  attackerState(enemy: UnitId): AttackerState
  /**
   * Required on purpose: left to Fribbels' defaults, a teammate's buffs would count as always on. The same rule as
   * `attackerState`: never ask the kernel from here (`Battle.combatStats` included).
   */
  teammateState(attacker: Member, enemy: UnitId): TeammateState
  /** Effects at the start of battle. `techniques` is this member's own setting (K31): the member's `technique`, else the scenario's default. */
  onBattleStart?(options: { techniques: boolean }): void
  /**
   * Whether this member's turn goes on after the action it just took ("the current turn does not end": Archer's Circuit
   * Connection). Read by the battle after each action of the member's own turn and the Ultimate window that follows it; true
   * makes the battle read the policy again for the same turn (no turn end, no duration ticks in between). Left out: false.
   */
  continuesTurn?(): boolean
}
