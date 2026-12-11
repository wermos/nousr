import { describe, expect, it } from 'vitest'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, ExtraHit, InjectedBuff } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { Rule } from '../scenario/types'
import { Battle, certain, HP_TIE } from './battle'
import type { BattleSetup, MemberSetup } from './battle'

const profile = loadEnemyProfile('generic-moc')

/**
 * A made-up character: Basic 100% single (+1 skill point, +20 energy), Skill 200% blast with 100%
 * adjacent (-1 skill point, +30 energy, debuffs its target), Ultimate 300% to all at 100 energy.
 */
const Striker: Kit = {
  characterId: 'striker',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () => {
            battle.gainSkillPoints(1)
            battle.party.gainEnergy(self.key, 20)
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
          }),
      },
      skill: {
        kind: 'skill',
        canUse: () => battle.skillPoints >= 1,
        use: () =>
          battle.performAction(self.key, 'skill', 'skill', () => {
            battle.spendSkillPoints(1)
            battle.party.gainEnergy(self.key, 30)
            battle.applyDebuff({ id: 'striker.mark', target: battle.primary, source: self.key })
            battle.attack({ attacker: self.key, ability: 'SKILL', parts: [{ shape: 'blast', scaling: 2, adjacent: 1, hit: 0 }] })
          }),
      },
      ultimate: {
        kind: 'ultimate',
        canUse: () => battle.party.get(self.key).energy >= 100,
        use: () =>
          battle.performAction(self.key, 'ultimate', 'ultimate', () => {
            battle.party.setEnergy(self.key, 0)
            battle.attack({
              attacker: self.key,
              ability: 'ULT',
              parts: [{ shape: 'aoe', scaling: 3, hit: 0 }, { shape: 'bounce', scaling: 0.5, hits: 6, hit: 0 }],
            })
          }),
      },
    },
    quantities: { marked: () => (battle.debuffChance(battle.primary) > 0) },
    attackerState: (enemy) => ({
      characterConditionals: { targetMarked: certain(battle.debuffChance(enemy)) },
    }),
    teammateState: () => ({}),
  }),
}

/** 1,000 damage per 100% ATK, doubled against a marked enemy. */
const kernel: DamageKernel & { requests: DamageRequest[] } = {
  requests: [],
  actionDamage(request) {
    this.requests.push(request)
    const boost = request.attacker.characterConditionals?.targetMarked ? 2 : 1
    return fakeResult({
      BASIC: [{ damage: 1000 * boost, scaling: 1 }],
      SKILL: [{ damage: 2000 * boost, scaling: 2 }],
      ULT: [{ damage: 3000 * boost, scaling: 3 }],
    })
  },
}

