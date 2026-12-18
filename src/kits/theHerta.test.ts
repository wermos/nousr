import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, HitPart, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Path } from '../battle/party'
import type { Rule } from '../scenario/types'
import type { Kit } from './kit'
import { E4_MODIFIER, makeTheHerta, TECHNIQUE_MODIFIER, TheHerta, theHertaScalings, theHertaUltMultiple, ULT_ATK_MODIFIER } from './theHerta'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** Damage per 100% of a hit: Basic 1,000; Skill 2,000 (x1.5 when the +50% Skill DMG switch is on); Ultimate 3,000. */
function fakeKernel() {
  const requests: DamageRequest[] = []
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(request)
      if (request.attacker.characterId !== '1401') return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], ULT: [{ damage: 1000, scaling: 1 }] })
      const c = request.attacker.characterConditionals ?? {}
      const boost = c.enhancedSkill === true && (c.interpretationStacks as number) >= 42
      return fakeResult({
        BASIC: [{ damage: 1000, scaling: 1 }],
        SKILL: [{ damage: boost ? 3000 : 2000, scaling: 1 }],
        ULT: [{ damage: 3000, scaling: 1 }],
      })
    },
  }
  return { kernel, requests }
}

type Mode = 'single' | 'aoe' | 'bounce3' | 'edge1' | 'extra'

/** A made-up ally of a given path. Its Basic ATK hits as `mode.m` says (a single hit on the primary by default). */
const ally = (path: Path, mode: { m: Mode }): Kit => ({
  characterId: 'helper',
  path,
  element: 'Ice',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () => {
            battle.gainSkillPoints(1)
            const part: HitPart =
              mode.m === 'aoe'
                ? { shape: 'aoe', scaling: 1, hit: 0 }
                : mode.m === 'bounce3'
                  ? { shape: 'bounce', scaling: 1, hits: 3, hit: 0 }
                  : mode.m === 'edge1'
                    ? { shape: 'single', scaling: 1, hit: 0, target: 'enemy1' }
                    : { shape: 'single', scaling: 1, hit: 0 }
            // 'extra': a normal hit on the primary plus Additional DMG on enemy1 (not an attack).
            const parts: HitPart[] = mode.m === 'extra' ? [part, { shape: 'single', scaling: 1, hit: 0, target: 'enemy1', additional: true }] : [part]
            battle.attack({ attacker: self.key, ability: 'BASIC', parts })
          }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const hertaMember = (eidolon: number, energyRegen = 0): MemberSetup => ({
  key: 'herta',
  kit: TheHerta,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100, energyRegen },
  kernel: { unit: { characterId: '1401', lightConeId: 'none', eidolon, superimposition: 1 }, build: noBuild },
})
const helperMember = (key: string, path: Path, mode: { m: Mode }, baseSpd = 160): MemberSetup => ({
  key,
  kit: ally(path, mode),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd },
  kernel: { unit: { characterId: 'helper', lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: noBuild },
})

const rule = (unit: string, use: string, when: Rule['when'] = []): Rule => ({ unit, use, when })

interface SetupOptions extends Partial<BattleSetup> {
  eidolon?: number
  energyRegen?: number
  helpers?: MemberSetup[]
  /** Run `onBattleStart` (the battle does it in `run()`). Default true. */
  start?: BattleSetup['start']
}

function setup(o: SetupOptions = {}) {
  const { kernel, requests } = fakeKernel()
  const { eidolon = 0, energyRegen = 0, helpers = [], ...rest } = o
  const battle = new Battle({
    members: [hertaMember(eidolon, energyRegen), ...helpers],
    policy: [rule('herta', 'basic')],
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    ...rest,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const parts: HitPart[][] = []
  battle.timeline.bus.on('attackResolved', (a) => {
    if (a.attacker === 'herta') parts.push([...a.parts])
  })
  const gains: number[] = []
  battle.timeline.bus.on('energyGained', (g) => {
    if (g.unit === 'herta') gains.push(g.amount)
  })
  const herta = battle.member('herta').instance
  const q = (name: string) => herta.quantities![name]!() as number | boolean
  const act = (name: string, who = 'herta') => battle.member(who).instance.actions[name]!.use()
  /** What one enemy took from one ability of hers, summed over the attack calls. */
  const took = (enemy: string, ability: string) =>
    dealt.filter((d) => d.attacker === 'herta' && d.enemy === enemy && d.ability === ability).reduce((s, d) => s + d.damage, 0)
  const start = (techniques = false) => herta.onBattleStart!({ techniques })
  /** The toughness each enemy lost to the parts of the attacks so far (kit text units). */
  const toughnessOf = (enemy: string) =>
    parts.flat().reduce((sum, p) => {
      if (p.shape === 'single' && (p.target ?? battle.primary) === enemy) return sum + (p.toughness ?? 0)
      if (p.shape === 'aoe') return sum + (p.toughness ?? 0)
      return sum
    }, 0)
  return { battle, requests, dealt, parts, gains, q, act, took, start, toughnessOf, herta }
}

const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 6)
const stacksOf = (s: ReturnType<typeof setup>, n: number) => Array.from({ length: n }, (_, i) => s.q(`interpretation_${i + 1}`) as number)

describe('numbers by eidolon', () => {
  it('uses the kit text: Lv10 values, Skill/Talent Lv12 at E3, Ultimate/Basic Lv12 at E5', () => {
    expect(theHertaScalings(0)).toEqual({ basic: 1.0, skill: 0.7, enhanced: 0.8, enhancedAoe: 0.4, stackPrimary: 0.08, stackOther: 0.04, ult: 2.0, ultAtk: 0.8 })
    const e3 = theHertaScalings(3)
    expect([e3.skill, e3.enhanced, e3.enhancedAoe, e3.stackPrimary, e3.stackOther]).toEqual([0.77, 0.88, 0.44, 0.088, 0.044])
    expect([e3.basic, e3.ult]).toEqual([1.0, 2.0])
    const e5 = theHertaScalings(5)
    expect([e5.basic, e5.ult, e5.ultAtk]).toEqual([1.1, 2.2, 0.88])
  })

  it('the Ultimate multiple: +1% per Answer, E6 +140% / 250% / 400% for 3+ / 2 / 1 enemies', () => {
    near(theHertaUltMultiple(0, 30, 3), 2.3)
    near(theHertaUltMultiple(5, 99, 1), 2.2 + 0.99)
    near(theHertaUltMultiple(6, 0, 5), 2.2 + 1.4)
    near(theHertaUltMultiple(6, 0, 2), 2.2 + 2.5)
    near(theHertaUltMultiple(6, 10, 1), 2.2 + 0.1 + 4.0)
  })
})

describe('battle start', () => {
  it('1 stack on each enemy and 25 more on the primary; Answer counts them (3 enemies: 3 + 25 = 28)', () => {
    const s = setup()
    s.start()
    expect(stacksOf(s, 3)).toEqual([1, 26, 1])
    expect(s.q('answer')).toBe(28)
    expect(s.q('inspiration')).toBe(0)
  })

  it('5 enemies: the middle one (the third) gets the 25; Answer 5 + 25 = 30', () => {
    const s = setup({ enemyCount: 5 })
    s.start()
    expect(stacksOf(s, 5)).toEqual([1, 1, 26, 1, 1])
    expect(s.q('answer')).toBe(30)
  })

  it('E2 starts with 1 Inspiration; the Technique and E4 only when on', () => {
    const e0 = setup()
    e0.start()
    expect(e0.battle.timeline.modifiers.has('herta', TECHNIQUE_MODIFIER)).toBe(false)
    const e2 = setup({ eidolon: 2 })
    e2.start(true)
    expect(e2.q('inspiration')).toBe(1)
    expect(e2.battle.timeline.modifiers.has('herta', TECHNIQUE_MODIFIER)).toBe(true)
    expect(e2.battle.timeline.modifiers.has('herta', E4_MODIFIER)).toBe(false)
  })

  it('the Technique sends +60% ATK to the kernel as an injected buff, from the first attack', () => {
    const s = setup()
    s.start(true)
    s.act('basic')
    const buff = s.requests.at(-1)!.injectedBuffs
    expect(buff).toEqual([expect.objectContaining({ stat: 'ATK_PERCENT', value: 0.6, target: 'self' })])
    const off = setup()
    off.start(false)
    off.act('basic')
    expect(off.requests.at(-1)!.injectedBuffs ?? []).toEqual([])
  })

  it('the Technique lasts her first 2 turns', () => {
    const s = setup({ start: { energy: 0, skillPoints: 3, techniques: true }, cycles: 3 })
    const seen: boolean[] = []
    s.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'herta') seen.push(s.battle.timeline.modifiers.has('herta', TECHNIQUE_MODIFIER))
    })
    s.battle.run()
    // The listener runs after the action, before the turn ends: up on turns 1 and 2, gone on turn 3.
    expect(seen.slice(0, 3)).toEqual([true, true, false])
  })
})

