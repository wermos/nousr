import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup, StageBattleSetup } from '../battle/battle'
import type { EnemySpec } from '../battle/enemies'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { ZERO_STATS, fakeResult } from '../kernel/testing'
import type { CombatStats, DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import type { Kit } from './kit'
import { AUTO_COOLDOWN_MODIFIER, E2_SHIELD_KEY, Luocha, luochaScalings, ZONE_MODIFIER } from './luocha'

/**
 * Luocha's kit on a fake kernel. Worked numbers from the in-game text (docs/kit-text/1203.txt) with his ATK fixed at 3,000 and
 * Outgoing Healing at 20%: Skill heal (60% x 3,000 + 800) x 1.2 = 3,120 (E3: (64% x 3,000 + 890) x 1.2 = 3,372); Zone heal
 * (18% x 3,000 + 240) x 1.2 = 936; Sanctified (7% x 3,000 + 93) x 1.2 = 363.6.
 */

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

const ATK = 3000
const OHB = 0.2
const HP = 10_000

/** The fake kernel prices Luocha's heals as Fribbels does at its own level for the eidolon: (pct x ATK + flat) x (1 + OHB). */
function kernelFor(eidolon: number, requests: DamageRequest[] = []): DamageKernel {
  const s = luochaScalings(eidolon)
  const stats: CombatStats = { ...ZERO_STATS, ATK, HP, OHB }
  const heal = (pct: number, flat: number) => ({ damage: (pct * ATK + flat) * (1 + OHB), output: 'HEAL' as const })
  return {
    actionDamage: (request) => {
      requests.push(request)
      if (request.attacker.characterId !== '1203') return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], SKILL: [{ damage: 1000, scaling: 1 }] }, stats)
      return fakeResult(
        {
          BASIC: [{ damage: 1000 * s.basic, scaling: s.basic }],
          ULT: [{ damage: 1000 * s.ult, scaling: s.ult }],
          SKILL_HEAL: [heal(s.skillHeal.pct, s.skillHeal.flat)],
          TALENT_HEAL: [heal(s.zoneHeal.pct, s.zoneHeal.flat)],
        },
        stats,
      )
    },
  }
}

/** An ally: Basic ATK hits the enemy; Skill does not attack (a buff); 'hurt' spends 6,000 HP inside an action. */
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
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () =>
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }),
          ),
      },
      skill: { kind: 'skill', canUse: () => true, use: () => battle.performAction(self.key, 'skill', 'skill', () => undefined) },
      hurt: {
        kind: 'skill',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'hurt', 'skill', () => void battle.party.consumeHp(self.key, 6000)),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

interface Options {
  eidolon?: number
  technique?: boolean
  levels?: Partial<MemberLevels['abilities']>
  majorTraces?: boolean[]
  lcSpd?: number
  /** Every member's Max HP (default 10,000). */
  hp?: number
  enemyCount?: number
  stage?: StageBattleSetup
}

