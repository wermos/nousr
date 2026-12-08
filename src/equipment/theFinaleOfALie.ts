import type { LightConeModule } from './equipment'

/**
 * The Finale of a Lie (23056), from the in-game text (`node tools/gamedata/lc-text.mjs 23056`). Fribbels:
 * `vendor/hsr-optimizer/src/lib/conditionals/lightcone/5star/TheFinaleOfALie.ts`.
 * Summary: CRIT Rate +18% (S1; always on, Fribbels adds it). At the start of battle, and for every 4 Follow-Up ATKs the wearer uses,
 * the wearer gains "Umbra Devourer" for 3 turns. While the wearer holds it: ATK +40% and all enemies take 20% more DMG (S1; 50/60/70/80%
 * and 22.5/25/27.5/30% at S2-S5). "Effects of the same type cannot stack."
 *
 * Fribbels has one switch, `umbraDevourerBuff`: the wearer's ATK% as the attacker, and the vulnerability for the whole team (its
 * mutual effect: the wearer's own hits as attacker and every teammate's hits through the wearer's teammate conditionals). The module
 * keeps Umbra Devourer as a modifier on the wearer (3 of the wearer's turns, counted at the end of the turn; applied in the wearer's own
 * turn it lasts to the end of its third turn after) and gives the switch its live value both ways.
 *
 * Counting Follow-Up ATKs: one per action of kind 'followUp' that the wearer took part in: its own (`actionUsed.actor` is the wearer) or
 * one it attacked in (a `Battle.attack` by the wearer inside another unit's follow-up action: Archer's half of Rin Tohsaka's Joint
 * ATK). Every 4th grants Umbra Devourer again (refreshing it to 3 turns) and the count starts over.
 *
 * IN-GAME CHECK: a Joint follow-up (Rin Tohsaka's, which Archer launches with her) counts as one of the wearer's Follow-Up ATKs.
 * IN-GAME CHECK: "for every 4" read as a counter reset at each grant (4, 8, 12, ... give it again), also while Umbra Devourer is up.
 * SEEN IN GAME (framework ledger 130, 2026-12-09 screenshot of Hoolay's Enemy Details): the enemies DO show "Umbra Devourer" as an
 * Unremovable debuff ("DMG taken increases by 20%"), counted in the Debuff total, with no turn counter. NOT MODELLED: the module keeps it
 * on the wearer, so debuff counters (Silver Wolf, Pioneer Diver, Good Night and Sleep Well) do not see it; no current framework team
 * pairs the Finale with one.
 *
 * NOT MODELLED: "Effects of the same type cannot stack" for two wearers (or another source Fribbels files under the same type): each
 * wearer's switch is given on its own.
 */

const ATK_BY_SUPERIMPOSITION = [0.4, 0.5, 0.6, 0.7, 0.8] as const
const VULNERABILITY_BY_SUPERIMPOSITION = [0.2, 0.225, 0.25, 0.275, 0.3] as const
const FOLLOW_UPS_PER_GRANT = 4
const UMBRA_TURNS = 3

export const umbraDevourerId = (wearer: string) => `lightcone.23056.umbra_devourer:${wearer}`

export const TheFinaleOfALie: LightConeModule = {
  kind: 'lightCone',
  id: '23056',
  name: 'The Finale of a Lie',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    if (ATK_BY_SUPERIMPOSITION[level - 1] === undefined) throw new Error(`The Finale of a Lie: superimposition must be 1 to 5, got ${level}`)
    const id = umbraDevourerId(me)
    const grant = () => timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: UMBRA_TURNS, tick: 'turnEnd' } })
    const holds = () => timeline.modifiers.has(me, id) && !party.get(me).downed
    // For hits no character makes (the MoC period's Let There Be Laughter): all enemies take more DMG while the wearer holds it.
    const vulnerability = VULNERABILITY_BY_SUPERIMPOSITION[level - 1]
    battle.registerEnemyDebuffs(`${me} Umbra Devourer`, () => ({ vulnerability: holds() ? vulnerability : 0 }))

    let count = 0
    /** Serials of the actions the wearer attacked in. */
    const tookPart = new Set<number>()

    timeline.bus.on('attackResolved', (attack) => {
      const serial = battle.actionSerialInProgress
      if (attack.attacker === me && serial !== undefined) tookPart.add(serial)
    })
    timeline.bus.on('actionUsed', (action) => {
      const attackedIn = tookPart.delete(action.serial)
      if (action.kind !== 'followUp' || !(action.actor === me || attackedIn)) return
      count += 1
      if (count >= FOLLOW_UPS_PER_GRANT) {
        count = 0
        grant()
      }
    })

    // At the start of battle.
    grant()

    return {
      attackerState: () => ({ lightConeConditionals: { umbraDevourerBuff: holds() } }),
      teammateState: () => ({ lightConeConditionals: { umbraDevourerBuff: holds() } }),
    }
  },
}
