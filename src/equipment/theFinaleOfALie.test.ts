import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { lightConeWithoutBehaviour } from './equipment'
import { TheFinaleOfALie, umbraDevourerId } from './theFinaleOfALie'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

function makeKernel(requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, FUA: hit })
    },
  }
}

/** basic: a Basic ATK; ult: an Ultimate; fua: a follow-up of its own; joint: a follow-up of its own in which 'w' (the wearer) also attacks. */
const testKit: Kit = {
  characterId: 'k',
  path: 'Hunt',
  element: 'Quantum',
  maxEnergy: 0,
  create: (battle, self) => {
    const hit = (who: string, ability: string) => battle.attack({ attacker: who, ability, parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => hit(self.key, 'BASIC')) },
        ult: { kind: 'ultimate', canUse: () => true, use: () => battle.performAction(self.key, 'ult', 'ultimate', () => hit(self.key, 'BASIC')) },
        fua: { kind: 'skill', canUse: () => true, use: () => battle.performAction(self.key, 'fua', 'followUp', () => hit(self.key, 'FUA')) },
        joint: {
          kind: 'skill',
          canUse: () => true,
          use: () =>
            battle.performAction(self.key, 'joint', 'followUp', () => {
              hit(self.key, 'FUA')
              hit('w', 'FUA')
            }),
        },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

const member = (key: string, finale: boolean, superimposition = 1): MemberSetup => ({
  key,
  kit: testKit,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: key === 'w' ? 100 : 50 },
  kernel: { unit: { characterId: 'k', lightConeId: finale ? '23056' : 'x', eidolon: 0, superimposition }, build: noBuild },
  equipment: { lightCone: finale ? TheFinaleOfALie : lightConeWithoutBehaviour({ id: 'x', name: 'x', reason: 'test' }), sets: [] },
})

function setup(superimposition = 1) {
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members: [member('w', true, superimposition), member('m', false)],
    policy: [{ unit: 'w', use: 'basic', when: [] }, { unit: 'm', use: 'basic', when: [] }],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(requests),
  })
  const use = (who: string, action: string) => battle.member(who).instance.actions[action]!.use()
  const has = () => battle.timeline.modifiers.has('w', umbraDevourerId('w'))
  const own = () => requests.filter((r) => r.teammates.every((t) => t.lightConeId !== '23056')).at(-1)!.attacker.lightConeConditionals
  const mate = () => requests.filter((r) => r.attacker.lightConeId === 'x').at(-1)!.teammates.find((t) => t.lightConeId === '23056')!.lightConeConditionals
  return { battle, use, has, own, mate, requests }
}

describe('The Finale of a Lie', () => {
  it('Umbra Devourer at the start of battle, 3 of the wearer\'s turns; the switch on for the wearer and for teammates', () => {
    const t = setup()
    expect(t.has()).toBe(true)
    expect(t.battle.timeline.modifiers.get('w', umbraDevourerId('w'))!.duration).toMatchObject({ turns: 3, tick: 'turnEnd', clock: 'w' })
    t.use('w', 'basic')
    expect(t.own()).toEqual({ umbraDevourerBuff: true })
    t.use('m', 'basic')
    expect(t.mate()).toEqual({ umbraDevourerBuff: true })
  })

  it('every 4th follow-up of the wearer grants it again (not the 3rd); other actions do not count', () => {
    const t = setup()
    t.battle.timeline.modifiers.remove('w', umbraDevourerId('w'))
    t.use('w', 'fua')
    t.use('w', 'basic')
    t.use('w', 'fua')
    t.use('m', 'fua')
    t.use('w', 'fua')
    t.use('w', 'ult')
    expect(t.has()).toBe(false)
    t.use('w', 'basic')
    expect(t.own()).toEqual({ umbraDevourerBuff: false })
    t.use('w', 'fua')
    expect(t.has()).toBe(true)
    // The count started over: 3 more do not refresh it.
    t.battle.timeline.modifiers.remove('w', umbraDevourerId('w'))
    for (let i = 0; i < 3; i++) t.use('w', 'fua')
    expect(t.has()).toBe(false)
  })

  it("a follow-up of another unit in which the wearer attacks (a Joint ATK) counts as one of the wearer's", () => {
    const t = setup()
    t.battle.timeline.modifiers.remove('w', umbraDevourerId('w'))
    for (let i = 0; i < 4; i++) t.use('m', 'joint')
    expect(t.has()).toBe(true)
  })

  it('expires after 3 of the wearer\'s turns', () => {
    const long = new Battle({
      members: [member('w', true), member('m', false)],
      policy: [{ unit: 'w', use: 'basic', when: [] }, { unit: 'm', use: 'basic', when: [] }],
      profile,
      enemyCount: 1,
      weaknesses: 'all',
      cycles: 3,
      start: { energy: 0, skillPoints: 3, techniques: false },
      kernel: makeKernel([]),
    })
    const seen: boolean[] = []
    long.timeline.bus.on('turnEnd', (turn) => turn.unit === 'w' && seen.push(long.timeline.modifiers.has('w', umbraDevourerId('w'))))
    long.run()
    // SPD 100 over 350 AV: turns at 100, 200, 300. The turnEnd listeners run before the countdown: it is still there when the 3rd
    // turn's end is announced, and gone right after.
    expect(seen).toEqual([true, true, true])
    expect(long.timeline.modifiers.has('w', umbraDevourerId('w'))).toBe(false)
  })

  it('registers Umbra Devourer for hits no character makes: 20% DMG taken (30% at S5) while the wearer holds it', () => {
    const t = setup()
    const enemy = t.battle.primary
    expect(t.battle.enemyDebuffs(enemy)).toEqual({ vulnerability: 0.2, defReduction: 0, resReduction: 0 })
    t.battle.timeline.modifiers.remove('w', umbraDevourerId('w'))
    expect(t.battle.enemyDebuffs(enemy).vulnerability).toBe(0)
    const s5 = setup(5)
    expect(s5.battle.enemyDebuffs(s5.battle.primary).vulnerability).toBe(0.3)
    s5.battle.party.takeDamage('w', 1e12, 'enemy1')
    expect(s5.battle.enemyDebuffs(s5.battle.primary).vulnerability).toBe(0)
  })

  it('a downed wearer gives nothing; superimposition outside 1-5 is an error', () => {
    const t = setup()
    t.battle.party.takeDamage('w', 1e12, 'enemy1')
    t.use('m', 'basic')
    expect(t.mate()).toEqual({ umbraDevourerBuff: false })
    expect(() => setup(6)).toThrow(/superimposition must be 1 to 5/)
  })
})
