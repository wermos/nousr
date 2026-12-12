import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EnemySpec } from '../battle/enemies'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest, InjectedBuff } from '../kernel/types'
import { type AbilityKey, LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import { Castorice, makeCastorice, NEWBUD_MAX, netherwingId, SPD_MODIFIER } from './castorice'
import type { Kit } from './kit'

/**
 * Castorice's levels and major traces (kit-levels-acc3, 2026-12-12) on the fake kernel: every multiple below the maximum level (worked
 * from data/levels/1407.json, not from the kit), the two buffs injected for Fribbels' maximum-level values, and what each locked major
 * trace switches off. The real kernel's agreement with Fribbels' own level values: src/kernel/fribbels/levels.acc3.castorice.integration.test.ts.
 *
 * Table rows used (parameter: Lv1 / the tree's maximum): Basic ATK 140701 p0 0.25 / 0.5 (Lv3 0.35); Skill 140702 p1 0.25 / 0.5, p2 0.15 /
 * 0.3; Boneclaw 140709 p1 0.15 / 0.3, p2 0.25 / 0.5; Ultimate 140703 p3 (RES) 0.1 / 0.2; Talent 140704 p1 0.1 / 0.2; Claw 1140701 p0
 * 0.2 / 0.4; Breath 1140702 p1..p3 0.12, 0.14, 0.17 / 0.24, 0.28, 0.34; Wings Sweep 1140706 p0 0.2 / 0.4, p2 0.03 / 0.06, p3 400 / 800.
 */

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const NW = netherwingId('cas')
const CAS_HP = 10_000
const ALLY_HP = 5000

/** Per 100% of the multiple: Basic 1,000; Skill hit 0 1,000 and hit 1 1,500; Breath and Claw 2,000; Wings Sweep 3,000. */
function makeKernel(requests: DamageRequest[], ohb = 0): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      if (request.attacker.characterId !== '1407') return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] })
      const on = request.attacker.characterConditionals?.memospriteActive === true
      return fakeResult(
        {
          BASIC: [{ damage: 1000, scaling: 1 }],
          SKILL: on ? [{ damage: 1000, scaling: 1 }, { damage: 1500, scaling: 1 }] : [{ damage: 1000, scaling: 1 }],
          MEMO_SKILL: [{ damage: 2000, scaling: 1 }],
          MEMO_TALENT: [{ damage: 3000, scaling: 1 }],
        },
        { ATK: 0, DEF: 0, HP: CAS_HP, SPD: 90, CR: 0, CD: 0, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: ohb },
      )
    },
  }
}

const Ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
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

interface Levels { abilities?: Partial<Record<AbilityKey, number>>, major?: boolean[] }

