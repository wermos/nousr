import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { HitPart, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { WhatIsReal } from '../equipment/whatIsReal'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, KernelUnit } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import type { Kit } from './kit'
import { ATK_DOWN_MODIFIER, BESOTTED_MODIFIER, E2_RES_MODIFIER, Gallagher, gallagherScalings, NECTAR_BLITZ } from './gallagher'

/**
 * Gallagher (1301) against a fake kernel that follows Fribbels' Gallagher.ts with numbers from the game text:
 * - his `BASIC` is 100 per 100% ATK plain and 120 per 100% with `basicEnhanced` (so a test sees which one the kit asked for); `ULT`
 *   100 per 100%; `BREAK` 1000 x (1 + Besotted) where Besotted is 12% (13.2% from E5) while `targetBesotted` is on, plus any injected
 *   VULNERABILITY on BREAK damage (K15a);
 * - heals: `SKILL_HEAL` 1600 (1768 from E3) and `TALENT_HEAL` 640 (707.2 from E5), each x (1 + OHB), OHB 50% while
 *   `breakEffectToOhbBoost` is on (Break Effect 100% x 50%), else 0. Max HP 5000;
 * - `e6BeBuff`: Weakness Break Efficiency +20% (`breakEfficiency` 0.2).
 * The teammate ('dps') deals BASIC 900 per 100% and BREAK 5000 x (1 + Gallagher's Besotted as his teammate entry says).
 */

const generic = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const G_HP = 5000

const breakVuln = (r: DamageRequest) =>
  (r.injectedBuffs ?? []).filter((b) => b.stat === 'VULNERABILITY' && b.damageType === 'BREAK').reduce((n, b) => n + b.value, 0)
const besotted = (unit: KernelUnit | undefined) =>
  unit?.characterConditionals?.targetBesotted === true ? (unit.eidolon >= 5 ? 0.132 : 0.12) : 0

function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const a = request.attacker
      if (a.characterId === '1301') {
        const c = a.characterConditionals ?? {}
        const ohb = c.breakEffectToOhbBoost === true ? 0.5 : 0
        const enhanced = c.basicEnhanced === true
        return fakeResult(
          {
            BASIC: [enhanced ? { damage: 330, scaling: 2.75 } : { damage: 110, scaling: 1.1 }],
            ULT: [{ damage: 165, scaling: 1.65 }],
            BREAK: [{ damage: 1000 * (1 + besotted(a) + breakVuln(request)) }],
            SKILL_HEAL: [{ damage: (a.eidolon >= 3 ? 1768 : 1600) * (1 + ohb), output: 'HEAL' }],
            TALENT_HEAL: [{ damage: (a.eidolon >= 5 ? 707.2 : 640) * (1 + ohb), output: 'HEAL' }],
          },
          { ...ZERO_STATS, HP: G_HP, BE: 1, OHB: ohb, ...(c.e6BeBuff === true && { breakEfficiency: 0.2 }) },
        )
      }
      const g = request.teammates.find((t) => t.characterId === '1301')
      return fakeResult({ BASIC: [{ damage: 900, scaling: 1 }], BREAK: [{ damage: 5000 * (1 + besotted(g) + breakVuln(request)) }] })
    },
  }
}

/**
 * A teammate whose `basic` hits one enemy and whose `skill` hits every enemy, both with the given toughness; its `ultimate` is one
 * bounce (one hit on a random enemy).
 */
