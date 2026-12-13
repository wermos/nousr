import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { Path } from '../battle/party'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest, HitResult } from '../kernel/types'
import { LevelView } from '../levels/levels'
import type { StageModeSetup } from '../modes/mode'
import type { Kit } from './kit'
import { beanFactor, kaboomFactor, LOOT_BOX_NEXT_CHANCE, LootBoxDraw, LootBoxOdds, makeSilverWolfLv999, mmrDamageFactor, SilverWolfLv999, silverWolfLv999Scalings, trueEndingMmr } from './silverWolfLv999'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const SW = '1506'

/**
 * Prices per 100% of each of her hits, so every price shows the switch it was given (n = enemies):
 * - BASIC hit 0: plain 1,000 per 100%; with `godmodePlayer` an Elation hit of (2.4 + 1.0) / n x factor(`hiddenMmr`), 500 + CB per 100%.
 *   BASIC hit 1 (only with `certifiedBanger`): 100 + CB per 100%, at 0.4.
 * - SKILL hit 0: 2,000 per 100% at 1.6; hit 1 as BASIC hit 1.
 * - ELATION_SKILL hit 0 (only with `godmodePlayer`): 0.9 x 6 / n, 300 + `punchlineStacks` per 100%.
 * - UNIQUE hit 0: 0.9 / n, 700 + CB per 100% (`boxBase` + CB: 500 makes it the Enhanced Basic ATK's price, as in game).
 * Other attackers: BASIC 1,000, SKILL 1,000, ELATION_SKILL 100.
 */
function makeKernel(requests: DamageRequest[] = [], boxBase = 700): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const c = request.attacker.characterConditionals ?? {}
      if (request.attacker.characterId !== SW) {
        return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], SKILL: [{ damage: 1000, scaling: 1 }], ELATION_SKILL: [{ damage: 100, scaling: 1 }], BREAK: [{ damage: 0 }] })
      }
      const s = silverWolfLv999Scalings(request.attacker.eidolon)
      const n = request.enemy?.count ?? 1
      const cb = Number(c.certifiedBangerStacks ?? 0)
      const p = Number(c.punchlineStacks ?? 0)
      const godmode = c.godmodePlayer === true
      const talent: HitResult[] = c.certifiedBanger === true ? [{ damage: (100 + cb) * s.talent, scaling: s.talent }] : []
      const enhanced = ((s.enhancedBounces + s.enhancedFinal) / n) * mmrDamageFactor(Number(c.hiddenMmr ?? 0))
      const basic: HitResult = godmode ? { damage: (500 + cb) * enhanced, scaling: enhanced } : { damage: 1000 * s.basic, scaling: s.basic }
      const honkai = (s.honkai * 6) / n
      return fakeResult({
        BASIC: [basic, ...talent],
        SKILL: [{ damage: 2000 * s.skill, scaling: s.skill }, ...talent],
        ELATION_SKILL: godmode ? [{ damage: (300 + p) * honkai, scaling: honkai }] : [],
        UNIQUE: [{ damage: ((boxBase + cb) * s.lootBox) / n, scaling: s.lootBox / n }],
        BREAK: [{ damage: 0 }],
      })
    },
  }
}

/** A teammate: Basic ATK, a Skill that costs 1 Skill Point, and an Elation Skill when it is on the Elation path. */
const makeAlly = (path: Path): Kit => ({
  characterId: 'ally',
  path,
  element: 'Ice',
  maxEnergy: 0,
  create: (battle, self) => {
    if (path === 'Elation') battle.elation.registerElationSkill(self.key, { use: () => {} })
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.gainSkillPoints(1)) },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () => battle.performAction(self.key, 'skill', 'skill', () => battle.spendSkillPoints(1)),
        },
        thrill: { kind: 'skill', canUse: () => true, use: () => battle.consumeSkillPointOffset(1, self.key, 'thrill') },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