function setup(o: Options = {}) {
  const eidolon = o.eidolon ?? 0
  const requests: DamageRequest[] = []
  const table = loadLevelTable('1203', 0)!
  const full = maxLevels(table, eidolon)
  const levels =
    o.levels !== undefined || o.majorTraces !== undefined
      ? new LevelView(table, { ...full, abilities: { ...full.abilities, ...o.levels }, majorTraces: o.majorTraces ?? full.majorTraces, source: 'scenario' }, eidolon)
      : undefined
  const member = (key: string, kit: Kit, characterId: string, baseSpd: number): MemberSetup => ({
    key,
    kit,
    eidolon: kit === Luocha ? eidolon : 0,
    affinitiveEidolon: false,
    ...(kit === Luocha && levels !== undefined && { levels }),
    ...(kit === Luocha && o.technique !== undefined && { technique: o.technique }),
    stats: { maxHp: o.hp ?? HP, def: 1000, baseSpd },
    kernel: { unit: { characterId, lightConeId: 'none', eidolon: kit === Luocha ? eidolon : 0, superimposition: 1 }, build: noBuild },
  })
  const battle = new Battle({
    members: [member('lc', Luocha, '1203', o.lcSpd ?? 100), member('a', dummy, 'dummy', 90), member('b', dummy, 'dummy', 80)],
    policy: [{ unit: 'lc', use: 'basic', when: [] }, { unit: 'a', use: 'basic', when: [] }, { unit: 'b', use: 'basic', when: [] }],
    profile,
    enemyCount: o.enemyCount ?? 1,
    ...(o.stage !== undefined && { stage: o.stage }),
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: kernelFor(eidolon, requests),
  })
  const healed: EngineEvents['healed'][] = []
  const dealt: EngineEvents['damageDealt'][] = []
  const log: string[] = []
  battle.timeline.bus.on('healed', (e) => {
    healed.push(e)
    log.push(`heal:${e.unit}`)
  })
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  battle.timeline.bus.on('actionUsed', (a) => log.push(`${a.actor}:${a.action}`))
  const act = battle.member('lc').instance.actions
  const ally = (key: string) => battle.member(key).instance.actions
  const q = (name: string) => battle.member('lc').instance.quantities![name]!()
  const zone = () => battle.timeline.modifiers.has('lc', ZONE_MODIFIER)
  /** Steps the timeline (empty turns) until Luocha has started `n` more turns; `during` runs inside each of his turns. */
  const luochaTurns = (n: number, during?: () => void) => {
    let seen = 0
    while (seen < n) {
      battle.timeline.step((turn) => {
        if (turn.unit !== 'lc') return
        seen += 1
        during?.()
      })
    }
  }
  return { battle, requests, healed, dealt, log, act, ally, q, zone, luochaTurns }
}

const amounts = (healed: EngineEvents['healed'][], unit: string) => healed.filter((h) => h.unit === unit).map((h) => h.amount + h.overheal)
const hurt = (battle: Battle, unit: string, amount: number) => battle.party.takeDamage(unit, amount, 'enemy1')

describe('Luocha: scalings from the in-game text', () => {
  it('Lv lines at E0 (Basic Lv6, Skill / Ult / Talent Lv10) and the eidolon levels (E3 Basic Lv7 and Skill Lv12, E5 Ult / Talent Lv12)', () => {
    expect(luochaScalings(0)).toEqual({ basic: 1.0, skillHeal: { pct: 0.6, flat: 800 }, ult: 2.0, zoneHeal: { pct: 0.18, flat: 240 } })
    expect(luochaScalings(3)).toEqual({ basic: 1.1, skillHeal: { pct: 0.64, flat: 890 }, ult: 2.0, zoneHeal: { pct: 0.18, flat: 240 } })
    expect(luochaScalings(5)).toEqual({ basic: 1.1, skillHeal: { pct: 0.64, flat: 890 }, ult: 2.16, zoneHeal: { pct: 0.192, flat: 267 } })
  })

  it('refuses E4 and above; E3 runs', () => {
    expect(() => setup({ eidolon: 4 })).toThrow(/NOT MODELLED: Luocha E4/)
    expect(() => setup({ eidolon: 6 })).toThrow(/NOT MODELLED: Luocha E6/)
    expect(() => setup({ eidolon: 3 })).not.toThrow()
  })
})

