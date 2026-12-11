import type { LightConeModule } from './equipment'

/**
 * Before the Tutorial Mission Starts (22000), from the in-game text (`node tools/gamedata/lc-text.mjs 22000 .gamedata-merged`). Local
 * fork 2026-12-10. Fribbels: `vendor/hsr-optimizer/src/lib/conditionals/lightcone/4star/BeforeTheTutorialMissionStarts.ts` (no
 * conditional at all).
 * Text (S1; S2-S5 in brackets): "Increases the wearer's Effect Hit Rate by 20% [25 / 30 / 35 / 40%]. When the wearer attacks
 * DEF-reduced enemies, regenerates 4 [5 / 6 / 7 / 8] Energy."
 *
 * Config (`.gamedata-full/Config/ConfigAbility/Equip/EquipmemtAbility.json`, `MEquip_22000_Main`): `OnAfterAttack`, a `Retarget` of the
 * attack's target list (`AttackTargetList`, defeated ones included) to the enemies with the behavior flag `STAT_DefenceDown`, at most 1
 * (`MaxNumber 1`), then `ModifySPNew AddValue` param 1 on the wearer. So: once per attack, not per enemy, and Energy Regeneration Rate
 * applies (`AddValue`, not `FixedAddValue`; the convention of `anaxa.ts` / `battle.ts` KillEnergy).
 *
 * Kind of each part:
 * - Effect Hit Rate: always on, a light cone stat Fribbels adds itself. Nothing to supply.
 * - The Energy: a timeline effect Fribbels has no clock for. After every action of the wearer that attacked (`actionUsed`, `actor` the
 *   wearer, at least one enemy hit), the wearer gains `energy x P` (Energy Regeneration Rate applied by `Party.gainEnergy`), where P is
 *   the chance that at least one enemy it hit carries a modifier flagged `STAT_DefenceDown` (`ModifierSpec.flags`): 1 - the product over
 *   the enemies hit of (1 - hit chance x the chance the enemy is DEF-reduced), independent enemies (K22). Exact when the DEF reduction is
 *   certain (Silver Wolf's Ultimate on every enemy).
 *
 * What is DEF-reduced in the engine: every modifier tagged with `STAT_DefenceDown`, which is the game's flag on each DEF reduction. Tagged
 * now (their configs carry the flag): Silver Wolf's Ultimate DEF reduction (`MAvatar_Silwolf_00_Ultra_DefenceRatioDown`) and her DEF Bug
 * (`Normal_Bug2`), Anaxa's E1 (`MReference_DefenceRatioDown`), Pela's Exposed and Technique DEF reduction, and the Ensnare of
 * Resolution Shines As Pearls of Sweat (21015).
 *
 * IN-GAME CHECK (BT-1): the energy is checked after the whole action, so a DEF Bug the wearer's own talent implants after this attack
 *   already counts (the light cone's and the talent's `OnAfterAttack` run in an order the data does not fix). With Silver Wolf's
 *   Ultimate DEF reduction up the order does not matter; before her first Ultimate it changes 1/3 of the Bug triggers.
 * IN-GAME CHECK (BT-2): one Energy grant per ability (the engine's action), also for an ability made of several attacks; the config's
 *   `OnAfterAttack` fires per attack. Every ability of Silver Wolf (the account's wearer) is one attack.
 * NOT MODELLED: DEF reductions that are not tagged modifiers on the enemy: the stages' death-blast DEF reduction (a timed team buff
 *   in `src/battle/enemyMechanics.ts`; its flag is not decoded), Cyrene's E6 (Fribbels DEF PEN), and any DEF reduction of a character
 *   NouSR has no kit for. Against those the Energy is not granted (the honest side: the condition off unless the sim establishes it).
 */

/** Energy by superimposition (S1 to S5). */
export const TUTORIAL_ENERGY = [4, 5, 6, 7, 8] as const

export const BeforeTheTutorialMissionStarts: LightConeModule = {
  kind: 'lightCone',
  id: '22000',
  name: 'Before the Tutorial Mission Starts',

  create(battle, wearer) {
    const me = wearer.key
    const level = wearer.kernel.unit.superimposition
    if (!(Number.isInteger(level) && level >= 1 && level <= 5)) throw new Error(`Before the Tutorial Mission Starts: superimposition must be 1 to 5, got ${level}`)
    const energy = TUTORIAL_ENERGY[level - 1]!

    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.enemiesHit.length === 0 || battle.party.get(me).downed) return
      let none = 1
      for (const enemy of action.enemiesHit) {
        const hit = action.hitChance[enemy] ?? 0
        if (!(hit > 0)) continue
        const reduced = battle.anyPresent(enemy, (m) => m.flags.includes('STAT_DefenceDown'))
        none *= 1 - hit * reduced
      }
      const chance = 1 - none
      if (chance > 0) battle.party.gainEnergy(me, energy * chance)
    })

    return {}
  },
}
