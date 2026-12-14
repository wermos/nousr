import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { stageBattleSetup } from '../run/run'
import type { Element } from '../scenario/types'
import type { Devour, PairedSummons } from '../stage/interactions'
import { loadStage } from '../stage/stage'
import { Battle } from './battle'
import type { MemberSetup } from './battle'
import type { EnemyMechanics } from './enemyMechanics'

// MoC 1037 Node 2 (local fork 2026-12-14, framework job moc1037-gaps), from the generated stage file:
// - the God-Devourer Offspring's Devour (Monster_W5_Eater_00_Ability.json; decode-n2-other.md section 3): Skill02 [0.5, 1, 1000, 6, 0.5] =
//   50% unrestorable, ATK -min(BaseAttack x 1, 1000), count 6, its own ATK +50%; Skill03 [0.5, 3] = the closer's flat ATK +50% of the
//   stolen ATK for 3 turns; each attack on it heals the devoured 0.5 / 6 of Max HP;
// - The Giver's Conquered (Monster_W4_HearsePart_00_BlackBlood DirtyHPRatio; decode-giver.md section 4): 0.5 x the paired Conquer's HP
//   fraction, gone at its defeat by the players and at Skill03.

const HAVE = existsSync(resolve(import.meta.dirname, '../../data/stages/moc-1037-12-node2.json'))
const OFFSPRING = 'god-devourer-offspring-5023020'
const CONQUER = 'conquer-or-be-conquered-4012060'

const idle = (key: string): Kit => ({
  characterId: `idle-${key}`,
  path: 'Hunt',
  element: 'Ice' as Element,
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => undefined) },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 0, scaling: 1 }], BREAK: [{ damage: 0 }] }) }

const BASE_ATK: Record<string, number> = { a: 1200, b: 800, c: 1000 }
const member = (key: string): MemberSetup => {
  const kit = idle(key)
  return {
    key, kit, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 100_000, def: 1000, baseSpd: 90, baseAtk: BASE_ATK[key]! },
    kernel: { unit: { characterId: kit.characterId, lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} } },
  }
}

function battle(wave: number): Battle {
  const field = stageBattleSetup({ stage: loadStage('moc-1037-12-node2'), targeting: 'highest-hp', bigHelp: false }).waves[wave]!
  return new Battle({
    members: ['a', 'b', 'c'].map(member),
    policy: ['a', 'b', 'c'].map((unit) => ({ unit, use: 'basic' as const, when: [] })),
    profile: field[0]!.profile,
    enemyCount: field.length,
    weaknesses: ['Ice'],
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'moc-1037-12-node2', waves: [field], targeting: 'highest-hp' },
  })
}

const mechanics = (b: Battle) => (b as unknown as { enemyMechanics: EnemyMechanics }).enemyMechanics
const atkOf = (b: Battle, unit: string) => mechanics(b).attackerInjectedBuffs(unit).filter((x) => x.stat === 'ATK').reduce((t, x) => t + x.value, 0)
/** An action of `unit` that hits `enemy` once (the events an attack sends; the fake kernel deals nothing). */
function attackOn(b: Battle, unit: string, enemy: string): void {
  b.performAction(unit, 'basic', 'basic', () => {
    b.timeline.bus.emit('damageDealt', { attacker: unit, enemy, ability: 'BASIC', scaling: 1, damage: 1, chance: 1, at: b.timeline.now, cycle: 1 })
  })
}

describe.skipIf(!HAVE)('MoC 1037 Node 2: the generated Devour and Conquered data', () => {
  it('reads Devour (Skill02 swapped for Skill04 while devouring) and Conquered; nothing of them left unmodelled', () => {
    const s = loadStage('moc-1037-12-node2')
    const o = s.enemies[OFFSPRING]!
    expect(o.interactions!.find((x): x is Devour => x.kind === 'devour')).toMatchObject({
      skill: 'skill02', instead: 'skill04', atkLoss: { ratio: 1, max: 1000 }, unrestorable: 0.5, count: 6, selfAtk: 0.5, reward: { ratio: 0.5, turns: 3 },
    })
    expect(o.profile.pattern.map((a) => a.id)).toEqual(['skill01', 'skill02'])
    const giver = Object.values(s.enemies).find((e) => e.interactions?.some((x) => x.kind === 'paired-summons'))!
    expect(giver.interactions!.find((x): x is PairedSummons => x.kind === 'paired-summons')!.unrestorable).toBe(0.5)
    expect(s.unmodelled.filter((u) => u.includes(OFFSPRING) || /Conquered/.test(u))).toEqual([])
  })
})

