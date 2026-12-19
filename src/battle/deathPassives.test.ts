import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest, InjectedBuff } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { Element } from '../scenario/types'
import type { DeathPunchline, EnemyInteraction } from '../stage/interactions'
import { stageBattleSetup } from '../run/run'
import { loadStage } from '../stage/stage'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'

// Enemy death passives (2026-12-06, framework ledger 67): `death-blast` (Candle Flame, River of Souls' Intolerable Solitude) and
// `death-punchline` (Ugly Close-Up), decoded for any monster by tools/gamedata/stages/death-rattle.mjs and run by
// src/battle/enemyMechanics.ts.

const ROOT = resolve(import.meta.dirname, '../..')
const STRIKE: EnemyAttack = { id: 'strike', target: 'single', multiplier: 1, adjacentMultiplier: 0, hits: 1, energy: 0 }

function profile(id: string, hp: number): EnemyProfile {
  return { id, level: 95, atk: 100, spd: 1, hp, toughness: 600, res: 0, controlRes: 0, attacks: [STRIKE], pattern: [STRIKE] }
}
const enemy = (name: string, hp: number, interactions: EnemyInteraction[] = [], over: Partial<EnemySpec> = {}): EnemySpec =>
  ({ profile: profile(name, hp), name, weaknesses: ['Fire'], rank: 'minion', interactions, ...over })

/** A Fire character whose single-target Basic deals 1,000 (SPD 100: AV 100, 200, ...). */
const striker: Kit = {
  characterId: 'striker',
  path: 'Hunt',
  element: 'Fire' as Element,
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => {
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 0 }] })
        }),
      },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

function setup(wave: EnemySpec[], target: string, cycles = 1): { b: Battle, requests: DamageRequest[] } {
  const requests: DamageRequest[] = []
  const kernel: DamageKernel = {
    // 1,000 x (1 + injected Elation): the requests are memoised, so the killer buff is read from the damage dealt.
    actionDamage: (request) => {
      requests.push(request)
      return fakeResult({ BASIC: [{ damage: 1000 * (1 + elationOf(request)), scaling: 1 }], BREAK: [{ damage: 0 }] })
    },
  }
  const member: MemberSetup = {
    key: 'a', kit: striker, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 100_000, def: 0, baseSpd: 100 },
    kernel: { unit: { characterId: 'striker', lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} } },
  }
  const over: Partial<BattleSetup> = {}
  const b = new Battle({
    members: [member],
    policy: [{ unit: 'a', use: 'basic', when: [], enemyTarget: target }],
    profile: wave[0]!.profile,
    enemyCount: 1,
    weaknesses: ['Fire'],
    cycles,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'death-passives', waves: [wave], targeting: 'highest-hp' },
    ...over,
  })
  return { b, requests }
}
const injected = (b: Battle, e: string): InjectedBuff[] =>
  (b as unknown as { enemyMechanics: { injectedBuffs(e: string): InjectedBuff[] } }).enemyMechanics.injectedBuffs(e)
const defPen = (b: Battle, e: string) => injected(b, e).filter((x) => x.stat === 'DEF_PEN').reduce((s, x) => s + x.value, 0)

const BLAST: EnemyInteraction = {
  kind: 'death-blast', element: 'Fire', hpRatio: 0.4, toughness: 30, markedHpRatio: 0.4, markedToughness: 30,
  defDown: { chance: 1, effectHitRate: 0.28, value: 0.3, turns: 2 },
}
const BOSS = enemy('boss', 10_000_000, [], { rank: 'boss' })

