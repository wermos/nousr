import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import {
  A2_MODIFIER,
  DREAM_THRESHOLD,
  Evernight,
  evernightScalings,
  eveyId,
  SKILL_MODIFIER,
  SPD_MODIFIER,
  TALENT_MODIFIER,
} from './evernight'
import type { Kit } from './kit'

// Evernight (1413) with a fake kernel. Members: 'ev' (SPD 100, Max HP 4,000, CRIT DMG 150%, no Energy Regeneration Rate, so energy is
// unscaled), 'a' (a Hunt ally) and, when asked, 'r' (a Remembrance ally, for A6's count). Enemies idle (they never act unless a test
// emits a hit). Prices per 100%: BASIC 1,000, ULT 3,000, MEMO_SKILL 500; an ally's BASIC 1,000. Every number below is the game's
// (docs/kit-text/1413.txt, data/levels/1413.json, the ability configs named in the kit's header) applied to these stats.

const EV = 'ev'
const EVEY = eveyId(EV)
const HP = 4000
const IDLE: EnemyAttack = { id: 'idle', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'enhance' }
const profile: EnemyProfile = { id: 'idle', level: 95, atk: 100, spd: 1, hp: 1e12, toughness: 600, res: 0, controlRes: 0, attacks: [IDLE], pattern: [IDLE] }
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

function makeKernel(requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const brk = { BREAK: [{ damage: 100, scaling: 1 }] }
      if (request.attacker.characterId !== '1413') return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], ...brk })
      return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], ULT: [{ damage: 3000, scaling: 1 }], MEMO_SKILL: [{ damage: 500, scaling: 1 }], ...brk })
    },
  }
}

