import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Rule } from '../scenario/types'
import { Archer } from './archer'
import type { Kit } from './kit'
import { POISE_MODIFIER, RinTohsaka, TALENT_CD_MODIFIER, VULNERABILITY_MODIFIER, rinScalings } from './rinTohsaka'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/**
 * 1,000 per 100% of the multiple for every hit (so damage = 1,000 x the multiple the kit asks), with Fribbels' own multiples: Rin's
 * Skill is 180%, or 90% + 90% x skillBounces / enemies when enhanced; UNIQUE exists only with the partner in the team.
 */
function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const c = request.attacker.characterConditionals ?? {}
      const team = request.teammates.map((t) => t.characterId)
      const count = request.enemy?.count ?? 1
      const hit = (scaling: number) => [{ damage: 1000 * scaling, scaling }]
      if (request.attacker.characterId === '1508') {
        const skill = c.enhancedSkill === true ? 0.9 + (0.9 * Number(c.skillBounces ?? 0)) / count : 1.8
        return fakeResult({ BASIC: hit(1), SKILL: hit(skill), ULT: hit(6), UNIQUE: team.includes('1015') ? hit(3) : [], BREAK: [{ damage: 0 }] })
      }
      if (request.attacker.characterId === '1015') {
        return fakeResult({ BASIC: hit(1), SKILL: hit(3.6), ULT: hit(10), FUA: hit(2), UNIQUE: team.includes('1508') ? hit(3) : [], BREAK: [{ damage: 0 }] })
      }
      return fakeResult({ BASIC: hit(1), BREAK: [{ damage: 0 }] })
    },
  }
}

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
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () => {
            battle.gainSkillPoints(1)
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
          }),
      },
      skill: { kind: 'skill', canUse: () => true, use: () => battle.performAction(self.key, 'skill', 'skill', () => battle.spendSkillPoints(1)) },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const member = (key: string, kit: Kit, characterId: string, eidolon: number, baseSpd: number): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd },
  kernel: { unit: { characterId, lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
})

interface Options {
  eidolon?: number
  archer?: boolean
  archerEidolon?: number
  ally?: boolean
  enemies?: number
  policy?: Rule[]
  energy?: number
  techniques?: boolean
  rinSpd?: number
  setup?: Partial<BattleSetup>
}

function setup(o: Options = {}) {
  const requests: DamageRequest[] = []
  const members = [
    ...(o.archer ? [member('archer', Archer, '1015', o.archerEidolon ?? 0, 100)] : []),
    member('rin', RinTohsaka, '1508', o.eidolon ?? 0, o.rinSpd ?? 50),
    ...(o.ally ? [member('ally', Ally, 'ally', 0, 40)] : []),
  ]
  const battle = new Battle({
    members,
    policy: o.policy ?? members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
    profile,
    enemyCount: o.enemies ?? 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: o.energy ?? 0, skillPoints: 3, techniques: o.techniques ?? false },
    kernel: makeKernel(requests),
    ...o.setup,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const q = (name: string) => battle.member('rin').instance.quantities![name]!()
  const use = (who: string, action: string) => battle.member(who).instance.actions[action]!.use()
  const start = () => {
    for (const m of battle.members) m.instance.onBattleStart?.({ techniques: o.techniques ?? false })
  }
  const rinRequests = () => requests.filter((r) => r.attacker.characterId === '1508')
  return { battle, dealt, requests, q, use, start, rinRequests }
}
type Setup = ReturnType<typeof setup>
const total = (t: Setup, attacker: string, ability: string) => t.dealt.filter((d) => d.attacker === attacker && d.ability === ability).reduce((n, d) => n + d.damage, 0)
const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 6)

