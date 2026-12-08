import type { LightConeModule } from './equipment'

/**
 * The Hell Where Ideals Burn (23046), from the in-game text (`node tools/gamedata/lc-text.mjs 23046 .gamedata-merged`; dump
 * `framework/kit-text-23046.txt`) and its ability config (`.gamedata-full/Config/ConfigAbility/Equip/Equip34.json`, `Ability23046`,
 * datamine 957e082). Fribbels: `vendor/hsr-optimizer/src/lib/conditionals/lightcone/5star/TheHellWhereIdealsBurn.ts`. The Hunt.
 * Summary (S1; S5): the wearer's CRIT Rate +16% (32%). When entering combat, if the allies' Skill Points limit is 6 or higher, the
 * wearer's ATK +40% (80%). After each use of the wearer's Skill, the wearer's ATK +10% (20%), stacking up to 4 times.
 *
 * Kind of each part:
 * - CRIT Rate +16%: always on. Fribbels adds it itself (the cone's passive in its game data), so the module supplies nothing for it.
 * - The Skill Point limit ATK: Fribbels' switch `spAtkBuff` (default on). Config `MEquip_23046_Main` `OnEnterBattle`, only when the
 *   wave count equals 1 (`ByCompareWaveCount` Equal 1): it reads the team's max Skill Points (`SetDynamicValueByMaxBP`) and, if that is
 *   at least param 1 (6), adds `MEquip_23046_Buff` (ATK% = param 2) with no lifetime, so it is kept for the whole battle, later waves
 *   included. The module reads `Battle.skillPointCap` once, the first time it is needed after the battle is built: at the wearer's
 *   first pricing or at `battleStart`, whichever comes first. Every cap raise (Archer's Projection Magecraft, Rin Tohsaka's Elegant
 *   Conduct, Sparkle's Red Herring) happens when the kits are created, after the equipment (so not in `create`) and before anything is
 *   priced, so the value equals the cap at battle entry; the wearer's hits in battle-entry inserts (Archer's follow-up to the
 *   Trailblazer (Remembrance)'s Technique hit, before `battleStart`) already have it, as the config's `OnEnterBattle` gives it before
 *   anything resolves (review-lc-23046 finding 1).
 * - The Skill stacks: Fribbels' slider `atkBuffStacks` (0-4, default 4). Config: `OnAfterSkillUse` with `ByCurrentSkillType` Skill adds
 *   one layer of `MEquip_23046_Buff02` (ATK% = param 3 per layer, MaxLayer param 4 = 4), no lifetime. The module counts the wearer's
 *   own actions of kind 'skill' (`actionUsed` with the wearer as `actor`; Archer's every Skill in Circuit Connection is one; the "End"
 *   button is not an action), capped at 4, kept for the battle, later waves included. The layer comes after the Skill, so the Skill that adds it is priced
 *   without it: Archer's k-th Skill of the battle has min(k - 1, 4) stacks.
 *
 * IN-GAME CHECK (HW1): the Skill Point limit is read with every team member's cap raise already in (Archer's own +2 gives 7). The config
 *   runs at `OnEnterBattle` priority -80; a cap raise applied after it would leave a 5-limit team without the 40%.
 * IN-GAME CHECK (HW2): a stack added by the Skill that sets off Rin Tohsaka's Joint ATK already counts for Archer's half of that Joint
 *   ATK (the module's listener runs before the kits' because equipment is created before kits; both are "after the Skill").
 *
 * A wearer off the Hunt path gets nothing: the kernel drops a light cone's effect for an off-path wearer (Fribbels).
 *
 * NOT MODELLED:
 * - A cap that changes after the battle starts (no kit does that) is not re-read: the config reads it once at entry.
 */

const LIMIT_ATK = [0.4, 0.5, 0.6, 0.7, 0.8] as const
const STACK_ATK = [0.1, 0.125, 0.15, 0.175, 0.2] as const
const LIMIT_THRESHOLD = 6
const MAX_STACKS = 4

export const TheHellWhereIdealsBurn: LightConeModule = {
  kind: 'lightCone',
  id: '23046',
  name: 'The Hell Where Ideals Burn',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const level = wearer.kernel.unit.superimposition
    if (LIMIT_ATK[level - 1] === undefined || STACK_ATK[level - 1] === undefined) {
      throw new Error(`The Hell Where Ideals Burn: superimposition must be 1 to 5, got ${level}`)
    }

    /** Latched on first need (see the header): the cap is final once the kits exist, before anything is priced. */
    let limitBuff: boolean | undefined
    const limit = () => (limitBuff ??= battle.skillPointCap >= LIMIT_THRESHOLD)
    let stacks = 0

    timeline.bus.on('battleStart', () => {
      limit()
    })
    timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && action.kind === 'skill' && stacks < MAX_STACKS) stacks += 1
    })

    return {
      attackerState: () => ({ lightConeConditionals: { spAtkBuff: limit(), atkBuffStacks: stacks } }),
    }
  },
}
