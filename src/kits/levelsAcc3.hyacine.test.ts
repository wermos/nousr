import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { ZERO_STATS, fakeResult } from '../kernel/testing'
import type { CombatStats, DamageKernel, DamageRequest, HitResult } from '../kernel/types'
import { type AbilityKey, LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import { Hyacine, hyacineScalings, icaId } from './hyacine'
import type { Kit } from './kit'

/**
 * Hyacine's levels and major traces (kit-levels-acc3, 2026-12-12) on a fake kernel: her heals, After Rain's Max HP, Rainclouds' share of the
 * tally and Take Sky in Hand's heals below the maximum (worked from data/levels/1409.json, not from the kit), and what each locked major
 * trace switches off. The real kernel's agreement with Fribbels' own level values: src/kernel/fribbels/levels.acc3.hyacine.integration.test.ts.
 */

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const HP = 100_000
const OHB = 0.1
const MULT = 1 + OHB

/**
 * Prices like Fribbels at the eidolon's maximum: heals (pct x HP + flat) x (1 + OHB, + 25% on a low target), After Rain's maximum Max HP
 * (30% + 600) whenever `clearSkies` is on, and every injected HP_PERCENT / HP added to the Max HP it reports.
 */
function kernelFor(eidolon: number, requests: DamageRequest[], spd = 150): DamageKernel {
  const s = hyacineScalings(eidolon)
  const injectedHp = (r: DamageRequest) =>
    (r.injectedBuffs ?? []).reduce((n, b) => n + (b.stat === 'HP_PERCENT' ? b.value * HP : b.stat === 'HP' ? b.value : 0), 0)
  const rain = (c: Record<string, number | boolean> | undefined) => (c?.clearSkies === true ? s.rainHp.pct * HP + s.rainHp.flat : 0)
  return {
    actionDamage: (request) => {
      requests.push(request)
      if (request.attacker.characterId !== '1409') {
        const bonus = rain(request.teammates.find((t) => t.characterId === '1409')?.characterConditionals)
        return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] }, { ...ZERO_STATS, HP: HP + bonus + injectedHp(request) })
      }
      const c = request.attacker.characterConditionals
      const low = c?.healTargetHp50 === true
      const mult = MULT + (low ? 0.25 : 0)
      const hp = HP + rain(c) + injectedHp(request)
      const heal = (pct: number, flat: number): HitResult => ({ damage: (pct * hp + flat) * mult, output: 'HEAL' })
      const stats: CombatStats = { ATK: 0, DEF: 0, HP: hp, SPD: spd, CR: 0, CD: 0, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: OHB + (low ? 0.25 : 0) }
      return fakeResult(
        {
          BASIC: [{ damage: 1000 * s.basic, scaling: s.basic }],
          SKILL_HEAL: [heal(s.skillHeal.pct, s.skillHeal.flat)],
          ULT_HEAL: [heal(s.ultHeal.pct, s.ultHeal.flat)],
          MEMO_SKILL: [{ damage: 10_000, output: 'HEAL' }, { damage: 10_000 * s.memoSkill, scaling: s.memoSkill }],
        },
        stats,
      )
    },
  }
}

const dummy: Kit = {
  characterId: 'dummy',
  path: 'Hunt',
  element: 'Wind',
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

interface Levels { abilities?: Partial<Record<AbilityKey, number>>, major?: boolean[] }

function hyacine(eidolon: number, levels?: Levels, baseSpd = 100): MemberSetup {
  let view: LevelView | undefined
  if (levels !== undefined) {
    const table = loadLevelTable('1409', 0)!
    const l = maxLevels(table, eidolon)
    Object.assign(l.abilities, levels.abilities ?? {})
    if (levels.major) l.majorTraces = levels.major
    view = new LevelView(table, l, eidolon)
  }
  return {
    key: 'hy',
    kit: Hyacine,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: HP, def: 1000, baseSpd },
    kernel: { unit: { characterId: '1409', lightConeId: 'none', eidolon, superimposition: 1 }, build: noBuild },
    ...(view !== undefined && { levels: view }),
  }
}
const ally = (key: string, baseSpd: number): MemberSetup => ({
  key,
  kit: dummy,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: HP, def: 1000, baseSpd },
  kernel: { unit: { characterId: 'dummy', lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: noBuild },
})

function setup(levels?: Levels, options: { eidolon?: number, spd?: number, baseSpd?: number } = {}) {
  const requests: DamageRequest[] = []
  const eidolon = options.eidolon ?? 0
  const battle = new Battle({
    members: [hyacine(eidolon, levels, options.baseSpd), ally('a', 90), ally('b', 80)],
    policy: [{ unit: 'hy', use: 'basic', when: [] }, { unit: 'a', use: 'basic', when: [] }, { unit: 'b', use: 'basic', when: [] }],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel: kernelFor(eidolon, requests, options.spd),
  })
  const healed: EngineEvents['healed'][] = []
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('healed', (e) => healed.push(e))
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  const act = battle.member('hy').instance.actions
  const q = (name: string) => battle.member('hy').instance.quantities![name]!()
  const amount = (unit: string) => healed.filter((h) => h.unit === unit).map((h) => h.amount + h.overheal)
  return { battle, requests, healed, dealt, act, q, amount, ica: icaId('hy') }
}

