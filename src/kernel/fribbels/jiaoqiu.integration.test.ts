import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents, TurnInfo } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { SolitaryHealing } from '../../equipment/solitaryHealing'
import { Jiaoqiu, jiaoqiuScalings } from '../../kits/jiaoqiu'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Jiaoqiu (1218) and Solitary Healing (24003) through the real kernel (DESIGN.md, K11), local fork 2026-12-11: every hit and every
 * Ashen Roast DoT tick is priced as Fribbels prices it for the state the enemy is in. The expected numbers are built here from
 * Fribbels' own hit list and switches written from the in-game text, not from the kit. The build is the account's kind (Eagle of
 * Twilight Line 4, Sprightly Vonwacq, EHR body, SPD feet, Fire sphere, ERR rope), with EHR above 80% so Hearth Kindle is in play.
 */

const build: KernelBuild = {
  relicSet1: Sets.EagleOfTwilightLine,
  relicSet2: Sets.EagleOfTwilightLine,
  ornamentSet: Sets.SprightlyVonwacq,
  body: Stats.EHR,
  feet: Stats.SPD,
  planarSphere: Stats.Fire_DMG,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.EHR]: 10, [Stats.SPD]: 10, [Stats.ATK_P]: 4 },
}
const profile = loadEnemyProfile('generic-moc')
const unit = (eidolon: number) => ({ characterId: '1218', lightConeId: '24003', eidolon, superimposition: 1 })

interface State {
  stacks: number
  zone: boolean
  /** Solitary Healing's DoT buff (after his Ultimate). */
  coneBuff: boolean
}

