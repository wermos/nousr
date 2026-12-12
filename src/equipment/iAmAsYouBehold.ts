import type { LightConeModule } from './equipment'

/**
 * I Am As You Behold (23062), Gilgamesh's signature light cone (`AvatarEquipRecommendLD` for 1509 lists it first; Fribbels' Gilgamesh
 * `defaultLightCone`), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23062 .gamedata-merged`, dump
 * `docs/kit-text/lc-23062.txt`) and its ability (`.gamedata-full/Config/ConfigAbility/Equip/Equip44.json`, `Ability23062`; parameters
 * `EquipmentSkillConfig` 23062: [ATK, ERR, Ultimate DMG per Energy, turns, team CRIT DMG, cap] = S1 [0.18, 0.1, 0.002, 3, 0.24, 0.72]).
 * Fribbels: `vendor/hsr-optimizer/src/lib/conditionals/lightcone/5star/IAmAsYouBehold.ts`.
 * Summary (S1; S5): ATK +18% (30%), Energy Regeneration Rate +10% (20%). When the wearer uses Ultimate, its DMG +0.2% (0.4%) per Energy
 * consumed, at most +72% (144%). On entering combat and on each Ultimate the wearer gains "King's Entertainment" for 3 turns: all allies'
 * CRIT DMG +24% (48%). Effects of the same type cannot stack.
 *
 * Kind of each part:
 * - ATK and Energy Regeneration Rate: the cone's passive stats (game_data `AttackAddedRatio`, `SPRatioBase`), in the basic stats, so the
 *   build's ATK and the party's Energy Regeneration Rate have them. (Fribbels' conditionals add the ERR again to its combat stats; no
 *   damage reads that ERR, and the party's comes from the basic stats.)
 * - Ultimate DMG per Energy consumed (`MEquip_23062_UltraDamageUp`: the Ultimate's change of `CurrentSP` when it is used, nothing for a
 *   wearer with a special energy, `MaxSpecialSP` > 0): every kit's Ultimate costs its whole bar, so the boost is 0.2% x Max Energy,
 *   capped, which is what Fribbels' switch `ultimateEnergyDmgBoost` prices (from the wearer's base energy). On for a wearer with an energy
 *   bar (`maxEnergy` > 0), off for one with special energy (our kits declare `maxEnergy` 0).
 * - King's Entertainment (`MEquip_23062_Sub`, `LifeTime` 3, with the team halo `MEquip_23062_Sub_Team`): at battle start (wave 1,
 *   `OnEnterBattle` `ByCompareWaveCount Equal 1`) and at the wearer's Ultimate (`OnBeforeSkillUse` Ultra: its `actionStarted`, before
 *   its hits), for 3 of the wearer's turns counted at their ends; ends when the wearer is downed (a halo of the wearer's). Fribbels'
 *   switch `kingsEntertainment`, as the attacker and as a teammate (its mutual container gives the whole team).
 */

const ID = '23062'
export const KINGS_ENTERTAINMENT = 'lightcone.23062.kings_entertainment'
const TURNS = 3

export const IAmAsYouBehold: LightConeModule = {
  kind: 'lightCone',
  id: ID,
  name: 'I Am As You Behold',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    if (!(level >= 1 && level <= 5)) throw new Error(`I Am As You Behold: superimposition must be 1 to 5, got ${level}`)

    const gain = () => {
      if (!party.has(me) || party.get(me).downed) return
      timeline.modifiers.apply({ id: KINGS_ENTERTAINMENT, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    }
    timeline.bus.on('battleStart', () => gain())
    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (actor === me && kind === 'ultimate') gain()
    })

    const holds = () => timeline.modifiers.has(me, KINGS_ENTERTAINMENT) && !party.get(me).downed
    return {
      attackerState: () => ({
        lightConeConditionals: { ultimateEnergyDmgBoost: party.get(me).maxEnergy > 0, kingsEntertainment: holds() },
      }),
      teammateState: () => ({ lightConeConditionals: { kingsEntertainment: holds() } }),
    }
  },
}