describe('Luocha: Basic ATK, Skill, Ultimate', () => {
  it('Basic ATK: +1 Skill Point, +20 energy, 100% (110% at E3) of BASIC hit 0, toughness 30', () => {
    for (const [eidolon, scaling] of [[0, 1.0], [3, 1.1]] as const) {
      const { battle, act, dealt } = setup({ eidolon })
      act.basic!.use()
      expect(battle.skillPoints).toBe(4)
      expect(battle.party.get('lc').energy).toBeCloseTo(20, 9)
      expect(dealt).toHaveLength(1)
      expect(dealt[0]!.ability).toBe('BASIC')
      expect(dealt[0]!.scaling).toBeCloseTo(scaling, 12)
    }
  })

  it('Skill on a target: -1 Skill Point, +30 energy, heals it (60% ATK + 800) x 1.2 = 3,120, one Abyss Flower', () => {
    const { battle, act, healed, q } = setup()
    hurt(battle, 'b', 4000)
    act.skill!.use('b')
    expect(battle.skillPoints).toBe(2)
    expect(battle.party.get('lc').energy).toBeCloseTo(30, 9)
    expect(amounts(healed, 'b')).toEqual([expect.closeTo(3120, 6)])
    // 6,000 + 3,120: not over the Max HP.
    expect(battle.party.get('b').hp).toBeCloseTo(9120, 9)
    expect(q('abyss_flower')).toBe(1)
  })

  it('Skill at E3: (64% ATK + 890) x 1.2 = 3,372', () => {
    const { battle, act, healed } = setup({ eidolon: 3 })
    hurt(battle, 'a', 4000)
    act.skill!.use('a')
    expect(amounts(healed, 'a')).toEqual([expect.closeTo(3372, 6)])
  })

  it('Skill without a target heals the ally with the lowest HP ratio (first by position on a tie); a downed target is an error', () => {
    const { battle, act, healed } = setup()
    hurt(battle, 'a', 3000)
    hurt(battle, 'b', 4000)
    act.skill!.use()
    expect(healed.map((h) => h.unit)).toEqual(['b'])
    // A tie (a 7,000 - 1,000 and b 9,120 - 3,120: both at 60%): the first by position.
    hurt(battle, 'a', 1000)
    hurt(battle, 'b', 3120)
    expect(battle.party.get('a').hp).toBeCloseTo(battle.party.get('b').hp, 6)
    healed.length = 0
    act.skill!.use()
    expect(healed.map((h) => h.unit)).toEqual(['a'])
    battle.party.knockDown('a')
    expect(() => act.skill!.use('a')).toThrow(/downed/)
    expect(() => act.skill!.use('nobody')).toThrow(/not an ally/)
  })

  it('Ultimate: costs 100, +5 energy after, 200% of ULT hit 0 on every enemy, toughness 60, one Abyss Flower', () => {
    const { battle, act, dealt, q } = setup()
    battle.party.setEnergy('lc', 100)
    expect(act.ultimate!.canUse()).toBe(true)
    act.ultimate!.use()
    expect(battle.party.get('lc').energy).toBeCloseTo(5, 9)
    expect(dealt.map((d) => [d.ability, d.scaling])).toEqual([['ULT', 2.0]])
    expect(q('abyss_flower')).toBe(1)
    battle.party.setEnergy('lc', 99.9)
    expect(act.ultimate!.canUse()).toBe(false)
  })

  it('Skill needs a Skill Point', () => {
    const { battle, act } = setup()
    expect(act.skill!.canUse()).toBe(true)
    battle.spendSkillPoints(3)
    expect(act.skill!.canUse()).toBe(false)
  })
})

