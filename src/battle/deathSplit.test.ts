import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { stageBattleSetup } from '../run/run'
import type { Element } from '../scenario/types'
import type { DeathSplit } from '../stage/interactions'
import { loadStage } from '../stage/stage'
import { Battle } from './battle'
import type { MemberSetup } from './battle'
import type { EnemySpec } from './enemies'
import type { EnemyMechanics } from './enemyMechanics'

// MoC 1037 Node 3 wave 1 (local fork 2026-12-14): Joy Ascendant's Illwish Fission, from the generated stage file. Game data
// (Monster_XP_Elite02_03_Ability.json Deathrattle_LV1 / LV2, decode-n3.md section 1): on fatal damage the parent splits into 2 Preludes
// (BeforeCaster / AfterCaster, DelayRatio 0.4 / 1.2 when on the Left, else swapped), each entering at 85% of its own Max HP (2,291,348)
// and 85.7% of its Toughness; a Prelude splits into 2 Finales at 66% (of 1,964,013) and 57.1%; the Finale does not split; +5 Punchline
// per split. 1 + 2 + 4 = 7 defeats clear the family.

const HAVE = existsSync(resolve(import.meta.dirname, '../../data/stages/moc-1037-12-node3.json'))
const JOY = 'joy-ascendant-5023010'
const PRELUDE = 'joy-ascendant-prelude-5023011'
const FINALE = 'joy-ascendant-finale-5023012'
const PRESENT = 'present-inebriated-in-revelry-3003050'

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

const member = (key: string): MemberSetup => {
  const kit = idle(key)
  return {
    key, kit, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 100_000, def: 1000, baseSpd: 90 },
    kernel: { unit: { characterId: kit.characterId, lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} } },
  }
}

function battle(): Battle {
  const field: EnemySpec[] = stageBattleSetup({ stage: loadStage('moc-1037-12-node3'), targeting: 'highest-hp', bigHelp: false }).waves[0]!
  return new Battle({
    members: ['a', 'b', 'c'].map(member),
    policy: ['a', 'b', 'c'].map((unit) => ({ unit, use: 'basic' as const, when: [] })),
    profile: field[0]!.profile,
    enemyCount: field.length,
    weaknesses: ['Ice'],
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'moc-1037-12-node3', waves: [field], targeting: 'highest-hp' },
  })
}

const mechanics = (b: Battle) => (b as unknown as { enemyMechanics: EnemyMechanics }).enemyMechanics
const names = (b: Battle) => b.enemies.ids.map((id) => b.enemies.specOf(id).name)
/** Defeats `id` by damage (an ally's kill). */
function kill(b: Battle, id: string): void {
  b.enemies.takeDamage(id, b.enemies.hp(id) + 1, 0, { unit: 'a', memosprite: false })
  b.enemies.settle()
}

describe.skipIf(!HAVE)('MoC 1037 Node 3: the generated Joy Ascendant family', () => {
  it('reads the split of each member (children, delays, entry HP / Toughness, Punchline) and the children\'s turns', () => {
    const s = loadStage('moc-1037-12-node3')
    const split = (k: string) => s.enemies[k]!.interactions!.find((x): x is DeathSplit => x.kind === 'death-split')
    expect(split(JOY)).toMatchObject({ children: [{ key: PRELUDE, place: 'before', delay: 0.4 }, { key: PRELUDE, place: 'after', delay: 1.2 }], swapUnlessLeft: true, hpRatio: 0.85, toughnessRatio: 0.857, punchline: 5 })
    expect(split(PRELUDE)).toMatchObject({ children: [{ key: FINALE, place: 'before', delay: 0.4 }, { key: FINALE, place: 'after', delay: 1.2 }], hpRatio: 0.66, toughnessRatio: 0.571, punchline: 5 })
    expect(split(FINALE)!.children).toEqual([])
    // Skill02: 4 random hits of Skill02[0]; Skill04: an AoE of Skill04[0] (3.5 / 3.0 / 2.5 single, 3.0 / 2.0 / 1.3 per hit, 5.0 / 3.8 / 2.5 AoE).
    const at = (k: string, id: string) => s.enemies[k]!.profile.attacks.find((a) => a.id === id)!
    expect([JOY, PRELUDE, FINALE].map((k) => [at(k, 'skill01').multiplier, at(k, 'skill02').multiplier, at(k, 'skill02').hits, at(k, 'skill04').target, at(k, 'skill04').multiplier]))
      .toEqual([[3.5, 3, 4, 'aoe', 5], [3, 2, 4, 'aoe', 3.8], [2.5, 1.3, 4, 'aoe', 2.5]])
    // The children start at AIFlag 7: [Skill02, Skill03] then the loop.
    expect(s.enemies[PRELUDE]!.opening.map((a) => a.id)).toEqual(['skill02', expect.stringContaining('skill02')])
    // The death passives are built: no "not run" Deathrattle note and no "never appear" summon line.
    expect(s.unmodelled.some((u) => /Deathrattle_LV|joy-ascendant.*never appear/.test(u))).toBe(false)
  })
})

