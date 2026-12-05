import type { LightConeModule } from './equipment'

/**
 * Into the Unreachable Veil (23037), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23037`). Fribbels:
 * `vendor/hsr-optimizer/src/lib/conditionals/lightcone/5star/IntotheUnreachableVeil.ts`.
 * Summary: the wearer's CRIT Rate +12% (S1; 14 / 16 / 18 / 20%), always on, which Fribbels adds itself. When the wearer uses their
 * Ultimate, the wearer's Skill DMG and Ultimate DMG +60% (S1; 70 / 80 / 90 / 100%) for 3 turns. After the wearer uses their
 * Ultimate, if it consumed 140 or more Energy, 1 Skill Point is recovered.
 *
 * Fribbels has one switch, `skillUltDmgBoost` (the wearer's own Skill and Ultimate DMG; default on). The module gives it live:
 * - The buff is a modifier on the wearer, 3 of its turns counted at their ends, applied when the Ultimate has resolved
 *   (`actionUsed`).
 * - "When the wearer uses their Ultimate": the Ultimate that grants it is priced with it too. No event marks the start of an
 *   Ultimate, so the module recognises one in progress by the energy it cost: the wearer's highest energy since the last action
 *   ended (or turn boundary) is remembered, and while an action is in progress an energy below that mark means the action spent
 *   energy, which only an Ultimate does. The kit's own order (energy set to 0 before its hit) makes this hold for every kit in the
 *   roster.
 * - The Skill Point: after the wearer's Ultimate, if the wearer's kit has a Max Energy of 140 or more (an Ultimate costs the whole
 *   bar), `Battle.gainSkillPoints(1)`.
 *
 * IN-GAME CHECK: "consumed 140 or more Energy" is read as the Ultimate's cost, the wearer's Max Energy (The Herta: 220).
 * IN-GAME CHECK: "3 turns" are the wearer's own turns, counted at their ends.
 *
 * NOT MODELLED: an Ultimate that costs less than the kit's whole Max Energy (none in the roster). Energy put in place without an
 * `energyGained` event and outside any action (`Party.setEnergy` from a test; Cyrene's energy fill happens inside her action, so the mark
 * reads it when that action ends) is not seen by the mark, so an Ultimate right after it is not priced with the buff (the buff still
 * comes when it resolves).
 */

const DMG_BY_SUPERIMPOSITION = [0.6, 0.7, 0.8, 0.9, 1.0] as const
const BUFF_TURNS = 3
const SP_ENERGY_THRESHOLD = 140
const EPSILON = 1e-9

export const veilBuffId = (wearer: string) => `lightcone.23037.skill_ult_dmg:${wearer}`

export const IntoTheUnreachableVeil: LightConeModule = {
  kind: 'lightCone',
  id: '23037',
  name: 'Into the Unreachable Veil',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    if (DMG_BY_SUPERIMPOSITION[level - 1] === undefined) throw new Error(`Into the Unreachable Veil: superimposition must be 1 to 5, got ${level}`)
    const id = veilBuffId(me)

    const energy = () => (party.has(me) ? party.get(me).energy : 0)
    /** The wearer's highest energy since the last action ended. */
    let mark = energy()
    const reset = () => {
      mark = energy()
    }
    timeline.bus.on('energyGained', ({ unit }) => {
      if (unit === me) mark = Math.max(mark, energy())
    })
    timeline.bus.on('turnStart', reset)
    timeline.bus.on('turnEnd', reset)
    timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && action.kind === 'ultimate' && !party.get(me).downed) {
        timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: BUFF_TURNS, tick: 'turnEnd' } })
        if (wearer.kit.maxEnergy >= SP_ENERGY_THRESHOLD) battle.gainSkillPoints(1, me)
      }
      reset()
    })

    /** An Ultimate of the wearer is being resolved: an action is in progress and the wearer has spent energy in it. */
    const ultimateInProgress = () => battle.actionSerialInProgress !== undefined && energy() < mark - EPSILON

    return {
      attackerState: () => ({ lightConeConditionals: { skillUltDmgBoost: timeline.modifiers.has(me, id) || ultimateInProgress() } }),
    }
  },
}
