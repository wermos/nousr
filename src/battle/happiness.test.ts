import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile, PuppetTurnRules } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { Element } from '../scenario/types'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'

// Happiness / Happiness Puppet / Inverted Severance (local fork 2026-12-13, job pf-cc; src/battle/happiness.ts): the Illwish
// Archlotus of PF 2028 node 3. Its values: Illwish Spray Skill04 [2, 6, 3, 2, 2, 0.25, 0.75, 0.8, 2, 2], Euphoric Embrace Skill06
// [6, 1, 2, 2, 0.1, 10], PassiveSkill02 [0.5, 3, 2, 0.5, 1.5, 9].

const RULES: PuppetTurnRules = { outrage: 0.5, crit: 0.1, punchline: 2, critPunchline: 10, charm: 3, charmCrit: 1.5, atkRatio: [0.5, 2] }
const H: NonNullable<EnemyAttack['allyHappiness']> = { stacks: 2, max: 8, puppetAt: 6, turnGain: 2, turns: 3, puppetTurns: 2, severanceCritDmg: 0.8, severanceTurns: 2, puppet: RULES }

const atk = (id: string, over: Partial<EnemyAttack> = {}): EnemyAttack => ({ id, target: 'single', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, ...over })
const quiet = (id: string): EnemyAttack => atk(id, { target: 'none' })
const spray = atk('spray', { target: 'aoe', charactersOnly: true, allyHappiness: H })
const embrace = atk('embrace', { target: 'aoe', allyPuppet: { turns: 1, needsStack: 'wicked-grin', puppet: RULES } })
const bloom = atk('bloom', { target: 'none', bossStack: 'wicked-grin' })
const quiets = (n: number): EnemyAttack[] => Array.from({ length: n }, (_, i) => quiet(`q${i}`))

function enemy(name: string, pattern: EnemyAttack[], spd = 125, rank: EnemySpec['rank'] = 'boss', over: Partial<EnemySpec> = {}): EnemySpec {
  const profile: EnemyProfile = { id: name, level: 95, atk: 100, spd, hp: 1e9, toughness: 600, res: 0.2, controlRes: 0, attacks: pattern, pattern }
  return { profile, name, weaknesses: ['Fire'], rank, interactions: [], ...over }
}

/** A character whose Basic makes `calls` attacks (0: no attack), and an Ultimate from `ultFrom`. */
const kit = (calls: number, ultFrom?: number): Kit => ({
  characterId: 'k',
  path: 'Hunt',
  element: 'Fire' as Element,
  maxEnergy: 100,
  create: (battle, self) => {
    let used = false
    return {
      actions: {
        basic: {
          kind: 'basic', canUse: () => true,
          use: () => battle.performAction(self.key, 'basic', 'basic', () => {
            for (let i = 0; i < calls; i++) battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 0 }] })
          }),
        },
        skill: { kind: 'skill', canUse: () => false, use: () => undefined },
        ultimate: { kind: 'ultimate', canUse: () => ultFrom !== undefined && !used && battle.timeline.now >= ultFrom, use: () => battle.performAction(self.key, 'ultimate', 'ultimate', () => { used = true }) },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

const member = (key: string, calls = 0, ultFrom?: number): MemberSetup => ({
  key, kit: kit(calls, ultFrom), eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 100_000, def: 0, baseSpd: 100 },
  kernel: { unit: { characterId: 'k', lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} } },
})

const critSeen: number[] = []
const kernel: DamageKernel = {
  actionDamage: (request: DamageRequest) => {
    critSeen.push((request.injectedBuffs ?? []).filter((b) => b.stat === 'CRIT_DMG').reduce((s, b) => s + b.value, 0))
    return fakeResult({ BASIC: [{ damage: 1, scaling: 1 }], BREAK: [{ damage: 0 }] }, { ...ZERO_STATS })
  },
}

function setup(wave: EnemySpec[], o: Partial<BattleSetup> = {}): BattleSetup {
  const members = o.members ?? [member('a')]
  return {
    members,
    policy: members.flatMap((m) => [{ unit: m.key, use: 'ultimate' as const, when: [] }, { unit: m.key, use: 'basic' as const, when: [] }]),
    profile: wave[0]!.profile,
    enemyCount: wave.length,
    weaknesses: ['Fire'],
    cycles: 5,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'happiness', waves: [wave], targeting: 'highest-hp' },
    ...o,
  }
}

