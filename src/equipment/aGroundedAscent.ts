import type { UnitId } from '../engine/events'
import { watchAllyAbilities } from '../kits/allyAbilities'
import type { LightConeModule } from './equipment'

/**
 * A Grounded Ascent (23034), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23034`).
 * Summary: after the wearer uses Skill or Ultimate on one ally character, the wearer regenerates 6 (6.5, 7, 7.5, 8) Energy and the
 * ability's target receives 1 stack of "Hymn" for 3 turns, up to 3 stacks; each stack gives its holder DMG +15% (17.25%, 19.5%,
 * 21.75%, 24%). After every 2 such Skills or Ultimates, the wearer recovers 1 Skill Point.
 *
 * Kind of each part:
 * - Hymn: Fribbels' light cone switch `dmgBuffStacks` (0 to 3), given the live stacks of the unit being priced: a teammate's attack
 *   reads the attacker's stacks (`teammateState`), the wearer's own reads the wearer's (`attackerState`). A modifier
 *   `HYMN` on the holder, 3 of the holder's turns counted at their ends; a new stack renews the duration (IN-GAME CHECK).
 * - "On one ally character": the target is read with `watchAllyAbilities` (the allies the wearer's action gave a buff, a Shield or a
 *   heal). The effect fires when the action is a Skill or Ultimate of the wearer and exactly one character other than the wearer
 *   was targeted, or (an ability on the wearer itself) only the wearer was. An action that reached several characters is not "on
 *   one ally character" and gives nothing.
 * - The energy: scaled by Energy Regeneration Rate (the text does not call it fixed; IN-GAME CHECK). The Skill Point: every second
 *   qualifying use.
 */

const ID = '23034'
export const HYMN = 'lightcone.23034.hymn'
const ENERGY = [6, 6.5, 7, 7.5, 8] as const
const HYMN_MAX = 3
const HYMN_TURNS = 3
const USES_PER_SKILL_POINT = 2

export const AGroundedAscent: LightConeModule = {
  kind: 'lightCone',
  id: ID,
  name: 'A Grounded Ascent',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    const energy = ENERGY[level - 1]
    if (energy === undefined) throw new Error(`A Grounded Ascent: superimposition must be 1 to 5, got ${level}`)
    let uses = 0
    const stacks = (unit: UnitId): number => timeline.modifiers.get(unit, HYMN)?.stacks ?? 0

    watchAllyAbilities(battle, ({ action, owner, targets }) => {
      if (owner !== me || action.actor !== me || (action.kind !== 'skill' && action.kind !== 'ultimate')) return
      if (party.get(me).downed) return
      const others = [...targets].filter((id) => id !== me && battle.isCharacter(id))
      const target = others.length === 1 ? others[0]! : others.length === 0 && targets.has(me) ? me : undefined
      if (target === undefined) return
      party.gainEnergy(me, energy)
      timeline.modifiers.apply({
        id: HYMN,
        target,
        source: me,
        stacks: Math.min(HYMN_MAX, stacks(target) + 1),
        duration: { turns: HYMN_TURNS, tick: 'turnEnd' },
      })
      uses += 1
      if (uses % USES_PER_SKILL_POINT === 0) battle.gainSkillPoints(1, me)
    })

    return {
      attackerState: () => ({ lightConeConditionals: { dmgBuffStacks: stacks(me) } }),
      teammateState: (attacker) => ({ lightConeConditionals: { dmgBuffStacks: stacks(attacker.key) } }),
    }
  },
}
