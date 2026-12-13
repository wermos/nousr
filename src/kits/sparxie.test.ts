import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import { AHA_ID } from '../battle/elation'
import type { Path } from '../battle/party'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, HitResult } from '../kernel/types'
import type { Rule } from '../scenario/types'
import type { Kit } from './kit'
import { dazzling, E2_MODIFIER, E4_MODIFIER, GIFT_LAW, GiftOdds, Sparxie, sparxieScalings } from './sparxie'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const SPARXIE = '1501'
/** Her Elation in the fake kernel's stats. */
const ELATION = 0.5

/**
 * Prices per 100% of each hit, so every price shows the switch it was given:
 * - BASIC hit 0: 1,000. BASIC hit 1 (Talent, only with `enhancedBasic` and `certifiedBanger`): 100 + `certifiedBangerStacks`.
 * - ULT hit 0: 2,000 per 100% of the multiple the kernel reports (0.5 + 0.6 x Elation). ULT hit 1 (Talent, with `certifiedBanger`):
 *   100 + `certifiedBangerStacks`.
 * - ELATION_SKILL hit 0: 100 + `punchlineStacks`.
 * Other attackers: BASIC 1,000 per 100%, ELATION_SKILL 100 + their `punchlineStacks`.
 */
function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const c = request.attacker.characterConditionals ?? {}
      const stats = { ...ZERO_STATS, elation: ELATION }
      if (request.attacker.characterId !== SPARXIE) {
        const p = Number(c.punchlineStacks ?? 0)
        return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], ELATION_SKILL: [{ damage: 100 + p, scaling: 1 }], BREAK: [{ damage: 0 }] }, stats)
      }
      const s = sparxieScalings(request.attacker.eidolon)
      const cb = Number(c.certifiedBangerStacks ?? 0)
      const p = Number(c.punchlineStacks ?? 0)
      const n = Number(c.engagementFarmingStacks ?? 0)
      const basic: HitResult[] = [{ damage: 1000 * (s.basic + s.engagement * n), scaling: s.basic + s.engagement * n }]
      if (c.enhancedBasic === true && c.certifiedBanger === true) basic.push({ damage: (100 + cb) * 0.4, scaling: 0.4 })
      const ultScaling = s.ult + 0.6 * ELATION
      const ult: HitResult[] = [{ damage: 2000 * ultScaling, scaling: ultScaling }]
      if (c.certifiedBanger === true) ult.push({ damage: (100 + cb) * s.talentUlt, scaling: s.talentUlt })
      return fakeResult({ BASIC: basic, ULT: ult, ELATION_SKILL: [{ damage: 100 + p, scaling: 1 }], BREAK: [{ damage: 0 }] }, stats)
    },
  }
}

/** A teammate: Basic ATK only, and an Elation Skill (100% AoE) when it is on the Elation path. */
const makeAlly = (path: Path): Kit => ({
  characterId: 'ally',
  path,
  element: 'Ice',
  maxEnergy: 0,
  create: (battle, self) => {
    if (path === 'Elation') {
      battle.elation.registerElationSkill(self.key, {
        use: () => battle.attack({ attacker: self.key, ability: 'ELATION_SKILL', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] }),
      })
    }
    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
        },
      },
      attackerState: () => ({ characterConditionals: { punchlineStacks: battle.elation.punchlineTakenIntoAccount() } }),
      teammateState: () => ({}),
    }
  },
})

const sparxie = (eidolon = 0, baseSpd = 100): MemberSetup => ({
  key: 'sparxie',
  kit: Sparxie,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000_000, def: 1000, baseSpd },
  kernel: { unit: { characterId: SPARXIE, lightConeId: '21064', eidolon, superimposition: 1 }, build: noBuild },
})
const ally = (key: string, path: Path, baseSpd = 90): MemberSetup => ({
  key,
  kit: makeAlly(path),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000_000, def: 1000, baseSpd },
  kernel: { unit: { characterId: key, lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

function setup(options: { eidolon?: number, enemies?: number, allies?: MemberSetup[], skillPoints?: number, policy?: Rule[], extra?: Partial<BattleSetup> } = {}) {
  const requests: DamageRequest[] = []
  const members = [sparxie(options.eidolon ?? 0), ...(options.allies ?? [])]
  const battle = new Battle({
    members,
    policy: options.policy ?? members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: options.skillPoints ?? 5, techniques: false },
    kernel: makeKernel(requests),
    ...options.extra,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const sp: EngineEvents['skillPointsChanged'][] = []
  battle.timeline.bus.on('skillPointsChanged', (d) => sp.push(d))
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (d) => actions.push(d))
  const self = battle.member('sparxie').instance
  const q = (name: string) => self.quantities![name]!() as number
  return { battle, requests, dealt, sp, actions, act: self.actions, self, q }
}

const total = (dealt: EngineEvents['damageDealt'][], ability?: string) =>
  dealt.filter((d) => ability === undefined || d.ability === ability).reduce((sum, d) => sum + d.damage, 0)
const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 9)
/** One step of the timeline with the battle's own turn handler (the next queued extra turn, else the next unit). */
const step = (battle: Battle) => battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))

