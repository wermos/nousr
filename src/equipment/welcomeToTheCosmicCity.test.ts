import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { SilverWolfLv999 } from '../kits/silverWolfLv999'
import { lightConeWithoutBehaviour } from './equipment'
import { WelcomeToTheCosmicCity } from './welcomeToTheCosmicCity'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

function makeKernel(requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: 100, scaling: 1 }]
      return fakeResult({ BASIC: [...hit, ...hit], SKILL: [...hit, ...hit], ULT: hit, UNIQUE: hit, ELATION_SKILL: hit, BREAK: [{ damage: 0 }] })
    },
  }
}

/** A wearer whose Ultimate either attacks every enemy, buffs the other member, or does neither (on itself). */
const ultKit = (mode: 'attack' | 'buffAlly' | 'self'): Kit => ({
  characterId: 'u',
  path: 'Elation',
  element: 'Fire',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) },
      ultimate: {
        kind: 'ultimate',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'ultimate', 'ultimate', () => {
            if (mode === 'attack') battle.attack({ attacker: self.key, ability: 'ULT', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] })
            if (mode === 'buffAlly') battle.timeline.modifiers.apply({ id: 'b', target: 'other', source: self.key })
            if (mode === 'self') battle.timeline.modifiers.apply({ id: 'b', target: self.key, source: self.key })
          }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const passive: Kit = {
  characterId: 'p',
  path: 'Harmony',
  element: 'Ice',
  maxEnergy: 0,
  create: () => ({ actions: { basic: { kind: 'basic', canUse: () => true, use: () => {} } }, attackerState: () => ({}), teammateState: () => ({}) }),
}

const member = (key: string, kit: Kit, characterId: string, lightCone: 'cosmic' | 'none', superimposition = 1): MemberSetup => ({
  key,
  kit,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId, lightConeId: lightCone === 'cosmic' ? '23057' : 'x', eidolon: 0, superimposition }, build: noBuild },
  equipment: { lightCone: lightCone === 'cosmic' ? WelcomeToTheCosmicCity : lightConeWithoutBehaviour({ id: 'x', name: 'x', reason: 'test' }), sets: [] },
})

function setup(wearer: MemberSetup) {
  const requests: DamageRequest[] = []
  const members = [wearer, member('other', passive, 'p', 'none')]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(requests),
  })
  return { battle, requests, act: battle.member(wearer.key).instance.actions }
}

describe('Welcome to the Cosmic City', () => {
  it("the wearer's Elation DMG ignores DEF: Fribbels' `elationDefPen`, always on", () => {
    const { battle, requests, act } = setup(member('w', ultKit('self'), 'u', 'cosmic'))
    act.basic!.use()
    battle.attack({ attacker: 'w', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    expect(requests.at(-1)!.attacker.lightConeConditionals).toEqual({ elationDefPen: true })
  })

  it('an Ultimate on themselves: +20 Punchline (S1) / +40 (S5), once, until 3 Basic ATKs', () => {
    for (const [superimposition, gain] of [[1, 20], [3, 30], [5, 40]] as const) {
      const { battle, act } = setup(member('w', ultKit('self'), 'u', 'cosmic', superimposition))
      act.ultimate!.use()
      expect(battle.elation.punchline).toBe(gain)
      act.ultimate!.use()
      expect(battle.elation.punchline, 'used up').toBe(gain)
      act.basic!.use()
      act.basic!.use()
      act.ultimate!.use()
      expect(battle.elation.punchline, 'only 2 Basic ATKs').toBe(gain)
      act.basic!.use()
      act.ultimate!.use()
      expect(battle.elation.punchline, 'reset by the 3rd').toBe(2 * gain)
    }
  })

  it('Basic ATKs before the trigger do not bank a reset', () => {
    const { battle, act } = setup(member('w', ultKit('self'), 'u', 'cosmic'))
    act.basic!.use()
    act.basic!.use()
    act.basic!.use()
    act.ultimate!.use()
    act.basic!.use()
    act.ultimate!.use()
    expect(battle.elation.punchline).toBe(20)
  })

  it('an Ultimate that attacks, or that buffs another ally, is not on themselves', () => {
    for (const mode of ['attack', 'buffAlly'] as const) {
      const { battle, act } = setup(member('w', ultKit(mode), 'u', 'cosmic'))
      act.ultimate!.use()
      expect(battle.elation.punchline, mode).toBe(0)
    }
  })

  it("Silver Wolf LV.999's Ultimate counts, and the Punchline is also Hidden MMR", () => {
    const { battle, act } = setup(member('w', SilverWolfLv999, '1506', 'cosmic'))
    battle.elation.gainPunchline(60, 'test')
    act.ultimate!.use()
    expect(battle.elation.punchline).toBe(80)
    // 60 - the Ultimate's cost 60 + Secret Level Maxed 20 + this light cone's 20 (cost: review 2026-12-04, assumptions SW1).
    expect(battle.member('w').instance.quantities!.hidden_mmr!()).toBe(40)
  })

  it("another member's Ultimate does nothing", () => {
    const requests: DamageRequest[] = []
    const members = [member('w', passive, 'p', 'cosmic'), member('o', ultKit('self'), 'u', 'none')]
    const battle = new Battle({
      members,
      policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
      profile,
      enemyCount: 1,
      weaknesses: 'all',
      cycles: 1,
      start: { energy: 0, skillPoints: 3, techniques: false },
      kernel: makeKernel(requests),
    })
    battle.member('o').instance.actions.ultimate!.use()
    expect(battle.elation.punchline).toBe(0)
  })
})
