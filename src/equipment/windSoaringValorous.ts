import type { EquipmentInstance, SetModule, SetPieces } from './equipment'

/**
 * The Wind-Soaring Valorous (set 120), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 120`). Fribbels:
 * `vendor/hsr-optimizer/src/lib/sets/relics/TheWindSoaringValorous.ts`.
 * Summary: 2 pieces: ATK +12%. 4 pieces: the wearer's CRIT Rate +6%; after the wearer uses a Follow-Up ATK, the wearer's Ultimate
 * DMG +36% for 1 turn.
 *
 * Kind of each part:
 * - ATK +12% (2 pieces) and CRIT Rate +6% (4 pieces): always on. Fribbels adds them itself (`p2c`, `p4c`).
 * - Ultimate DMG +36%: conditional. Fribbels' switch is `setConditionals['The Wind-Soaring Valorous']`
 *   (`enabledTheWindSoaringValorous`, default off), read only with 4 pieces. The module gives it its live value: on while the
 *   wearer holds the buff, a modifier on the wearer for 1 of its turns, counted at the end (applied outside the wearer's turn, as
 *   a follow-up usually is, it lasts to the end of the wearer's next turn).
 * - At 2 pieces nothing is tracked and the switch is off.
 *
 * A Follow-Up ATK of the wearer: an action of kind 'followUp' whose actor is the wearer, or in which the wearer attacked (a
 * `Battle.attack` by the wearer inside another unit's follow-up action: Archer's half of Rin Tohsaka's Joint ATK), the same reading as
 * The Finale of a Lie.
 *
 * IN-GAME CHECK: a Joint follow-up counts as the wearer's Follow-Up ATK.
 * IN-GAME CHECK: "lasting for 1 turn" is the wearer's own turn, counted at its end.
 */

const NAME = 'The Wind-Soaring Valorous'
const BUFF_TURNS = 1

export const valorousBuffId = (wearer: string) => `set.120.ult_dmg:${wearer}`

export const TheWindSoaringValorous: SetModule = {
  kind: 'set',
  type: 'relic',
  name: NAME,
  setId: '120',

  create(battle, wearer, pieces: SetPieces): EquipmentInstance {
    if (pieces < 4) return { attackerState: () => ({ setConditionals: { [NAME]: false } }) }
    const me = wearer.key
    const { timeline } = battle
    const id = valorousBuffId(me)

    const tookPart = new Set<number>()
    timeline.bus.on('attackResolved', (attack) => {
      const serial = battle.actionSerialInProgress
      if (attack.attacker === me && serial !== undefined) tookPart.add(serial)
    })
    timeline.bus.on('actionUsed', (action) => {
      const attackedIn = tookPart.delete(action.serial)
      if (action.kind !== 'followUp' || !(action.actor === me || attackedIn) || battle.party.get(me).downed) return
      timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: BUFF_TURNS, tick: 'turnEnd' } })
    })

    return { attackerState: () => ({ setConditionals: { [NAME]: timeline.modifiers.has(me, id) } }) }
  },
}
