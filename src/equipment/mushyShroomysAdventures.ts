import type { UnitId } from '../engine/events'
import type { EquipmentInstance, LightConeModule } from './equipment'

/**
 * Mushy Shroomy's Adventures (21064), from the in-game text (`node tools/gamedata/lc-text.mjs 21064 .gamedata-merged`). Fribbels:
 * `vendor/hsr-optimizer/src/lib/conditionals/lightcone/4star/MushyShroomysAdventures.ts`.
 * Summary: the wearer's Elation +12% / 14% / 16% / 18% / 20% (always on; Fribbels adds it from its light cone data). "When the wearer
 * uses an Elation Skill, increases Elation DMG taken by all enemies by 6% / 7% / 8% / 9% / 10% for 2 turn(s)."
 *
 * The DMG taken is Fribbels' `elationVulnerability` switch (Vulnerability on Elation DMG for the whole team; default on, as an attacker
 * and as a teammate). The module keeps it as a debuff on every enemy, applied when the wearer's Elation Skill begins
 * (`elationSkillStarted`, inside the skill's action, so it counts as a debuff that action inflicted), lasting 2 of that enemy's turns
 * (counted at their ends; refreshed by the next Elation Skill), and gives the switch per enemy: on against an enemy that has it, for the
 * wearer's own hits and for every teammate's.
 *
 * IN-GAME CHECK: the Elation Skill that applies it already benefits (it is applied as the skill begins; the text's order "uses ... increases"
 * does not say). IN-GAME CHECK: its 2 turns are the enemies' own turns (a debuff on them), not the wearer's.
 */

export const MUSHY_DEBUFF = 'lightcone.21064.elation_vulnerability'
const TURNS = 2

export const MushyShroomysAdventures: LightConeModule = {
  kind: 'lightCone',
  id: '21064',
  name: "Mushy Shroomy's Adventures",

  create(battle, wearer): EquipmentInstance {
    const me = wearer.key
    const { timeline } = battle
    const id = `${MUSHY_DEBUFF}:${me}`

    timeline.bus.on('elationSkillStarted', (e) => {
      if (e.member !== me) return
      for (const enemy of battle.enemies.ids) {
        battle.applyDebuff({ id, target: enemy, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
      }
    })

    const on = (enemy: UnitId) => timeline.modifiers.has(enemy, id)
    return {
      attackerState: (enemy) => ({ lightConeConditionals: { elationVulnerability: on(enemy) } }),
      teammateState: (_attacker, enemy) => ({ lightConeConditionals: { elationVulnerability: on(enemy) } }),
    }
  },
}
