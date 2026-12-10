import { describe, expect, it } from 'vitest'
import type { MemberSetup } from '../battle/battle'
import { ZERO_STATS } from '../kernel/testing'
import { byAttacker, battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import { REDOUBT, REDOUBT_HEAL, ThoughWorldsApart } from './thoughWorldsApart'

/**
 * Though Worlds Apart (23051). Game text: on the wearer's Ultimate, heal all allies for 10% [20% at S5] of the wearer's ATK, the ally
 * with the lowest current HP for 10% more, and "Redoubt" (DMG +24%) on all allies for 3 turns; config: `OnBeforeSkillUse`, so before the
 * Ultimate's own damage. 'w' wears it (the kernel reports ATK 2,000 and Outgoing Healing +10% for it), 'a' and 'b' are teammates; all
 * have 10,000 Max HP.
 */

const ATK = 2000
const OHB = 0.1

function setup(s = 1) {
  const { kernel, requests } = recordingKernel((r) => (r.attacker.characterId === 'w' ? { ...ZERO_STATS, ATK, OHB } : undefined))
  const mk = (key: string): MemberSetup => memberOf(key, scriptedKit(key), undefined, { maxHp: 10_000 })
  const w: MemberSetup = { ...mk('w'), kernel: { ...mk('w').kernel, unit: { ...mk('w').kernel.unit, lightConeId: '23051', superimposition: s } }, equipment: { lightCone: ThoughWorldsApart, sets: [] } }
  const battle = battleOf([w, mk('a'), mk('b')], [idle('w'), idle('a'), idle('b')], kernel)
  const cone = battle.member('w').equipmentInstances[0]!
  const own = () => cone.attackerState!(battle.primary).lightConeConditionals
  const mate = (key: string) => cone.teammateState!(battle.member(key), battle.primary).lightConeConditionals
  const ult = (who = 'w') => battle.member(who).instance.actions.ultimate!.use()
  const hp = (key: string) => battle.party.get(key).hp
  return { battle, requests, own, mate, ult, hp }
}

describe('Though Worlds Apart', () => {
  it('Redoubt is off before the Ultimate, on for the wearer and every teammate after it, for 3 turns of each holder', () => {
    const t = setup()
    expect(t.own()).toEqual({ dmgBoost: false })
    expect(t.mate('a')).toEqual({ dmgBoost: false })
    t.ult()
    expect(t.own()).toEqual({ dmgBoost: true })
    expect(t.mate('a')).toEqual({ dmgBoost: true })
    expect(t.mate('b')).toEqual({ dmgBoost: true })
    for (const k of ['w', 'a', 'b']) expect(t.battle.timeline.modifiers.get(k, `${REDOUBT}:w`)?.duration).toMatchObject({ turns: 3, tick: 'turnEnd', clock: k })
  })

  it("the Ultimate's own damage already has Redoubt (applied before the skill, OnBeforeSkillUse)", () => {
    const t = setup()
    t.ult()
    const ultRequests = byAttacker(t.requests, 'w').filter((r) => r.attacker.lightConeConditionals !== undefined)
    expect(ultRequests.length).toBeGreaterThan(0)
    expect(ultRequests.every((r) => r.attacker.lightConeConditionals!.dmgBoost === true)).toBe(true)
  })

  it('heals everyone for 10% ATK x (1 + OHB) = 220, then the lowest current HP for 220 more (S1); S5 440', () => {
    const t = setup()
    t.battle.party.takeDamage('a', 1000, 'x')
    t.battle.party.takeDamage('b', 500, 'x')
    t.ult()
    // a: 9,000 + 220 = 9,220 is the lowest after the first heal, so + 220 = 9,440; b: 9,500 + 220; w is full.
    expect(t.hp('a')).toBeCloseTo(9440, 6)
    expect(t.hp('b')).toBeCloseTo(9720, 6)
    expect(t.hp('w')).toBe(10_000)
    const s5 = setup(5)
    s5.battle.party.takeDamage('b', 2000, 'x')
    s5.ult()
    // 0.2 x 2,000 x 1.1 = 440, twice on b.
    expect(s5.hp('b')).toBeCloseTo(8880, 6)
    expect(REDOUBT_HEAL).toEqual([0.1, 0.125, 0.15, 0.175, 0.2])
  })

  it("a teammate's Ultimate does nothing; a downed ally gets neither heal nor Redoubt", () => {
    const t = setup()
    t.ult('a')
    expect(t.own()).toEqual({ dmgBoost: false })
    const u = setup()
    u.battle.party.knockDown('b')
    u.ult()
    expect(u.battle.timeline.modifiers.has('b', `${REDOUBT}:w`)).toBe(false)
    expect(u.mate('b')).toEqual({ dmgBoost: false })
    expect(u.mate('a')).toEqual({ dmgBoost: true })
  })
})
