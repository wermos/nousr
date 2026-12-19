import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { FlyIntoAPinkTomorrow } from '../../equipment/flyIntoAPinkTomorrow'
import { HeroOfTriumphantSong } from '../../equipment/heroOfTriumphantSong'
import { trailblazerRemembranceScalings, TrailblazerRemembrance } from '../../kits/trailblazerRemembrance'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Trailblazer (Remembrance) (8008) through the real kernel, with her Fly Into a Pink Tomorrow (S5) and Hero of Triumphant Song 4 pieces.
 * What these pin (Computed, the real Fribbels kernel at the pinned commit):
 * - The kernel's multiples equal the text's at E0 and E5/E6: Basic ATK, both parts of the Enhanced Basic ATK, the Ultimate, the
 *   Memosprite Skill (4 bounces + the AoE in one hit).
 * - Her Basic ATK and Ultimate through the kit equal the kernel's own price for a request written from the text's switches.
 * - Mem's Support on a teammate (Archer, 220 Max Energy): True DMG 30% + 20% (A6: 120 energy over 100, capped) = x1.5 on his hits;
 *   E1's CRIT Rate +10% on top.
 * - E6: her Ultimate is priced at 100% CRIT Rate.
 * - The light cone's +100% on the Enhanced Basic ATK: Fribbels' switch reaches her hit only; the module's injected DMG% gives Mem's
 *   hit the same factor (config `MEquip_22006_Sub2` on "Caster + CasterServant").
 */

const build: KernelBuild = {
  relicSet1: Sets.HeroOfTriumphantSong,
  relicSet2: Sets.HeroOfTriumphantSong,
  ornamentSet: Sets.BrokenKeel,
  body: Stats.CD,
  feet: Stats.SPD,
  planarSphere: Stats.HP_P,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.CD]: 10, [Stats.SPD]: 8 },
}
const archerBuild: KernelBuild = {
  relicSet1: Sets.GeniusOfBrilliantStars,
  relicSet2: Sets.GeniusOfBrilliantStars,
  ornamentSet: Sets.TengokuLivestream,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Quantum_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.CR]: 10, [Stats.CD]: 10 },
}
const profile = loadEnemyProfile('generic-moc')
const ENEMY = { count: 3, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false }

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const rmcUnit = (eidolon: number) => ({ characterId: '8008', lightConeId: '22006', eidolon, superimposition: 5 })
const OFF = { memsSupport: false, energyTrueDmgValue: false, e1CrBuff: false, e4TrueDmgBoost: false }
const own = (eidolon: number, cc: Record<string, boolean>, lc: Record<string, boolean> = {}): DamageRequest => ({
  attacker: { ...rmcUnit(eidolon), characterConditionals: { enhancedBasic: false, teamCdBuff: false, e6UltCrBoost: eidolon >= 6, ...OFF, ...cc }, lightConeConditionals: { dmgBoost: true, enhancedBasicBoost: false, ...lc } },
  teammates: [],
  build,
  setConditionals: { [Sets.HeroOfTriumphantSong]: false, [Sets.BrokenKeel]: false },
  enemy: ENEMY,
})
const scalings = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]!.map((h) => h.scaling)
const perUnit = (r: DamageRequest, ability: string, i = 0) => {
  const h = kernel.actionDamage(r).hits[ability]![i]!
  return h.damage / h.scaling!
}

describe('the kernel\'s multiples are the text\'s', () => {
  it('E0 and E6', () => {
    for (const e of [0, 6]) {
      const s = trailblazerRemembranceScalings(e)
      expect(scalings(own(e, {}), 'BASIC')).toEqual([s.basic])
      expect(scalings(own(e, { enhancedBasic: true }), 'BASIC')).toEqual([s.enhanced, s.enhanced])
      expect(scalings(own(e, {}), 'ULT')).toEqual([s.ult])
      expect(scalings(own(e, {}), 'MEMO_SKILL')[0]).toBeCloseTo(4 * s.bounce + s.memAoe, 9)
    }
  })
})

describe('through the kit', () => {
  function setup() {
    const rmc: MemberSetup = {
      key: 'rmc',
      kit: TrailblazerRemembrance,
      eidolon: 6,
      affinitiveEidolon: false,
      stats: { maxHp: 1e9, def: 1000, baseSpd: 50, critDmg: 2 },
      kernel: { unit: rmcUnit(6), build },
      equipment: { lightCone: FlyIntoAPinkTomorrow, sets: [{ module: HeroOfTriumphantSong, pieces: 4 }] },
    }
    const battle = new Battle({
      members: [rmc], policy: [], profile, enemyCount: 3, weaknesses: 'all', cycles: 1,
      start: { energy: 0, skillPoints: 3, techniques: false }, kernel,
    })
    const dealt: EngineEvents['damageDealt'][] = []
    battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
    return { battle, dealt }
  }
  const sum = (d: EngineEvents['damageDealt'][], ability: string) => d.filter((x) => x.ability === ability).reduce((a, x) => a + x.damage, 0)

  it('her Basic ATK equals the kernel\'s price with the text\'s switches (no Mem: no team CRIT DMG, no set CRIT DMG)', () => {
    const { battle, dealt } = setup()
    battle.member('rmc').instance.actions.basic!.use()
    const r = own(6, {})
    expect(sum(dealt, 'BASIC') / (perUnit(r, 'BASIC') * 1.1)).toBeCloseTo(1, 9)
  })

  it('her Ultimate (Mem\'s hit on 3 enemies): Mem on the field, its talent and the set\'s CRIT DMG at the hit, E6 CRIT Rate', () => {
    const { battle, dealt } = setup()
    battle.party.setEnergy('rmc', 160)
    battle.member('rmc').instance.actions.ultimate!.use()
    const r = { ...own(6, { teamCdBuff: true }), setConditionals: { [Sets.HeroOfTriumphantSong]: true, [Sets.BrokenKeel]: false } }
    expect(sum(dealt, 'ULT') / (3 * 2.64 * perUnit(r, 'ULT'))).toBeCloseTo(1, 9)
  })
})

