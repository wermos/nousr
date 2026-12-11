import type { LightConeModule } from './equipment'

/**
 * Upon the First Echo of "Aha" (light cone 23065, Elation), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23065`, dump in
 * docs/kit-text/lc-23065.txt) and Config/ConfigAbility/Equip/Equip47.json (MEquip_23065_Main, _CD, _TeamAura; datamine 957e082). S1:
 * "Increases the wearer's base SPD by 12. When using Skill on one other ally, gains 10 Punchline. This effect can trigger at most once
 * after a gap of every 1 turn(s). Then, enables all allies to ignore 16% of the enemy target's DEF when they deal DMG during this battle.
 * This effect cannot be stacked." (S2-S5: base SPD 14-20, Punchline 12-18, DEF ignore 18-24%.)
 *
 * Kind of each part:
 * - Base SPD: Fribbels' light cone data (`superimpositions` BaseSpeed 12), already in the member's base SPD (`stats.baseSpd`).
 * - The Punchline: MEquip_23065_Main OnBeforeSkillUse, the wearer's Skill (skill type Skill) aimed at one ally other than the wearer
 *   (`allyTargeted` inside the wearer's action of kind 'skill'), without MEquip_23065_CD: the team gains 10 Punchline (S1) and the
 *   wearer gets the cooldown modifier (LifeTime 1: one turn of the wearer, counted at its turn end; given during its own turn it does
 *   not count that turn, the engine's rule, so a Skill on the next turn does not trigger and the one after does).
 * - The DEF ignore: MEquip_23065_TeamAura added at the first trigger, for the rest of the battle: Fribbels' `teamDefPen` (mutual: the
 *   wearer and every teammate), false until then. "Cannot be stacked": one aura, whoever wears it.
 *
 * IN-GAME CHECK (LC-AHA-1): with a Skill on another ally every turn, the Punchline comes every other turn.
 */

const ID = '23065'
export const ECHO_COOLDOWN = 'lightcone.23065.cooldown'

export const UponTheFirstEchoOfAha: LightConeModule = {
  kind: 'lightCone',
  id: ID,
  name: 'Upon the First Echo of "Aha"',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const level = wearer.kernel.unit.superimposition
    if (!(level >= 1 && level <= 5)) throw new Error(`Upon the First Echo of "Aha": superimposition must be 1 to 5, got ${level}`)
    const punchline = 10 + 2 * (level - 1)
    let aura = false
    /** The wearer's actions in progress that are Skills, by serial. */
    const skills = new Set<number>()

    timeline.bus.on('actionStarted', ({ actor, kind, serial }) => {
      if (actor === me && kind === 'skill') skills.add(serial)
    })
    timeline.bus.on('actionUsed', ({ serial }) => {
      skills.delete(serial)
    })
    timeline.bus.on('allyTargeted', ({ actor, target, serial }) => {
      if (actor !== me || target === me || !skills.has(serial) || battle.party.get(me).downed) return
      if (timeline.modifiers.has(me, ECHO_COOLDOWN)) return
      battle.elation.gainPunchline(punchline, me)
      timeline.modifiers.apply({ id: ECHO_COOLDOWN, target: me, source: me, duration: { turns: 1, tick: 'turnEnd' } })
      aura = true
    })

    return {
      attackerState: () => ({ lightConeConditionals: { teamDefPen: aura } }),
      teammateState: () => ({ lightConeConditionals: { teamDefPen: aura } }),
    }
  },
}