function acts(b: Battle, unit = 'a'): string[] {
  const out: string[] = []
  b.timeline.bus.on('actionUsed', (e) => { if (e.actor === unit) out.push(`${Math.round(b.timeline.now)} ${e.kind}`) })
  return out
}

describe('Happiness (Illwish Spray) and the Puppet it turns into', () => {
  it('a support that never attacks: 2 at the Spray, +2 per turn start, 6 at its 2nd turn end -> Puppet for 2 turns, Happiness gone', () => {
    const b = new Battle(setup([enemy('arch', [spray, ...quiets(7)])]))
    const out = acts(b)
    const seen: string[] = []
    b.timeline.bus.on('turnEnd', ({ unit }) => { if (unit === 'a') seen.push(`${Math.round(b.timeline.now)} ${b.happiness!.happinessOf('a')} ${b.happiness!.isPuppet('a')}`) })
    b.run()
    // Turns at 100 (4), 200 (6 -> Puppet), 300 and 400 (Puppet turns, no action), 500 acts again.
    expect(seen.slice(0, 4)).toEqual(['100 4 false', '200 0 true', '300 0 true', '400 0 false'])
    expect(out.slice(0, 3)).toEqual(['100 basic', '200 basic', '500 basic'])
    expect(b.happiness!.counts).toMatchObject({ puppetsFromHappiness: 1, puppetTurns: 2 })
  })

  it('an attacker hitting once a turn: 2 -> 3 -> 4 -> 5, then it lapses after its 3rd turn (no Puppet)', () => {
    const b = new Battle(setup([enemy('arch', [spray, ...quiets(7)])], { members: [member('a', 1)] }))
    const seen: number[] = []
    b.timeline.bus.on('actionUsed', ({ actor }) => { if (actor === 'a') seen.push(b.happiness!.happinessOf('a')) })
    b.run()
    // After its attack at 100, 200, 300; gone at the end of its 3rd turn (LifeTime 3), so 0 at 400.
    expect(seen.slice(0, 4)).toEqual([3, 4, 5, 0])
    expect(b.happiness!.counts.puppetsFromHappiness).toBe(0)
  })

  it('at 0 it ends with Inverted Severance: +80% CRIT DMG on its hits for 2 turns, and no Puppet from Euphoric Embrace meanwhile', () => {
    critSeen.length = 0
    // 4 attacks a turn: 2 + 2 - 4 = 0 at its first turn (100). The Lotus (SPD 300) gives Wicked Grin first; Embrace at 160.
    const arch = enemy('arch', [spray, embrace, ...quiets(6)])
    const b = new Battle(setup([arch, enemy('lotus', [bloom], 300, 'minion')], { members: [member('a', 4)], cycles: 3 }))
    b.run()
    expect(b.happiness!.counts.severances).toBe(1)
    expect(b.happiness!.counts.puppetsFromEmbrace).toBe(0)
    // Its hits at 100 before the 4th took it to 0 had none; later ones +0.8 (kernel requests are cached: distinct ones only).
    expect(critSeen[0]).toBe(0)
    expect(critSeen).toContain(0.8)
  })
})