function casSetup(kit: Kit, eidolon: number, levels?: Levels): MemberSetup {
  let view: LevelView | undefined
  if (levels !== undefined) {
    const table = loadLevelTable('1407', 0)!
    const l = maxLevels(table, eidolon)
    Object.assign(l.abilities, levels.abilities ?? {})
    if (levels.major) l.majorTraces = levels.major
    view = new LevelView(table, l, eidolon)
  }
  return {
    key: 'cas',
    kit,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: CAS_HP, def: 1000, baseSpd: 90 },
    kernel: { unit: { characterId: '1407', lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
    ...(view !== undefined && { levels: view }),
  }
}
const allySetup = (key: string, baseSpd: number): MemberSetup => ({
  key,
  kit: Ally,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: ALLY_HP, def: 1000, baseSpd },
  kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

interface Options { levels?: Levels, kit?: Kit, ohb?: number, cycles?: number, stage?: BattleSetup['stage'], policy?: Rule[] }

function setup(eidolon = 0, options: Options = {}) {
  const requests: DamageRequest[] = []
  const members = [casSetup(options.kit ?? Castorice, eidolon, options.levels), allySetup('a', 80), allySetup('b', 70)]
  const battle = new Battle({
    members,
    policy: options.policy ?? members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: options.cycles ?? 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(requests, options.ohb ?? 0),
    ...(options.stage !== undefined && { stage: options.stage }),
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  for (const m of battle.members) m.instance.onBattleStart?.({ techniques: false })
  const cas = battle.member('cas').instance
  const q = (name: string) => cas.quantities![name]!()
  return { battle, requests, dealt, actions, q }
}
type Setup = ReturnType<typeof setup>
const use = (t: Setup, who: string, action: string) => t.battle.member(who).instance.actions[action]!.use()
const total = (t: Setup, ability: string) => t.dealt.filter((d) => d.ability === ability).reduce((a, d) => a + d.damage, 0)
const hp = (t: Setup, id: string) => t.battle.party.get(id).hp

/** Newbud to the maximum by letting an ally lose HP (no Netherwing on the field). */
function fillNewbud(t: Setup) {
  t.battle.party.setStats('a', { maxHp: NEWBUD_MAX + ALLY_HP })
  t.battle.party.heal('a', NEWBUD_MAX, 'b')
  t.battle.party.consumeHp('a', NEWBUD_MAX, 'a')
  t.battle.party.setStats('a', { maxHp: ALLY_HP })
  use(t, 'b', 'basic')
}
const summoned = (eidolon = 0, options: Options = {}) => {
  const t = setup(eidolon, options)
  fillNewbud(t)
  use(t, 'cas', 'ultimate')
  return t
}
const level = (buffs: InjectedBuff[] | undefined) => (buffs ?? []).filter((b) => b.label?.endsWith('(level)')).map((b) => ({ stat: b.stat, value: b.value, target: b.target }))

describe('Castorice (1407) multiples below the maximum level', () => {
  it('Basic ATK 3 of 6 (the account): 35% of her Max HP, 0.35 / 0.5 = 0.7 of the maximum (140701 parameter 0); 6 of 6 unchanged', () => {
    const low = setup(0, { levels: { abilities: { basic: 3 } } })
    use(low, 'cas', 'basic')
    expect(total(low, 'BASIC')).toBeCloseTo(1000 * 0.35, 9)
    const max = setup(0, { levels: { abilities: { basic: 6 } } })
    use(max, 'cas', 'basic')
    expect(total(max, 'BASIC')).toBeCloseTo(1000 * 0.5, 9)
  })

  it('Skill 1 of 10: 25% on the target and 15% on each neighbour (140702 parameters 1 / 2), half the maximum', () => {
    const t = setup(0, { levels: { abilities: { skill: 1 } } })
    use(t, 'cas', 'skill')
    expect(total(t, 'SKILL')).toBeCloseTo(1000 * (0.25 + 2 * 0.15), 9)
  })

  it('Skill 1 of 10 is Boneclaw\'s level too: 15% from her and 25% from Netherwing on all enemies (140709 parameters 1 / 2)', () => {
    const t = summoned(0, { levels: { abilities: { skill: 1 } } })
    t.dealt.length = 0
    use(t, 'cas', 'skill')
    expect(total(t, 'SKILL')).toBeCloseTo(3 * (1000 * 0.15 + 1500 * 0.25), 9)
  })

  it('Memosprite Skill 1 of 6: Breath 12%, 14%, 17%, 17% (1140702 parameters 1-3)', () => {
    const t = summoned(0, { levels: { abilities: { memo_skill: 1 } } })
    t.dealt.length = 0
    t.battle.run()
    const breaths = t.dealt.filter((d) => d.ability === 'MEMO_SKILL' && d.enemy === t.battle.enemies.ids[0])
    expect(breaths.map((d) => d.damage / 2000)).toEqual([0.12, 0.14, 0.17, 0.17].map((x) => expect.closeTo(x, 9)))
  })

  it('Memosprite Skill 1 of 6: Claw Splits the Veil 20% (1140701 parameter 0)', () => {
    const t = summoned(0, { levels: { abilities: { memo_skill: 1 } }, kit: makeCastorice({ finishOnTurn: 2 }) })
    t.battle.party.consumeHp(NW, 0.8 * NEWBUD_MAX, 'cas')
    t.battle.run()
    const claw = t.dealt.find((d) => d.ability === 'MEMO_SKILL' && d.enemy === t.battle.enemies.ids[0])!
    expect(claw.damage).toBeCloseTo(2000 * 0.2, 9)
  })

  it('Memosprite Talent 1 of 6: Wings Sweep 6 x 20% and its heal 3% of her Max HP + 400 (1140706 parameters 0, 2, 3)', () => {
    const t = summoned(0, { levels: { abilities: { memo_talent: 1 } }, ohb: 0.1 })
    t.battle.party.setStats('a', { maxHp: 100_000 })
    const heals: number[] = []
    t.battle.timeline.bus.on('healed', (h) => { if (h.source === 'cas') heals.push(h.amount) })
    t.dealt.length = 0
    t.battle.run()
    const sweep = t.dealt.filter((d) => d.ability === 'MEMO_TALENT' && d.enemy === t.battle.enemies.ids[0])
    expect(sweep).toHaveLength(1)
    // 6 bounces split over 3 enemies: 2 x 20% each, 3,000 per 100%.
    expect(sweep[0]!.damage).toBeCloseTo(3000 * 0.2 * 2, 9)
    expect(heals).toContainEqual(expect.closeTo((0.03 * CAS_HP + 400) * 1.1, 6))
  })
})

describe('Castorice (1407) injected buffs below the maximum level (K15a)', () => {
  it('Ultimate 1 of 10: the Territory\'s RES PEN 10% - 20% = -10% (140703 parameter 3) on her price and a teammate\'s, only while Netherwing is out', () => {
    const t = setup(0, { levels: { abilities: { ult: 1 } } })
    use(t, 'cas', 'basic')
    expect(level(t.requests.at(-1)!.injectedBuffs)).toEqual([])
    fillNewbud(t)
    use(t, 'cas', 'ultimate')
    use(t, 'a', 'basic')
    const teammate = t.requests.at(-1)!
    expect(teammate.attacker.characterId).toBe('ally')
    expect(level(teammate.injectedBuffs)).toEqual([{ stat: 'RES_PEN', value: expect.closeTo(-0.1, 12), target: 'team' }])
    use(t, 'cas', 'basic')
    expect(level(t.requests.at(-1)!.injectedBuffs)).toContainEqual({ stat: 'RES_PEN', value: expect.closeTo(-0.1, 12), target: 'team' })
  })

  it('at the maximum nothing is injected', () => {
    const t = summoned(0, { levels: { abilities: {} } })
    use(t, 'a', 'basic')
    use(t, 'cas', 'skill')
    for (const r of t.requests) expect(level(r.injectedBuffs)).toEqual([])
  })

  it('Talent 1 of 10: 10% - 20% = -10% DMG per stack (140704 parameter 1), on her and Netherwing, times the stacks', () => {
    const t = setup(0, { levels: { abilities: { talent: 1 } } })
    use(t, 'cas', 'skill')
    const r = t.requests.at(-1)!
    expect(r.attacker.characterConditionals!.talentDmgStacks).toBe(3)
    expect(level(r.injectedBuffs)).toEqual([{ stat: 'DMG_PERCENT', value: expect.closeTo(-0.3, 12), target: 'selfAndMemosprite' }])
  })

  it('Talent 8 of 10 at E0: 17.5% - 20% = -2.5% per stack', () => {
    const t = setup(0, { levels: { abilities: { talent: 8 } } })
    use(t, 'cas', 'skill')
    expect(level(t.requests.at(-1)!.injectedBuffs)).toEqual([{ stat: 'DMG_PERCENT', value: expect.closeTo(-0.075, 12), target: 'selfAndMemosprite' }])
  })
})

describe('Castorice (1407) major traces', () => {
  it('B1 Contained Dark Tide locked: a heal gives no Newbud (and none of Netherwing\'s HP); unlocked it does', () => {
    for (const on of [true, false]) {
      const t = setup(0, { levels: { major: [on, true, true] } })
      t.battle.party.setStats('a', { maxHp: 100_000 })
      const before = t.q('newbud') as number
      t.battle.party.heal('a', 800, 'b')
      expect(t.q('newbud')).toBeCloseTo(before + (on ? 800 : 0), 9)
    }
    for (const on of [true, false]) {
      const t = summoned(0, { levels: { major: [on, true, true] } })
      t.battle.party.consumeHp(NW, 20_000, 'cas')
      const low = hp(t, NW)
      t.battle.party.setStats('a', { maxHp: 100_000 })
      t.battle.party.heal('a', 800, 'b')
      expect(hp(t, NW)).toBeCloseTo(low + (on ? 800 : 0), 9)
    }
  })

  it('B2 Inverted Torch locked: no SPD +40% and spdBuff off; unlocked both on (full HP)', () => {
    for (const on of [true, false]) {
      const t = setup(0, { levels: { major: [true, on, true] } })
      expect(t.battle.timeline.modifiers.has('cas', SPD_MODIFIER)).toBe(on)
      use(t, 'cas', 'basic')
      expect(t.requests.at(-1)!.attacker.characterConditionals!.spdBuff).toBe(on)
    }
  })

  it('B2 Inverted Torch locked: no SPD +100% for Netherwing after a Breath clears the wave', () => {
    const atk = profile.attacks[0]!
    const foe = (name: string, hpValue: number): EnemySpec => ({ profile: { ...profile, id: name, hp: hpValue, spd: 1, pattern: [atk] }, name, rank: 'minion' })
    const stage: BattleSetup['stage'] = {
      id: 'two-waves',
      targeting: 'highest-hp',
      waves: [[foe('a1', 100), foe('a2', 100), foe('a3', 100)], [foe('b1', 1e12), foe('b2', 1e12), foe('b3', 1e12)]],
    }
    for (const on of [true, false]) {
      const t = summoned(0, { levels: { major: [true, on, true] }, stage })
      let spd: number | undefined
      t.battle.timeline.bus.on('actionUsed', (a) => { if (a.actor === NW && spd === undefined) spd = t.battle.timeline.spd(NW) })
      t.battle.run()
      expect(spd).toBe(on ? 330 : 165)
    }
  })

  it('B3 Where the West Wind Dwells locked: every Breath has 0 West Wind stacks; unlocked 1, 2, 3, 4', () => {
    for (const on of [true, false]) {
      const t = summoned(0, { levels: { major: [true, true, on] } })
      const stacks: unknown[] = []
      t.battle.timeline.bus.on('damageDealt', (d) => {
        if (d.ability === 'MEMO_SKILL' && d.enemy === t.battle.enemies.ids[0]) {
          stacks.push(t.battle.member('cas').instance.attackerState(d.enemy).characterConditionals!.memoDmgStacks)
        }
      })
      t.battle.run()
      expect(stacks).toEqual(on ? [1, 2, 3, 4] : [0, 0, 0, 0])
    }
  })

  it('declares every ability and B1-B3 as followed', () => {
    expect(Castorice.levelsModelled).toEqual({ abilities: ['basic', 'skill', 'ult', 'talent', 'memo_skill', 'memo_talent'], majorTraces: [1, 2, 3] })
  })
})
