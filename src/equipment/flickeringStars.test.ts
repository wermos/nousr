import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { lightConeWithoutBehaviour } from './equipment'
import { FlickeringStars, radiantCrownId } from './flickeringStars'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

function makeKernel(requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, SKILL: hit })
    },
  }
}

/**
 * Actions, each in the actor's own turn when the policy picks it:
 * - basic: no Skill Points.
 * - two: +4 Skill Points, then consumes 2 and 2 more (4 in the turn), then a SKILL hit.
 * - three: +3, consumes 3, a SKILL hit.
 * - half: +2, consumes 2, a SKILL hit (two of these in two turns are 4 over two turns).
 * - forOther: +4, then 4 consumed with `by` the other member (not the turn's owner), a SKILL hit.
 * - twoOnce: 'two' the first time, a no-Skill-Point SKILL hit after that.
 * - twoFirstThird: 'two' at the member's 1st and 3rd use, a no-Skill-Point SKILL hit otherwise.
 */
const testKit: Kit = {
  characterId: 'k',
  path: 'Erudition',
  element: 'Quantum',
  maxEnergy: 0,
  create: (battle, self) => {
    const other = self.key === 'w' ? 'm' : 'w'
    let usedTwo = false
    let uses = 0
    const hit = (ability: string) => battle.attack({ attacker: self.key, ability, parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    const act = (name: string, body: () => void, ability = 'SKILL') => ({
      kind: 'skill' as const,
      canUse: () => true,
      use: () => battle.performAction(self.key, name, name === 'basic' ? 'basic' : 'skill', () => {
        body()
        hit(ability)
      }),
    })
    return {
      actions: {
        basic: act('basic', () => {}, 'BASIC'),
        two: act('two', () => {
          battle.gainSkillPoints(4)
          battle.spendSkillPoints(2)
          battle.spendSkillPoints(2)
        }),
        three: act('three', () => {
          battle.gainSkillPoints(3)
          battle.spendSkillPoints(3)
        }),
        half: act('half', () => {
          battle.gainSkillPoints(2)
          battle.spendSkillPoints(2)
        }),
        twoFirstThird: act('twoFirstThird', () => {
          uses += 1
          if (uses !== 1 && uses !== 3) return
          battle.gainSkillPoints(4)
          battle.spendSkillPoints(2)
          battle.spendSkillPoints(2)
        }),
        twoOnce: act('twoOnce', () => {
          if (usedTwo) return
          usedTwo = true
          battle.gainSkillPoints(4)
          battle.spendSkillPoints(2)
          battle.spendSkillPoints(2)
        }),
        forOther: act('forOther', () => {
          battle.gainSkillPoints(4)
          battle.spendSkillPoints(4, other)
        }),
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

/** 'w' wears Flickering Stars (SPD 100); 'm' (SPD 120) acts first: turns at 83.3, 166.7, ... and 'w' at 100, 200, ... */
const member = (key: string, flickering: boolean, superimposition = 1): MemberSetup => ({
  key,
  kit: testKit,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: key === 'w' ? 100 : 120 },
  kernel: { unit: { characterId: 'k', lightConeId: flickering ? '23061' : 'x', eidolon: 0, superimposition }, build: noBuild },
  equipment: { lightCone: flickering ? FlickeringStars : lightConeWithoutBehaviour({ id: 'x', name: 'x', reason: 'test' }), sets: [] },
})

function setup(opts: { m: string, w?: string, cycles?: number, superimposition?: number }) {
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members: [member('w', true, opts.superimposition ?? 1), member('m', false)],
    policy: [{ unit: 'w', use: opts.w ?? 'basic', when: [] }, { unit: 'm', use: opts.m, when: [] }],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: opts.cycles ?? 1,
    start: { energy: 0, skillPoints: 0, techniques: false },
    kernel: makeKernel(requests),
  })
  const crown = () => battle.timeline.modifiers.has('w', radiantCrownId('w'))
  /** At each attack: who attacked, what, and Radiant Crown as the module gives it (the wearer's own, or as the attacker's teammate). */
  const seen: string[] = []
  battle.timeline.bus.on('attackResolved', (a) => {
    const inst = battle.member('w').equipmentInstances[0]!
    const c = a.attacker === 'w' ? inst.attackerState!('enemy1') : inst.teammateState!(battle.member(a.attacker), 'enemy1')
    seen.push(`${a.attacker}:${a.ability}:${c.lightConeConditionals!.radiantCrown}`)
  })
  return { battle, crown, seen, requests }
}

describe('Flickering Stars: the trigger', () => {
  it("4 Skill Points consumed by the turn's owner in one turn (2 + 2) give Radiant Crown, already on for that action's hit (FS1)", () => {
    const t = setup({ m: 'two' })
    t.battle.run()
    // Cycle 1 (150 AV): m at 83.3 (two), w at 100 (basic). m's SKILL hit has it as w's teammate; w's own Basic ATK has it too.
    expect(t.seen).toEqual(['m:SKILL:true', 'w:BASIC:true'])
    // The kernel's request for m's hit carries the teammate switch.
    const mReq = t.requests.find((r) => r.attacker.lightConeId === 'x')!
    expect(mReq.teammates.find((x) => x.lightConeId === '23061')!.lightConeConditionals).toEqual({ radiantCrown: true })
    const wReq = t.requests.find((r) => r.attacker.lightConeId === '23061')!
    expect(wReq.attacker.lightConeConditionals).toEqual({ radiantCrown: true })
  })

  it('3 in a turn give nothing; 2 + 2 in two different turns give nothing (the tally is per turn)', () => {
    const three = setup({ m: 'three', cycles: 2 })
    three.battle.run()
    expect(three.crown()).toBe(false)
    expect(three.seen.every((s) => s.endsWith(':false'))).toBe(true)
    const halves = setup({ m: 'half', cycles: 2 })
    halves.battle.run()
    expect(halves.seen.filter((s) => s.startsWith('m:')).length).toBeGreaterThanOrEqual(2)
    expect(halves.seen.every((s) => s.endsWith(':false'))).toBe(true)
  })

  it("4 consumed in m's turn but credited to another unit (not the turn's owner) give nothing", () => {
    const t = setup({ m: 'forOther', cycles: 2 })
    t.battle.run()
    expect(t.seen.length).toBeGreaterThan(2)
    expect(t.seen.every((s) => s.endsWith(':false'))).toBe(true)
  })

  it("the wearer's own 4 in its own turn trigger it too (any ally character)", () => {
    const t = setup({ m: 'basic', w: 'two' })
    t.battle.run()
    expect(t.seen).toEqual(['m:BASIC:false', 'w:SKILL:true'])
  })
})

describe('Flickering Stars: duration', () => {
  it("lasts 3 of the wearer's turns, counted at the end of the turn (gained in m's turn: the wearer's next 3 turns)", () => {
    // m triggers it in its first turn only (83.3 AV); w uses Basic ATKs.
    const t = setup({ m: 'twoOnce', cycles: 5 })
    const atWTurnEnd: boolean[] = []
    t.battle.timeline.bus.on('turnEnd', (turn) => turn.unit === 'w' && atWTurnEnd.push(t.crown()))
    t.battle.run()
    // w's turns at 100, 200, 300, 400, 500 (550 AV). The turnEnd listeners run before the countdown: still there at the 3rd turn's
    // end, gone at the 4th.
    expect(atWTurnEnd).toEqual([true, true, true, false, false])
  })

  it("gained in the wearer's own turn: that turn does not count, it lasts to the end of its 3rd turn after (review 23061 item 7)", () => {
    // w triggers it in its first turn (100 AV); its turns at 100 ... 600 (650 AV).
    const t = setup({ m: 'basic', w: 'twoOnce', cycles: 6 })
    const atWTurnEnd: boolean[] = []
    t.battle.timeline.bus.on('turnEnd', (turn) => turn.unit === 'w' && atWTurnEnd.push(t.crown()))
    t.battle.run()
    expect(atWTurnEnd).toEqual([true, true, true, true, false, false])
  })

  it('a later turn that reaches 4 again refreshes it to 3 turns (Stacking ReplaceByCaster; review 23061 item 5)', () => {
    // m triggers it at its 1st turn (83.3 AV) and again at its 3rd (250 AV), between w's 2nd and 3rd turns. Without the refresh it
    // would end with w's 3rd turn (300); with it, w's next 3 turns from 250: 300, 400, 500.
    const t = setup({ m: 'twoFirstThird', cycles: 6 })
    const atWTurnEnd: boolean[] = []
    t.battle.timeline.bus.on('turnEnd', (turn) => turn.unit === 'w' && atWTurnEnd.push(t.crown()))
    t.battle.run()
    expect(atWTurnEnd).toEqual([true, true, true, true, true, false])
  })
})

describe('Flickering Stars: guards', () => {
  it('a wearer downed while holding Radiant Crown gives it no more', () => {
    const t = setup({ m: 'two' })
    t.battle.run()
    const inst = t.battle.member('w').equipmentInstances[0]!
    expect(t.crown()).toBe(true)
    expect(inst.teammateState!(t.battle.member('m'), 'enemy1').lightConeConditionals).toEqual({ radiantCrown: true })
    t.battle.party.takeDamage('w', 1e12, 'enemy1')
    expect(inst.teammateState!(t.battle.member('m'), 'enemy1').lightConeConditionals).toEqual({ radiantCrown: false })
  })

  it('a downed wearer gains nothing; superimposition outside 1-5 is an error', () => {
    const t = setup({ m: 'two' })
    t.battle.party.takeDamage('w', 1e12, 'enemy1')
    t.battle.run()
    expect(t.seen.filter((s) => s.startsWith('m:'))[0]).toBe('m:SKILL:false')
    expect(() => setup({ m: 'basic', superimposition: 6 })).toThrow(/superimposition must be 1 to 5/)
  })
})
