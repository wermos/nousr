import { certain } from '../battle/battle'
import type { BehaviorFlag } from '../engine/modifiers'
import type { LightConeModule } from './equipment'

/**
 * Resolution Shines As Pearls of Sweat (21015), local fork 2026-12-11 (branch kit-pela), from the 4.7 in-game text
 * (`node tools/gamedata/lc-text.mjs 21015 <.gamedata-merged>`) and its ability config (`Config/ConfigAbility/EquipmemtAbility.json`,
 * `Ability21015`). Nihility, 4 stars. Summary: when the wearer hits an enemy that is not already Ensnared (by this wearer), there is a 60%
 * (70, 80, 90, 100% at superimpositions 2 to 5) base chance to Ensnare it: DEF -12% (13, 14, 15, 16%) for 1 turn.
 *
 * Config: `MEquip_21015_Main` on the wearer, `OnBeforeHit`: if the hit enemy lacks `MEquip_21015_Sub` from this wearer (`ByIsContainModifier`,
 * `CasterFilter` the wearer), add it (`Chance`, `LifeTime` 1). `MEquip_21015_Sub`: `DefenceAddedRatio` -x, no `LifeStepMoment` (counted at
 * the enemy's turn ends), behaviour flag `STAT_DefenceDown`.
 *
 * How it is modelled:
 * - After each of the wearer's kernel-priced hits on an enemy (`damageDealt`, Break DMG and flat amounts excluded, at the event's `chance`)
 *   Ensnare is applied as a debuff of the wearer (`Battle.applyDebuff`), unless the enemy already holds it for certain: "not already
 *   Ensnared" means an existing Ensnare is not renewed. An Ensnare that is only possibly there is applied again with the union of the chances
 *   and the newer duration (K22's rule for a re-applied debuff; an approximation of "not renewed").
 * - The base chance is not rolled: debuffs always land (DESIGN.md, decision 4). Exact at S5 (100%), which is the account's; at S1 to S4 the
 *   text's 60% to 90% base chance (before Effect Hit Rate and the enemy's Effect RES) is read as landing.
 * - Fribbels' `targetEnsnared` (DEF_PEN for the full team, its default on) is given live: on for every hit of the wearer's (the config
 *   applies it `OnBeforeHit`, so the hit that Ensnares already gets the reduction), and for a teammate's hit on an enemy that holds it.
 *   An Ensnare held only by chance (a random-target hit) is priced chance-weighted for a teammate too: `teammateState` is read in each
 *   debuff state (K22), where the presence is exactly 0 or 1 (framework review PE #14 is already met; test "a random hit on 1 of 2").
 * - IN-GAME CHECK PE-C6: the wearer's Technique hit (Pela's Maze hit at battle entry) is read as Ensnaring too (`damageDealt` fires for
 *   it); whether `OnBeforeHit` fires for a Maze hit is not in the data (framework review PE #15).
 * - Registered for hits no character makes (`Battle.registerEnemyDebuffs`: Aha's Let There Be Laughter): its DEF reduction at its chance.
 *
 * Ensnare carries the game's `STAT_DefenceDown` behaviour flag (`ModifierSpec.flags`, friend-gear; added on acct-integration
 * 2026-12-11), so effects on "DEF-reduced enemies" see it.
 */

const DEF_DOWN_FLAGS: readonly BehaviorFlag[] = ['STAT_DefenceDown']
const ENSNARE = 'lightcone.21015.ensnare'
const TURNS = 1
/** DEF reduction by superimposition 1..5 (Fribbels' `sValues`, the text). */
const DEF_DOWN = [0.12, 0.13, 0.14, 0.15, 0.16] as const

export const ResolutionShinesAsPearlsOfSweat: LightConeModule = {
  kind: 'lightCone',
  id: '21015',
  name: 'Resolution Shines As Pearls of Sweat',

  create(battle, wearer) {
    const me = wearer.key
    const id = `${ENSNARE}:${me}`
    const s = wearer.kernel.unit.superimposition
    const value = DEF_DOWN[s - 1]
    if (value === undefined) throw new Error(`${me}: Resolution Shines As Pearls of Sweat has no superimposition ${s}`)

    battle.timeline.bus.on('damageDealt', (hit) => {
      if (hit.attacker !== me || hit.kind !== undefined || hit.ability === 'BREAK' || !(hit.chance > 0)) return
      if (!battle.enemies.has(hit.enemy) || certain(battle.presence(hit.enemy, id))) return
      battle.applyDebuff({ id, target: hit.enemy, source: me, chance: hit.chance, flags: DEF_DOWN_FLAGS, duration: { turns: TURNS, tick: 'turnEnd' } })
    })

    battle.registerEnemyDebuffs(`${me} Ensnare (21015)`, (enemy) => ({ defReduction: battle.presence(enemy, id) * value }))

    return {
      attackerState: () => ({ lightConeConditionals: { targetEnsnared: true } }),
      teammateState: (_attacker, enemy) => ({ lightConeConditionals: { targetEnsnared: certain(battle.presence(enemy, id)) } }),
    }
  },
}