describe('death-blast', () => {
  it('a kill deals hpRatio x its Max HP to the others (DEF 0.5, x0.9), Toughness only through a Weakness, then DEF down at its chance', () => {
    const { b } = setup([enemy('A', 1000, [BLAST]), enemy('B', 10_000, [], { effectRes: 0.3 }), enemy('C', 10_000, [], { weaknesses: ['Ice'] }), BOSS], 'A')
    b.run()
    expect(b.enemies.ids).not.toContain('enemy1')
    // 0.4 x 1,000 x 0.5 x RES 1 x 0.9 = 180 on each other enemy.
    expect(b.enemies.hp('enemy2')).toBeCloseTo(10_000 - 180)
    expect(b.enemies.hp('enemy3')).toBeCloseTo(10_000 - 180)
    expect(b.enemies.toughness('enemy2')).toBe(570)
    expect(b.enemies.toughness('enemy3')).toBe(600)
    // Chance min(1, 1 x 1.28 x (1 - Effect RES)): 0.896 on B, 1 on C.
    expect(defPen(b, 'enemy2')).toBeCloseTo(0.3 * 0.896)
    expect(defPen(b, 'enemy3')).toBeCloseTo(0.3)
  })

  it('an applied Fire Weakness (Battle.addWeaknessSource) on the Ice-only enemy takes the blast\'s Toughness times its chance: 30 x 1/2', () => {
    const { b } = setup([enemy('A', 1000, [BLAST]), enemy('B', 10_000), enemy('C', 10_000, [], { weaknesses: ['Ice'] }), BOSS], 'A')
    b.addWeaknessSource('test', (e, element) => (e === 'enemy3' && element === 'Fire' ? 0.5 : 0))
    b.run()
    expect(b.enemies.toughness('enemy3')).toBe(585)
  })

  it('chains: a kill by a blast is a defeat (no killer) and sets off its own blast, priced through the DEF already reduced', () => {
    const { b } = setup([enemy('A1', 1000, [BLAST]), enemy('A2', 150, [BLAST]), enemy('C', 10_000), BOSS], 'A1')
    const defeated: { enemy: string, killer?: string }[] = []
    b.timeline.bus.on('enemyDefeated', (d) => defeated.push({ enemy: d.enemy, ...(d.killer && { killer: d.killer.unit }) }))
    b.run()
    expect(defeated.slice(0, 2)).toEqual([{ enemy: 'enemy1', killer: 'a' }, { enemy: 'enemy2' }])
    // C: A1's 180, then A2's 0.4 x 150 x 1 / (2 - 0.3) x 0.9.
    expect(b.enemies.hp('enemy3')).toBeCloseTo(10_000 - 180 - (60 * 0.9) / 1.7)
    // One DEF reduction per blasting enemy.
    expect(defPen(b, 'enemy3')).toBeCloseTo(0.6)
  })

  it('DP1: priced on its Max HP at death (profile.deathHpRatio: the Max HP removed with its modifiers is gone)', () => {
    // Max HP 10,000, of which a tenth is left at death: 0.4 x 1,000 x 0.5 x 0.9 = 180 on the other enemy.
    const { b } = setup([enemy('A', 10_000, [BLAST], { profile: { ...profile('A', 10_000), deathHpRatio: 0.1 } }), enemy('C', 10_000), BOSS], 'A', 10)
    b.enemies.loseHp('enemy1', 9_500)
    b.run()
    expect(b.enemies.ids).not.toContain('enemy1')
    expect(b.enemies.maxHp('enemy1')).toBe(10_000)
    expect(b.enemies.maxHpAtDeath('enemy1')).toBe(1_000)
    expect(b.enemies.hp('enemy2')).toBeCloseTo(10_000 - 180)
  })

  it('Entomon Eulogy (dmgTakenUp): a layer per blasting death on the others, priced for a mode battle event\'s hit too (ledger 224)', () => {
    // Juvenile Sting 8022010 (PF 2028 Node 2): Monster_SW_Boss_00_DamageTakenUp, AllDamageTypeTakenRatio = 0.1 x layers, up to 10, 3 turns;
    // no attack-type filter, so the Concordant Truce takes it (rec-0151: +0.1 on a Heartbreaker after one death, +0.4 after four).
    const sting: EnemyInteraction = { ...BLAST, defDown: undefined, dmgTakenUp: { perLayer: 0.1, maxLayers: 10, turns: 3 } }
    // As in the chain test: the Basic kills A1, whose blast (180) kills A2, whose blast sets off a second layer.
    const { b } = setup([enemy('A1', 1000, [sting]), enemy('A2', 150, [sting]), enemy('C', 10_000_000), BOSS], 'A1')
    const blasted: number[] = []
    b.timeline.bus.on('enemyDefeated', () => { blasted.push(b.stageHitVulnerability('enemy3')) })
    expect(b.stageHitVulnerability('enemy3')).toBe(0)
    b.run()
    // A1's death: one layer on C; A2's: a second.
    expect(blasted.slice(0, 2).map((v) => Math.round(v * 1000) / 1000)).toEqual([0.1, 0.2])
    // The kit path reads the same sum.
    expect(injected(b, 'enemy3').filter((x) => x.label === 'Death blast DMG taken').reduce((t, x) => t + x.value, 0)).toBeCloseTo(b.stageHitVulnerability('enemy3'), 12)
  })

  it('a forced defeat (a sweep, a summoner leaving) sets off nothing', () => {
    const { b } = setup([enemy('A', 1000, [BLAST]), enemy('C', 10_000), BOSS], 'boss')
    b.enemies.forceDefeat('enemy1')
    b.enemies.settle()
    expect(b.enemies.hp('enemy2')).toBe(10_000)
    expect(defPen(b, 'enemy2')).toBe(0)
  })
})