describe('scalings by eidolon', () => {
  it('E0 text values; Skill and Basic ATK from E3, Ultimate and Talent from E5', () => {
    expect(rinScalings(0)).toMatchObject({ basic: 1, skill: 1.8, enhancedAoe: 0.9, enhancedBounce: 0.9, ult: 6, ultOther: 2, ultVulnerability: 0.2, joint: 3, talentCritDmg: 0.7 })
    expect(rinScalings(3)).toMatchObject({ basic: 1.1, skill: 1.98, enhancedAoe: 0.99, enhancedBounce: 0.99, ult: 6, joint: 3 })
    expect(rinScalings(5)).toMatchObject({ ult: 6.6, ultOther: 2.2, ultVulnerability: 0.22, joint: 3.3, talentCritDmg: 0.77 })
  })
})

describe('start of battle', () => {
  it('Elegant Conduct raises the cap by 2 (with Archer, 9)', () => {
    expect(setup().battle.skillPointCap).toBe(7)
    expect(setup({ archer: true }).battle.skillPointCap).toBe(9)
  })

  it('20 Gem Energy, 30 with the Technique; Ladylike Poise SPD +20% for 3 of her turns', () => {
    const t = setup()
    t.start()
    expect(t.q('gem_energy')).toBe(20)
    const m = t.battle.timeline.modifiers.get('rin', POISE_MODIFIER)!
    expect(m.spdPct).toBe(0.2)
    expect(m.duration).toMatchObject({ turns: 3, tick: 'turnEnd' })
    const u = setup({ techniques: true })
    u.start()
    expect(u.q('gem_energy')).toBe(30)
  })
})

describe('Basic ATK and Skill', () => {
  it('Basic ATK: +1 Skill Point (and 1 Gem through the Talent), +20 energy, 100%', () => {
    const t = setup()
    t.use('rin', 'basic')
    expect(t.battle.skillPoints).toBe(4)
    expect(t.q('gem_energy')).toBe(1)
    expect(t.battle.party.get('rin').energy).toBe(20)
    near(total(t, 'rin', 'BASIC'), 1000)
  })

  it('below 15 Gem and 7 Skill Points the Skill is the plain one: -1 Skill Point, +30 energy, 180%, toughness 60', () => {
    const t = setup()
    expect(t.q('skill_enhanced')).toBe(false)
    const before = t.battle.enemies.toughness(t.battle.primary)
    t.use('rin', 'skill')
    expect(t.battle.skillPoints).toBe(2)
    expect(t.battle.party.get('rin').energy).toBe(30)
    near(total(t, 'rin', 'SKILL'), 1800)
    expect(before - t.battle.enemies.toughness(t.battle.primary)).toBe(60)
    expect(t.rinRequests().at(-1)!.attacker.characterConditionals).toMatchObject({ enhancedSkill: false, skillBounces: 0 })
  })

  it('the plain Skill needs a Skill Point; the Enhanced Skill does not', () => {
    const t = setup()
    t.battle.spendSkillPoints(3)
    expect(t.battle.member('rin').instance.actions.skill!.canUse()).toBe(false)
    t.start() // 20 Gem: enhanced
    expect(t.battle.member('rin').instance.actions.skill!.canUse()).toBe(true)
  })

  it('7 Skill Points also enhance it, with no Gem', () => {
    const t = setup()
    t.battle.gainSkillPoints(4)
    // The 4 recovered gave 4 Gem; still below 15.
    expect(t.q('gem_energy')).toBe(4)
    expect(t.q('skill_enhanced')).toBe(true)
  })
})

