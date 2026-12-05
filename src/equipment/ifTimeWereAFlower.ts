import type { LightConeModule } from './equipment'

/**
 * If Time Were a Flower (23038), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23038`). Fribbels:
 * `vendor/hsr-optimizer/src/lib/conditionals/lightcone/5star/IfTimeWereAFlower.ts`.
 * Summary: the wearer's CRIT DMG +36% (S1; 42 / 48 / 54 / 60%), always on, which Fribbels adds itself (the cone's
 * `CriticalDamageBase`). After the wearer launches a Follow-Up ATK, the wearer regenerates 12 Energy and gains "Presage" for 2 turns.
 * While the wearer has Presage, all ally targets' CRIT DMG +48% (S1; 60 / 72 / 84 / 96%). When entering battle, the wearer
 * regenerates 21 Energy and gains Presage for 2 turns.
 *
 * Fribbels has one switch, `presage` (a FullTeam CRIT DMG boost, default on, as the wearer's own and a teammate's). The module gives
 * it live both ways:
 * - Presage is a modifier on the wearer, 2 of its turns counted at their ends (the application turn does not count).
 * - Entering battle: 21 energy and Presage when the module is created (before the first Ultimate window).
 * - A Follow-Up ATK of the wearer: an `actionUsed` of kind 'followUp' whose actor is the wearer, or in which the wearer attacked (a
 *   Joint follow-up), the reading of The Finale of a Lie: 12 energy and Presage refreshed to 2 turns.
 * - Both energies are scaled by the wearer's Energy Regeneration Rate (the text does not call them fixed).
 *
 * IN-GAME CHECK: the 12 and 21 energy are scaled by Energy Regeneration Rate.
 * IN-GAME CHECK: "2 turns" are the wearer's own turns, counted at their ends.
 *
 * NOT MODELLED: two wearers' Presage are each given on their own (no "same effect does not stack" check).
 */

const CD_BY_SUPERIMPOSITION = [0.48, 0.6, 0.72, 0.84, 0.96] as const
const PRESAGE_TURNS = 2
const FUA_ENERGY = 12
const START_ENERGY = 21

export const presageId = (wearer: string) => `lightcone.23038.presage:${wearer}`

export const IfTimeWereAFlower: LightConeModule = {
  kind: 'lightCone',
  id: '23038',
  name: 'If Time Were a Flower',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    if (CD_BY_SUPERIMPOSITION[level - 1] === undefined) throw new Error(`If Time Were a Flower: superimposition must be 1 to 5, got ${level}`)
    const id = presageId(me)
    const grant = () => timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: PRESAGE_TURNS, tick: 'turnEnd' } })

    const tookPart = new Set<number>()
    timeline.bus.on('attackResolved', (attack) => {
      const serial = battle.actionSerialInProgress
      if (attack.attacker === me && serial !== undefined) tookPart.add(serial)
    })
    timeline.bus.on('actionUsed', (action) => {
      const attackedIn = tookPart.delete(action.serial)
      if (action.kind !== 'followUp' || !(action.actor === me || attackedIn) || party.get(me).downed) return
      party.gainEnergy(me, FUA_ENERGY)
      grant()
    })

    // Entering battle.
    party.gainEnergy(me, START_ENERGY)
    grant()

    const holds = () => timeline.modifiers.has(me, id) && !party.get(me).downed
    return {
      attackerState: () => ({ lightConeConditionals: { presage: holds() } }),
      teammateState: () => ({ lightConeConditionals: { presage: holds() } }),
    }
  },
}