describe('Luocha: Abyss Flower and the Zone', () => {
  it('the second flower deploys the Zone after the action (not inside it): the Ultimate that completes it is not healed by it', () => {
    const { battle, act, healed, q, zone } = setup()
    act.skill!.use('a')
    expect(q('abyss_flower')).toBe(1)
    expect(zone()).toBe(false)
    healed.length = 0
    let zoneDuringUlt: boolean | undefined
    battle.timeline.bus.on('damageDealt', () => {
      zoneDuringUlt = zone()
    })
    battle.party.setEnergy('lc', 100)
    act.ultimate!.use()
    expect(zoneDuringUlt).toBe(false)
    expect(zone()).toBe(true)
    expect(q('abyss_flower')).toBe(0)
    expect(healed).toEqual([])
  })

  it('while the Zone is up: each ally attack heals the attacker 936, Sanctified heals every other ally 363.6; no flowers are gained', () => {
    const { battle, act, ally, healed, q } = setup()
    act.skill!.use('a')
    act.skill!.use('a')
    expect(q('zone')).toBe(true)
    for (const key of ['lc', 'a', 'b']) hurt(battle, key, 2000)
    healed.length = 0
    ally('a').basic!.use()
    expect(amounts(healed, 'a')).toEqual([expect.closeTo(936, 6)])
    expect(amounts(healed, 'lc')).toEqual([expect.closeTo(363.6, 6)])
    expect(amounts(healed, 'b')).toEqual([expect.closeTo(363.6, 6)])
    // An action that hits no enemy heals nobody.
    healed.length = 0
    ally('a').skill!.use()
    expect(healed).toEqual([])
    // His own attack heals himself (HealHPSelf), Sanctified the others.
    act.basic!.use()
    expect(amounts(healed, 'lc')).toEqual([expect.closeTo(936, 6)])
    // No flower while the Zone is up (Skill and Ultimate).
    act.skill!.use('a')
    battle.party.setEnergy('lc', 100)
    act.ultimate!.use()
    expect(q('abyss_flower')).toBe(0)
  })

  it('B2 locked: the attacker is healed, nobody else', () => {
    const { battle, ally, healed, act } = setup({ majorTraces: [true, false, true] })
    act.skill!.use('a')
    act.skill!.use('a')
    expect(battle.timeline.modifiers.has('lc', ZONE_MODIFIER)).toBe(true)
    for (const key of ['lc', 'a', 'b']) hurt(battle, key, 2000)
    healed.length = 0
    ally('a').basic!.use()
    expect(healed.map((h) => h.unit)).toEqual(['a'])
  })

  it('lasts 2 of his turns, counted at their end; a Zone deployed inside his turn does not count that turn', () => {
    const { battle, act, zone, luochaTurns, q } = setup({ lcSpd: 300 })
    act.skill!.use('a')
    // Second flower inside his first turn: the Zone comes up at the end of that action and that turn is not counted.
    luochaTurns(1, () => act.skill!.use('a'))
    expect(zone()).toBe(true)
    expect(q('zone_turns_left')).toBe(2)
    luochaTurns(1)
    expect(zone()).toBe(true)
    expect(q('zone_turns_left')).toBe(1)
    // Still up during his 2nd turn (counted at its end, not its start).
    let during: boolean | undefined
    luochaTurns(1, () => {
      during = zone()
    })
    expect(during).toBe(true)
    expect(zone()).toBe(false)
    expect(battle.timeline.modifiers.get('lc', ZONE_MODIFIER)).toBeUndefined()
  })

  it('the Technique deploys it at battle entry (before any turn) for his first 2 turns; without it there is none', () => {
    const seen = (technique: boolean) => {
      // Enemy hits must not take an ally to 50% (that would add flowers): huge Max HP.
      const { battle, zone } = setup({ technique, lcSpd: 300, hp: 1e12 })
      const states: string[] = []
      battle.timeline.bus.on('battleStart', () => states.push(`start:${zone()}`))
      battle.timeline.bus.on('turnStart', (t) => {
        if (t.unit === 'lc' && states.length < 4) states.push(`lc:${zone()}`)
      })
      battle.run()
      return states
    }
    expect(seen(true)).toEqual(['start:true', 'lc:true', 'lc:true', 'lc:false'])
    expect(seen(false)).toEqual(['start:false', 'lc:false', 'lc:false', 'lc:false'])
  })

  it('is dispelled when he is knocked down, and his flowers go with him', () => {
    const { battle, act, zone, q } = setup()
    act.skill!.use('a')
    act.skill!.use('a')
    expect(zone()).toBe(true)
    battle.party.knockDown('lc')
    expect(zone()).toBe(false)
    expect(q('abyss_flower')).toBe(0)
  })

  it('E1: Fribbels\' fieldActive follows the Zone, as attacker and as teammate', () => {
    const { act, ally, requests } = setup({ eidolon: 1 })
    const field = (attacker: string) => {
      const r = requests.filter((x) => x.attacker.characterId === attacker).at(-1)!
      const lc = attacker === '1203' ? r.attacker : r.teammates.find((t) => t.characterId === '1203')!
      return lc.characterConditionals?.fieldActive
    }
    ally('a').basic!.use()
    expect(field('dummy')).toBe(false)
    act.skill!.use('a')
    act.skill!.use('a')
    ally('a').basic!.use()
    expect(field('dummy')).toBe(true)
    act.basic!.use()
    expect(field('1203')).toBe(true)
  })
})

