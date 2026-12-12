import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import { fakeResult } from '../kernel/testing'
import type { DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { LightConeModule } from './equipment'
import { IAmAsYouBehold, KINGS_ENTERTAINMENT } from './iAmAsYouBehold'
import { AEON_BREAK_DMG, OnTheFallOfAnAeon } from './onTheFallOfAnAeon'
import { instanceOf, noBuild, profile, watch } from './setTestKit'

// Texts: docs/kit-text/lc-24000.txt (S1: ATK +8% per attack, 4 stacks; DMG +12% for 2 turns after a Weakness Break by the wearer) and
// docs/kit-text/lc-23062.txt (S1: Ultimate DMG +0.2% per Energy consumed, at most 72%; King's Entertainment for 3 turns at entry and
// on Ultimate: all allies' CRIT DMG +24%).

/** A wearer with a one-attack Basic ATK, a two-attack Skill, an Additional-DMG-only action and a 0-cost-paid Ultimate. */
const wearerKit = (maxEnergy: number): Kit => ({
  characterId: 'w',
  path: 'Destruction',
  element: 'Lightning',
  maxEnergy,
  create: (battle, self) => {
    const hit = (additional = false) =>
      battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, ...(additional && { additional: true }) }] })
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => hit()) },
        skill: { kind: 'skill', canUse: () => true, use: () => battle.performAction(self.key, 'skill', 'skill', () => { hit(); hit() }) },
        extra: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'extra', 'basic', () => hit(true)) },
        ultimate: {
          kind: 'ultimate',
          canUse: () => true,
          use: () => {
            battle.party.setEnergy(self.key, 0)
            battle.performAction(self.key, 'ultimate', 'ultimate', () => hit())
          },
        },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})
const mateKit: Kit = {
  characterId: 'm',
  path: 'Harmony',
  element: 'Ice',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: { basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })) } },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

function setup(cone: LightConeModule, o: { maxEnergy?: number, superimposition?: number } = {}) {
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members: [
      {
        key: 'w',
        kit: wearerKit(o.maxEnergy ?? 360),
        eidolon: 0,
        affinitiveEidolon: false,
        stats: { maxHp: 1000, def: 1000, baseSpd: 100 },
        kernel: { unit: { characterId: 'w', lightConeId: cone.id, eidolon: 0, superimposition: o.superimposition ?? 1 }, build: noBuild },
        equipment: { lightCone: cone, sets: [] },
      },
      {
        key: 'm',
        kit: mateKit,
        eidolon: 0,
        affinitiveEidolon: false,
        stats: { maxHp: 1000, def: 1000, baseSpd: 90 },
        kernel: { unit: { characterId: 'm', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
      },
    ],
    policy: [{ unit: 'w', use: 'basic', when: [] }, { unit: 'm', use: 'basic', when: [] }],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 1, skillPoints: 3, techniques: false },
    kernel: { actionDamage: (r) => (requests.push(r), fakeResult({ BASIC: [{ damage: 1, scaling: 1 }] })) },
  })
  const use = (action: string, key = 'w') => battle.member(key).instance.actions[action]!.use()
  const wearerReqs = () => requests.filter((r) => r.attacker.characterId === 'w')
  const mateReqs = () => requests.filter((r) => r.attacker.characterId === 'm')
  let serial = 100
  const turnEnd = () => battle.timeline.modifiers.tick({ unit: 'w', serial: serial++, index: 1, at: 0, cycle: 1 }, 'turnEnd')
  const broken = (attacker: string) => battle.timeline.bus.emit('weaknessBroken', { enemy: battle.primary, attacker, element: 'Lightning', at: 0, cycle: 1 })
  /** The cone's attacker switches at each of the wearer's damage events (the battle caches kernel requests). */
  const priced = watch(battle, 'w', () => instanceOf(battle, 'w', 0).attackerState?.(battle.primary).lightConeConditionals)
  return { battle, use, wearerReqs, mateReqs, turnEnd, broken, priced }
}