/** An ally with a Basic ATK. */
const ally = (path: 'Hunt' | 'Remembrance'): Kit => ({
  characterId: 'ally',
  path,
  element: 'Lightning',
  maxEnergy: 100,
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
      sprite: {
        kind: 'skill',
        canUse: () => true,
        use: () => {
          if (!battle.isMemosprite('r.sprite')) battle.addMemosprite({ id: 'r.sprite', owner: self.key, name: 'sprite', maxHp: 100, baseAggro: 1, takeTurn: () => {} })
          battle.performAction('r.sprite', 'sprite', 'skill', () => {})
        },
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

interface Options {
  eidolon?: number
  techniques?: boolean
  battleStart?: boolean
  /** Add 'r', a Remembrance ally. */
  remembrance?: boolean
  enemyCount?: number
  /** In-game levels and traces (default: everything at maximum). */
  levels?: { basic?: number, ult?: number, talent?: number, memo_skill?: number, memo_talent?: number, majors?: [boolean, boolean, boolean] }
}

function setup(options: Options = {}) {
  const eidolon = options.eidolon ?? 0
  const table = loadLevelTable('1413', 0)!
  const full = maxLevels(table, eidolon, 'scenario')
  const l = options.levels
  const levels = l === undefined ? undefined : new LevelView(table, {
    ...full,
    abilities: { ...full.abilities, ...Object.fromEntries(Object.entries(l).filter(([k]) => k !== 'majors')) },
    majorTraces: l.majors ?? full.majorTraces,
  }, eidolon)
  const requests: DamageRequest[] = []
  const member = (key: string, kit: Kit, id: string): MemberSetup => ({
    key,
    kit,
    eidolon: key === EV ? eidolon : 0,
    affinitiveEidolon: false,
    ...(key === EV && levels !== undefined && { levels }),
    stats: { maxHp: key === EV ? HP : 5000, def: 1000, baseSpd: key === EV ? 100 : 10, energyRegen: 0, critDmg: 1.5 },
    kernel: { unit: { characterId: id, lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
  })
  const members = [
    member(EV, Evernight, '1413'),
    member('a', ally('Hunt'), 'ally'),
    ...(options.remembrance ? [member('r', ally('Remembrance'), 'ally')] : []),
  ]
  const arg: BattleSetup = {
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
    profile,
    enemyCount: options.enemyCount ?? 3,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: options.techniques ?? false },
    kernel: makeKernel(requests),
  }
  const battle = new Battle(arg)
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const attacks: EngineEvents['attackResolved'][] = []
  battle.timeline.bus.on('attackResolved', (a) => attacks.push(a))
  if (options.battleStart) for (const m of battle.members) m.instance.onBattleStart?.({ techniques: options.techniques ?? false })
  const self = battle.member(EV).instance
  const q = (name: string) => self.quantities![name]!()
  return { battle, requests, dealt, actions, attacks, q }
}
type Setup = ReturnType<typeof setup>
const use = (t: Setup, who: string, action: string) => t.battle.member(who).instance.actions[action]!.use()
const total = (t: Setup, ability: string) => t.dealt.filter((d) => d.ability === ability).reduce((s, d) => s + d.damage, 0)
const energy = (t: Setup) => t.battle.party.get(EV).energy
const hp = (t: Setup, unit = EV) => t.battle.party.get(unit).hp
const step = (battle: Battle) => battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
/** Steps the timeline until `unit` has taken a turn. */
function stepUntil(t: Setup, unit: string): void {
  for (let i = 0; i < 40; i++) {
    const s = step(t.battle)
    if (s.kind === 'turn' && s.unit === unit) return
  }
  throw new Error(`${unit} took no turn in 40 steps`)
}
/** The last request Evernight's kit priced, its switches and injections. */
const lastOwn = (t: Setup) => [...t.requests].reverse().find((x) => x.attacker.characterId === '1413')!
/** The last ally request: Evernight's entry there, and the request's injected buffs (only teammates' 'team' buffs reach it). */
const lastAlly = (t: Setup) => [...t.requests].reverse().find((x) => x.attacker.characterId === 'ally')!
const lastTeammate = (t: Setup) => lastAlly(t).teammates.find((m) => m.characterId === '1413')!
const inj = (r: DamageRequest) => r.injectedBuffs ?? []
const imprison = (battle: Battle, unit: string) => (battle as unknown as { imprisonedAllies: Set<string> }).imprisonedAllies.add(unit)

/** Skill (Evey summoned, 7 Memoria), Evey's turn (11), two Basic ATKs (14, then 17: the Dream is readied). */
function toDream(t: Setup) {
  use(t, EV, 'skill')
  stepUntil(t, EVEY)
  use(t, EV, 'basic')
  use(t, EV, 'basic')
}

describe('scalings', () => {
  it('E0 / E3 / E5 from the in-game Lv lines (Basic Lv6/7, Ultimate and Talent Lv10/12, Memosprite Skill Lv6/7)', () => {
    expect(evernightScalings(0)).toEqual({ basic: 0.5, ult: 2, memoBase: 0.5, memoPer4: 0.1, dreamPrimary: 0.12, dreamOther: 0.06, talentCritDmg: 0.6 })
    expect(evernightScalings(3)).toMatchObject({ basic: 0.55, ult: 2, memoBase: 0.5, talentCritDmg: 0.6 })
    expect(evernightScalings(5)).toEqual({ basic: 0.55, ult: 2.2, memoBase: 0.55, memoPer4: 0.11, dreamPrimary: 0.132, dreamOther: 0.066, talentCritDmg: 0.66 })
  })
})

describe('Basic ATK', () => {
  it('+1 Skill Point, 20 + 5 (A4) energy, 50% Max HP to one enemy (toughness 30); A2 costs 5% current HP: +2 (Talent) +1 (A4) Memoria', () => {
    const t = setup()
    const sp = t.battle.skillPoints
    use(t, EV, 'basic')
    expect(t.battle.skillPoints).toBe(sp + 1)
    expect(energy(t)).toBe(25)
    expect(total(t, 'BASIC')).toBeCloseTo(500, 9)
    expect(t.attacks.at(-1)!.parts).toEqual([{ shape: 'single', scaling: 0.5, hit: 0, toughness: 30 }])
    expect(hp(t)).toBeCloseTo(HP * 0.95, 9)
    expect(t.q('memoria')).toBe(3)
    expect(t.battle.timeline.modifiers.get(EV, TALENT_MODIFIER)!.critDmgBase).toBeCloseTo(0.6, 12)
    expect(t.battle.timeline.modifiers.get(EV, A2_MODIFIER)!.critDmgBase).toBeCloseTo(0.15, 12)
  })

  it('her own Basic: the Talent and A2 switches on (hers), no Evey: no Solitude DMG, the A6 fix removes Fribbels\' always-on 5%', () => {
    const t = setup()
    use(t, EV, 'basic')
    const r = lastOwn(t)
    expect(r.attacker.characterConditionals).toMatchObject({ talentMemoCdBuff: true, traceCritBuffs: true, memoTalentDmgBuff: false, skillMemoCdBuff: false, enhancedState: false })
    // The Talent and A2 come before the hit (OnBeforeSkillUse).
    expect(inj(r)).toEqual([{ stat: 'CRIT_DMG', value: -0.05, target: 'selfAndMemosprite', damageType: 'MEMO', label: 'Evernight A6 (Skill buff state)' }])
  })
})

describe('Skill', () => {
  it('no Skill Point; 5% (A2) then 10% of current HP; summons Evey (SPD 160, Max HP 50%, aggro 5 x 4) at the front; 2+1+2+2 = 7 Memoria; 30 + 5 energy', () => {
    const t = setup()
    const sp = t.battle.skillPoints
    use(t, EV, 'skill')
    expect(t.battle.skillPoints).toBe(sp)
    expect(hp(t)).toBeCloseTo(HP * 0.95 * 0.9, 9)
    expect(t.battle.isMemosprite(EVEY)).toBe(true)
    expect(t.battle.party.get(EVEY).maxHp).toBe(2000)
    expect(t.battle.timeline.spd(EVEY)).toBe(160)
    expect(t.battle.party.aggro(EVEY)).toBeCloseTo(20, 9)
    expect(t.battle.timeline.gauge(EVEY)).toBe(0)
    expect(t.q('memoria')).toBe(7)
    expect(energy(t)).toBe(35)
    expect(t.q('skill_buff')).toBe(true)
    expect(t.q('skill_buff_turns')).toBe(2)
    // The summon came after her costs: the Talent and A2 buffs are on her only.
    expect(t.battle.timeline.modifiers.has(EVEY, TALENT_MODIFIER)).toBe(false)
  })

  it('with Evey on the field: heals it 50% of its Max HP; the Skill buff ticks down at the start of her turns (2 turns)', () => {
    const t = setup()
    use(t, EV, 'skill')
    t.battle.party.takeDamage(EVEY, 1500, 'enemy1')
    use(t, EV, 'skill')
    expect(hp(t, EVEY)).toBeCloseTo(500 + 1000, 9)
    stepUntil(t, EV)
    expect(t.q('skill_buff_turns')).toBe(1)
    stepUntil(t, EV)
    expect(t.q('skill_buff')).toBe(false)
  })

  it('the count goes down as her turn starts: 1 left during her next action, gone during the one after', () => {
    const t = setup()
    use(t, EV, 'skill')
    const seen: (number | boolean)[] = []
    t.battle.timeline.bus.on('actionStarted', (a) => { if (a.actor === EV) seen.push(t.q('skill_buff') ? t.q('skill_buff_turns') : false) })
    stepUntil(t, EV)
    stepUntil(t, EV)
    expect(seen).toEqual([1, false])
  })
})

describe('Evey', () => {
  it('memosprite skill: Evey pays 5% (A2: +2), A4 +1, then 50% + 10% x floor(10 / 4) = 70% of its Max HP (toughness 30); +1 after; +20 +5 energy', () => {
    const t = setup()
    use(t, EV, 'skill')
    const e0 = energy(t)
    stepUntil(t, EVEY)
    expect(hp(t, EVEY)).toBeCloseTo(2000 * 0.95, 9)
    expect(total(t, 'MEMO_SKILL')).toBeCloseTo(500 * 0.7, 9)
    expect(t.attacks.at(-1)!.parts).toEqual([{ shape: 'single', scaling: 0.7, hit: 0, toughness: 30, hitSplit: [0.1, 0.1, 0.1, 0.1, 0.1, 0.5] }])
    expect(t.q('memoria')).toBe(11)
    expect(energy(t) - e0).toBe(25)
    // Its own hit: its own Talent and A2 buffs (both units got them from its cost).
    expect(lastOwn(t).attacker.characterConditionals).toMatchObject({ talentMemoCdBuff: true, traceCritBuffs: true, memoTalentDmgBuff: true, skillMemoCdBuff: true, memoriaStacks: 10 })
    expect(t.battle.timeline.modifiers.has(EVEY, TALENT_MODIFIER)).toBe(true)
  })

  it(`at ${DREAM_THRESHOLD} Memoria Evey goes to the front and its next action is the Dream`, () => {
    const t = setup()
    use(t, EV, 'skill')
    stepUntil(t, EVEY)
    use(t, EV, 'basic')
    expect(t.q('memoria')).toBe(14)
    expect(t.q('dream_ready')).toBe(false)
    expect(t.battle.timeline.gauge(EVEY)).toBeGreaterThan(0)
    use(t, EV, 'basic')
    expect(t.q('memoria')).toBe(17)
    expect(t.q('dream_ready')).toBe(true)
    expect(t.battle.timeline.gauge(EVEY)).toBe(0)
  })

  it(`landing on exactly ${DREAM_THRESHOLD} Memoria readies the Dream (framework review EV #12: 14 + 2 from one received hit)`, () => {
    const t = setup()
    use(t, EV, 'skill')
    stepUntil(t, EVEY)
    use(t, EV, 'basic')
    expect(t.q('memoria')).toBe(14)
    t.battle.timeline.bus.emit('allyHit', { unit: EV, enemy: 'enemy1', attack: 'strike', hits: 1, damage: 100, lost: 100 })
    expect(t.q('memoria')).toBe(16)
    expect(t.q('dream_ready')).toBe(true)
    expect(t.battle.timeline.gauge(EVEY)).toBe(0)
  })

  it('Dream on 3 enemies with 20 Memoria (17 + A2 2 + A4 1): 12% x 20 on the primary (toughness 90), 6% x 20 on the others (60); then 2 Memoria, +1 SP, SPD +30% until her turn', () => {
    const t = setup()
    toDream(t)
    t.battle.spendSkillPoints(2)
    const sp = t.battle.skillPoints
    const e0 = energy(t)
    stepUntil(t, EVEY)
    const dream = t.dealt.filter((d) => d.ability === 'MEMO_SKILL').slice(-3)
    expect(dream.map((d) => d.damage).sort((x, y) => x - y)).toEqual([600, 600, 1200].map((x) => expect.closeTo(x, 9)))
    expect(t.attacks.at(-1)!.parts).toEqual([
      { shape: 'aoe', scaling: expect.closeTo(1.2, 12), hit: 0, toughness: 60 },
      { shape: 'single', scaling: expect.closeTo(1.2, 12), hit: 0, toughness: 30 },
    ])
    expect(t.q('memoria')).toBe(2)
    expect(t.battle.skillPoints).toBe(sp + 1)
    expect(energy(t) - e0).toBe(15)
    expect(t.battle.isMemosprite(EVEY)).toBe(false)
    expect(t.q('dream_ready')).toBe(false)
    expect(t.battle.timeline.modifiers.get(EV, SPD_MODIFIER)!.spdPct).toBeCloseTo(0.3, 12)
    expect(t.battle.timeline.spd(EV)).toBeCloseTo(130, 9)
    stepUntil(t, EV)
    expect(t.battle.timeline.modifiers.has(EV, SPD_MODIFIER)).toBe(false)
  })

  it('Dream on 1 enemy: the primary only, 12% x M; on 5 enemies: 4 others at 6%', () => {
    for (const [n, expected] of [[1, 1200], [5, 1200 + 4 * 600]] as const) {
      const t = setup({ enemyCount: n })
      toDream(t)
      const before = total(t, 'MEMO_SKILL')
      stepUntil(t, EVEY)
      expect(total(t, 'MEMO_SKILL') - before).toBeCloseTo(expected, 9)
    }
  })

  it('the SPD buff counts at most 40 Memoria', () => {
    const t = setup()
    toDream(t)
    for (let i = 0; i < 10; i++) use(t, EV, 'basic')
    expect(t.q('memoria')).toBe(47)
    stepUntil(t, EVEY)
    expect(t.battle.timeline.modifiers.get(EV, SPD_MODIFIER)!.spdPct).toBeCloseTo(0.5, 12)
  })

  // Crowd Control (framework review EV #13; data: `Passive_Endurance_Control`, `UltraMode`, Evey's `InsertControl`): only the Monte
  // Carlo's Imprisonment draw lands it; the engine's immunity / dispel primitives are tested in allyImprisonment.test.ts.
  it('Crowd Control: Evey always immune; Evernight from 16 Memoria (14 no, 16 yes), and reaching 16 dispels her Imprisonment', () => {
    const t = setup()
    use(t, EV, 'skill')
    expect(t.battle.isCrowdControlImmune(EVEY)).toBe(true)
    stepUntil(t, EVEY)
    use(t, EV, 'basic')
    expect(t.q('memoria')).toBe(14)
    expect(t.battle.isCrowdControlImmune(EV)).toBe(false)
    imprison(t.battle, EV)
    // Her own HP cost: the Talent's +2 -> 16 (`Passive_Endurance_Control` OnEnterRange: DispelStatus STAT_CTRL, then immune).
    t.battle.party.consumeHp(EV, 100, EV)
    expect(t.q('memoria')).toBe(16)
    expect(t.battle.isImprisoned(EV)).toBe(false)
    expect(t.battle.isCrowdControlImmune(EV)).toBe(true)
    expect(t.battle.allyCrowdControlDispelled).toBe(1)
    // The Dream comes next (no Crowd Control check left on it).
    stepUntil(t, EVEY)
    expect(t.actions.at(-1)!.action).toBe('dream_dissolving')
    expect(t.battle.isCrowdControlImmune(EV)).toBe(false)
  })

  it('Crowd Control: immune in Darkest Riddle at any Memoria (UltraMode EnduranceLogicOnly), with no dispel on entering it', () => {
    const t = setup()
    imprison(t.battle, EV)
    t.battle.party.setEnergy(EV, 240)
    use(t, EV, 'ultimate')
    expect(t.q('memoria')).toBe(3)
    expect(t.battle.isCrowdControlImmune(EV)).toBe(true)
    expect(t.battle.isImprisoned(EV)).toBe(true)
  })

  it('defeated by HP: Memoria kept, SPD +10% (no Dream layer); the next Skill summons it again', () => {
    const t = setup()
    use(t, EV, 'skill')
    const m = t.q('memoria') as number
    t.battle.party.takeDamage(EVEY, 1e9, 'enemy1')
    expect(t.battle.isMemosprite(EVEY)).toBe(false)
    expect(t.q('evey')).toBe(false)
    expect(t.q('memoria')).toBe(m)
    expect(t.battle.timeline.modifiers.get(EV, SPD_MODIFIER)!.spdPct).toBeCloseTo(0.1, 12)
    use(t, EV, 'skill')
    expect(t.q('evey')).toBe(true)
  })

  it('summoned with 16 or more Memoria: the Dream is ready at once', () => {
    const t = setup()
    use(t, EV, 'skill')
    t.battle.party.takeDamage(EVEY, 1e9, 'enemy1')
    for (let i = 0; i < 3; i++) use(t, EV, 'basic')
    expect(t.q('memoria')).toBe(16)
    expect(t.q('dream_ready')).toBe(false)
    use(t, EV, 'skill')
    expect(t.q('dream_ready')).toBe(true)
  })
})

describe('Talent on enemy attacks', () => {
  const hit = (t: Setup, unit: string, hits: number, damage = 100, targeted?: number) =>
    t.battle.timeline.bus.emit('allyHit', { unit, enemy: 'enemy1', attack: 'strike', hits, damage, ...(targeted !== undefined && { targeted }) })

  it('a hit her shield takes whole (no HP lost) does not count; one that costs any HP does (framework review EV #7)', () => {
    const t = setup()
    use(t, EV, 'skill')
    const m0 = t.q('memoria')
    t.battle.timeline.bus.emit('allyHit', { unit: EV, enemy: 'enemy1', attack: 'strike', hits: 1, damage: 100, lost: 0 })
    t.battle.timeline.bus.emit('allyHit', { unit: EVEY, enemy: 'enemy1', attack: 'strike', hits: 1, damage: 100, lost: 0 })
    expect(t.q('memoria')).toBe(m0)
    t.battle.timeline.bus.emit('allyHit', { unit: EV, enemy: 'enemy1', attack: 'strike', hits: 1, damage: 100, lost: 1 })
    expect(t.q('memoria')).toBe((m0 as number) + 2)
  })

  it('+2 per target at the chance it was hit (Evernight and Evey each), buffs both; other allies and a hit dealing nothing do not count', () => {
    const t = setup()
    use(t, EV, 'skill')
    hit(t, EVEY, 0.5)
    expect(t.q('memoria')).toBeCloseTo(8, 12)
    hit(t, EV, 3, 100, 0.25)
    expect(t.q('memoria')).toBeCloseTo(8.5, 12)
    hit(t, 'a', 1)
    hit(t, EVEY, 1, 0)
    expect(t.q('memoria')).toBeCloseTo(8.5, 12)
    expect(t.battle.timeline.modifiers.has(EVEY, TALENT_MODIFIER)).toBe(true)
  })

  it('HP lost to damage outside an attack does not count (only `consume` and enemy attacks)', () => {
    const t = setup()
    t.battle.party.takeDamage(EV, 100, 'enemy1')
    expect(t.q('memoria')).toBe(0)
  })
})

describe('Ultimate and Darkest Riddle', () => {
  it('costs 240, +5 +5 energy; summons Evey; 200% of Evey\'s Max HP to all enemies (toughness 90) as a ULT of Evey in Darkest Riddle; Evey summoned by it lacks her buffs', () => {
    const t = setup()
    t.battle.party.setEnergy(EV, 240)
    use(t, EV, 'ultimate')
    expect(energy(t)).toBe(10)
    expect(t.q('evey')).toBe(true)
    expect(t.q('darkest_riddle')).toBe(true)
    expect(t.q('riddle_charges')).toBe(2)
    expect(t.q('memoria')).toBe(3)
    expect(total(t, 'ULT')).toBeCloseTo(3 * 3000 * 2, 9)
    expect(t.attacks.at(-1)!.parts).toEqual([{ shape: 'aoe', scaling: 2, hit: 0, toughness: 90 }])
    expect(t.attacks.at(-1)!.dealtBy).toBe(EVEY)
    const r = lastOwn(t)
    expect(r.attacker.characterConditionals).toMatchObject({ enhancedState: true, memoTalentDmgBuff: true, talentMemoCdBuff: false, traceCritBuffs: false })
    expect(inj(r)).toContainEqual({ stat: 'CRIT_RATE', value: 0.35, target: 'selfAndMemosprite', label: 'Evernight A2 CRIT Rate' })
  })

  it('with Evey already on the field its hit has the Talent and A2 buffs (her cost buffs both)', () => {
    const t = setup()
    use(t, EV, 'skill')
    t.battle.party.setEnergy(EV, 240)
    use(t, EV, 'ultimate')
    expect(lastOwn(t).attacker.characterConditionals).toMatchObject({ talentMemoCdBuff: true, traceCritBuffs: true })
  })

  it('Skill in Darkest Riddle: +12 more (19), the Dream at once; each Dream spends a Charge; 0 Charges: ends at the start of her turn', () => {
    const t = setup()
    t.battle.party.setEnergy(EV, 240)
    use(t, EV, 'ultimate')
    stepUntil(t, EVEY)
    use(t, EV, 'skill')
    expect(t.q('memoria')).toBe(3 + 4 + 19)
    expect(t.q('dream_ready')).toBe(true)
    stepUntil(t, EVEY)
    expect(t.q('riddle_charges')).toBe(1)
    use(t, EV, 'skill')
    stepUntil(t, EVEY)
    expect(t.q('riddle_charges')).toBe(0)
    expect(t.q('darkest_riddle')).toBe(true)
    stepUntil(t, EV)
    expect(t.q('darkest_riddle')).toBe(false)
  })

  it('a second Ultimate in Darkest Riddle adds 2 Charges to those left', () => {
    const t = setup()
    t.battle.party.setEnergy(EV, 240)
    use(t, EV, 'ultimate')
    t.battle.party.setEnergy(EV, 240)
    use(t, EV, 'ultimate')
    expect(t.q('riddle_charges')).toBe(4)
  })

  it('teammates: the vulnerability (enhancedState) in Darkest Riddle', () => {
    const t = setup()
    use(t, 'a', 'basic')
    expect(lastTeammate(t).characterConditionals).toMatchObject({ enhancedState: false })
    t.battle.party.setEnergy(EV, 240)
    use(t, EV, 'ultimate')
    use(t, 'a', 'basic')
    expect(lastTeammate(t).characterConditionals).toMatchObject({ enhancedState: true })
  })
})

describe('Skill buff for memosprites, A6', () => {
  it('teammates: skillMemoCdBuff with her live CRIT DMG (150% + Talent 60% + A2 15%) while the buff lasts', () => {
    const t = setup()
    use(t, EV, 'skill')
    use(t, 'a', 'basic')
    expect(lastTeammate(t).characterConditionals).toMatchObject({ skillMemoCdBuff: true, evernightCombatCD: expect.closeTo(2.25, 12) })
  })

  it('teammates: no skillMemoCdBuff before the Skill', () => {
    const t = setup()
    use(t, 'a', 'basic')
    expect(lastTeammate(t).characterConditionals).toMatchObject({ skillMemoCdBuff: false })
  })

  it('A6 with 2 Remembrance characters: Fribbels\' 15% stands while the buff lasts, -15% on MEMO hits once it is over; for teammates too', () => {
    const t = setup({ remembrance: true })
    use(t, EV, 'skill')
    stepUntil(t, EVEY)
    expect(inj(lastOwn(t))).toEqual([])
    use(t, 'r', 'basic')
    expect(inj(lastAlly(t))).toEqual([])
    stepUntil(t, EV)
    stepUntil(t, EV)
    expect(t.q('skill_buff')).toBe(false)
    use(t, 'r', 'basic')
    expect(inj(lastAlly(t))).toEqual([{ stat: 'CRIT_DMG', value: -0.15, target: 'team', damageType: 'MEMO', label: 'Evernight A6 (Skill buff state)' }])
  })

  it('A6 counts the Remembrance characters alive at the Skill: one downed, 5% (Fribbels 15%: -10%)', () => {
    const t = setup({ remembrance: true })
    t.battle.party.takeDamage('r', 1e9, 'enemy1')
    use(t, EV, 'skill')
    stepUntil(t, EVEY)
    expect(inj(lastOwn(t))).toEqual([{ stat: 'CRIT_DMG', value: expect.closeTo(-0.1, 12), target: 'selfAndMemosprite', damageType: 'MEMO', label: 'Evernight A6 (Skill buff state)' }])
  })

  it('A4 counts a teammate\'s memosprite\'s ability: +1 Memoria, +5 energy', () => {
    const t = setup({ remembrance: true })
    use(t, 'r', 'sprite')
    expect(t.q('memoria')).toBe(1)
    expect(energy(t)).toBe(5)
  })
})

describe('battle start', () => {
  it('Talent: Evey enters and acts first; A4: +70 energy, +1 Memoria', () => {
    const t = setup({ battleStart: true })
    expect(t.q('evey')).toBe(true)
    expect(energy(t)).toBe(70)
    expect(t.q('memoria')).toBe(1)
    expect(t.q('skill_buff')).toBe(false)
    const s = step(t.battle)
    expect(s.kind === 'turn' && s.unit).toBe(EVEY)
  })

  it('Technique: the Skill buff (2 turns) and +1 Memoria', () => {
    const t = setup({ battleStart: true, techniques: true })
    expect(t.q('memoria')).toBe(2)
    expect(t.q('skill_buff_turns')).toBe(2)
  })
})

describe('levels and traces', () => {
  it('the account\'s Basic ATK Lv2: 30% of Max HP (level table 141301: 0.3 / 0.5)', () => {
    const t = setup({ levels: { basic: 2 } })
    use(t, EV, 'basic')
    expect(total(t, 'BASIC')).toBeCloseTo(300, 9)
  })

  it('Talent Lv1, Ultimate Lv1, memosprite skill Lv1, memosprite talent Lv1: the level table\'s values', () => {
    const table = loadLevelTable('1413', 0)!
    const v = (key: 'talent' | 'ult' | 'memo_skill' | 'memo_talent', id: string, p: number, l: number) => table.abilities[key]!.skills[id]!.levels[l - 1]![p]!
    const t = setup({ levels: { talent: 1, ult: 1, memo_skill: 1, memo_talent: 1 } })
    t.battle.party.setEnergy(EV, 240)
    use(t, EV, 'ultimate')
    expect(total(t, 'ULT')).toBeCloseTo(3 * 3000 * v('ult', '141303', 0, 1), 9)
    use(t, EV, 'basic')
    const injected = inj(lastOwn(t))
    expect(injected).toContainEqual({ stat: 'CRIT_DMG', value: expect.closeTo(v('talent', '141304', 1, 1) - 0.6, 12), target: 'selfAndMemosprite', label: 'Evernight Talent CRIT DMG (level)' })
    expect(injected).toContainEqual({ stat: 'DMG_PERCENT', value: expect.closeTo(v('ult', '141303', 2, 1) - 0.6, 12), target: 'selfAndMemosprite', label: 'Evernight Darkest Riddle DMG (level)' })
    expect(injected).toContainEqual({ stat: 'VULNERABILITY', value: expect.closeTo(v('ult', '141303', 3, 1) - 0.3, 12), target: 'team', label: 'Evernight Darkest Riddle vulnerability (level)' })
    expect(injected).toContainEqual({ stat: 'DMG_PERCENT', value: expect.closeTo(v('memo_talent', '1141303', 0, 1) - 0.5, 12), target: 'selfAndMemosprite', label: 'Evey Solitude, Drifting DMG (level)' })
    const before = total(t, 'MEMO_SKILL')
    stepUntil(t, EVEY)
    const m = 3 + 3 + 3
    const scaling = v('memo_skill', '1141301', 0, 1) + Math.floor(m / 4) * v('memo_skill', '1141301', 1, 1)
    expect(total(t, 'MEMO_SKILL') - before).toBeCloseTo(500 * scaling, 9)
  })

  it('A2 locked: no HP cost, no A2 buff, no CRIT Rate (switch off, nothing injected); A4 locked: no +1 / +5; A6 locked: 0 in the buff', () => {
    const t = setup({ levels: { majors: [false, false, false] } })
    use(t, EV, 'basic')
    expect(hp(t)).toBe(HP)
    expect(t.q('memoria')).toBe(0)
    expect(energy(t)).toBe(20)
    const r = lastOwn(t)
    expect(r.attacker.characterConditionals).toMatchObject({ traceCritBuffs: false, talentMemoCdBuff: false })
    expect(inj(r).some((b) => b.stat === 'CRIT_RATE')).toBe(false)
    use(t, EV, 'skill')
    expect(t.q('memoria')).toBe(4)
    stepUntil(t, EVEY)
    expect(inj(lastOwn(t))).toContainEqual({ stat: 'CRIT_DMG', value: -0.05, target: 'selfAndMemosprite', damageType: 'MEMO', label: 'Evernight A6 (Skill buff state)' })
    expect(t.battle.timeline.modifiers.has(EV, SKILL_MODIFIER)).toBe(true)
  })
})

describe('eidolons', () => {
  it('E2: every Memoria gain +2 (Basic 4 + 3), 4 Charges per Ultimate, e2CdBuff; E6 refunds 30% of a Dream (rounded down)', () => {
    const t = setup({ eidolon: 2 })
    use(t, EV, 'basic')
    expect(t.q('memoria')).toBe(7)
    t.battle.party.setEnergy(EV, 240)
    use(t, EV, 'ultimate')
    expect(t.q('riddle_charges')).toBe(4)
    expect(lastOwn(t).attacker.characterConditionals).toMatchObject({ e2CdBuff: true, e1FinalDmg: true, e4Buffs: false })
    const t6 = setup({ eidolon: 6 })
    toDream(t6)
    const held = (t6.q('memoria') as number) + 4 + 3
    stepUntil(t6, EVEY)
    expect(t6.q('memoria')).toBe(Math.floor(0.3 * held) + 2 + 4)
  })

  it('E4: Fribbels\' e4Buffs switch, no Break Efficiency injected (Evey\'s 0.5 is the memosprite entity\'s own, EV #26)', () => {
    const t = setup({ eidolon: 4 })
    use(t, EV, 'basic')
    use(t, EV, 'skill')
    stepUntil(t, EVEY)
    expect(lastOwn(t).attacker.characterConditionals).toMatchObject({ e4Buffs: true })
    expect(t.requests.some((r) => inj(r).some((b) => b.stat === 'BREAK_EFFICIENCY'))).toBe(false)
  })
})

describe('a whole run (X8)', () => {
  it('E0 against 3 enemies over 5 cycles: Evey acts first, Dreams happen, nothing invalid', () => {
    const t = setup({ battleStart: true, techniques: true })
    for (let i = 0; i < 60; i++) step(t.battle)
    const names = t.actions.map((a) => a.action)
    expect(names[0]).toBe('remembrance_whirling')
    expect(names).toContain('dream_dissolving')
    for (const d of t.dealt) expect(Number.isFinite(d.damage) && d.damage >= 0).toBe(true)
  })
})
