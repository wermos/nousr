import { describe, expect, it } from 'vitest'
import type { MemberSetup } from '../battle/battle'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import { WeAreWildfire, WILDFIRE, WILDFIRE_HEAL, WILDFIRE_REDUCTION } from './weAreWildfire'

/**
 * We Are Wildfire (21023). Game text (S1; S2 is the account's): at the start of the battle, all allies take 8% [10%] less DMG for 5
 * turns, and are healed for 30% [35%] of their missing HP. Config: `OnEnterBattle`, wave 1; the reduction counted at the start of each
 * holder's turns (`ModifierPhase1End`). 'w' wears it; 'a' and 'b' are teammates, 10,000 Max HP each.
 */

function setup(s = 2) {
  const { kernel } = recordingKernel()
  const mk = (key: string): MemberSetup => memberOf(key, scriptedKit(key), undefined, { maxHp: 10_000 })
  const w: MemberSetup = { ...mk('w'), kernel: { ...mk('w').kernel, unit: { ...mk('w').kernel.unit, lightConeId: '21023', superimposition: s } }, equipment: { lightCone: WeAreWildfire, sets: [] } }
  const battle = battleOf([w, mk('a'), mk('b')], [idle('w'), idle('a'), idle('b')], kernel)
  const cone = battle.member('w').equipmentInstances[0]!
  const start = () => battle.timeline.bus.emit('battleStart', { at: 0 })
  return { battle, cone, start }
}

describe('We Are Wildfire', () => {
  it('at the battle start every ally takes 10% less DMG (S2), for 5 of its own turns counted at their start', () => {
    const t = setup()
    for (const k of ['w', 'a', 'b']) expect(t.battle.party.damageTakenMultiplier(k)).toBe(1)
    t.start()
    for (const k of ['w', 'a', 'b']) {
      expect(t.battle.party.damageTakenMultiplier(k)).toBeCloseTo(0.9, 12)
      expect(t.battle.timeline.modifiers.get(k, `${WILDFIRE}:w`)?.duration).toMatchObject({ turns: 5, tick: 'turnStart', clock: k })
    }
    expect(WILDFIRE_REDUCTION).toEqual([0.08, 0.1, 0.12, 0.14, 0.16])
  })

  it('the reduction ends with the modifier', () => {
    const t = setup()
    t.start()
    t.battle.timeline.modifiers.remove('a', `${WILDFIRE}:w`)
    expect(t.battle.party.damageTakenMultiplier('a')).toBe(1)
    expect(t.battle.party.damageTakenMultiplier('b')).toBeCloseTo(0.9, 12)
  })

  it('it multiplies with other reductions: 0.9 x 0.92 with an 8% one', () => {
    const t = setup()
    t.battle.party.setDamageReduction('a', 'other', 0.08)
    t.start()
    expect(t.battle.party.damageTakenMultiplier('a')).toBeCloseTo(0.828, 12)
  })

  it('heals 35% of the missing HP (S2) before the reduction; S5 50%; a full ally is not healed', () => {
    const t = setup()
    t.battle.party.takeDamage('a', 4000, 'x')
    const healed: string[] = []
    t.battle.timeline.bus.on('healed', (h) => healed.push(h.unit))
    t.start()
    // 6,000 + 0.35 x 4,000 = 7,400.
    expect(t.battle.party.get('a').hp).toBeCloseTo(7400, 9)
    expect(healed).toEqual(['a'])
    const u = setup(5)
    u.battle.party.takeDamage('b', 2000, 'x')
    u.start()
    // 8,000 + 0.5 x 2,000 = 9,000.
    expect(u.battle.party.get('b').hp).toBeCloseTo(9000, 9)
    expect(WILDFIRE_HEAL).toEqual([0.3, 0.35, 0.4, 0.45, 0.5])
  })

  it("Fribbels' initialDmgReductionBuff follows the holder's modifier, as the attacker and as a teammate", () => {
    const t = setup()
    expect(t.cone.attackerState!(t.battle.primary).lightConeConditionals).toEqual({ initialDmgReductionBuff: false })
    t.start()
    expect(t.cone.attackerState!(t.battle.primary).lightConeConditionals).toEqual({ initialDmgReductionBuff: true })
    t.battle.timeline.modifiers.remove('b', `${WILDFIRE}:w`)
    expect(t.cone.teammateState!(t.battle.member('a'), t.battle.primary).lightConeConditionals).toEqual({ initialDmgReductionBuff: true })
    expect(t.cone.teammateState!(t.battle.member('b'), t.battle.primary).lightConeConditionals).toEqual({ initialDmgReductionBuff: false })
  })

  it('a downed ally gets nothing; a downed wearer gives nothing', () => {
    const t = setup()
    t.battle.party.knockDown('b')
    t.start()
    expect(t.battle.timeline.modifiers.has('b', `${WILDFIRE}:w`)).toBe(false)
    expect(t.battle.party.damageTakenMultiplier('a')).toBeCloseTo(0.9, 12)
    const u = setup()
    u.battle.party.knockDown('w')
    u.start()
    expect(u.battle.party.damageTakenMultiplier('a')).toBe(1)
  })

  it('in a run, the reduction lasts through the holder\'s 4th turn and is gone once its 5th turn has started', () => {
    const t = setup()
    const seen: number[] = []
    t.battle.timeline.bus.on('turnEnd', (turn) => {
      if (turn.unit === 'a') seen.push(t.battle.party.damageTakenMultiplier('a'))
    })
    t.battle.run()
    // The count drops at the start of each of a's turns (5 -> 4 ... -> 1), so the enemy turns until a's 5th turn still have it; the
    // start of turn 5 takes it to 0 and removes it.
    expect(seen.slice(0, 4).every((m) => Math.abs(m - 0.9) < 1e-12)).toBe(true)
    expect(seen[4]).toBe(1)
  })
})