/** Brute force over every sequence of draws: the chance that draw k (0-based, over livestreams of the given lengths) is a Straight Fire. */
function bruteForce(chains: number[]): number[] {
  const out = new Array<number>(chains.reduce((a, b) => a + b, 0)).fill(0)
  const walk = (chain: number, inChain: number, k: number, g: number, m: number, pity: number, w: number) => {
    if (chain === chains.length) return
    if (inChain === chains[chain]) {
      walk(chain + 1, 0, k, GIFT_LAW.straightFire, GIFT_LAW.pool - GIFT_LAW.straightFire, pity, w)
      return
    }
    const forced = pity >= GIFT_LAW.pityDraw - 1 && g > 0
    const p = forced ? 1 : g / (g + m)
    out[k]! += w * p
    if (p > 0) walk(chain, inChain + 1, k + 1, g - 1, m, 0, w * p)
    if (p < 1) walk(chain, inChain + 1, k + 1, g, m - 1, pity + 1, w * (1 - p))
  }
  walk(0, 0, 0, GIFT_LAW.straightFire, GIFT_LAW.pool - GIFT_LAW.straightFire, 0, 1)
  return out
}

describe('the gift odds (expected value of the random gifts)', () => {
  it('a fresh pool with no pity: 3 in 28', () => {
    const odds = new GiftOdds()
    odds.startLivestream()
    close(odds.draw(), 3 / 28)
  })

  it('match a brute-force enumeration over one livestream of 20 draws (pity forces the 7th draw after a Straight Fire)', () => {
    const odds = new GiftOdds()
    odds.startLivestream()
    const exact = Array.from({ length: 20 }, () => odds.draw())
    const brute = bruteForce([20])
    exact.forEach((p, i) => close(p, brute[i]!))
    // Draw 7 is forced unless one of the first six was a Straight Fire: 1 - P(six Unreal Bangers) + P(six) x 1 ... check by hand:
    const sixMisses = (25 / 28) * (24 / 27) * (23 / 26) * (22 / 25) * (21 / 24) * (20 / 23)
    expect(brute[6]).toBeGreaterThan(sixMisses)
  })

  it('carry the pity count across livestreams, with a fresh pool each time', () => {
    const chains = [4, 5, 3, 8]
    const odds = new GiftOdds()
    const exact: number[] = []
    for (const n of chains) {
      odds.startLivestream()
      for (let i = 0; i < n; i++) exact.push(odds.draw())
    }
    bruteForce(chains).forEach((p, i) => close(exact[i]!, p))
  })
})

describe('Basic ATK', () => {
  it('100% ATK to one enemy, +1 Skill Point, +20 energy, toughness 30', () => {
    const { battle, act, dealt } = setup({ skillPoints: 3 })
    act.basic!.use()
    close(total(dealt), 1000)
    expect(dealt[0]!.scaling).toBe(1)
    expect(battle.skillPoints).toBe(4)
    expect(battle.party.get('sparxie').energy).toBe(20)
    expect(battle.enemies.toughness(battle.primary)).toBe(profile.toughness - 30)
  })
})

