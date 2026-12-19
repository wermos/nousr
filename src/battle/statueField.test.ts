import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest, InjectedBuff } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { Element } from '../scenario/types'
import type { EnemyInteraction } from '../stage/interactions'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'

// The Silver Knight's statue field as generic pieces (local fork 2026-12-18, framework job as-n3-calib; recording rec-0023, AS
// "Navigator's Netherveil" Node 3):
// - the Knight's per-turn extra action and its own OneMore chains (Monster_W2_Argenti_00_AI_IF.json: a [OneMore] decision adds OneMore
//   before its first skill; OneMore is Stacking Merge, LifeTime 1 in GlobalModifier_Common_Specific.json): a chain begun while holding
//   the per-turn OneMore merges with it, so it is that turn's extra action (the game's [Skill16 + Skill12 + Skill15] turn stood alone at
//   241 AV; its plain turns had one "Extra Action": [Skill11 + Skill14] at 15, [Skill11 + Skill01] at 203);
// - `skill-summons` summons with their own Weakness and RES down (Argenti_AddWeaknessToAllSummons: SwordBase clears, Sword0N sets two
//   Types with StackWeakResistance -0.2) and a line mark `slot`;
// - `taunt-summons` (Skill15 Shield's Retribution: the Shield marked Summon0k taunts the character at position k; WeaknessChange to the
//   character's Type, RES -0.2);
// - `self-shield` (Diadem of the Stale / AssistSkill01: MaxHP x Skill01[0], x Skill01[1] with the Soulfreed mark, Stacking Replace).

const atk = (id: string, over: Partial<EnemyAttack> = {}): EnemyAttack => ({ id, target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, ...over })
const LANCE = atk('lance', { kind: 'summon' })
const TAUNT = atk('taunt', { kind: 'enhance' })
const GUARD = atk('guard', { kind: 'enhance' })

function profile(id: string, hp: number, over: Partial<EnemyProfile> = {}): EnemyProfile {
  return { id, level: 95, atk: 100, spd: 1, hp, toughness: 600, res: 0, controlRes: 0, attacks: [GUARD], pattern: [GUARD], ...over }
}

/** A character of `element`: a single-target Basic (30 toughness), SPD 100 (AV 100, 200, ...). */
const striker = (element: Element): Kit => ({
  characterId: `striker-${element}`,
  path: 'Hunt',
  element,
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => {
          battle.gainSkillPoints(1)
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }] })
        }),
      },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

/** 1,000 per Basic x (1 + RES_PEN): a RES down shows as x1.2. */
const kernel: DamageKernel = {
  actionDamage: (request: DamageRequest) => {
    const pen = (request.injectedBuffs ?? []).filter((b) => b.stat === 'RES_PEN').reduce((s, b) => s + b.value, 0)
    return fakeResult({ BASIC: [{ damage: 1000 * (1 + pen), scaling: 1 }], BREAK: [{ damage: 0 }] })
  },
}

const member = (key: string, element: Element, spd = 100): MemberSetup => ({
  key,
  kit: striker(element),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 100_000, def: 0, baseSpd: spd },
  kernel: {
    unit: { characterId: `striker-${element}`, lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
})

const statue = (name: string, interactions: EnemyInteraction[] = []): EnemySpec =>
  ({ profile: profile(name, 5_000_000), name, weaknesses: ['Physical', 'Fire'], rank: 'minion', interactions })

/** The Knight (SPD 1000: its turns at AV 10, 20, ...): `opening`, then guard; it summons `members` with `lance`. */
function knight(summons: { key: string, delay: number, weaknesses?: Element[], resDown?: number, slot?: number }[], members: EnemySpec[], interactions: EnemyInteraction[] = [], opening = [LANCE]): EnemySpec {
  return {
    profile: profile('knight', 10_000_000, { spd: 1000, attacks: [LANCE, TAUNT, GUARD], pattern: [GUARD] }),
    name: 'knight',
    weaknesses: ['Physical'],
    rank: 'boss',
    opening,
    summons: members.map((spec) => ({ spec, count: 1 })),
    interactions: [{ kind: 'skill-summons', skill: 'lance', summons, replace: false }, ...interactions],
  }
}

function battle(boss: EnemySpec, members: MemberSetup[], over: Partial<BattleSetup> = {}): Battle {
  return new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
    profile: boss.profile,
    enemyCount: 1,
    weaknesses: ['Physical'],
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'statue-field', waves: [[boss]], targeting: 'highest-hp' },
    ...over,
  })
}