const striker = (key: string, baseSpd = 100): MemberSetup => ({
  key,
  kit: Striker,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd },
  kernel: {
    unit: { characterId: 'striker', lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
})

const basicOnly: Rule[] = [{ unit: 'a', use: 'basic', when: [] }]

function battle(overrides: Partial<BattleSetup> = {}) {
  const b = new Battle({
    members: [striker('a')],
    policy: basicOnly,
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: true },
    kernel,
    ...overrides,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  b.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  return { b, dealt }
}

describe('policy', () => {
  it('takes the first rule that applies on each turn', () => {
    const { b } = battle({
      cycles: 5,
      start: { energy: 0, skillPoints: 2, techniques: true },
      policy: [
        { unit: 'a', use: 'skill', when: [] },
        { unit: 'a', use: 'basic', when: [] },
      ],
    })
    // 2 skill points: skill, skill, then basic (+1) and skill alternate.
    expect(b.run().actions.map((x) => x.action)).toEqual(['skill', 'skill', 'basic', 'skill', 'basic'])
  })

  it('reads conditions on team, battle and member quantities', () => {
    const { b } = battle({
      cycles: 5,
      policy: [
        { unit: 'a', use: 'skill', when: [{ what: 'team.skill_points', min: 3 }, { what: 'battle.cycle', max: 2 }, { what: 'battle.wave', min: 1, max: 1 }] },
        { unit: 'a', use: 'skill', when: [{ what: 'a.marked', is: false }] },
        { unit: 'a', use: 'basic', when: [] },
      ],
    })
    // Turn 1 (cycle 1, 3 points; an enemy profile is wave 1): first rule. After that the mark is on and points are below 3.
    expect(b.run().actions.map((x) => x.action)).toEqual(['skill', 'basic', 'basic', 'basic', 'basic'])
  })

  it('uses an Ultimate as soon as it is ready, between actions', () => {
    const { b } = battle({
      cycles: 3,
      start: { energy: 0.7, skillPoints: 0, techniques: true },
      policy: [{ unit: 'a', use: 'ultimate', when: [] }, ...basicOnly],
    })
    // 70 energy, +20 from the basic at AV 100 = 90, +10 x share from enemy hits pushes it over 100.
    const actions = b.run().actions.map((x) => x.action)
    expect(actions.slice(0, 2)).toEqual(['basic', 'ultimate'])
    expect(b.party.get('a').energy).toBeLessThan(100)
  })

  describe('<member>.acted_this_turn (local fork, 2026-12-09)', () => {
    const held = (who: string, by: string): Rule => ({ unit: who, use: 'ultimate', when: [{ what: `${by}.acted_this_turn`, is: true }] })

    it('holds an Ultimate to the window right after its own action', () => {
      // Full energy at the start: unconditionally the Ultimate goes in the battle-entry window, before the first turn.
      const free = battle({ start: { energy: 1, skillPoints: 3, techniques: true }, policy: [{ unit: 'a', use: 'ultimate', when: [] }, ...basicOnly] })
      expect(free.b.run().actions.slice(0, 2).map((x) => x.action)).toEqual(['ultimate', 'basic'])
      // Held: not at battle entry, not at the start of a's turn (before its action), but right after its Basic ATK, at the same AV.
      const { b } = battle({ start: { energy: 1, skillPoints: 3, techniques: true }, policy: [held('a', 'a'), ...basicOnly] })
      const actions = b.run().actions
      expect(actions.slice(0, 2).map((x) => [x.actor, x.action])).toEqual([['a', 'basic'], ['a', 'ultimate']])
      expect(actions[1]!.at).toBe(actions[0]!.at)
      expect(actions[0]!.at).toBeCloseTo(100, 9) // 10,000 / SPD 100
    })

    it('waits for its own next action when the energy fills on an enemy turn', () => {
      // 60 energy; the profile's enemy acts every 63.1 AV and hits at AV 63.1 (+10), a's Basic ATK at AV 100 (+20) makes 90, the enemy's next hit at AV
      // 126.3 makes 100 on the enemy's turn: an unconditional rule casts there; the held rule waits for a's next Basic ATK at AV 200.
      const free = battle({ cycles: 3, start: { energy: 0.6, skillPoints: 0, techniques: true }, policy: [{ unit: 'a', use: 'ultimate', when: [] }, ...basicOnly] })
      const unheld = free.b.run().actions
      expect(unheld.slice(0, 2).map((x) => x.action)).toEqual(['basic', 'ultimate'])
      expect(unheld[1]!.at).toBeCloseTo(126.3, 1)
      const { b } = battle({ cycles: 3, start: { energy: 0.6, skillPoints: 0, techniques: true }, policy: [held('a', 'a'), ...basicOnly] })
      const actions = b.run().actions
      expect(actions.slice(0, 3).map((x) => x.action)).toEqual(['basic', 'basic', 'ultimate'])
      expect(actions[2]!.at).toBeCloseTo(200, 9)
    })

    it("reads another member's turn: b's Ultimate goes right after a's action, not on b's own turn", () => {
      // b (SPD 120) acts at AV 83.3 and 166.7, a (SPD 50) at AV 200. b's Ultimate is held to "a has acted this turn".
      const { b } = battle({
        members: [striker('a', 50), striker('b', 120)],
        cycles: 2,
        start: { energy: 1, skillPoints: 3, techniques: true },
        policy: [held('b', 'a'), { unit: 'a', use: 'basic', when: [] }, { unit: 'b', use: 'basic', when: [] }],
      })
      const actions = b.run().actions.map((x) => [x.actor, x.action, Math.round(x.at)])
      expect(actions.slice(0, 4)).toEqual([['b', 'basic', 83], ['b', 'basic', 167], ['a', 'basic', 200], ['b', 'ultimate', 200]])
    })
  })

  it('stops with an explanation when no rule applies on a turn', () => {
    const { b } = battle({ start: { energy: 0, skillPoints: 0, techniques: true }, policy: [{ unit: 'a', use: 'skill', when: [] }] })
    expect(() => b.run()).toThrow(/No policy rule applies on a's turn 1 .*0 skill points/)
  })

  it('skips a rule whose target is downed or not on the field, like an unmet condition (K36)', () => {
    const rules: Rule[] = [
      { unit: 'a', use: 'skill', target: 'b', when: [] },
      { unit: 'a', use: 'basic', when: [] },
    ]
    const alive = battle({ members: [striker('a'), striker('b', 50)], policy: rules, start: { energy: 0, skillPoints: 3, techniques: true } })
    expect(alive.b.run().actions[0]!.action).toBe('skill')

    const downedTarget = battle({ members: [striker('a'), striker('b', 50)], policy: rules, start: { energy: 0, skillPoints: 3, techniques: true } })
    downedTarget.b.party.takeDamage('b', 1e12, 'enemy1')
    expect(downedTarget.b.party.get('b').downed).toBe(true)
    expect(downedTarget.b.run().actions.map((x) => x.action)).toEqual(['basic'])

    const gone = battle({ policy: [{ unit: 'a', use: 'skill', target: 'nobody', when: [] }, ...basicOnly] })
    expect(gone.b.run().actions.map((x) => x.action)).toEqual(['basic'])
  })

  it('still stops when every rule is skipped for a downed target', () => {
    const { b } = battle({ members: [striker('a'), striker('b', 50)], policy: [{ unit: 'a', use: 'skill', target: 'b', when: [] }] })
    b.party.takeDamage('b', 1e12, 'enemy1')
    expect(() => b.run()).toThrow(/No policy rule applies on a's turn 1/)
  })

  it('rejects an action or quantity that does not exist, before the battle starts', () => {
    expect(() => battle({ policy: [{ unit: 'a', use: 'dance', when: [] }] })).toThrow(/a has no action "dance" \(it has: basic, skill, ultimate\)/)
    expect(() => battle({ policy: [{ unit: 'a', use: 'basic', when: [{ what: 'a.mood', min: 1 }] }] })).toThrow(/Unknown quantity "a.mood"/)
    expect(() => battle({ policy: [{ unit: 'z', use: 'basic', when: [] }] })).toThrow(/no member "z"/)
  })

  it('rejects "is" on a number and min/max on a yes/no value', () => {
    const number = battle({ policy: [{ unit: 'a', use: 'basic', when: [{ what: 'team.skill_points', is: true }] }] })
    expect(() => number.b.run()).toThrow(/cannot use "is"/)
    const flag = battle({ policy: [{ unit: 'a', use: 'basic', when: [{ what: 'a.marked', min: 1 }] }] })
    expect(() => flag.b.run()).toThrow(/needs "is"/)
  })
})

describe('damage by enemy count', () => {
  const skillOnce: Rule[] = [{ unit: 'a', use: 'skill', when: [] }]

  it.each([
    [1, { enemy1: 4000 }],
    [3, { enemy1: 1000, enemy2: 4000, enemy3: 1000 }],
    [5, { enemy2: 1000, enemy3: 4000, enemy4: 1000 }],
  ])('a blast with %d enemies hits the middle one and its neighbours', (enemyCount, expected) => {
    const { b, dealt } = battle({ enemyCount, policy: skillOnce })
    b.run()
    // The marked middle enemy takes double (K1: the mark is on that enemy only).
    expect(Object.fromEntries(dealt.map((d) => [d.enemy, d.damage]))).toEqual(expected)
  })

  it('an AoE hits every enemy and a bounce is split evenly', () => {
    const { b, dealt } = battle({
      enemyCount: 3,
      start: { energy: 1, skillPoints: 0, techniques: true },
      policy: [{ unit: 'a', use: 'ultimate', when: [] }, ...basicOnly],
    })
    b.run()
    const ult = dealt.filter((d) => d.ability === 'ULT')
    // 300% to each, plus 6 x 50% / 3 enemies = 100% each.
    expect(ult.map((d) => [d.enemy, d.scaling, d.damage])).toEqual([
      ['enemy1', 4, 4000],
      ['enemy2', 4, 4000],
      ['enemy3', 4, 4000],
    ])
  })

  it('totals by cycle and by member add up', () => {
    const { b, dealt } = battle({ members: [striker('a'), striker('b', 160)], cycles: 3, policy: [...basicOnly, { unit: 'b', use: 'basic', when: [] }] })
    const result = b.run()
    const sum = dealt.reduce((acc, d) => acc + d.damage, 0)
    expect(result.totalDamage).toBe(sum)
    expect(result.damageByCycle.reduce((x, y) => x + y, 0)).toBe(sum)
    expect(result.damageByMember.a! + result.damageByMember.b!).toBe(sum)
    // a acts at 100, 200, 300 (cycles 1, 2, 3). b acts at 62.5, 125 | 187.5, 250 | 312.5.
    expect(result.damageByCycle).toEqual([3000, 3000, 2000])
  })
})

describe('talking to the kernel', () => {
  it('passes the enemy setup and each enemy\'s own state, and reuses answers', () => {
    kernel.requests.length = 0
    const { b } = battle({ enemyCount: 3, cycles: 5, weaknesses: ['Ice'], policy: [{ unit: 'a', use: 'skill', when: [] }, ...basicOnly] })
    const result = b.run()
    expect(kernel.requests[0]!.enemy).toEqual({ count: 3, level: 95, maxToughness: 480, resistance: 0.2, elementalWeak: false, weaknessBroken: false })
    // Two distinct states in the whole battle: marked and not marked.
    expect(result.kernelCalls).toBe(2)
  })

  // The battle's answer cache is keyed by the parts of a request that state can change (`askKernel`, perf 2026-12-07): each part
  // here alternates between two values from one Basic ATK to the next, so a key that missed it would reuse the first answer.
  describe('the answer cache tells apart every part of a request that state can change', () => {
    type Part = 'attacker-conditionals' | 'attacker-light-cone' | 'sets' | 'buffs' | 'teammate-conditionals' | 'teammate-light-cone'
      | 'team-relic-set' | 'team-ornament-set' | 'extra-hits'
    const run = (part: Part) => {
      let phase = 0
      const on = (p: Part) => part === p && phase === 1
      const attackerKit: Kit = {
        ...Striker,
        create: (bt, self) => {
          const base = Striker.create(bt, self)
          return {
            ...base,
            actions: { basic: { ...base.actions.basic!, use: () => { phase = 1 - phase; base.actions.basic!.use() } } },
            attackerState: () => ({
              ...(on('attacker-conditionals') && { characterConditionals: { p: 1 } }),
              ...(on('buffs') && { injectedBuffs: [{ stat: 'ATK_PERCENT', value: 0.1, target: 'self', label: 'test' }] }),
            }),
          }
        },
      }
      const teammateKit: Kit = {
        ...Striker,
        create: (bt, self) => ({
          ...Striker.create(bt, self),
          teammateState: () => ({
            ...(on('teammate-conditionals') && { characterConditionals: { p: 1 } }),
            ...(on('extra-hits') && { extraHits: [{ id: 'x', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 } as ExtraHit] }),
          }),
        }),
      }
      const lightCone = (state: () => object) => ({ kind: 'lightCone' as const, id: 'lc', name: 'lc', create: () => state() })
      const attackerGear = lightCone(() => ({
        attackerState: () => ({ ...(on('attacker-light-cone') && { lightConeConditionals: { p: 1 } }), ...(on('sets') && { setConditionals: { S: 1 } }) }),
      }))
      const teammateGear = lightCone(() => ({
        teammateState: () => ({
          ...(on('teammate-light-cone') && { lightConeConditionals: { p: 1 } }),
          ...(on('team-relic-set') && { teamRelicSet: 'R' }),
          ...(on('team-ornament-set') && { teamOrnamentSet: 'O' }),
        }),
      }))
      const seen = new Map<string, number>()
      const echo: DamageKernel = {
        actionDamage(request) {
          // One damage per distinct request (its JSON without the build), so a reused answer shows.
          const text = JSON.stringify({ ...request, build: undefined })
          if (seen.has(text)) throw new Error('the battle asked the same request twice')
          seen.set(text, seen.size)
          return fakeResult({ BASIC: [{ damage: 1000 * (1 + seen.size), scaling: 1 }] })
        },
      }
      const { b, dealt } = battle({
        members: [
          { ...striker('a'), kit: attackerKit, equipment: { lightCone: attackerGear, sets: [] } },
          { ...striker('b', 1), kit: teammateKit, equipment: { lightCone: teammateGear, sets: [] } },
        ],
        kernel: echo,
        cycles: 4,
      })
      const result = b.run()
      return { calls: result.kernelCalls, damage: dealt.filter((d) => d.attacker === 'a').map((d) => d.damage) }
    }
    it('the attacker (two members whose requests differ only in who attacks)', () => {
      const seen = new Map<string, number>()
      const echo: DamageKernel = {
        actionDamage(request) {
          const text = JSON.stringify({ ...request, build: undefined })
          if (!seen.has(text)) seen.set(text, seen.size)
          return fakeResult({ BASIC: [{ damage: 1000 * (1 + seen.get(text)!), scaling: 1 }] })
        },
      }
      const other = striker('b', 90)
      const { b, dealt } = battle({
        members: [striker('a'), { ...other, kernel: { ...other.kernel, unit: { ...other.kernel.unit, characterId: 'striker2' } } }],
        policy: [...basicOnly, { unit: 'b', use: 'basic', when: [] }],
        kernel: echo,
        cycles: 2,
      })
      const result = b.run()
      expect(result.kernelCalls).toBe(2)
      const by = (who: string) => [...new Set(dealt.filter((d) => d.attacker === who).map((d) => d.damage))]
      expect(by('a')).toEqual([1000])
      expect(by('b')).toEqual([2000])
    })
    for (const part of ['attacker-conditionals', 'attacker-light-cone', 'sets', 'buffs', 'teammate-conditionals', 'teammate-light-cone',
      'team-relic-set', 'team-ornament-set', 'extra-hits'] as const) {
      it(part, () => {
        const { calls, damage } = run(part)
        expect(calls).toBe(2)
        // a's Basic ATKs alternate between the two requests: 2,000 (part on, asked first) and 3,000 (b, at SPD 1, never acts).
        expect(damage.length).toBeGreaterThanOrEqual(4)
        damage.forEach((d, i) => expect(d).toBe(i % 2 === 0 ? 2000 : 3000))
      })
    }
  })
})

/**
 * A made-up character whose Basic ATK is two hits with different buffs, as Tribbie's follow-up is: a main
 * hit (hit 0) and an Additional DMG hit (hit 1) that a Follow-up DMG bonus does not reach. Its Skill
 * names a hit and reads enemy HP, so the tests can check both.
 */
const Duo: Kit = {
  characterId: 'duo',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () => {
            battle.attack({
              attacker: self.key,
              ability: 'BASIC',
              parts: [{ shape: 'aoe', scaling: 1, hit: 0 }, { shape: 'single', scaling: 0.5, hit: 1 }],
            })
          }),
      },
      skill: {
        kind: 'skill',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'skill', 'skill', () => {
            // The enemy with the most HP left among those the first part reached gets the second part.
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'blast', scaling: 1, adjacent: 0.5, hit: 0 }] })
            const hit = battle.enemies.ids.filter((e) => battle.enemyHp(e).current < battle.enemyHp(e).max)
            const highest = hit.reduce((best, e) => (battle.enemyHp(e).current > battle.enemyHp(best).current ? e : best))
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, target: highest, hit: 1 }] })
          }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const duo = (kit: Kit = Duo): MemberSetup => ({ ...striker('a'), kit })

