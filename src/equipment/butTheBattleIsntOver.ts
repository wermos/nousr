import type { LightConeModule } from './equipment'

/**
 * But the Battle Isn't Over (23003), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23003`).
 * Summary: Energy Regeneration Rate +10/12/14/16/18% (by superimposition); "regenerates 1 Skill Point when the wearer uses their Ultimate
 * on an ally. This effect can be triggered once after every 2 uses of the wearer's Ultimate. When the wearer uses their Skill, the next
 * ally taking action (except the wearer) deals 30/35/40/45/50% more DMG for 1 turn(s)."
 *
 * - The Energy Regeneration Rate is always on; Fribbels adds it to the stats, and the battle's energy reads it from there.
 * - The DMG boost: the same "next ally taking action" rule as Past and Future (src/equipment/pastAndFuture.ts, whose IN-GAME CHECKs hold
 *   here too): the wearer's Skill marks it pending, and it lands on the first turn of an ally character other than the wearer that
 *   starts after that, for that one turn. For Bronya, whose Skill makes its target act at once, that is the Skill's target (unless she
 *   targets herself). Fribbels: the teammate switch `postSkillDmgBuff` (its default is on for every teammate), given only to the ally
 *   holding it, during its turn.
 * - The Skill Point: an Ultimate "on an ally" is read as an Ultimate of the wearer that put a buff on at least one ally character
 *   (every Harmony Ultimate in the roster does; a damaging Ultimate puts none). Such Ultimates are counted, and the 1st, 3rd, 5th, ...
 *   regenerate 1 Skill Point for the team, after the Ultimate has resolved.
 *
 * IN-GAME CHECK: "once after every 2 uses" read as the 1st, 3rd, 5th... Ultimate (not the 2nd, 4th...).
 * IN-GAME CHECK: an Ultimate on all allies (Bronya's) counts as "on an ally".
 */

const DMG_BY_SUPERIMPOSITION = [0.3, 0.35, 0.4, 0.45, 0.5] as const

export const BUT_THE_BATTLE_ISNT_OVER_ID = '23003'

export const ButTheBattleIsntOver: LightConeModule = {
  kind: 'lightCone',
  id: BUT_THE_BATTLE_ISNT_OVER_ID,
  name: "But the Battle Isn't Over",

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const level = wearer.kernel.unit.superimposition
    if (DMG_BY_SUPERIMPOSITION[level - 1] === undefined) throw new Error(`But the Battle Isn't Over: superimposition must be 1 to 5, got ${level}`)
    const id = `lightcone.${BUT_THE_BATTLE_ISNT_OVER_ID}.dmg:${me}`
    let pending = false
    /** Ultimates on an ally so far. */
    let ultimates = 0
    /** Serials of the wearer's actions in progress that put a buff on an ally character. */
    const buffedAlly = new Set<number>()

    timeline.bus.on('modifierApplied', ({ modifier }) => {
      const serial = battle.actionSerialInProgress
      if (serial === undefined || modifier.source !== me || modifier.id === id || modifier.debuff) return
      if (battle.isCharacter(modifier.target)) buffedAlly.add(serial)
    })

    timeline.bus.on('actionUsed', (action) => {
      const onAlly = buffedAlly.delete(action.serial)
      if (action.actor !== me) return
      if (action.kind === 'skill') pending = true
      if (action.kind === 'ultimate' && onAlly) {
        ultimates += 1
        if (ultimates % 2 === 1) battle.gainSkillPoints(1, me)
      }
    })

    timeline.bus.on('turnStart', (turn) => {
      if (!pending || turn.unit === me || !battle.isCharacter(turn.unit) || battle.party.get(turn.unit).downed) return
      pending = false
      timeline.modifiers.apply({
        id,
        target: turn.unit,
        source: me,
        duration: { turns: 1, tick: 'turnEnd', countApplicationTurn: true },
      })
    })

    return {
      // Fribbels' own value for the superimposition is applied when the switch is on; only whether it is on is live.
      teammateState: (attacker) => ({
        lightConeConditionals: { postSkillDmgBuff: attacker.key !== me && timeline.modifiers.has(attacker.key, id) },
      }),
    }
  },
}