describe('Luocha: the automatic Skill', () => {
  it('an ally falling to 50% or less is healed at once (outside a turn): 3,120, +30 energy, a flower, no Skill Point, cooldown on', () => {
    const { battle, healed, log, q } = setup()
    hurt(battle, 'a', 4999)
    expect(healed).toEqual([])
    hurt(battle, 'a', 1)
    expect(amounts(healed, 'a')).toEqual([expect.closeTo(3120, 6)])
    expect(log).toContain('lc:auto_skill')
    expect(battle.skillPoints).toBe(3)
    expect(battle.party.get('lc').energy).toBeCloseTo(30, 9)
    expect(q('abyss_flower')).toBe(1)
    expect(q('auto_skill_ready')).toBe(false)
    expect(battle.timeline.modifiers.has('lc', AUTO_COOLDOWN_MODIFIER)).toBe(true)
  })

  it('departed (Phainon\'s transformation): an HP loss to 50% does not fire it, no cooldown; back on the field the next HP loss does (DEP-1)', () => {
    const { battle, healed, log, q } = setup()
    battle.setDeparted('lc', true)
    hurt(battle, 'a', 5000)
    expect(healed).toEqual([])
    expect(log).not.toContain('lc:auto_skill')
    expect(q('auto_skill_ready')).toBe(true)
    // Dropped, not queued: coming back does not fire it by itself.
    battle.setDeparted('lc', false)
    expect(log).not.toContain('lc:auto_skill')
    hurt(battle, 'a', 1)
    expect(log).toContain('lc:auto_skill')
    expect(amounts(healed, 'a')).toEqual([expect.closeTo(3120, 6)])
  })

  it('heals the ally with the lowest HP ratio, not the one that lost HP', () => {
    const { battle, healed } = setup()
    // b at 45% first would trigger; block with the cooldown, then move it.
    battle.timeline.modifiers.apply({ id: AUTO_COOLDOWN_MODIFIER, target: 'lc', source: 'lc' })
    hurt(battle, 'b', 5500)
    battle.timeline.modifiers.remove('lc', AUTO_COOLDOWN_MODIFIER)
    hurt(battle, 'a', 5000)
    expect(healed.map((h) => h.unit)).toEqual(['b'])
  })

  it('runs after the action in progress, not inside it', () => {
    const { battle, ally, log } = setup()
    ally('a').hurt!.use()
    // The heal is inside his action, which comes after a's action has fully resolved.
    expect(log).toEqual(['a:hurt', 'heal:a', 'lc:auto_skill'])
    expect(battle.party.get('a').hp).toBeCloseTo(4000 + 3120, 6)
  })

  it('the cooldown ends at the start of his 2nd turn after the trigger; then an enemy losing HP is enough to fire it (LU-2)', () => {
    const { battle, healed, luochaTurns, q, ally } = setup({ lcSpd: 300 })
    hurt(battle, 'a', 6000)
    expect(healed).toHaveLength(1)
    hurt(battle, 'a', 6000)
    expect(battle.party.get('a').hp).toBeCloseTo(1120, 6)
    let readyAtStart: boolean[] = []
    luochaTurns(1, () => readyAtStart.push(q('auto_skill_ready') as boolean))
    luochaTurns(1, () => readyAtStart.push(q('auto_skill_ready') as boolean))
    expect(readyAtStart).toEqual([false, true])
    // No ally lost HP since: nothing yet.
    expect(healed).toHaveLength(1)
    readyAtStart = []
    // An ally's hit on the enemy (an HP change of a unit) checks again: a is still at 11.2%.
    ally('b').basic!.use()
    expect(amounts(healed, 'a')).toEqual([expect.closeTo(3120, 6), expect.closeTo(3120, 6)])
  })

  it('does not fire while he is Imprisoned (the Monte Carlo\'s ally Crowd Control); the Zone waits too', () => {
    const { battle, act, healed, zone } = setup()
    act.skill!.use('b')
    ;(battle as unknown as { imprisonedAllies: Set<string> }).imprisonedAllies.add('lc')
    expect(battle.isImprisoned('lc')).toBe(true)
    hurt(battle, 'a', 6000)
    expect(healed.filter((h) => h.unit === 'a')).toEqual([])
    expect(zone()).toBe(false)
  })

  it('does not fire above 50%, nor while he is knocked down', () => {
    const { battle, healed } = setup()
    hurt(battle, 'a', 4999)
    expect(healed).toEqual([])
    battle.party.knockDown('lc')
    hurt(battle, 'b', 9000)
    expect(healed).toEqual([])
  })

  it('a flower from the automatic Skill can complete the Zone, which then comes up right after it', () => {
    const { battle, act, zone } = setup()
    act.skill!.use('b')
    hurt(battle, 'a', 6000)
    expect(zone()).toBe(true)
  })
})