describe('E4', () => {
  it('+12% SPD to every Erudition character in the team (herself and the other one), not to others', () => {
    const mode = { m: 'single' as Mode }
    const s = setup({ eidolon: 4, helpers: [helperMember('anaxa', 'Erudition', mode), helperMember('other', 'Harmony', mode)] })
    s.start()
    const mods = s.battle.timeline.modifiers
    expect(mods.get('herta', E4_MODIFIER)!.spdPct).toBe(0.12)
    expect(mods.get('anaxa', E4_MODIFIER)!.spdPct).toBe(0.12)
    expect(mods.has('other', E4_MODIFIER)).toBe(false)
    expect(setup({ eidolon: 3 }).battle.timeline.modifiers.has('herta', E4_MODIFIER)).toBe(false)
  })

  it('moves the timeline: 100 base SPD at E4 acts at 112', () => {
    const s = setup({ eidolon: 4, cycles: 1 })
    expect(s.battle.timeline.spd('herta')).toBe(100)
    s.start()
    near(s.battle.timeline.spd('herta'), 112)
  })
})

describe('Basic ATK', () => {
  it('100% on the middle enemy; 110% at E5; +20 energy, +1 Skill Point', () => {
    const s = setup()
    s.start()
    s.act('basic')
    expect(s.took('enemy2', 'BASIC')).toBe(1000)
    expect(s.took('enemy1', 'BASIC')).toBe(0)
    expect(s.battle.skillPoints).toBe(4)
    expect(s.toughnessOf('enemy2')).toBe(30)
    const e5 = setup({ eidolon: 5 })
    e5.start()
    e5.act('basic')
    near(e5.took('enemy2', 'BASIC'), 1100)
  })

  it('her own attack triggers her reactions: 3 fixed energy for the 1 enemy hit; +1 stack (alone), 1 + 3 with a second Erudition', () => {
    const s = setup({ energyRegen: 0.5 })
    s.start()
    s.act('basic')
    // 20 x (1 + 0.5) scaled for the Basic ATK, then 3 x 1 target fixed (not scaled): 30 + 3.
    expect(s.gains).toEqual([30, 3])
    // Alone (1 Erudition): no Message (PointB2_Ally needs 2+ Erudition at battle start). Primary 26 + 1 (Aloofly). Others untouched.
    expect(stacksOf(s, 3)).toEqual([1, 27, 1])
    expect(s.q('answer')).toBe(29)
    // With Anaxa: +1 (Aloofly) + 1 + 2 (Message, she is an Erudition attacker) = 30; energy floor 3 targets: 9.
    const two = setup({ energyRegen: 0.5, helpers: [helperMember('anaxa', 'Erudition', { m: 'single' })] })
    two.start()
    two.act('basic')
    expect(stacksOf(two, 3)).toEqual([1, 30, 1])
    expect(two.gains).toEqual([30, 9])
    expect(two.q('answer')).toBe(32)
  })

  it('another ally attack gives her 3 energy per enemy hit and 1 stack on the primary (1 Erudition: no Message)', () => {
    const mode = { m: 'single' as Mode }
    const s = setup({ helpers: [helperMember('h', 'Harmony', mode)] })
    s.start()
    s.act('basic', 'h')
    // A Harmony ally with her as the only Erudition: +1 Aloofly on the primary.
    expect(stacksOf(s, 3)).toEqual([1, 27, 1])
    expect(s.gains).toEqual([3])
  })
})

describe('Skill (Big Brain Energy)', () => {
  it('3 enemies: 3 hits of 70% on the middle one, 2 on each neighbour; -1 SP; +30 energy, +3 per enemy hit', () => {
    const s = setup()
    s.start()
    s.act('skill')
    // Middle: 3 x 0.7 x 2000 = 4200. Neighbours: 2 x 0.7 x 2000 = 2800.
    near(s.took('enemy2', 'SKILL'), 4200)
    near(s.took('enemy1', 'SKILL'), 2800)
    near(s.took('enemy3', 'SKILL'), 2800)
    expect(s.battle.skillPoints).toBe(2)
    expect(s.gains).toEqual([30, 9])
    // Toughness (text 45/0/30): 3 x 15 on the designated, 2 x 15 on a neighbour.
    expect(s.toughnessOf('enemy2')).toBe(45)
    expect(s.toughnessOf('enemy1')).toBe(30)
    // Stacks: primary 26 + 1 inflicted = 27; after: +1 each (hit); no Message (1 Erudition).
    expect(stacksOf(s, 3)).toEqual([2, 28, 2])
    // Answer: 28 + 1 + 3 Aloofly = 32.
    expect(s.q('answer')).toBe(32)
  })

  it('5 enemies: the pattern widens each repeat: middle 3 hits, its neighbours 2, the outer two 1; 15 energy (5 enemies)', () => {
    const s = setup({ enemyCount: 5, eidolon: 1 })
    s.start()
    s.act('skill')
    const x = 0.7 * 2000
    near(s.took('enemy3', 'SKILL'), 3 * x)
    near(s.took('enemy2', 'SKILL'), 2 * x)
    near(s.took('enemy4', 'SKILL'), 2 * x)
    near(s.took('enemy1', 'SKILL'), x)
    near(s.took('enemy5', 'SKILL'), x)
    expect(s.gains).toEqual([30, 15])
    expect(s.toughnessOf('enemy1')).toBe(15)
  })

  it('1 enemy: three hits on it; the Skill is not Enhanced without Inspiration (no stack bonus, no 40%)', () => {
    const s = setup({ enemyCount: 1 })
    s.start()
    s.act('skill')
    near(s.took('enemy1', 'SKILL'), 3 * 0.7 * 2000)
    expect(s.requests.at(-1)!.attacker.characterConditionals!.enhancedSkill).toBe(false)
  })

  it('needs a Skill Point', () => {
    const s = setup({ start: { energy: 0, skillPoints: 0, techniques: false } })
    expect(s.herta.actions.skill!.canUse()).toBe(false)
  })
})