const lastOwn = (requests: DamageRequest[]) => [...requests].reverse().find((r) => r.attacker.characterId === '1409')!
const levelBuffs = (r: DamageRequest) => (r.injectedBuffs ?? []).filter((b) => /\(level\)|locked/.test(b.label ?? '')).map((b) => ({ stat: b.stat, value: b.value, target: b.target }))

describe('Hyacine (1409) heals below the maximum (data/levels/1409.json)', () => {
  it('Skill at Lv1 of 10: allies 4% + 40 instead of 8% + 160 (140902 parameters 0 / 1), Ica 5% + 50 (parameters 2 / 3)', () => {
    const { act, amount, ica } = setup({ abilities: { skill: 1 } })
    act.skill!.use()
    expect(amount('a')).toEqual([expect.closeTo((0.04 * HP + 40) * MULT, 6)])
    expect(amount('hy')).toEqual([expect.closeTo((0.04 * HP + 40) * MULT, 6)])
    expect(amount(ica)).toEqual([expect.closeTo((0.05 * HP + 50) * MULT, 6)])
  })

  it('Skill at Lv7 of 10: 6.8% + 133 (the table\'s float32 0.067999996), Ica 8.5% + 166.25', () => {
    const { act, amount, ica } = setup({ abilities: { skill: 7 } })
    act.skill!.use()
    expect(amount('b')).toEqual([expect.closeTo((0.067999996 * HP + 133) * MULT, 6)])
    expect(amount(ica)).toEqual([expect.closeTo((0.085 * HP + 166.25) * MULT, 6)])
  })

  it('Skill at the maximum (E0 Lv10): the kernel\'s heal untouched, Ica 1.25 times it', () => {
    const { act, amount, ica } = setup({ abilities: { skill: 10 } })
    act.skill!.use()
    expect(amount('a')).toEqual([(0.08 * HP + 160) * MULT])
    expect(amount(ica)).toEqual([1.25 * (0.08 * HP + 160) * MULT])
  })

  it('Ultimate at Lv1 of 10: allies 5% + 50 (140903 parameters 0 / 1), Ica 6% + 60 (parameters 5 / 6), on the Max HP before After Rain', () => {
    const { battle, act, amount, ica } = setup({ abilities: { ult: 1 } })
    battle.party.setEnergy('hy', 140)
    act.ultimate!.use()
    expect(amount('a')).toEqual([expect.closeTo((0.05 * HP + 50) * MULT, 6)])
    expect(amount(ica)).toEqual([expect.closeTo((0.06 * HP + 60) * MULT, 6)])
  })

  it('a low target keeps Gloomy Grin\'s +25% Outgoing Healing on the levelled heal', () => {
    const { battle, act, amount } = setup({ abilities: { skill: 1 } })
    battle.party.takeDamage('a', 70_000, 'enemy1')
    act.skill!.use()
    expect(amount('a')).toEqual([expect.closeTo((0.04 * HP + 40) * (MULT + 0.25), 6)])
  })
})

describe('Hyacine After Rain below the Ultimate\'s maximum: the differences are injected (140903 parameters 2 / 3)', () => {
  it('Lv1 of 10: 15% + 150 instead of 30% + 600, so HP_PERCENT -0.15 and HP -450 on everyone it reaches', () => {
    const { battle, act, requests } = setup({ abilities: { ult: 1 } })
    battle.party.setEnergy('hy', 140)
    act.ultimate!.use()
    act.basic!.use()
    expect(levelBuffs(lastOwn(requests))).toEqual([
      { stat: 'HP_PERCENT', value: expect.closeTo(-0.15, 9), target: 'team' },
      { stat: 'HP', value: expect.closeTo(-450, 9), target: 'team' },
    ])
    battle.member('a').instance.actions.basic!.use()
    // A teammate's request with After Rain on (the kernel's cache hides repeats, and the Max HP sync also asks with it off).
    const mate = [...requests].reverse().find((r) => r.attacker.characterId === 'dummy' && r.teammates.find((t) => t.characterId === '1409')?.characterConditionals?.clearSkies === true)!
    expect(levelBuffs(mate)).toEqual([
      { stat: 'HP_PERCENT', value: expect.closeTo(-0.15, 9), target: 'team' },
      { stat: 'HP', value: expect.closeTo(-450, 9), target: 'team' },
    ])
  })

  it('the party\'s Max HP follows: allies +15% + 150, Ica +15% of its base (half of hers) + 150', () => {
    const { battle, act, ica } = setup({ abilities: { ult: 1 } })
    battle.party.setEnergy('hy', 140)
    act.ultimate!.use()
    expect(battle.party.get('a').maxHp).toBeCloseTo(HP + 0.15 * HP + 150, 6)
    expect(battle.party.get('hy').maxHp).toBeCloseTo(HP + 0.15 * HP + 150, 6)
    expect(battle.party.get(ica).maxHp).toBeCloseTo(0.5 * HP + 0.15 * 0.5 * HP + 150, 6)
  })

  it('no level difference before After Rain and none at the maximum', () => {
    const before = setup({ abilities: { ult: 1 } })
    before.act.basic!.use()
    expect(levelBuffs(lastOwn(before.requests))).toEqual([])
    const max = setup({ abilities: { ult: 10 } })
    max.battle.party.setEnergy('hy', 140)
    max.act.ultimate!.use()
    max.act.basic!.use()
    expect(levelBuffs(lastOwn(max.requests))).toEqual([])
  })
})