/** Hit 0 is worth 1,000 per 100% and hit 1 is worth 3,000 per 100%. */
const duoKernel: DamageKernel & { calls: number } = {
  calls: 0,
  actionDamage() {
    this.calls += 1
    return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }, { damage: 1500, scaling: 0.5 }] })
  },
}

/** A Basic ATK that is one single-target part naming `hit` of `ability`. */
const probe = (ability: string, hit: number, scaling = 1): Kit => ({
  ...Duo,
  create: (battle, self) => ({
    ...Duo.create(battle, self),
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () => {
            battle.attack({ attacker: self.key, ability, parts: [{ shape: 'single', scaling, hit }] })
          }),
      },
    },
  }),
})

describe('per-hit pricing', () => {
  const basicRule: Rule[] = [{ unit: 'a', use: 'basic', when: [] }]

  it('prices each part by its own hit: damage per 100% differs between the hits of one ability', () => {
    const { b, dealt } = battle({ members: [duo()], enemyCount: 3, kernel: duoKernel, policy: basicRule })
    b.run()
    // Hit 0 to all three at 100%: 1,000 each. Hit 1 to the middle enemy at 50%: 1,500.
    expect(Object.fromEntries(dealt.map((d) => [d.enemy, d.damage]))).toEqual({ enemy1: 1000, enemy2: 2500, enemy3: 1000 })
    expect(dealt.find((d) => d.enemy === 'enemy2')!.scaling).toBe(1.5)
  })

  it('one rate for the whole ability would have been wrong here', () => {
    // (1000 + 1500) / (1 + 0.5) = 1,666.7 per 100%. The off-target enemies would have taken 1,666.7, not 1,000.
    expect((1000 + 1500) / 1.5).not.toBeCloseTo(1000, 0)
  })

  it('scales a hit by the part\'s multiple, not by the multiple the kernel used', () => {
    const { b, dealt } = battle({ members: [duo(probe('BASIC', 1, 0.25))], kernel: duoKernel, policy: basicRule })
    b.run()
    expect(dealt.map((d) => d.damage)).toEqual([750]) // 3,000 per 100% x 25%
  })

  it('asks the kernel once for all hits of an attack, and reuses the answer', () => {
    duoKernel.calls = 0
    const { b } = battle({ members: [duo()], kernel: duoKernel, cycles: 3, policy: basicRule })
    const result = b.run()
    expect(result.kernelCalls).toBe(1)
    expect(duoKernel.calls).toBe(1)
  })

  const runWith = (answer: ReturnType<typeof fakeResult>, ability: string, hit: number) => {
    const { b } = battle({ members: [duo(probe(ability, hit))], kernel: { actionDamage: () => answer }, policy: basicRule })
    return () => b.run()
  }

  it('an ability the kernel does not have is an error that lists the abilities it has', () => {
    expect(runWith(fakeResult({ BASIC: [{ damage: 1, scaling: 1 }], SKILL: [] }), 'FUA', 0)).toThrow(/no ability "FUA" for a \(it has: BASIC, SKILL\)/)
  })

  it('a hit the kernel does not have is an error that says how many it has', () => {
    expect(runWith(fakeResult({ BASIC: [{ damage: 1, scaling: 1 }] }), 'BASIC', 1)).toThrow(/a's BASIC attack names hit 1, but the kernel has 1 hit for BASIC/)
    expect(runWith(fakeResult({ BASIC: [] }), 'BASIC', 0)).toThrow(/names hit 0, but the kernel has 0 hits for BASIC/)
  })

  it('a hit with no multiple from the kernel cannot be priced, and says so', () => {
    expect(runWith(fakeResult({ BASIC: [{ damage: 5 }] }), 'BASIC', 0)).toThrow(/BASIC hit 0 has no ATK, HP or DEF multiple/)
  })

  it('a negative or fractional hit position is an error', () => {
    const ok = fakeResult({ BASIC: [{ damage: 1, scaling: 1 }] })
    expect(runWith(ok, 'BASIC', -1)).toThrow(/names hit -1/)
    expect(runWith(ok, 'BASIC', 0.5)).toThrow(/names hit 0.5/)
  })
})

describe('enemy HP in a battle', () => {
  const small = { ...profile, hp: 3000 }
  const { hp: _hp, ...noHpProfile } = profile
  const basicRule: Rule[] = [{ unit: 'a', use: 'basic', when: [] }]

  it('every hit lowers the hit enemy\'s current HP by what it dealt, and max HP stays', () => {
    const { b, dealt } = battle({ members: [duo()], enemyCount: 3, kernel: duoKernel, profile: small, policy: basicRule })
    expect(b.enemyHp('enemy2')).toEqual({ current: 3000, max: 3000 })
    b.run()
    const taken = (enemy: string) => dealt.filter((d) => d.enemy === enemy).reduce((sum, d) => sum + d.damage, 0)
    expect(b.enemyHp('enemy1')).toEqual({ current: 3000 - taken('enemy1'), max: 3000 })
    expect(b.enemyHp('enemy2')).toEqual({ current: 3000 - taken('enemy2'), max: 3000 })
    expect(b.enemyHp('enemy2').current).toBe(500)
  })

  it('goes below 0 and nothing reacts: the battle runs on and damage is unchanged', () => {
    const { b, dealt } = battle({ members: [duo()], kernel: duoKernel, profile: small, cycles: 3, policy: basicRule })
    const result = b.run()
    // 3 turns of 1,000 + 1,500 against 3,000 HP.
    expect(b.enemyHp('enemy1').current).toBe(3000 - 3 * 2500)
    expect(b.enemyHp('enemy1').current).toBeLessThan(0)
    expect(dealt.map((d) => d.damage)).toEqual([2500, 2500, 2500])
    expect(result.totalDamage).toBe(7500)
    expect(result.downed).toEqual([])
  })

  it('a kit can read it: the Skill\'s second part goes to the enemy with the most HP among those it hit', () => {
    const { b, dealt } = battle({ members: [duo()], enemyCount: 3, kernel: duoKernel, profile: small, policy: [{ unit: 'a', use: 'skill', when: [] }] })
    b.run()
    // The blast hit all three: the middle one took 1,000 and each side 500 (0.5 x 1,000). The sides have the most
    // HP left, and the first of them is enemy1, so it takes the 3,000-per-100% hit.
    expect(dealt.filter((d) => d.enemy === 'enemy1').map((d) => d.damage)).toEqual([500, 3000])
    expect(dealt.filter((d) => d.enemy === 'enemy2').map((d) => d.damage)).toEqual([1000])
  })

  it('without HP in the profile the battle runs, and asking for HP is an error', () => {
    const { b } = battle({ members: [duo()], kernel: duoKernel, profile: noHpProfile, policy: basicRule })
    expect(() => b.run()).not.toThrow()
    expect(() => b.enemyHp('enemy1')).toThrow(/profile "generic-moc" has no "hp"/)
  })
})

describe('highestHpAmong: the undecided tie-break is guarded', () => {
  // Three enemies, enemy2 is the primary. 1,000 damage per 100% on an enemy with no mark, 2,000 on a marked one
  // (the fake kernel above). Setting HP directly keeps the cases small.
  const ids = ['enemy1', 'enemy2', 'enemy3']
  const pricing = { attacker: 'a', ability: 'BASIC', hit: 0 }
  const setup = () => {
    kernel.requests.length = 0
    return battle({ enemyCount: 3 }).b
  }
  const mark = (b: Battle, enemy: string) => b.applyDebuff({ id: 'test.mark', target: enemy, source: 'a' })

  it('does no pricing when no enemy is tied for the highest HP', () => {
    const b = setup()
    b.enemies.takeDamage('enemy1', 10)
    b.enemies.takeDamage('enemy2', 20)
    expect(b.highestHpAmong(ids, pricing)).toBe('enemy3')
    expect(kernel.requests).toHaveLength(0)
    expect(b.run().warnings).toEqual([])
  })

  it('does no pricing when the primary is among the tied: that rule is decided', () => {
    const b = setup()
    mark(b, 'enemy1') // would price differently, if anyone asked
    expect(b.highestHpAmong(ids, pricing)).toBe('enemy2')
    expect(kernel.requests).toHaveLength(0)
    expect(b.run().warnings).toEqual([])
  })

  it('takes the first in standing order whatever order the candidates come in, and prices without a warning when the tied price the same', () => {
    const b = setup()
    b.enemies.takeDamage('enemy2', 100)
    expect(b.highestHpAmong(['enemy3', 'enemy2', 'enemy1'], pricing)).toBe('enemy1')
    expect(kernel.requests.length).toBeGreaterThan(0)
    expect(b.run().warnings).toEqual([])
  })

  it('ties are read within the HP tolerance, as a share of the top HP', () => {
    const b = setup()
    const top = b.enemyHp('enemy1').current
    b.enemies.takeDamage('enemy2', 100)
    b.enemies.takeDamage('enemy3', top * HP_TIE * 0.5)
    mark(b, 'enemy3')
    expect(b.highestHpAmong(ids, pricing)).toBe('enemy1')
    expect(b.run().warnings).toHaveLength(1)
  })

  it('warns once per attacker, ability, hit and tied set, with a count, when the tied price differently', () => {
    const b = setup()
    b.enemies.takeDamage('enemy2', 100)
    mark(b, 'enemy3')
    for (let i = 0; i < 3; i++) expect(b.highestHpAmong(ids, pricing)).toBe('enemy1')
    // Another hit of the same ability is another entry.
    b.highestHpAmong(ids, { ...pricing, hit: 0, ability: 'SKILL' })
    const { warnings } = b.run()
    expect(warnings).toHaveLength(2)
    expect(warnings.every((w) => w.severity === 'warning' && w.code === 'undecided-tie')).toBe(true)
    const basic = warnings[0]!.message
    expect(basic).toContain("a's BASIC hit 0")
    expect(basic).toContain('enemy1, enemy3 tied')
    expect(basic).toContain('enemy1 1000.000, enemy3 2000.000')
    expect(basic).toContain('went to enemy1')
    expect(basic).toMatch(/First at AV 0\.0, cycle 1; 3 times in this battle/)
    expect(basic).toContain('DESIGN.md, "Known approximations"')
    expect(warnings[1]!.message).toContain("a's SKILL hit 0")
    expect(warnings[1]!.message).toContain('1 time in this battle')
  })

  it('records the battle time of the first occurrence', () => {
    const b = battle({ enemyCount: 3, cycles: 2 }).b
    b.enemies.takeDamage('enemy2', 100)
    mark(b, 'enemy3')
    let at = Number.NaN
    b.timeline.bus.on('turnStart', (t) => {
      if (t.cycle === 2 && Number.isNaN(at)) {
        at = t.at
        b.highestHpAmong(ids, pricing)
      }
    })
    const { warnings } = b.run()
    expect(warnings).toHaveLength(1)
    expect(warnings[0]!.message).toContain(`First at AV ${at.toFixed(1)}, cycle 2; 1 time in this battle`)
  })
})

describe('existing battles are quiet', () => {
  it('a battle of identical enemies that never reaches an undecided tie has no warnings', () => {
    const { b } = battle({ enemyCount: 3, cycles: 5, policy: [{ unit: 'a', use: 'skill', when: [] }, ...basicOnly] })
    expect(b.run().warnings).toEqual([])
  })
})

describe('injected buffs in the kernel request (K15a)', () => {
  const buff = (stat: InjectedBuff['stat'], value: number, target: InjectedBuff['target']): InjectedBuff => ({ stat, value, target })
  /** A Striker whose states carry the given injected buffs. */
  const withBuffs = (own?: InjectedBuff[], asTeammate?: InjectedBuff[]): Kit => ({
    ...Striker,
    create: (b, self) => ({
      ...Striker.create(b, self),
      attackerState: () => ({ injectedBuffs: own }),
      teammateState: () => ({ injectedBuffs: asTeammate }),
    }),
  })
  const sent = (members: MemberSetup[]) => {
    const requests: DamageRequest[] = []
    const { b } = battle({ members, kernel: { actionDamage: (r) => (requests.push(r), kernel.actionDamage(r)) } })
    b.run()
    return requests
  }

  it('sends the attacker\'s own buffs, and a teammate\'s buffs aimed at the team', () => {
    const own = [buff('CRIT_RATE', -0.1, 'self')]
    const mate = [buff('TRUE_DMG', -0.12, 'team'), buff('HP', 480, 'team')]
    const requests = sent([{ ...striker('a'), kit: withBuffs(own) }, { ...striker('b', 1), kit: withBuffs(undefined, mate) }])
    expect(requests[0]!.injectedBuffs).toEqual([...own, ...mate])
  })

  it('drops a teammate\'s buff aimed at that teammate itself', () => {
    const mate = [buff('TRUE_DMG', 0.24, 'self'), buff('CRIT_DMG', 0.3, 'team')]
    const requests = sent([{ ...striker('a'), kit: withBuffs() }, { ...striker('b', 1), kit: withBuffs(undefined, mate) }])
    expect(requests[0]!.injectedBuffs).toEqual([buff('CRIT_DMG', 0.3, 'team')])
  })

  it('leaves the request without the field when nobody injects anything', () => {
    const requests = sent([striker('a'), striker('b', 1)])
    expect(requests[0]).not.toHaveProperty('injectedBuffs')
  })

  it('the buffs are part of the request JSON the cache keys on', () => {
    const requests = sent([{ ...striker('a'), kit: withBuffs([buff('DMG_PERCENT', 0.1, 'self')]) }])
    expect(JSON.stringify(requests[0])).toContain('"DMG_PERCENT"')
  })
})

describe('combatStats: the kernel\'s in-combat stats for a member', () => {
  const stats = { ...ZERO_STATS, ATK: 3210, HP: 40000, DEF: 900, SPD: 134, CR: 0.7, CD: 1.5, RES: 0.1, BE: 0.4 }
  const statKernel: DamageKernel & { requests: DamageRequest[] } = {
    requests: [],
    actionDamage(request) {
      this.requests.push(request)
      return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] }, request.attacker.characterConditionals?.big ? { ...stats, ATK: 9999 } : stats)
    },
  }

  it('returns the stats of the kernel result the runner prices with, as a copy, through the same cache', () => {
    statKernel.requests.length = 0
    const { b } = battle({ kernel: statKernel })
    const first = b.combatStats('a')
    expect(first).toEqual(stats)
    first.ATK = 1
    expect(b.combatStats('a').ATK).toBe(3210)
    b.member('a').instance.actions.basic!.use()
    expect(statKernel.requests).toHaveLength(1) // combatStats and the attack share one cached request
  })

  it('is for the member as the attacker: it carries that member\'s own state', () => {
    const big: Kit = { ...Striker, create: (bt, self) => ({ ...Striker.create(bt, self), attackerState: () => ({ characterConditionals: { big: true } }) }) }
    const { b } = battle({ members: [striker('a'), { ...striker('b', 90), kit: big }], kernel: statKernel })
    expect(b.combatStats('a').ATK).toBe(3210)
    expect(b.combatStats('b').ATK).toBe(9999)
    expect(() => b.combatStats('nobody')).toThrow(/No member/)
  })

  it('throws a clear error, not a loop, when a kit asks from its own attackerState or teammateState', () => {
    const fromAttackerState: Kit = {
      ...Striker,
      create: (bt, self) => {
        const base = Striker.create(bt, self)
        return { ...base, attackerState: () => ({ characterConditionals: { atk: bt.combatStats(self.key).ATK } }) }
      },
    }
    const { b } = battle({ members: [{ ...striker('a'), kit: fromAttackerState }], kernel: statKernel })
    expect(() => b.combatStats('a')).toThrow(/must not ask the kernel from its own attackerState or teammateState/)

    const fromTeammateState: Kit = {
      ...Striker,
      create: (bt, self) => ({ ...Striker.create(bt, self), teammateState: () => ({ characterConditionals: { atk: bt.combatStats(self.key).ATK } }) }),
    }
    const two = battle({ members: [striker('a'), { ...striker('b', 90), kit: fromTeammateState }], kernel: statKernel })
    expect(() => two.b.combatStats('a')).toThrow(/while the battle was collecting/)
    // The guard resets: asking from an action afterwards works for a kit that does not loop.
    const ok = battle({ kernel: statKernel })
    expect(ok.b.combatStats('a').ATK).toBe(3210)
  })
})