describe('Enhanced Skill (Second Magic Experiment)', () => {
  it('7 SP and 24 Gem: consumes 5 SP (2 + 1 Gem per point: 39), 13 bounces (39 Gem), none left; 90% AoE + 13 x 90%', () => {
    const t = setup()
    t.start()
    t.battle.gainSkillPoints(4) // 3 -> 7, +4 Gem: 24
    expect(t.q('gem_energy')).toBe(24)
    const before = t.battle.enemies.toughness(t.battle.primary)
    t.use('rin', 'skill')
    // 24 + 5 x 3 = 39 -> 13 bounces, 0 left.
    expect(t.battle.skillPoints).toBe(2)
    expect(t.q('gem_energy')).toBe(0)
    near(total(t, 'rin', 'SKILL'), 1000 * (0.9 + 13 * 0.9))
    expect(t.rinRequests().at(-1)!.attacker.characterConditionals).toMatchObject({ enhancedSkill: true, skillBounces: 13, enhancedSkillSpConsumed: 5 })
    expect(before - t.battle.enemies.toughness(t.battle.primary)).toBeCloseTo(60 + 13 * 6, 9)
    expect(t.battle.party.get('rin').energy).toBe(30)
  })

  it('with 2 or fewer Skill Points it consumes none and spends what Gem it has (21 -> 7 bounces, none left)', () => {
    const t = setup()
    t.start()
    t.battle.spendSkillPoints(1) // 3 -> 2: +1 Gem = 21
    t.use('rin', 'skill')
    expect(t.battle.skillPoints).toBe(2)
    expect(t.q('gem_energy')).toBe(0)
    near(total(t, 'rin', 'SKILL'), 1000 * (0.9 + 7 * 0.9))
  })

  it('on 3 enemies the AoE hits each at 90% and the bounces are split evenly', () => {
    const t = setup({ enemies: 3 })
    t.start() // 20 Gem: 6 bounces, 2 left
    t.battle.spendSkillPoints(1) // 21 Gem: 7 bounces
    t.use('rin', 'skill')
    near(total(t, 'rin', 'SKILL'), 1000 * (3 * 0.9 + 7 * 0.9))
    for (const id of t.battle.enemies.ids) near(t.dealt.filter((d) => d.enemy === id && d.ability === 'SKILL')[0]!.damage, 1000 * (0.9 + 7 * 0.9 / 3))
  })

  it('at most 33 bounces', () => {
    const t = setup()
    t.start()
    t.battle.gainSkillPoints(100, 'x') // to 7: +4 Gem = 24
    for (let i = 0; i < 80; i++) t.battle.gainSkillPoints(1, 'x') // at the cap: nothing
    expect(t.q('gem_energy')).toBe(24)
    // Four rounds of -5 / +5: +40 Gem = 64; the Skill then consumes 5 more (x3): 79 -> 26 bounces, 1 left.
    for (let i = 0; i < 4; i++) {
      t.battle.spendSkillPoints(5, 'x')
      t.battle.gainSkillPoints(5, 'x')
    }
    expect(t.q('gem_energy')).toBe(64)
    t.use('rin', 'skill')
    expect(t.rinRequests().at(-1)!.attacker.characterConditionals?.skillBounces).toBe(26)
    expect(t.q('gem_energy')).toBe(1)
    // 110 more Gem (and SP back at 2): 111 -> 37, capped at 33 bounces, 12 left.
    for (let i = 0; i < 11; i++) {
      t.battle.gainSkillPoints(5, 'x')
      t.battle.spendSkillPoints(5, 'x')
    }
    t.use('rin', 'skill')
    expect(t.rinRequests().at(-1)!.attacker.characterConditionals?.skillBounces).toBe(33)
    expect(t.q('gem_energy')).toBe(12)
  })

  it('Ladylike Poise is renewed after it', () => {
    const t = setup()
    t.start()
    const first = t.battle.timeline.modifiers.get('rin', POISE_MODIFIER)!
    t.use('rin', 'skill')
    expect(t.battle.timeline.modifiers.get('rin', POISE_MODIFIER)).not.toBe(first)
  })
})