describe('Skill and Engagement Farming', () => {
  it('the Skill costs 1 Skill Point, starts the livestream and triggers one Engagement Farming with the expected gift; it is not an action', () => {
    const { battle, act, q, actions } = setup({ skillPoints: 3 })
    act.skill!.use()
    const p = 3 / 28
    expect(q('livestream')).toBe(true)
    expect(q('engagement_farming')).toBe(1)
    close(battle.elation.punchline, 2 * p + (1 - p))
    close(battle.skillPoints, 3 - 1 + 2 * p)
    expect(actions).toEqual([])
    expect(battle.member('sparxie').instance.continuesTurn!()).toBe(true)
    // While livestreaming the Skill is not usable again; Engagement Farming is.
    expect(act.skill!.canUse()).toBe(false)
    expect(act.engagement!.canUse()).toBe(true)
  })

  it('each Engagement Farming costs 1 Skill Point and draws the next expected gift; at most 20 per livestream', () => {
    const { battle, act, q } = setup({ skillPoints: 5 })
    const odds = new GiftOdds()
    odds.startLivestream()
    act.skill!.use()
    let punchline = 1 + odds.draw()
    let sp = 5 - 1
    sp += 2 * (3 / 28)
    for (let i = 0; i < 19; i++) {
      battle.gainSkillPoints(1) // keep the pool topped up
      sp = Math.min(5, sp + 1)
      expect(act.engagement!.canUse()).toBe(true)
      act.engagement!.use()
      const p = odds.draw()
      punchline += 1 + p
      sp = Math.min(5, sp - 1 + 2 * p)
    }
    expect(q('engagement_farming')).toBe(20)
    expect(q('engagement_left')).toBe(0)
    expect(act.engagement!.canUse()).toBe(false)
    close(battle.elation.punchline, punchline)
    close(battle.skillPoints, sp)
  })

  it('needs a Skill Point or Thrill; Thrill is spent first and counts as consumed Skill Points (offset "thrill")', () => {
    const { battle, act, sp, q } = setup({ skillPoints: 0 })
    expect(act.skill!.canUse()).toBe(false)
    // An Elation Skill gives 2 Thrill.
    battle.elation.gainPunchline(1)
    battle.elation.grantAhaExtraTurn({ fixedPunchline: 10, source: 'test' })
    step(battle)
    expect(q('thrill')).toBe(2)
    expect(act.skill!.canUse()).toBe(true)
    const before = sp.length
    act.skill!.use()
    expect(q('thrill')).toBe(1)
    expect(battle.skillPoints).toBeCloseTo(2 * (3 / 28), 9)
    expect(sp.slice(before)[0]).toMatchObject({ by: 'sparxie', delta: -1, offset: 'thrill', before: 0, after: 0 })
  })
})

describe('Bloom! Winner Takes All', () => {
  it('blast of (100% + 20% n) / (50% + 10% n) ATK, +40 energy, +1 Skill Point; ends the livestream and the turn', () => {
    const { battle, act, dealt, q, actions } = setup({ enemies: 3, skillPoints: 5 })
    act.skill!.use()
    act.engagement!.use()
    act.engagement!.use()
    const spBefore = battle.skillPoints
    act.basic!.use()
    const n = 3
    // No Certified Banger (no battle start): no Talent hit.
    const main = dealt.filter((d) => d.enemy === battle.primary)
    close(total(main), 1000 * (1 + 0.2 * n))
    close(total(dealt), 1000 * (1 + 0.2 * n) + 2 * 1000 * (0.5 + 0.1 * n))
    expect(battle.party.get('sparxie').energy).toBe(40)
    close(battle.skillPoints, Math.min(5, spBefore + 1))
    expect(q('livestream')).toBe(false)
    expect(q('engagement_farming')).toBe(0)
    expect(battle.member('sparxie').instance.continuesTurn!()).toBe(false)
    expect(actions.map((a) => [a.action, a.kind])).toEqual([['bloom', 'basic']])
    expect(battle.enemies.toughness(battle.primary)).toBe(profile.toughness - 30)
    expect(battle.enemies.toughness(battle.adjacentEnemies(battle.primary)[0]!)).toBe(profile.toughness - 15)
  })

  it('with Certified Banger: 40% / 20% Elation DMG plus n instances of 20% on the attacked enemies, priced with her Certified Banger', () => {
    const { battle, act, dealt, requests } = setup({ enemies: 5, skillPoints: 5 })
    battle.elation.onBattleStart() // 20 Certified Banger
    act.skill!.use()
    act.engagement!.use()
    act.basic!.use()
    const n = 2
    const cb = 20
    const perUnit = 100 + cb
    const [left, right] = battle.adjacentEnemies(battle.primary)
    const on = (enemy: string) => total(dealt.filter((d) => d.enemy === enemy))
    close(on(battle.primary), 1000 * (1 + 0.2 * n) + perUnit * (0.4 + (0.2 * n) / 3))
    close(on(left!), 1000 * (0.5 + 0.1 * n) + perUnit * (0.2 + (0.2 * n) / 3))
    close(on(right!), on(left!))
    // The two outer enemies are not attacked.
    expect(dealt.filter((d) => d.enemy !== battle.primary && d.enemy !== left && d.enemy !== right)).toEqual([])
    const bloomRequest = requests.find((r) => r.attacker.characterConditionals?.enhancedBasic === true)!
    expect(bloomRequest.attacker.characterConditionals).toMatchObject({ engagementFarmingStacks: 2, certifiedBanger: true, certifiedBangerStacks: 20 })
    // The Talent's random instances: each attacked enemy hit with chance 1 - (2/3)^2, but the Bloom's blast hits all three anyway.
    expect(dealt.every((d) => d.chance === 1)).toBe(true)
  })
})

