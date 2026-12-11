import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Victory In a Blink (21050), from the in-game text (`node tools/gamedata/lc-text.mjs 21050 .gamedata-merged`). Local fork 2026-12-10,
 * for Hyacine (1409). Fribbels: `vendor/hsr-optimizer/src/lib/conditionals/lightcone/4star/VictoryInABlink.ts`.
 * Text (S1; S2-S5 in brackets): "Increases the wearer's CRIT DMG by 12% [15 / 18 / 21 / 24%]. When the wearer's memosprite uses an
 * ability on an ally target, increases the DMG dealt by all ally targets by 8% [10 / 12 / 14 / 16%], lasting for 3 turn(s)."
 *
 * Config (`.gamedata-full/Config/ConfigAbility/Equip/Equip30.json`, `MEquip_21050_Main`): on `OnListenCharacterCreate` of a `Servant`
 * whose summoner is the wearer, `MEquip_21050_Sub1` goes on that servant (the memosprite). Sub1: `OnBeforeSkillUse`, when the skill's
 * targets (`ModifierOwnerEntity.GetSkillTarget`) intersect `AllTeamMember` -> `MEquip_21050_Sub2` (`AllDamageTypeAddedRatio` param 1,
 * `Stacking ReplaceByCaster`) on `AllTeamMember` with `LifeTime` param 2 (3 turns of each holder).
 *
 * Kind of each part:
 * - CRIT DMG: always on, Fribbels adds it itself.
 * - The team DMG: Fribbels' switch `teamDmgBuff` (default ON, mutual, FullTeam). The module keeps it as a modifier on each standing
 *   ally character, applied (or refreshed to 3 turns) when an ability of one of the wearer's memosprites (`Battle.memospritesOf`) is
 *   aimed at an ally (`allyTargeted` with that memosprite as the actor, `Battle.targetAlly`), counted at the end of each holder's turns
 *   (the engine's default). The switch is on for an attacker that holds it (`attackerState` for the wearer, `teammateState` for a
 *   teammate).
 *
 * What triggers it in NouSR today:
 * - Trailblazer (Remembrance) (8008, and Caelus 8007 through data/character-aliases.json): Mem's "Lemme! Help You!" is aimed at one ally
 *   (`AvatarServantSkillConfig` 1800707, `SkillEffect Support`; `Servant_PlayerBoyServant_30_Config.json` Skill11: `UseType
 *   SelectEntity`, `TargetInfo.TargetType FriendSelect`), and the kit declares it with `Battle.targetAlly(mem, target)` (local fork
 *   2026-12-11). Her other memosprite abilities never trigger it: "Baddies! Trouble!" (Skill01) is aimed at `AllEnemy`, and Mem's half of
 *   the Enhanced Basic ATK (`Skill11_Together`, in Friends! Together!) hits all enemies.
 * - Hyacine: nothing. Little Ica has one ability, "Rainclouds, Time to Go!", an AoE attack on enemies
 *   (`ExcelOutput/AvatarServantSkillConfig.json` 1140901, `SkillEffect AoEAttack`); its heals (Take Sky in Hand) are a passive's `HealHP`
 *   tasks, not a skill use, so `OnBeforeSkillUse` never sees an ally target: on Hyacine the light cone gives the CRIT DMG only. IN-GAME
 *   CHECK (VB-1): with Hyacine wearing it, no "DMG dealt +8%" buff appears on allies at any point.
 * Any other memosprite kit that aims an ability at an ally needs the same declaration.
 * Memosprites hold the buff in the game too (`AllTeamMember`); their hits are priced as their owner's, so they use the owner's.
 */

export const BLINK_DMG = 'lightcone.21050.dmg'
const TURNS = 3

export const VictoryInABlink: LightConeModule = {
  kind: 'lightCone',
  id: '21050',
  name: 'Victory In a Blink',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    if (!(Number.isInteger(level) && level >= 1 && level <= 5)) throw new Error(`Victory In a Blink: superimposition must be 1 to 5, got ${level}`)
    const id = `${BLINK_DMG}:${me}`

    timeline.bus.on('allyTargeted', ({ actor }) => {
      if (!battle.memospritesOf(me).includes(actor)) return
      for (const m of battle.members) {
        if (party.has(m.key) && !party.get(m.key).downed) timeline.modifiers.apply({ id, target: m.key, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
      }
    })

    const holds = (unit: UnitId) => timeline.modifiers.has(unit, id)
    return {
      attackerState: () => ({ lightConeConditionals: { teamDmgBuff: holds(me) } }),
      teammateState: (attacker) => ({ lightConeConditionals: { teamDmgBuff: holds(attacker.key) } }),
    }
  },
}