describe('Hyacine\'s memosprite below its maximum', () => {
  it('Rainclouds at Memosprite Skill 2 of 6 (the level another account shows): 12% of the tally instead of 20% (1140901 parameter 0): x0.6', () => {
    for (const [level, share] of [[2, 0.12], [1, 0.1], [6, 0.2]] as const) {
      const { battle, act, dealt, q } = setup({ abilities: { memo_skill: level } })
      battle.party.setEnergy('hy', 140)
      act.ultimate!.use()
      const tally = q('tally') as number
      const before = dealt.length
      battle.run()
      const first = dealt.slice(before).find((d) => d.ability === 'MEMO_SKILL')!
      expect(first.damage).toBeCloseTo(share * tally, 6)
    }
  })

  it('Take Sky in Hand at Memosprite Talent 1 of 6: 1% + 10 on the ally that lost HP (1140903 parameters 1 / 2), and in After Rain 1% + 10 on everyone (parameters 3 / 4)', () => {
    const { battle, act, healed, ica } = setup({ abilities: { memo_talent: 1 } })
    battle.party.setEnergy('hy', 140)
    act.ultimate!.use()
    battle.party.takeDamage('a', 10_000, 'enemy1')
    const before = healed.length
    battle.member('b').instance.actions.basic!.use()
    const fromIca = healed.slice(before).filter((h) => h.source === ica)
    // 'a' twice (as the ally that lost HP, then in the team heal), everyone else once; each 1% of her Max HP (with After Rain) + 10.
    const hpNow = battle.party.get('hy').maxHp
    expect(fromIca.length).toBeGreaterThanOrEqual(4)
    for (const h of fromIca) expect(h.amount + h.overheal).toBeCloseTo((0.01 * hpNow + 10) * MULT, 6)
  })
})

describe('Hyacine\'s major traces', () => {
  it('B1 Gloomy Grin locked: CRIT Rate -100% injected for her and Ica, and no +25% Outgoing Healing on a low target', () => {
    const { battle, act, amount, requests } = setup({ major: [false, true, true] })
    battle.party.takeDamage('a', 70_000, 'enemy1')
    act.skill!.use()
    expect(amount('a')).toEqual([expect.closeTo((0.08 * HP + 160) * MULT, 6)])
    act.basic!.use()
    expect(levelBuffs(lastOwn(requests))).toEqual([{ stat: 'CRIT_RATE', value: -1, target: 'selfAndMemosprite' }])
    const on = setup({ major: [true, true, true] })
    on.act.basic!.use()
    expect(levelBuffs(lastOwn(on.requests))).toEqual([])
  })

  it('B2 Stormy Caress locked: Fribbels\' resBuff off', () => {
    const off = setup({ major: [true, false, true] })
    off.act.basic!.use()
    expect(lastOwn(off.requests).attacker.characterConditionals!.resBuff).toBe(false)
    const on = setup({ major: [true, true, true] })
    on.act.basic!.use()
    expect(lastOwn(on.requests).attacker.characterConditionals!.resBuff).toBe(true)
  })

  it('B3 Tempestuous Halt locked: spd200HpBuff off, and an SPD the timeline and the kernel disagree on over 200 is no error', () => {
    // Timeline 250 (base), kernel 150: on different sides of 200.
    const on = setup({ major: [true, true, true] }, { baseSpd: 250 })
    expect(() => on.act.basic!.use()).toThrow(/Tempestuous Halt/)
    const off = setup({ major: [true, true, false] }, { baseSpd: 250 })
    off.act.basic!.use()
    expect(lastOwn(off.requests).attacker.characterConditionals!.spd200HpBuff).toBe(false)
    const plain = setup({ major: [true, true, true] })
    plain.act.basic!.use()
    expect(lastOwn(plain.requests).attacker.characterConditionals!.spd200HpBuff).toBe(true)
  })
})
