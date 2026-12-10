import type { LightConeModule } from './equipment'

/**
 * The Forever Victual (22005), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 22005`, saved in
 * `docs/kit-text/lc-22005.txt`). Summary: "Increases the wearer's ATK by 16%. After the wearer uses Skill, increases ATK by 8%,
 * stacking up to 3 times" (S5: 32% and 16%).
 *
 * Kind of each part:
 * - ATK +16% to +32%: always on. Fribbels adds it itself (the light cone's `AttackAddedRatio` in its game data).
 * - ATK per stack: Fribbels' `atkStacks` slider (0 to 3, default 3), ATK% = stacks x 8% to 16%. This module sets it from the
 *   wearer's Skills: 0 at the start of battle, +1 after each Skill the wearer uses, up to 3.
 *
 * The data (`Config/ConfigAbility/Equip/Equip35.json`, `Ability22005`, decoded 2026-12-10): `MEquip_22005_Main` on
 * `OnAfterSkillUse` with `SkillType` Skill adds `MEquip_22005_Sub` (MaxLayer 3, one layer per use, `AttackAddedRatio` per layer)
 * with no `LifeTime`, so the stacks last for the rest of the battle. "After the wearer uses Skill": one stack once the wearer's
 * Skill (`actionUsed` kind 'skill', the wearer as actor) has resolved, so the Skill that gives a stack is priced without it. A
 * Skill used without paying Skill Points (Cerydra's Technique) counts: the data tests the skill type only.
 * IN-GAME CHECK TFV-1: the stacks stay through a wave change (no `LifeTime`, nothing in the ability removes them).
 */

const STACK_BY_SUPERIMPOSITION = [0.08, 0.1, 0.12, 0.14, 0.16] as const
const MAX_STACKS = 3

export const TheForeverVictual: LightConeModule = {
  kind: 'lightCone',
  id: '22005',
  name: 'The Forever Victual',

  create(battle, wearer) {
    const me = wearer.key
    const level = wearer.kernel.unit.superimposition
    if (STACK_BY_SUPERIMPOSITION[level - 1] === undefined) throw new Error(`The Forever Victual: superimposition must be 1 to 5, got ${level}`)
    let stacks = 0

    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && action.kind === 'skill') stacks = Math.min(MAX_STACKS, stacks + 1)
    })

    return {
      attackerState: () => ({ lightConeConditionals: { atkStacks: stacks } }),
    }
  },
}
