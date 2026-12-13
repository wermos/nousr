import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { Element } from '../scenario/types'
import { parseInteractions } from '../stage/interactions'
import type { KillerBuff } from '../stage/interactions'
import { loadStage } from '../stage/stage'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'

// Killer buff (the Furiae Philosopher's "Living Eternal Flame", local fork 2026-12-13): decoded for any monster by
// tools/gamedata/stages/killer-buff.mjs, run by src/battle/enemyMechanics.ts. The Philosopher's PassiveSkill02 [0.3, 0.3, 2] = SPD
// (SpeedAddedRatio), DMG dealt (AllDamageTypeAddedRatio), LifeTime.

const ROOT = resolve(import.meta.dirname, '../..')
const STRIKE: EnemyAttack = { id: 'strike', target: 'single', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0 }
function profile(id: string, hp: number): EnemyProfile {
  return { id, level: 95, atk: 100, spd: 1, hp, toughness: 600, res: 0, controlRes: 0, attacks: [STRIKE], pattern: [STRIKE] }
}
const FLAME: KillerBuff = { kind: 'killer-buff', spdPct: 0.3, dmg: 0.3, turns: 2, modifier: 'MModifier_Monster_W4_Scholar_00_BookKiller' }
/** A holder that one 1,000 hit defeats. */
const holder = (name = 'P', def: Partial<KillerBuff> = {}): EnemySpec => ({
  profile: profile(name, 900), name, weaknesses: ['Fire'], rank: 'minion', interactions: [{ ...FLAME, ...def }],
})
const bystander: EnemySpec = { profile: profile('B', 1e9), name: 'B', weaknesses: ['Fire'], rank: 'boss' }

/** A Fire character, SPD 100: its Basic is one 1,000 hit on the lowest-HP enemy (x (1 + DMG_PERCENT)). */
const striker: Kit = {
  characterId: 'striker',
  path: 'Hunt',
  element: 'Fire' as Element,
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 0 }] })) },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}
const kernel: DamageKernel = {
  actionDamage: (request: DamageRequest) => {
    const dmg = (request.injectedBuffs ?? []).filter((b) => b.stat === 'DMG_PERCENT').reduce((s, b) => s + b.value, 0)
    return fakeResult({ BASIC: [{ damage: 1000 * (1 + dmg), scaling: 1 }], BREAK: [{ damage: 0 }] })
  },
}
const member: MemberSetup = {
  key: 'a', kit: striker, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 100_000, def: 0, baseSpd: 100 },
  kernel: { unit: { characterId: 'striker', lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} } },
}
function battle(wave: EnemySpec[], over: Partial<BattleSetup> = {}): Battle {
  return new Battle({
    members: [member],
    policy: [{ unit: 'a', use: 'basic', when: [] }],
    profile: wave[0]!.profile,
    enemyCount: 1,
    weaknesses: ['Fire'],
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'killer-buff', waves: [wave], targeting: 'lowest-hp-first' },
    ...over,
  })
}
const mechanics = (b: Battle) => (b as unknown as { enemyMechanics: { killerBuffs: { enemy: string, killer: string, at: number }[] } }).enemyMechanics

/** The striker's hits: [AV rounded to 0.1, damage]. */
function play(b: Battle): [number, number][] {
  const hits: [number, number][] = []
  b.timeline.bus.on('damageDealt', (d) => { hits.push([Math.round(d.at * 10) / 10, Math.round(d.damage)]) })
  b.run()
  return hits
}