describe('kernelHits: the kernel\'s hit list for an ability, public', () => {
  /** BASIC has two hits; a marked enemy doubles them (the enemy's state is read). */
  const twoHits: DamageKernel & { requests: DamageRequest[] } = {
    requests: [],
    actionDamage(request) {
      this.requests.push(request)
      const boost = request.attacker.characterConditionals?.targetMarked ? 2 : 1
      return fakeResult({ BASIC: [{ damage: 1000 * boost, scaling: 1 }, { damage: 300 * boost, scaling: 0.5 }], HEAL: [{ damage: 77, output: 'HEAL' }] })
    },
  }

  it('returns every hit of the ability, in the kernel\'s order, as copies, from the cache attack prices with', () => {
    twoHits.requests.length = 0
    const { b } = battle({ kernel: twoHits, enemyCount: 2 })
    const hits = b.kernelHits('a', 'BASIC')
    expect(hits).toEqual([{ damage: 1000, scaling: 1 }, { damage: 300, scaling: 0.5 }])
    expect(b.kernelHits('a', 'HEAL')).toEqual([{ damage: 77, output: 'HEAL' }])
    hits[0]!.damage = 1
    hits.pop()
    expect(b.kernelHits('a', 'BASIC')).toEqual([{ damage: 1000, scaling: 1 }, { damage: 300, scaling: 0.5 }])
    b.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 1 }] })
    expect(twoHits.requests).toHaveLength(1)
  })

  it('is against the named enemy in its current state (default: the primary target)', () => {
    const { b } = battle({ kernel: twoHits, enemyCount: 2 })
    const [first, second] = b.enemies.ids
    b.applyDebuff({ id: 'striker.mark', target: second!, source: 'a' })
    expect(b.kernelHits('a', 'BASIC')[0]!.damage).toBe(first === b.primary ? 1000 : 2000)
    expect(b.kernelHits('a', 'BASIC', second)[0]!.damage).toBe(2000)
    expect(b.kernelHits('a', 'BASIC', first)[0]!.damage).toBe(1000)
  })

  it('stops with an error for an unknown ability, member or enemy, and when asked from a kit state', () => {
    const { b } = battle({ kernel: twoHits })
    expect(() => b.kernelHits('a', 'SKILL')).toThrow(/no ability "SKILL"/)
    expect(() => b.kernelHits('nobody', 'BASIC')).toThrow(/No member/)
    expect(() => b.kernelHits('a', 'BASIC', 'enemy99')).toThrow(/not an enemy/)
    const looping: Kit = { ...Striker, create: (bt, self) => ({ ...Striker.create(bt, self), attackerState: () => ({ characterConditionals: { n: bt.kernelHits(self.key, 'BASIC').length } }) }) }
    const loop = battle({ members: [{ ...striker('a'), kit: looping }], kernel: twoHits })
    expect(() => loop.b.kernelHits('a', 'BASIC')).toThrow(/must not ask the kernel/)
  })
})

