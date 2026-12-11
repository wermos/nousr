import type { EquipmentInstance, SetModule, SetPieces } from './equipment'

/**
 * As Navigator Isee Sees It (set 131), from the in-game text (`node tools/gamedata/lc-text.mjs --set 131`) and its ability config
 * (`.gamedata-full/Config/ConfigAbility/Equip/Equip43.json`, `Ability51311`: modifiers `MRelic_131_Main` and `MRelic_131_Sub`, datamine
 * 957e082). Fribbels: `vendor/hsr-optimizer/src/lib/sets/relics/AsNavigatorIseeSeesIt.ts`.
 * Summary: 2 pieces: ATK +12% (always on, Fribbels adds it, `p2c`). 4 pieces: "When the wearer enters combat or uses Skill, the DMG dealt
 * by their Skill and Ultimate increases by 18%, stacking up to 3 time(s). At the start of the wearer's turn or after using Ultimate,
 * removes 1 stack(s) of this effect."
 *
 * Fribbels has the 4 pieces as a fixed count: `setConditionals['As Navigator Isee Sees It']` (`valueAsNavigatorIseeSeesIt`, 0-3; Archer's
 * preset uses 3), +18% DMG per stack on Skill and Ultimate damage (`DamageTag.SKILL | DamageTag.ULT`). The module keeps the live count
 * and gives it to that conditional, as Tengoku@Livestream gives its switch.
 *
 * The config, read before the code (TriggerKey `131_4`: param 0 = 0.18 DMG per layer, param 1 = 3 MaxLayer, param 2 = 1 removed):
 * - `MRelic_131_Sub` holds the stacks as layers (MaxLayer param 1). Its `OnBeforeHitAll` adds param 0 x layers to
 *   `Attacker_AllDamageTypeAddedRatio` on every hit whose AttackType is Ultra or BPSkill: the layer count at each hit is what prices it.
 * - `OnEnterBattle`, only when `ByCompareWaveCount` Equal 1: +1 layer. So "enters combat" is the battle's first wave only; a later wave
 *   of the same battle (a MoC / PF / AS stage's wave 2) adds nothing. The module is created at the battle's entry, before anything
 *   acts, and starts at 1 stack.
 * - `OnBeforeSkillUse` with `ByCurrentSkillType` Skill: +1 layer, BEFORE the Skill (failure class F5): the Skill that adds a stack is
 *   priced with it. Here: the wearer's own `actionStarted` of kind 'skill' (Archer's every Skill in Circuit Connection is one). The
 *   cap is 3.
 * - `OnAfterSkillUse` with `ByCurrentSkillType` Ultra: -1 layer (`LayerAddWhenStack` = -(param 2), opcodes `AAAOAQAEEQ==`: push 1,
 *   negate, times param 2), AFTER the Ultimate: the Ultimate itself is priced with the stack it then removes. Here: the wearer's own
 *   `actionUsed` of kind 'ultimate'.
 * - `OnPhase1` (the start of the wearer's turn, before its action and before any Ultimate used in that turn's window): -1 layer.
 *   Here: `turnStart` of the wearer. A turn the wearer loses to an enemy's Imprisonment still has its start (the Imprisonment itself
 *   ends at `ModifierPhase1End`), so it still removes one. Circuit Connection keeps one turn open, so Archer's chain of Skills loses
 *   one stack at its start only.
 * - Both removals need the stack modifier to be present (`ByIsContainModifier`); at 0 layers the modifier is gone (`OnStack`:
 *   `_Layer` <= 0 -> `RemoveSelfModifier`), so the count never goes below 0.
 *
 * Only the wearer's own actions count (`ModifierOwnerEntity`): a memosprite's Skill is another entity's. With 2 pieces nothing is
 * supplied (Fribbels applies `p4x` only with 4 pieces).
 *
 * IN-GAME CHECK (NAV1): an Ultimate used in the wearer's own turn before its first action (Archer's Ultimate at the start of his turn)
 *   is priced after that turn's start removal: the engine opens the Ultimate window after `turnStart`, as turn-start effects resolve
 *   before the player can act. The config fixes the removal at `OnPhase1`; whether an Ultimate pressed at that moment comes after it
 *   is the engine's turn order, not the set's.
 * NOT MODELLED: an extra turn's start (`TurnInfo.extra`) is treated as a turn start like any other (no wearer in the account's teams
 *   gets one).
 */

const NAME = 'As Navigator Isee Sees It'
const MAX_STACKS = 3

export const AsNavigatorIseeSeesIt: SetModule = {
  kind: 'set',
  type: 'relic',
  name: NAME,
  setId: '131',

  create(battle, wearer, pieces: SetPieces): EquipmentInstance {
    if (pieces !== 4) return {}
    const me = wearer.key
    const { timeline } = battle
    // OnEnterBattle at wave 1: the module is created at the battle's entry.
    let stacks = 1
    const remove = () => {
      if (stacks > 0) stacks -= 1
    }

    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === me) remove()
    })
    timeline.bus.on('actionStarted', (action) => {
      if (action.actor === me && action.kind === 'skill' && stacks < MAX_STACKS) stacks += 1
    })
    timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && action.kind === 'ultimate') remove()
    })

    return {
      attackerState: () => ({ setConditionals: { [NAME]: stacks } }),
    }
  },
}