describe('E6 and Mem\'s Support', () => {
  it('E6: her Ultimate is priced at 100% CRIT Rate', () => {
    const on = kernel.actionDamage(own(6, {})).hits.ULT![0]!.damage
    const off = kernel.actionDamage(own(6, { e6UltCrBoost: false })).hits.ULT![0]!.damage
    expect(on).toBeGreaterThan(off)
  })

  it('on Archer (220 Max Energy): x1.5 on his Skill (30% + 20% True DMG); E1\'s +10% CRIT Rate on top', () => {
    const archer = (cc: Record<string, boolean>): DamageRequest => ({
      attacker: { characterId: '1015', lightConeId: '23056', eidolon: 1, superimposition: 1, characterConditionals: { cdBuff: false, skillEnhances: 0 } },
      teammates: [{ ...rmcUnit(6), characterConditionals: { teamCdBuff: false, memCDValue: 2, ...OFF, ...cc }, lightConeConditionals: { dmgBoost: false } }],
      build: archerBuild,
      setConditionals: { [Sets.GeniusOfBrilliantStars]: true, [Sets.TengokuLivestream]: false },
      enemy: ENEMY,
    })
    const base = perUnit(archer({}), 'SKILL')
    expect(perUnit(archer({ memsSupport: true }), 'SKILL') / base).toBeCloseTo(1.3, 9)
    expect(perUnit(archer({ memsSupport: true, energyTrueDmgValue: true }), 'SKILL') / base).toBeCloseTo(1.5, 9)
    expect(perUnit(archer({ memsSupport: true, energyTrueDmgValue: true, e1CrBuff: true }), 'SKILL') / base).toBeGreaterThan(1.5)
  })
})

describe('Fly Into a Pink Tomorrow on the Enhanced Basic ATK', () => {
  it('Fribbels\' switch boosts her hit only; the injected DMG% gives Mem\'s hit the same factor', () => {
    const plain = own(6, { enhancedBasic: true }, { enhancedBasicBoost: false })
    const boosted = own(6, { enhancedBasic: true }, { enhancedBasicBoost: true })
    const injected: DamageRequest = {
      ...boosted,
      injectedBuffs: [{ stat: 'DMG_PERCENT', value: 1, target: 'selfAndMemosprite', abilityKind: 'BASIC', damageType: 'MEMO' }],
    }
    const herFactor = perUnit(boosted, 'BASIC', 0) / perUnit(plain, 'BASIC', 0)
    expect(herFactor).toBeGreaterThan(1.5)
    // Fribbels alone: Mem's hit unchanged.
    expect(perUnit(boosted, 'BASIC', 1) / perUnit(plain, 'BASIC', 1)).toBeCloseTo(1, 9)
    // With the module's injection: the same factor as hers, and hers unchanged.
    expect(perUnit(injected, 'BASIC', 1) / perUnit(plain, 'BASIC', 1)).toBeCloseTo(herFactor, 9)
    expect(perUnit(injected, 'BASIC', 0)).toBeCloseTo(perUnit(boosted, 'BASIC', 0), 6)
  })
})

