import type { EquipmentInstance, LightConeModule } from './equipment'

/**
 * Tomorrow, Together (22007), from the in-game text (`node tools/gamedata/lc-text.mjs 22007 .gamedata-merged`) and its ability config
 * (`Config/ConfigAbility/Equip/Equip42.json`, `Ability22007`; `ExcelOutput/EquipmentSkillConfig.json` 22007; datamine 957e082). Sold in
 * Herta's Store (ShopConfig 501, ShopGoodsConfig 501033). Fribbels: `vendor/hsr-optimizer/src/lib/conditionals/lightcone/4star/TomorrowTogether.ts`.
 * Text (S1 / S5): "Increases the wearer's CRIT DMG by 12% / 24%. After the wearer uses their Ultimate, increases all allies' Elation by
 * 8% / 12%, lasting for 1 turn(s)."
 *
 * Config: AbilityProperty `CriticalDamageBase` 0.12-0.24 (always on: Fribbels' light cone data). `MEquip_22007_Main` OnAfterSkillUse,
 * predicate `ByCurrentSkillType Ultra` -> AddModifier `MEquip_22007_Sub` on `AllLightTeam` (every ally, the wearer included), LifeTime
 * = ParamList[2] = 1 (no LifeStepMoment: the holder's own turns), `Stacking ReplaceByCaster`; the Sub stacks
 * `ElationDamageAddedRatioBase` + ParamList[1] (0.08-0.12) on its owner.
 *
 * The module: when the wearer's Ultimate has resolved (`actionUsed`, kind 'ultimate'; OnAfterSkillUse), every ally on the field (not
 * downed) gets the modifier `lightcone.22007.elation` for 1 of its own turns (counted at its turn end; a new one from the same wearer
 * replaces it). An action inserted by the Ultimate after it resolved (the Elation Trailblazer's Elation Skill) already has it. Fribbels'
 * `elationBuff` switch (a FullTeam Elation buff from the wearer) then reads it: for the wearer's own hits while she holds it, and as a
 * teammate for an attacker that holds it. Fribbels' default for the switch is on; the module always sends it.
 *
 * IN-GAME CHECK: the 1 turn is each holder's own turn (no LifeStepMoment in the config; the engine's default turn counting).
 * Memosprites alive on the field are allies (`party.alive()`) and get it too (`AllLightTeam`); no Elation kit has one so far.
 */

export const TOMORROW_TOGETHER_MODIFIER = 'lightcone.22007.elation'
const TURNS = 1

export const TomorrowTogether: LightConeModule = {
  kind: 'lightCone',
  id: '22007',
  name: 'Tomorrow, Together',

  create(battle, wearer): EquipmentInstance {
    const me = wearer.key
    const { timeline } = battle

    timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.kind !== 'ultimate') return
      for (const key of battle.party.alive()) {
        if (!timeline.has(key)) continue
        timeline.modifiers.apply({ id: TOMORROW_TOGETHER_MODIFIER, target: key, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
      }
    })

    const on = (unit: string) => timeline.modifiers.get(unit, TOMORROW_TOGETHER_MODIFIER)?.source === me
    return {
      attackerState: () => ({ lightConeConditionals: { elationBuff: on(me) } }),
      teammateState: (attacker) => ({ lightConeConditionals: { elationBuff: on(attacker.key) } }),
    }
  },
}
