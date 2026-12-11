import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { BrokenKeel } from '../../equipment/brokenKeel'
import type { LightConeModule } from '../../equipment/equipment'
import { MusketeerOfWildWheat } from '../../equipment/index'
import { PasserbyOfWanderingCloud } from '../../equipment/passerbyOfWanderingCloud'
import { PerfectTiming } from '../../equipment/perfectTiming'
import { QuidProQuo } from '../../equipment/quidProQuo'
import type { Kit } from '../../kits/kit'
import { Luocha, luochaScalings, ZONE_MODIFIER } from '../../kits/luocha'
import { LevelView, loadLevelTable, maxLevels } from '../../levels/levels'
import type { DamageKernel, DamageRequest, DamageResult, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Luocha through the real kernel (K3). What these pin:
 * - Basic ATK and Ultimate are Fribbels' BASIC and ULT hits (on 1, 3 and 5 enemies), at E0, E1 and E3 (E3: Basic Lv7 110%).
 * - The Skill heal is Fribbels' SKILL_HEAL and the Zone heal its TALENT_HEAL, each = (share of ATK + flat) x (1 + Outgoing Healing) with
 *   the kernel's own stats; Sanctified (no Fribbels hit) and below-maximum levels are that formula with the text's numbers.
 * - E1's fieldActive (+20% ATK for the team) reaches a teammate's price while the Zone is up.
 * - Perfect Timing adds min(cap, share x Effect RES) Outgoing Healing; Passerby 2 pieces adds 10%.
 */

const profile = loadEnemyProfile('generic-moc')
const enemyOf = (count: number) => ({ count, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false })

const unitOf = (eidolon: number, lightConeId = '21021', superimposition = 5): KernelUnit => ({ characterId: '1203', lightConeId, eidolon, superimposition })
const buildOf = (relic: string = Sets.PasserbyOfWanderingCloud): KernelBuild => ({
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: relic,
  ornamentSet: Sets.BrokenKeel,
  body: Stats.OHB,
  feet: Stats.SPD,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.SPD]: 10, [Stats.RES]: 4 },
})
const allyUnit: KernelUnit = { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }
const allyBuild: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat, relicSet2: Sets.MusketeerOfWildWheat, ornamentSet: Sets.InertSalsotto,
  body: Stats.CD, feet: Stats.ATK_P, planarSphere: Stats.Lightning_DMG, linkRope: Stats.ATK_P,
  substatRolls: { [Stats.CR]: 10, [Stats.CD]: 10 },
}

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const recording = (requests: DamageRequest[]): DamageKernel => ({
  actionDamage: (request: DamageRequest): DamageResult => {
    requests.push(request)
    return kernel.actionDamage(request)
  },
})