interface Mechanics {
  injectedBuffs(e: string, element?: Element): InjectedBuff[]
  taunts: { tauntOf(ally: string): string | undefined, log: { ally: string, summon: string }[] }
}
const mechanics = (b: Battle) => (b as unknown as { enemyMechanics: Mechanics }).enemyMechanics
const hits = (b: Battle) => {
  const out: { attacker: string, enemy: string, damage: number }[] = []
  b.timeline.bus.on('damageDealt', (d) => out.push({ attacker: d.attacker, enemy: d.enemy, damage: d.damage }))
  return out
}
/** Which enemy id is the statue named `name`. */
const idOf = (b: Battle, name: string) => b.enemies.ids.find((id) => b.enemies.specOf(id).name === name)!

describe('a OneMore chain while holding the per-turn OneMore is that turn\'s extra action', () => {
  const [a, b2, c, d] = [atk('a'), atk('b'), atk('c'), atk('d')]
  const chain = atk('a+b', { kind: 'chain', chain: [a, b2] })
  const run = (pattern: EnemyAttack[]) => {
    const boss: EnemySpec = { profile: profile('boss', 1e9, { spd: 100, attacks: [a, b2, c, d, chain], pattern }), name: 'boss', weaknesses: ['Fire'], rank: 'boss', oneMorePerTurn: { extra: 1 } }
    const bt = battle(boss, [member('m', 'Fire', 10)], { cycles: 3 })
    const log: string[] = []
    bt.timeline.bus.on('enemyAction', (e) => log.push(`${Math.round(bt.timeline.now)} ${e.attack}`))
    bt.run()
    return log
  }

  it('the chain as the turn\'s first action: its parts and nothing more (the Knight\'s Soul Regained + Shield\'s Summon + Retribution alone)', () => {
    // SPD 100: turns at AV 100, 200, 300. Turn 1 the chain alone; turn 2 a plain step and its extra action.
    expect(run([chain, c, d]).slice(0, 4)).toEqual(['100 a', '100 b', '200 c', '200 d'])
  })

  it('a plain first action keeps one extra action, which may be a chain run in full', () => {
    expect(run([c, chain, d]).slice(0, 5)).toEqual(['100 c', '100 a', '100 b', '200 d', '200 c'])
  })
})