const request = (eidolon: number, s: State, count = 3): DamageRequest => ({
  attacker: {
    ...unit(eidolon),
    characterConditionals: {
      ashenRoastStacks: s.stacks,
      ultFieldActive: s.zone,
      e1DmgBoost: true,
      e6ResShred: true,
      ehrToAtkBoost: true,
      e2Dot: true,
    },
    lightConeConditionals: { postUltDotDmgBuff: s.coneBuff },
  },
  teammates: [],
  build,
  enemy: { count, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const hitsOf = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]!
const rate = (hit: { damage: number, scaling?: number }) => hit.damage / hit.scaling!
const price = (eidolon: number, s: State, ability: string) => rate(hitsOf(request(eidolon, s), ability)[0]!)

function battleOf(eidolon: number) {
  const member: MemberSetup = {
    key: 'jq',
    kit: Jiaoqiu,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 1 },
    kernel: { unit: unit(eidolon), build },
    equipment: { lightCone: SolitaryHealing, sets: [] },
  }
  const battle = new Battle({
    members: [member],
    policy: [],
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const act = (name: string) => {
    const before = dealt.length
    battle.member('jq').instance.actions[name]!.use()
    return dealt.slice(before).filter((d) => d.ability !== 'BREAK')
  }
  const enemyTurn = (enemy: string) => {
    battle.timeline.advance(enemy, 1)
    const before = dealt.length
    battle.timeline.step((turn: TurnInfo) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
    return dealt.slice(before).filter((d) => d.kind === 'DOT')
  }
  return { battle, act, enemyTurn }
}

describe('Jiaoqiu: Fribbels\' hit list agrees with the kit text', () => {
  for (const eidolon of [0, 2, 3, 5]) {
    it(`E${eidolon}: BASIC, SKILL (main target only), ULT, and a DOT only with Ashen Roast`, () => {
      const s = jiaoqiuScalings(eidolon)
      const on = request(eidolon, { stacks: 1, zone: true, coneBuff: true })
      expect(hitsOf(on, 'BASIC').map((h) => h.scaling)).toEqual([expect.closeTo(s.basic, 12)])
      expect(hitsOf(on, 'SKILL').map((h) => h.scaling)).toEqual([expect.closeTo(s.skill, 12)])
      expect(hitsOf(on, 'ULT').map((h) => h.scaling)).toEqual([expect.closeTo(s.ult, 12)])
      expect(hitsOf(on, 'DOT').map((h) => h.scaling)).toEqual([expect.closeTo(s.dot + (eidolon >= 2 ? 3 : 0), 12)])
      expect(hitsOf(request(eidolon, { stacks: 0, zone: false, coneBuff: false }), 'DOT').map((h) => h.scaling)).toEqual([0])
    })
  }

  it('worked numbers (game text): Ashen Roast 1 stack x1.15, 3 stacks x1.25; the Zone +15% on Ultimate DMG only', () => {
    const fresh = { stacks: 0, zone: false, coneBuff: false }
    expect(price(0, { ...fresh, stacks: 1 }, 'BASIC') / price(0, fresh, 'BASIC')).toBeCloseTo(1.15, 9)
    expect(price(0, { ...fresh, stacks: 3 }, 'BASIC') / price(0, fresh, 'BASIC')).toBeCloseTo(1.25, 9)
    expect(price(0, { ...fresh, stacks: 3, zone: true }, 'BASIC')).toBeCloseTo(price(0, { ...fresh, stacks: 3 }, 'BASIC'), 6)
    expect(price(0, { ...fresh, stacks: 3, zone: true }, 'ULT') / price(0, { ...fresh, stacks: 3 }, 'ULT')).toBeCloseTo(1.40 / 1.25, 9)
  })
})

describe('Jiaoqiu through the real kernel: each hit and tick at its own price', () => {
  for (const eidolon of [0, 1, 2, 6]) {
    it(`E${eidolon}: Skill, Basic ATK, Ultimate, then the primary's DoT tick`, () => {
      const s = jiaoqiuScalings(eidolon)
      const t = battleOf(eidolon)
      const [a, b, c] = t.battle.enemies.ids as [string, string, string]
      const primary = t.battle.primary
      const talent = s.talentStacks
      const none = { zone: false, coneBuff: false }

      // Skill: every enemy hit carries the Talent's stacks before the damage; the primary then gets 1 more.
      const skill = t.act('skill')
      for (const d of skill) {
        const multiple = d.enemy === primary ? s.skill : s.skillAdjacent
        expect(d.damage, `skill on ${d.enemy}`).toBeCloseTo(multiple * price(eidolon, { stacks: talent, ...none }, 'SKILL'), 6)
      }
      const afterSkill = (x: string) => (x === primary ? talent + 1 : t.battle.adjacentEnemies(primary).includes(x) ? talent : 0)

      // Basic ATK on the primary.
      const basic = t.act('basic')
      const primaryStacks = Math.min(s.maxStacks, afterSkill(primary) + talent)
      expect(basic.map((d) => d.damage)).toEqual([expect.closeTo(s.basic * price(eidolon, { stacks: primaryStacks, ...none }, 'BASIC'), 6)])

      // Ultimate: all raised to the highest, the Zone, the Talent's stacks, then the AoE, with Solitary Healing's buff on.
      t.battle.party.setEnergy('jq', 100)
      const highest = Math.max(primaryStacks, ...[a, b, c].filter((x) => x !== primary).map(afterSkill))
      const stacks = Math.min(s.maxStacks, highest + talent)
      const ult = t.act('ultimate')
      expect(ult).toHaveLength(3)
      for (const d of ult) expect(d.damage).toBeCloseTo(s.ult * price(eidolon, { stacks, zone: true, coneBuff: true }, 'ULT'), 6)

      // The DoT tick at the primary's turn start: Fribbels' DOT per 100% at the full multiple.
      const dot = t.enemyTurn(primary)
      const multiple = s.dot + (eidolon >= 2 ? 3 : 0)
      expect(dot.map((d) => [d.enemy, d.scaling])).toEqual([[primary, multiple]])
      expect(dot[0]!.damage).toBeCloseTo(hitsOf(request(eidolon, { stacks, zone: true, coneBuff: true }), 'DOT')[0]!.damage, 6)
    })
  }

  it('the DOT hit reports Fribbels\' landing factor (dotLanding): below 1 at 90% Effect RES, and the price divided by it is the landed one', () => {
    const s = { stacks: 1, zone: false, coneBuff: false }
    const landed = hitsOf(request(0, s), 'DOT')[0]!
    const r = request(0, s)
    const resisted = hitsOf({ ...r, enemy: { ...r.enemy, effectResistance: 0.9 } }, 'DOT')[0]!
    expect(landed.dotLanding).toBe(1)
    expect(resisted.dotLanding!).toBeGreaterThan(0)
    expect(resisted.dotLanding!).toBeLessThan(1)
    expect(resisted.damage / resisted.dotLanding!).toBeCloseTo(landed.damage, 6)
    expect(hitsOf(r, 'ULT')[0]!.dotLanding).toBeUndefined()
  })

  it('Solitary Healing\'s 24% raises the DoT tick, not the Ultimate', () => {
    const on = { stacks: 1, zone: true, coneBuff: true }
    const off = { ...on, coneBuff: false }
    expect(price(0, on, 'DOT')).toBeGreaterThan(price(0, off, 'DOT') * 1.05)
    expect(price(0, on, 'ULT')).toBeCloseTo(price(0, off, 'ULT'), 6)
  })
})