const PHOTO: DeathPunchline = {
  kind: 'death-punchline', ratio: 'killing-attack-dmg/max-hp', buffTurns: 2,
  tiers: [{ below: 0.3, punchline: 3, buff: { stat: 'ELATION', value: 0.1 } }, { below: 1, punchline: 5, buff: { stat: 'ELATION', value: 0.2 } }, { punchline: 10, buff: { stat: 'ELATION', value: 0.5 } }],
}
const gains = (b: Battle) => {
  const out: { n: number, source?: string }[] = []
  b.timeline.bus.on('punchlineChanged', (p) => { if (p.reason === 'gain') out.push({ n: p.delta, ...(p.source !== undefined && { source: p.source }) }) })
  return out
}
/** The striker's damage per attack, in order. */
const dealt = (b: Battle) => {
  const out: number[] = []
  b.timeline.bus.on('damageDealt', (x) => out.push(x.damage))
  return out
}
function elationOf(r: DamageRequest): number {
  return (r.injectedBuffs ?? []).filter((x) => x.stat === 'ELATION').reduce((s, x) => s + x.value, 0)
}

describe('death-punchline', () => {
  it('a killing action of at least its Max HP: the top tier (10 Punchline) and the killer Elation +50% for 2 of its turns', () => {
    const { b } = setup([enemy('J', 900, [PHOTO]), BOSS], 'J', 4)
    const g = gains(b)
    const d = dealt(b)
    b.run()
    expect(g[0]).toEqual({ n: 10, source: 'enemy1' })
    // Basics at AV 100 (the kill), 200, 300, 400: the buff holds for the next two turns' Basics.
    expect(d.slice(0, 4)).toEqual([1000, 1500, 1500, 1000])
  })

  it('the tier is read from the killing action alone: 1,000 of 2,000 Max HP is the middle tier', () => {
    const { b } = setup([enemy('J', 2000, [PHOTO]), BOSS], 'J', 3)
    const g = gains(b)
    const d = dealt(b)
    b.run()
    expect(g[0]).toEqual({ n: 5, source: 'enemy1' })
    expect(d.slice(0, 3)).toEqual([1000, 1000, 1200])
  })

  it('the killing action includes the DMG booked in reaction to it (K35), not only its body', () => {
    const { b } = setup([enemy('J', 1500, [PHOTO]), BOSS], 'J', 1)
    let echoed = false
    b.timeline.bus.on('actionUsed', () => {
      if (echoed) return
      echoed = true
      b.dealFlatDamage({ attacker: 'a', enemy: 'enemy1', amount: 600, kind: 'FLAT', label: 'echo' })
    })
    const g = gains(b)
    b.run()
    // 1,000 (the Basic) + 600 (its echo) of 1,500: the top tier.
    expect(b.enemies.ids).not.toContain('enemy1')
    expect(g[0]).toEqual({ n: 10, source: 'enemy1' })
  })

  it('DP1: rated against its Max HP at death: 1,000 of 5,000 Max HP with a fifth left at death is the top tier, not the bottom', () => {
    const { b } = setup([enemy('J', 5000, [PHOTO], { profile: { ...profile('J', 5000), deathHpRatio: 0.2 } }), BOSS], 'J', 1)
    b.enemies.loseHp('enemy1', 4000)
    const g = gains(b)
    b.run()
    expect(b.enemies.ids).not.toContain('enemy1')
    expect(g[0]).toEqual({ n: 10, source: 'enemy1' })
  })

  it('Fatal Mockery (the Illwish Lotus, one tier, no ratio): every kill gives 5 Punchline whatever the killing DMG, no killer buff', () => {
    const MOCKERY: DeathPunchline = { kind: 'death-punchline', tiers: [{ punchline: 5 }], buffTurns: 0 }
    const { b } = setup([enemy('L', 900, [MOCKERY]), BOSS], 'L', 3)
    const g = gains(b)
    const d = dealt(b)
    b.run()
    expect(g[0]).toEqual({ n: 5, source: 'enemy1' })
    expect(d.slice(0, 3)).toEqual([1000, 1000, 1000])
  })

  it('killed by a death blast: the blast is the killing attack (ratio by its DMG); no killer: split over the standing characters', () => {
    const { b } = setup([enemy('A', 1000, [BLAST]), enemy('J', 500, [PHOTO]), BOSS], 'A', 2)
    b.enemies.loseHp('enemy2', 400)
    const g = gains(b)
    const d = dealt(b)
    b.run()
    // The blast's 180 of its 500 Max HP: 0.36 -> 5 Punchline, Elation +20% (one character standing: all of it).
    expect(b.enemies.ids).not.toContain('enemy2')
    expect(g[0]).toEqual({ n: 5, source: 'enemy2' })
    expect(d.slice(0, 2)).toEqual([1000, 1200])
  })
})

