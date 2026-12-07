import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EnemySpec } from '../battle/enemies'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Rule } from '../scenario/types'
import { Archer, E2_MODIFIER, GUARDIAN_MODIFIER, archerScalings } from './archer'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/**
 * Per 100% of the multiple, 1,000 for every hit, except the Skill: 1,000 x (1 + skillEnhances), so a Skill's damage shows its stacks
 * (3,600 / 7,200 / 10,800 / 14,400 at 0 / 1 / 2 / 3 stacks). Every request is recorded.
 */
function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const c = request.attacker.characterConditionals ?? {}
      if (request.attacker.characterId !== '1015') return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] })
      return fakeResult({
        BASIC: [{ damage: 1000, scaling: 1 }],
        SKILL: [{ damage: 3600 * (1 + Number(c.skillEnhances ?? 0)), scaling: 3.6 }],
        ULT: [{ damage: 10000, scaling: 10 }],
        FUA: [{ damage: 2000, scaling: 2 }],
        BREAK: [{ damage: 0 }],
      })
    },
  }
}

/** A teammate: Basic ATK (an attack), 'buff' (an action with no attack) and 'extra' (a bare Additional DMG hit, no action). */
const Ally: Kit = {
  characterId: 'ally',
  path: 'Harmony',
  element: 'Quantum',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
      },
      buff: { kind: 'skill', canUse: () => true, use: () => battle.performAction(self.key, 'buff', 'skill', () => {}) },
      extra: {
        kind: 'skill',
        canUse: () => true,
        use: () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, additional: true }] }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const archer = (eidolon: number, baseSpd = 100): MemberSetup => ({
  key: 'archer',
  kit: Archer,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd },
  kernel: { unit: { characterId: '1015', lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
})
const ally = (baseSpd = 50): MemberSetup => ({
  key: 'ally',
  kit: Ally,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd },
  kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

interface Options {
  eidolon?: number
  policy?: Rule[]
  withAlly?: boolean
  energy?: number
  techniques?: boolean
  setup?: Partial<BattleSetup>
}

function setup(o: Options = {}) {
  const requests: DamageRequest[] = []
  const members = [archer(o.eidolon ?? 0), ...(o.withAlly ? [ally()] : [])]
  const battle = new Battle({
    members,
    policy: o.policy ?? [{ unit: 'archer', use: 'skill', when: [] }, { unit: 'archer', use: 'basic', when: [] }, ...(o.withAlly ? [{ unit: 'ally', use: 'basic', when: [] }] : [])],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: o.energy ?? 0, skillPoints: 3, techniques: o.techniques ?? false },
    kernel: makeKernel(requests),
    ...o.setup,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const q = (name: string) => battle.member('archer').instance.quantities![name]!()
  const use = (who: string, action: string) => battle.member(who).instance.actions[action]!.use()
  const start = () => {
    for (const m of battle.members) m.instance.onBattleStart?.({ techniques: o.techniques ?? false })
  }
  return { battle, dealt, requests, q, use, start }
}
type Setup = ReturnType<typeof setup>
const damages = (t: Setup, ability: string) => t.dealt.filter((d) => d.ability === ability && d.attacker === 'archer').map((d) => d.damage)
const skillActions = (r: ReturnType<Battle['run']>) => r.actions.filter((a) => a.actor === 'archer' && a.action === 'skill')

describe('scalings by eidolon', () => {
  it('E0 text values; Basic ATK and Skill from E3, Ultimate and Talent from E5; stack cap 3 at E6', () => {
    expect(archerScalings(0)).toMatchObject({ basic: 1, skill: 3.6, skillStack: 1, skillStackCap: 2, ult: 10, fua: 2 })
    expect(archerScalings(3)).toMatchObject({ basic: 1.1, skill: 3.96, skillStack: 1.08, ult: 10, fua: 2 })
    expect(archerScalings(5)).toMatchObject({ ult: 10.8, fua: 2.2, skillStackCap: 2 })
    expect(archerScalings(6).skillStackCap).toBe(3)
    expect(archerScalings(0).joint(0)).toBe(3)
    expect(archerScalings(0).joint(5)).toBe(3.3)
  })
})

describe('Projection Magecraft and the start of battle', () => {
  it('raises the Skill Point cap by 2 (5 -> 7)', () => {
    const t = setup()
    expect(t.battle.skillPointCap).toBe(7)
  })

  it('the Technique: 200% ATK to every enemy at battle entry (BASIC per 100% x 2, no Toughness), first wave only; none without it', () => {
    const atk = profile.attacks[0]!
    const foe = (name: string, hp: number): EnemySpec => ({ profile: { ...profile, id: name, hp, spd: 1, pattern: [atk] }, name, rank: 'minion' })
    for (const techniques of [true, false]) {
      // Wave 1: two enemies the Technique (2,000 each) and two Skills clear; wave 2 starts in the first cycle.
      const t = setup({ techniques, setup: { cycles: 2, stage: { id: 'two-waves', waves: [[foe('a', 3000), foe('b', 3000)], [foe('c', 1e9)]], targeting: 'highest-hp' } } })
      t.battle.gainSkillPoints(4)
      const hits: number[] = []
      const toughness: number[] = []
      let wave2 = false
      t.battle.timeline.bus.on('waveStarted', () => { wave2 = true })
      t.battle.timeline.bus.on('techniqueAttack', ({ wave }) => {
        hits.push(wave)
        toughness.push(...t.battle.enemies.ids.map((id) => t.battle.enemies.toughness(id)))
      })
      t.battle.run()
      expect(wave2).toBe(true)
      if (techniques) {
        expect(hits).toEqual([1])
        expect(t.dealt.slice(0, 2).map((d) => [d.attacker, d.ability, d.damage])).toEqual([['archer', 'BASIC', 2000], ['archer', 'BASIC', 2000]])
        expect(toughness).toEqual([profile.toughness, profile.toughness])
      } else {
        expect(hits).toEqual([])
      }
    }
  })

  it('Hero of Justice gives 1 Charge, the Technique 1 more', () => {
    const t = setup()
    t.start()
    expect(t.q('charge')).toBe(1)
    const u = setup({ techniques: true })
    u.start()
    expect(u.q('charge')).toBe(2)
  })
})

describe('Basic ATK', () => {
  it('+1 Skill Point, +20 energy, 100% ATK on one enemy, toughness 30', () => {
    const t = setup()
    const before = t.battle.enemies.toughness(t.battle.primary)
    t.use('archer', 'basic')
    expect(t.battle.skillPoints).toBe(4)
    expect(t.battle.party.get('archer').energy).toBe(20)
    expect(damages(t, 'BASIC')).toEqual([1000])
    expect(before - t.battle.enemies.toughness(t.battle.primary)).toBe(30)
  })
})

describe('Skill and Circuit Connection', () => {
  it('a Skill outside his turn: -2 Skill Points, +30 energy, 360% with no stack, toughness 60, and no state left open', () => {
    const t = setup()
    const before = t.battle.enemies.toughness(t.battle.primary)
    t.use('archer', 'skill')
    expect(t.battle.skillPoints).toBe(1)
    expect(t.battle.party.get('archer').energy).toBe(30)
    expect(damages(t, 'SKILL')).toEqual([3600])
    expect(before - t.battle.enemies.toughness(t.battle.primary)).toBe(60)
    expect(t.q('circuit')).toBe(false)
  })

  it('E0, 7 Skill Points: three Skills in one turn (7 -> 5 -> 3 -> 1), with 0, 1 and 2 stacks, then the turn ends', () => {
    const t = setup()
    t.battle.gainSkillPoints(4)
    const ends: number[] = []
    t.battle.timeline.bus.on('turnEnd', (turn) => turn.unit === 'archer' && ends.push(turn.index))
    const r = t.battle.run()
    expect(skillActions(r)).toHaveLength(3)
    expect(damages(t, 'SKILL')).toEqual([3600, 7200, 10800])
    expect(r.actions.filter((a) => a.actor === 'archer').map((a) => a.skillPointsAfter)).toEqual([5, 3, 1])
    expect(ends).toEqual([1])
    expect(t.q('circuit')).toBe(false)
    expect(t.q('circuit_skills')).toBe(0)
  })

  it('E1: the 3rd Skill of the turn gives 2 Skill Points (1 -> 3), so a 4th Skill follows at 2 stacks', () => {
    const t = setup({ eidolon: 1 })
    t.battle.gainSkillPoints(4)
    const r = t.battle.run()
    expect(damages(t, 'SKILL')).toEqual([3600, 7200, 10800, 10800])
    expect(r.actions.filter((a) => a.actor === 'archer').map((a) => a.skillPointsAfter)).toEqual([5, 3, 3, 1])
  })

  it('leaves the state after the 5th Skill even with Skill Points to spare', () => {
    const t = setup()
    t.battle.gainSkillPoints(4)
    // Something refills 2 Skill Points after every Skill of his.
    t.battle.timeline.bus.on('actionUsed', (a) => a.actor === 'archer' && a.action === 'skill' && t.battle.gainSkillPoints(2, 'x'))
    const r = t.battle.run()
    expect(skillActions(r)).toHaveLength(5)
    expect(damages(t, 'SKILL')).toEqual([3600, 7200, 10800, 10800, 10800])
  })

  it('E6: +1 Skill Point when his turn starts and a third stack (the 4th Skill at 3 stacks; E3 multiple 396%)', () => {
    const t = setup({ eidolon: 6 })
    t.battle.gainSkillPoints(3)
    const r = t.battle.run()
    // 6 + 1 = 7 -> 5 -> 3 -> 1 (+2 from E1 = 3) -> 1. Per 100%: 1,000 x (1 + stacks), at 396%.
    expect(damages(t, 'SKILL').map((d) => Math.round(d))).toEqual([3960, 7920, 11880, 15840])
    expect(skillActions(r)[0]!.skillPointsBefore).toBe(7)
  })

  it("the policy ends the turn with 'end': no action is logged for it, and the stacks go", () => {
    const t = setup({
      policy: [
        { unit: 'archer', use: 'end', when: [{ what: 'archer.circuit_skills', min: 2 }] },
        { unit: 'archer', use: 'skill', when: [] },
        { unit: 'archer', use: 'basic', when: [] },
      ],
    })
    t.battle.gainSkillPoints(4)
    const r = t.battle.run()
    expect(r.actions.filter((a) => a.actor === 'archer').map((a) => a.action)).toEqual(['skill', 'skill'])
    expect(t.q('circuit')).toBe(false)
    expect(t.q('skill_stacks')).toBe(0)
  })

  it('leaves the state when the next wave appears: the Skill that clears a wave ends the turn, and the stacks go (config OnWaveMonster)', () => {
    // Two waves of one enemy with 5,000 HP: Skill 1 (3,600) and Skill 2 (7,200, 1 stack) clear wave 1 with 3 Skill Points left.
    const atk = profile.attacks[0]!
    const foe = (name: string): EnemySpec => ({ profile: { ...profile, id: name, hp: 5000, spd: 1, pattern: [atk] }, name, rank: 'minion' })
    const t = setup({ setup: { stage: { id: 'two-waves', waves: [[foe('a')], [foe('b')]], targeting: 'highest-hp' } } })
    t.battle.gainSkillPoints(4)
    const seq: string[] = []
    t.battle.timeline.bus.on('turnEnd', (turn) => turn.unit === 'archer' && seq.push('end'))
    t.battle.timeline.bus.on('waveStarted', () => seq.push('wave 2'))
    t.battle.timeline.bus.on('actionUsed', (a) => a.actor === 'archer' && seq.push(a.action))
    const r = t.battle.run()
    // Turn 1 ends with the kill (no third Skill on wave 2's enemy); his next turn starts a new chain at 0 stacks.
    expect(seq.slice(0, 5)).toEqual(['skill', 'skill', 'wave 2', 'end', 'skill'])
    expect(skillActions(r).slice(0, 2).map((a) => a.skillPointsAfter)).toEqual([5, 3])
    expect(damages(t, 'SKILL').slice(0, 3)).toEqual([3600, 7200, 3600])
  })

  it("Basic ATK is not usable in Circuit Connection, 'end' only in it", () => {
    const t = setup({ policy: [{ unit: 'archer', use: 'skill', when: [{ what: 'archer.circuit', is: false }] }, { unit: 'archer', use: 'basic', when: [] }] })
    t.battle.gainSkillPoints(4)
    expect(t.battle.member('archer').instance.actions.end!.canUse()).toBe(false)
    expect(t.battle.member('archer').instance.actions.basic!.canUse()).toBe(true)
    // Mid-turn neither rule applies (the Skill rule needs no Circuit, Basic ATK is locked): the battle says so.
    expect(() => t.battle.run()).toThrow(/action 2 of the same turn/)
  })

  it('the Ultimate window opens between two Skills of the same turn', () => {
    const t = setup({
      energy: 1,
      policy: [
        { unit: 'archer', use: 'ultimate', when: [{ what: 'archer.circuit', is: true }] },
        { unit: 'archer', use: 'skill', when: [] },
        { unit: 'archer', use: 'basic', when: [] },
      ],
    })
    t.battle.gainSkillPoints(4)
    const r = t.battle.run()
    expect(r.actions.filter((a) => a.actor === 'archer').map((a) => a.action)).toEqual(['skill', 'ultimate', 'skill', 'skill'])
  })

  it('leaves the state when the Skill Points left are below 2, checked after the Skill (5 -> 3 -> 1)', () => {
    const t = setup()
    const r = t.battle.run()
    // 3 at the start of battle: one Skill (3 -> 1), and the state ends.
    expect(skillActions(r)).toHaveLength(1)
    expect(t.q('circuit')).toBe(false)
  })
})

describe('Ultimate', () => {
  it('costs 220, +5 energy, 1000% ATK, toughness 90, +2 Charge up to 4', () => {
    const t = setup({ energy: 1 })
    t.start()
    const before = t.battle.enemies.toughness(t.battle.primary)
    t.use('archer', 'ultimate')
    expect(t.battle.party.get('archer').energy).toBe(5)
    expect(damages(t, 'ULT')).toEqual([10000])
    expect(before - t.battle.enemies.toughness(t.battle.primary)).toBe(90)
    expect(t.q('charge')).toBe(3)
    t.battle.party.setEnergy('archer', 220)
    t.use('archer', 'ultimate')
    expect(t.q('charge')).toBe(4)
  })

  it('needs 220 energy', () => {
    const t = setup()
    t.battle.party.setEnergy('archer', 219)
    expect(t.battle.member('archer').instance.actions.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('archer', 220)
    expect(t.battle.member('archer').instance.actions.ultimate!.canUse()).toBe(true)
  })
})

describe("Talent: a follow-up after a teammate's attack", () => {
  it('spends 1 Charge: 200% ATK on the primary target, +1 Skill Point, +5 energy, toughness 30', () => {
    const t = setup({ withAlly: true })
    t.start()
    const before = t.battle.enemies.toughness(t.battle.primary)
    t.use('ally', 'basic')
    expect(damages(t, 'FUA')).toEqual([2000])
    expect(t.q('charge')).toBe(0)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.battle.party.get('archer').energy).toBe(5)
    expect(before - t.battle.enemies.toughness(t.battle.primary)).toBe(30)
    // No Charge left: nothing.
    t.use('ally', 'basic')
    expect(damages(t, 'FUA')).toHaveLength(1)
  })

  it("after a teammate's Technique hit (techniqueAttack, outside any action): a follow-up, not for his own and not without a Charge", () => {
    const t = setup({ withAlly: true, techniques: true })
    t.start()
    t.battle.techniqueAttack({ attacker: 'ally', ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0, toughness: 0 }] }, 1)
    expect(damages(t, 'FUA')).toEqual([2000])
    expect(t.q('charge')).toBe(1)
    expect(t.battle.skillPoints).toBe(4)
    t.battle.techniqueAttack({ attacker: 'archer', ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0, toughness: 0 }] }, 1)
    expect(damages(t, 'FUA')).toEqual([2000])
    t.battle.techniqueAttack({ attacker: 'ally', ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0, toughness: 0 }] }, 2)
    t.battle.techniqueAttack({ attacker: 'ally', ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0, toughness: 0 }] }, 2)
    expect(damages(t, 'FUA')).toEqual([2000, 2000])
    expect(t.q('charge')).toBe(0)
  })

  it('not after an action with no attack, a bare Additional DMG hit, or his own attack', () => {
    const t = setup({ withAlly: true })
    t.start()
    t.use('ally', 'buff')
    t.use('ally', 'extra')
    t.use('archer', 'basic')
    expect(damages(t, 'FUA')).toHaveLength(0)
    expect(t.q('charge')).toBe(1)
  })

  it('one follow-up per teammate action, while Charges last (Ultimate: +2)', () => {
    const t = setup({ withAlly: true, energy: 1 })
    t.start()
    t.use('archer', 'ultimate')
    for (let i = 0; i < 4; i++) t.use('ally', 'basic')
    expect(damages(t, 'FUA')).toHaveLength(3)
    const fuas = t.battle.run().actions.filter((a) => a.action === 'talent_follow_up')
    expect(fuas.every((a) => a.kind === 'followUp')).toBe(true)
  })
})

