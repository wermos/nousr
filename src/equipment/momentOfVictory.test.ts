import { describe, expect, it } from 'vitest'
import type { MemberSetup } from '../battle/battle'
import { MOV_AGGRO, MOV_ATTACKED, MomentOfVictory } from './momentOfVictory'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'

/**
 * Moment of Victory (23005). Game text (S1): the wearer is more likely to be attacked (config: `AggroAddedRatio` +200%); when it is
 * attacked, DEF +24% more until the end of its turn (Fribbels' `selfAttackedDefBuff`). 'w' wears it; 'a' and 'b' are teammates. The
 * scripted kits are Harmony (base aggro 4).
 */

function setup() {
  const { kernel, requests } = recordingKernel()
  const base = memberOf('w', scriptedKit('w'))
  const w: MemberSetup = {
    ...base,
    kernel: { ...base.kernel, unit: { ...base.kernel.unit, lightConeId: '23005', superimposition: 1 } },
    equipment: { lightCone: MomentOfVictory, sets: [] },
  }
  const battle = battleOf([w, memberOf('a', scriptedKit('a')), memberOf('b', scriptedKit('b'))], [idle('w'), idle('a'), idle('b')], kernel)
  const cone = battle.member('w').equipmentInstances[0]!
  const hit = (unit: string, targeted: number) => battle.timeline.bus.emit('allyHit', { unit, enemy: battle.primary, attack: 'x', hits: targeted, damage: 0, targeted })
  const chance = () => battle.presence('w', MOV_ATTACKED)
  const endTurn = (unit: string) => battle.timeline.bus.emit('turnEnd', { unit, serial: 1, index: 1, at: 0, cycle: 1 })
  return { battle, cone, hit, chance, endTurn, requests }
}

describe('Moment of Victory', () => {
  it('aggro +200%: the wearer\'s 4 becomes 12, so its single-target share is 12 / 20 = 60%', () => {
    const t = setup()
    expect(t.battle.party.aggro('w')).toBeCloseTo(12, 12)
    expect(t.battle.party.targetShares().get('w')).toBeCloseTo(0.6, 12)
    expect(MOV_AGGRO).toBe(2)
  })

  it('the extra DEF is present with the chance the wearer was targeted since its last turn end, attacks combining independently', () => {
    const t = setup()
    expect(t.chance()).toBe(0)
    t.hit('w', 0.6)
    expect(t.chance()).toBeCloseTo(0.6, 12)
    t.hit('w', 0.5)
    // 1 - 0.4 x 0.5 = 0.8.
    expect(t.chance()).toBeCloseTo(0.8, 12)
    t.hit('a', 1)
    expect(t.chance()).toBeCloseTo(0.8, 12)
    t.endTurn('a')
    expect(t.chance()).toBeCloseTo(0.8, 12)
    t.endTurn('w')
    expect(t.chance()).toBe(0)
  })

  it("the kernel switch: off unattacked, on when targeted for certain (an AoE), and an uncertain one is priced in both states", () => {
    const t = setup()
    expect(t.cone.attackerState!(t.battle.primary).lightConeConditionals).toEqual({ selfAttackedDefBuff: false })
    t.hit('w', 1)
    expect(t.cone.attackerState!(t.battle.primary).lightConeConditionals).toEqual({ selfAttackedDefBuff: true })
    t.endTurn('w')
    t.hit('w', 0.6)
    t.requests.length = 0
    t.battle.member('w').instance.actions.basic!.use()
    // The wearer's Basic ATK is priced with the switch on (weight 0.6) and off (0.4).
    const switches = t.requests.filter((r) => r.attacker.characterId === 'w').map((r) => r.attacker.lightConeConditionals?.selfAttackedDefBuff)
    expect(new Set(switches)).toEqual(new Set([true, false]))
  })

  it('in a run, the wearer is the target of a larger share of the enemy attacks than each teammate', () => {
    const t = setup()
    const share = new Map<string, number>()
    t.battle.timeline.bus.on('allyHit', (h) => share.set(h.unit, (share.get(h.unit) ?? 0) + h.hits))
    t.battle.run()
    expect(share.get('w')!).toBeGreaterThan(share.get('a')!)
  })
})