describe('Luocha: E2', () => {
  it('a target under 50% gets the heal with +30% Outgoing Healing: 2,600 x 1.5 = 3,900; at 50% or more a Shield of 18% ATK + 240 = 780 for 2 of its turns', () => {
    const { battle, act, healed } = setup({ eidolon: 2 })
    battle.timeline.modifiers.apply({ id: AUTO_COOLDOWN_MODIFIER, target: 'lc', source: 'lc' })
    hurt(battle, 'a', 6000)
    act.skill!.use('a')
    expect(amounts(healed, 'a')).toEqual([expect.closeTo(2600 * 1.5, 6)])
    expect(battle.party.shieldOf('a', E2_SHIELD_KEY)).toBe(0)
    act.skill!.use('b')
    expect(amounts(healed, 'b')).toEqual([expect.closeTo(3120, 6)])
    expect(battle.party.shieldOf('b', E2_SHIELD_KEY)).toBeCloseTo(780, 9)
    expect(battle.timeline.modifiers.get('b', E2_SHIELD_KEY)?.turnsLeft).toBe(2)
    battle.timeline.modifiers.remove('b', E2_SHIELD_KEY)
    expect(battle.party.shieldOf('b', E2_SHIELD_KEY)).toBe(0)
  })

  it('the threshold is strict (`ByCompareHPRatio Less 0.5`): at exactly 50% HP a Shield, no heal boost; at 49.99% the boost (framework review LU #21)', () => {
    const { battle, act, healed } = setup({ eidolon: 2 })
    battle.timeline.modifiers.apply({ id: AUTO_COOLDOWN_MODIFIER, target: 'lc', source: 'lc' })
    hurt(battle, 'a', HP / 2)
    act.skill!.use('a')
    expect(amounts(healed, 'a')).toEqual([expect.closeTo(3120, 6)])
    expect(battle.party.shieldOf('a', E2_SHIELD_KEY)).toBeCloseTo(780, 9)
    hurt(battle, 'b', HP / 2 + 1)
    act.skill!.use('b')
    expect(amounts(healed, 'b')).toEqual([expect.closeTo(2600 * 1.5, 6)])
    expect(battle.party.shieldOf('b', E2_SHIELD_KEY)).toBe(0)
  })

  it('below E2 neither', () => {
    const { battle, act, healed } = setup({ eidolon: 1 })
    battle.timeline.modifiers.apply({ id: AUTO_COOLDOWN_MODIFIER, target: 'lc', source: 'lc' })
    hurt(battle, 'a', 6000)
    act.skill!.use('a')
    act.skill!.use('b')
    expect(amounts(healed, 'a')).toEqual([expect.closeTo(3120, 6)])
    expect(battle.party.shield('b')).toBe(0)
  })
})