describe('the generated stage file (PF 2028 node 3): Fatal Mockery', () => {
  it('the Illwish Lotus gives 5 Punchline on its defeat (PassiveSkill01[0])', () => {
    const s = loadStage('pf-2028-4-node3')
    expect(s.enemies['illwish-lotus-5022010']!.interactions).toEqual([expect.objectContaining({ kind: 'death-punchline', tiers: [{ punchline: 5 }] })])
    expect(s.enemies['illwish-lotus-5022010']!.interactions![0]).not.toHaveProperty('ratio')
    expect(s.unmodelled.some((u) => /RipperPart_00_Deathrattle/.test(u))).toBe(false)
  })
})

describe('DP1: Pure Fiction wave HP is gone at death (recording 2026-12-07, PF 2028 node 2 wave 2, framework recordings/h1-h2-herta.md)', () => {
  /** Wave 2's Juvenile Sting and Moonlit Pegasus as the PF mode fields them (wave ability: HP x10, ATK x1.05). */
  function wave2() {
    const stage = loadStage('pf-2028-4-node2')
    expect(stage.pf).toMatchObject({ waves: [{}, { wave_ability: { params: [0.05, 9], hp_kept_at_death: false } }, {}] })
    const field = stageBattleSetup({ stage, targeting: 'highest-hp', bigHelp: false }).waves[1]!
    const sting = field.find((e) => e.name === 'juvenile-sting-8022010')!
    const pegasus = field.find((e) => e.name === 'moonlit-pegasus-402302002')!
    return { sting, pegasus }
  }

  it('the wave scales Max HP x10 but leaves its death passives 1/10 of it (the base 39,394)', () => {
    const { sting } = wave2()
    expect(sting.profile.hp).toBeCloseTo(393_940, 6)
    expect(sting.profile.hp! * sting.profile.deathHpRatio!).toBeCloseTo(39_394, 6)
    // Its spawns (Meiotic Division) carry the same wave ability.
    expect(sting.summons?.[0]?.spec.profile.deathHpRatio).toBeCloseTo(0.1, 12)
  })

  it('its Entomon Eulogy carries the DMG-taken layers (hand read, PassiveSkill01 [0.5, 1, 0.1, 3, 10, 30]; ledger 224)', () => {
    const { sting } = wave2()
    expect(sting.interactions?.filter((x) => x.kind === 'death-blast')).toEqual([
      expect.objectContaining({ element: 'Wind', hpRatio: 0.5, toughness: 30, dmgTakenUp: { perLayer: 0.1, maxLayers: 10, turns: 3 } }),
    ])
  })

  it('Entomon Eulogy on the Pegasus: 50% x 39,394 x DEF 0.5 x Wind RES 0.8 x unbroken 0.9 x DMG taken 1.5 = 10,636 (seen: 10,636)', () => {
    const { sting, pegasus } = wave2()
    const { b } = setup([{ ...sting, weaknesses: ['Fire'] }, pegasus, BOSS], 'enemy1', 1)
    // The Pegasus's two DMG-taken layers seen in the clip (+50% in all; not from this blast): as a buff on it.
    b.modeBuffsOn = (e) => (e === 'enemy2' ? [{ stat: 'VULNERABILITY', value: 0.5, target: 'team' }] : [])
    b.enemies.loseHp('enemy1', b.enemies.hp('enemy1') - 1)
    const before = b.enemies.hp('enemy2')
    b.run()
    expect(b.enemies.ids).not.toContain('enemy1')
    const hit = before - b.enemies.hp('enemy2')
    expect(Math.floor(hit)).toBe(10_636)
    // With the wave's x10 still on (the old reading) it would have been 106,364.
    expect(hit).toBeLessThan(10_637)
  })
})