describe('skill-summons: a summon\'s own Weakness and RES down', () => {
  const s1 = statue('s1')
  const s2 = statue('s2')
  const boss = knight([{ key: 's1', delay: 50, weaknesses: ['Ice', 'Fire'], resDown: 0.2 }, { key: 's2', delay: 50 }], [s1, s2])

  it('replaces its spec\'s list (toughness follows) and lowers RES to those Types only', () => {
    const b = battle(boss, [member('m', 'Fire')])
    b.run()
    const [one, two] = [idOf(b, 's1'), idOf(b, 's2')]
    expect(b.weaknessesOf(one)).toEqual(['Ice', 'Fire'])
    expect(b.weaknessesOf(two)).toEqual(['Physical', 'Fire'])
    expect(b.weaknessChance(one, 'Physical')).toBe(0)
    expect(b.weaknessChance(two, 'Physical')).toBe(1)
    const pen = (id: string, e: Element) => mechanics(b).injectedBuffs(id, e).filter((x) => x.stat === 'RES_PEN').reduce((s, x) => s + x.value, 0)
    expect(pen(one, 'Ice')).toBeCloseTo(0.2)
    expect(pen(one, 'Physical')).toBe(0)
    expect(pen(two, 'Fire')).toBe(0)
  })

  it('the kernel\'s RES 0 for a weak enemy already is the set Weakness\'s 20% - 20%: no RES down on top (recording rec-0023)', () => {
    // The kernel zeroes a weak enemy's RES (Fribbels); the set Weakness's RES down is not sent again. The fake kernel prices
    // 1,000 x (1 + RES PEN); the engine's own hits (`plainHit`) still take the RES down from the data's 20%.
    const res = { Physical: 0.2, Fire: 0.2, Ice: 0.2 }
    const set = { ...statue('set'), res }
    const plain = { ...statue('plain'), res }
    const zero = statue('zero')
    const aoe: Kit = {
      ...striker('Fire'),
      create: (battle, self) => ({
        ...striker('Fire').create(battle, self),
        actions: {
          basic: {
            kind: 'basic',
            canUse: () => true,
            use: () => battle.performAction(self.key, 'basic', 'basic', () => {
              battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0, toughness: 0 }] })
            }),
          },
          skill: { kind: 'skill', canUse: () => false, use: () => undefined },
          ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
        },
      }),
    }
    const b = battle(knight([{ key: 'set', delay: 50, weaknesses: ['Ice', 'Fire'], resDown: 0.2 }, { key: 'plain', delay: 50 }, { key: 'zero', delay: 50 }], [set, plain, zero]), [{ ...member('m', 'Fire'), kit: aoe }])
    const dealt = hits(b)
    b.run()
    const on = (name: string) => dealt.filter((d) => d.enemy === idOf(b, name)).map((d) => Math.round(d.damage))
    // Weak to Fire with 20% RES and 20% RES down: RES 0 (before: -20%, x1.2).
    for (const d of on('set')) expect(d).toBe(1000)
    // A Weakness with no RES change (as a lent one): the kernel's 0, unchanged.
    for (const d of on('plain')) expect(d).toBe(1000)
    for (const d of on('zero')) expect(d).toBe(1000)
    // The RES down is still there for the engine's own hits on the statue.
    expect(mechanics(b).injectedBuffs(idOf(b, 'set'), 'Fire').some((x) => x.stat === 'RES_PEN' && x.value === 0.2)).toBe(true)
    for (const name of ['set', 'plain', 'zero']) expect(on(name).length).toBeGreaterThan(0)
  })
})

describe('taunt-summons: the summon with line mark k taunts the character at position k', () => {
  const s1 = statue('s1')
  const s2 = statue('s2')
  const taunt: EnemyInteraction = { kind: 'taunt-summons', skill: 'taunt', summon: 's2', resDown: 0.2 }
  const tauntAll: EnemyInteraction[] = [taunt, { kind: 'taunt-summons', skill: 'taunt', summon: 's1', resDown: 0.2 }]
  // s1 marked 2, s2 marked 1; Knight turns at AV 10 (lance) and 20 (taunt); allies act at AV 100.
  const boss = (interactions: EnemyInteraction[]) => knight([{ key: 's1', delay: 50, slot: 2 }, { key: 's2', delay: 50, slot: 1 }], [s1, s2], interactions, [LANCE, TAUNT])
  const team = [member('a', 'Fire'), member('b', 'Ice', 99)]

  it('each taunted character\'s own picks go to its summon, which is weak only to its Type with RES down', () => {
    const b = battle(boss(tauntAll), team)
    const dealt = hits(b)
    b.run()
    const [one, two] = [idOf(b, 's1'), idOf(b, 's2')]
    expect(mechanics(b).taunts.tauntOf('a')).toBe(two)
    expect(mechanics(b).taunts.tauntOf('b')).toBe(one)
    expect(b.weaknessesOf(two)).toEqual(['Fire'])
    expect(b.weaknessesOf(one)).toEqual(['Ice'])
    // Weak to its Type: the kernel's RES 0 already holds the RES down, which reaches only the engine's own hits.
    expect(dealt.filter((h) => h.attacker === 'a').map((h) => [h.enemy, Math.round(h.damage)])).toEqual([[two, 1000]])
    expect(dealt.filter((h) => h.attacker === 'b').map((h) => [h.enemy, Math.round(h.damage)])).toEqual([[one, 1000]])
    expect(mechanics(b).injectedBuffs(two, 'Fire').some((x) => x.stat === 'RES_PEN' && x.value === 0.2)).toBe(true)
  })

  it('without the taunt the picks stay on the default target; a policy rule cannot pick another while taunted', () => {
    const plain = battle(boss([]), team)
    const free = hits(plain)
    plain.run()
    expect(free.every((h) => h.enemy === 'enemy1')).toBe(true)
    const ruled = battle(boss([taunt]), team, { policy: team.map((m) => ({ unit: m.key, use: 'basic' as const, when: [], enemyTarget: 'enemy1' })) })
    const dealt = hits(ruled)
    ruled.run()
    expect(dealt.find((h) => h.attacker === 'a')!.enemy).toBe(idOf(ruled, 's2'))
    expect(dealt.find((h) => h.attacker === 'b')!.enemy).toBe('enemy1')
  })

  it('the summon\'s defeat ends the taunt', () => {
    const b = battle(boss([taunt]), team)
    b.run()
    const two = idOf(b, 's2')
    expect(mechanics(b).taunts.tauntOf('a')).toBe(two)
    b.enemies.forceDefeat(two)
    expect(mechanics(b).taunts.tauntOf('a')).toBeUndefined()
  })
})