describe('Ultimate (Told Ya! / Magic Happens)', () => {
  const full = { energy: 1, skillPoints: 3, techniques: false }

  it('220 energy; 200% + 1% per Answer to all; Answer is kept; +1 Inspiration; ATK buff on; acts at once; +5 energy', () => {
    const s = setup({ start: full })
    s.start()
    expect(s.herta.actions.ultimate!.canUse()).toBe(true)
    s.act('ultimate')
    // Answer before the hit: 28, so 2.00 + 0.28 = 2.28 x 3000 = 6840 on each of 3 enemies.
    for (const id of ['enemy1', 'enemy2', 'enemy3']) near(s.took(id, 'ULT'), 6840)
    expect(s.toughnessOf('enemy1')).toBe(60)
    expect(s.q('inspiration')).toBe(1)
    expect(s.q('ult_buff')).toBe(true)
    // Energy: set to 0, +5, then 3 x 3 targets (Aloofly).
    expect(s.battle.party.get('herta').energy).toBe(5 + 9)
    // Answer is not spent: 28 + 3 (Aloofly; alone, no Message) = 31.
    expect(s.q('answer')).toBe(31)
    expect(s.requests.at(-1)!.attacker.characterConditionals!.ultAtkBuff).toBe(true)
    // The next Ultimate reads the new Answer.
    s.battle.party.setEnergy('herta', 220)
    s.act('ultimate')
    near(s.took('enemy1', 'ULT'), 6840 + (2.0 + 0.31) * 3000)
  })

  it('cannot be used below 220 energy', () => {
    const s = setup({ start: { energy: 0.9, skillPoints: 3, techniques: false } })
    expect(s.herta.actions.ultimate!.canUse()).toBe(false)
  })

  it('the ATK buff is sent with the Ultimate\'s own hit (switch on) and lasts 3 of her turns, the one right after it being the first', () => {
    const s = setup({ start: full, policy: [rule('herta', 'ultimate'), rule('herta', 'basic')], cycles: 4 })
    const ups: Array<[string, boolean]> = []
    s.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'herta') ups.push([a.action, s.battle.timeline.modifiers.has('herta', ULT_ATK_MODIFIER)])
    })
    s.battle.run()
    // Ultimate (buff on), then three turns with it (the immediate one and two more), then it is gone.
    expect(ups.slice(0, 5)).toEqual([['ultimate', true], ['basic', true], ['basic', true], ['basic', true], ['basic', false]])
  })

  it('immediately takes action: her gauge is full after the Ultimate', () => {
    const s = setup({ start: full, policy: [rule('herta', 'ultimate', [{ what: 'herta.ult_buff', is: false }]), rule('herta', 'basic')] })
    const order: string[] = []
    s.battle.timeline.bus.on('actionUsed', (a) => order.push(a.action))
    s.battle.run()
    // Before any other unit moves, her Ultimate and then her own turn.
    expect(order.slice(0, 2)).toEqual(['ultimate', 'basic'])
  })

  it('E2: +2 Inspiration; capped at 4', () => {
    const s = setup({ eidolon: 2, start: full })
    s.start()
    expect(s.q('inspiration')).toBe(1)
    s.act('ultimate')
    expect(s.q('inspiration')).toBe(3)
    s.battle.party.setEnergy('herta', 220)
    s.act('ultimate')
    expect(s.q('inspiration')).toBe(4)
  })

  it('E6: 3 enemies +140%, 2 enemies +250%, 1 enemy +400% of ATK on top', () => {
    for (const [count, extra, answer] of [[3, 1.4, 28], [2, 2.5, 27], [1, 4.0, 26]] as const) {
      const s = setup({ eidolon: 6, enemyCount: count, start: full })
      s.start()
      s.act('ultimate')
      // Answer at the hit = enemies + 25.
      near(s.took('enemy1', 'ULT'), (2.2 + answer * 0.01 + extra) * 3000)
    }
  })
})