describe('Happiness: caps, Puppets and turn costs', () => {
  it('Spray stacks are capped at 8 (2, 4, 6, 8, 8 from five Sprays before the ally\'s first turn)', () => {
    const b = new Battle(setup([enemy('arch', [spray, spray, spray, spray, spray, ...quiets(5)], 600)], { cycles: 1 }))
    const seen: number[] = []
    b.timeline.bus.on('allyHit', ({ unit, attack }) => { if (unit === 'a' && attack === 'spray' && b.timeline.now < 100) seen.push(b.happiness!.happinessOf('a')) })
    b.run()
    expect(seen).toEqual([2, 4, 6, 8, 8])
  })

  it('a Puppet made from Happiness gets no Happiness from a later Spray', () => {
    // Sprays at 80 and 320: the second lands while the ally is a Puppet (200 -> 400).
    const b = new Battle(setup([enemy('arch', [spray, quiet('q1'), quiet('q2'), spray, ...quiets(4)])]))
    const seen: string[] = []
    b.timeline.bus.on('turnEnd', ({ unit }) => { if (unit === 'a') seen.push(`${Math.round(b.timeline.now)} ${b.happiness!.happinessOf('a')} ${b.happiness!.isPuppet('a')}`) })
    b.run()
    expect(seen.slice(0, 4)).toEqual(['100 4 false', '200 0 true', '300 0 true', '400 0 false'])
  })

  it('a Puppet from Euphoric Embrace keeps its Happiness without the turn-start gain, and its turn costs 1', () => {
    // Spray at 80 (2), turn 100 (+2 = 4), Embrace at 160 -> Puppet; its turn at 200: no +2, -1 for its attack = 3.
    const b = new Battle(setup([enemy('arch', [spray, embrace, ...quiets(6)]), enemy('lotus', [bloom], 300, 'minion')], { cycles: 2 }))
    const seen: string[] = []
    b.timeline.bus.on('turnEnd', ({ unit }) => { if (unit === 'a') seen.push(`${Math.round(b.timeline.now)} ${b.happiness!.happinessOf('a')}`) })
    b.run()
    expect(b.happiness!.counts.puppetsFromEmbrace).toBe(1)
    expect(seen.slice(0, 2)).toEqual(['100 4', '200 3'])
  })

  it('Wicked Grin: +1 per First Bloom, at most 10', () => {
    // The stack goes to the enemy whose Euphoric Embrace needs it (its 8th action, after the run).
    const b = new Battle(setup([enemy('arch', [...quiets(7), embrace]), enemy('lotus', [bloom], 600, 'minion')], { cycles: 2 }))
    const seen: number[] = []
    b.timeline.bus.on('enemyAction', ({ attack }) => { if (attack === 'bloom') seen.push(b.happiness!.bossStackOf('enemy1', 'wicked-grin')) })
    b.run()
    expect(seen.length).toBeGreaterThan(10)
    expect(seen.slice(0, 11)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10])
  })

  it('Laughter\'s End fired by a real defeat clears Wicked Grin', () => {
    const hard: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 0 }] }, { ...ZERO_STATS }) }
    const arch = enemy('arch', [...quiets(7), embrace], 125, 'boss',
      { interactions: [{ kind: 'kill-count-vulnerability', count: 1, perLayer: 0.2, maxLayers: 5, turns: 2, repeats: true }] })
    const lotus = enemy('lotus', [bloom], 300, 'minion')
    const weak: EnemySpec = { ...lotus, profile: { ...lotus.profile, hp: 900 } }
    const b = new Battle(setup([arch, weak], { members: [member('a', 1)], kernel: hard, cycles: 1, stage: { id: 'happiness', waves: [[arch, weak]], targeting: 'lowest-hp-first' } }))
    const seen: number[] = []
    b.timeline.bus.on('turnStart', ({ unit }) => { if (unit === 'a') seen.push(b.happiness!.bossStackOf('enemy1', 'wicked-grin')) })
    b.timeline.bus.on('turnEnd', ({ unit }) => { if (unit === 'a') seen.push(b.happiness!.bossStackOf('enemy1', 'wicked-grin')) })
    b.run()
    expect(b.enemies.has('enemy2')).toBe(false)
    expect(seen.slice(0, 2)).toEqual([2, 0])
  })
})

describe('characters only', () => {
  it('Illwish Spray hits characters, not a memosprite (no damage, no Happiness); an attack without the flag hits it', () => {
    const hit = atk('spray', { target: 'aoe', multiplier: 1, charactersOnly: true, allyHappiness: H })
    const plainAoe = atk('wave', { target: 'aoe', multiplier: 1 })
    const b = new Battle(setup([enemy('arch', [hit, plainAoe, ...quiets(5)])], { cycles: 2 }))
    b.party.add({ id: 'm', kind: 'memosprite', maxHp: 10_000, def: 0, baseAggro: 100, position: 1.5 })
    const hits: string[] = []
    b.timeline.bus.on('allyHit', (e) => hits.push(`${e.attack}:${e.unit}`))
    b.run()
    expect(hits).toEqual(['spray:a', 'wave:a', 'wave:m'])
    expect(b.happiness!.happinessOf('m')).toBe(0)
  })
})

