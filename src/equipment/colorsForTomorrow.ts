import type { UnitId } from '../engine/events'
import type { EquipmentInstance, LightConeModule } from './equipment'

/**
 * Colors for Tomorrow (23055, Pearl's signature light cone), from the 4.7.0 in-game text
 * (`node tools/gamedata/lc-text.mjs 23055 .gamedata-merged`). Fribbels:
 * `vendor/hsr-optimizer/src/lib/conditionals/lightcone/5star/ColorsForTomorrow.ts`.
 * Summary: "Increases the wearer's DEF by 48%. When the wearer uses Elation Skill on all allies, increases DMG taken by all enemies by
 * 22%, lasting for 3 turn(s). Regenerates a fixed 10 Energy for the wearer, and restores HP equal to 10% of the wearer's DEF for all
 * allies." (S1; S2-S5: DEF 60 / 72 / 84 / 96%, DMG taken 27.5 / 33 / 38.5 / 44%, heal 12.5 / 15 / 17.5 / 20% of DEF.)
 *
 * Kind of each part:
 * - DEF +48%: always on. Fribbels adds it from its light cone data.
 * - The DMG taken is Fribbels' `inkSplashVulnerability` switch (Vulnerability for the whole team; default on, as an attacker and as a
 *   teammate). The module keeps it as a debuff on every enemy, applied when the wearer's Elation Skill begins (`elationSkillStarted`,
 *   inside the skill's action, so it counts as a debuff that action inflicted, as Mushy Shroomy's Adventures does), lasting 3 of that
 *   enemy's turns (counted at their ends; renewed by the next one), and gives the switch per enemy: on against an enemy that has it.
 * - The fixed 10 Energy and the heal: applied by the module at the same moment. Fribbels does not price the heal ("needs a separate
 *   healing action"); the module heals `pct x DEF x (1 + Outgoing Healing Boost)` from `Battle.combatStats` (the wearer's live DEF and
 *   OHB as the kernel reports them) for every ally on the field.
 * - "Elation Skill on all allies": only an Elation Skill whose target is all allies triggers it. Of the Elation kits that is Pearl's
 *   (Dissolve Reason into Elation, "[Elation Skill | Support]"); Sparxie's, Yao Guang's and Silver Wolf LV.999's target enemies or
 *   themselves. `ALL_ALLY_ELATION_SKILLS` lists the characters whose Elation Skill qualifies; any other wearer gets only the DEF.
 *
 * IN-GAME CHECK: the 3 turns are the enemies' own turns (a debuff on them), not the wearer's.
 * IN-GAME CHECK: the heal is boosted by the wearer's Outgoing Healing Boost (Pearl's Panoptic Vision converts Elation into it).
 * NOT MODELLED: Incoming Healing Boosts of the healed allies (none in NouSR's roster changes damage).
 */

export const COLORS_DEBUFF = 'lightcone.23055.vulnerability'
const TURNS = 3
const ENERGY = 10
const HEAL_DEF = [0.1, 0.125, 0.15, 0.175, 0.2] as const

/** Characters whose Elation Skill is "used on all allies" (game text, `[Elation Skill | Support]`). */
export const ALL_ALLY_ELATION_SKILLS: ReadonlySet<string> = new Set(['1503'])

export const ColorsForTomorrow: LightConeModule = {
  kind: 'lightCone',
  id: '23055',
  name: 'Colors for Tomorrow',

  create(battle, wearer): EquipmentInstance {
    const me = wearer.key
    const { timeline, party } = battle
    const id = `${COLORS_DEBUFF}:${me}`
    const s = wearer.kernel.unit.superimposition
    const healShare = HEAL_DEF[Math.min(5, Math.max(1, s)) - 1]!

    if (ALL_ALLY_ELATION_SKILLS.has(wearer.kit.characterId)) {
      timeline.bus.on('elationSkillStarted', (e) => {
        if (e.member !== me || party.get(me).downed) return
        for (const enemy of battle.enemies.ids) {
          battle.applyDebuff({ id, target: enemy, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
        }
        party.gainEnergy(me, ENERGY, { fixed: true })
        const stats = battle.combatStats(me)
        const heal = healShare * stats.DEF * (1 + stats.OHB)
        for (const ally of battle.members) {
          if (party.has(ally.key) && !party.get(ally.key).downed) party.heal(ally.key, heal, me)
        }
      })
    }

    const on = (enemy: UnitId) => timeline.modifiers.has(enemy, id)
    return {
      attackerState: (enemy) => ({ lightConeConditionals: { inkSplashVulnerability: on(enemy) } }),
      teammateState: (_attacker, enemy) => ({ lightConeConditionals: { inkSplashVulnerability: on(enemy) } }),
    }
  },
}