describe.skipIf(!HAVE)('MoC 1037 Node 2: Devour in a battle', () => {
  it('Skill02: each character\'s share of ATK -min(base ATK, 1000) and 50% unrestorable; the Offspring +50% ATK; Skill02 then swapped for Skill04', () => {
    const b = battle(0)
    const o = b.enemies.ids.find((id) => b.enemies.specOf(id).name === OFFSPRING)!
    const shares = b.enemies.targetSharesOf(o)
    const total = ['a', 'b', 'c'].reduce((t, u) => t + shares.get(u)!, 0)
    const planned: number[] = []
    b.timeline.bus.on('enemyAttackPlanned', ({ enemy, allies }) => { if (enemy === o) planned.push(allies[0]!.main) })
    b.enemies.useAttack(o, 'skill04')
    b.enemies.useAttack(o, 'skill02')
    const p =(u: string) => shares.get(u)! / total
    expect(atkOf(b, 'a')).toBeCloseTo(-p('a') * 1000, 9)
    expect(atkOf(b, 'b')).toBeCloseTo(-p('b') * 800, 9)
    expect(b.party.unrestorableOf('c')).toBeCloseTo(p('c') * 0.5, 9)
    expect(mechanics(b).devour.countOf(o)).toBe(6)
    b.enemies.useAttack(o, 'skill04')
    expect(planned[1]! / planned[0]!).toBeCloseTo(1.5, 9)
    const taken = (b.enemies as unknown as { turnsTaken: Map<string, number> }).turnsTaken
    taken.set(o, 1)
    expect(b.enemies.nextAttack(o, false).id).toBe('skill04')
  })

  it('a heal stops at the unrestorable line; current HP above it stays', () => {
    const b = battle(0)
    b.party.setUnrestorable('a', 'test', 0.3)
    b.party.takeDamage('a', 50_000, 'x')
    expect(b.party.heal('a', 100_000, 'a')).toBeCloseTo(20_000, 6)
    expect(b.party.get('a').hp).toBeCloseTo(70_000, 6)
    b.party.setUnrestorable('a', 'test', 0.5)
    expect(b.party.heal('a', 100_000, 'a')).toBe(0)
    expect(b.party.get('a').hp).toBeCloseTo(70_000, 6)
  })

  it('each ally attack takes 1 off and heals 1/6 of the share; the 6th attacker gets +50% of the stolen ATK as flat ATK for 3 turns', () => {
    const b = battle(0)
    const o = b.enemies.ids.find((id) => b.enemies.specOf(id).name === OFFSPRING)!
    b.enemies.useAttack(o, 'skill02')
    const lossA = -atkOf(b, 'a')
    const stolen = -(atkOf(b, 'a') + atkOf(b, 'b') + atkOf(b, 'c'))
    for (let i = 0; i < 5; i++) attackOn(b, 'b', o)
    expect(mechanics(b).devour.countOf(o)).toBe(1)
    expect(-atkOf(b, 'a')).toBeCloseTo(lossA / 6, 9)
    attackOn(b, 'c', o)
    expect(mechanics(b).devour.countOf(o)).toBeUndefined()
    expect(atkOf(b, 'a')).toBe(0)
    expect(atkOf(b, 'c')).toBeCloseTo(0.5 * stolen, 9)
    expect(b.party.unrestorableOf('a')).toBe(0)
    // An action with two hits on it counts once.
    b.enemies.useAttack(o, 'skill02')
    b.performAction('a', 'basic', 'basic', () => {
      for (let i = 0; i < 2; i++) b.timeline.bus.emit('damageDealt', { attacker: 'a', enemy: o, ability: 'BASIC', scaling: 1, damage: 1, chance: 1, at: b.timeline.now, cycle: 1 })
    })
    expect(mechanics(b).devour.countOf(o)).toBe(5)
  })

  it('its Weakness Break ends it: the breaker gets the reward', () => {
    const b = battle(0)
    const o = b.enemies.ids.find((id) => b.enemies.specOf(id).name === OFFSPRING)!
    b.enemies.useAttack(o, 'skill02')
    const stolen = -(atkOf(b, 'a') + atkOf(b, 'b') + atkOf(b, 'c'))
    b.enemies.breakNow(o)
    b.timeline.bus.emit('weaknessBroken', { enemy: o, attacker: 'b', element: 'Ice', at: b.timeline.now, cycle: 1 })
    expect(mechanics(b).devour.countOf(o)).toBeUndefined()
    expect(atkOf(b, 'b')).toBeCloseTo(0.5 * stolen, 9)
  })
})