describe('Ultimate', () => {
  it('costs 160, +5 energy; gains 2 Punchline plus Dazzling (2 / 4 / 8 and 1 / 1 / 4 Thrill); (0.6 x Elation + 50%) ATK to all', () => {
    for (const [elationAllies, expected] of [[0, [2, 1]], [1, [4, 1]], [2, [8, 4]], [3, [8, 4]]] as const) {
      const allies = Array.from({ length: elationAllies }, (_, i) => ally(`e${i}`, 'Elation'))
      const { battle, act, dealt, q } = setup({ enemies: 3, allies })
      expect(dazzling(elationAllies + 1)).toEqual(expected)
      battle.party.setEnergy('sparxie', 160)
      expect(act.ultimate!.canUse()).toBe(true)
      act.ultimate!.use()
      expect(battle.party.get('sparxie').energy).toBe(5)
      expect(battle.elation.punchline).toBe(2 + expected[0])
      expect(q('thrill')).toBe(expected[1])
      // No Certified Banger: only the ATK hit, (0.5 + 0.6 x 0.5) on each of 3 enemies at 2,000 per 100%.
      close(total(dealt), 3 * 2000 * (0.5 + 0.6 * ELATION))
      expect(battle.enemies.toughness(battle.primary)).toBe(profile.toughness - 60)
    }
  })

  it('with Certified Banger, also 48% Elation DMG to all, priced with her Certified Banger; E4: +5 Punchline and Elation +36% for 3 turns', () => {
    const { battle, act, dealt, requests } = setup({ eidolon: 4 })
    battle.elation.onBattleStart()
    battle.party.setEnergy('sparxie', 160)
    act.ultimate!.use()
    close(total(dealt), 2000 * (0.5 + 0.6 * ELATION) + (100 + 20) * 0.48)
    // 1 (battle start) + 2 + 2 (Dazzling, alone) + 5 (E4)
    expect(battle.elation.punchline).toBe(10)
    expect(battle.timeline.modifiers.get('sparxie', E4_MODIFIER)?.turnsLeft).toBe(3)
    expect(requests.at(-1)!.attacker.characterConditionals?.e4UltElation).toBe(true)
  })
})