describe('Guardian', () => {
  const cdBuffs = (t: Setup) => t.requests.filter((r) => r.attacker.characterId === '1015').map((r) => r.attacker.characterConditionals?.cdBuff)

  it('after allies gain Skill Points to 4 or more: CRIT DMG +120% (cdBuff) on his next hits', () => {
    const t = setup()
    t.battle.gainSkillPoints(1) // 3 -> 4
    expect(t.battle.timeline.modifiers.has('archer', GUARDIAN_MODIFIER)).toBe(true)
    t.use('archer', 'basic')
    expect(cdBuffs(t).at(-1)).toBe(true)
  })

  it('not when the gain leaves fewer than 4, nor for a gain at the cap (delta 0), nor for a spend', () => {
    const t = setup()
    t.battle.spendSkillPoints(1) // 3 -> 2
    t.battle.gainSkillPoints(1) // 2 -> 3
    expect(t.battle.timeline.modifiers.has('archer', GUARDIAN_MODIFIER)).toBe(false)
    t.battle.gainSkillPoints(4) // 3 -> 7: on
    t.battle.timeline.modifiers.remove('archer', GUARDIAN_MODIFIER)
    t.battle.gainSkillPoints(1) // at the cap: delta 0
    expect(t.battle.timeline.modifiers.has('archer', GUARDIAN_MODIFIER)).toBe(false)
    t.use('archer', 'basic')
    expect(cdBuffs(t).at(-1)).toBe(false)
  })

  it('lasts 1 of his turns: gained before his turn, gone after it', () => {
    const t = setup({ policy: [{ unit: 'archer', use: 'basic', when: [] }] })
    t.battle.gainSkillPoints(1)
    const seen: boolean[] = []
    t.battle.timeline.bus.on('turnEnd', (turn) => turn.unit === 'archer' && seen.push(t.battle.timeline.modifiers.has('archer', GUARDIAN_MODIFIER)))
    t.battle.timeline.bus.on('turnStart', (turn) => turn.unit === 'archer' && t.battle.spendSkillPoints(t.battle.skillPoints))
    t.battle.run()
    // His Basic ATK gains 1 at 0 -> 1 (below 4): not renewed, and the one from before expires at the end of his turn.
    expect(seen).toEqual([true])
    expect(t.battle.timeline.modifiers.has('archer', GUARDIAN_MODIFIER)).toBe(false)
  })
})