// The Furiae Warrior (Monster_W4_Strongman_00_Ability.json Skill01 [3, 0.4, 1, 0.4]): at 0 War Armor, Skill01 Reverberates itself (1 turn);
// the next ally attack: Shake, its next turn lost and its action delayed 40%.
describe.skipIf(!HAVE)('MoC 1037 Node 2: the Furiae Warrior\'s Reverberation on itself', () => {
  it('only at 0 War Armor; the next ally attack on it costs it its next turn and delays it 40%', () => {
    const b = battle(0)
    const praetor = b.enemies.ids.find((id) => b.enemies.specOf(id).name === 'furiae-praetor-4013010')!
    b.enemies.useAttack(praetor, 'skill05')
    const w = b.enemies.ids.find((id) => b.enemies.specOf(id).name === 'furiae-warrior-4012010')!
    const m = mechanics(b)
    b.enemies.useAttack(w, 'skill01')
    expect(m.selfReverberations.isReverberated(w)).toBe(false)
    ;(m as unknown as { armorRun: (e: string) => { layers: number } }).armorRun(w).layers = 0
    b.enemies.useAttack(w, 'skill01')
    expect(m.selfReverberations.isReverberated(w)).toBe(true)
    // It lasts until the end of its next turn: the end of the turn it used Skill01 in does not remove it (IN-GAME CHECK S37-1).
    b.timeline.bus.emit('turnEnd', { unit: w, at: b.timeline.now, cycle: 1 } as never)
    expect(m.selfReverberations.isReverberated(w)).toBe(true)
    const av = b.timeline.av(w)
    attackOn(b, 'a', w)
    expect(m.selfReverberations.isReverberated(w)).toBe(false)
    expect(b.timeline.av(w) - av).toBeCloseTo(0.4 * 10_000 / b.timeline.spd(w), 6)
    expect((b.enemies as unknown as { skipping: Map<string, string> }).skipping.get(w)).toBe('shake')
  })
})

describe.skipIf(!HAVE)('MoC 1037 Node 2: Conquered in a battle', () => {
  it('Skill01: 50% unrestorable on each character, then 50% x its Conquer\'s HP fraction; gone at the Conquer\'s defeat and at Skill03', () => {
    const b = battle(1)
    const giver = b.enemies.untargetableStanding()[0]!
    b.enemies.useAttack(giver, 'skill01')
    const conquers = b.enemies.ids.filter((id) => b.enemies.specOf(id).name === CONQUER)
    expect(conquers).toHaveLength(3)
    for (const u of ['a', 'b', 'c']) expect(b.party.unrestorableOf(u)).toBeCloseTo(0.5, 9)
    const pairOf = (s: string) => mechanics(b).paired.pairOf(s)!
    const [c1, c2] = conquers as [string, string]
    b.performAction('a', 'basic', 'basic', () => { b.enemies.takeDamage(c1, b.enemies.maxHp(c1) / 2) })
    expect(b.party.unrestorableOf(pairOf(c1))).toBeCloseTo(0.25, 9)
    b.enemies.takeDamage(c2, b.enemies.hp(c2) + 1, 0, { unit: 'a', memosprite: false })
    b.enemies.settle()
    expect(b.party.unrestorableOf(pairOf(c2))).toBe(0)
    b.enemies.useAttack(giver, 'skill03')
    for (const u of ['a', 'b', 'c']) expect(b.party.unrestorableOf(u)).toBe(0)
  })
})