describe('killer-buff', () => {
  it('the killer: SPD +30% and DMG +30% for its next 2 turns (the turn of the kill not counted)', () => {
    // Kill at 100; SPD 130: turns at 176.9 and 253.8 with the buff (1,300 each), gone at that turn's end: SPD 100, 353.8 at 1,000.
    const b = battle([holder(), bystander], { cycles: 4 })
    expect(play(b).slice(0, 4)).toEqual([[100, 1000], [176.9, 1300], [253.8, 1300], [353.8, 1000]])
    expect(mechanics(b).killerBuffs).toEqual([{ enemy: 'enemy1', killer: 'a', at: 100 }])
  })

  it('a second kill giving the same buff replaces it (its 2 turns start again), it does not stack', () => {
    // Kills at 100 and 176.9 (two holders, lowest HP first): buffed at 253.8 and 330.8 (1,300, not 1,600), back to 1,000 at 430.8.
    const b = battle([holder('P1'), holder('P2'), bystander], { cycles: 5 })
    expect(play(b).slice(0, 5)).toEqual([[100, 1000], [176.9, 1300], [253.8, 1300], [330.8, 1300], [430.8, 1000]])
  })

  it('two different buffs (other game modifiers) both hold', () => {
    const b = battle([holder('P1'), holder('P2', { modifier: 'Other' }), bystander], { cycles: 4 })
    expect(play(b).slice(0, 3)).toEqual([[100, 1000], [176.9, 1300], [239.4, 1600]])
  })

  it('no killer, no buff (a defeat with no ally hit: its own War Armor hit, HP loss)', () => {
    const b = battle([holder(), bystander])
    b.timeline.bus.on('turnStart', (t) => { if (t.unit === 'a' && b.enemies.has('enemy1')) b.enemies.loseHp('enemy1', 1000) })
    expect(play(b).slice(0, 2)).toEqual([[100, 1000], [200, 1000]])
    expect(mechanics(b).killerBuffs).toEqual([])
  })

  it('the SPD reaches the kernel too (SPD_PERCENT with the DMG, while the buff lasts), so the kernel and the timeline agree', () => {
    // [AV, the request's SPD_PERCENT] per kernel request (an identical request is cached, so not every turn asks).
    const seen: [number, number][] = []
    let b: Battle | undefined
    b = battle([holder(), bystander], {
      cycles: 4,
      kernel: {
        actionDamage: (request: DamageRequest) => {
          seen.push([b!.timeline.now, (request.injectedBuffs ?? []).filter((x) => x.stat === 'SPD_PERCENT').reduce((s, x) => s + x.value, 0)])
          return kernel.actionDamage(request)
        },
      },
    })
    b.timeline.bus.on('damageDealt', (d) => { if (d.at > 170 && d.at < 260) expect(b!.timeline.spd('a')).toBeCloseTo(130, 9) })
    b.run()
    // The kill's own hit (AV 100): none; the buffed turns (176.9, 253.8): +30% (= the timeline's 130 / 100); after it ends: none.
    const at = (lo: number, hi: number) => seen.filter(([t]) => t > lo && t < hi).map(([, v]) => v)
    expect(at(99, 101)).toEqual([0])
    expect(at(170, 260).length).toBeGreaterThan(0)
    expect(at(170, 260).every((v) => v === 0.3)).toBe(true)
    expect(at(300, 400).length).toBeGreaterThan(0)
    expect(at(300, 400).every((v) => v === 0)).toBe(true)
  })

  it('only DMG (spd_pct 0): the turns keep SPD 100, and no SPD reaches the kernel', () => {
    const seen: string[] = []
    const b0 = battle([holder('P', { spdPct: 0 }), bystander], {
      cycles: 4,
      kernel: { actionDamage: (request: DamageRequest) => { seen.push(...(request.injectedBuffs ?? []).map((x) => x.stat)); return kernel.actionDamage(request) } },
    })
    b0.run()
    expect(seen).not.toContain('SPD_PERCENT')
    expect(seen).toContain('DMG_PERCENT')
  })

  it('only DMG (spd_pct 0): the turns keep SPD 100', () => {
    const b = battle([holder('P', { spdPct: 0 }), bystander], { cycles: 4 })
    expect(play(b).slice(0, 4)).toEqual([[100, 1000], [200, 1300], [300, 1300], [400, 1000]])
  })
})

describe('killer-buff in the stage file', () => {
  it('parses; a buff of nothing or a fractional turn count is a file problem', () => {
    const problems: string[] = []
    expect(parseInteractions('p', 'enemies.p', [{ kind: 'killer-buff', spd_pct: 0.3, dmg: 0.3, turns: 2, modifier: FLAME.modifier }], problems, [], [])).toEqual([FLAME])
    expect(problems).toEqual([])
    const bad: string[] = []
    parseInteractions('p', 'enemies.p', [{ kind: 'killer-buff', spd_pct: 0, dmg: 0, turns: 1.5 }], bad, [], [])
    expect(bad).toHaveLength(2)
  })

  it('PF 2028 node 2: the Philosopher has Living Eternal Flame [0.3, 0.3, 2], no longer reported as not decoded', () => {
    const s = loadStage('pf-2028-4-node2')
    expect(s.enemies['furiae-philosopher-4012020']!.interactions).toEqual(expect.arrayContaining([expect.objectContaining({ ...FLAME })]))
    expect(s.unmodelled.some((u) => /Living Eternal Flame/.test(u))).toBe(false)
  })

  it('a passive the generator decodes nothing for is reported in the run (PF 2028 node 1: the Silvermane Cannoneer\'s Covering Support)', () => {
    const s = loadStage('pf-2028-4-node1')
    expect(s.unmodelled).toContain('silvermane-cannoneer-1002030: mechanics not modelled: passive-not-decoded:Covering Support (SkillP01)')
  })
})

describe.skipIf(!existsSync(resolve(ROOT, '.gamedata-stages/SOURCE.txt')))('killer-buff.mjs on the datamine', () => {
  it('decodes the Philosopher (BookKillerListener OnBeforeDying -> BookKiller); nothing for monsters without one', async () => {
    const data = await import(pathToFileURL(resolve(ROOT, 'tools/gamedata/stages/data.mjs')).href)
    const { decodeKillerBuff } = await import(pathToFileURL(resolve(ROOT, 'tools/gamedata/stages/killer-buff.mjs')).href)
    const d = data.loadData()
    const decode = (id: number) => {
      const e = data.enemyStats(d, id, { eliteGroup: 57, hardLevelGroup: 1, level: 85 })
      return decodeKillerBuff({ e, skills: data.enemySkills(d, e.monster) }).map(({ source, ...x }: Record<string, unknown>) => x)
    }
    expect(decode(4012020)).toEqual([{ kind: 'killer-buff', spd_pct: 0.3, dmg: 0.3, turns: 2, modifier: 'MModifier_Monster_W4_Scholar_00_BookKiller' }])
    expect(decode(4012010)).toEqual([])
  }, 60_000)
})
