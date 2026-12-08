import type { Battle } from '../battle/battle'
import type { EngineEvents, UnitId } from '../engine/events'

/**
 * Two small facts several kits and equipment modules need and the engine does not publish (written for Phainon, 2026-12-04;
 * an engine event would replace the first, see the Phainon kit's header):
 *
 * 1. Which allies an ally's ability "targeted". The engine's `actionUsed` has no target, so this reads it from what the
 *    action did to allies while it was in progress: every ally that, during the action's body, received a modifier that is not a
 *    debuff, a Shield or a heal whose source is the acting unit or something it owns (its memosprite or summon), is a target.
 *    Energy given to an ally during the action is listed apart (`energized`), and is credited to the acting unit (the engine's
 *    `energyGained` has no source). Effects added after the body (an `actionUsed` listener, a light cone's "after using") are not
 *    counted: they are the effect's own, not the ability's.
 *    Readings this makes (IN-GAME CHECK, Phainon's kit header): an ability that reaches several allies (Sparkle's Ultimate, Dan
 *    Heng PT's Shields) targets each of them; an action of a summon (the Souldragon's Shields) is flagged `summon` and is NOT an ability
 *    targeting anyone (verified in game 2026-12-04).
 * 2. Which allies have "departed" the field (Phainon's Ruinous Irontomb): a per-battle set that the kit that sends them away keeps,
 *    for effects that count "ally targets on the field" (Arcadia of Woven Dreams).
 */

export interface AllyAbility {
  /** The action, as the battle logged it. */
  action: EngineEvents['actionUsed']
  /** The member that owns the acting unit (the actor itself for a character). */
  owner: string
  /** Allies that received a buff, a Shield or a heal from the owner's side during the action. May include the owner. */
  targets: ReadonlySet<UnitId>
  /** Allies that gained energy during the action. */
  energized: ReadonlySet<UnitId>
  /**
   * The acting unit is a summon (neither a member character nor a memosprite), e.g. Dan Heng PT's Souldragon, or the action is
   * taken in a summon's own turn and logged under its owner (not an Ultimate). Verified in game
   * (2026-12-04, ledger row 14): a Souldragon action that Shields every ally does NOT count as an ability targeting Phainon,
   * while a character's team-wide ability (Sparkle's Ultimate) does. Consumers that read "targeted by an ability" skip these.
   */
  summon: boolean
}

/**
 * Calls `listener` once for every ally action that has finished (`actionUsed`), with the allies it targeted. Actions that touched
 * no ally are reported too, with empty sets.
 */
export function watchAllyAbilities(battle: Battle, listener: (ability: AllyAbility) => void): void {
  const { bus } = battle.timeline
  /** Per action serial: the targets by the owner that gave them, and the energized allies. */
  const seen = new Map<number, { targets: Map<string, Set<UnitId>>, energized: Set<UnitId> }>()
  const entry = (serial: number) => {
    let found = seen.get(serial)
    if (!found) {
      found = { targets: new Map(), energized: new Set() }
      seen.set(serial, found)
    }
    return found
  }
  const record = (unit: UnitId, source: UnitId) => {
    const serial = battle.actionSerialInProgress
    if (serial === undefined || !battle.isAlly(unit)) return
    const owner = battle.ownerOf(source)
    if (owner === undefined) return
    const byOwner = entry(serial).targets
    const set = byOwner.get(owner) ?? new Set<UnitId>()
    set.add(unit)
    byOwner.set(owner, set)
  }
  bus.on('modifierApplied', ({ modifier }) => {
    if (!modifier.debuff) record(modifier.target, modifier.source)
  })
  bus.on('shieldGranted', ({ unit, source }) => record(unit, source))
  bus.on('healed', ({ unit, source }) => record(unit, source))
  bus.on('energyGained', ({ unit }) => {
    const serial = battle.actionSerialInProgress
    if (serial !== undefined && battle.isAlly(unit)) entry(serial).energized.add(unit)
  })
  bus.on('actionUsed', (action) => {
    const found = seen.get(action.serial)
    seen.delete(action.serial)
    const owner = battle.ownerOf(action.owner ?? action.actor) ?? action.actor
    const actor = action.actor
    // A summon's own turn whose action the kit logs under its owner (Dan Heng PT's enhanced Souldragon turn: `performAction('dhpt',
    // 'souldragon', 'followUp')`) is still the summon's; an Ultimate used in that turn's window is the owner's own.
    const turnUnit = battle.timeline.activeTurn?.unit
    const inSummonTurn = turnUnit !== undefined && battle.isSummon(turnUnit) && battle.ownerOf(turnUnit) === owner && action.kind !== 'ultimate'
    const summon = (!battle.members.some((m) => m.key === actor) && !battle.isMemosprite(actor)) || inSummonTurn
    listener({
      action,
      owner,
      targets: found?.targets.get(owner) ?? new Set(),
      energized: found?.energized ?? new Set(),
      summon,
    })
  })
}

const departures = new WeakMap<Battle, Set<UnitId>>()

/** Marks an ally as departed from the field (or back on it). For the kit that sends allies away. */
export function setDeparted(battle: Battle, unit: UnitId, departed: boolean): void {
  let set = departures.get(battle)
  if (!set) {
    set = new Set()
    departures.set(battle, set)
  }
  if (departed) set.add(unit)
  else set.delete(unit)
}

/** Whether an ally has departed the field (see `setDeparted`). */
export function isDeparted(battle: Battle, unit: UnitId): boolean {
  return departures.get(battle)?.has(unit) ?? false
}
