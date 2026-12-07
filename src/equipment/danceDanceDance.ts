import type { LightConeModule } from './equipment'

/**
 * Dance! Dance! Dance! (21018), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21018`).
 * Summary: when the wearer uses their Ultimate, all allies' actions are Advanced Forward by 16%, 18%,
 * 20%, 22% or 24% by superimposition. It has no stat or conditional Fribbels models (its controller is
 * empty), so this module acts on the timeline only and supplies no conditionals.
 *
 * Applied once the Ultimate has resolved (its `actionUsed`), so the advance cannot shorten a gauge that
 * the Ultimate's own actions are still using.
 *
 * "All allies" includes memosprites (2026-12-07, framework policy-study-moc1036-n1.md E3): the config
 * (EquipmemtAbility.json `Ability21018`, modifier `MEquip_21018_Main`) runs, OnAfterSkillUse of an Ultra skill,
 * `ModifyActionDelay` on `AllLightTeam` (the whole player side). Note: plain `AllTeammate` (Robin's Ultimate) also
 * includes memosprites in the data; the config writes `AllTeammate.RemoveServant` for characters only (Bailu's revive,
 * Hyacine). Robin's own in-game check stays open (review-n1-engine-fixes.md N1F-R1);
 * two creator clears of MoC 1036 node 1 show Mem advanced 24% (72 -> 55, 60 -> 41).
 *
 * IN-GAME CHECK (K6): summons with a turn of their own (Lightning-Lord, countdowns) are not advanced; whether
 * `AllLightTeam` reaches them is not settled.
 */

const ADVANCE_BY_SUPERIMPOSITION = [0.16, 0.18, 0.2, 0.22, 0.24] as const

export const DanceDanceDance: LightConeModule = {
  kind: 'lightCone',
  id: '21018',
  name: 'Dance! Dance! Dance!',

  create(battle, wearer) {
    const me = wearer.key
    const level = wearer.kernel.unit.superimposition
    const advance = ADVANCE_BY_SUPERIMPOSITION[level - 1]
    if (advance === undefined) throw new Error(`Dance! Dance! Dance!: superimposition must be 1 to 5, got ${level}`)

    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.kind !== 'ultimate') return
      for (const member of battle.members) {
        if (battle.party.get(member.key).downed) continue
        for (const unit of [member.key, ...battle.memospritesOf(member.key)]) {
          if (battle.timeline.has(unit)) battle.timeline.advance(unit, advance)
        }
      }
    })
    return {}
  },
}