describe.skipIf(!HAVE)('MoC 1037 Node 3: Illwish Fission in a battle', () => {
  it('a defeated Joy Ascendant becomes 2 Preludes in its place, at 85% HP / 85.7% Toughness, first turns after 0.4 / 1.2 gauge, +5 Punchline', () => {
    const b = battle()
    expect(names(b)).toEqual([JOY, PRESENT])
    const joy = b.enemies.ids[0]!
    const punch = b.elation.punchline
    kill(b, joy)
    expect(names(b)).toEqual([PRELUDE, PRELUDE, PRESENT])
    const [p1, p2] = b.enemies.ids as [string, string]
    expect(b.enemies.maxHp(p1)).toBe(2_291_348)
    expect(b.enemies.hp(p1)).toBeCloseTo(0.85 * 2_291_348, 3)
    expect(b.enemies.toughness(p1)).toBeCloseTo(0.857 * 420, 6)
    // Joy stood leftmost: BeforeCaster 0.4, AfterCaster 1.2 of a gauge (SPD 190.08: 21.0 / 63.1 AV).
    expect(b.timeline.av(p1)).toBeCloseTo(0.4 * 10_000 / 190.08, 3)
    expect(b.timeline.av(p2)).toBeCloseTo(1.2 * 10_000 / 190.08, 3)
    expect(b.elation.punchline - punch).toBe(5)
    expect(b.enemies.summonerOf(p1)).toBeUndefined()
    expect(b.enemies.waveClearTimes).toHaveLength(0)
  })

  it('a Prelude that was not leftmost splits with the delays swapped; Finales do not split; 7 defeats in all', () => {
    const b = battle()
    let defeats = 0
    b.timeline.bus.on('enemyDefeated', ({ enemy, forced }) => { if (forced !== true && b.enemies.specOf(enemy).name.startsWith('joy')) defeats += 1 })
    kill(b, b.enemies.ids[0]!)
    const second = b.enemies.ids[1]!
    kill(b, second)
    // [Prelude, Finale (before, 1.2), Finale (after, 0.4), Present]
    expect(names(b)).toEqual([PRELUDE, FINALE, FINALE, PRESENT])
    const [, f1, f2] = b.enemies.ids as [string, string, string]
    expect(b.timeline.av(f1)).toBeCloseTo(1.2 * 10_000 / 190.08, 3)
    expect(b.timeline.av(f2)).toBeCloseTo(0.4 * 10_000 / 190.08, 3)
    expect(b.enemies.hp(f1)).toBeCloseTo(0.66 * 1_964_013, 3)
    expect(b.enemies.toughness(f1)).toBeCloseTo(0.571 * 420, 6)
    while (b.enemies.ids.some((id) => b.enemies.specOf(id).name.startsWith('joy'))) kill(b, b.enemies.ids.find((id) => b.enemies.specOf(id).name.startsWith('joy'))!)
    expect(names(b)).toEqual([PRESENT])
    expect(defeats).toBe(7)
  })

  it('Jubilation\'s assist: each other able family member adds 2 mini hits of 0.35 x the hit per main hit, at most 4', () => {
    const b = battle()
    kill(b, b.enemies.ids[0]!)
    const [p1, p2] = b.enemies.ids as [string, string]
    const planned: number[] = []
    b.timeline.bus.on('enemyAttackPlanned', ({ allies }) => planned.push(allies[0]!.main))
    expect(b.enemies.useAttack(p1, 'skill02')).toBe(true)
    // One other Prelude: AssistCount 2 -> per main hit 2.0 + 2 x 0.35 x 2.0 = 3.4 x ATK; alone (the other broken): 2.0.
    b.enemies.breakNow(p2)
    expect(b.enemies.useAttack(p1, 'skill02')).toBe(true)
    expect(planned[0]! / planned[1]!).toBeCloseTo(3.4 / 2.0, 9)
    // Two Finales from the other Prelude + the Prelude: the Finale's AssistCount min(4, 2 x 2) = 4 -> 1.3 x (1 + 4 x 0.35).
    b.enemies.resetToughness(p2)
    kill(b, p2)
    const f = b.enemies.ids.find((id) => b.enemies.specOf(id).name === FINALE)!
    planned.length = 0
    b.enemies.useAttack(f, 'skill02')
    b.enemies.breakNow(p1)
    for (const other of b.enemies.ids.filter((id) => id !== f && b.enemies.specOf(id).name === FINALE)) b.enemies.breakNow(other)
    b.enemies.useAttack(f, 'skill02')
    expect(planned[0]! / planned[1]!).toBeCloseTo(1 + 4 * 0.35, 9)
    // Three other Finales able (the last Prelude split too): min(4, 3 x 2) = 4 still.
    for (const id of b.enemies.ids) if (b.enemies.isBroken(id)) b.enemies.resetToughness(id)
    kill(b, p1)
    expect(b.enemies.ids.filter((id) => b.enemies.specOf(id).name === FINALE)).toHaveLength(4)
    b.enemies.useAttack(f, 'skill02')
    expect(planned[2]! / planned[1]!).toBeCloseTo(1 + 4 * 0.35, 9)
  })

  it('Paramount Bliss: Jubilation marks at 50% per hit (17.5% per mini hit); Euphoric Spiral on a holder costs 1 Skill Point and delays it 25%', () => {
    const b = battle()
    kill(b, b.enemies.ids[0]!)
    const [p1] = b.enemies.ids as [string]
    const marks = mechanics(b).allyMarks
    b.enemies.useAttack(p1, 'skill02')
    // 3 allies at equal aggro: 4/3 main hits each, AssistCount 2 (one other Prelude): 1 - 0.5^(4/3) x 0.825^(8/3).
    const p = 1 - 0.5 ** (4 / 3) * (1 - 0.5 * 0.35) ** (8 / 3)
    for (const u of ['a', 'b', 'c']) expect(marks.chanceOf('paramount-bliss', u)).toBeCloseTo(p, 9)
    const sp = b.skillPoints
    const av = b.timeline.av('a')
    b.enemies.useAttack(p1, 'skill04')
    expect(b.skillPoints).toBe(Math.max(0, sp - 3))
    expect(b.timeline.av('a') - av).toBeCloseTo(0.25 * 10_000 / b.timeline.spd('a'), 6)
    expect(marks.chanceOf('paramount-bliss', 'a')).toBe(0)
    expect(marks.consumed).toHaveLength(3)
  })

  it('Paramount Bliss: the holder\'s Basic ATK removes it and (70% >= 1/2) gives the team 1 Skill Point', () => {
    const sp = (bliss: boolean): number => {
      const b = battle()
      b.gainSkillPoints(-b.skillPoints)
      if (bliss) b.enemies.useAttack(b.enemies.ids[0]!, 'skill02')
      b.performAction('a', 'basic', 'basic', () => undefined)
      expect(mechanics(b).allyMarks.chanceOf('paramount-bliss', 'a')).toBe(0)
      return b.skillPoints
    }
    expect(sp(true) - sp(false)).toBe(1)
  })

  it('a Weakness Break while Budding cancels Euphoric Spiral (AIFlag 7: Jubilation next); a break at another time does not move its turns', () => {
    const b = battle()
    const joy = b.enemies.ids[0]!
    const brk = (): void => {
      b.enemies.breakNow(joy)
      b.timeline.bus.emit('weaknessBroken', { enemy: joy, attacker: 'a', element: 'Fire', at: b.timeline.now, cycle: 1 })
    }
    brk()
    expect(b.enemies.nextAttack(joy).id).toBe('skill01')
    b.enemies.resetToughness(joy)
    b.enemies.useAttack(joy, 'skill03')
    expect(mechanics(b).breakRotations.isCharging(joy)).toBe(true)
    brk()
    expect(b.enemies.nextAttack(joy, false).id).toBe('skill02')
    expect(mechanics(b).breakRotations.jumps).toHaveLength(1)
  })

  it('a forced defeat does not split', () => {
    const b = battle()
    b.enemies.forceDefeat(b.enemies.ids[0]!)
    b.enemies.settle()
    expect(names(b)).toEqual([PRESENT])
  })
})