describe('Gem Magecraft: CRIT DMG to the ally who consumes or recovers Skill Points', () => {
  it("+70% for 2 of that ally's turns, to `by`; 1 Gem per point either way", () => {
    const t = setup({ ally: true })
    t.use('ally', 'basic')
    const m = t.battle.timeline.modifiers.get('ally', TALENT_CD_MODIFIER)!
    expect(m.duration).toMatchObject({ turns: 2, tick: 'turnEnd', clock: 'ally' })
    expect(t.battle.timeline.modifiers.has('rin', TALENT_CD_MODIFIER)).toBe(false)
    t.use('ally', 'skill')
    expect(t.q('gem_energy')).toBe(2)
    // The ally's next hit carries the switch from Rin's teammate entry.
    t.use('ally', 'basic')
    const mate = t.requests.filter((r) => r.attacker.characterId === 'ally').at(-1)!.teammates.find((m) => m.characterId === '1508')!
    expect(mate.characterConditionals).toMatchObject({ talentCdBuff: true, elegantConduct: true, ultDmgTakenDebuff: false, e2Buffs: false })
  })

  it('a gain at the cap changes nothing: no buff, no Gem', () => {
    const t = setup({ ally: true })
    t.battle.gainSkillPoints(4, 'x')
    const gem = t.q('gem_energy')
    t.battle.gainSkillPoints(1, 'ally')
    expect(t.q('gem_energy')).toBe(gem)
    expect(t.battle.timeline.modifiers.has('ally', TALENT_CD_MODIFIER)).toBe(false)
  })

  it('her own Skill Points give her the buff; it stacks twice on her only from E4', () => {
    for (const [e, stacks] of [[0, 1], [4, 2]] as const) {
      const t = setup({ eidolon: e })
      t.use('rin', 'basic')
      t.use('rin', 'basic')
      expect(t.battle.timeline.modifiers.get('rin', TALENT_CD_MODIFIER)!.stacks).toBe(stacks)
      t.use('rin', 'basic')
      expect(t.rinRequests().at(-1)!.attacker.characterConditionals).toMatchObject({ talentCdBuff: true, e4TalentCdStacks: e >= 4 })
    }
  })

  it("no buff and no Gem when Rin is downed", () => {
    const t = setup({ ally: true })
    t.battle.party.takeDamage('rin', 1e12, 'enemy1')
    t.use('ally', 'basic')
    expect(t.q('gem_energy')).toBe(0)
  })
})

describe('Ultimate', () => {
  it('+1 Skill Point and the 20% vulnerability on every enemy before the hit; 600% primary, 200% the others; +12 Gem', () => {
    const t = setup({ enemies: 3, energy: 1 })
    const before = t.battle.enemies.ids.map((id) => t.battle.enemies.toughness(id))
    t.use('rin', 'ultimate')
    expect(t.battle.skillPoints).toBe(4)
    expect(t.battle.party.get('rin').energy).toBe(5)
    for (const id of t.battle.enemies.ids) {
      const m = t.battle.timeline.modifiers.get(id, VULNERABILITY_MODIFIER)!
      expect(m.debuff).toBe(true)
      expect(m.duration).toMatchObject({ turns: 3, tick: 'turnEnd', clock: id })
    }
    const byEnemy = t.battle.enemies.ids.map((id) => t.dealt.find((d) => d.enemy === id && d.ability === 'ULT')!.damage)
    expect(byEnemy).toEqual([2000, 6000, 2000])
    expect(t.battle.enemies.ids.map((id, i) => before[i]! - t.battle.enemies.toughness(id))).toEqual([60, 90, 60])
    expect(t.rinRequests().every((r) => r.attacker.characterConditionals?.ultDmgTakenDebuff === true)).toBe(true)
    // 12 from Inbound Prosperity, 1 from the Skill Point.
    expect(t.q('gem_energy')).toBe(13)
  })

  it('registers its DMG taken for hits no character makes: 20% (22% at E5) on each enemy that has the debuff', () => {
    const t = setup({ enemies: 2, energy: 1 })
    const [a, b] = t.battle.enemies.ids
    expect(t.battle.enemyDebuffs(a!).vulnerability).toBe(0)
    t.use('rin', 'ultimate')
    expect(t.battle.enemyDebuffs(a!)).toEqual({ vulnerability: 0.2, defReduction: 0, resReduction: 0 })
    t.battle.timeline.modifiers.remove(b!, VULNERABILITY_MODIFIER)
    expect(t.battle.enemyDebuffs(b!).vulnerability).toBe(0)
    const e5 = setup({ eidolon: 5, energy: 1 })
    e5.use('rin', 'ultimate')
    expect(e5.battle.enemyDebuffs(e5.battle.primary).vulnerability).toBe(0.22)
  })

  it('E6: 24 Gem more and an extra turn', () => {
    const t = setup({ eidolon: 6, energy: 1 })
    t.use('rin', 'ultimate')
    expect(t.q('gem_energy')).toBe(37)
    expect(t.battle.timeline.pendingExtraTurns()).toEqual(['rin'])
  })
})