describe('Enhanced Skill (Hear Me Out)', () => {
  const full = { energy: 1, skillPoints: 5, techniques: false }

  /** Ultimate first (E0 needs it for Inspiration); then the state is [2, 27, 2], Answer 31 alone (see the Ultimate test), [2, 30, 2] with a second Erudition. */
  function afterUltimate(eidolon = 0, helpers: MemberSetup[] = [], enemyCount = 3) {
    const s = setup({ eidolon, helpers, enemyCount, start: full })
    s.start()
    s.act('ultimate')
    return s
  }

  it('aims at the most-stacked enemy (the middle one), N = 27: 3 x 80% on it, 2 x 80% on a neighbour, then 40% + 8% x 27 / 4% x 27', () => {
    const s = afterUltimate()
    expect(stacksOf(s, 3)).toEqual([2, 27, 2])
    expect(s.q('interpretation_target')).toBe(27)
    const before = s.dealt.length
    s.act('skill')
    const skill = s.dealt.slice(before).filter((d) => d.ability === 'SKILL')
    expect(skill.length).toBeGreaterThan(0)
    // Middle: 0.8 x 3, then the final hit 0.4 + 0.08 x 27 = 2.56: 4.96 -> x 2000.
    near(s.took('enemy2', 'SKILL'), 4.96 * 2000)
    // Neighbours: 0.8 x 2, then 0.4 + 0.04 x 27 = 1.48: 3.08.
    near(s.took('enemy1', 'SKILL'), 3.08 * 2000)
    near(s.took('enemy3', 'SKILL'), 3.08 * 2000)
    expect(s.q('inspiration')).toBe(0)
    expect(s.requests.at(-1)!.attacker.characterConditionals!.enhancedSkill).toBe(true)
    // Toughness (config: 15 per hit, the final hit too): designated 3 x 15 + 15, neighbours 2 x 15 + 15.
    expect(s.toughnessOf('enemy2')).toBe(60 + 60) // the Ultimate's 60 is included
    expect(s.toughnessOf('enemy1')).toBe(45 + 60)
  })

  it('resets the aimed enemy to 1 before the hits, then the Skill\'s +1, then her own after-attack stack (alone: Aloofly only)', () => {
    const s = afterUltimate()
    s.act('skill')
    // Reset 27 -> 1, the Skill's +1 -> 2; then +1 each (Aloofly): [3, 3, 3]; no Message with 1 Erudition.
    expect(stacksOf(s, 3)).toEqual([3, 3, 3])
    // Answer: 31 + 1 (the Skill's stack; the reset's re-add gives none) + 3 (Aloofly).
    expect(s.q('answer')).toBe(35)
    // Energy: 30 + 3 x 3.
    expect(s.gains.slice(-2)).toEqual([30, 9])
  })

  it('K30: aimed at the enemy with the most stacks, an edge enemy here; a blast has one neighbour there, 3 instances widen', () => {
    const edge = { m: 'edge1' as Mode }
    const s = afterUltimate(0, [helperMember('anaxa', 'Erudition', edge)])
    // After the Ultimate [2, 30, 2]. Each Erudition ally hit on enemy1 adds 1 + 1 + 2 = 4 there.
    for (let i = 0; i < 7; i++) s.act('basic', 'anaxa')
    // 2 + 28 = 30: a tie with the middle enemy (30), which keeps it.
    expect(stacksOf(s, 3)[0]).toBe(30)
    expect(s.q('interpretation_target')).toBe(30)
    s.act('basic', 'anaxa')
    expect(stacksOf(s, 3)).toEqual([34, 30, 2])
    expect(s.q('interpretation_target')).toBe(34)
    s.act('skill')
    const targets = (parts: HitPart[]) => parts.map((p) => (p.shape === 'single' ? p.target : '*'))
    expect(targets(s.parts.at(-4)!)).toEqual(['enemy1'])
    expect(targets(s.parts.at(-3)!)).toEqual(['enemy1', 'enemy2'])
    expect(targets(s.parts.at(-2)!)).toEqual(['enemy1', 'enemy2', 'enemy3'])
    // The final hit: one part per enemy.
    expect(targets(s.parts.at(-1)!)).toEqual(['enemy1', 'enemy2', 'enemy3'])
    // 2 Erudition, N = 34 (E0): enemy1 0.8 x 3, then 0.4 + 0.16 x 34 = 5.84: 8.24.
    near(s.took('enemy1', 'SKILL'), 8.24 * 2000)
    // enemy2: 0.8 x 2, then 0.4 + 0.08 x 34 = 3.12: 4.72. enemy3: 0.8, then 3.12: 3.92.
    near(s.took('enemy2', 'SKILL'), 4.72 * 2000)
    near(s.took('enemy3', 'SKILL'), 3.92 * 2000)
  })

  // Local fork 2026-12-18 (framework job as-n2-calib round 2): the player picks the main target; rec-0041 / rec-0030 retarget her
  // Enhanced Skill on to the left Arm. A policy rule's enemy_target is that pick, over the most-stacked default.
  it('a policy rule naming an enemy (enemy_target) aims the Enhanced Skill there, not at the most-stacked enemy', () => {
    const s = afterUltimate()
    expect(stacksOf(s, 3)).toEqual([2, 27, 2])
    const run = (s.battle as unknown as { withRuleTarget: (r: Rule, use: () => void) => void }).withRuleTarget.bind(s.battle)
    run({ ...rule('herta', 'skill'), enemyTarget: 'enemy1' }, () => s.act('skill'))
    const targets = (parts: HitPart[]) => parts.map((p) => (p.shape === 'single' ? p.target : '*'))
    expect(targets(s.parts.at(-4)!)).toEqual(['enemy1'])
    expect(targets(s.parts.at(-3)!)).toEqual(['enemy1', 'enemy2'])
    // Outside the rule's action the default aim is back.
    expect(s.battle.ruleEnemyTarget).toBeUndefined()
  })

  it('ties go to the middle enemy: at battle start (5 enemies) the first Enhanced Skill aims at the third', () => {
    const s = setup({ eidolon: 2, enemyCount: 5 })
    s.start()
    s.act('skill')
    expect(s.parts.at(0)![0]).toMatchObject({ target: 'enemy3' })
  })

  it('2 or more Erudition: the stack bonus doubles (16% / 8% at E0) and Aloofly counts at least 3 targets', () => {
    const mode = { m: 'single' as Mode }
    const s = setup({ helpers: [helperMember('anaxa', 'Erudition', mode)], enemyCount: 5, start: { energy: 1, skillPoints: 5, techniques: false } })
    s.start()
    s.act('ultimate')
    // 5 enemies: stacks [1,1,26,1,1], +1 each, Message 1 + 2 on the middle: [2,2,30,2,2].
    expect(stacksOf(s, 5)).toEqual([2, 2, 30, 2, 2])
    s.act('skill')
    // Middle: 0.8 x 3, then 0.4 + 0.16 x 30 = 5.2: 7.6.
    near(s.took('enemy3', 'SKILL'), 7.6 * 2000)
    // enemy2 / enemy4: 0.8 x 2, then 0.4 + 0.08 x 30 = 2.8: 4.4.
    near(s.took('enemy2', 'SKILL'), 4.4 * 2000)
    // Outer: 0.8, then 2.8: 3.6.
    near(s.took('enemy1', 'SKILL'), 3.6 * 2000)
  })

  it('E3: Lv12 numbers; E1 counts N = 45; 45 >= 42 turns the +50% on (a second Erudition: x2)', () => {
    const s = afterUltimate(3, [helperMember('anaxa', 'Erudition', { m: 'single' })])
    // After the Ultimate [2, 30, 2]; N = 30 + 0.5 x 30 = 45.
    s.act('skill')
    // Middle: 0.88 x 3, then 0.44 + 0.176 x 45 = 8.36: 11.0 -> x 3000 (boost on).
    near(s.took('enemy2', 'SKILL'), 11.0 * 3000)
    // Neighbours: 0.88 x 2, then 0.44 + 0.088 x 45 = 4.4: 6.16.
    near(s.took('enemy1', 'SKILL'), 6.16 * 3000)
    // Alone, N = 27 + 13.5 = 40.5 < 42: no +50% (rate 2000), no x2: middle 2.64 + 0.44 + 0.088 x 40.5 = 6.644.
    const alone = afterUltimate(3)
    alone.act('skill')
    expect(alone.requests.at(-1)!.attacker.characterConditionals!.interpretationStacks).toBe(1)
    near(alone.took('enemy2', 'SKILL'), 6.644 * 2000)
  })

  it('an attack hitting 3 enemies gives her 9 fixed energy (the Ultimate included)', () => {
    const s = afterUltimate()
    expect(s.gains.at(-1)).toBe(9)
  })

  it('with 2+ Erudition a 1-enemy attack still gives 9 energy; alone it gives 3', () => {
    const mode = { m: 'single' as Mode }
    const s = setup({ enemyCount: 1, helpers: [helperMember('anaxa', 'Erudition', mode)] })
    s.start()
    s.act('basic', 'anaxa')
    expect(s.gains).toEqual([9])
    const alone = setup({ enemyCount: 1 })
    alone.start()
    alone.act('basic', 'herta')
    expect(alone.gains).toEqual([20, 3])
  })

  it('an Erudition ally attack gives the highest-stacked hit enemy 1 + 2 stacks (+1 Aloofly)', () => {
    const mode = { m: 'single' as Mode }
    const s = setup({ helpers: [helperMember('anaxa', 'Erudition', mode)] })
    s.start()
    s.act('basic', 'anaxa')
    expect(stacksOf(s, 3)).toEqual([1, 30, 1])
  })

  it('E1: N counts 50% more from the most-stacked of the target and its neighbours; reset to 15 (E2 includes E1)', () => {
    const s = afterUltimate(1, [helperMember('anaxa', 'Erudition', { m: 'single' })])
    // After the Ultimate [2, 30, 2]; N = 30 + 0.5 x 30 = 45 >= 42: +50% Skill DMG (rate 3000); 2 Erudition: x2.
    s.act('skill')
    // Middle: 0.8 x 3, then 0.4 + 0.16 x 45 = 7.6: 10.0.
    near(s.took('enemy2', 'SKILL'), 10.0 * 3000)
    // Neighbours: 0.8 x 2, then 0.4 + 0.08 x 45 = 4.0: 5.6.
    near(s.took('enemy1', 'SKILL'), 5.6 * 3000)
    // Reset to 15 before the hits, the Skill's +1, Aloofly +1, then Message +3 (after Aloofly [3, 17, 3]: the middle is highest): 20.
    expect(s.q('interpretation_2')).toBe(15 + 1 + 1 + 3)
  })

  it('+50% Skill DMG when N reaches 42 (E0: its own stacks); not at 38', () => {
    const mode = { m: 'single' as Mode }
    const run = (attacks: number) => {
      const s = setup({ helpers: [helperMember('anaxa', 'Erudition', mode)], start: { energy: 1, skillPoints: 5, techniques: false } })
      s.start()
      s.act('ultimate') // [2, 30, 2]
      // Each Erudition ally attack adds 4 to the primary.
      for (let i = 0; i < attacks; i++) s.act('basic', 'anaxa')
      const stacks = s.q('interpretation_2') as number
      s.act('skill')
      return { stacks, req: s.requests.at(-1)!.attacker.characterConditionals!, dmg: s.took('enemy2', 'SKILL') }
    }
    const at38 = run(2)
    expect(at38.stacks).toBe(38)
    expect(at38.req.interpretationStacks).toBe(1)
    const at42 = run(3)
    expect(at42.stacks).toBe(42)
    expect(at42.req.interpretationStacks).toBe(42)
    expect(at42.req.enhancedSkill).toBe(true)
    // 2 Erudition, N = 42: middle 0.8 + 0.16 x 42 = 7.52, + 0.8 + 0.8 + 0.4 = 9.52, at rate 3000.
    near(at42.dmg, 9.52 * 3000)
  })

  it('E2: advances her next action by 35% after the Enhanced Skill, not otherwise', () => {
    const times = (eidolon: number) => {
      const s = setup({
        eidolon,
        cycles: 2,
        start: { energy: 0, skillPoints: 5, techniques: false },
        policy: [rule('herta', 'skill', [{ what: 'herta.inspiration', min: 1 }]), rule('herta', 'basic')],
      })
      const at: number[] = []
      s.battle.timeline.bus.on('actionUsed', (a) => {
        if (a.actor === 'herta') at.push(s.battle.timeline.now)
      })
      s.battle.run()
      return at
    }
    // Base SPD 100: turns at AV 100 and 200. E2: the Enhanced Skill at 100 advances the next one by 35: 165.
    expect(times(2).slice(0, 2)).toEqual([100, 165])
    // E1 has no Inspiration at the start, so no Enhanced Skill: 100, 200.
    expect(times(1).slice(0, 2)).toEqual([100, 200])
  })

  it('E2: no advance when an enemy counter downs her during the Enhanced Skill (she has left the timeline)', () => {
    const s = setup({ eidolon: 2, start: { energy: 0, skillPoints: 5, techniques: false }, policy: [rule('herta', 'skill', [{ what: 'herta.inspiration', min: 1 }])] })
    s.start()
    let downed = false
    s.battle.timeline.bus.on('attackResolved', (a) => {
      if (a.attacker !== 'herta' || downed) return
      downed = true
      s.battle.party.takeDamage('herta', 1e12, 'enemy1')
    })
    expect(() => s.act('skill')).not.toThrow()
    expect(downed).toBe(true)
    expect(s.battle.timeline.has('herta')).toBe(false)
  })
})

