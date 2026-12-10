import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Though Worlds Apart (23051), from the in-game text (`node tools/gamedata/lc-text.mjs 23051 .gamedata-merged`). Local fork 2026-12-10,
 * for Dan Heng • Permansor Terrae (1414). Fribbels: `vendor/hsr-optimizer/src/lib/conditionals/lightcone/5star/ThoughWorldsApart.ts`.
 * Text (S1; S2-S5 in brackets): "Increases the wearer's ATK by 64% [80 / 96 / 112 / 128%]. When the wearer uses Ultimate, restores HP
 * equal to 10% [12.5 / 15 / 17.5 / 20%] of the wearer's ATK for all allies, and additionally restores HP equal to 10% [...] of the
 * wearer's ATK for the character with the lowest current HP, and grants "Redoubt" to all allies for 3 turn(s). Targets with "Redoubt"
 * deal 24% [30 / 36 / 42 / 48%] increased DMG, which further increases by 12% [15 / 18 / 21 / 24%] if the targets have summons."
 *
 * Config (`.gamedata-full/Config/ConfigAbility/Equip/Equip36.json`, `MEquip_23051_Main`): `OnBeforeSkillUse` with `SkillType Ultra`, in
 * this order: `AddModifier MEquip_23051_Sub` ("Redoubt") on `AllLightTeam` with `LifeTime` param 3 (3 turns of each holder); `HealHP`
 * param 4 on `AllTeamMember`; a `Retarget` of `AllTeamMember.SortByHP` (`MaxNumber 1`) and `HealHP` param 5 on it. Redoubt
 * (`Stacking ReplaceByCaster`) sets its DMG on `OnStack`: param 1 + param 2 when its holder has a servant or a dummy character
 * (`GetServantAndDummyCharacter > 0`), else param 1, as `AllDamageTypeAddedRatio`.
 *
 * Kind of each part:
 * - ATK: always on, Fribbels adds it itself.
 * - Redoubt: Fribbels' switch `dmgBoost` (default ON, mutual, FullTeam), which adds the 24% and, when the ATTACKER's Fribbels config
 *   declares a summon entity (`action.config.hasSummons`), the 12%. The module keeps Redoubt as a modifier on each standing ally
 *   character, applied (or refreshed to 3 turns) when the wearer's Ultimate STARTS (`actionStarted`, so the Ultimate's own damage has
 *   it, as `OnBeforeSkillUse` gives it), counted at the end of the holder's turns, the engine's default. The switch is on for an
 *   attacker that holds this wearer's Redoubt: `attackerState` for the wearer's own hits, `teammateState` for a teammate's.
 * - The heals: Fribbels prices none ("needs a separate healing action"). At the same moment the module heals every standing ally
 *   character for `pct x ATK x (1 + Outgoing Healing Boost)` (the wearer's ATK and OHB as the kernel reports them, `Battle.combatStats`),
 *   then the standing character with the lowest current HP (after that first heal; ties: the first in party order) once more for the
 *   same amount.
 *
 * Readings:
 * - "Have summons" follows Fribbels' static flag for the attacker (its kit declares a summon or memosprite entity), not whether one
 *   is on the field when Redoubt is applied, as Sunday's Skill does (`sunday.ts`). IN-GAME CHECK (TWA-1): the game decides at
 *   application (`OnStack`), so a memosprite summoned after the Ultimate does not raise an existing Redoubt, and one that is gone
 *   when it is applied does not count.
 * - Memosprites and summons: their hits are priced as their owner's, so they use the owner's Redoubt; in the game a memosprite holds
 *   its own Redoubt (`AllLightTeam`), counted down by its own turns. IN-GAME CHECK (TWA-2): whether memosprites are healed
 *   (`AllTeamMember`); built: characters only, as Colors for Tomorrow.
 * - IN-GAME CHECK (TWA-3): the heal is boosted by the wearer's Outgoing Healing Boost (the usual `HealHP`; Colors for Tomorrow reads it
 *   the same way).
 * NOT MODELLED: the healed allies' Incoming Healing Boost (none in NouSR's roster).
 */

export const REDOUBT = 'lightcone.23051.redoubt'
const TURNS = 3
/** HP restored per heal, as a share of the wearer's ATK (S1 to S5). */
export const REDOUBT_HEAL = [0.1, 0.125, 0.15, 0.175, 0.2] as const

export const ThoughWorldsApart: LightConeModule = {
  kind: 'lightCone',
  id: '23051',
  name: 'Though Worlds Apart',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    if (!(Number.isInteger(level) && level >= 1 && level <= 5)) throw new Error(`Though Worlds Apart: superimposition must be 1 to 5, got ${level}`)
    const share = REDOUBT_HEAL[level - 1]!
    const id = `${REDOUBT}:${me}`
    const standing = () => battle.members.filter((m) => party.has(m.key) && !party.get(m.key).downed).map((m) => m.key)

    timeline.bus.on('actionStarted', (action) => {
      if (action.actor !== me || action.kind !== 'ultimate') return
      const allies = standing()
      for (const ally of allies) timeline.modifiers.apply({ id, target: ally, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
      const stats = battle.combatStats(me)
      const heal = share * stats.ATK * (1 + stats.OHB)
      for (const ally of allies) party.heal(ally, heal, me)
      let lowest: UnitId | undefined
      for (const ally of allies) if (lowest === undefined || party.get(ally).hp < party.get(lowest).hp) lowest = ally
      if (lowest !== undefined) party.heal(lowest, heal, me)
    })

    const holds = (unit: UnitId) => timeline.modifiers.has(unit, id)
    return {
      attackerState: () => ({ lightConeConditionals: { dmgBoost: holds(me) } }),
      teammateState: (attacker) => ({ lightConeConditionals: { dmgBoost: holds(attacker.key) } }),
    }
  },
}