const makeAlly = (toughness: () => number): Kit => ({
  characterId: 'ally',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 0,
  create: (battle, self) => {
    const hit = (shape: HitPart['shape']) => () =>
      battle.performAction(self.key, shape === 'single' ? 'basic' : 'skill', shape === 'single' ? 'basic' : 'skill', () =>
        battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape, scaling: 1, hit: 0, toughness: toughness() } as HitPart] }))
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: hit('single') },
        skill: { kind: 'skill', canUse: () => true, use: hit('aoe') },
        ultimate: {
          kind: 'ultimate',
          canUse: () => true,
          use: () => battle.performAction(self.key, 'ultimate', 'ultimate', () =>
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'bounce', scaling: 1, hits: 1, hit: 0, toughness: toughness() }] })),
        },
        // A memosprite 'mem' of this ally, and an attack of the ally's that the memosprite deals (`dealtBy`, as the Trailblazer
        // (Remembrance)'s Ultimate is Mem's attack).
        summon: {
          kind: 'skill',
          canUse: () => true,
          use: () => battle.performAction(self.key, 'summon', 'skill', () =>
            battle.addMemosprite({ id: 'mem', owner: self.key, name: 'test_memo', maxHp: 1000, baseAggro: 1, takeTurn: () => {} })),
        },
        memAttack: {
          kind: 'ultimate',
          canUse: () => true,
          use: () => battle.performAction(self.key, 'mem_attack', 'ultimate', () =>
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }], dealtBy: 'mem' })),
        },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

const table = loadLevelTable('1301', 0)!
const levelsWith = (eidolon: number, change: (l: MemberLevels) => MemberLevels) => new LevelView(table, change(maxLevels(table, eidolon)), eidolon)