describe('Luocha: crowds, enemy turns and waves (X8)', () => {
  it('toughness: Basic ATK 30 on its target, Ultimate 60 on every enemy', () => {
    const { battle, act } = setup({ enemyCount: 3 })
    const enemies = ['enemy1', 'enemy2', 'enemy3']
    const bars = () => enemies.map((x) => battle.enemies.toughness(x))
    const start = bars()
    act.basic!.use()
    const afterBasic = bars()
    expect(start.map((t, i) => t - afterBasic[i]!).sort((x, y) => y - x)).toEqual([30, 0, 0])
    battle.party.setEnergy('lc', 100)
    act.ultimate!.use()
    expect(afterBasic.map((t, i) => t - bars()[i]!)).toEqual([60, 60, 60])
  })

  it('Ultimate hits every enemy on 3 and 5 enemies; Basic ATK one', () => {
    for (const enemyCount of [3, 5]) {
      const { battle, act, dealt } = setup({ enemyCount })
      battle.party.setEnergy('lc', 100)
      act.ultimate!.use()
      const ult = dealt.filter((d) => d.ability === 'ULT')
      expect(ult).toHaveLength(enemyCount)
      expect(new Set(ult.map((d) => d.enemy)).size).toBe(enemyCount)
      dealt.length = 0
      act.basic!.use()
      expect(dealt).toHaveLength(1)
    }
  })

  it('an ally dropped to 50% inside an enemy attack is healed after that attack is done, not inside it', () => {
    // Huge Max HP: the enemy's own hits move nobody's ratio; the test takes 60% of a's HP inside the first enemy attack.
    const { battle, log } = setup({ hp: 1e12 })
    let fired = false
    battle.timeline.bus.on('enemyAttack', () => {
      log.push('enemy:attack')
      if (!fired) {
        fired = true
        hurt(battle, 'a', 0.6e12)
      }
    })
    // Before the kit's own listener (which starts the insert): the log shows the attack done, then the heal.
    battle.timeline.bus.on('enemyAttackDone', () => log.push('enemy:done'), { priority: 10 })
    // The enemy's turn end, also before the kit's: the heal comes at the attack's end, not later at the turn's.
    battle.timeline.bus.on('turnEnd', (t) => t.unit.startsWith('enemy') && log.push('enemy:turnEnd'), { priority: 10 })
    battle.run()
    const at = log.indexOf('enemy:attack')
    expect(at).toBeGreaterThan(-1)
    expect(log.slice(at, at + 5)).toEqual(['enemy:attack', 'enemy:done', 'heal:a', 'lc:auto_skill', 'enemy:turnEnd'])
  })

  it('the Zone stays up through a wave change (it lives on him); the next wave\'s attacks are healed', () => {
    const foe = (name: string, hp: number): EnemySpec => ({ profile: { ...profile, id: name, hp, spd: 1 }, name, rank: 'minion' })
    const { battle, act, ally, healed, zone } = setup({ stage: { id: 'two-waves', waves: [[foe('w1', 100)], [foe('w2', 1e9)]], targeting: 'highest-hp' } })
    const waves: number[] = []
    battle.timeline.bus.on('waveStarted', (w) => waves.push(w.wave))
    act.skill!.use('a')
    battle.party.setEnergy('lc', 100)
    act.ultimate!.use()
    expect(zone()).toBe(true)
    // The Ultimate killed wave 1 (its Zone came after it): wave 2 is up, and so is the Zone.
    expect(waves.at(-1)).toBe(2)
    expect(zone()).toBe(true)
    hurt(battle, 'b', 2000)
    healed.length = 0
    ally('b').basic!.use()
    expect(amounts(healed, 'b')).toEqual([expect.closeTo(936, 6)])
  })
})