describe('extra hits for teammates (K23)', () => {
  const hit = (id: string, multiple = 1): ExtraHit => ({ id, damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple })
  const giving = (hits: ExtraHit[] | undefined): Kit => ({
    ...Striker,
    create: (bt, self) => ({ ...Striker.create(bt, self), teammateState: () => ({ ...(hits && { extraHits: hits }) }) }),
  })
  /** 1,000 per 100% on the ordinary hit; the extra hits come back as ability EXTRA at 700 per 100%. */
  const extraKernel = (requests: DamageRequest[] = []): DamageKernel => ({
    actionDamage(request) {
      requests.push(request)
      return fakeResult({
        BASIC: [{ damage: 1000, scaling: 1 }],
        ...(request.extraHits && { EXTRA: request.extraHits.map((h) => ({ damage: 700 * h.multiple, scaling: h.multiple })) }),
      })
    },
  })

  it('merges every teammate\'s extra hits into the attacker\'s request, in teammate order; none leaves the field out', () => {
    const requests: DamageRequest[] = []
    const { b } = battle({
      members: [striker('a'), { ...striker('b', 90), kit: giving([hit('b.one'), hit('b.two', 0.5)]) }, { ...striker('c', 80), kit: giving([hit('c.one')]) }],
      kernel: extraKernel(requests),
    })
    b.member('a').instance.actions.basic!.use()
    expect(requests[0]!.extraHits!.map((h) => h.id)).toEqual(['b.one', 'b.two', 'c.one'])
    expect(b.extraHitIndex('a', 'b.two')).toBe(1)
    expect(b.extraHitIndex('a', 'c.one')).toBe(2)
    expect(() => b.extraHitIndex('a', 'nobody.one')).toThrow(/No extra hit "nobody.one" for a/)

    const plain = battle({ members: [striker('a'), striker('b', 90)], kernel: extraKernel(requests) })
    requests.length = 0
    plain.b.member('a').instance.actions.basic!.use()
    expect(requests[0]).not.toHaveProperty('extraHits')
  })

  it('a bare attack of ability EXTRA is priced per 100% from the named extra hit and credited to the attacker, with no action', () => {
    const { b, dealt } = battle({
      members: [striker('a'), { ...striker('b', 90), kit: giving([hit('b.one')]) }],
      kernel: extraKernel(),
    })
    const total = b.attack({ attacker: 'a', ability: 'EXTRA', parts: [{ shape: 'single', scaling: 0.8, hit: b.extraHitIndex('a', 'b.one'), additional: true }] })
    expect(total).toBeCloseTo(560, 9)
    expect(dealt).toHaveLength(1)
    expect(dealt[0]).toMatchObject({ attacker: 'a', ability: 'EXTRA', damage: expect.closeTo(560, 9) })
    expect(b.actionSerialInProgress).toBeUndefined()
  })

  it('the same id from two teammates is an error', () => {
    const { b } = battle({
      members: [striker('a'), { ...striker('b', 90), kit: giving([hit('x')]) }, { ...striker('c', 80), kit: giving([hit('x')]) }],
      kernel: extraKernel(),
    })
    expect(() => b.member('a').instance.actions.basic!.use()).toThrow(/extra hit with the id "x"/)
  })

  it('without an extra hit the kernel has no EXTRA ability: asking for it is the usual error', () => {
    const { b } = battle({ members: [striker('a'), striker('b', 90)], kernel: extraKernel() })
    expect(() => b.attack({ attacker: 'a', ability: 'EXTRA', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })).toThrow(/no ability "EXTRA"/)
  })

  describe('the attacker\'s own extra hits (AttackerState.extraHits, local fork 2026-12-10: Cerydra)', () => {
    const owning = (hits: ExtraHit[]): Kit => ({
      ...Striker,
      create: (bt, self) => ({ ...Striker.create(bt, self), attackerState: () => ({ extraHits: hits }) }),
    })

    it('come first in its own request, before the teammates\' ones, and are priced on its stats', () => {
      const requests: DamageRequest[] = []
      const { b, dealt } = battle({
        members: [{ ...striker('a'), kit: owning([hit('a.own', 1)]) }, { ...striker('b', 90), kit: giving([hit('b.one')]) }],
        kernel: extraKernel(requests),
      })
      b.member('a').instance.actions.basic!.use()
      expect(requests[0]!.extraHits!.map((h) => h.id)).toEqual(['a.own', 'b.one'])
      expect(b.extraHitIndex('a', 'a.own')).toBe(0)
      expect(b.extraHitIndex('a', 'b.one')).toBe(1)
      const total = b.attack({ attacker: 'a', ability: 'EXTRA', parts: [{ shape: 'single', scaling: 0.6, hit: b.extraHitIndex('a', 'a.own'), additional: true }] })
      expect(total).toBeCloseTo(420, 9)
      expect(dealt.at(-1)).toMatchObject({ attacker: 'a', ability: 'EXTRA' })
    })

    it('are not a teammate\'s: another attacker\'s request leaves them out', () => {
      const requests: DamageRequest[] = []
      const { b } = battle({
        members: [{ ...striker('a'), kit: owning([hit('a.own')]) }, striker('b', 90)],
        kernel: extraKernel(requests),
      })
      requests.length = 0
      b.member('b').instance.actions.basic!.use()
      expect(requests[0]).not.toHaveProperty('extraHits')
      expect(() => b.extraHitIndex('b', 'a.own')).toThrow(/No extra hit "a.own" for b/)
    })

    it('the same id as a teammate\'s is an error', () => {
      const { b } = battle({
        members: [{ ...striker('a'), kit: owning([hit('x')]) }, { ...striker('b', 90), kit: giving([hit('x')]) }],
        kernel: extraKernel(),
      })
      expect(() => b.member('a').instance.actions.basic!.use()).toThrow(/extra hit with the id "x"/)
    })

    // With the wearer's own gear's extra hits (AttackerEquipmentState.extraHits, branch acc3-gear: Long May Rainbows Adorn the Sky).
    // Integration acct-integration 2026-12-11: the request and Battle.extraHitIndex list the same order, kit's own, gear's, teammates'.
    const gearWith = (hits: ExtraHit[]): NonNullable<MemberSetup['equipment']> => ({
      lightCone: { kind: 'lightCone', id: 'gear', name: 'gear', create: () => ({ attackerState: () => ({ extraHits: hits }) }) },
      sets: [],
    })

    it('with the wearer\'s gear\'s extra hits: kit\'s own, then gear\'s, then teammates\', in the request and in extraHitIndex', () => {
      const requests: DamageRequest[] = []
      const { b } = battle({
        members: [
          { ...striker('a'), kit: owning([hit('a.own')]), equipment: gearWith([hit('a.gear', 2)]) },
          { ...striker('b', 90), kit: giving([hit('b.one')]) },
        ],
        kernel: extraKernel(requests),
      })
      b.member('a').instance.actions.basic!.use()
      expect(requests[0]!.extraHits!.map((h) => h.id)).toEqual(['a.own', 'a.gear', 'b.one'])
      expect(['a.own', 'a.gear', 'b.one'].map((id) => b.extraHitIndex('a', id))).toEqual([0, 1, 2])
      // The gear's hit at 50%: the kernel's 1,400 for multiple 2 is 700 per 100%, so 350, credited to the wearer.
      const total = b.attack({ attacker: 'a', ability: 'EXTRA', parts: [{ shape: 'single', scaling: 0.5, hit: b.extraHitIndex('a', 'a.gear'), additional: true }] })
      expect(total).toBeCloseTo(350, 9)
    })

    it('the same id from the kit and its gear is an error', () => {
      const { b } = battle({ members: [{ ...striker('a'), kit: owning([hit('x')]), equipment: gearWith([hit('x')]) }], kernel: extraKernel() })
      expect(() => b.member('a').instance.actions.basic!.use()).toThrow(/extra hit with the id "x"/)
    })
  })

  describe('an extra hit of another element than the attacker\'s is priced against the weakness to ITS element', () => {
    /** EXTRA per 100%: 700, +300 when the request's enemy is weak. Records each request. */
    const weakKernel = (requests: DamageRequest[]): DamageKernel => ({
      actionDamage(request) {
        requests.push(request)
        const weak = request.enemy?.elementalWeak === true
        return fakeResult({
          BASIC: [{ damage: weak ? 1200 : 1000, scaling: 1 }],
          ...(request.extraHits && { EXTRA: request.extraHits.map((h) => ({ damage: (weak ? 1000 : 700) * h.multiple, scaling: h.multiple })) }),
        })
      },
    })
    const elationHit = (id: string, element?: ExtraHit['element']): ExtraHit => ({ id, damageType: 'ELATION', multiple: 1, punchline: 10, ...(element && { element }) })
    const price = (weaknesses: BattleSetup['weaknesses'], hits: ExtraHit[]) => {
      const requests: DamageRequest[] = []
      const { b } = battle({ members: [striker('a'), { ...striker('b', 90), kit: giving(hits) }], kernel: weakKernel(requests), weaknesses })
      const prices = hits.map((h) => b.attack({ attacker: 'a', ability: 'EXTRA', parts: [{ shape: 'single', scaling: 1, hit: b.extraHitIndex('a', h.id), additional: true }] }))
      const basic = b.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
      return { prices, basic, requests, b }
    }

    it('the attacker (Fire) is weak and Ice is not: the Ice hit comes from a second request without the weakness', () => {
      const { prices, basic, requests } = price(['Fire'], [elationHit('own'), elationHit('ice', 'Ice'), elationHit('fire', 'Fire')])
      expect(prices).toEqual([1000, 700, 1000])
      expect(basic).toBe(1200) // the attacker's own hits keep the attacker's weakness
      expect(requests.map((r) => r.enemy?.elementalWeak)).toEqual([true, false])
    })

    it('the other way round (Ice weak, the attacker not): the Ice hit is priced weak', () => {
      const { prices, basic, requests, b } = price(['Ice'], [elationHit('own'), elationHit('ice', 'Ice')])
      expect(prices).toEqual([700, 1000])
      expect(basic).toBe(1000)
      expect(requests.map((r) => r.enemy?.elementalWeak)).toEqual([false, true])
      // kernelHits reads the same merged answer.
      expect(b.kernelHits('a', 'EXTRA').map((h) => h.damage)).toEqual([700, 1000])
    })

    it('weak to all, or no hit with another weakness: one request, as before', () => {
      expect(price('all', [elationHit('ice', 'Ice')]).requests).toHaveLength(1)
      expect(price(['Fire', 'Ice'], [elationHit('ice', 'Ice')]).requests).toHaveLength(1)
      expect(price(['Fire'], [elationHit('own'), elationHit('fire', 'Fire')]).requests).toHaveLength(1)
    })
  })

  it('extra hits are part of the request the cache keys on', () => {
    const requests: DamageRequest[] = []
    const { b } = battle({ members: [striker('a'), { ...striker('b', 90), kit: giving([hit('x', 0.8)]) }], kernel: extraKernel(requests) })
    b.member('a').instance.actions.basic!.use()
    expect(JSON.stringify(requests[0])).toContain('"extraHits"')
  })
})