function setup(o: {
  eidolon?: number, enemies?: number, toughness?: number, allyToughness?: number, policy?: Rule[], cycles?: number, levels?: LevelView,
  techniques?: boolean, lightCone?: boolean, superimposition?: number, gSpd?: number, energyRegen?: number,
} = {}) {
  const eidolon = o.eidolon ?? 6
  const requests: DamageRequest[] = []
  const gallagher: MemberSetup = {
    key: 'g',
    kit: Gallagher,
    eidolon,
    affinitiveEidolon: false,
    ...(o.levels !== undefined && { levels: o.levels }),
    stats: { maxHp: G_HP, def: 1000, baseSpd: o.gSpd ?? 98, energyRegen: o.energyRegen ?? 0 },
    kernel: { unit: { characterId: '1301', lightConeId: '21035', eidolon, superimposition: o.superimposition ?? 1 }, build: noBuild },
    ...(o.lightCone === true && { equipment: { lightCone: WhatIsReal, sets: [] } }),
  }
  const dps: MemberSetup = {
    key: 'dps',
    kit: makeAlly(() => o.allyToughness ?? 30),
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 10000, def: 1000, baseSpd: 120 },
    kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
  }
  const battle = new Battle({
    members: [gallagher, dps],
    policy: o.policy ?? [{ unit: 'dps', use: 'basic', when: [] }, { unit: 'g', use: 'basic', when: [] }],
    profile: { ...generic, toughness: o.toughness ?? 480 },
    enemyCount: o.enemies ?? 1,
    weaknesses: 'all',
    cycles: o.cycles ?? 1,
    start: { energy: 0, skillPoints: 3, techniques: o.techniques ?? false },
    kernel: makeKernel(requests),
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const heals: EngineEvents['healed'][] = []
  battle.timeline.bus.on('healed', (h) => heals.push(h))
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const g = () => battle.member('g').instance
  const act = g().actions
  const ally = battle.member('dps').instance.actions
  const read = (name: string) => g().quantities![name]!()
  const ult = () => {
    battle.party.setEnergy('g', 110)
    act.ultimate!.use()
  }
  /** Total healed (restored + overheal) on `unit` from Gallagher. */
  const healedOn = (unit: string) => heals.filter((h) => h.unit === unit && h.source === 'g').reduce((n, h) => n + h.amount + h.overheal, 0)
  const lastG = () => [...requests].reverse().find((r) => r.attacker.characterId === '1301')!
  return { battle, requests, dealt, heals, actions, act, ally, read, ult, healedOn, lastG, g }
}

const close = (actual: number, expected: number) => expect(actual).toBeCloseTo(expected, 9)

// ---------------------------------------------------------------- numbers

describe('Gallagher: ability numbers from the kit text and the level table', () => {
  it('multiples, heals and Besotted by eidolon (Lv6 / Lv10; E3 Basic ATK Lv7, Skill Lv12; E5 Ultimate, Talent Lv12)', () => {
    expect(gallagherScalings(0)).toEqual({
      basic: 1.0, nectarBlitz: 2.5, atkDown: 0.15, skillHeal: 1600, ult: 1.5, besottedBreakTaken: 0.12, talentHeal: 640, besottedTurns: 2,
    })
    expect(gallagherScalings(4).besottedTurns).toBe(3) // E4: +1 turn
    expect(gallagherScalings(6)).toEqual({
      basic: 1.1, nectarBlitz: 2.75, atkDown: 0.16, skillHeal: 1768, ult: 1.65, besottedBreakTaken: 0.132, talentHeal: 707.2, besottedTurns: 3,
    })
  })

  it('the level table at E6 (Basic ATK 7, Skill 12, Ultimate 12, Talent 12) holds the same numbers', () => {
    const v = new LevelView(table, maxLevels(table, 6), 6)
    const s = gallagherScalings(6)
    expect(v.value('basic', '130101', 0)).toBe(s.basic)
    expect([0, 1, 2].map((i) => v.value('basic', '130108', i))).toEqual([s.nectarBlitz, s.atkDown, 2])
    expect(v.value('skill', '130102', 0)).toBe(s.skillHeal)
    expect([0, 1].map((i) => v.value('ult', '130103', i))).toEqual([s.ult, 2])
    expect([0, 1].map((i) => v.value('talent', '130104', i))).toEqual([s.besottedBreakTaken, s.talentHeal])
  })
})

// ---------------------------------------------------------------- Basic ATK and Nectar Blitz

describe('Gallagher: Basic ATK and Nectar Blitz', () => {
  it('Basic ATK (E0): +1 Skill Point, +20 energy, 100% ATK = 100 damage, toughness 30, Fribbels basicEnhanced off', () => {
    const { battle, act, dealt, lastG } = setup({ eidolon: 0 })
    const enemy = battle.primary
    act.basic!.use()
    expect(battle.skillPoints).toBe(4)
    expect(battle.party.get('g').energy).toBe(20)
    const own = dealt.filter((d) => d.attacker === 'g')
    expect(own).toHaveLength(1)
    close(own[0]!.damage, 100)
    expect(battle.enemies.toughness(enemy)).toBe(480 - 30)
    expect(lastG().attacker.characterConditionals!.basicEnhanced).toBe(false)
  })

  it('E6: 110% ATK and toughness 30 x (1 + 20% Weakness Break Efficiency) = 36', () => {
    const { battle, act, dealt } = setup()
    const enemy = battle.primary
    act.basic!.use()
    close(dealt[0]!.damage, 110)
    close(battle.enemies.toughness(enemy), 480 - 36)
  })

  it('after the Ultimate the Basic ATK is Nectar Blitz: 275% at 120 per 100% = 330, toughness 90 x 1.2, ATK -16% debuff for 2 turns, then plain again', () => {
    const { battle, act, ult, dealt, actions, read } = setup()
    const enemy = battle.primary
    ult()
    expect(read('nectar_blitz')).toBe(true)
    const toughnessBefore = battle.enemies.toughness(enemy)
    dealt.length = 0
    act.basic!.use()
    const nb = actions.at(-1)!
    expect([nb.action, nb.kind]).toEqual([NECTAR_BLITZ, 'basic'])
    close(dealt.filter((d) => d.ability === 'BASIC')[0]!.damage, 330)
    close(toughnessBefore - battle.enemies.toughness(enemy), 108)
    const down = battle.timeline.modifiers.get(enemy, ATK_DOWN_MODIFIER)!
    expect(down.debuff).toBe(true)
    expect(down.turnsLeft).toBe(2)
    expect(nb.debuffed).toContain(enemy)
    expect(read('nectar_blitz')).toBe(false)
    dealt.length = 0
    act.basic!.use()
    expect(actions.at(-1)!.action).toBe('basic')
    close(dealt[0]!.damage, 110)
  })

  it('a Skill between the Ultimate and the Basic ATK keeps Nectar Blitz; a second Ultimate does not stack it', () => {
    const { act, ult, read, actions } = setup()
    ult()
    act.skill!.use('dps')
    expect(read('nectar_blitz')).toBe(true)
    ult()
    act.basic!.use()
    expect(actions.at(-1)!.action).toBe(NECTAR_BLITZ)
    act.basic!.use()
    expect(actions.at(-1)!.action).toBe('basic')
  })
})

// ---------------------------------------------------------------- Ultimate

describe('Gallagher: Ultimate', () => {
  it('3 enemies: energy 110 -> 0 -> +5, Besotted on each for 2 turns (E0), 150% each, toughness 60 each', () => {
    const { battle, ult, dealt } = setup({ eidolon: 0, enemies: 3 })
    ult()
    expect(battle.party.get('g').energy).toBe(5)
    for (const enemy of battle.enemies.ids) {
      const m = battle.timeline.modifiers.get(enemy, BESOTTED_MODIFIER)!
      expect([m.debuff, m.turnsLeft]).toEqual([true, 2])
      expect(battle.enemies.toughness(enemy)).toBe(480 - 60)
    }
    // Fake ULT: 100 per 100%; E0 150%.
    expect(dealt.filter((d) => d.ability === 'ULT').map((d) => d.damage)).toEqual([150, 150, 150])
  })

  it('E4: Besotted from the Ultimate lasts 3 turns', () => {
    const { battle, ult } = setup({ eidolon: 4 })
    ult()
    expect(battle.timeline.modifiers.get(battle.primary, BESOTTED_MODIFIER)!.turnsLeft).toBe(3)
  })

  it('Besotted lands before the damage: a break by the Ultimate itself is priced at 1000 x 1.132 (E6)', () => {
    const { ult, dealt } = setup({ toughness: 60 })
    ult()
    const breaks = dealt.filter((d) => d.ability === 'BREAK' && d.attacker === 'g')
    expect(breaks).toHaveLength(1)
    close(breaks[0]!.damage, 1132)
  })

  it('Organic Yeast (B2): advanced 100%, so he acts next; locked: no advance', () => {
    const on = setup()
    on.ult()
    expect(on.battle.timeline.gauge('g')).toBe(0)
    const off = setup({ levels: levelsWith(6, (l) => ({ ...l, majorTraces: [true, false, true] })) })
    const before = off.battle.timeline.gauge('g')
    off.ult()
    expect(off.battle.timeline.gauge('g')).toBe(before)
  })
})

// ---------------------------------------------------------------- Besotted pricing

describe('Gallagher: Besotted (Break DMG taken)', () => {
  it('teammateState gives targetBesotted per enemy, his own attackerState too', () => {
    const { battle, ult, g } = setup({ enemies: 2 })
    const [a, b] = battle.enemies.ids as [string, string]
    expect(g().teammateState(battle.member('dps'), a).characterConditionals!.targetBesotted).toBe(false)
    ult()
    battle.timeline.modifiers.remove(b, BESOTTED_MODIFIER)
    expect(g().teammateState(battle.member('dps'), a).characterConditionals!.targetBesotted).toBe(true)
    expect(g().teammateState(battle.member('dps'), b).characterConditionals!.targetBesotted).toBe(false)
    expect(g().attackerState(a).characterConditionals!.targetBesotted).toBe(true)
    expect(g().attackerState(b).characterConditionals!.targetBesotted).toBe(false)
  })

  it("a teammate's break of a Besotted enemy: 5000 x 1.132; without Besotted 5000", () => {
    // The Ultimate removes 72 (60 x 1.2) of 120; the teammate's 120 breaks it.
    const fresh = setup({ toughness: 120, allyToughness: 120 })
    fresh.ult()
    fresh.ally.basic!.use()
    const b = fresh.dealt.filter((d) => d.ability === 'BREAK' && d.attacker === 'dps')
    expect(b).toHaveLength(1)
    close(b[0]!.damage, 5000 * 1.132)
    const none = setup({ toughness: 30 })
    none.ally.basic!.use()
    close(none.dealt.filter((d) => d.ability === 'BREAK')[0]!.damage, 5000)
  })

  it('2 enemy turns end Besotted (E0); his downing removes it at once', () => {
    const { battle, ult } = setup({ eidolon: 0, cycles: 3 })
    ult()
    const enemy = battle.primary
    const seen: number[] = []
    // Read at the start of each of the enemy's turns: there for its next 2 turns, gone at the 3rd.
    battle.timeline.bus.on('turnStart', (t) => {
      if (t.unit === enemy) seen.push(battle.presence(enemy, BESOTTED_MODIFIER))
    })
    battle.run()
    expect(seen.slice(0, 3)).toEqual([1, 1, 0])
    const second = setup({ enemies: 2 })
    second.ult()
    second.battle.party.knockDown('g')
    for (const e of second.battle.enemies.ids) expect(second.battle.presence(e, BESOTTED_MODIFIER)).toBe(0)
  })

  it('Talent below the maximum (Lv10 at E6): -1.2% injected on BREAK damage against a Besotted enemy, nothing against another', () => {
    const levels = levelsWith(6, (l) => ({ ...l, abilities: { ...l.abilities, talent: 10 } }))
    const { battle, ult, g } = setup({ enemies: 2, levels })
    const [a, b] = battle.enemies.ids as [string, string]
    ult()
    battle.timeline.modifiers.remove(b, BESOTTED_MODIFIER)
    const buffs = g().teammateState(battle.member('dps'), a).injectedBuffs!
    expect(buffs).toHaveLength(1)
    expect(buffs[0]!.stat).toBe('VULNERABILITY')
    expect(buffs[0]!.damageType).toBe('BREAK')
    close(buffs[0]!.value, 0.12 - 0.132)
    expect(g().teammateState(battle.member('dps'), b).injectedBuffs).toBeUndefined()
    expect(g().attackerState(a).injectedBuffs![0]!.value).toBeCloseTo(-0.012, 12)
  })
})

// ---------------------------------------------------------------- Talent heals

describe('Gallagher: Talent heals (attacking a Besotted enemy)', () => {
  // E6, B1 on: TALENT_HEAL = 707.2 x 1.5 = 1060.8.
  const HEAL = 707.2 * 1.5

  it("a teammate's single-target attack on a Besotted enemy heals the teammate once: 1060.8", () => {
    const { battle, ult, ally, healedOn } = setup({ enemies: 3 })
    ult()
    battle.party.consumeHp('dps', 5000)
    ally.basic!.use()
    close(healedOn('dps'), HEAL)
  })

  it('an AoE on 3 Besotted enemies heals 3 times (once per enemy attacked); an enemy without Besotted gives nothing', () => {
    const { battle, ult, ally, healedOn } = setup({ enemies: 3 })
    ult()
    battle.timeline.modifiers.remove(battle.enemies.ids[2]!, BESOTTED_MODIFIER)
    battle.party.consumeHp('dps', 9000)
    ally.skill!.use()
    close(healedOn('dps'), 2 * HEAL)
  })

  it('one bounce on 2 Besotted enemies (each hit with chance 1/2) heals once in expectation, not twice', () => {
    const { battle, ult, ally, healedOn, actions } = setup({ enemies: 2 })
    ult()
    battle.party.consumeHp('dps', 9000)
    ally.ultimate!.use()
    const used = actions.at(-1)!
    expect(Object.values(used.hitChance)).toEqual([0.5, 0.5])
    close(healedOn('dps'), HEAL)
  })

  it('an attack a memosprite deals for its owner (`dealtBy`) heals the memosprite, not the owner (ParamEntity; framework review GA #13)', () => {
    const { battle, ult, ally, healedOn } = setup({ enemies: 1 })
    ally.summon!.use()
    ult()
    battle.party.consumeHp('dps', 5000)
    ally.memAttack!.use()
    close(healedOn('mem'), HEAL)
    expect(healedOn('dps')).toBe(0)
    // The owner's own attack still heals the owner.
    ally.basic!.use()
    close(healedOn('dps'), HEAL)
  })

  it('nothing before the Ultimate; his own Ultimate on 3 enemies heals him 3 times', () => {
    const { ult, ally, healedOn } = setup({ enemies: 3 })
    ally.basic!.use()
    expect(healedOn('dps')).toBe(0)
    ult()
    close(healedOn('g'), 3 * HEAL)
  })

  it('Bottoms Up (B3): Nectar Blitz on a Besotted enemy heals every ally once; locked: only him', () => {
    const on = setup()
    on.ult()
    const before = { g: on.healedOn('g'), dps: on.healedOn('dps') }
    on.act.basic!.use()
    close(on.healedOn('g') - before.g, HEAL)
    close(on.healedOn('dps') - before.dps, HEAL)
    const off = setup({ levels: levelsWith(6, (l) => ({ ...l, majorTraces: [true, true, false] })) })
    off.ult()
    const g0 = off.healedOn('g')
    off.act.basic!.use()
    close(off.healedOn('g') - g0, HEAL)
    expect(off.healedOn('dps')).toBe(0)
  })

  it('Talent Lv10 at E6: 640 / 707.2 of the kernel heal; B1 locked: no Outgoing Healing from Break Effect', () => {
    const lv = setup({ levels: levelsWith(6, (l) => ({ ...l, abilities: { ...l.abilities, talent: 10 } })) })
    lv.ult()
    lv.ally.basic!.use()
    close(lv.healedOn('dps'), 640 * 1.5)
    const b1 = setup({ levels: levelsWith(6, (l) => ({ ...l, majorTraces: [false, true, true] })) })
    b1.ult()
    b1.ally.basic!.use()
    close(b1.healedOn('dps'), 707.2)
    expect(b1.lastG().attacker.characterConditionals!.breakEffectToOhbBoost).toBe(false)
  })

  it('downed: Besotted is gone and nobody is healed', () => {
    const { battle, ult, ally, healedOn } = setup()
    ult()
    battle.party.knockDown('g')
    ally.basic!.use()
    expect(healedOn('dps')).toBe(0)
  })
})

// ---------------------------------------------------------------- Skill

describe('Gallagher: Skill', () => {
  it('heals the target for 1768 x 1.5 = 2652 (E6), -1 Skill Point, +30 energy; E2 buff on the target for 2 turns', () => {
    const { battle, act, healedOn, g } = setup()
    battle.party.consumeHp('dps', 9000)
    act.skill!.use('dps')
    close(healedOn('dps'), 2652)
    expect(battle.skillPoints).toBe(2)
    expect(battle.party.get('g').energy).toBe(30)
    expect(battle.timeline.modifiers.get('dps', E2_RES_MODIFIER)!.turnsLeft).toBe(2)
    expect(g().teammateState(battle.member('dps'), battle.primary).characterConditionals!.e2ResBuff).toBe(true)
    expect(g().attackerState(battle.primary).characterConditionals!.e2ResBuff).toBe(false)
  })

  it('E1: no E2 buff; Skill Lv10 at E3 heals 1600 / 1768 of the kernel heal', () => {
    const e1 = setup({ eidolon: 1 })
    e1.act.skill!.use('dps')
    expect(e1.battle.timeline.modifiers.has('dps', E2_RES_MODIFIER)).toBe(false)
    const lv = setup({ eidolon: 3, levels: levelsWith(3, (l) => ({ ...l, abilities: { ...l.abilities, skill: 10 } })) })
    lv.battle.party.consumeHp('dps', 9000)
    lv.act.skill!.use('dps')
    close(lv.healedOn('dps'), 1600 * 1.5)
  })

  it('E2 dispels the target before the heal (RankConfig 130102 [1], DispelStatus LastAdded; framework review GA #6); none at E1', () => {
    const run = (eidolon: number) => {
      const { battle, act } = setup({ eidolon })
      const order: string[] = []
      const remove = battle.removeEnemyCrowdControl.bind(battle)
      battle.removeEnemyCrowdControl = (ally) => { order.push(`dispel ${ally}`); return remove(ally) }
      battle.timeline.bus.on('healed', (h) => order.push(`heal ${h.unit}`))
      battle.party.consumeHp('dps', 9000)
      act.skill!.use('dps')
      return order
    }
    expect(run(2)).toEqual(['dispel dps', 'heal dps'])
    expect(run(1)).toEqual(['heal dps'])
  })

  it('without a target: the ally with the lowest HP share (GA-T)', () => {
    const { battle, act, healedOn, read } = setup()
    battle.party.consumeHp('g', 2000) // 60%
    battle.party.consumeHp('dps', 3000) // 70%
    close(read('lowest_ally_hp_share') as number, 0.6)
    act.skill!.use()
    expect(healedOn('g')).toBeGreaterThan(0)
    expect(healedOn('dps')).toBe(0)
  })
})

// ---------------------------------------------------------------- levels of the multiples, eidolons, Technique

describe('Gallagher: levels, E1, E6, Technique', () => {
  it('Basic ATK Lv5 (E6): 90% / 110%; Nectar Blitz Lv5: 225% / 275%; Ultimate Lv8: 131.25% / 165%', () => {
    const levels = levelsWith(6, (l) => ({ ...l, abilities: { ...l.abilities, basic: 5, ult: 8 } }))
    const { act, ult, dealt } = setup({ levels })
    act.basic!.use()
    close(dealt[0]!.damage, 90)
    dealt.length = 0
    ult()
    close(dealt.filter((d) => d.ability === 'ULT')[0]!.damage, 131.25)
    dealt.length = 0
    act.basic!.use()
    close(dealt.filter((d) => d.ability === 'BASIC')[0]!.damage, 2.25 * 120)
  })

  it('E1: +20 energy at battle start and e1ResBuff; E0: neither', () => {
    const e1 = setup({ eidolon: 1 })
    e1.g().onBattleStart!({ techniques: false })
    expect(e1.battle.party.get('g').energy).toBe(20)
    expect(e1.g().attackerState(e1.battle.primary).characterConditionals!.e1ResBuff).toBe(true)
    const e0 = setup({ eidolon: 0 })
    e0.g().onBattleStart!({ techniques: false })
    expect(e0.battle.party.get('g').energy).toBe(0)
    expect(e0.g().attackerState(e0.battle.primary).characterConditionals!.e1ResBuff).toBe(false)
  })

  it('E1\'s 20 energy is scaled by Energy Regeneration Rate (`ModifySPNew AddValue`; framework review GA #18): 20 x 1.194 = 23.88', () => {
    const t = setup({ eidolon: 1, energyRegen: 0.194 })
    t.g().onBattleStart!({ techniques: false })
    close(t.battle.party.get('g').energy, 23.88)
  })

  it('e6BeBuff only from E6', () => {
    expect(setup({ eidolon: 5 }).g().attackerState('x').characterConditionals!.e6BeBuff).toBe(false)
    expect(setup({ eidolon: 6 }).g().attackerState('x').characterConditionals!.e6BeBuff).toBe(true)
  })

  it('Technique: at battle entry Besotted (2 turns) on every enemy and 50% ATK to each, no toughness, before any turn', () => {
    const { battle, dealt, actions } = setup({ enemies: 3, techniques: true, cycles: 1 })
    const firstTurn: number[] = []
    let besottedAtFirstTurn = -1
    battle.timeline.bus.on('turnStart', () => {
      if (firstTurn.length === 0) {
        firstTurn.push(dealt.length)
        besottedAtFirstTurn = battle.enemies.ids.filter((e) => battle.presence(e, BESOTTED_MODIFIER) === 1).length
      }
    })
    const toughness = battle.enemies.ids.map((e) => battle.enemies.toughness(e))
    battle.run()
    const technique = dealt.slice(0, firstTurn[0])
    // Fake BASIC: 100 per 100% ATK; 50% to each of the 3 enemies.
    expect(technique.map((d) => [d.attacker, d.ability])).toEqual([['g', 'BASIC'], ['g', 'BASIC'], ['g', 'BASIC']])
    for (const d of technique) close(d.damage, 50)
    expect(besottedAtFirstTurn).toBe(3)
    expect(actions.length).toBeGreaterThan(0)
    expect(toughness).toEqual([480, 480, 480])
  })

  it('Technique off: no hit, no Besotted', () => {
    const { battle, dealt } = setup({ techniques: false, cycles: 1 })
    let first = -1
    battle.timeline.bus.on('turnStart', () => {
      if (first < 0) first = dealt.length
    })
    battle.run()
    expect(first).toBe(0)
  })
})

// ---------------------------------------------------------------- quantities

describe('Gallagher: policy quantities', () => {
  it('besotted_count and besotted_turns', () => {
    const { battle, ult, read } = setup({ eidolon: 0, enemies: 3 })
    expect([read('besotted_count'), read('besotted_turns')]).toEqual([0, 0])
    ult()
    battle.timeline.modifiers.remove(battle.enemies.ids[2]!, BESOTTED_MODIFIER)
    expect([read('besotted_count'), read('besotted_turns')]).toEqual([2, 2])
  })
})

// ---------------------------------------------------------------- What Is Real?

describe('What Is Real? (21035)', () => {
  it('S1: after a Basic ATK the wearer heals (2% x 5000 + 800) x 1.5 = 1350; not after a Skill', () => {
    const { battle, act, heals } = setup({ lightCone: true })
    battle.party.consumeHp('g', 4000)
    act.basic!.use()
    const own = () => heals.filter((h) => h.unit === 'g' && h.source === 'g').reduce((n, h) => n + h.amount + h.overheal, 0)
    close(own(), 1350)
    act.skill!.use('dps')
    close(own(), 1350)
  })

  it('S5: 4% x 5000 + 800 = 1000, x 1.5; Nectar Blitz is a Basic ATK too', () => {
    const { battle, act, ult, heals } = setup({ lightCone: true, superimposition: 5, enemies: 1 })
    battle.party.setEnergy('g', 110)
    ult()
    battle.timeline.modifiers.remove(battle.primary, BESOTTED_MODIFIER) // keep the Talent's heals out of it
    battle.party.consumeHp('g', 4000)
    const before = heals.length
    act.basic!.use()
    const lc = heals.slice(before).filter((h) => h.unit === 'g')
    expect(lc).toHaveLength(1)
    close(lc[0]!.amount + lc[0]!.overheal, 1000 * 1.5)
  })
})

describe('in-game hits (HitPart.hitSplit, from the ability data; the Monte Carlo crit draw only)', () => {
  it('Basic ATK 0.5 / 0.5; Nectar Blitz 0.25 / 0.15 / 0.6; the Ultimate one hit', () => {
    const { battle, act, ult } = setup()
    const splits: unknown[] = []
    battle.timeline.bus.on('attackResolved', (a) => { if (a.attacker === 'g') splits.push(a.parts.map((p) => p.hitSplit)) })
    act.basic!.use()
    ult()
    act.basic!.use()
    expect(splits).toEqual([[[0.5, 0.5]], [undefined], [[0.25, 0.15, 0.6]]])
  })
})
