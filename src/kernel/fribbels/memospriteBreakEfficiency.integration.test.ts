import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Each hit's Weakness Break Efficiency is its SOURCE entity's (local fork 2026-12-11; framework review EV #26): the runner sized a
 * memosprite's toughness with its owner's (`stats.breakEfficiency`), so Fribbels' memosprite-only buffs never reached a memosprite hit.
 * Data: Evernight E4 `StanceBreakAddedRatio` 0.25 on every ally servant and 0.5 on Evey (her own 0.25 plus the team-wide 0.25), none
 * on Evernight; Ruan Mei's Overtone +50% on all allies (Fribbels' FullTeam reaches memosprites too).
 */

const build: KernelBuild = {
  relicSet1: Sets.HeroOfTriumphantSong,
  relicSet2: Sets.HeroOfTriumphantSong,
  ornamentSet: Sets.BrokenKeel,
  body: Stats.CD,
  feet: Stats.SPD,
  planarSphere: Stats.HP_P,
  linkRope: Stats.ERR,
  substatRolls: {},
}
const ENEMY = { count: 3, level: 95, maxToughness: 600, resistance: 0.2, elementalWeak: true, weaknessBroken: false }
const SETS = { [Sets.HeroOfTriumphantSong]: false, [Sets.BrokenKeel]: false }

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const evernightOwn = (eidolon: number): DamageRequest => ({
  attacker: {
    characterId: '1413', lightConeId: '24005', eidolon, superimposition: 1,
    characterConditionals: {
      memoTalentDmgBuff: false, traceCritBuffs: false, talentMemoCdBuff: false, skillMemoCdBuff: false, memoriaStacks: 0, enhancedState: false,
      cyreneSpecialEffect: false, e1FinalDmg: false, e2CdBuff: false, e4Buffs: eidolon >= 4, e6ResPen: false,
    },
  },
  teammates: [],
  build,
  setConditionals: SETS,
  enemy: ENEMY,
})
const rmc = (teammates: DamageRequest['teammates']): DamageRequest => ({
  attacker: {
    characterId: '8008', lightConeId: '22006', eidolon: 0, superimposition: 5,
    characterConditionals: { enhancedBasic: false, teamCdBuff: false, memsSupport: false, energyTrueDmgValue: false, e1CrBuff: false, e4TrueDmgBoost: false, e6UltCrBoost: false },
  },
  teammates,
  build,
  setConditionals: SETS,
  enemy: ENEMY,
})
const evernightMate = { characterId: '1413', lightConeId: '24005', eidolon: 4, superimposition: 1, characterConditionals: { enhancedState: false, cyreneSpecialEffect: false, skillMemoCdBuff: false, evernightCombatCD: 0, e1FinalDmg: false, e4Buffs: true, e6ResPen: false } }
const ruanMeiMate = { characterId: '1303', lightConeId: '23019', eidolon: 0, superimposition: 1, characterConditionals: { skillOvertoneBuff: true, teamSpdBuff: true, teamBEBuff: true, ultFieldActive: true, e2AtkBoost: false, teamDmgBuff: false } }

/** Per ability, each hit's reported Break Efficiency (abilities with hits only), and the primary's `stats.breakEfficiency`. */
const of = (r: DamageRequest) => {
  const result = kernel.actionDamage(r)
  return { stats: result.stats.breakEfficiency, hit: (ability: string, i = 0) => result.hits[ability]![i]!.breakEfficiency }
}

describe('a hit\'s Break Efficiency is its source entity\'s', () => {
  it('Evernight E4: Evey\'s memosprite skill and Ultimate hit 0.5, her Basic ATK 0 (the primary\'s stats 0); E0: 0 everywhere', () => {
    const e4 = of(evernightOwn(4))
    expect([e4.stats, e4.hit('BASIC'), e4.hit('MEMO_SKILL'), e4.hit('ULT')]).toEqual([0, 0, 0.5, 0.5])
    const e0 = of(evernightOwn(0))
    expect([e0.stats, e0.hit('BASIC'), e0.hit('MEMO_SKILL'), e0.hit('ULT')]).toEqual([0, 0, 0, 0])
  })

  it('a teammate\'s memosprite with Evernight E4 on the team: Mem\'s hits 0.25, the Trailblazer\'s own Basic ATK 0', () => {
    const alone = of(rmc([]))
    expect([alone.hit('BASIC'), alone.hit('MEMO_SKILL'), alone.hit('ULT')]).toEqual([0, 0, 0])
    const withEvernight = of(rmc([evernightMate]))
    expect([withEvernight.stats, withEvernight.hit('BASIC'), withEvernight.hit('MEMO_SKILL'), withEvernight.hit('ULT')]).toEqual([0, 0, 0.25, 0.25])
  })

  it('a team-wide buff reaches both entities alike (Ruan Mei\'s Overtone: 0.5 on the Trailblazer and on Mem)', () => {
    const withRuanMei = of(rmc([ruanMeiMate]))
    expect([withRuanMei.stats, withRuanMei.hit('BASIC'), withRuanMei.hit('MEMO_SKILL'), withRuanMei.hit('ULT')]).toEqual([0.5, 0.5, 0.5, 0.5])
  })
})