describe('Elation Skill', () => {
  it('in a natural Aha Instant: 50% to all and 20 x 25% at random, priced with the pool; +2 Thrill, +5 energy', () => {
    const { battle, dealt, q, actions } = setup({ enemies: 3 })
    battle.elation.gainPunchline(30)
    battle.timeline.advance(AHA_ID, 1) // Aha at 0 acts first
    step(battle)
    close(total(dealt.filter((d) => d.ability === 'ELATION_SKILL')), (100 + 30) * (3 * 0.5 + 20 * 0.25))
    expect(q('thrill')).toBe(2)
    expect(battle.party.get('sparxie').energy).toBe(5)
    expect(actions.map((a) => [a.action, a.kind])).toEqual([['signal_overflow', 'elationSkill']])
    // After the Instant she holds 30 Certified Banger, and the pool is refilled with 1 (one Elation character).
    expect(battle.elation.certifiedBanger('sparxie')).toBe(30)
    expect(battle.elation.punchline).toBe(1)
    // Toughness: 20 on every enemy, plus 20 x 5 spread over 3.
    expect(battle.enemies.toughness(battle.primary)).toBeCloseTo(profile.toughness - 20 - (20 * 5) / 3, 9)
  })

  it('an extra turn Aha takes that nobody granted with grantAhaExtraTurn is an error', () => {
    const { battle } = setup()
    battle.grantExtraTurn(AHA_ID)
    expect(() => step(battle)).toThrow(/no grantAhaExtraTurn/)
  })

  it('in an extra Aha turn: priced with the fixed amount; her own CRIT DMG and RES PEN from the pool are put back by injection (E1)', () => {
    const { battle, dealt, requests } = setup({ eidolon: 1, enemies: 1 })
    battle.elation.gainPunchline(4)
    battle.elation.grantAhaExtraTurn({ fixedPunchline: 20, source: 'test' })
    step(battle)
    close(total(dealt.filter((d) => d.ability === 'ELATION_SKILL')), (100 + 20) * (0.5 + 20 * 0.25))
    const priced = requests.find((r) => r.attacker.characterConditionals?.punchlineStacks === 20)!
    // Frenzy: pool 4 -> 32%, fixed 20 -> 80% (capped): -48%. E1: 6% vs 15%: -9%.
    const cd = priced.injectedBuffs!.find((b) => b.stat === 'CRIT_DMG')!
    const pen = priced.injectedBuffs!.find((b) => b.stat === 'RES_PEN')!
    close(cd.value, 0.32 - 0.8)
    close(pen.value, 0.06 - 0.15)
    expect(cd.target).toBe('self')
    // E1: the Instant's end gives 5 Punchline; the pool is not consumed by an extra turn, and Aha's refill adds 1 (one Elation
    // character) after every Aha action, extra ones included: 4 + 5 + 1.
    expect(battle.elation.punchline).toBe(10)
  })

  it('E6: one more random instance per Punchline taken into account, up to 40 in all', () => {
    const { battle, dealt } = setup({ eidolon: 6 })
    const e6 = sparxieScalings(6) // E3 and E5: Lv12, 55% and 27.5%
    expect([e6.elationAoe, e6.elationInstance]).toEqual([0.55, 0.275])
    battle.elation.gainPunchline(1)
    battle.elation.grantAhaExtraTurn({ fixedPunchline: 13, source: 'test' })
    step(battle)
    close(total(dealt.filter((d) => d.ability === 'ELATION_SKILL')), (100 + 13) * (e6.elationAoe + 33 * e6.elationInstance))
    const big = setup({ eidolon: 6 })
    big.battle.elation.gainPunchline(1)
    big.battle.elation.grantAhaExtraTurn({ fixedPunchline: 60, source: 'test' })
    step(big.battle)
    close(total(big.dealt.filter((d) => d.ability === 'ELATION_SKILL')), (100 + 60) * (e6.elationAoe + 40 * e6.elationInstance))
  })
})

describe('Eidolons at the end of an Aha Instant', () => {
  it('E2: 1 extra turn and 2 Thrill; each Thrill consumed gives a CRIT DMG stack (10%, 2 turns, up to 4)', () => {
    const { battle, act, q, requests } = setup({ eidolon: 2, skillPoints: 0 })
    battle.elation.gainPunchline(1)
    battle.elation.grantAhaExtraTurn({ fixedPunchline: 5, source: 'test' })
    step(battle)
    // Elation Skill 2 + E2 2, and an extra turn queued for her.
    expect(q('thrill')).toBe(4)
    expect(battle.timeline.pendingExtraTurns()).toEqual(['sparxie'])
    battle.timeline.cancelExtraTurns('sparxie')
    battle.elation.grantAhaExtraTurn({ fixedPunchline: 5, source: 'test' })
    step(battle)
    expect(q('thrill')).toBe(8)
    act.skill!.use()
    act.engagement!.use()
    expect(q('e2_stacks')).toBe(2)
    expect(battle.timeline.modifiers.get('sparxie', E2_MODIFIER)!.turnsLeft).toBe(2)
    act.engagement!.use()
    act.engagement!.use()
    expect(q('e2_stacks')).toBe(4)
    act.engagement!.use() // a fifth Thrill: still 4, the cap
    expect(q('e2_stacks')).toBe(4)
    act.basic!.use()
    expect(requests.at(-1)!.attacker.characterConditionals?.e2ThrillStacks).toBe(4)
  })

  it('E0: nothing at the end of an Instant', () => {
    const { battle, q } = setup({ eidolon: 0 })
    battle.elation.gainPunchline(1)
    battle.elation.grantAhaExtraTurn({ fixedPunchline: 5, source: 'test' })
    step(battle)
    expect(q('thrill')).toBe(2)
    expect(battle.timeline.pendingExtraTurns()).toEqual([])
    expect(battle.elation.punchline).toBe(2) // 1, not consumed, + Aha's refill of 1
  })
})