describe('Freeform Tohsaka Style: the Joint ATK with Archer', () => {
  it("after Archer's Skill leaves 3 or fewer Skill Points: her 300% and his 300% on every enemy, +4 Skill Points, +10 energy", () => {
    const t = setup({ archer: true, enemies: 3 })
    t.start()
    t.battle.gainSkillPoints(2, 'x') // 5
    t.use('archer', 'skill') // 5 -> 3: triggers
    near(total(t, 'rin', 'UNIQUE'), 3 * 3000)
    near(total(t, 'archer', 'UNIQUE'), 3 * 3000)
    // +4, then Archer's talent follow-up (Rin attacked, he has 1 Charge) +1.
    expect(t.battle.skillPoints).toBe(8)
    expect(t.battle.party.get('rin').energy).toBe(10)
    expect(t.q('joint_ready')).toBe(false)
    const r = t.battle.run().actions
    expect(r.filter((a) => a.action === 'joint_follow_up')[0]).toMatchObject({ actor: 'rin', kind: 'followUp' })
  })

  it('not while there are more than 3 Skill Points, and only once until her turn ends', () => {
    const t = setup({ archer: true })
    t.battle.gainSkillPoints(4, 'x') // 7
    t.use('archer', 'skill') // 5: no
    expect(total(t, 'rin', 'UNIQUE')).toBe(0)
    t.use('archer', 'skill') // 3: yes, +4 -> 7
    t.use('archer', 'skill') // 5
    t.use('archer', 'skill') // 3: not again
    expect(total(t, 'rin', 'UNIQUE')).toBe(3000)
  })

  it("resets when Rin's turn ends", () => {
    const t = setup({ archer: true, policy: [{ unit: 'archer', use: 'basic', when: [] }, { unit: 'rin', use: 'basic', when: [] }], rinSpd: 150 })
    t.use('archer', 'skill') // 3 -> 1: Joint
    expect(t.q('joint_ready')).toBe(false)
    t.battle.run()
    expect(t.q('joint_ready')).toBe(true)
  })

  it("reads the Skill Points right after Archer's Skill cost, before his E1 +2 (in game: 5 -> 3 -> 5 triggers it, ledger row 19)", () => {
    const t = setup({ archer: true, archerEidolon: 1, policy: [{ unit: 'archer', use: 'skill', when: [] }, { unit: 'rin', use: 'basic', when: [] }] })
    t.battle.gainSkillPoints(6, 'x') // 9
    const seen: number[] = []
    t.battle.timeline.bus.on('skillPointsChanged', (c) => seen.push(c.after))
    const order = t.battle.run().actions.map((a) => a.action)
    // 9 -> 7 -> 5 -> 3 (cost of the 3rd), E1 -> 5, then the Joint (+4 -> 9): right after the 3rd Skill.
    expect(seen.slice(0, 5)).toEqual([7, 5, 3, 5, 9])
    const skills = order.flatMap((x, i) => (x === 'skill' ? [i] : []))
    expect(order.indexOf('joint_follow_up')).toBe(skills[2]! + 1)
  })

  it("after the 5th Skill of a Circuit Connection, whatever the Skill Points (Archer's own turn)", () => {
    const t = setup({ archer: true, policy: [{ unit: 'archer', use: 'skill', when: [] }, { unit: 'rin', use: 'basic', when: [] }] })
    t.battle.gainSkillPoints(6, 'x') // 9
    // Keep the Skill Points high: +2 after each of his Skills, so the "3 or fewer" branch never fires.
    t.battle.timeline.bus.on('actionUsed', (a) => a.actor === 'archer' && a.action === 'skill' && t.battle.gainSkillPoints(2, 'x'), { priority: 10 })
    const r = t.battle.run()
    const order = r.actions.map((a) => a.action)
    expect(order.filter((x) => x === 'skill')).toHaveLength(5)
    expect(order.indexOf('joint_follow_up')).toBe(order.lastIndexOf('skill') + 1)
  })

  it('no Joint ATK without Archer, and no UNIQUE hit is asked for', () => {
    const t = setup({ ally: true })
    t.use('ally', 'skill')
    expect(total(t, 'rin', 'UNIQUE')).toBe(0)
  })
})

