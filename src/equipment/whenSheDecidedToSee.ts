import type { LightConeModule } from './equipment'
import { onUltimateOnAlly } from './ultimateOnAlly'

/**
 * When She Decided to See (23054), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23054 .gamedata-merged`). Fribbels:
 * `vendor/hsr-optimizer/src/lib/conditionals/lightcone/5star/WhenSheDecidedToSee.ts`.
 * Summary (S1; S5): the wearer's SPD +18% (30%). When the wearer enters combat or uses Ultimate on an ally target, the wearer gains
 * "Great Fortune" for 3 turns. While the wearer holds it: all allies' CRIT Rate +10% (14%) and CRIT DMG +30% (60%), the wearer's Energy
 * Regeneration Rate +12% (20%). At the start of each wave the wearer regenerates a fixed 15 Energy.
 *
 * Kind of each part:
 * - SPD +18%: the cone's passive stat; Fribbels has it in the basic stats (game_data `SpeedAddedRatio`), so it is in the build's SPD.
 * - Great Fortune: Fribbels' switch `greatFortune` (default on): the wearer's ERR as the attacker, and the team's CRIT Rate and CRIT DMG
 *   from the wearer (as attacker and as teammate). The module keeps it as a modifier on the wearer (3 of the wearer's turns, counted at
 *   its end) and passes the live value. It is gained at battle start (`battleStart`) and when the wearer's Ultimate on an ally resolves
 *   (`onUltimateOnAlly`, see `ultimateOnAlly.ts`; Yao Guang's Ultimate buffs every ally's RES PEN and does not attack, so it counts).
 * - ERR on the timeline: the party's Energy Regeneration Rate is kept in step with Great Fortune by a tracked delta (`Party.setStats`), as
 *   Flowing Nightglow does.
 * - 15 Energy at the start of each wave: at battle start, and in a stage at each later wave (`waveStarted`), fixed (not scaled by ERR).
 *
 * IN-GAME CHECK: "for 3 turns" is the wearer's turns, counted at its end (applied outside the wearer's turn, the next 3 turns).
 * IN-GAME CHECK: Yao Guang's Ultimate (Support, no target choice) counts as "Ultimate on an ally target".
 * IN-GAME CHECK: the Ultimate's Great Fortune is gained when the Ultimate has resolved (its own energy is gained without the new ERR).
 * NOT MODELLED: two wearers' team CRIT buffs are each given (no "does not stack" check).
 */

const CR = [0.1, 0.11, 0.12, 0.13, 0.14] as const
const ERR = [0.12, 0.14, 0.16, 0.18, 0.2] as const
const TURNS = 3
const WAVE_ENERGY = 15

export const greatFortuneId = (wearer: string) => `lightcone.23054.greatFortune:${wearer}`

export const WhenSheDecidedToSee: LightConeModule = {
  kind: 'lightCone',
  id: '23054',
  name: 'When She Decided to See',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    const err = ERR[level - 1]
    if (err === undefined || CR[level - 1] === undefined) throw new Error(`When She Decided to See: superimposition must be 1 to 5, got ${level}`)
    const id = greatFortuneId(me)

    /** The ERR the module has added to the party's, so it can be taken off again. */
    let applied = 0
    const sync = () => {
      const target = timeline.modifiers.has(me, id) ? err : 0
      if (party.has(me) && target !== applied) {
        party.setStats(me, { energyRegen: party.get(me).energyRegen - applied + target })
        applied = target
      }
    }
    const gain = () => {
      if (!timeline.has(me) || party.get(me).downed) return
      timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    }

    timeline.bus.on('modifierApplied', ({ modifier }) => {
      if (modifier.target === me && modifier.id === id) sync()
    })
    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.target === me && modifier.id === id) sync()
    })
    timeline.bus.on('battleStart', () => {
      gain()
      if (party.has(me)) party.gainEnergy(me, WAVE_ENERGY, { fixed: true })
    })
    // A stage's later waves (enemy profiles have one wave).
    timeline.bus.on('waveStarted', () => {
      if (party.has(me) && !party.get(me).downed) party.gainEnergy(me, WAVE_ENERGY, { fixed: true })
    })
    onUltimateOnAlly(battle, wearer, gain)

    const holds = () => timeline.modifiers.has(me, id) && !party.get(me).downed
    return {
      attackerState: () => ({ lightConeConditionals: { greatFortune: holds() } }),
      teammateState: () => ({ lightConeConditionals: { greatFortune: holds() } }),
    }
  },
}
