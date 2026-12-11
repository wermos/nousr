import { describe, expect, it } from 'vitest'
import type { MemberSetup } from '../battle/battle'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LongMayRainbowsAdornTheSky, RAINBOWS_DMG_RATIO, RAINBOWS_HIT, RAINBOWS_HP_SHARE, RAINBOWS_VULNERABILITY } from './longMayRainbowsAdornTheSky'
import { battleOf, idle, memberOf, scriptedKit } from './setTestKit'

/**
 * Long May Rainbows Adorn the Sky (23042). Game text (S1): the wearer's Basic ATK / Skill / Ultimate consume 1% of every ally's current
 * HP; after the memosprite's next attack, Additional DMG of 250% of the total consumed HP to the attacked target(s), then the total
 * resets; the memosprite's Memosprite Skill gives every enemy DMG taken +18% for 2 turns.
 *
 * 'h' wears it (Max HP 10,000; the fake kernel reports its HP as 2,000), 'a' is a teammate (8,000), 'h.ica' is h's memosprite (5,000,
 * no SPD). The fake kernel prices every hit at 1,000 per 100% and the extra hit at 4,000 per 100% of HP (so its damage multiplier is 2).
 */

const HP_STAT = 2000
const EXTRA_PER_100 = 4000

function setup(s = 1, enemyCount = 3) {
  const requests: DamageRequest[] = []
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: 1000, scaling: 1 }]
      const extra = (request.extraHits ?? []).map(() => ({ damage: EXTRA_PER_100, scaling: 1 }))
      return fakeResult(
        { BASIC: hit, SKILL: hit, ULT: hit, MEMO_SKILL: hit, ...(extra.length > 0 && { EXTRA: extra }) },
        request.attacker.characterId === 'h' ? { ...ZERO_STATS, HP: HP_STAT } : ZERO_STATS,
      )
    },
  }
  const base = memberOf('h', scriptedKit('h'), undefined, { maxHp: 10_000 })
  const h: MemberSetup = {
    ...base,
    kernel: { ...base.kernel, unit: { ...base.kernel.unit, lightConeId: '23042', superimposition: s } },
    equipment: { lightCone: LongMayRainbowsAdornTheSky, sets: [] },
  }
  const a = memberOf('a', scriptedKit('a'), undefined, { maxHp: 8000 })
  const battle = battleOf([h, a], [idle('h'), idle('a')], kernel, { enemyCount })
  const ica = 'h.ica'
  const summon = () => battle.addMemosprite({ id: ica, owner: 'h', name: 'little_ica', maxHp: 5000, baseAggro: 4, takeTurn: () => {} })
  summon()
  const use = (who: string, what: 'basic' | 'skill' | 'ultimate') => battle.member(who).instance.actions[what]!.use()
  /** Little Ica's Memosprite Skill: an AoE MEMO_SKILL attack priced as h's. */
  const memoSkill = () => battle.performAction(ica, 'memo_skill', 'skill', () => battle.attack({ attacker: 'h', ability: 'MEMO_SKILL', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] }))
  const extraDealt: { enemy: string, damage: number, chance: number }[] = []
  battle.timeline.bus.on('damageDealt', (d) => {
    if (d.ability === 'EXTRA') extraDealt.push({ enemy: d.enemy, damage: d.damage, chance: d.chance })
  })
  const cone = battle.member('h').equipmentInstances[0]!
  const hp = (unit: string) => battle.party.get(unit).hp
  return { battle, requests, use, memoSkill, extraDealt, cone, hp, ica, summon }
}

describe('Long May Rainbows Adorn the Sky: the HP consumption', () => {
  it("the wearer's Skill takes 1% of every ally's current HP, the memosprite's too (S1)", () => {
    const t = setup()
    t.use('h', 'skill')
    // 10,000 -> 9,900; 8,000 -> 7,920; Little Ica 5,000 -> 4,950.
    expect(t.hp('h')).toBeCloseTo(9900, 9)
    expect(t.hp('a')).toBeCloseTo(7920, 9)
    expect(t.hp(t.ica)).toBeCloseTo(4950, 9)
  })

  it('Basic ATK and Ultimate consume too, on the current HP each time; a teammate\'s action does not', () => {
    const t = setup()
    t.use('a', 'skill')
    expect(t.hp('a')).toBe(8000)
    t.use('h', 'basic')
    t.use('h', 'ultimate')
    // a: 8,000 x 0.99 x 0.99 = 7,840.8.
    expect(t.hp('a')).toBeCloseTo(7840.8, 9)
  })

  it('never takes an ally below 1 HP; S5 takes 2%', () => {
    const t = setup(5)
    t.battle.party.takeDamage('a', 7999, 'x')
    t.use('h', 'skill')
    expect(t.hp('a')).toBe(1)
    // h: 10,000 x 0.98.
    expect(t.hp('h')).toBeCloseTo(9800, 9)
    expect(RAINBOWS_HP_SHARE).toEqual([0.01, 0.0125, 0.015, 0.0175, 0.02])
  })
})