describe('the additional flag on a part', () => {
  it('changes no number: a flagged part prices as the same unflagged one', () => {
    const run = (additional: boolean) => {
      const { b, dealt } = battle()
      b.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'single', scaling: 0.5, hit: 0, ...(additional && { additional: true }) }] })
      return dealt[0]!.damage
    }
    expect(run(true)).toBe(run(false))
  })
})

describe('technique per member (K31)', () => {
  const told: Record<string, boolean> = {}
  const Spy: Kit = {
    ...Striker,
    create: (battle, self) => ({ ...Striker.create(battle, self), onBattleStart: ({ techniques }) => { told[self.key] = techniques } }),
  }
  const spy = (key: string, technique?: boolean): MemberSetup => ({ ...striker(key), kit: Spy, ...(technique !== undefined && { technique }) })

  it('a member without a setting gets the battle default; a member with one gets its own', () => {
    const members = [spy('a'), spy('b', true), spy('c', false)]
    for (const techniques of [true, false]) {
      battle({ members, policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })), start: { energy: 0, skillPoints: 3, techniques } }).b.run()
      expect(told).toEqual({ a: techniques, b: true, c: false })
    }
  })
})

describe('the action log carries when, how much and Skill Points (results format, decision 6)', () => {
  it('records the action value, cycle, damage and Skill Points before and after each action', () => {
    const { b } = battle({
      cycles: 2,
      start: { energy: 0, skillPoints: 1, techniques: true },
      policy: [
        { unit: 'a', use: 'skill', when: [{ what: 'team.skill_points', min: 1 }] },
        { unit: 'a', use: 'basic', when: [] },
      ],
    })
    const result = b.run()
    const [first, second] = result.actions
    // 100 SPD acts at action value 100. Skill: 200% blast, 1,000 per 100% doubled by the mark it applies first = 4,000. It spends the one point.
    expect(first).toMatchObject({ action: 'skill', kind: 'skill', at: 100, cycle: 1, damage: 4000, skillPointsBefore: 1, skillPointsAfter: 0 })
    // Basic gains a point and hits for 2,000 (the enemy is marked).
    expect(second).toMatchObject({ action: 'basic', damage: 2000, skillPointsBefore: 0, skillPointsAfter: 1 })
    expect(second!.at).toBeGreaterThan(first!.at)
    for (const a of result.actions) expect(a.cycle).toBe(a.at <= 150 ? 1 : 2)
    // Everything dealt inside an action is in some action's damage: here, all of it.
    expect(result.actions.reduce((sum, a) => sum + a.damage, 0)).toBeCloseTo(result.totalDamage, 6)
  })

  it('damage per ability sums to the member total', () => {
    const { b } = battle({ cycles: 5, start: { energy: 0, skillPoints: 1, techniques: true }, policy: [{ unit: 'a', use: 'skill', when: [{ what: 'team.skill_points', min: 1 }] }, { unit: 'a', use: 'basic', when: [] }] })
    const result = b.run()
    expect(Object.keys(result.damageByAbility.a!).sort()).toEqual(['BASIC', 'SKILL'])
    const sum = Object.values(result.damageByAbility.a!).reduce((x, y) => x + y, 0)
    expect(sum).toBeCloseTo(result.damageByMember.a!, 6)
  })

  it('downedAt lists the same allies as downed, with when', () => {
    const { b } = battle()
    const result = b.run()
    expect(result.downedAt.map((d) => d.member)).toEqual(result.downed)
  })
})