describe('Euphoric Embrace, Wicked Grin and the Puppet\'s turn', () => {
  it('no Wicked Grin, no Puppet; with a Lotus turn first every character is a Puppet for 1 turn', () => {
    const without = new Battle(setup([enemy('arch', [quiet('q'), embrace, ...quiets(5)])]))
    without.run()
    expect(without.happiness!.counts.puppetsFromEmbrace).toBe(0)
    const b = new Battle(setup([enemy('arch', [quiet('q'), embrace, ...quiets(5)]), enemy('lotus', [bloom], 300, 'minion')], { members: [member('a', 0, 165)] }))
    const out = acts(b)
    b.run()
    expect(b.happiness!.bossStackOf('enemy1', 'wicked-grin')).toBeGreaterThan(0)
    // Embrace at 160: the turn at 200 is the Puppet's (no action, no Ultimate from 165 until it has passed: the Lotus' action at
    // 166.7 is a check point), then 300.
    expect(out[0]).toBe('100 basic')
    // No Basic at 200; the Ultimate (allowed from 165) waits until the Puppet's turn has ended.
    expect(out.includes('200 basic')).toBe(false)
    expect(Number(out.find((x) => x.endsWith('ultimate'))!.split(' ')[0])).toBeGreaterThanOrEqual(200)
    expect(b.happiness!.counts).toMatchObject({ puppetsFromEmbrace: 1, puppetTurns: 1 })
  })

  it('the Puppet\'s turn in expected value: Punchline by its chances, Dominance on the teammate through its DEF', () => {
    // Field: the Archlotus (LittleBoss) and a Lotus (Minion): Outrage 0.9 x 2 + 0.1 x (0.5 x 10 + 0.5 x 2) = 2.4; Dominance 2.8;
    // with a teammate 0.5 x 2.4 + 0.5 x 2.8 = 2.6 per Puppet turn. Charm on the only teammate: 0.5 x (0.9 x 3 + 0.1 x 4.5) x
    // ratio 1 (ATK 0) x ATK 100 = 157.5.
    const wave = [enemy('arch', [quiet('q'), embrace, ...quiets(10)]), enemy('lotus', [bloom], 300, 'minion')]
    const b = new Battle(setup(wave, { members: [member('a'), member('b')], cycles: 2 }))
    const pl: number[] = []
    b.timeline.bus.on('punchlineChanged', (e) => { if (e.reason === 'gain' && e.source === 'enemy1') pl.push(e.delta) })
    b.run()
    expect(b.happiness!.counts.puppetTurns).toBe(2)
    expect(pl.length).toBe(2)
    for (const d of pl) expect(d).toBeCloseTo(2.6, 9)
    for (const k of ['a', 'b']) expect(b.party.get(k).maxHp - b.party.get(k).hp).toBeCloseTo(157.5, 6)
  })

  it('alone, the Puppet always uses Outrage (2.4 Punchline in EV, no charm); with two teammates the charm is split between them', () => {
    const wave = () => [enemy('arch', [quiet('q'), embrace, ...quiets(10)]), enemy('lotus', [bloom], 300, 'minion')]
    const alone = new Battle(setup(wave(), { cycles: 2 }))
    const pl: number[] = []
    alone.timeline.bus.on('punchlineChanged', (e) => { if (e.reason === 'gain' && e.source === 'enemy1') pl.push(e.delta) })
    alone.run()
    expect(pl.length).toBe(1)
    expect(pl[0]).toBeCloseTo(2.4, 9)
    // Three Puppets, each charming its two teammates by half: every member takes 2 x 157.5 / 2.
    const three = new Battle(setup(wave(), { members: [member('a'), member('b'), member('c')], cycles: 2 }))
    three.run()
    expect(three.happiness!.counts.puppetTurns).toBe(3)
    for (const k of ['a', 'b', 'c']) expect(three.party.get(k).maxHp - three.party.get(k).hp).toBeCloseTo(157.5, 6)
  })

  it('drawn with random.allyCc: each Puppet turn gives 2 or 10 Punchline, averaging the expected value', () => {
    let sum = 0
    let n = 0
    for (let seed = 1; seed <= 600; seed++) {
      const wave = [enemy('arch', [quiet('q'), embrace, ...quiets(10)]), enemy('lotus', [bloom], 300, 'minion')]
      const b = new Battle(setup(wave, { members: [member('a'), member('b')], cycles: 2, random: { seed, allyCc: true } }))
      b.timeline.bus.on('punchlineChanged', (e) => {
        if (e.reason !== 'gain' || e.source !== 'enemy1') return
        expect([2, 10]).toContain(e.delta)
        sum += e.delta
        n++
      })
      b.run()
    }
    expect(n).toBe(1200)
    expect(Math.abs(sum / n - 2.6)).toBeLessThan(0.25)
  })

  it('Laughter\'s End removes Wicked Grin; a dispel (Firewall) ends a Puppet', () => {
    const arch = enemy('arch', [quiet('q'), embrace, ...quiets(5)], 125, 'boss',
      { interactions: [{ kind: 'kill-count-vulnerability', count: 99, perLayer: 0.2, maxLayers: 5, turns: 2, repeats: true }] })
    const b = new Battle(setup([arch, enemy('lotus', [bloom], 300, 'minion')], { cycles: 2 }))
    const seen: Array<[number, boolean]> = []
    b.timeline.bus.on('enemyAttackDone', ({ attack }) => {
      if (attack !== 'embrace') return
      seen.push([b.happiness!.bossStackOf('enemy1', 'wicked-grin'), b.happiness!.isPuppet('a')])
      const listeners = (b as unknown as { enemyMechanics: { killCountListeners: ((h: string) => void)[] } }).enemyMechanics.killCountListeners
      for (const f of listeners) f('enemy1')
      expect(b.removeEnemyCrowdControl('a')).toBe(true)
      seen.push([b.happiness!.bossStackOf('enemy1', 'wicked-grin'), b.happiness!.isPuppet('a')])
    })
    b.run()
    expect(seen[0]![0]).toBeGreaterThan(0)
    expect(seen[0]![1]).toBe(true)
    expect(seen[1]).toEqual([0, false])
  })
})