describe('Luocha: ability levels below the maximum (account3 has Basic ATK Lv5)', () => {
  it('Basic Lv5 90%, Ultimate Lv8 180%, Skill Lv8 (56% ATK + 710) x 1.2 = 2,868, Talent Lv8 (16.8% ATK + 213) x 1.2 = 860.4', () => {
    const { battle, act, ally, dealt, healed } = setup({ levels: { basic: 5, skill: 8, ult: 8, talent: 8 } })
    act.basic!.use()
    expect(dealt.at(-1)!.scaling).toBeCloseTo(0.9, 12)
    battle.party.setEnergy('lc', 100)
    act.ultimate!.use()
    expect(dealt.at(-1)!.scaling).toBeCloseTo(1.8, 12)
    battle.timeline.modifiers.apply({ id: AUTO_COOLDOWN_MODIFIER, target: 'lc', source: 'lc' })
    hurt(battle, 'a', 5000)
    act.skill!.use('a')
    expect(amounts(healed, 'a')).toEqual([expect.closeTo((0.56 * ATK + 710) * 1.2, 6)])
    // The Ultimate's and Skill's flowers deployed the Zone.
    healed.length = 0
    ally('b').basic!.use()
    expect(amounts(healed, 'b')).toEqual([expect.closeTo((0.168 * ATK + 213) * 1.2, 6)])
  })
})

// Ally Crowd Control in the Monte Carlo's Imprisonment draw (framework review LU #4 / #18; engine: allyImprisonment.test.ts).
describe('Luocha: B1 dispel and B3 Crowd Control RES (the Monte Carlo\'s ally Crowd Control)', () => {
  /** Records `Battle.removeEnemyCrowdControl` calls into the setup's log, before the heal it precedes. */
  const spy = (battle: Battle, log: string[]) => {
    const remove = battle.removeEnemyCrowdControl.bind(battle)
    battle.removeEnemyCrowdControl = (ally) => { log.push(`dispel:${ally}`); return remove(ally) }
  }

  it('B3 Through the Valley: his Crowd Control RES 70% (PointB3 [0.7]); none with B3 locked, none on others', () => {
    expect(setup().battle.crowdControlResOf('lc')).toBeCloseTo(0.7, 12)
    expect(setup().battle.crowdControlResOf('a')).toBe(0)
    expect(setup({ majorTraces: [true, true, false] }).battle.crowdControlResOf('lc')).toBe(0)
  })

  it('B1 Cleansing Revival: the manual Skill dispels its target first, then heals; none with B1 locked', () => {
    const { battle, act, log } = setup()
    spy(battle, log)
    act.skill!.use('a')
    expect(log).toEqual(['dispel:a', 'heal:a', 'lc:skill'])
    const locked = setup({ majorTraces: [false, true, true] })
    spy(locked.battle, locked.log)
    locked.act.skill!.use('a')
    expect(locked.log).toEqual(['heal:a', 'lc:skill'])
  })

  it('B1 on the automatic Skill too (the same Skill02_Phase02)', () => {
    const { battle, log } = setup()
    spy(battle, log)
    hurt(battle, 'b', 5000)
    expect(log).toEqual(['dispel:b', 'heal:b', 'lc:auto_skill'])
  })
})

describe('in-game hits (HitPart.hitSplit, from the ability data; the Monte Carlo crit draw only)', () => {
  it('Basic ATK 0.3 / 0.3 / 0.4', () => {
    const { battle, act } = setup()
    const splits: unknown[] = []
    battle.timeline.bus.on('attackResolved', (a) => { if (a.attacker === 'lc') splits.push(a.parts.map((p) => p.hitSplit)) })
    act.basic!.use()
    expect(splits).toEqual([[[0.3, 0.3, 0.4]]])
  })
})