describe('self-shield: a Shield of its Max HP x ratio that takes hits before HP', () => {
  const shield: EnemyInteraction = { kind: 'self-shield', onAttacks: [], onSummonerAttacks: ['taunt'], ratio: 0.1, markedRatio: 0.25 }
  const s1 = statue('s1', [shield])
  const boss = (interactions: EnemyInteraction[] = []) => knight([{ key: 's1', delay: 50 }], [s1], interactions, [LANCE, TAUNT])

  it('after its summoner\'s attack; a hit takes the Shield first, HP stays', () => {
    const b = battle(boss(), [member('m', 'Fire')], { policy: [{ unit: 'm', use: 'basic', when: [], enemyTarget: 's1' }] })
    b.run()
    const id = idOf(b, 's1')
    expect(b.enemies.shieldOf(id)).toBeCloseTo(500_000 - 1000)
    expect(b.enemies.hp(id)).toBe(5_000_000)
  })

  it('with its summoner\'s mark (Soulfreed) the marked ratio', () => {
    const marked: EnemyInteraction = { kind: 'marked-summons', marks: { lance: 1 }, phaseMarks: [], teamDmgPerKill: 0, markedDmgDealt: 0, collectedBy: [] }
    const b = battle(boss([marked]), [member('m', 'Fire', 1)])
    b.run()
    expect(b.enemies.shieldOf(idOf(b, 's1'))).toBeCloseTo(1_250_000)
  })

  it('a new Shield replaces what is left (Stacking Replace); a hit past it reaches HP', () => {
    const b = battle(boss(), [member('m', 'Fire', 1)])
    b.run()
    const id = idOf(b, 's1')
    b.enemies.setShield(id, 300)
    b.enemies.setShield(id, 500)
    expect(b.enemies.shieldOf(id)).toBe(500)
    b.enemies.takeDamage(id, 800)
    expect(b.enemies.shieldOf(id)).toBe(0)
    expect(b.enemies.hp(id)).toBe(5_000_000 - 300)
  })
})

describe('the stage result lists every enemy action (`--enemy-log` writes it as runs[].enemy_actions)', () => {
  it('one entry per action, a chain\'s parts each, with the action value, unit, stage key and attack id', () => {
    const [a, b2] = [atk('a'), atk('b')]
    const chain = atk('a+b', { kind: 'chain', chain: [a, b2] })
    const boss: EnemySpec = { profile: profile('boss', 1e9, { spd: 100, attacks: [a, b2, chain], pattern: [chain] }), name: 'boss', weaknesses: ['Fire'], rank: 'boss' }
    const r = battle(boss, [member('m', 'Fire', 10)], { cycles: 2 }).run()
    expect(r.stage!.enemyActions!.slice(0, 3).map((x) => [Math.round(x.at), x.enemy, x.name, x.attack])).toEqual([[100, 'enemy1', 'boss', 'a'], [100, 'enemy1', 'boss', 'b'], [200, 'enemy1', 'boss', 'a']])
  })
})