const sw = (eidolon = 0, levels?: LevelView, kit: Kit = SilverWolfLv999): MemberSetup => ({
  key: 'sw',
  kit,
  eidolon,
  affinitiveEidolon: false,
  ...(levels && { levels }),
  stats: { maxHp: 1e9, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: SW, lightConeId: '23057', eidolon, superimposition: 1 }, build: noBuild },
})
const ally = (key: string, path: Path = 'Harmony'): MemberSetup => ({
  key,
  kit: makeAlly(path),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: 90 },
  kernel: { unit: { characterId: key, lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

function setup(options: { eidolon?: number, enemies?: number, skillPoints?: number, techniques?: boolean, levels?: LevelView, allies?: MemberSetup[], kit?: Kit, boxBase?: number, random?: number } = {}) {
  const requests: DamageRequest[] = []
  const members = [sw(options.eidolon ?? 0, options.levels, options.kit), ...(options.allies ?? [ally('a')])]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: options.skillPoints ?? 5, techniques: options.techniques ?? false },
    kernel: makeKernel(requests, options.boxBase),
    ...(options.random !== undefined && { random: { seed: options.random } }),
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const self = battle.member('sw').instance
  const q = (name: string) => self.quantities![name]!()
  const mmr = () => q('hidden_mmr') as number
  /** Gives her Hidden MMR through Punchline gained from someone else, then takes the Punchline away again. */
  const give = (n: number) => {
    battle.elation.gainPunchline(n, 'test')
    battle.elation.losePunchline(n, 'test')
  }
  return { battle, requests, dealt, act: self.actions, self, q, mmr, give, allyAct: (key = 'a') => battle.member(key).instance.actions }
}

const total = (dealt: EngineEvents['damageDealt'][], ability?: string) =>
  dealt.filter((d) => ability === undefined || d.ability === ability).reduce((sum, d) => sum + d.damage, 0)
const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 9)
/**
 * The roll by brute force (every path of triggered / not triggered and item drawn kept apart, never merged): the reference for
 * `LootBoxDraw` and for the kit's boxes. Returns a box function `(p, sp, cap, mmr) => [sword, kaboom, bean]` (shares x p).
 */
function referenceRoll() {
  let paths: { w: [number, number, number], p: number }[] = [{ w: [0, 0, 0], p: 1 }]
  return (p: number, sp: number, cap: number, mmr: number): [number, number, number] => {
    const out: [number, number, number] = [0, 0, 0]
    const next: typeof paths = []
    for (const s of paths) {
      next.push({ w: s.w, p: s.p * (1 - p) })
      const w: [number, number, number] = [s.w[0], s.w[1] * kaboomFactor(sp, cap), s.w[2] * beanFactor(mmr)]
      const sum = w[0] + w[1] + w[2]
      const chances = sum > 0 ? w.map((x) => x / sum) : [1 / 3, 1 / 3, 1 / 3]
      chances.forEach((c, i) => {
        if (!(c > 0)) return
        out[i]! += s.p * p * c
        next.push({ w: w.map((x, j) => (j === i ? x * 0.01 : 1)) as [number, number, number], p: s.p * p * c })
      })
    }
    paths = next
    return out
  }
}
const step = (battle: Battle) => battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
const offTraces = (...off: (1 | 2 | 3)[]) =>
  new LevelView(undefined, { abilities: {}, majorTraces: [1, 2, 3].map((n) => !off.includes(n as 1 | 2 | 3)), minorTraces: [], source: 'scenario', abilityVersion: 0 }, 0)

describe('numbers', () => {
  it('ability multiples by eidolon (Lv10 / Lv12, Basic ATK Lv6 / Lv7, Elation Skill Lv10 / 11 / 12)', () => {
    expect(silverWolfLv999Scalings(0)).toEqual({ basic: 1, enhancedBounces: 2.4, enhancedFinal: 1, skill: 1.6, lootBox: 0.9, talent: 0.4, honkai: 0.9 })
    expect(silverWolfLv999Scalings(3)).toMatchObject({ basic: 1.1, enhancedBounces: 2.64, enhancedFinal: 1.1, skill: 1.76, lootBox: 0.9, talent: 0.4, honkai: 0.945 })
    expect(silverWolfLv999Scalings(5)).toMatchObject({ lootBox: 0.99, talent: 0.44, honkai: 0.99 })
  })

  it('the Enhanced Basic ATK factor: +15% per 60 Hidden MMR, at most 2 times; True Ending: 20 at 20, 40 at 40', () => {
    expect([0, 59.9, 60, 119, 120, 300].map(mmrDamageFactor)).toEqual([1, 1, 1.15, 1.15, 1.3, 1.3])
    expect([0, 19.9, 20, 39, 40, 100].map(trueEndingMmr)).toEqual([0, 0, 20, 20, 40, 40])
  })
})

describe('the Top Loot Box chance (expected value)', () => {
  /** Brute force: every sequence of triggers over `n` Skill Points. */
  const brute = (n: number): number[] => {
    const out = new Array<number>(n).fill(0)
    const walk = (i: number, chance: number, w: number) => {
      if (i === n) return
      out[i]! += w * chance
      walk(i + 1, chance * LOOT_BOX_NEXT_CHANCE, w * chance)
      walk(i + 1, chance, w * (1 - chance))
    }
    walk(0, 1, 1)
    return out
  }

  it('starts at 100%, then 20% of the current chance after each trigger: matches a brute-force enumeration', () => {
    const odds = new LootBoxOdds()
    const exact = Array.from({ length: 10 }, () => odds.draw())
    expect(exact[0]).toBe(1)
    close(exact[1]!, 0.2)
    close(exact[2]!, 0.8 * 0.2 + 0.2 * 0.04)
    brute(10).forEach((p, i) => close(exact[i]!, p))
  })

  it('reset goes back to 100%; a half Skill Point is half a draw', () => {
    const odds = new LootBoxOdds()
    odds.draw()
    odds.draw()
    odds.reset()
    expect(odds.chance).toBe(1)
    close(odds.draw(0.5), 0.5)
    // Half the time it triggered (chance 0.2 next), half not (chance 1 next).
    close(odds.chance, 0.5 * 0.2 + 0.5)
  })
})

describe('the Top Loot Box roll (SilverWolf999_00_RollItemIndex)', () => {
  it('factors: Kaboom by Skill Points, Funky Munch Bean by Hidden MMR', () => {
    expect([0, 1, 1.5, 2, 3, 3.9, 4, 4.5, 5].map((sp) => kaboomFactor(sp, 5))).toEqual([10, 10, 1, 1, 1, 1, 0.1, 0.1, 0.0009999999])
    expect(kaboomFactor(5, 7)).toBe(0.1)
    expect([0, 59, 60, 119, 120, 299, 300].map(beanFactor)).toEqual([10, 10, 1, 1, 0.1, 0.1, 0.0009999999])
  })

  it('the first roll (all weights 0) is uniform, 1/3 each; the item it drew cannot come next', () => {
    const roll = new LootBoxDraw()
    const first = roll.draw(1, 3, 5, 80)
    close(first.sword, 1 / 3)
    close(first.kaboom, 1 / 3)
    close(first.bean, 1 / 3)
    // Hidden MMR 30: Bean x10. After a Sword (0, 1, 10): Kaboom 1/11, Bean 10/11; after a Kaboom (1, 0, 10): Sword 1/11, Bean 10/11;
    // after a Bean (1, 1, 0): Sword / Kaboom 1/2 each. The item just drawn never comes (its weight is 0 x 0.01).
    const second = roll.draw(1, 3, 5, 30)
    close(second.sword, (1 / 3) * (1 / 11 + 1 / 2))
    close(second.kaboom, (1 / 3) * (1 / 11 + 1 / 2))
    close(second.bean, (1 / 3) * (20 / 11))
  })

  it('the item drawn is 100x less likely next time, the others reset to 1', () => {
    const roll = new LootBoxDraw()
    roll.draw(1, 3, 5, 80) // uniform: (0, 1, 1), (1, 0, 1), (1, 1, 0), 1/3 each
    // 0 Skill Points: Kaboom x10. From (0, 10, 1): Kaboom 10/11 -> (1, 0.1, 1), Bean 1/11 -> (1, 1, 0.01). From (1, 0, 1): Sword 1/2 ->
    // (0.01, 1, 1), Bean 1/2 -> (1, 1, 0.01). From (1, 10, 0): Sword 1/11 -> (0.01, 1, 1), Kaboom 10/11 -> (1, 0.1, 1).
    roll.draw(1, 0, 5, 80)
    const pK = (2 / 3) * (10 / 11) // (1, 0.1, 1)
    const pB = (1 / 3) * (1 / 11 + 1 / 2) // (1, 1, 0.01)
    const pS = (1 / 3) * (1 / 2 + 1 / 11) // (0.01, 1, 1)
    close(pK + pB + pS, 1)
    const third = roll.draw(1, 3, 5, 80)
    close(third.sword, pK * (1 / 2.1) + pB * (1 / 2.01) + pS * (0.01 / 2.01))
    close(third.kaboom, pK * (0.1 / 2.1) + pB * (1 / 2.01) + pS * (1 / 2.01))
    close(third.bean, pK * (1 / 2.1) + pB * (0.01 / 2.01) + pS * (1 / 2.01))
  })

  it('the multiplied weight is what persists for the item drawn (x10, then x0.01)', () => {
    const roll = new LootBoxDraw()
    roll.draw(1, 3, 5, 30) // uniform: (0, 1, 1), (1, 0, 1), (1, 1, 0)
    // Hidden MMR 30: Bean x10. From (0, 1, 10) and (1, 0, 10): Bean 10/11 -> (1, 1, 0.1) (10 x 0.01 persists); the other 1/11 -> (1, 0.01, 1)
    // or (0.01, 1, 1). From (1, 1, 0): Sword or Kaboom 1/2 -> (0.01, 1, 1) or (1, 0.01, 1).
    roll.draw(1, 3, 5, 30)
    const third = roll.draw(1, 3, 5, 80) // Bean x1 now
    close(third.bean, (2 / 3) * (10 / 11) * (0.1 / 2.1) + (2 / 3) * (1 / 11 + 1 / 2) * (1 / 2.01))
  })

  it('a box that triggered with chance p returns p x the shares and leaves the weights alone with chance 1 - p', () => {
    const roll = new LootBoxDraw()
    const first = roll.draw(0.25, 3, 5, 80)
    close(first.sword, 0.25 / 3)
    close(first.kaboom, 0.25 / 3)
    close(first.bean, 0.25 / 3)
    // Next box for sure, Hidden MMR 30 (Bean x10): 0.75 still at the first roll (uniform); 0.25 / 3 after each item (the shares of the
    // first test's second box).
    const second = roll.draw(1, 3, 5, 30)
    close(second.sword, 0.75 / 3 + (0.25 / 3) * (1 / 11 + 1 / 2))
    close(second.kaboom, 0.75 / 3 + (0.25 / 3) * (1 / 11 + 1 / 2))
    close(second.bean, 0.75 / 3 + (0.25 / 3) * (20 / 11))
    expect(() => roll.draw(1.5, 3, 5, 80)).toThrow()
  })

  it('merging equal weight states changes nothing: the same shares as every path of boxes kept apart (chances below 1)', () => {
    // The reference: each path of triggered / not triggered and effect drawn, never merged.
    const reference = referenceRoll()
    const roll = new LootBoxDraw()
    for (const [p, sp, mmr] of [[0.6, 3, 80], [0.5, 1, 30], [0.7, 4, 150], [0.4, 3, 80], [0.9, 5, 30], [0.3, 2, 130]] as const) {
      const got = roll.draw(p, sp, 5, mmr)
      const want = reference(p, sp, 5, mmr)
      close(got.sword, want[0]!)
      close(got.kaboom, want[1]!)
      close(got.bean, want[2]!)
    }
  })

  it('in game (ledger 73): at full Skill Points and Hidden MMR >= 120, after the first roll Kaboom (almost) never comes', () => {
    const roll = new LootBoxDraw()
    const shares = [1, 2, 3, 4, 5].map(() => roll.draw(1, 5, 5, 150))
    close(shares[0]!.kaboom, 1 / 3)
    for (const x of shares.slice(1)) expect(x.kaboom).toBeLessThan(0.01)
    // Starting from a Sword the run alternates Bean, Sword, ...; from a Kaboom or a Bean, Sword, Bean, ...: box 2 is a Sword 2/3 of the time.
    expect(shares[1]!.sword).toBeGreaterThan(0.6)
    expect(shares[1]!.sword).toBeLessThan(2 / 3)
  })
})

describe('the Top Loot Box effect drawn (Monte Carlo option, LootBoxDraw.drawWith; local fork 2026-12-09)', () => {
  it('the first roll: u in thirds picks Sword / Kaboom / Bean; the whole chance p goes to the drawn item', () => {
    expect(new LootBoxDraw().drawWith(1, 3, 5, 80, 0.1)).toEqual({ sword: 1, kaboom: 0, bean: 0 })
    expect(new LootBoxDraw().drawWith(1, 3, 5, 80, 0.5)).toEqual({ sword: 0, kaboom: 1, bean: 0 })
    expect(new LootBoxDraw().drawWith(0.25, 3, 5, 80, 0.9)).toEqual({ sword: 0, kaboom: 0, bean: 0.25 })
    expect(() => new LootBoxDraw().drawWith(1, 3, 5, 80, 1)).toThrow(/uniform/)
    expect(() => new LootBoxDraw().drawWith(1.5, 3, 5, 80, 0.5)).toThrow(/chance/)
  })

  it('a box that surely triggered sets the weights: the item drawn cannot come next (its weight 0 x 0.01)', () => {
    // Every u for box 2 after a Sword: Sword never, whatever u (in game, ledger 73: no item twice in a row).
    for (const u of [0, 0.2, 0.5, 0.8, 0.999]) {
      const roll = new LootBoxDraw()
      roll.drawWith(1, 3, 5, 80, 0.1) // Sword: weights (0, 1, 1)
      const second = roll.drawWith(1, 3, 5, 80, u) // Kaboom x1, Bean x1: 1/2 each
      expect(second.sword).toBe(0)
      expect(second).toEqual(u < 0.5 ? { sword: 0, kaboom: 1, bean: 0 } : { sword: 0, kaboom: 0, bean: 1 })
    }
  })

  it('averaged over u it is the expected-value roll, box by box (chances below 1 included)', () => {
    // Every path of drawn items, each u at the middle of its item's slice and weighted by the slice: the mean shares of each box must be
    // the brute-force reference's (every path of triggered / not triggered and item kept apart).
    const boxes = [[1, 3, 80], [0.2, 1, 30], [0.168, 4, 150], [0.6, 5, 30]] as const
    const reference = referenceRoll()
    const want = boxes.map(([p, sp, mmr]) => reference(p, sp, 5, mmr))
    const mean = boxes.map(() => [0, 0, 0])
    const replay = (us: number[]) => {
      const roll = new LootBoxDraw()
      us.forEach((u, k) => roll.drawWith(boxes[k]![0], boxes[k]![1], 5, boxes[k]![2], u))
      return roll
    }
    const walk = (us: number[], weight: number) => {
      const k = us.length
      if (k === boxes.length) return
      const [p, sp, mmr] = boxes[k]!
      // The item's chance given a trigger on this path: the expected-value shares of a copy, / p.
      const m = Object.values(replay(us).draw(p, sp, 5, mmr)).map((x) => x / p)
      let start = 0
      m.forEach((c, i) => {
        if (!(c > 1e-12)) return
        const u = start + c / 2
        start += c
        const got = replay(us).drawWith(p, sp, 5, mmr, u)
        expect(Object.values(got)[i]).toBe(p)
        mean[k]![i]! += weight * c * p
        walk([...us, u], weight * c)
      })
    }
    walk([], 1)
    for (let k = 0; k < boxes.length; k++) for (let i = 0; i < 3; i++) close(mean[k]![i]!, want[k]![i]!)
  })

  it('in a seeded battle (Battle.random) each Enhanced Basic box has one whole effect', () => {
    const outcomes = new Set<string>()
    for (let seed = 1; seed <= 12; seed++) {
      const { battle, act, dealt, mmr, give } = setup({ enemies: 3, skillPoints: 2, random: seed })
      battle.elation.onBattleStart() // 20 CB, Hidden MMR 1
      give(159) // 160
      act.ultimate!.use() // 120
      const before = dealt.length
      const kaboomRequests: number[] = []
      battle.timeline.bus.on('skillPointsChanged', (e) => { if (e.by === 'sw' && e.requested > 0) kaboomRequests.push(e.requested) })
      act.basic!.use()
      const mine = dealt.slice(before)
      const box = 720 * 0.9 * 1.3 // 3 boxes at chance 1, x the Hidden MMR factor 1.3
      // Kaboom +2 Skill Points (asked for; the pool caps at 5), Bean +3 Hidden MMR (via 3 Punchline), Sword 20% of the box as True DMG:
      // whole numbers of each, 3 in all.
      expect(kaboomRequests.every((x) => x === 2)).toBe(true)
      const kaboom = kaboomRequests.length
      const bean = (mmr() - 120) / 3
      const sword = total(mine.filter((d) => d.ability === 'BIG_FLIPPING_SWORD')) / (box * 0.2)
      for (const n of [kaboom, bean, sword]) close(n, Math.round(n))
      close(kaboom + bean + sword, 3)
      outcomes.add(`${Math.round(sword)}/${Math.round(kaboom)}/${Math.round(bean)}`)
    }
    // The seeds do not all draw the same items.
    expect(outcomes.size).toBeGreaterThan(1)
  })
})

describe('Hidden MMR (Talent)', () => {
  it('every Punchline the team gains, from anyone, is Hidden MMR; losing or consuming Punchline takes none away; at most 300', () => {
    const { battle, mmr } = setup()
    battle.elation.onBattleStart() // 1 Punchline per Elation character: 1
    expect(mmr()).toBe(1)
    battle.elation.gainPunchline(7, 'a')
    expect(mmr()).toBe(8)
    battle.elation.losePunchline(5, 'a')
    expect(mmr()).toBe(8)
    battle.elation.gainPunchline(500, 'a')
    expect(mmr()).toBe(300)
  })

  it('is passed to the kernel as `hiddenMmr`', () => {
    const { act, requests, give } = setup()
    give(42)
    act.basic!.use()
    expect(requests.at(-1)!.attacker.characterConditionals).toMatchObject({ hiddenMmr: 42, godmodePlayer: false })
  })
})

describe('Basic ATK and Skill', () => {
  it('Basic ATK: +1 Skill Point, 100% ATK to one enemy, toughness 30; no Talent hit without Certified Banger', () => {
    const { battle, act, dealt } = setup({ skillPoints: 3 })
    act.basic!.use()
    close(total(dealt), 1000)
    expect(battle.skillPoints).toBe(4)
    expect(battle.enemies.toughness(battle.primary)).toBe(profile.toughness - 30)
  })

  it('Basic ATK with Certified Banger: + 40% Elation DMG to the target, priced with her Certified Banger', () => {
    const { battle, act, dealt } = setup({ enemies: 3 })
    battle.elation.onBattleStart() // 20 Certified Banger
    act.basic!.use()
    close(total(dealt, 'BASIC'), 1000 + (100 + 20) * 0.4)
    expect(dealt.every((d) => d.enemy === battle.primary)).toBe(true)
  })

  it('Skill: -1 Skill Point, +5 Punchline (so +5 Hidden MMR) before its damage, 160% to all, toughness 30 each, Talent 40% to all', () => {
    const { battle, act, dealt, requests, mmr } = setup({ enemies: 3, skillPoints: 3 })
    battle.elation.onBattleStart()
    act.skill!.use()
    expect(battle.skillPoints).toBe(2)
    close(battle.elation.punchline, 1 + 5) // battle start: 1 per Elation character (only her)
    expect(mmr()).toBe(1 + 5)
    expect(requests.at(-1)!.attacker.characterConditionals).toMatchObject({ hiddenMmr: 6 })
    close(total(dealt, 'SKILL'), 3 * (2000 * 1.6 + (100 + 20) * 0.4))
    for (const enemy of battle.enemies.ids) expect(battle.enemies.toughness(enemy)).toBe(profile.toughness - 30)
  })

  it('Skill needs a Skill Point', () => {
    const { act } = setup({ skillPoints: 0 })
    expect(act.skill!.canUse()).toBe(false)
  })
})

describe('Ultimate and Godmode Player', () => {
  it('needs 60 Hidden MMR; enters Godmode, advances her 100%, +20 Hidden MMR (Secret Level Maxed); spends 60 Hidden MMR (review 2026-12-04)', () => {
    const { battle, act, q, mmr, give } = setup()
    give(59)
    expect(act.ultimate!.canUse()).toBe(false)
    give(1)
    expect(act.ultimate!.canUse()).toBe(true)
    act.ultimate!.use()
    expect(q('godmode')).toBe(true)
    expect(q('enhanced_basic_left')).toBe(3)
    expect(mmr()).toBe(20) // 60 - 60 + 20
    expect(battle.timeline.gauge('sw')).toBe(0)
    expect(act.ultimate!.canUse(), 'no Ultimate in Godmode').toBe(false)
  })

  it('Secret Level Maxed is a trace: off, no +20', () => {
    const { act, mmr, give } = setup({ levels: offTraces(3) })
    give(60)
    act.ultimate!.use()
    expect(mmr()).toBe(0) // the Ultimate's cost; no Secret Level Maxed
  })

  it('Enhanced Basic ATK on 3 enemies: no Skill Point, 240% bounces + 100% Final Hit as Elation DMG x the Hidden MMR factor, no Talent hit (the config), 3 boxes', () => {
    const { battle, act, dealt, requests, mmr, give } = setup({ enemies: 3, skillPoints: 2 })
    const standalone: boolean[] = []
    battle.timeline.bus.on('attackResolved', (e) => { if (e.ability === 'UNIQUE') standalone.push(battle.attackInProgress?.standalone === true) })
    battle.elation.onBattleStart() // 20 CB, Hidden MMR 1
    give(159) // 160
    act.ultimate!.use() // 160 - 60 + 20 = 120: factor 1.3
    expect(mmr()).toBe(120)
    const before = dealt.length
    act.basic!.use()
    const mine = dealt.slice(before)
    const request = requests.find((r) => r.attacker.characterConditionals?.godmodePlayer === true)!
    expect(request.attacker.characterConditionals).toMatchObject({ hiddenMmr: 120, certifiedBanger: true, certifiedBangerStacks: 20 })
    // Bounces 2.4 x 1.3 spread over 3 enemies, Final Hit 1.0 x 1.3 / 3 to each: per enemy 3.4 x 1.3 / 3 at 520 per 100%. No Talent
    // 40% hit: the Enhanced Basic ATK's config has none (kit option `enhanced_basic_talent_hit`, default false; KC3).
    close(total(mine, 'BASIC'), 3 * (520 * ((3.4 * 1.3) / 3)))
    // 3 boxes of 0.9 / 3 to each enemy at 720 per 100%, x the Hidden MMR factor 1.3 (SW4: every hit of hers during the use; KC3).
    const box = 720 * 0.9 * 1.3
    close(total(mine, 'UNIQUE'), 3 * box)
    expect(mine.filter((d) => d.ability === 'UNIQUE').every((d) => d.chance === 1)).toBe(true)
    // The Enhanced Basic's 3 boxes are part of its attack.
    expect(standalone).toEqual([false, false, false])
    // The roll (LootBoxDraw): box 1 is the first roll (uniform); each box reads the Skill Points and Hidden MMR the boxes before it left
    // (expected values: +2 per Kaboom, +3 per Bean), from 2 Skill Points and Hidden MMR 120 (Bean x0.1 throughout).
    const ref = referenceRoll()
    let sp = 2
    let held = 120
    let [sword, kaboom, bean] = [0, 0, 0]
    for (let i = 0; i < 3; i++) {
      const [a, b, c] = ref(1, sp, 5, held)
      sword += a
      kaboom += b
      bean += c
      sp += 2 * b
      held += 3 * c
    }
    // Box 1 at 2 Skill Points: 1/3 each; box 2 at 2 + 2/3 (Kaboom x1).
    close(sword + kaboom + bean, 3)
    expect(kaboom).toBeGreaterThan(1 / 3)
    // Big Flipping Sword: 20% of each box drawn as a Sword, as True DMG on one enemy.
    close(total(mine.filter((d) => d.ability === 'BIG_FLIPPING_SWORD')), box * 0.2 * sword)
    // No +1 Skill Point; Kaboom Eggsplosion 2 per Kaboom.
    close(battle.skillPoints, 2 + 2 * kaboom)
    // Funky Munch Bean: 3 Punchline per Bean, so 3 Hidden MMR.
    close(mmr(), 120 + 3 * bean)
    // Toughness: 30 spread by the bounces (10 each on 3 enemies), 30 from the Final Hit, 30 per box.
    for (const enemy of battle.enemies.ids) close(battle.enemies.toughness(enemy), profile.toughness - 10 - 30 - 90)
    expect(q(battle, 'enhanced_basic_left')).toBe(2)
  })

  it('kit option enhanced_basic_talent_hit: the Talent 40% to every enemy once per use, with the Final Hit (the reading of Fribbels)', () => {
    const run = (kit: Kit) => {
      const { battle, act, dealt, give } = setup({ enemies: 3, skillPoints: 2, kit })
      battle.elation.onBattleStart() // 20 CB
      give(159)
      act.ultimate!.use()
      const before = dealt.length
      act.basic!.use()
      return total(dealt.slice(before), 'BASIC')
    }
    // With it: + 40% at 120 per 100% (100 + CB 20) on each of the 3 enemies, x the Hidden MMR factor 1.3 (a hit of hers in the use).
    close(run(makeSilverWolfLv999({ enhancedBasicTalentHit: true })) - run(makeSilverWolfLv999()), 3 * 120 * 0.4 * 1.3)
    close(run(makeSilverWolfLv999()), run(SilverWolfLv999))
  })

  // In game (ledger rows 28, 73): at full Skill Points, 0 Kaboom in 41 boxes, Sword and Bean alternating.
  it('at full Skill Points a box after the first roll all but never draws Kaboom, and no item comes twice in a row', () => {
    const { battle, act, dealt, mmr, give } = setup({ enemies: 3, skillPoints: 5 })
    battle.elation.onBattleStart() // 20 CB, Hidden MMR 1
    give(159) // 160
    act.ultimate!.use() // 120
    const before = dealt.length
    act.basic!.use()
    const mine = dealt.slice(before)
    const box = 720 * 0.9 * 1.3 // x the Hidden MMR factor (SW4)
    // Box 1: the first roll, uniform. Then Kaboom x0.0009999999 (full Skill Points), Bean x0.1 (Hidden MMR 120 + 3 per Bean).
    const ref = referenceRoll()
    const shares = [0, 1, 2].map(() => [0, 0, 0])
    let held = 120
    for (const x of shares) {
      const got = ref(1, 5, 5, held)
      x.splice(0, 3, ...got)
      held += 3 * got[2]
    }
    const sword = shares.reduce((a, x) => a + x[0]!, 0)
    const bean = shares.reduce((a, x) => a + x[2]!, 0)
    close(shares[0]![1]!, 1 / 3)
    expect(shares[1]![1]! + shares[2]![1]!).toBeLessThan(0.01) // (almost) no Kaboom after the first roll
    close(total(mine.filter((d) => d.ability === 'BIG_FLIPPING_SWORD')), box * 0.2 * sword)
    close(battle.skillPoints, 5)
    close(mmr(), 120 + 3 * bean)
  })

  it('exits after 3 Enhanced Basic ATKs and clears Hidden MMR; the next Basic ATK is plain again', () => {
    const { act, q: quantity, mmr, give, requests } = setup()
    give(60)
    act.ultimate!.use()
    act.basic!.use()
    act.basic!.use()
    expect(quantity('godmode')).toBe(true)
    act.basic!.use()
    expect(quantity('godmode')).toBe(false)
    expect(mmr()).toBe(0)
    act.basic!.use()
    expect(requests.at(-1)!.attacker.characterConditionals).toMatchObject({ godmodePlayer: false })
  })

  it('E1: 20% of Hidden MMR is kept on exit; enemies in the Zone take +20% DMG for the whole team (only in Godmode)', () => {
    const { battle, act, mmr, give } = setup({ eidolon: 1 })
    const self = battle.member('sw').instance
    expect(self.teammateState(battle.member('a'), battle.primary).characterConditionals).toMatchObject({ e1Vulnerability: false })
    give(140)
    act.ultimate!.use() // 140 - 60 + 20 = 100
    expect(self.teammateState(battle.member('a'), battle.primary).characterConditionals).toMatchObject({ e1Vulnerability: true })
    expect(self.attackerState(battle.primary).characterConditionals).toMatchObject({ e1Vulnerability: true })
    let gained = 0
    battle.timeline.bus.on('punchlineChanged', (ev) => {
      if (ev.reason === 'gain') gained += ev.delta
    })
    act.basic!.use()
    act.basic!.use()
    act.basic!.use() // Hidden MMR on exit: 100 + every Punchline gained in Godmode (the boxes' Beans)
    expect(gained).toBeGreaterThan(0)
    // The config keeps CurScore - ceil(CurScore x 0.8) (`UltraEnd_Insert`, Rank01), not 20% exactly (review-sw999-1506-2026-12-08 item 4).
    const held = 100 + gained
    expect(Number.isInteger(held * 0.8), 'a held amount where the rounding shows').toBe(false)
    expect(mmr()).toBeCloseTo(held - Math.ceil(held * 0.8), 8) // Hidden MMR is tidied to 1e-9
    expect(mmr()).toBeLessThan(held * 0.2)
    expect(self.teammateState(battle.member('a'), battle.primary).characterConditionals).toMatchObject({ e1Vulnerability: false })
  })

  it('E0: no Zone vulnerability, no E4 / E6 switches', () => {
    const { battle, act, give } = setup()
    give(60)
    act.ultimate!.use()
    const self = battle.member('sw').instance
    expect(self.teammateState(battle.member('a'), battle.primary).characterConditionals).toEqual({ e1Vulnerability: false, e6ResPen: false })
    expect(self.attackerState(battle.primary).characterConditionals).toMatchObject({ e4PunchlineBoost: false, e6Merrymake: false, e6ResPen: false })
  })

  it('E4 and E6 switches', () => {
    const { battle } = setup({ eidolon: 6 })
    const self = battle.member('sw').instance
    // E6 Merrymake only during the Enhanced Basic ATK, i.e. in Godmode (review 2026-12-04).
    expect(self.attackerState(battle.primary).characterConditionals).toMatchObject({ e4PunchlineBoost: true, e6Merrymake: false, e6ResPen: true })
    expect(self.teammateState(battle.member('a'), battle.primary).characterConditionals).toMatchObject({ e6ResPen: true })
  })

  it('E2: entering Godmode extends her buffs by 1 turn; each 120 Hidden MMR gained in it (entry amount included) is an extra turn and a use', () => {
    const { battle, act, q: quantity, give } = setup({ eidolon: 2 })
    battle.timeline.modifiers.apply({ id: 'buff', target: 'sw', source: 'a', duration: { turns: 2, tick: 'turnEnd' } })
    battle.timeline.modifiers.apply({ id: 'debuff', target: 'sw', source: 'a', debuff: true, duration: { turns: 2, tick: 'turnEnd' } })
    give(150)
    act.ultimate!.use() // 150 - 60 + 20 = 110 gained
    expect(battle.timeline.modifiers.get('sw', 'buff')!.turnsLeft).toBe(3)
    expect(battle.timeline.modifiers.get('sw', 'debuff')!.turnsLeft).toBe(2)
    expect(quantity('enhanced_basic_left')).toBe(3)
    expect(battle.timeline.pendingExtraTurns()).toEqual([])
    give(9) // 119
    expect(battle.timeline.pendingExtraTurns()).toEqual([])
    give(1) // 120
    expect(quantity('enhanced_basic_left')).toBe(4)
    expect(battle.timeline.pendingExtraTurns()).toEqual(['sw'])
    give(119) // 239: no second
    expect(battle.timeline.pendingExtraTurns()).toEqual(['sw'])
    give(1) // 240
    expect(battle.timeline.pendingExtraTurns()).toEqual(['sw', 'sw'])
  })

  it('below E2: no extension, no extra turn', () => {
    const { battle, act, q: quantity, give } = setup({ eidolon: 1 })
    battle.timeline.modifiers.apply({ id: 'buff', target: 'sw', source: 'a', duration: { turns: 2, tick: 'turnEnd' } })
    give(200)
    act.ultimate!.use()
    expect(battle.timeline.modifiers.get('sw', 'buff')!.turnsLeft).toBe(2)
    expect(quantity('enhanced_basic_left')).toBe(3)
    expect(battle.timeline.pendingExtraTurns()).toEqual([])
  })
})

/**
 * SW4 (framework ledger 98, KC3 recording 2026-12-07): the Hidden MMR factor is on every hit she deals during the Enhanced Basic ATK
 * (`_M_SilverWolf999_00_IsDuringSkill11` `OnBeforeHitAll` -> `Attacker_BaseDamageMultiRatio`): the boxes too (in game box = 0.900 x the
 * Final Hit, twice; Fribbels' reading gave 0.69), and the hits other kits make her deal in it (the Great Boon at 1.42 = 1.09 x 1.3 of
 * Fribbels' price). Here the box is priced per 100% as the Enhanced Basic ATK is (`boxBase` 500: both Elation DMG with her Certified
 * Banger, as in game).
 */
describe('SW4: the Hidden MMR factor on every hit of hers during the Enhanced Basic ATK', () => {
  it('a box is 0.9 x the Final Hit (KC3: 0.900 in both uses) in every Hidden MMR band; a Zone box outside it has no factor', () => {
    for (const [given, held, factor] of [[159, 120, 1.3], [99, 60, 1.15], [59, 20, 1]] as const) {
      const { battle, act, dealt, mmr, give, allyAct } = setup({ enemies: 3, skillPoints: 5, boxBase: 500 })
      battle.elation.onBattleStart() // 20 CB, Hidden MMR 1
      give(given)
      act.ultimate!.use() // 1 + given - 60 + 20
      expect(mmr()).toBe(held)
      const before = dealt.length
      act.basic!.use()
      const mine = dealt.slice(before)
      const lastBox = mine.map((d) => d.ability).lastIndexOf('UNIQUE')
      const box3 = total(mine.slice(lastBox - 2, lastBox + 1))
      const finalHit = total(mine.slice(lastBox + 1).filter((d) => d.ability === 'BASIC'))
      expect(mine.slice(lastBox - 2, lastBox + 1).every((d) => d.ability === 'UNIQUE')).toBe(true)
      // Box: 90% split over 3 at 520 per 100%; Final Hit: 100% split over 3 at 520; both x the factor (the boxes' Funky Munch Beans keep
      // Hidden MMR inside its band here: at most +9).
      close(box3, 0.9 * 520 * factor)
      close(finalHit, 520 * factor)
      close(box3 / finalHit, 0.9)
      // A Zone box (an ally's Skill Point, outside her Enhanced Basic ATK): no factor.
      if (held === 120) {
        const at = dealt.length
        allyAct().skill!.use()
        close(total(dealt.slice(at), 'UNIQUE'), 0.9 * 520)
      }
    }
  })

  it("a hit another kit makes her deal after her Enhanced Basic ATK (Yao Guang's Great Boon, Pearl's proc) takes the factor; after another action of hers, not", () => {
    const procs: { action: string, damage: number }[] = []
    /** Books 20% as hers after each of her actions (an `actionUsed` listener, the Great Boon's and Pearl's proc's pattern). */
    const procKit: Kit = {
      characterId: 'ally',
      path: 'Elation',
      element: 'Ice',
      maxEnergy: 0,
      create: (battle) => {
        battle.timeline.bus.on('actionUsed', (a) => {
          if (a.actor !== 'sw') return
          const ability = a.kind === 'skill' ? 'SKILL' : 'BASIC'
          procs.push({ action: a.action, damage: battle.attack({ attacker: 'sw', ability, parts: [{ shape: 'single', scaling: 0.2, hit: 0, additional: true }] }) })
        })
        return { actions: { basic: { kind: 'basic', canUse: () => true, use: () => {} } }, attackerState: () => ({}), teammateState: () => ({}) }
      },
    }
    const { battle, act, give } = setup({ enemies: 3, skillPoints: 5, allies: [{ ...ally('p'), kit: procKit }] })
    battle.elation.onBattleStart() // 20 CB
    give(159)
    act.ultimate!.use() // 120: x1.3
    procs.length = 0
    act.basic!.use()
    // Another action of hers in Godmode (her Skill is not usable there): Honkai-DMG Demo, priced here as BASIC (520 per 100% in Godmode).
    battle.elation.useElationSkillNow('sw', { fixedPunchline: 0, source: 'test' })
    expect(procs.map((p) => p.action)).toEqual(['alpha_wolf_instant', 'honkai_dmg_demo'])
    // After the Enhanced Basic ATK: 20% at 520 per 100% (its price) x 1.3 (KC3: the Great Boon at 1.3 x Fribbels' price).
    close(procs[0]!.damage, 0.2 * 520 * 1.3)
    // Not during the Enhanced Basic ATK: no factor although Hidden MMR is still >= 120.
    close(procs[1]!.damage, 0.2 * 520)
  })
})

describe('the Zone (Top Loot Box per Skill Point an ally consumes)', () => {
  it('in Godmode with Certified Banger: the 1st Skill Point triggers a box for sure, the 2nd at 20%, ...', () => {
    const { battle, act, allyAct, dealt, give, q: quantity } = setup({ enemies: 2, skillPoints: 5 })
    const standalone: boolean[] = []
    battle.timeline.bus.on('attackResolved', (e) => { if (e.ability === 'UNIQUE') standalone.push(battle.attackInProgress?.standalone === true) })
    battle.elation.onBattleStart() // 20 CB
    give(60)
    act.ultimate!.use()
    const box = (700 + 20) * 0.9 // over 2 enemies, 0.45 each at 720
    allyAct().skill!.use()
    close(total(dealt, 'UNIQUE'), box)
    expect(quantity('loot_box_chance')).toBeCloseTo(0.2, 12)
    allyAct().skill!.use()
    close(total(dealt, 'UNIQUE'), box * 1.2)
    // A Zone box is an attack of its own at its chance (coordinator T2): the 1st at chance 1, the 2nd at 0.2 (damageDealt.chance).
    expect(dealt.filter((d) => d.ability === 'UNIQUE').map((d) => +d.chance.toFixed(12))).toEqual([1, 1, 0.2, 0.2])
    expect(standalone).toEqual([true, true])
    // Box 1 is the first roll (uniform); box 2 (chance 0.2) cannot repeat it. Each box at the Skill Points left after the ally's
    // (4, then 3 + 2 x Kaboom so far, ...) and Hidden MMR below 60 (Bean x10: Hidden MMR 20 + 3 per Bean).
    const ref = referenceRoll()
    const s1 = ref(1, 4, 5, 20)
    const s2 = ref(0.2, 3 + 2 * s1[1], 5, 20 + 3 * s1[2])
    close(s1[0], 1 / 3)
    close(total(dealt.filter((d) => d.ability === 'BIG_FLIPPING_SWORD')), box * 0.2 * (s1[0] + s2[0]))
    close(battle.skillPoints, 3 + 2 * (s1[1] + s2[1]))
    // 3rd Skill Point: chance 0.8 x 0.2 + 0.2 x 0.04 = 0.168.
    const p3 = 0.8 * 0.2 + 0.2 * 0.04
    const s3 = ref(p3, 2 + 2 * (s1[1] + s2[1]), 5, 20 + 3 * (s1[2] + s2[2]))
    allyAct().skill!.use()
    close(total(dealt, 'UNIQUE'), box * (1.2 + p3))
    close(total(dealt.filter((d) => d.ability === 'BIG_FLIPPING_SWORD')), box * 0.2 * (s1[0] + s2[0] + s3[0]))
  })

  // Local fork 2026-12-09 (framework job elation-pf-n1): a Bean box gains 3 x its share, and its share is the chance a Bean box
  // happened, so the gain carries that chance (Pure Fiction's Grit counts gain events: it must see a share of one, not a whole one).
  it('a Funky Munch Bean gain carries its chance (trigger x item) on punchlineChanged; expected value and drawn alike', () => {
    const beanGains = (random?: number) => {
      const { battle, act, allyAct, give } = setup({ enemies: 2, skillPoints: 5, ...(random !== undefined && { random }) })
      battle.elation.onBattleStart()
      give(60)
      act.ultimate!.use()
      const gains: { delta: number, chance: number }[] = []
      battle.timeline.bus.on('punchlineChanged', (c) => { if (c.reason === 'gain' && c.source === 'sw') gains.push({ delta: c.delta, chance: c.chance }) })
      for (let i = 0; i < 3; i++) allyAct().skill!.use()
      return gains
    }
    // Expected value: boxes at chance 1, 0.2, 0.168 (the Zone test above); each Bean gain is 3 x its chance, never a whole event.
    const ref = referenceRoll()
    const s1 = ref(1, 4, 5, 20)
    const s2 = ref(0.2, 3 + 2 * s1[1], 5, 20 + 3 * s1[2])
    const ev = beanGains()
    expect(ev.length).toBe(3)
    close(ev[0]!.chance, s1[2])
    close(ev[1]!.chance, s2[2])
    for (const g of ev) close(g.delta, 3 * g.chance)
    expect(ev.every((g) => g.chance < 1)).toBe(true)
    // Drawn: a drawn Bean carries the box's trigger chance (1 for the first box, 0.2 for the second ...).
    let drawnBeans = 0
    for (let seed = 1; seed <= 12; seed++) {
      for (const g of beanGains(seed)) {
        drawnBeans++
        close(g.delta, 3 * g.chance)
        expect([1, 0.2, 0.168].some((p) => Math.abs(g.chance - p) < 1e-9)).toBe(true)
      }
    }
    expect(drawnBeans).toBeGreaterThan(0)
  })

  it("Sparxie's Thrill (an offset, considered as consuming Skill Points) counts", () => {
    const { battle, act, allyAct, dealt, give } = setup()
    battle.elation.onBattleStart()
    give(60)
    act.ultimate!.use()
    allyAct().thrill!.use()
    close(total(dealt, 'UNIQUE'), (700 + 20) * 0.9)
  })

  it('her Skill cannot be used in Godmode (Skill02 UsableConditions: not while she holds the Ultra modifier), and is usable again after', () => {
    const { battle, act, dealt, give, q: quantity } = setup({ skillPoints: 5 })
    battle.elation.onBattleStart()
    expect(act.skill!.canUse()).toBe(true)
    give(60)
    act.ultimate!.use()
    expect(act.skill!.canUse()).toBe(false)
    expect(() => act.skill!.use()).toThrow(/Godmode/)
    expect(total(dealt, 'UNIQUE'), 'no Skill Point consumed, so no box').toBe(0)
    expect(battle.skillPoints).toBe(5)
    act.basic!.use()
    act.basic!.use()
    act.basic!.use()
    expect(quantity('godmode')).toBe(false)
    expect(act.skill!.canUse()).toBe(true)
  })

  it('nothing outside Godmode, or without Certified Banger', () => {
    const outside = setup()
    outside.battle.elation.onBattleStart()
    outside.allyAct().skill!.use()
    expect(total(outside.dealt, 'UNIQUE')).toBe(0)

    const noCb = setup()
    noCb.give(60)
    noCb.act.ultimate!.use()
    noCb.allyAct().skill!.use()
    expect(total(noCb.dealt, 'UNIQUE')).toBe(0)
  })

  it('a new Ultimate starts the chance at 100% again', () => {
    const { battle, act, allyAct, give, q: quantity } = setup()
    battle.elation.onBattleStart()
    give(60)
    act.ultimate!.use()
    allyAct().skill!.use()
    expect(quantity('loot_box_chance')).toBeCloseTo(0.2, 12)
    act.basic!.use()
    act.basic!.use()
    act.basic!.use()
    expect(quantity('loot_box_chance')).toBe(0)
    give(60)
    act.ultimate!.use()
    expect(quantity('loot_box_chance')).toBe(1)
  })
})

describe('Elation Skill', () => {
  /** One Aha Instant with a fixed Punchline amount. */
  const instant = (battle: Battle, fixed: number) => {
    battle.elation.grantAhaExtraTurn({ fixedPunchline: fixed, source: 'test' })
    step(battle)
  }

  // After every Aha action the team gains 1 Punchline per Elation character (here 1: she is the only one), so 1 more Hidden MMR.
  it('Pro-Gamer Move: +15 Hidden MMR, no damage; True Ending: +20 at 20 Punchline taken into account, +40 at 40', () => {
    for (const [fixed, gained] of [[10, 15], [19, 15], [20, 35], [39, 35], [40, 55]] as const) {
      const { battle, mmr, dealt } = setup()
      battle.elation.gainPunchline(1, 'test')
      const start = mmr()
      instant(battle, fixed)
      expect(mmr() - start).toBe(gained + 1)
      expect(total(dealt)).toBe(0)
    }
  })

  it('True Ending Unlocked is a trace: off, only the 15', () => {
    const { battle, mmr } = setup({ levels: offTraces(2) })
    battle.elation.gainPunchline(1, 'test')
    instant(battle, 40)
    expect(mmr()).toBe(1 + 15 + 1)
  })

  it('Honkai-DMG Demo in Godmode: 6 x 90% Elation DMG on random enemies, priced with the Punchline taken into account; resets the box chance', () => {
    const { battle, act, allyAct, dealt, give, q: quantity, mmr } = setup({ enemies: 3 })
    battle.elation.onBattleStart()
    give(60)
    act.ultimate!.use()
    allyAct().skill!.use()
    expect(quantity('loot_box_chance')).toBeCloseTo(0.2, 12)
    const before = mmr()
    instant(battle, 30)
    // 6 x 0.9 over 3 enemies, at 330 per 100%.
    close(total(dealt, 'ELATION_SKILL'), 6 * 0.9 * 330)
    expect(quantity('loot_box_chance')).toBe(1)
    expect(mmr() - before, 'no Pro-Gamer Move in Godmode; True Ending +20; Aha refill +1').toBe(21)
  })
})

describe('Technique and traces', () => {
  it('Technique: the Funky Munch Bean box at battle start gives 3 Punchline and no Skill Point at once (its damage waits for battle entry)', () => {
    const { battle, dealt, mmr } = setup({ techniques: true, skillPoints: 3 })
    battle.member('sw').instance.onBattleStart!({ techniques: true })
    close(battle.skillPoints, 3)
    close(battle.elation.punchline, 3)
    close(mmr(), 3)
    expect(total(dealt)).toBe(0)
  })

  it('Technique box damage at battle entry: the Zone box (UNIQUE 0.9 / n) with a fixed 99 Certified Banger, an attack of its own before the first turn', () => {
    const { battle, dealt } = setup({ techniques: true, enemies: 3 })
    const order: string[] = []
    battle.timeline.bus.on('techniqueAttack', ({ attacker, wave }) => order.push(`technique ${attacker} ${wave}`))
    battle.timeline.bus.on('actionStarted', ({ actor }) => order.push(`action ${actor}`))
    let entry: EngineEvents['damageDealt'][] | undefined
    battle.timeline.bus.on('turnStart', () => { entry ??= [...dealt] })
    battle.run()
    expect(order[0]).toBe('technique sw 1')
    // (700 + 99) x 0.9 / 3 on each enemy; with her own Certified Banger (20 from the battle's start) it would be (700 + 20).
    expect(entry!.map((d) => d.ability)).toEqual(['UNIQUE', 'UNIQUE', 'UNIQUE'])
    for (const d of entry!) close(d.damage, (799 * 0.9) / 3)
    // After the box her own Certified Banger prices her hits again.
    const own = battle.elation.certifiedBanger('sw')
    expect(own).not.toBe(99)
    expect(battle.member('sw').instance.attackerState(battle.primary).characterConditionals).toMatchObject({ certifiedBangerStacks: own })
  })

  describe('the Technique box at every wave entry (kit text 150607 "at the start of each wave"; config: OnEnterBattle, no wave predicate)', () => {
    const stageEnemy = (name: string, hp: number) => ({ profile: { ...profile, id: name, hp, spd: 100 }, name, weaknesses: ['Imaginary' as const], rank: 'minion' as const })
    /** A bare mode module: stands for Pure Fiction (a stage with a mode; `Battle.techniqueAffectsWave` says no for its later waves). */
    const pfMode: StageModeSetup = { id: 'test-mode', create: () => ({ score: () => { throw new Error('not scored here') } }) }
    /**
     * Waves of one 2,000-HP enemy (her Skill deals 2,000 x 1.6 = 3,200 to it, a box (700 + 99) x 0.9 = 719.1) and a last one that does
     * not die. Her battle-start effects
     * are run by hand, so the battle's own start (1 Punchline per Elation character, the 20-point Certified Banger) is not in the counts.
     */
    function staged(waves: number, options: { mode?: StageModeSetup, techniques?: boolean } = {}) {
      const techniques = options.techniques ?? true
      const members = [sw(), ally('a')]
      const enemies = [...Array.from({ length: waves - 1 }, (_, i) => [stageEnemy(`w${i + 1}`, 2000)]), [stageEnemy('last', 1e9)]]
      const battle = new Battle({
        members,
        policy: [],
        profile,
        enemyCount: 1,
        weaknesses: 'all',
        cycles: 1,
        start: { energy: 0, skillPoints: 5, techniques },
        kernel: makeKernel(),
        stage: { id: 'waves', waves: enemies, targeting: 'highest-hp', ...(options.mode && { mode: options.mode }) },
      })
      /** Her +3 Punchline gains (the box's Funky Munch Bean), with the wave they came in. */
      const boxes: number[] = []
      battle.timeline.bus.on('punchlineChanged', (ev) => {
        if (ev.source === 'sw' && ev.reason === 'gain' && ev.delta === 3) boxes.push(battle.enemies.wave)
      })
      battle.member('sw').instance.onBattleStart!({ techniques })
      const self = battle.member('sw').instance
      return { battle, boxes, skill: () => self.actions.skill!.use(), mmr: () => self.quantities!.hidden_mmr!() as number }
    }

    /** An Elation ally whose Elation Skill (Participant ID unlisted: after hers) deals 1,000 x 100 to every enemy. */
    const killer: Kit = {
      characterId: 'killer',
      path: 'Elation',
      element: 'Ice',
      maxEnergy: 0,
      create: (battle, self) => {
        battle.elation.registerElationSkill(self.key, {
          use: () => battle.attack({ attacker: self.key, ability: 'ELATION_SKILL', parts: [{ shape: 'aoe', scaling: 1000, hit: 0 }] }),
        })
        return {
          actions: { basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.gainSkillPoints(1)) } },
          attackerState: () => ({}),
          teammateState: () => ({}),
        }
      },
    }

    it('Pure Fiction (a stage with a mode): a box at battle start and at the wave-2 and wave-3 entries (recording I1)', () => {
      const t = staged(3, { mode: pfMode })
      expect(t.boxes).toEqual([1])
      t.skill()
      expect(t.battle.enemies.wave).toBe(2)
      t.skill()
      expect(t.battle.enemies.wave).toBe(3)
      expect(t.boxes).toEqual([1, 2, 3])
      // 3 (box) + 5 (Skill) + 3 (box) + 5 (Skill) + 3 (box) = 19 Punchline, and as much Hidden MMR; no Skill Point from a box (5 - 2).
      close(t.battle.elation.punchline, 19)
      close(t.mmr(), 19)
      close(t.battle.skillPoints, 3)
      expect(t.battle.techniqueAffectsWave(2), 'the predicate-gated rule still says no for PF wave 2').toBe(false)
    })

    it('a later wave\'s box deals its damage at the wave entry (99 Certified Banger), outside her Skill\'s action', () => {
      const t = staged(3, { mode: pfMode })
      const hits: string[] = []
      t.battle.timeline.bus.on('damageDealt', (d) => {
        if (d.ability === 'UNIQUE') hits.push(`${d.enemy} ${d.damage.toFixed(1)} in action ${t.battle.actionSerialInProgress ?? 'none'}`)
      })
      const techniques: number[] = []
      t.battle.timeline.bus.on('techniqueAttack', ({ wave }) => techniques.push(wave))
      t.skill()
      expect(techniques).toEqual([2])
      expect(hits).toEqual([`enemy2 ${(799 * 0.9).toFixed(1)} in action none`])
      expect(t.battle.enemies.hp('enemy2')).toBeCloseTo(2000 - 799 * 0.9, 9)
    })

    it('Memory of Chaos (no mode): a box at the wave-2 entry too; with her technique off, none at any wave', () => {
      const moc = staged(2)
      moc.skill()
      expect(moc.boxes).toEqual([1, 2])
      close(moc.battle.elation.punchline, 3 + 5 + 3)
      const off = staged(3, { mode: pfMode, techniques: false })
      off.skill()
      off.skill()
      expect(off.battle.enemies.wave).toBe(3)
      expect(off.boxes).toEqual([])
      close(off.battle.elation.punchline, 10)
    })

    it('no box at a wave that starts while she is downed', () => {
      const t = staged(3, { mode: pfMode })
      t.skill()
      expect(t.boxes).toEqual([1, 2])
      t.battle.party.takeDamage('sw', 2e9, 'test')
      expect(t.battle.party.get('sw').downed).toBe(true)
      // The ally ends wave 2 (1,000 per 100% x 3 on the 2,000-HP enemy).
      t.battle.performAction('a', 'basic', 'basic', () => t.battle.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 3, hit: 0 }] }))
      expect(t.battle.enemies.wave).toBe(3)
      expect(t.boxes).toEqual([1, 2])
    })

    it('a wave that starts inside a natural Aha Instant: the box comes after the Instant, which neither counts nor consumes it', () => {
      // The killer's Elation Skill ends wave 1 (10,000 HP) inside the first natural Aha Instant. Nobody else damages wave 1 (her Pro-Gamer Move deals none; Basic ATKs: the
      // ally's none, hers 1,000 each, too few before Aha's first turn).
      const k: MemberSetup = { ...ally('k'), kit: killer }
      const battle = new Battle({
        members: [sw(), k],
        policy: [{ unit: 'sw', use: 'basic', when: [] }, { unit: 'k', use: 'basic', when: [] }],
        profile,
        enemyCount: 1,
        weaknesses: 'all',
        cycles: 1,
        start: { energy: 0, skillPoints: 3, techniques: true },
        kernel: makeKernel(),
        stage: { id: 'waves', waves: [[stageEnemy('w1', 1e4)], [stageEnemy('last', 1e9)]], targeting: 'highest-hp' },
      })
      const log: string[] = []
      battle.timeline.bus.on('waveStarted', ({ wave }) => log.push(`wave ${wave} in instant ${battle.elation.instant?.kind ?? 'none'}`))
      battle.timeline.bus.on('ahaInstantStarted', ({ serial, kind }) => log.push(`instant ${serial} ${kind} start`))
      battle.timeline.bus.on('ahaInstantEnded', ({ serial, punchline }) => log.push(`instant ${serial} end, took ${punchline}`))
      battle.timeline.bus.on('punchlineChanged', (ev) => {
        if (ev.source === 'sw' && ev.delta === 3) log.push(`box: ${ev.before} -> ${ev.after}${battle.elation.instant ? ' (inside an instant)' : ''}`)
      })
      battle.run()
      // Battle start: the battle's 1 per Elation character (2), then her box: 2 -> 5. Instant 1 takes 5 into account, ends wave 1,
      // consumes the pool to 0 and refills 2 (1 per Elation character); her held box then adds 3: 2 -> 5 (given inside the Instant
      // it would have been taken into account, 8, and consumed).
      expect(log.slice(0, 5)).toEqual([
        'box: 2 -> 5',
        'instant 1 natural start',
        'wave 2 in instant natural',
        'instant 1 end, took 5',
        'box: 2 -> 5',
      ])
      expect(log.filter((l) => l.startsWith('box'))).toHaveLength(2)
    })
    it('a wave that starts inside an inserted Elation Skill (not an Aha Instant: no end event to wait for): the box comes at once', () => {
      const battle = new Battle({
        members: [sw(), { ...ally('k'), kit: killer }],
        policy: [],
        profile,
        enemyCount: 1,
        weaknesses: 'all',
        cycles: 1,
        start: { energy: 0, skillPoints: 3, techniques: true },
        kernel: makeKernel(),
        stage: { id: 'waves', waves: [[stageEnemy('w1', 100)], [stageEnemy('last', 1e9)]], targeting: 'highest-hp' },
      })
      const boxes: string[] = []
      battle.timeline.bus.on('punchlineChanged', (ev) => {
        if (ev.source === 'sw' && ev.delta === 3) boxes.push(`wave ${battle.enemies.wave}, instant ${battle.elation.instant?.kind ?? 'none'}`)
      })
      battle.member('sw').instance.onBattleStart!({ techniques: true })
      const waves: string[] = []
      battle.timeline.bus.on('waveStarted', ({ wave }) => waves.push(`wave ${wave}, instant ${battle.elation.instant?.kind ?? 'none'}`))
      expect(battle.elation.useElationSkillNow('k', { fixedPunchline: 10, source: 'test' })).toBe(true)
      expect(waves).toEqual(['wave 2, instant insert'])
      expect(boxes).toEqual(['wave 1, instant none', 'wave 2, instant insert'])
    })
  })

  it('False Ending Speedrun is the `spdToElation` switch, off with the trace', () => {
    const on = setup()
    expect(on.self.attackerState(on.battle.primary).characterConditionals).toMatchObject({ spdToElation: true })
    const off = setup({ levels: offTraces(1) })
    expect(off.self.attackerState(off.battle.primary).characterConditionals).toMatchObject({ spdToElation: false })
  })
})

