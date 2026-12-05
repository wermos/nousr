import type { UnitId } from '../engine/events'
import type { EquipmentInstance, SetModule, SetPieces } from './equipment'

/**
 * Dreamlit Actor (relic set 133), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 133 .gamedata-merged`).
 * Fribbels: `vendor/hsr-optimizer/src/lib/sets/relics/DreamlitActor.ts`.
 * Summary: 2 pieces: SPD +6%. 4 pieces: "When the wearer uses their Skill or Ultimate on one other ally target, increases the ability
 * target's Elation by 16%, lasting for 3 turn(s). If the wearer has 10 or more points of Certified Banger, additionally increases all
 * ally targets' CRIT DMG by 12%, lasting for 3 turn(s)."
 *
 * Kind of each part:
 * - SPD +6% (2 pieces): always on. Fribbels adds it itself (`p2c`).
 * - The 4-piece effect. Fribbels has one select conditional for the wearer, `setConditionals['Dreamlit Actor']`: 0 off, 1 the target's
 *   Elation +16% (an outgoing buff: it changes nothing on the wearer's own price), 2 that and all allies' CRIT DMG +12% (the wearer
 *   included). Its team form is `teamRelicSet: 'Dreamlit Actor'`, which gives the attacking teammate BOTH the Elation +16% and the
 *   CRIT DMG +12%.
 *
 * The module keeps two buffs as modifiers, each 3 turns of its holder (counted at the holder's turn ends):
 * - Elation +16% on the ability's target (`DREAMLIT_ELATION`), and
 * - CRIT DMG +12% on every ally character on the field (`DREAMLIT_CRIT_DMG`), only when the wearer holds 10 or more Certified Banger
 *   (`Elation.certifiedBanger`) when the ability has resolved.
 * The wearer's own price: the conditional is 2 while the wearer holds the CRIT DMG buff, else 0. A teammate's price: `teamRelicSet`
 * while that teammate holds both buffs from this wearer (the Ultimate's target: both start together and tick on its own turns); an
 * injected CRIT DMG +12% (`injectedBuffs`: CRIT_DMG, 'team', as Fribbels' team entry gives it, plain CRIT DMG to the full team)
 * while it holds only the CRIT DMG buff (every ally but the ability's target).
 *
 * Which ally is "the ability target": no event names an ability's target, so the module reads it from the ability itself. The wearer's
 * Skill or Ultimate counts as used "on one other ally target" when, while it was the innermost action in progress, it put a modifier
 * with the wearer as `source` on exactly one other ally character (Pearl's Ultimate: "Deep Learning" on the Aesthetic Archetype) and
 * did not attack. An ability on all allies (Pearl's Skill: heals only) or on enemies does not trigger it.
 *
 * NOT MODELLED: an ally that holds only the Elation buff (the target of an ability used while the wearer had under 10 Certified
 * Banger) gets nothing in its price: Elation is not an injectable stat (`InjectedStat`) and `teamRelicSet` would add the CRIT DMG too.
 * With Pearl it does not arise (her Skill and Ultimate gain 15 / 20 Certified Banger before the set reads it).
 *
 * IN-GAME CHECK: the Certified Banger condition is read after the ability (Pearl's Ultimate gains 20 Certified Banger first).
 * IN-GAME CHECK: the CRIT DMG buff's 3 turns are each ally's own turns.
 * IN-GAME CHECK: two wearers' buffs do not stack (Fribbels marks the teammate entry stackable; NouSR has one module per wearer).
 */

const NAME = 'Dreamlit Actor'
export const DREAMLIT_ELATION = 'set.133.elation'
export const DREAMLIT_CRIT_DMG = 'set.133.crit_dmg'
const TURNS = 3
const CB_THRESHOLD = 10
const CRIT_DMG = 0.12

export const DreamlitActor: SetModule = {
  kind: 'set',
  type: 'relic',
  name: NAME,
  setId: '133',

  create(battle, wearer, pieces: SetPieces): EquipmentInstance {
    if (pieces < 4) return { attackerState: () => ({ setConditionals: { [NAME]: 0 } }) }

    const me = wearer.key
    const { timeline, party } = battle
    const elationId = `${DREAMLIT_ELATION}:${me}`
    const critId = `${DREAMLIT_CRIT_DMG}:${me}`

    /** Per action in progress: the other ally characters the wearer put a modifier on. */
    const touched = new Map<number, Set<UnitId>>()
    const attacked = new Set<number>()
    const otherAlly = (unit: UnitId) => unit !== me && battle.isCharacter(unit)

    timeline.bus.on('modifierApplied', ({ modifier }) => {
      const serial = battle.actionSerialInProgress
      if (serial === undefined || modifier.source !== me || !otherAlly(modifier.target)) return
      if (modifier.id === elationId || modifier.id === critId) return
      const set = touched.get(serial) ?? new Set<UnitId>()
      set.add(modifier.target)
      touched.set(serial, set)
    })
    timeline.bus.on('attackResolved', ({ attacker }) => {
      const serial = battle.actionSerialInProgress
      if (attacker === me && serial !== undefined) attacked.add(serial)
    })
    timeline.bus.on('actionUsed', (action) => {
      const targets = touched.get(action.serial)
      touched.delete(action.serial)
      const hit = attacked.delete(action.serial)
      if (action.actor !== me || (action.kind !== 'skill' && action.kind !== 'ultimate')) return
      if (hit || targets === undefined || targets.size !== 1 || party.get(me).downed) return
      const [target] = [...targets]
      timeline.modifiers.apply({ id: elationId, target: target!, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
      if (battle.elation.certifiedBanger(me) >= CB_THRESHOLD) {
        for (const ally of battle.members) {
          if (party.has(ally.key) && !party.get(ally.key).downed) {
            timeline.modifiers.apply({ id: critId, target: ally.key, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
          }
        }
      }
    })

    return {
      attackerState: () => ({ setConditionals: { [NAME]: timeline.modifiers.has(me, critId) ? 2 : 0 } }),
      teammateState: (attacker) => {
        const crit = timeline.modifiers.has(attacker.key, critId)
        if (crit && timeline.modifiers.has(attacker.key, elationId)) return { teamRelicSet: NAME }
        if (crit) return { injectedBuffs: [{ stat: 'CRIT_DMG' as const, value: CRIT_DMG, target: 'team' as const, label: `Dreamlit Actor CRIT DMG (${me})` }] }
        return {}
      },
    }
  },
}