describe('Eidolons 2, 4, 6 in the kernel switches', () => {
  it('E2: the Ultimate puts Quantum RES -20% on its target for 2 of its turns, before the hit; teammates see it too', () => {
    const t = setup({ eidolon: 2, energy: 1, withAlly: true })
    t.use('archer', 'ultimate')
    const ult = t.requests.filter((r) => r.attacker.characterId === '1015').at(-1)!
    expect(ult.attacker.characterConditionals?.e2QuantumResPen).toBe(true)
    const m = t.battle.timeline.modifiers.get(t.battle.primary, E2_MODIFIER)!
    expect(m.debuff).toBe(true)
    expect(m.duration).toMatchObject({ turns: 2, tick: 'turnEnd', clock: t.battle.primary })
    t.use('ally', 'basic')
    const mate = t.requests.filter((r) => r.attacker.characterId === 'ally').at(-1)!
    expect(mate.teammates.find((m) => m.characterId === '1015')!.characterConditionals?.e2QuantumResPen).toBe(true)
  })

  it('E1: no E2 switch', () => {
    const t = setup({ eidolon: 1, energy: 1 })
    t.use('archer', 'ultimate')
    expect(t.requests.at(-1)!.attacker.characterConditionals).toMatchObject({ e2QuantumResPen: false, e4UltDmg: false, e6Buffs: false })
  })

  it('E4 and E6 switches follow the eidolon', () => {
    const t = setup({ eidolon: 6, energy: 1 })
    t.use('archer', 'ultimate')
    expect(t.requests.at(-1)!.attacker.characterConditionals).toMatchObject({ e4UltDmg: true, e6Buffs: true })
  })

  it("E2 with enemies not weak to Quantum stops with an error (the Weakness implant is not modelled)", () => {
    expect(() => setup({ eidolon: 2, setup: { weaknesses: ['Fire'] } })).toThrow(/E2 applies Quantum Weakness/)
    expect(() => setup({ eidolon: 1, setup: { weaknesses: ['Fire'] } })).not.toThrow()
  })
})
