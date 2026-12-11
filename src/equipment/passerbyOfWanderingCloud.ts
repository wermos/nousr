import type { SetModule } from './equipment'

/**
 * Passerby of Wandering Cloud (set 101), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 101`).
 * Summary: 2 pieces: Outgoing Healing +10%. 4 pieces: at the start of the battle, immediately regenerates 1 Skill Point.
 *
 * - 2 pieces: always on (`RelicSetSkillConfig` 101/2: `HealRatioBase` 0.1). Fribbels adds it itself (`sets/relics/PasserbyOfWanderingCloud.ts`
 *   `p2c`: OHB 0.10) and reads no conditional for the set.
 * - 4 pieces (`Ability51011`, `Config/ConfigAbility/Equip/RelicAbility.json`): `OnEnterBattle` with `ByCompareWaveCount Equal 1` ->
 *   `ModifyTeamBoostPoint Add 1`, i.e. 1 Skill Point for the team on entering wave 1 only (a later wave gives none). Built on the
 *   battle's `battleStart`, after every kit's battle-start effects and inserts (the order among battle-entry effects is not in the text:
 *   it matters only when one of them spends Skill Points the team does not have yet).
 */

const SKILL_POINTS = 1

export const PasserbyOfWanderingCloud: SetModule = {
  kind: 'set',
  type: 'relic',
  name: 'Passerby of Wandering Cloud',
  setId: '101',

  create(battle, wearer, pieces) {
    if (pieces >= 4) {
      battle.timeline.bus.on('battleStart', () => {
        if (!battle.party.get(wearer.key).downed) battle.gainSkillPoints(SKILL_POINTS, wearer.key)
      })
    }
    return {}
  },
}