describe('what the kernel is told', () => {
  it('her own switches follow the live state; as a teammate, Frenzy and E1 read the pool', () => {
    const { battle, act, requests } = setup({ allies: [ally('dps', 'Hunt')] })
    battle.elation.gainPunchline(7)
    battle.member('dps').instance.actions.basic!.use()
    const asTeammate = requests.at(-1)!.teammates.find((t) => t.characterId === SPARXIE)!
    expect(asTeammate.characterConditionals).toEqual({ punchlineStacks: 7, punchlineCritDmg: true, e1PunchlineResPen: false })
    act.basic!.use()
    expect(requests.at(-1)!.attacker.characterConditionals).toEqual({
      enhancedBasic: false,
      punchlineStacks: 7,
      certifiedBangerStacks: 0,
      engagementFarmingStacks: 0,
      certifiedBanger: false,
      atkToElation: true,
      punchlineCritDmg: true,
      e1PunchlineResPen: false,
      e2ThrillStacks: 0,
      e4UltElation: false,
      e6ResPen: false,
    })
    expect(requests.at(-1)!.injectedBuffs).toBeUndefined()
  })

  it('downed, she gives the team nothing', () => {
    const { battle, requests } = setup({ allies: [ally('dps', 'Hunt')] })
    battle.party.takeDamage('sparxie', 2_000_000_000, 'enemy.0')
    battle.member('dps').instance.actions.basic!.use()
    const asTeammate = requests.at(-1)!.teammates.find((t) => t.characterId === SPARXIE)!
    expect(asTeammate.characterConditionals).toMatchObject({ punchlineCritDmg: false })
  })
})

describe('Technique and a whole battle', () => {
  it('her technique gives the team 2 Skill Points at battle start', () => {
    const { battle } = setup({ skillPoints: 2, extra: { start: { energy: 0, skillPoints: 2, techniques: true } } })
    battle.member('sparxie').instance.onBattleStart!({ techniques: true })
    expect(battle.skillPoints).toBe(4)
  })

  it('her technique hit: 50% ATK to every enemy at battle entry, before the first turn, outside any action (her plain Basic request)', () => {
    const { battle, dealt, requests } = setup({ enemies: 3, extra: { cycles: 1, start: { energy: 0, skillPoints: 3, techniques: true } } })
    const order: string[] = []
    battle.timeline.bus.on('techniqueAttack', ({ attacker, wave }) => order.push(`technique ${attacker} ${wave}`))
    battle.timeline.bus.on('actionStarted', ({ actor }) => order.push(`action ${actor}`))
    let entry: EngineEvents['damageDealt'][] | undefined
    battle.timeline.bus.on('turnStart', () => { entry ??= [...dealt] })
    battle.run()
    expect(order[0]).toBe('technique sparxie 1')
    expect(order.filter((o) => o.startsWith('technique'))).toHaveLength(1)
    // BASIC hit 0 = 1,000 per 100% (fake kernel, `enhancedBasic` off): 500 on each of the 3 enemies.
    expect(entry!.map((d) => [d.enemy, d.ability, Math.round(d.damage)])).toEqual([
      ['enemy1', 'BASIC', 500], ['enemy2', 'BASIC', 500], ['enemy3', 'BASIC', 500],
    ])
    expect(requests[0]!.attacker.characterConditionals?.enhancedBasic).toBe(false)
  })

  it('no technique hit without her technique', () => {
    const { battle } = setup({ enemies: 3, extra: { cycles: 1 } })
    const techniques: string[] = []
    battle.timeline.bus.on('techniqueAttack', ({ attacker }) => techniques.push(attacker))
    battle.run()
    expect(techniques).toEqual([])
  })

  it('smoke: runs a battle with a Skill-chain policy: livestreams end with a Bloom, Aha acts, nothing is left open (fake kernel; counts not pinned)', () => {
    const policy: Rule[] = [
      { unit: 'sparxie', use: 'ultimate', when: [] },
      { unit: 'sparxie', use: 'skill', when: [] },
      { unit: 'sparxie', use: 'engagement', when: [{ what: 'team.skill_points', min: 2 }] },
      { unit: 'sparxie', use: 'basic', when: [] },
      { unit: 'e1', use: 'basic', when: [] },
    ]
    const { battle, actions } = setup({ policy, allies: [ally('e1', 'Elation', 120)], extra: { cycles: 4 } })
    const result = battle.run()
    expect(result.totalDamage).toBeGreaterThan(0)
    expect(actions.filter((a) => a.action === 'bloom').length).toBeGreaterThan(0)
    expect(actions.filter((a) => a.kind === 'elationSkill').length).toBeGreaterThan(0)
    expect(battle.member('sparxie').instance.quantities!.livestream!()).toBe(false)
  })
})