describe('pinned numbers (framework review RMC-R8)', () => {
  const archer = (rmc: { eidolon?: number, superimposition?: number, cc?: Record<string, number | boolean>, lc?: Record<string, boolean> }, injectedBuffs?: DamageRequest['injectedBuffs']): DamageRequest => ({
    attacker: { characterId: '1015', lightConeId: '23056', eidolon: 1, superimposition: 1, characterConditionals: { cdBuff: false, skillEnhances: 0 } },
    teammates: [{
      ...rmcUnit(rmc.eidolon ?? 6),
      superimposition: rmc.superimposition ?? 5,
      characterConditionals: { teamCdBuff: false, memCDValue: 2, ...OFF, ...rmc.cc },
      lightConeConditionals: { dmgBoost: false, ...rmc.lc },
    }],
    build: archerBuild,
    setConditionals: { [Sets.GeniusOfBrilliantStars]: true, [Sets.TengokuLivestream]: false },
    enemy: ENEMY,
    ...(injectedBuffs && { injectedBuffs }),
  })
  const stats = (r: DamageRequest) => kernel.actionDamage(r).stats

  it('the team CRIT DMG on a teammate: 13.2% x Mem\'s CRIT DMG + 26.4% at E3+ (memCDValue 2: +52.8%), 12% x + 24% at E0 (+48%)', () => {
    for (const [e, gain] of [[6, 0.132 * 2 + 0.264], [0, 0.12 * 2 + 0.24]] as const) {
      const off = stats(archer({ eidolon: e })).CD
      const on = stats(archer({ eidolon: e, cc: { teamCdBuff: true } })).CD
      expect(on - off).toBeCloseTo(gain, 5)
    }
  })

  it('E1: the holder\'s CRIT Rate +10%', () => {
    const base = stats(archer({ cc: { memsSupport: true } })).CR
    expect(stats(archer({ cc: { memsSupport: true, e1CrBuff: true } })).CR - base).toBeCloseTo(0.1, 5)
  })

  it('E4: a holder with 0 Max Energy gets +6% True DMG (Castorice: x1.30 -> x1.36)', () => {
    const castorice = (cc: Record<string, boolean>): DamageRequest => ({
      attacker: { characterId: '1407', lightConeId: '23040', eidolon: 0, superimposition: 1 },
      teammates: [{ ...rmcUnit(6), characterConditionals: { teamCdBuff: false, memCDValue: 2, ...OFF, ...cc }, lightConeConditionals: { dmgBoost: false } }],
      build: archerBuild,
      setConditionals: { [Sets.GeniusOfBrilliantStars]: false, [Sets.TengokuLivestream]: false },
      enemy: ENEMY,
    })
    const base = perUnit(castorice({}), 'BASIC')
    expect(perUnit(castorice({ memsSupport: true }), 'BASIC') / base).toBeCloseTo(1.3, 9)
    expect(perUnit(castorice({ memsSupport: true, e4TrueDmgBoost: true }), 'BASIC') / base).toBeCloseTo(1.36, 9)
    // Why the kit leaves Fribbels' A6 switch off: its metadata gives her 120 Max Energy (+4%); the config's MaxSP 0 gives 0.
    expect(perUnit(castorice({ memsSupport: true, energyTrueDmgValue: true }), 'BASIC') / base).toBeCloseTo(1.34, 9)
  })

  it('the kit\'s A6 injection (TRUE_DMG 0.2 for Archer, 220 Max Energy) prices as Fribbels\' own switch there: x1.5', () => {
    const base = perUnit(archer({}), 'SKILL')
    expect(perUnit(archer({ cc: { memsSupport: true } }, [{ stat: 'TRUE_DMG', value: 0.2, target: 'team' }]), 'SKILL') / base).toBeCloseTo(1.5, 9)
    expect(perUnit(archer({ cc: { memsSupport: true, energyTrueDmgValue: true } }), 'SKILL') / base).toBeCloseTo(1.5, 9)
  })

  it('the light cone\'s team DMG is +16% DMG at S5 (+8% at S1) on a teammate: the same as that DMG% injected', () => {
    for (const [s, dmg] of [[5, 0.16], [1, 0.08]] as const) {
      const lc = perUnit(archer({ superimposition: s, lc: { dmgBoost: true } }), 'SKILL')
      const injected = perUnit(archer({ superimposition: s }, [{ stat: 'DMG_PERCENT', value: dmg, target: 'self' }]), 'SKILL')
      expect(lc / injected).toBeCloseTo(1, 9)
      expect(lc / perUnit(archer({ superimposition: s }), 'SKILL')).toBeGreaterThan(1)
    }
  })
})

describe('Mem\'s Friends! Together! is reported as unconvertible CRIT DMG (the game\'s CriticalDamageConvert)', () => {
  // Sparkle's Skill reads her CriticalDamageBase, which leaves this buff out (sparkle.ts snapshot; ledger 221).
  const sparkleWith = (teamCdBuff: boolean): DamageRequest => ({
    attacker: { characterId: '1306b1', lightConeId: '21018', eidolon: 0, superimposition: 5, characterConditionals: { skillBuffs: false, cipherBuff: false, talentStacks: 0 } },
    teammates: [{ ...rmcUnit(0), characterConditionals: { teamCdBuff, memCDValue: 2.0, ...OFF } }],
    build: archerBuild,
    enemy: ENEMY,
  })
  it('on a teammate holding it, CD rises by exactly the unconvertible part; none without it', () => {
    const off = kernel.actionDamage(sparkleWith(false)).stats
    const on = kernel.actionDamage(sparkleWith(true)).stats
    expect(off.unconvertibleCD).toBe(0)
    expect(on.unconvertibleCD!).toBeCloseTo(0.12 * 2.0 + 0.24, 9) // Fribbels' level-10 Friends! Together! on Mem's CRIT DMG 2.0
    expect(on.CD - on.unconvertibleCD!).toBeCloseTo(off.CD, 9)
  })
})