describe('Long May Rainbows Adorn the Sky: the Additional DMG', () => {
  it('after the memosprite attacks, every enemy it hit takes 250% of the consumed HP as its Additional DMG (S1)', () => {
    const t = setup()
    t.use('h', 'skill')
    t.memoSkill()
    // Consumed 100 + 80 + 50 = 230; 230 x 2.5 = 575 per enemy; the fake extra hit has a multiplier of 4,000 / 2,000 = 2: 1,150.
    expect(t.extraDealt.map((d) => d.enemy).sort()).toEqual([...t.battle.enemies.ids].sort())
    for (const d of t.extraDealt) {
      expect(d.damage).toBeCloseTo(1150, 6)
      expect(d.chance).toBe(1)
    }
  })

  it('the total adds up over the wearer\'s abilities and resets after one memosprite attack', () => {
    const t = setup(1, 1)
    t.use('h', 'skill')
    t.use('h', 'basic')
    t.memoSkill()
    // 230, then 1% of 9,900 + 7,920 + 4,950 = 227.7: 457.7 x 2.5 = 1,144.25, x 2 = 2,288.5.
    expect(t.extraDealt).toHaveLength(1)
    expect(t.extraDealt[0]!.damage).toBeCloseTo(2288.5, 6)
    t.memoSkill()
    expect(t.extraDealt).toHaveLength(1)
  })

  it('S5: 500% of the consumed HP', () => {
    const t = setup(5, 1)
    t.use('h', 'skill')
    t.memoSkill()
    // 2% of 23,000 = 460; x 5 = 2,300; x 2 = 4,600.
    expect(t.extraDealt[0]!.damage).toBeCloseTo(4600, 6)
    expect(RAINBOWS_DMG_RATIO).toEqual([2.5, 3.125, 3.75, 4.375, 5])
  })

  it('nothing when no HP was consumed, or when the wearer itself attacks', () => {
    const t = setup(1, 1)
    t.memoSkill()
    expect(t.extraDealt).toHaveLength(0)
    t.use('h', 'skill')
    t.use('h', 'basic')
    expect(t.extraDealt).toHaveLength(0)
  })

  it('the extra hit is a memosprite-sourced Additional DMG hit on 100% of the wearer\'s HP, only in the requests that deal it', () => {
    const t = setup(1, 1)
    t.use('h', 'skill')
    t.memoSkill()
    const withExtra = t.requests.filter((r) => r.extraHits !== undefined)
    expect(withExtra.length).toBeGreaterThan(0)
    for (const r of withExtra) {
      expect(r.attacker.characterId).toBe('h')
      expect(r.extraHits).toEqual([{ id: RAINBOWS_HIT, damageType: 'ADDITIONAL', scalingStat: 'HP', multiple: 1, source: 'memosprite' }])
    }
    expect(t.requests.filter((r) => r.extraHits === undefined && r.attacker.characterId === 'h').length).toBeGreaterThan(0)
  })
})

describe('Long May Rainbows Adorn the Sky: the DMG taken', () => {
  it("is off until the memosprite's Memosprite Skill, then on for the wearer's and every teammate's hits, 2 turns of each enemy", () => {
    const t = setup()
    const enemy = t.battle.primary
    expect(t.cone.attackerState!(enemy).lightConeConditionals).toEqual({ vulnerability: false })
    expect(t.cone.teammateState!(t.battle.member('a'), enemy).lightConeConditionals).toEqual({ vulnerability: false })
    t.use('h', 'skill')
    expect(t.cone.attackerState!(enemy).lightConeConditionals).toEqual({ vulnerability: false })
    t.memoSkill()
    for (const e of t.battle.enemies.ids) {
      const m = t.battle.timeline.modifiers.get(e, RAINBOWS_VULNERABILITY)
      expect(m?.debuff).toBe(true)
      expect(m?.duration).toMatchObject({ turns: 2, tick: 'turnEnd', clock: e })
    }
    expect(t.cone.attackerState!(enemy).lightConeConditionals).toEqual({ vulnerability: true })
    expect(t.cone.teammateState!(t.battle.member('a'), enemy).lightConeConditionals).toEqual({ vulnerability: true })
  })

  it("the Memosprite Skill's own hit already has it (OnBeforeSkillUse)", () => {
    const t = setup(1, 1)
    t.memoSkill()
    const memo = t.requests.filter((r) => r.attacker.characterId === 'h' && r.attacker.lightConeConditionals !== undefined)
    expect(memo.length).toBeGreaterThan(0)
    expect(memo.every((r) => r.attacker.lightConeConditionals!.vulnerability === true)).toBe(true)
  })

  it("the wearer's own Skill gives no DMG taken", () => {
    const t = setup(1, 1)
    t.use('h', 'skill')
    expect(t.battle.timeline.modifiers.has(t.battle.primary, RAINBOWS_VULNERABILITY)).toBe(false)
  })
})