function q(battle: Battle, name: string) {
  return battle.member('sw').instance.quantities![name]!()
}

describe('a whole battle', () => {
  it('runs with the suggested policy: Ultimate when ready, Enhanced Basic ATK in Godmode, Skill otherwise; Godmode comes and goes', () => {
    const requests: DamageRequest[] = []
    const members = [sw(), ally('a', 'Elation')]
    const battle = new Battle({
      members,
      policy: [
        { unit: 'sw', use: 'ultimate', when: [] },
        { unit: 'sw', use: 'basic', when: [{ what: 'sw.godmode', is: true }] },
        { unit: 'sw', use: 'skill', when: [{ what: 'team.skill_points', min: 1 }] },
        { unit: 'sw', use: 'basic', when: [] },
        { unit: 'a', use: 'skill', when: [{ what: 'team.skill_points', min: 1 }] },
        { unit: 'a', use: 'basic', when: [] },
      ],
      profile,
      enemyCount: 3,
      weaknesses: 'all',
      cycles: 8,
      start: { energy: 0.5, skillPoints: 3, techniques: true },
      kernel: makeKernel(requests),
    })
    const used: string[] = []
    battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'sw') used.push(a.action)
    })
    const result = battle.run()
    expect(result.totalDamage).toBeGreaterThan(0)
    expect(used.filter((a) => a === 'ultimate').length).toBeGreaterThanOrEqual(2)
    expect(used.filter((a) => a === 'alpha_wolf_instant').length).toBeGreaterThanOrEqual(3)
    expect(used).toContain('honkai_dmg_demo')
    expect(used).toContain('pro_gamer_move')
    // Every Ultimate is followed by her own action next (advanced 100%) and the Enhanced Basic ATKs come in threes.
    const i = used.indexOf('ultimate')
    expect(used.slice(i + 1).find((a) => a !== 'honkai_dmg_demo')).toBe('alpha_wolf_instant')
  })
})