describe('Siphon Woe and the AI branch', () => {
  it('20% Max HP to each afflicted ally (DEF 0), 10 Energy each, heals the Archlotus 0.5% Max HP per ally; the branch picks it only then', () => {
    const siphon = atk('siphon', { target: 'none', siphon: { maxHpRatio: 0.2, heal: 0.005 } })
    const rift = atk('rift', { target: 'none' })
    const branch: EnemyAttack = { id: 'afflicted?siphon:rift', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'branch', branch: { when: 'allies-afflicted', then: siphon, else: rift } }
    const b = new Battle(setup([enemy('arch', [branch, spray, branch, ...quiets(5)])], { members: [member('a'), member('b')], cycles: 2 }))
    const energy: string[] = []
    const gain = b.party.gainEnergy.bind(b.party)
    b.party.gainEnergy = (unit, amount, ...rest) => { if (b.timeline.now > 150 && b.timeline.now < 250 && amount > 0) energy.push(`${unit} ${amount}`); return gain(unit, amount, ...rest) }
    const used: string[] = []
    b.timeline.bus.on('enemyAction', (e) => used.push(e.attack))
    b.enemies.takeDamage('enemy1', 1e8)
    const hpBefore = b.enemies.hp('enemy1')
    b.run()
    expect(used.slice(0, 3)).toEqual(['rift', 'spray', 'siphon'])
    for (const k of ['a', 'b']) expect(b.party.get(k).maxHp - b.party.get(k).hp).toBeCloseTo(20_000, 6)
    expect(b.enemies.hp('enemy1') - hpBefore).toBeCloseTo(2 * 0.005 * 1e9, 3)
    expect(energy).toEqual(expect.arrayContaining(['a 10', 'b 10']))
  })
})