describe('E1: Shadow Gem', () => {
  it('an Enhanced Skill consuming 30+ Gem gives as much Shadow Gem; the next Skill spends it, no Skill Points, no Gem', () => {
    const t = setup({ eidolon: 1 })
    t.start()
    t.battle.gainSkillPoints(4, 'x') // 7, Gem 24
    t.use('rin', 'skill') // 39 Gem: 13 bounces, 39 consumed -> 39 Shadow
    expect(t.q('shadow_gem')).toBe(39)
    t.battle.gainSkillPoints(3, 'x') // 5, Gem 3
    t.use('rin', 'skill')
    expect(t.battle.skillPoints).toBe(5)
    expect(t.q('gem_energy')).toBe(3)
    expect(t.q('shadow_gem')).toBe(0)
    expect(t.rinRequests().at(-1)!.attacker.characterConditionals).toMatchObject({ enhancedSkill: true, skillBounces: 13, enhancedSkillSpConsumed: 0 })
  })

  it('below 30 consumed, or at E0, no Shadow Gem', () => {
    const t = setup({ eidolon: 1 })
    t.start() // 20 Gem: 6 bounces, 18 consumed
    t.use('rin', 'skill')
    expect(t.q('shadow_gem')).toBe(0)
    const u = setup()
    u.start()
    u.battle.gainSkillPoints(4, 'x')
    u.use('rin', 'skill')
    expect(u.q('shadow_gem')).toBe(0)
  })
})

describe('switches', () => {
  it('E2: e2Buffs on her hits and on teammates while she is up; E6: e6ResPen', () => {
    const t = setup({ eidolon: 6, ally: true })
    t.use('rin', 'basic')
    expect(t.rinRequests().at(-1)!.attacker.characterConditionals).toMatchObject({ e2Buffs: true, e6ResPen: true, elegantConduct: true })
    t.use('ally', 'basic')
    const mate = () => t.requests.filter((r) => r.attacker.characterId === 'ally').at(-1)!.teammates.find((m) => m.characterId === '1508')!
    expect(mate().characterConditionals?.e2Buffs).toBe(true)
    t.battle.party.takeDamage('rin', 1e12, 'enemy1')
    t.use('ally', 'basic')
    expect(mate().characterConditionals?.e2Buffs).toBe(false)
  })

  it('ladylikePoise follows the modifier', () => {
    const t = setup()
    t.use('rin', 'basic')
    expect(t.rinRequests().at(-1)!.attacker.characterConditionals?.ladylikePoise).toBe(false)
    t.start()
    t.use('rin', 'basic')
    expect(t.rinRequests().at(-1)!.attacker.characterConditionals?.ladylikePoise).toBe(true)
  })
})