describe('reaction damage in the action log (K35)', () => {
  it('credits damage booked in reaction to an action to that action, and a reaction to a reaction to the original', () => {
    const { b } = battle({ cycles: 2 })
    // A made-up Zone: after each of a's actions, 500 Additional DMG; that damage triggers another 250 (a reaction to a reaction).
    let reacting = false
    b.timeline.bus.on('actionUsed', () => {
      b.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'single', scaling: 0.5, hit: 0 }] })
    })
    b.timeline.bus.on('damageDealt', (e) => {
      if (reacting || e.scaling !== 0.5) return
      reacting = true
      b.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'single', scaling: 0.25, hit: 0 }] })
      reacting = false
    })
    const r = b.run()
    expect(r.actions).toHaveLength(2)
    // Each basic: 1000 own + 500 reaction + 250 reaction to the reaction. The log carries all of it.
    for (const x of r.actions) expect(x.damage).toBeCloseTo(1750, 6)
    expect(r.actions.reduce((sum, x) => sum + x.damage, 0) + r.unattributedDamage).toBeCloseTo(r.totalDamage, 6)
    expect(r.unattributedDamage).toBe(0)
    // Per-member and per-ability totals are what they always were.
    expect(r.damageByMember.a).toBeCloseTo(3500, 6)
    expect(r.damageByAbility.a!.BASIC).toBeCloseTo(3500, 6)
  })

  it('gives a follow-up that a listener performs its own line, with its own reactions', () => {
    const { b } = battle({ cycles: 1 })
    let fired = false
    b.timeline.bus.on('actionUsed', (e) => {
      if (e.kind === 'followUp') {
        b.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'single', scaling: 0.5, hit: 0 }] })
        return
      }
      if (fired) return
      fired = true
      b.performAction('a', 'fua', 'followUp', () => b.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }))
    })
    const r = b.run()
    const fua = r.actions.find((x) => x.kind === 'followUp')!
    expect(fua.damage).toBeCloseTo(1000 + 500, 6)
    expect(r.actions.filter((x) => x.kind === 'followUp')).toHaveLength(1)
    expect(r.actions.reduce((sum, x) => sum + x.damage, 0)).toBeCloseTo(r.totalDamage, 6)
  })

  it('reports damage that belongs to no action as unattributed', () => {
    const { b } = battle()
    b.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }) // before the battle: a Technique
    const r = b.run()
    expect(r.unattributedDamage).toBeCloseTo(1000, 6)
    expect(r.actions.reduce((sum, x) => sum + x.damage, 0) + r.unattributedDamage).toBeCloseTo(r.totalDamage, 6)
  })
})