describe('reactions to random hits (K17/K22): 3 bounces on 5 enemies', () => {
  it('stacks and energy follow the exact distribution of the enemies hit', () => {
    const mode = { m: 'bounce3' as Mode }
    const s = setup({ enemyCount: 5, helpers: [helperMember('h', 'Harmony', mode)] })
    s.start()
    s.act('basic', 'h')
    const chance = 1 - 0.8 ** 3
    const stacks = stacksOf(s, 5)
    // 1 Erudition (no Message): each enemy gets Aloofly's +1 with the chance it was hit, 0.488.
    near(stacks[2]!, 26 + chance)
    near(stacks[0]!, 1 + chance)
    // Energy: 3 x E[distinct enemies hit] = 3 x 5 x 0.488 = 7.32 (1 Erudition: no minimum of 3).
    near(s.gains[0]!, 3 * 5 * chance)
  })

  it("Message's stacks follow the exact distribution too (2 Erudition: an Erudition attacker's 1 + 2, one at a time)", () => {
    const mode = { m: 'bounce3' as Mode }
    const s = setup({ enemyCount: 5, helpers: [helperMember('anaxa', 'Erudition', mode)] })
    s.start()
    s.act('basic', 'anaxa')
    const chance = 1 - 0.8 ** 3
    const stacks = stacksOf(s, 5)
    // Middle (26): whenever hit (0.488) it is the best hit enemy and stays below 42: +1 Aloofly +3 Message.
    near(stacks[2]!, 26 + 4 * chance)
    // Enemy 1 (edge, 1 stack): Aloofly 0.488, + 3 when it is the best hit: the middle, enemies 2 and 4 (nearer the middle) unhit and
    // enemy 1 hit: P = (2/5)^3 - (1/5)^3 = 0.056 (all 3 hits on {enemy1, enemy5}, at least one on enemy1). Its first Message stack
    // makes it the highest, so the other two follow.
    near(stacks[0]!, 1 + chance + 3 * 0.056)
  })

  it('with 2+ Erudition the energy has a floor of 3 targets: E[max(3, min(K, 5))] over the distribution', () => {
    const mode = { m: 'bounce3' as Mode }
    const s = setup({ enemyCount: 5, helpers: [helperMember('anaxa', 'Erudition', mode)] })
    s.start()
    s.act('basic', 'anaxa')
    // 3 hits reach at most 3 distinct enemies: K = 3 whenever all differ, otherwise fewer (floored to 3). Always 3 targets.
    near(s.gains[0]!, 9)
  })
})

describe('what teammates and the kernel are told', () => {
  it('the kit states the switches explicitly, for her and as a teammate', () => {
    const s = setup({ eidolon: 6 })
    s.start()
    s.act('basic')
    expect(s.requests.at(-1)!.attacker.characterConditionals).toMatchObject({
      enhancedSkill: false,
      ultAtkBuff: false,
      eruditionTeammate: true,
      e4EruditionSpdBuff: true,
      e6Buffs: true,
    })
    expect(s.battle.member('herta').instance.teammateState(s.battle.member('herta'), 'enemy2')).toEqual({
      characterConditionals: { eruditionTeammate: true, e4EruditionSpdBuff: true },
    })
  })
})

describe('team policy: Basic ATK instead of the Skill when Skill Points are short', () => {
  it('"skill when team.skill_points >= 2, else basic" picks Enhanced Skill / Skill / Basic by Skill Points and Inspiration', () => {
    const s = setup({
      eidolon: 2,
      cycles: 8,
      start: { energy: 0, skillPoints: 3, techniques: false },
      policy: [rule('herta', 'skill', [{ what: 'team.skill_points', min: 2 }]), rule('herta', 'basic')],
    })
    const log: Array<[string, number]> = []
    s.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'herta') log.push([a.action, s.battle.skillPoints])
    })
    s.battle.run()
    // SP 3: Enhanced Skill (E2 starts with 1 Inspiration) -> 2; Skill -> 1; 1 < 2: Basic -> 2; Skill -> 1; Basic -> 2 ...
    expect(log.slice(0, 5).map((l) => l[0])).toEqual(['skill', 'skill', 'basic', 'skill', 'basic'])
    expect(log.slice(0, 5).map((l) => l[1])).toEqual([2, 1, 2, 1, 2])
  })

  it('quantities a rule can read: inspiration, enhanced, answer, interpretation_target', () => {
    const s = setup({ eidolon: 2 })
    s.start()
    expect(s.q('inspiration')).toBe(1)
    expect(s.q('enhanced')).toBe(true)
    expect(s.q('interpretation_target')).toBe(26)
    expect(s.q('answer')).toBe(28)
    const withRule = setup({
      eidolon: 2,
      policy: [rule('herta', 'skill', [{ what: 'herta.inspiration', min: 1 }, { what: 'herta.interpretation_target', min: 20 }]), rule('herta', 'basic')],
    })
    expect(withRule.battle).toBeDefined()
  })
})

