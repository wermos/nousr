import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { Rule } from '../scenario/types'
import { lightConeWithoutBehaviour } from './equipment'
import { TengokuLivestream, tengokuId } from './tengokuLivestream'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const NAME = 'Tengoku@Livestream'

function makeKernel(requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] })
    },
  }
}

/** spend2 / spend3: an action that consumes 2 / 3 Skill Points; basic: +1 and a hit. */
const testKit: Kit = {
  characterId: 'k',
  path: 'Hunt',
  element: 'Quantum',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () => {
            battle.gainSkillPoints(1)
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
          }),
      },
      spend2: { kind: 'skill', canUse: () => battle.skillPoints >= 2, use: () => battle.performAction(self.key, 'spend2', 'skill', () => battle.spendSkillPoints(2)) },
      spend3: { kind: 'skill', canUse: () => battle.skillPoints >= 3, use: () => battle.performAction(self.key, 'spend3', 'skill', () => battle.spendSkillPoints(3)) },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const member = (key: string, wears: boolean, baseSpd: number): MemberSetup => ({
  key,
  kit: testKit,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd },
  kernel: { unit: { characterId: 'k', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
  equipment: { lightCone: lightConeWithoutBehaviour({ id: 'x', name: 'x', reason: 'test' }), sets: wears ? [{ module: TengokuLivestream, pieces: 2 }] : [] },
})

const fallback: Rule[] = [{ unit: 'm', use: 'basic', when: [] }, { unit: 'w', use: 'basic', when: [] }]

function setup(rules: Rule[], cycles = 1) {
  const policy = [...rules, ...fallback]
  const requests: DamageRequest[] = []
  const battle = new Battle({
    // The other member acts at AV 100, the wearer at AV 111.1: one turn each in cycle 1.
    members: [member('w', true, 90), member('m', false, 100)],
    policy,
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel: makeKernel(requests),
  })
  const has = () => battle.timeline.modifiers.has('w', tengokuId('w'))
  const switchNow = () => {
    battle.member('w').instance.actions.basic!.use()
    return requests.filter((r) => r.attacker.characterId === 'k' && r.teammates.length === 1).at(-1)!.setConditionals?.[NAME]
  }
  return { battle, has, switchNow }
}

describe('Tengoku@Livestream', () => {
  it('3 Skill Points consumed by the wearer in one turn: CRIT DMG +32% for 3 of the wearer\'s turns, the switch on', () => {
    const t = setup([{ unit: 'w', use: 'spend3', when: [] }])
    expect(t.switchNow()).toBe(false)
    t.battle.run()
    expect(t.has()).toBe(true)
    expect(t.battle.timeline.modifiers.get('w', tengokuId('w'))!.duration).toMatchObject({ turns: 3, tick: 'turnEnd', clock: 'w' })
    expect(t.switchNow()).toBe(true)
  })

  it('2 in a turn is not enough, nor 2 + 2 in two turns', () => {
    const t = setup([{ unit: 'm', use: 'spend2', when: [] }, { unit: 'w', use: 'spend2', when: [] }])
    t.battle.run()
    expect(t.has()).toBe(false)
  })

  it('another unit\'s consumption does not count: 3 by a teammate in its own turn give the wearer nothing (wearer only)', () => {
    const t = setup([{ unit: 'm', use: 'spend3', when: [] }, { unit: 'w', use: 'basic', when: [] }])
    t.battle.run()
    expect(t.has()).toBe(false)
  })

  it('only the wearer\'s part of a turn counts: a teammate\'s 2 and the wearer\'s 1 are not enough, the wearer\'s 2 + 1 are', () => {
    const t = setup([{ unit: 'm', use: 'spend2', when: [] }, { unit: 'w', use: 'basic', when: [] }])
    t.battle.timeline.bus.on('actionUsed', (a) => a.action === 'spend2' && t.battle.spendSkillPoints(1, 'w'))
    t.battle.run()
    expect(t.has()).toBe(false)

    const u = setup([{ unit: 'w', use: 'spend2', when: [] }])
    u.battle.timeline.bus.on('actionUsed', (a) => a.action === 'spend2' && u.battle.spendSkillPoints(1, 'w'))
    u.battle.run()
    expect(u.has()).toBe(true)
  })

  it('the wearer\'s consumption counts in a teammate\'s turn too (3 by the wearer as a reaction inside it)', () => {
    const t = setup([{ unit: 'm', use: 'basic', when: [] }, { unit: 'w', use: 'basic', when: [] }])
    let done = false
    const seen: boolean[] = []
    t.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor !== 'm' || done) return
      done = true
      t.battle.spendSkillPoints(3, 'w')
      seen.push(t.has())
    })
    t.battle.run()
    expect(seen).toEqual([true])
  })

  it('a follow-up inserted inside the turn starts a new count: 2, follow-up, 2 is not enough (TG1)', () => {
    const t = setup([{ unit: 'm', use: 'basic', when: [] }, { unit: 'w', use: 'spend2', when: [] }])
    let done = false
    t.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.action !== 'spend2' || done) return
      done = true
      t.battle.performAction('m', 'joint', 'followUp', () => {})
      t.battle.spendSkillPoints(2, 'w')
    })
    t.battle.run()
    expect(done).toBe(true)
    expect(t.has()).toBe(false)
  })

  it('after an inserted follow-up the new count reaches 3 on its own (2, follow-up, 2 + 2)', () => {
    const t = setup([{ unit: 'm', use: 'basic', when: [] }, { unit: 'w', use: 'spend2', when: [] }])
    let done = false
    const seen: boolean[] = []
    t.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.action !== 'spend2' || done) return
      done = true
      t.battle.performAction('m', 'joint', 'followUp', () => t.battle.gainSkillPoints(4, 'm'))
      t.battle.spendSkillPoints(2, 'w')
      seen.push(t.has())
      t.battle.spendSkillPoints(2, 'w')
      seen.push(t.has())
    })
    t.battle.run()
    expect(seen).toEqual([false, true])
  })

  it('an Ultimate used inside the turn does not restart the count: 2, Ultimate, 2 triggers (open IN-GAME CHECK, pinned)', () => {
    const t = setup([{ unit: 'm', use: 'basic', when: [] }, { unit: 'w', use: 'spend2', when: [] }])
    let done = false
    const seen: boolean[] = []
    t.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.action !== 'spend2' || done) return
      done = true
      t.battle.performAction('m', 'ult', 'ultimate', () => {})
      seen.push(t.has())
      t.battle.spendSkillPoints(2, 'w')
      seen.push(t.has())
    })
    t.battle.run()
    expect(seen).toEqual([false, true])
  })

  it('a consumption outside any turn is not counted', () => {
    const t = setup([{ unit: 'm', use: 'basic', when: [] }, { unit: 'w', use: 'basic', when: [] }])
    t.battle.spendSkillPoints(5)
    expect(t.has()).toBe(false)
  })

  it('expires after 3 of the wearer\'s turns', () => {
    const t = setup([{ unit: 'm', use: 'basic', when: [] }, { unit: 'w', use: 'basic', when: [] }], 4)
    let done = false
    // The wearer consumes 3 as a reaction inside the teammate's first turn (AV 100).
    t.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor !== 'm' || done) return
      done = true
      t.battle.spendSkillPoints(3, 'w')
    })
    const seen: boolean[] = []
    t.battle.timeline.bus.on('turnEnd', (turn) => turn.unit === 'w' && seen.push(t.has()))
    t.battle.run()
    // Applied at AV 100, before the wearer's first turn. The turnEnd listeners run before the countdown: still there when its 3rd
    // turn's end is announced, gone at its 4th.
    expect(seen.slice(0, 4)).toEqual([true, true, true, false])
  })
})