describe('On the Fall of an Aeon (24000)', () => {
  it('the k-th attack is priced with min(k, 4) ATK stacks: the attack that adds a stack already has it', () => {
    const t = setup(OnTheFallOfAnAeon)
    for (let i = 0; i < 5; i++) t.use('basic')
    expect(t.priced.map((c) => c?.atkBoostStacks)).toEqual([1, 2, 3, 4, 4])
  })

  it('one action is one attack (two attack calls, one stack); Additional DMG alone is not an attack', () => {
    const t = setup(OnTheFallOfAnAeon)
    t.use('skill')
    t.use('extra')
    t.use('basic')
    expect(t.priced.map((c) => c?.atkBoostStacks)).toEqual([1, 1, 1, 2])
  })

  it('DMG +12% switch for 2 of the wearer\'s turns after the wearer breaks a Weakness (not after a teammate\'s break)', () => {
    const t = setup(OnTheFallOfAnAeon)
    t.broken('m')
    t.use('basic')
    expect(t.wearerReqs().at(-1)!.attacker.lightConeConditionals?.weaknessBreakDmgBuff).toBe(false)
    t.broken('w')
    t.use('basic')
    expect(t.wearerReqs().at(-1)!.attacker.lightConeConditionals?.weaknessBreakDmgBuff).toBe(true)
    t.turnEnd()
    expect(t.battle.timeline.modifiers.has('w', AEON_BREAK_DMG)).toBe(true)
    t.turnEnd()
    expect(t.battle.timeline.modifiers.has('w', AEON_BREAK_DMG)).toBe(false)
  })

  it('nothing for teammates; refuses a superimposition outside 1..5', () => {
    const t = setup(OnTheFallOfAnAeon)
    t.use('basic', 'm')
    expect(t.mateReqs().at(-1)!.teammates[0]!.lightConeConditionals).toBeUndefined()
    expect(() => setup(OnTheFallOfAnAeon, { superimposition: 0 })).toThrow(/superimposition/)
  })
})

describe('I Am As You Behold (23062)', () => {
  it('King\'s Entertainment at battle start, for 3 of the wearer\'s turns; the team gets it as a teammate switch', () => {
    const t = setup(IAmAsYouBehold)
    t.use('basic', 'm')
    expect(t.mateReqs().at(-1)!.teammates[0]!.lightConeConditionals).toEqual({ kingsEntertainment: false })
    t.battle.timeline.bus.emit('battleStart', { at: 0 })
    t.use('basic', 'm')
    expect(t.mateReqs().at(-1)!.teammates[0]!.lightConeConditionals).toEqual({ kingsEntertainment: true })
    t.turnEnd()
    t.turnEnd()
    expect(t.battle.timeline.modifiers.has('w', KINGS_ENTERTAINMENT)).toBe(true)
    t.turnEnd()
    expect(t.battle.timeline.modifiers.has('w', KINGS_ENTERTAINMENT)).toBe(false)
  })

  it('the wearer\'s Ultimate gains it before its hits; the Ultimate DMG switch is on for a wearer with an energy bar', () => {
    const t = setup(IAmAsYouBehold)
    t.use('ultimate')
    expect(t.wearerReqs().at(-1)!.attacker.lightConeConditionals).toEqual({ ultimateEnergyDmgBoost: true, kingsEntertainment: true })
  })

  it('a special-energy wearer (maxEnergy 0) gets no Ultimate DMG boost', () => {
    const t = setup(IAmAsYouBehold, { maxEnergy: 0 })
    t.use('basic')
    expect(t.wearerReqs().at(-1)!.attacker.lightConeConditionals).toMatchObject({ ultimateEnergyDmgBoost: false })
  })

  it('ends for the team when the wearer is downed', () => {
    const t = setup(IAmAsYouBehold)
    t.battle.timeline.bus.emit('battleStart', { at: 0 })
    t.battle.party.takeDamage('w', 10_000, 'test')
    t.use('basic', 'm')
    expect(t.mateReqs().at(-1)!.teammates[0]!.lightConeConditionals).toEqual({ kingsEntertainment: false })
    expect(() => setup(IAmAsYouBehold, { superimposition: 6 })).toThrow(/superimposition/)
  })
})
