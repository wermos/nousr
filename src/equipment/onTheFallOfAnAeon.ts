import type { LightConeModule } from './equipment'

/**
 * On the Fall of an Aeon (24000), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 24000 .gamedata-merged`, dump
 * `docs/kit-text/lc-24000.txt`) and its ability (`.gamedata-full/Config/ConfigAbility/Equip/EquipmemtAbility.json`, `Ability24000`;
 * parameters `EquipmentSkillConfig` 24000: [ATK per stack, max stacks, DMG, turns] = S1 [0.08, 4, 0.12, 2]). Fribbels:
 * `vendor/hsr-optimizer/src/lib/conditionals/lightcone/5star/OnTheFallOfAnAeon.ts`.
 * Summary (S1; S5): when the wearer attacks, ATK +8% (16%) for the battle, at most 4 stacks. After the wearer breaks an enemy's Weakness,
 * DMG +12% (24%) for 2 turns.
 *
 * Kind of each part:
 * - ATK stacks (`MEquip_24000_Main` `OnBeforeAttack`): while the wearer has fewer than 4 layers of `MEquip_24000_AttackAddedRatio`, the
 *   attack gets +8% ATK itself (`ModifyDamageData Attacker_AttackAddedRatio`) and then a layer is added (its `StackProperty` holds
 *   layers x 8% from then on). So the k-th attack of the wearer is priced with min(k, 4) stacks and every later hit with 4. Counted at
 *   `attackLanding` (before the hits are priced), once per action (an action's attacks are one attack in the game); a part list that is
 *   only Additional DMG is not an attack. A Technique hit is an attack (AttackType Maze; `OnBeforeAttack` has no type filter). Fribbels'
 *   slider `atkBoostStacks` (0-4). IN-GAME CHECK LC24-1 (docs/in-game-checks.md).
 * - DMG +12% (`OnTriggerBreak`: the wearer breaks a Weakness, `weaknessBroken` with the wearer as breaker): `MEquip_24000_DamageAddedRatio`
 *   for 2 of the wearer's turns, counted at their ends. Fribbels' switch `weaknessBreakDmgBuff`.
 * Nothing for teammates.
 */

const ID = '24000'
export const AEON_BREAK_DMG = 'lightcone.24000.break_dmg'
const MAX_STACKS = 4
const TURNS = 2

export const OnTheFallOfAnAeon: LightConeModule = {
  kind: 'lightCone',
  id: ID,
  name: 'On the Fall of an Aeon',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const level = wearer.kernel.unit.superimposition
    if (!(level >= 1 && level <= 5)) throw new Error(`On the Fall of an Aeon: superimposition must be 1 to 5, got ${level}`)

    let stacks = 0
    /** Actions whose attack already counted. */
    const counted = new Set<number>()
    timeline.bus.on('attackLanding', ({ attacker }) => {
      if (attacker !== me || stacks >= MAX_STACKS) return
      const spec = battle.attackInProgress
      if (spec !== undefined && spec.parts.every((p) => p.additional === true)) return
      const serial = battle.actionSerialInProgress
      if (serial !== undefined) {
        if (counted.has(serial)) return
        counted.add(serial)
      }
      stacks += 1
    })
    timeline.bus.on('weaknessBroken', ({ attacker }) => {
      if (attacker !== me || battle.party.get(me).downed) return
      timeline.modifiers.apply({ id: AEON_BREAK_DMG, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    })

    return {
      attackerState: () => ({
        lightConeConditionals: { atkBoostStacks: stacks, weaknessBreakDmgBuff: timeline.modifiers.has(me, AEON_BREAK_DMG) },
      }),
    }
  },
}