describe('the generated stage file (PF 2028 node 1)', () => {
  it('Candle Flame, River of Souls and Ugly Close-Up are read as death passives', () => {
    const s = loadStage('pf-2028-4-node1')
    const of = (k: string) => s.enemies[k]!.interactions ?? []
    expect(of('entranced-ingenium-illumination-dragonfish-2012010')).toContainEqual(expect.objectContaining({
      kind: 'death-blast', element: 'Fire', hpRatio: 0.4, toughness: 30, defDown: { chance: 1, effectHitRate: 0.28, value: 0.3, turns: 2 },
    }))
    expect(of('servant-of-tides-4052010')).toContainEqual(expect.objectContaining({ kind: 'death-blast', element: 'Ice', hpRatio: 0.15, toughness: 30 }))
    expect(of('furbo-journalist-501211002').find((x) => x.kind === 'death-punchline')).toMatchObject({ ratio: 'killing-attack-dmg/max-hp', buffTurns: 2, tiers: PHOTO.tiers })
    expect(s.unmodelled.some((u) => /death passive/.test(u))).toBe(false)
  })
})

// The decoder on the real monster configs. Skipped without the datamine copy (.gamedata-stages, tools/gamedata/fetch.mjs --needs).
describe.skipIf(!existsSync(resolve(ROOT, '.gamedata-stages/SOURCE.txt')))('death-rattle.mjs on the datamine', () => {
  it('decodes the three PF 2028 death passives and leaves a conditional insert (the Joy Ascendant) as a note', async () => {
    const data = await import(pathToFileURL(resolve(ROOT, 'tools/gamedata/stages/data.mjs')).href)
    const { decodeDeathRattle } = await import(pathToFileURL(resolve(ROOT, 'tools/gamedata/stages/death-rattle.mjs')).href)
    const d = data.loadData()
    const decode = (id: number) => {
      const e = data.enemyStats(d, id, { eliteGroup: 57, hardLevelGroup: 1, level: 85 })
      return decodeDeathRattle({ e, skills: data.enemySkills(d, e.monster) }).map(({ source, why, ...x }: Record<string, unknown>) => x)
    }
    expect(decode(2012010)).toEqual([{ kind: 'death-blast', element: 'fire', hp_ratio: 0.4, toughness: 30, def_down: { chance: 1, effect_hit_rate: 0.28, value: 0.3, turns: 2 } }])
    expect(decode(4052010)).toEqual([{ kind: 'death-blast', element: 'ice', hp_ratio: 0.15, toughness: 30 }])
    expect(decode(501211002)).toEqual([{
      kind: 'death-punchline', ratio: 'killing-attack-dmg/max-hp', buff_turns: 2,
      tiers: [{ below: 0.3, punchline: 3, buff: { stat: 'ELATION', value: 0.1 } }, { below: 1, punchline: 5, buff: { stat: 'ELATION', value: 0.2 } }, { punchline: 10, buff: { stat: 'ELATION', value: 0.5 } }],
    }])
    // The Illwish Lotus: added OnAdd; its OnDeathrattle inserts the same ability in both branches of a condition (the priority only).
    expect(decode(5022010)).toEqual([{ kind: 'death-punchline', tiers: [{ punchline: 5 }] }])
    // The Comediologist's insert stays behind a real condition (a shield on the player's team): a note.
    expect(decode(8012040)).toEqual([expect.objectContaining({ kind: 'note', modelled: false, text: expect.stringMatching(/Monster_W5_Shell_00_Deathrattle behind a condition/) })])
    const joy = decode(5023010)
    expect(joy.every((x: Record<string, unknown>) => x.kind === 'note' && x.modelled === false)).toBe(true)
    expect(joy.length).toBeGreaterThan(0)
  }, 60_000)
})
