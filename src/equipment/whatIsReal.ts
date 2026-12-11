import type { EquipmentInstance, LightConeModule } from './equipment'

/**
 * What Is Real? (21035, 4-star Abundance), local fork 2026-12-10, from the 4.7 in-game text (`node tools/gamedata/lc-text.mjs 21035
 * <.gamedata-merged>`, docs/kit-text/lc-21035.txt) and its ability config (`Config/ConfigAbility/Equip/EquipmemtAbility.json`,
 * `Ability21035`). Fribbels: `vendor/hsr-optimizer/src/lib/conditionals/lightcone/4star/WhatIsReal.ts` (no conditionals).
 * Summary: "Increases the wearer's Break Effect by 24%. After using Basic ATK, restores HP for the wearer by an amount equal to 2% of
 * Max HP plus 800." (S1; S2-S5: Break Effect 30 / 36 / 42 / 48%, 2.5 / 3 / 3.5 / 4% of Max HP, always + 800.)
 *
 * Kind of each part:
 * - Break Effect: always on (EquipmentSkillConfig `AbilityProperty BreakDamageAddedRatioBase`); Fribbels adds it from its light cone data.
 * - The heal: `MEquip_21035_Main` `OnAfterSkillUse` + `ByCurrentSkillType` (its default, the Basic ATK) -> `HealHP` on the wearer,
 *   `FormulaType HealByHealerMaxHP`, `HealPercentage` = parameter 1, `ModifyValue` = parameter 2. Fribbels does not price it; the module
 *   heals `(pct x Max HP + 800) x (1 + Outgoing Healing Boost)` from `Battle.combatStats` (the wearer's in-combat Max HP and OHB as the
 *   kernel reports them) after every action of kind 'basic' the wearer uses (an Enhanced Basic ATK such as Gallagher's Nectar Blitz
 *   included).
 *
 * IN-GAME CHECK (WIR-1): the heal is boosted by the wearer's Outgoing Healing Boost (a `HealHP` from the wearer, as every heal of theirs).
 * IN-GAME CHECK (WIR-2): "Max HP" is the wearer's in-combat Max HP (with buffs), not the sheet value.
 * NOT MODELLED: Incoming Healing Boosts of the wearer (none in NouSR's roster).
 */

const HEAL_MAX_HP = [0.02, 0.025, 0.03, 0.035, 0.04] as const
const HEAL_FLAT = 800

export const WhatIsReal: LightConeModule = {
  kind: 'lightCone',
  id: '21035',
  name: 'What Is Real?',

  create(battle, wearer): EquipmentInstance {
    const me = wearer.key
    const { timeline, party } = battle
    const s = wearer.kernel.unit.superimposition
    const share = HEAL_MAX_HP[Math.min(5, Math.max(1, s)) - 1]!

    timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.kind !== 'basic' || party.get(me).downed) return
      const stats = battle.combatStats(me)
      party.heal(me, (share * stats.HP + HEAL_FLAT) * (1 + stats.OHB), me)
    })
    return {}
  },
}