/** An ally that only Basic ATKs, carrying Acheron's identity so the real kernel prices its hit. */
const stub: Kit = {
  characterId: 'stub',
  path: 'Nihility',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

interface Options {
  enemies?: number
  cone?: LightConeModule
  coneId?: string
  levels?: { basic?: number, skill?: number, ult?: number, talent?: number }
}

function setup(eidolon: number, o: Options = {}) {
  const unit = unitOf(eidolon, o.coneId ?? '21021')
  const build = buildOf()
  const basic = kernel.basicStats(unit, build)
  const table = loadLevelTable('1203', 0)!
  const full = maxLevels(table, eidolon)
  const levels = o.levels === undefined ? undefined : new LevelView(table, { ...full, abilities: { ...full.abilities, ...o.levels }, source: 'scenario' }, eidolon)
  const lc: MemberSetup = {
    key: 'lc', kit: Luocha, eidolon, affinitiveEidolon: false,
    ...(levels !== undefined && { levels }),
    stats: { maxHp: basic.HP, def: basic.DEF, baseSpd: basic.baseSPD, spdFlat: basic.SPD - basic.baseSPD, effectRes: basic.RES },
    kernel: { unit, build },
    equipment: {
      lightCone: o.cone ?? QuidProQuo,
      sets: [{ module: MusketeerOfWildWheat, pieces: 2 }, { module: PasserbyOfWanderingCloud, pieces: 2 }, { module: BrokenKeel, pieces: 2 }],
    },
  }
  const ally: MemberSetup = {
    key: 'ach', kit: stub, eidolon: 0, affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 101 },
    kernel: { unit: allyUnit, build: allyBuild },
  }
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members: [lc, ally],
    policy: [{ unit: 'lc', use: 'basic', when: [] }, { unit: 'ach', use: 'basic', when: [] }],
    profile,
    enemyCount: o.enemies ?? 1,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel: recording(requests),
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const healed: EngineEvents['healed'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  battle.timeline.bus.on('healed', (e) => healed.push(e))
  return { battle, lc, dealt, healed, requests, act: battle.member('lc').instance.actions, ally: battle.member('ach').instance.actions }
}

/** His own request, written from the text and Fribbels' switch names, not from the kit. */
const own = (lc: MemberSetup, fieldActive: boolean, enemies = 1, lightConeConditionals: Record<string, boolean> = {}): DamageRequest => ({
  attacker: { ...lc.kernel.unit, characterConditionals: { fieldActive, e6ResReduction: false }, lightConeConditionals },
  teammates: [{ ...allyUnit }],
  build: lc.kernel.build,
  enemy: enemyOf(enemies),
})
const amounts = (healed: EngineEvents['healed'][], unit: string) => healed.filter((h) => h.unit === unit && h.source === 'lc').map((h) => h.amount + h.overheal)
const sum = (dealt: EngineEvents['damageDealt'][], ability: string) => dealt.filter((d) => d.ability === ability).reduce((t, d) => t + d.damage, 0)

describe('Luocha: Basic ATK and Ultimate are Fribbels\' hits', () => {
  for (const eidolon of [0, 1, 3]) {
    for (const enemies of [1, 3, 5]) {
      it(`E${eidolon}, ${enemies} enemies: BASIC hit 0 and ULT hit 0 on every enemy`, () => {
        const { lc, act, dealt, battle } = setup(eidolon, { enemies })
        const s = luochaScalings(eidolon)
        act.basic!.use()
        const k = kernel.actionDamage(own(lc, false, enemies))
        expect(k.hits.BASIC![0]!.scaling).toBeCloseTo(s.basic, 12)
        expect(sum(dealt, 'BASIC')).toBeCloseTo(k.damage.BASIC!, 4)
        battle.party.setEnergy('lc', 100)
        act.ultimate!.use()
        expect(k.hits.ULT![0]!.scaling).toBeCloseTo(s.ult, 12)
        expect(dealt.filter((d) => d.ability === 'ULT')).toHaveLength(enemies)
        expect(sum(dealt, 'ULT')).toBeCloseTo(k.damage.ULT! * enemies, 2)
      })
    }
  }
})

describe('Luocha: heals are Fribbels\' SKILL_HEAL and TALENT_HEAL', () => {
  for (const eidolon of [0, 3]) {
    it(`E${eidolon}: Skill = SKILL_HEAL = (share x ATK + flat) x (1 + OHB); Zone = TALENT_HEAL; Sanctified (7% ATK + 93) x (1 + OHB)`, () => {
      const { battle, lc, act, ally, healed } = setup(eidolon)
      const s = luochaScalings(eidolon)
      battle.party.takeDamage('ach', 300_000, 'enemy1')
      act.skill!.use('ach')
      const k = kernel.actionDamage(own(lc, false))
      const skillHeal = k.hits.SKILL_HEAL![0]!
      expect(skillHeal.output).toBe('HEAL')
      expect(skillHeal.damage).toBeCloseTo((s.skillHeal.pct * k.stats.ATK + s.skillHeal.flat) * (1 + k.stats.OHB), 4)
      expect(amounts(healed, 'ach')).toEqual([expect.closeTo(skillHeal.damage, 4)])

      act.skill!.use('ach')
      expect(battle.timeline.modifiers.has('lc', ZONE_MODIFIER)).toBe(true)
      battle.party.takeDamage('lc', 1000, 'enemy1')
      healed.length = 0
      ally.basic!.use()
      const kz = kernel.actionDamage(own(lc, true))
      const zoneHeal = kz.hits.TALENT_HEAL![0]!
      expect(zoneHeal.damage).toBeCloseTo((s.zoneHeal.pct * kz.stats.ATK + s.zoneHeal.flat) * (1 + kz.stats.OHB), 4)
      expect(amounts(healed, 'ach')).toEqual([expect.closeTo(zoneHeal.damage, 4)])
      expect(amounts(healed, 'lc')).toEqual([expect.closeTo((0.07 * kz.stats.ATK + 93) * (1 + kz.stats.OHB), 4)])
    })
  }

  it('below the maximum (Skill Lv8, Talent Lv8): (56% ATK + 710) and (16.8% ATK + 213), x (1 + OHB) of the kernel\'s stats', () => {
    const { battle, lc, act, ally, healed } = setup(0, { levels: { basic: 5, skill: 8, ult: 8, talent: 8 } })
    battle.party.takeDamage('ach', 300_000, 'enemy1')
    act.skill!.use('ach')
    const k = kernel.actionDamage(own(lc, false))
    expect(amounts(healed, 'ach')).toEqual([expect.closeTo((0.56 * k.stats.ATK + 710) * (1 + k.stats.OHB), 4)])
    act.skill!.use('ach')
    healed.length = 0
    ally.basic!.use()
    const kz = kernel.actionDamage(own(lc, true))
    expect(amounts(healed, 'ach')).toEqual([expect.closeTo((0.168 * kz.stats.ATK + 213) * (1 + kz.stats.OHB), 4)])
  })
})

describe('Luocha: E1 and the gear', () => {
  it('E1: while the Zone is up a teammate is priced with fieldActive (its ATK +20% of base)', () => {
    const { act, ally, requests, dealt } = setup(1)
    act.skill!.use('ach')
    act.skill!.use('ach')
    ally.basic!.use()
    const r = requests.filter((x) => x.attacker.characterId === '1308').at(-1)!
    expect(r.teammates.find((t) => t.characterId === '1203')!.characterConditionals).toEqual({ fieldActive: true, e6ResReduction: false })
    const on = kernel.actionDamage(r)
    const off = kernel.actionDamage({ ...r, teammates: r.teammates.map((t) => (t.characterId === '1203' ? { ...t, characterConditionals: { fieldActive: false, e6ResReduction: false } } : t)) })
    expect(on.stats.ATK).toBeGreaterThan(off.stats.ATK)
    expect(dealt.filter((d) => d.attacker === 'ach').at(-1)!.damage).toBeCloseTo(on.damage.BASIC!, 4)
  })

  it('Perfect Timing S5: + min(27%, 45% x Effect RES) Outgoing Healing; Passerby 2 pieces + 10%', () => {
    const pt = kernel.actionDamage({ ...own({ kernel: { unit: unitOf(0, '21014'), build: buildOf() } } as MemberSetup, false, 1, { resToHealingBoost: true }) })
    const ptOff = kernel.actionDamage({ ...own({ kernel: { unit: unitOf(0, '21014'), build: buildOf() } } as MemberSetup, false, 1, { resToHealingBoost: false }) })
    expect(pt.stats.OHB - ptOff.stats.OHB).toBeCloseTo(Math.min(0.27, 0.45 * pt.stats.RES), 6)
    const passerby = kernel.actionDamage(own({ kernel: { unit: unitOf(0), build: buildOf(Sets.PasserbyOfWanderingCloud) } } as MemberSetup, false))
    const musketeer = kernel.actionDamage(own({ kernel: { unit: unitOf(0), build: buildOf(Sets.MusketeerOfWildWheat) } } as MemberSetup, false))
    expect(passerby.stats.OHB - musketeer.stats.OHB).toBeCloseTo(0.1, 6)
  })

  it('Perfect Timing in battle: his Skill heal is priced with the conversion on', () => {
    const { lc, act, healed, battle } = setup(0, { cone: PerfectTiming, coneId: '21014' })
    battle.party.takeDamage('ach', 300_000, 'enemy1')
    act.skill!.use('ach')
    const k = kernel.actionDamage(own(lc, false, 1, { resToHealingBoost: true }))
    expect(amounts(healed, 'ach')).toEqual([expect.closeTo(k.hits.SKILL_HEAL![0]!.damage, 4)])
  })

  it('a whole battle runs with the real kernel and his gear (Quid Pro Quo S5, Passerby, Musketeer, Broken Keel)', () => {
    const { battle, dealt } = setup(0)
    const result = battle.run()
    expect(result).toBeDefined()
    expect(dealt.some((d) => d.attacker === 'lc')).toBe(true)
  })
})