describe('mutation-testing additions', () => {
  const mode = (m: Mode) => ({ m })

  it('stacks cap at 42 and Answer at 99; the Ultimate then reads 99 (+0.99)', () => {
    const s = setup({ enemyCount: 1, helpers: [helperMember('anaxa', 'Erudition', mode('single'))] })
    s.start()
    for (let i = 0; i < 40; i++) s.act('basic', 'anaxa')
    expect(s.q('interpretation_1')).toBe(42)
    expect(s.q('answer')).toBe(99)
    s.battle.party.setEnergy('herta', 220)
    s.act('ultimate')
    near(s.took('enemy1', 'ULT'), (2.0 + 0.99) * 3000)
  })

  it('Additional DMG parts are not an attack: the enemy that only took Additional DMG gets nothing; the real part still triggers', () => {
    const s = setup({ helpers: [helperMember('h', 'Harmony', mode('extra'))] })
    s.start()
    s.act('basic', 'h')
    // The real part on the primary: Aloofly +1 (1 Erudition: no Message); enemy1 (Additional DMG only) nothing.
    expect(stacksOf(s, 3)).toEqual([1, 27, 1])
    expect(s.gains).toEqual([3])
  })

  it('an action by a unit that is not an ally (no member, memosprite or owner) does not trigger her', () => {
    const s = setup({ helpers: [helperMember('h', 'Harmony', mode('single'))] })
    s.start()
    s.battle.performAction('stranger', 'x', 'followUp', () => {
      s.battle.attack({ attacker: 'h', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    })
    expect(stacksOf(s, 3)).toEqual([1, 26, 1])
    expect(s.gains).toEqual([])
  })

  it("downed: her reactions stop and every enemy's Interpretation is removed (MagicMark RemoveWhenCasterDead)", () => {
    const s = setup({ helpers: [helperMember('h', 'Harmony', mode('single'))] })
    s.start()
    expect(stacksOf(s, 3)).toEqual([1, 26, 1])
    s.battle.party.takeDamage('herta', 1e12, 'enemy1')
    expect(s.battle.party.get('herta').downed).toBe(true)
    expect(stacksOf(s, 3)).toEqual([0, 0, 0])
    s.act('basic', 'h')
    expect(stacksOf(s, 3)).toEqual([0, 0, 0])
  })

  it('a memosprite of an Erudition character is an ally attacker but not an Erudition character (+1 +1, not +2)', () => {
    const s = setup({ helpers: [helperMember('anaxa', 'Erudition', mode('single'))] })
    s.start()
    s.battle.addMemosprite({ id: 'anaxa.memo', owner: 'anaxa', name: 'memo', maxHp: 1000, baseAggro: 1, takeTurn: () => {} })
    s.battle.performAction('anaxa.memo', 'x', 'followUp', () => {
      s.battle.attack({ attacker: 'anaxa', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    })
    expect(stacksOf(s, 3)).toEqual([1, 28, 1])
    expect(s.gains).toEqual([9])
  })

  it('the plain Skill hits the middle enemy even when another enemy has more stacks', () => {
    const s = setup({ helpers: [helperMember('anaxa', 'Erudition', mode('edge1'))] })
    s.start()
    for (let i = 0; i < 8; i++) s.act('basic', 'anaxa')
    expect(stacksOf(s, 3)[0]).toBeGreaterThan(stacksOf(s, 3)[1]!)
    s.act('skill')
    expect(s.requests.at(-1)!.attacker.characterConditionals!.enhancedSkill).toBe(false)
    near(s.took('enemy2', 'SKILL'), 3 * 0.7 * 2000)
    near(s.took('enemy1', 'SKILL'), 2 * 0.7 * 2000)
  })

  it('the Skill can be used with exactly 1 Skill Point', () => {
    const s = setup({ start: { energy: 0, skillPoints: 1, techniques: false } })
    expect(s.herta.actions.skill!.canUse()).toBe(true)
  })

  it('the Ultimate ATK buff is +80% (Lv10) through E4 and +88% only from E5', () => {
    expect(theHertaScalings(3).ultAtk).toBe(0.8)
    expect(theHertaScalings(4).ultAtk).toBe(0.8)
  })
})

describe('stages: waves, transfers and Rearrangement (2026-12-04)', () => {
  const enemy = (name: string, hp: number, rank: 'minion' | 'elite' | 'boss') => ({
    profile: { ...profile, id: name, hp }, name, weaknesses: ['Ice' as const], rank,
  })
  const staged = () => setup({
    enemyCount: 4,
    stage: {
      id: 'test',
      targeting: 'highest-hp',
      waves: [[enemy('elite', 1000, 'elite'), enemy('minion', 5e9, 'minion')], [enemy('minion2', 5e9, 'minion'), enemy('boss', 1e9, 'boss')]],
    },
  })

  it("a defeated enemy's stacks go to the highest-rank enemy left; a new wave gets 1 each and 25 on its boss", () => {
    const s = staged()
    s.start()
    // Battle start: 1 each, 25 on the primary (the elite: rank first).
    expect(stacksOf(s, 2)).toEqual([26, 1])
    s.battle.enemies.takeDamage('enemy1', 1000)
    s.battle.enemies.settle()
    expect(stacksOf(s, 2)).toEqual([27, 0])
    s.battle.enemies.takeDamage('enemy2', 5e9)
    s.battle.enemies.settle()
    // Wave 2: the minion's 27 are lost with the wave (nobody left to take them); new enemies 1 each, 25 on the boss.
    expect(s.battle.enemies.ids).toEqual(['enemy3', 'enemy4'])
    expect(stacksOf(s, 2)).toEqual([1, 26])
    expect(s.q('answer')).toBe(2 + 25 + 2 + 25)
  })

  // Local fork 2026-12-13 (framework job loose-ends, ledger 180's leftover Energy): Aloofly's `_Hit_Count` and +1 stack land in
  // `SkillTree01_Regen` OnBeforeHit, on every enemy hit, so an enemy the attack defeats counts. 4 enemies [elite 9e9, two minions at
  // 500 HP, a minion at 5e9]; a Nihility ally's AoE deals 1,000 to each (fake kernel): the two small minions go to 0 HP. Alone (one
  // Erudition, no floor, no Message): 4 targets x 3 = 12 fixed Energy (before: 2 x 3 = 6, the defeated two left out); Aloofly +1 on
  // all four: [27, 2, 2, 2], Answer 29 + 4 = 33; at the settle each defeated minion's 2 stacks go to the elite (rank first): 27 + 4 = 31.
  it('an enemy the attack defeats is an enemy hit: its 3 Energy, its Aloofly stack (transferred when it leaves) and its Answer count', () => {
    const s = setup({
      enemyCount: 4,
      helpers: [helperMember('h', 'Nihility', { m: 'aoe' })],
      stage: {
        id: 'test',
        targeting: 'highest-hp',
        waves: [[enemy('elite', 9e9, 'elite'), enemy('smallA', 500, 'minion'), enemy('smallB', 500, 'minion'), enemy('big', 5e9, 'minion')]],
      },
    })
    s.start()
    expect(stacksOf(s, 4)).toEqual([26, 1, 1, 1])
    expect(s.q('answer')).toBe(29)
    s.act('basic', 'h')
    expect(s.battle.enemies.ids).toEqual(['enemy1', 'enemy4'])
    expect(s.gains).toEqual([12])
    expect(stacksOf(s, 2)).toEqual([31, 2])
    expect(s.q('answer')).toBe(33)
  })

  // Re-review 2026-12-08 item 1 (TH-T): MAvatar_TheHerta_00_Passive_MagicMark OnBeforeDying loops once per stack, each time adding 1 to
  // the first of the other marked enemies sorted by CurrentHP desc then MonsterRank desc (= rank first, then current HP) among those
  // below MagicMark_MaxCount 42. A capped enemy is skipped and the stacks spill to the next; transfers give no Answer.
  it('a defeated enemy\'s stacks go one at a time to the highest rank, then highest HP, below 42: a capped elite is skipped, the rest spill', () => {
    const s = setup({
      enemyCount: 4,
      helpers: [helperMember('h', 'Nihility', { m: 'aoe' })],
      stage: {
        id: 'test',
        targeting: 'highest-hp',
        waves: [[enemy('elite', 9e9, 'elite'), enemy('elite2', 1e9, 'elite'), enemy('minionA', 1e6, 'minion'), enemy('minionB', 5e9, 'minion')]],
      },
    })
    s.start()
    // Battle start: 1 each, 25 on the highest rank, then highest HP (elite).
    expect(stacksOf(s, 4)).toEqual([26, 1, 1, 1])
    // 26 AoE hits: Aloofly +1 on every enemy hit, capped at 42: [42, 27, 27, 27].
    for (let i = 0; i < 26; i++) s.act('basic', 'h')
    expect(stacksOf(s, 4)).toEqual([42, 27, 27, 27])
    const answer = s.q('answer') as number
    s.battle.enemies.takeDamage('enemy3', 1e6)
    s.battle.enemies.settle()
    expect(s.battle.enemies.ids).toEqual(['enemy1', 'enemy2', 'enemy4'])
    // minionA's 27: the elite at 42 is skipped; elite2 (an elite, below 42) takes 15 to 42, the 12 left go to minionB: 27 + 12 = 39.
    // (Old kit: all 27 to the elite at the cap, lost: [42, 27, 27].)
    expect(stacksOf(s, 3)).toEqual([42, 42, 39])
    expect(s.q('answer')).toBe(answer)
  })

  it('among equal ranks the transfer goes to the higher current HP, not the higher stack count', () => {
    const s = setup({
      enemyCount: 3,
      helpers: [helperMember('h', 'Nihility', { m: 'edge1' })],
      stage: {
        id: 'test',
        targeting: 'highest-hp',
        waves: [[enemy('minionLow', 2e9, 'minion'), enemy('dies', 1000, 'minion'), enemy('minionHigh', 4e9, 'minion')]],
      },
    })
    s.start()
    // 25 on the highest HP (minionHigh); 10 hits on enemy1 give it 11.
    for (let i = 0; i < 10; i++) s.act('basic', 'h')
    expect(stacksOf(s, 3)).toEqual([11, 1, 26])
    // Damage minionHigh below minionLow's HP: current HP decides, not max HP.
    s.battle.enemies.takeDamage('enemy3', 3e9)
    s.battle.enemies.takeDamage('enemy2', 1000)
    s.battle.enemies.settle()
    // The dead minion's 1 stack: minionLow (2e9 HP now) over minionHigh (1e9 left), whatever the counts.
    expect(stacksOf(s, 2)).toEqual([12, 26])
  })

  // Re-review 2026-12-08 item 3: MAvatar_TheHerta_00_ExtraMark OnEnterBattle sorts CurrentHP desc then MonsterRank desc and takes the
  // first, independent of the player's targeting.
  it('battle start in a stage: the 25 go to the highest rank, then highest HP, whatever the targeting setting', () => {
    const t = setup({
      enemyCount: 2,
      stage: { id: 'test', targeting: 'lowest-hp-first', waves: [[enemy('m1', 1e6, 'minion'), enemy('m2', 2e6, 'minion')]] },
    })
    t.start()
    // Two minions: the higher HP one (m2) gets the 25, though lowest-hp-first aims at m1.
    expect(t.battle.primary).toBe('enemy1')
    expect(stacksOf(t, 2)).toEqual([1, 26])
  })

  // Re-review 2026-12-08 item 4: the same rule at a later wave (rank, then current HP; standing order was used among equal ranks).
  it('a later wave of equal ranks: the 25 go to the higher HP enemy', () => {
    const s = setup({
      enemyCount: 3,
      stage: { id: 'test', targeting: 'highest-hp', waves: [[enemy('first', 1000, 'minion')], [enemy('low', 1e6, 'minion'), enemy('high', 9e9, 'minion')]] },
    })
    s.start()
    s.battle.enemies.takeDamage('enemy1', 1000)
    s.battle.enemies.settle()
    expect(s.battle.enemies.ids).toEqual(['enemy2', 'enemy3'])
    expect(stacksOf(s, 2)).toEqual([1, 26])
  })

  // Re-review 2026-12-08 item 2: Skill03_Phase02 deals the counts (desc) to the marked enemies sorted rank first, then CURRENT HP.
  it('the Rearrangement among equal ranks: the larger count goes to the higher current HP', () => {
    const s = setup({
      enemyCount: 2,
      helpers: [helperMember('h', 'Nihility', { m: 'edge1' })],
      stage: { id: 'test', targeting: 'highest-hp', waves: [[enemy('lowHp', 1e9, 'minion'), enemy('highHp', 5e9, 'minion')]] },
    })
    s.start()
    // 25 on highHp (26); 30 hits on enemy1: 31.
    for (let i = 0; i < 30; i++) s.act('basic', 'h')
    expect(stacksOf(s, 2)).toEqual([31, 26])
    s.battle.party.setEnergy('herta', 1000)
    s.act('ultimate')
    // Rearranged before the hit: 31 to highHp, 26 to lowHp; then the Ultimate's own Aloofly +1 on both (AoE): [27, 32].
    expect(stacksOf(s, 2)).toEqual([27, 32])
  })

  // Review-harsh F-25: "when enemy targets enter combat" is OnListenCharacterCreate, so a Pure Fiction respawn gets its stack too.
  it('an enemy that enters mid-wave (a Pure Fiction respawn) gets 1 stack, counted for Answer', () => {
    const s = staged()
    s.start()
    const answer = s.q('answer') as number
    const id = s.battle.enemies.reinforce(enemy('respawn', 5e9, 'minion'))!
    expect(stacksOf(s, 3)[s.battle.enemies.ids.indexOf(id)]).toBe(1)
    expect(s.q('answer')).toBe(answer + 1)
  })

  it('the Ultimate gives the highest counts to the highest ranks', () => {
    const s = setup({
      enemyCount: 2,
      helpers: [helperMember('h', 'Erudition', { m: 'edge1' })],
      stage: { id: 'test', targeting: 'highest-hp', waves: [[enemy('minion', 5e9, 'minion'), enemy('elite', 5e9, 'elite')]] },
    })
    s.start()
    for (let i = 0; i < 12; i++) s.act('basic', 'h')
    const before = stacksOf(s, 2)
    expect(before[0]).toBeGreaterThan(before[1]!)
    s.battle.party.setEnergy('herta', 1000)
    s.act('ultimate')
    const after = stacksOf(s, 2)
    // Rearranged before the hit: the elite now holds the larger count (the hit's own stacks come on top).
    expect(after[1]!).toBeGreaterThan(after[0]!)
  })
})


describe('Hear Me Out as her ability config runs it (Avatar_TheHerta_00_Skill21_Phase02 + template SKL02, datamine 957e082; 2026-12-06)', () => {
  /**
   * The config, in order: N (`S03_Mark_Count`) read from the aimed enemy, E1's +50% of the most among it and its neighbours,
   * the +50% Ice DMG check (N >= 42), x2 with 2+ Erudition; the aimed enemy's Interpretation removed and re-added at 1 (E1: 15);
   * then template SKL02: +1 on it (`Skill21[1]`), three waves of flat `Skill21[0]` (80%) hits, 15 toughness each (wave 1 the
   * target, wave 2 the target and its neighbours, wave 3 everything within 2 places); then one final hit on EVERY enemy, 15
   * toughness each: `N x SkillP01[0] (8%) + Skill21[2] (40%)` on the target, `N x SkillP01[1] (4%) + 40%` on the others.
   */
  const anaxa = (mode: { m: Mode }) => helperMember('anaxa', 'Erudition', mode)
  /** What each enemy took from her Skill, hit by hit, as multiples of the fake kernel's rate. */
  const skillHits = (s: ReturnType<typeof setup>, enemy: string, rate: number) =>
    s.dealt.filter((d) => d.attacker === 'herta' && d.enemy === enemy && d.ability === 'SKILL').map((d) => d.damage / rate)
  const position = (enemy: string) => Number(enemy.replace('enemy', ''))

  it('ledger 1 hit by hit (E2, 2 Erudition, 2 enemies, N = 30 + 15 = 45): bounces flat 80%, finals 760% / 400%; total 175,300', () => {
    const s = setup({ eidolon: 2, enemyCount: 2, helpers: [anaxa({ m: 'single' })] })
    s.start()
    const primary = s.battle.primary
    const other = primary === 'enemy1' ? 'enemy2' : 'enemy1'
    // 1 + 25 on the primary, then Anaxa's Basic ATK: +1 (Aloofly) +1 +2 (Message, an Erudition attacker) = 30.
    s.act('basic', 'anaxa')
    expect(s.q(`interpretation_${position(primary)}`)).toBe(30)
    s.act('skill')
    // N = 30 + 0.5 x 30 = 45 >= 42: the +50% (rate 3000). Lv10 numbers (E2 < E3).
    const onPrimary = skillHits(s, primary, 3000)
    const onOther = skillHits(s, other, 3000)
    expect(onPrimary.map((x) => +x.toFixed(9))).toEqual([0.8, 0.8, 0.8, 7.6]) // 40% + 45 x 16%
    expect(onOther.map((x) => +x.toFixed(9))).toEqual([0.8, 0.8, 4.0]) // 40% + 45 x 8%
    // The recording (ledger 1): primary bounces 9,215 = 80% of one unit, neighbour bounces 8,586 = 80% of its own unit (unbroken).
    const unitPrimary = 9215 / 0.8
    const unitOther = 8586 / 0.8
    const seen = [...onPrimary.map((x) => x * unitPrimary), ...onOther.map((x) => x * unitOther)]
    // Finals seen: 87,549 and 42,931 (each within 0.01%); the action's total on screen 175,300.
    expect(Math.abs(seen[3]! / 87_549 - 1)).toBeLessThan(1e-4)
    expect(Math.abs(seen[6]! / 42_931 - 1)).toBeLessThan(1e-4)
    expect(Math.abs(seen.reduce((a, b) => a + b, 0) / 175_300 - 1)).toBeLessThan(1e-4)
  })

  it('ledger 22 hit by hit (N = 42 + 21 = 63 over the cap): primary 3 x 0.8U then 10.48U; neighbour 2 x 0.8U then 5.44U (x0.9 unbroken)', () => {
    const s = setup({ eidolon: 2, enemyCount: 2, helpers: [anaxa({ m: 'single' })] })
    s.start()
    const primary = s.battle.primary
    const other = primary === 'enemy1' ? 'enemy2' : 'enemy1'
    for (let i = 0; i < 4; i++) s.act('basic', 'anaxa') // 26 + 4 x 4 = 42
    expect(s.q(`interpretation_${position(primary)}`)).toBe(42)
    s.act('skill')
    const u = 29_190 // ledger 22: 23,352 / 0.8
    const p = skillHits(s, primary, 3000).map((x) => x * u)
    const o = skillHits(s, other, 3000).map((x) => x * u * 0.9)
    const close = (a: number, b: number) => expect(Math.abs(a / b - 1)).toBeLessThan(1e-4)
    expect(p).toHaveLength(4)
    expect(o).toHaveLength(3)
    ;[23_352, 23_352, 23_352, 305_916].forEach((v, i) => close(p[i]!, v))
    ;[21_017, 21_017, 142_916].forEach((v, i) => close(o[i]!, v))
  })

  /** 5 enemies, aim at the left edge: Anaxa's Basic ATK on enemy1 seven times (1 + 7 x 4 = 29 > the middle's 26). E2 (E1 included). */
  function edgeAim() {
    const s = setup({ eidolon: 2, enemyCount: 5, helpers: [anaxa({ m: 'edge1' })] })
    s.start()
    for (let i = 0; i < 7; i++) s.act('basic', 'anaxa')
    expect(stacksOf(s, 5)).toEqual([29, 1, 26, 1, 1])
    return s
  }

  it('enemies 3 and 4 places from the target take the final hit with N x 4% (x2): N = 29 + 14.5 = 43.5', () => {
    const s = edgeAim()
    s.act('skill')
    const tail = 0.4 + 43.5 * 0.04 * 2 // 3.88
    const total = (enemy: string) => skillHits(s, enemy, 3000).reduce((a, b) => a + b, 0)
    near(total('enemy1'), 3 * 0.8 + 0.4 + 43.5 * 0.08 * 2) // 9.76
    near(total('enemy2'), 2 * 0.8 + tail) // 5.48
    near(total('enemy3'), 0.8 + tail) // 4.68
    near(total('enemy4'), tail)
    near(total('enemy5'), tail)
  })

  it('toughness: 15 per bounce hit and 15 to every enemy on the final hit (60 / 45 / 30 / 15 / 15)', () => {
    const s = edgeAim()
    s.act('skill')
    expect(['enemy1', 'enemy2', 'enemy3', 'enemy4', 'enemy5'].map(s.toughnessOf)).toEqual([60, 45, 30, 15, 15])
  })

  it('the reset comes before the hits and the +1 after it: the target holds 16 (E1) during the hits, 17 after her own Aloofly stack', () => {
    const s = edgeAim()
    const during: number[] = []
    s.battle.timeline.bus.on('attackResolved', (a) => {
      if (a.attacker === 'herta') during.push(s.q('interpretation_1') as number)
    })
    s.act('skill')
    expect(during).toEqual([16, 16, 16, 16])
    // After: +1 Aloofly (17); Message's 1 + 2 go to the hit enemy with the most stacks: the middle (26 + 1 -> 30).
    expect(stacksOf(s, 5)).toEqual([17, 2, 30, 2, 2])
  })
})

describe('Message From Beyond the Veil as her ability config runs it (PointB2_Listen / PointB2_Ally; 2026-12-06)', () => {
  it('needs 2+ Erudition at battle start: alone, her own Basic ATK gives the enemy +1 (Aloofly) only', () => {
    const s = setup()
    s.start()
    s.act('basic')
    expect(stacksOf(s, 3)).toEqual([1, 27, 1])
    expect(s.q('answer')).toBe(29)
  })

  it('skips enemies at the cap and adds one stack at a time: 41 after Aloofly takes 1, the next hit enemy the other 2', () => {
    const mode = { m: 'single' as Mode }
    const s = setup({ helpers: [helperMember('anaxa', 'Erudition', mode), helperMember('h', 'Harmony', { m: 'single' })] })
    s.start()
    for (let i = 0; i < 3; i++) s.act('basic', 'anaxa') // middle 26 + 3 x 4 = 38
    s.act('basic', 'h') // + 1 (Aloofly) + 1 (Message, not Erudition) = 40
    expect(stacksOf(s, 3)).toEqual([1, 40, 1])
    const answer = s.q('answer') as number
    mode.m = 'aoe'
    s.act('basic', 'anaxa')
    // Aloofly: [2, 41, 2]. Message 3 stacks one by one: middle -> 42 (cap); then enemy1 (tie with enemy3, first in order) -> 3 -> 4.
    expect(stacksOf(s, 3)).toEqual([4, 42, 2])
    // Answer: 3 (Aloofly) + 3 (Message), every stack inflicted counts.
    expect(s.q('answer')).toBe(answer + 6)
  })

  it('an enemy already at 42 is skipped: the stacks go to the hit enemy with the most below the cap', () => {
    const mode = { m: 'single' as Mode }
    const s = setup({ helpers: [helperMember('anaxa', 'Erudition', mode)] })
    s.start()
    for (let i = 0; i < 4; i++) s.act('basic', 'anaxa') // 26 + 16 = 42
    mode.m = 'aoe'
    s.act('basic', 'anaxa')
    // Aloofly [2, 42, 2]; Message 3: the middle is at the cap, so enemy1 (tie, first in order) 3, 4, 5.
    expect(stacksOf(s, 3)).toEqual([5, 42, 2])
  })
})

describe('kit option aim (user 2026-12-06: the optimizer searches it per node)', () => {
  const enemy = (name: string, hp: number, rank: 'minion' | 'elite' | 'boss') => ({
    profile: { ...profile, id: name, hp }, name, weaknesses: ['Ice' as const], rank,
  })
  /** A minion and a boss; an Erudition helper's Basic ATKs pile Interpretation on the minion until it out-stacks the boss. */
  const run = (aim?: 'most-stacks' | 'boss', eidolon = 0) => {
    const helper = helperMember('h', 'Erudition', { m: 'edge1' })
    const s = setup({
      enemyCount: 2,
      eidolon,
      members: [{ ...hertaMember(eidolon), kit: aim ? makeTheHerta({ aim }) : TheHerta }, helper],
      stage: { id: 'test', targeting: 'highest-hp', waves: [[enemy('minion', 5e9, 'minion'), enemy('boss', 5e9, 'boss')]] },
    })
    s.start()
    for (let i = 0; i < 40; i++) s.act('basic', 'h')
    const [minion, boss] = stacksOf(s, 2)
    expect(minion!).toBeGreaterThan(boss!)
    return { s, minion: minion!, boss: boss! }
  }

  it('default and most-stacks aim at the enemy with the most Interpretation (the minion here)', () => {
    for (const aim of [undefined, 'most-stacks'] as const) {
      const { s, minion } = run(aim)
      expect(s.q('interpretation_target')).toBe(minion)
    }
  })

  it('boss aims at the highest-rank enemy even with fewer stacks', () => {
    const { s, boss } = run('boss')
    expect(s.q('interpretation_target')).toBe(boss)
  })

  // Re-review 2026-12-08 item 17 (test gap, mutation M4): the aim moves the hits themselves, not only the quantity.
  it("the Enhanced Skill's 3 bounces and the larger final bonus land on the aimed enemy (boss: enemy2, most-stacks: enemy1)", () => {
    for (const [aim, aimed] of [['boss', 'enemy2'], ['most-stacks', 'enemy1']] as const) {
      // E2: 1 Inspiration from battle start, so the Skill is Enhanced; the minion (enemy1) out-stacks the boss (enemy2).
      const { s } = run(aim, 2)
      expect(s.q('enhanced')).toBe(true)
      s.parts.length = 0
      s.act('skill')
      // 2 enemies: the aimed one takes 3 bounces (15 toughness each) + the final hit (15) = 60, the other 2 + 1 = 45.
      const other = aimed === 'enemy1' ? 'enemy2' : 'enemy1'
      expect(s.toughnessOf(aimed)).toBe(60)
      expect(s.toughnessOf(other)).toBe(45)
    }
  })
})