describe('skill point cap and skillPointsChanged (Archer / Rin Tohsaka / Sparkle support)', () => {
  it('raiseSkillPointCap lifts the limit; gains clamp to it and report the actual delta', () => {
    const { b } = battle()
    const seen: EngineEvents['skillPointsChanged'][] = []
    b.timeline.bus.on('skillPointsChanged', (e) => seen.push(e))
    expect(b.skillPointCap).toBe(5)
    b.gainSkillPoints(5)
    expect(b.skillPoints).toBe(5)
    expect(seen.at(-1)).toMatchObject({ requested: 5, delta: 2, before: 3, after: 5 })
    b.raiseSkillPointCap(2)
    b.raiseSkillPointCap(2)
    expect(b.skillPointCap).toBe(9)
    b.gainSkillPoints(10)
    expect(b.skillPoints).toBe(9)
    expect(() => b.raiseSkillPointCap(-1)).toThrow()
  })

  it('spending emits a negative delta; `by` defaults to the actor of the action in progress', () => {
    const { b } = battle()
    const seen: EngineEvents['skillPointsChanged'][] = []
    b.timeline.bus.on('skillPointsChanged', (e) => seen.push(e))
    b.spendSkillPoints(2, 'someone')
    expect(seen.at(-1)).toMatchObject({ by: 'someone', requested: -2, delta: -2, after: 1 })
    b.performAction('a', 'skill', 'skill', () => b.spendSkillPoints(1))
    expect(seen.at(-1)).toMatchObject({ by: 'a', delta: -1, after: 0 })
    b.gainSkillPoints(1)
    expect(seen.at(-1)?.by).toBeUndefined()
  })

  it('waiveSkillPointCost (local fork 2026-12-10, Coup de Main): the waived points count as available, are spent first and consumed never', () => {
    const { b } = battle({ start: { energy: 0, skillPoints: 0, techniques: true } })
    const seen: EngineEvents['skillPointsChanged'][] = []
    b.timeline.bus.on('skillPointsChanged', (e) => seen.push(e))
    const skill = b.member('a').instance.actions.skill!
    expect(skill.canUse()).toBe(false)
    b.waiveSkillPointCost(1, () => {
      expect(b.skillPoints).toBe(1)
      expect(skill.canUse()).toBe(true)
      skill.use()
      expect(b.skillPoints).toBe(0)
    })
    expect(b.skillPoints).toBe(0)
    expect(seen).toEqual([])
    // With points in the pool: the waiver goes first, the rest is paid (one event, for the paid part only).
    b.gainSkillPoints(3)
    seen.length = 0
    b.waiveSkillPointCost(1, () => b.spendSkillPoints(2))
    expect(b.skillPoints).toBe(2)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ requested: -1, delta: -1, before: 3, after: 2 })
    // Unused waived points are dropped at the end; nesting restores the outer amount.
    b.waiveSkillPointCost(2, () => {
      b.waiveSkillPointCost(1, () => expect(b.skillPoints).toBe(3))
      expect(b.skillPoints).toBe(4)
    })
    expect(b.skillPoints).toBe(2)
    expect(() => b.waiveSkillPointCost(-1, () => {})).toThrow(/non-negative/)
    // An error in the body still ends the waiver.
    expect(() => b.waiveSkillPointCost(1, () => { throw new Error('boom') })).toThrow('boom')
    expect(b.skillPoints).toBe(2)
  })
})

describe('a turn the kit keeps open (KitInstance.continuesTurn, Archer)', () => {
  /** A kit whose Skill keeps its turn open while `open` is above 0; 'end' closes it. Counts turn starts and ends. */
  const chainKit = (state: { open: number }): Kit => ({
    characterId: 'chain',
    path: 'Hunt',
    element: 'Fire',
    maxEnergy: 100,
    create: (b, self) => ({
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: () => b.performAction(self.key, 'basic', 'basic', () => b.gainSkillPoints(1)) },
        skill: {
          kind: 'skill',
          canUse: () => b.skillPoints >= 1,
          use: () =>
            b.performAction(self.key, 'skill', 'skill', () => {
              b.spendSkillPoints(1)
              state.open -= 1
            }),
        },
        end: { kind: 'skill', canUse: () => state.open > 0, use: () => { state.open = 0 } },
        ultimate: {
          kind: 'ultimate',
          canUse: () => b.party.get(self.key).energy >= 100,
          use: () => b.performAction(self.key, 'ultimate', 'ultimate', () => b.party.setEnergy(self.key, 0)),
        },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
      continuesTurn: () => state.open > 0,
    }),
  })
  const chainMember = (state: { open: number }): MemberSetup => ({ ...striker('a'), kit: chainKit(state) })

  it('reads the policy again in the same turn until the kit lets it end, with no turn end between', () => {
    const state = { open: 3 }
    const { b } = battle({ members: [chainMember(state)], policy: [{ unit: 'a', use: 'skill', when: [] }], start: { energy: 0, skillPoints: 5, techniques: true } })
    const ends: number[] = []
    b.timeline.bus.on('turnEnd', (t) => { if (t.unit === 'a') ends.push(t.index) })
    const actions = b.run().actions
    // Turn 1: three Skills in one turn (open 3 -> 0), one turnEnd. Cycle 1 (150 AV, SPD 100) has one turn.
    expect(actions.map((x) => x.action)).toEqual(['skill', 'skill', 'skill'])
    expect(ends).toEqual([1])
  })

  it('the policy can end the turn early through a kit action, and the Ultimate window opens between the actions', () => {
    const state = { open: 5 }
    const { b } = battle({
      members: [chainMember(state)],
      start: { energy: 1, skillPoints: 5, techniques: true },
      policy: [
        { unit: 'a', use: 'ultimate', when: [{ what: 'team.skill_points', max: 4 }] },
        { unit: 'a', use: 'end', when: [{ what: 'team.skill_points', max: 3 }] },
        { unit: 'a', use: 'skill', when: [] },
      ],
    })
    const actions = b.run().actions.map((x) => x.action)
    // skill (5 -> 4), the Ultimate in the window between, skill (4 -> 3), then 'end' (no action logged).
    expect(actions).toEqual(['skill', 'ultimate', 'skill'])
    expect(state.open).toBe(0)
  })

  it('stops with an explanation that names the open turn when no rule applies mid-turn', () => {
    const state = { open: 5 }
    const { b } = battle({
      members: [chainMember(state)],
      start: { energy: 0, skillPoints: 5, techniques: true },
      policy: [{ unit: 'a', use: 'skill', when: [{ what: 'team.skill_points', min: 4 }] }],
    })
    expect(() => b.run()).toThrow(/action 3 of the same turn: its kit keeps the turn open.*the kit's action that ends the turn/)
  })

  it('a kit that never lets the turn end is stopped by the guard', () => {
    const forever: Kit = {
      ...Striker,
      create: (b, self) => ({ ...Striker.create(b, self), continuesTurn: () => true }),
    }
    const { b } = battle({ members: [{ ...striker('a'), kit: forever }] })
    expect(() => b.run()).toThrow(/more than 50 actions in one turn/)
  })
})

describe('a character downed in the Ultimate window at the start of its own turn', () => {
  // Game: a downed character takes no turn. The timeline drops a unit downed before its turn body (`removeDownedFromTimeline`,
  // `Timeline.runTurn`), and a character downed by its own action's window ends its turn quietly; a character downed in the window that
  // opens its turn did not (account2 smoke run on MoC 1036-12 Node 3: an enemy's attack set off by an ally's Ultimate downed Silver
  // Wolf there, and the run stopped with "No policy rule applies on silver_wolf's turn 7").
  /** A Striker whose Ultimate downs 'v', usable only in the window at the start of v's turn. */
  const killer: Kit = {
    ...Striker,
    characterId: 'killer',
    create: (b, self) => {
      const base = Striker.create(b, self)
      return {
        ...base,
        actions: {
          ...base.actions,
          ultimate: {
            kind: 'ultimate',
            canUse: () => b.timeline.activeTurn?.unit === 'v' && !b.party.get('v').downed,
            use: () => b.performAction(self.key, 'ultimate', 'ultimate', () => b.party.knockDown('v')),
          },
        },
      }
    },
  }

  it('takes no turn: no action and no turn end for it, no error, and the others play on', () => {
    // v (SPD 120) is first at 83.3 AV; k (SPD 100) acts at 100 and 200 AV (cycles of 150 and 100 AV).
    const { b } = battle({
      members: [striker('v', 120), { ...striker('k'), kit: killer }],
      policy: [{ unit: 'k', use: 'ultimate', when: [] }, { unit: 'v', use: 'basic', when: [] }, { unit: 'k', use: 'basic', when: [] }],
      cycles: 2,
    })
    const ends: string[] = []
    b.timeline.bus.on('turnEnd', (t) => { if (t.unit === 'v' || t.unit === 'k') ends.push(t.unit) })
    const result = b.run()
    expect(result.actions.map((x) => `${x.actor}:${x.action}`)).toEqual(['k:ultimate', 'k:basic', 'k:basic'])
    expect(result.downed).toEqual(['v'])
    expect(ends).toEqual(['k', 'k'])
    expect(b.timeline.has('v')).toBe(false)
  })
})