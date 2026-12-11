import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { AlongThePassingShore } from '../equipment/alongThePassingShore'
import type { ConditionalValues } from '../kernel/types'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Rule } from '../scenario/types'
import { Acheron, acheronScalings } from './acheron'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/**
 * The one hit Fribbels builds for each of her abilities, with the ATK multiple it uses when its Crimson
 * Knot and Thunder Core hit counters are 0 (the Ultimate and the follow-up are one hit made of many).
 */
function fribbelsMultiples(eidolon: number, enemyCount: number): Record<string, number> {
  const s = acheronScalings(eidolon)
  return {
    BASIC: s.basic,
    SKILL: s.skillMain,
    ULT: 3 * s.rainblade + 3 * s.knot + s.stygianResurge,
    FUA: 3.0 + (0.8 * 6) / enemyCount,
  }
}

/**
 * 1,000 damage per 100% ATK, times 1 + 0.3 per Thunder Core stack, times 1.18 against a debuffed enemy from E1 (Fribbels:
 * `(e >= 1 && r.e1EnemyDebuffed) ? 0.18 : 0` CRIT Rate).
 */
const kernel: DamageKernel = {
  actionDamage(request) {
    const c = request.attacker.characterConditionals ?? {}
    const multiples = request.attacker.characterId === '1308'
      ? fribbelsMultiples(request.attacker.eidolon, request.enemy?.count ?? 1)
      : { BASIC: 1 }
    const boost = (1 + 0.3 * Number(c.thunderCoreStacks ?? 0)) * (c.e1EnemyDebuffed && request.attacker.eidolon >= 1 ? 1.18 : 1)
    return fakeResult(
      Object.fromEntries(Object.entries(multiples).map(([ability, scaling]) => [ability, [{ damage: 1000 * scaling * boost, scaling }]])),
    )
  },
}

/** A made-up teammate: a 100% single-target Basic ATK that debuffs its target. `debuffs: false` turns that off. */
const helper = (debuffs: boolean): Kit => ({
  characterId: 'helper',
  path: 'Harmony',
  element: 'Ice',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () => {
            battle.gainSkillPoints(1)
            if (debuffs) battle.applyDebuff({ id: 'helper.debuff', target: battle.primary, source: self.key })
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
          }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const acheron = (eidolon = 0, affinitiveEidolon = false): MemberSetup => ({
  key: 'acheron',
  kit: Acheron,
  eidolon,
  affinitiveEidolon,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: '1308', lightConeId: '23024', eidolon, superimposition: 1, ex: affinitiveEidolon ? 1 : 0 }, build: noBuild },
})

const teammate = (debuffs: boolean, baseSpd: number): MemberSetup => ({
  key: 'helper',
  kit: helper(debuffs),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd },
  kernel: { unit: { characterId: 'helper', lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: noBuild },
})

const skillPolicy: Rule[] = [
  { unit: 'acheron', use: 'ultimate', when: [] },
  { unit: 'acheron', use: 'skill', when: [] },
  { unit: 'acheron', use: 'basic', when: [] },
  { unit: 'helper', use: 'basic', when: [] },
]
const basicPolicy: Rule[] = skillPolicy.filter((r) => r.use !== 'skill')

function setup(overrides: Partial<BattleSetup> = {}) {
  const battle = new Battle({
    members: [acheron()],
    policy: skillPolicy.filter((r) => r.unit === 'acheron'),
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 5,
    start: { energy: 0.5, skillPoints: 3, techniques: true },
    kernel,
    ...overrides,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  const read = (name: string) => battle.member('acheron').instance.quantities![name]!() as number
  return { battle, dealt, read }
}

describe('Slashed Dream and Crimson Knot', () => {
  it('starts with 5 of each and one Quadrivalent Ascendance from the technique', () => {
    const { battle, read } = setup({ cycles: 1, policy: [{ unit: 'acheron', use: 'basic', when: [] }] })
    battle.run()
    expect([read('slashed_dream'), read('crimson_knots'), read('quadrivalent_ascendance')]).toEqual([5, 5, 1])
    expect(battle.debuffChance('enemy1') > 0).toBe(false) // a knot is a mark, not a debuff
  })

  it('without the technique there is no Quadrivalent Ascendance', () => {
    const { battle, read } = setup({ cycles: 1, start: { energy: 0.5, skillPoints: 3, techniques: false } })
    battle.run()
    expect(read('quadrivalent_ascendance')).toBe(0)
  })

  it('alone: Skill gives 1 each, so the first Ultimate comes on her 5th turn with 3 starting skill points', () => {
    const { battle, read } = setup()
    const actions = battle.run().actions.map((a) => a.action)
    // 5 -> 6, 7, 8 on three Skills, a Basic ATK to refund a point, a 4th Skill to reach 9.
    expect(actions).toEqual(['skill', 'skill', 'skill', 'basic', 'skill', 'ultimate'])
    // After the Ultimate, Quadrivalent Ascendance gives 1 back.
    expect([read('slashed_dream'), read('crimson_knots'), read('quadrivalent_ascendance')]).toEqual([1, 1, 0])
  })

  it('her talent: a teammate\'s debuff gives 1 of each, once per action', () => {
    const { battle, read } = setup({ members: [acheron(), teammate(true, 160)], policy: basicPolicy, cycles: 1 })
    // The helper acts at 62.5 and 125, Acheron at 100: two debuffing actions.
    battle.run()
    expect([read('slashed_dream'), read('crimson_knots')]).toEqual([7, 7])
  })

  it('a teammate who does not debuff gives nothing', () => {
    const { battle, read } = setup({ members: [acheron(), teammate(false, 160)], policy: basicPolicy, cycles: 1 })
    battle.run()
    expect(read('slashed_dream')).toBe(5)
  })

  it('points past 9 become Quadrivalent Ascendance, up to 3, and a point cut at 9 adds no knot (review #5)', () => {
    const { battle, read } = setup({
      members: [acheron(), teammate(true, 160)],
      cycles: 4,
      // Never use the Ultimate, so the points pile up.
      policy: basicPolicy.filter((r) => r.use !== 'ultimate'),
    })
    battle.run()
    expect([read('slashed_dream'), read('crimson_knots'), read('quadrivalent_ascendance')]).toEqual([9, 9, 3])
  })

  it('E2 adds 1 of each at the start of her turn', () => {
    const { battle, read } = setup({ members: [acheron(2)], cycles: 1, policy: [{ unit: 'acheron', use: 'basic', when: [] }] })
    battle.run() // one turn at AV 100
    expect([read('slashed_dream'), read('crimson_knots')]).toEqual([6, 6])
  })
})

describe('the Ultimate', () => {
  it('with 9 knots on one enemy: three Rainblades each detonate 3 knots, then Stygian Resurge and 6 Thunder Core hits', () => {
    const { battle, dealt, read } = setup()
    battle.run()
    const ult = dealt.filter((d) => d.ability === 'ULT')
    expect(ult.map((d) => +d.scaling.toFixed(4))).toEqual([0.24, 0.6, 0.24, 0.6, 0.24, 0.6, 1.2, 1.5])
    // The same total Fribbels uses for 9 knots and 6 Thunder Core hits on the target.
    expect(ult.reduce((sum, d) => sum + d.scaling, 0)).toBeCloseTo(3 * 0.24 + 3 * 0.15 + 0.15 * 9 + 1.2 + 6 * 0.25, 12)
    // Thunder Core: +30% from the hit after each Rainblade that struck a knotted enemy (DESIGN.md, settled by Smitty in game 2026-11-15;
    // the ability config would add the stack before the Rainblade's own damage: framework review #6, a design question).
    const boost = ult.map((d) => +(d.damage / (1000 * d.scaling)).toFixed(4))
    expect(boost).toEqual([1, 1.3, 1.3, 1.6, 1.6, 1.9, 1.9, 1.9])
    expect(read('thunder_core')).toBe(3)
  })

  it('with 3 enemies: detonations and Stygian Resurge hit all three, Rainblades only the knotted one', () => {
    const { battle, dealt } = setup({ enemyCount: 3 })
    battle.run()
    const ult = dealt.filter((d) => d.ability === 'ULT')
    const total = (enemy: string) => ult.filter((d) => d.enemy === enemy).reduce((sum, d) => sum + d.scaling, 0)
    const shared = 3 * 0.6 + 1.2 + (6 * 0.25) / 3
    expect(total('enemy2')).toBeCloseTo(3 * 0.24 + shared, 12) // the primary target, in the middle
    expect(total('enemy1')).toBeCloseTo(shared, 12)
    expect(total('enemy3')).toBeCloseTo(shared, 12)
  })

  it('a Rainblade on an enemy with no knots detonates nothing and gives no Thunder Core', () => {
    const { battle, dealt, read } = setup({
      members: [acheron(2)],
      cycles: 4,
      start: { energy: 0.5, skillPoints: 0, techniques: true },
      policy: [{ unit: 'acheron', use: 'ultimate', when: [] }, { unit: 'acheron', use: 'basic', when: [] }],
    })
    battle.run()
    // E2 only: 6, 7, 8, 9 at her turn starts, so the 1st Ultimate (turn 4) has 9 knots. Stop there.
    const firstUlt = dealt.filter((d) => d.ability === 'ULT').slice(0, 8)
    expect(firstUlt).toHaveLength(8)
    expect(read('thunder_core')).toBe(3)

    // A second battle where the knots are stripped before the Ultimate.
    const bare = setup({ members: [acheron(2)], cycles: 4, start: { energy: 0.5, skillPoints: 0, techniques: true }, policy: [{ unit: 'acheron', use: 'ultimate', when: [] }, { unit: 'acheron', use: 'basic', when: [] }] })
    bare.battle.timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === 'acheron' && turn.index === 4) bare.battle.timeline.modifiers.remove('enemy1', 'acheron.crimson_knot')
    }, { priority: -1 })
    bare.battle.run()
    const ult = bare.dealt.filter((d) => d.ability === 'ULT')
    expect(ult.map((d) => +d.scaling.toFixed(4))).toEqual([0.24, 0.24, 0.24, 1.2, 1.5])
    expect(bare.read('thunder_core')).toBe(0)
  })

  it('E3 raises the Ultimate\'s multipliers', () => {
    const { battle, dealt } = setup({ members: [acheron(3)] })
    battle.run()
    const ult = dealt.filter((d) => d.ability === 'ULT').slice(0, 8)
    expect(ult.reduce((sum, d) => sum + d.scaling, 0)).toBeCloseTo(3 * 0.2592 + 12 * 0.162 + 1.296 + 1.5, 12)
  })
})

describe('Affinitive Eidolon', () => {
  const withHelper = (ex: boolean, enemyCount = 1) =>
    setup({ members: [acheron(0, ex), teammate(false, 160)], policy: basicPolicy, cycles: 2, enemyCount })

  it('follows up after a teammate attacks a knotted enemy, once per turn of hers', () => {
    const { battle, dealt, read } = withHelper(true)
    const actions = battle.run().actions.map((a) => `${a.actor} ${a.action}`)
    // The helper acts at 62.5 and 125; Acheron's own turn at 100 in between resets the once-per-turn limit.
    expect(actions.slice(0, 5)).toEqual([
      'helper basic',
      'acheron affinitive_follow_up',
      'acheron basic',
      'helper basic',
      'acheron affinitive_follow_up',
    ])
    const followUps = dealt.filter((d) => d.ability === 'FUA')
    expect(followUps[0]!.scaling).toBeCloseTo(3 + 0.8 * 6, 12)
    // 5 at the start, +1 per follow-up.
    expect(read('slashed_dream')).toBeGreaterThanOrEqual(7)
  })

  it('does not trigger twice between her turns', () => {
    const { battle } = withHelper(true)
    const actions = battle.run().actions
    // Helper acts at 125 and 187.5 with no Acheron turn in between (she acts at 100 and 200).
    const afterTurnOne = actions.filter((a) => a.serial > 3)
    const order = afterTurnOne.map((a) => `${a.actor} ${a.action}`).slice(0, 3)
    expect(order).toEqual(['helper basic', 'acheron affinitive_follow_up', 'helper basic'])
  })

  it('with 3 enemies the 300% hits all and the six 80% hits are split evenly', () => {
    const { battle, dealt } = withHelper(true, 3)
    battle.run()
    const first = dealt.filter((d) => d.ability === 'FUA').slice(0, 3)
    expect(first.map((d) => [d.enemy, +d.scaling.toFixed(4)])).toEqual([['enemy1', 4.6], ['enemy2', 4.6], ['enemy3', 4.6]])
  })

  it('does nothing without the flag', () => {
    const { battle, dealt } = withHelper(false)
    battle.run()
    expect(dealt.some((d) => d.ability === 'FUA')).toBe(false)
  })
})

describe('E4', () => {
  it('puts a debuff on every enemy at the start, without giving a talent stack', () => {
    const { battle, read } = setup({ members: [acheron(4)], enemyCount: 3, cycles: 1, policy: [{ unit: 'acheron', use: 'basic', when: [] }] })
    battle.run()
    expect(battle.enemies.ids.map((enemy) => battle.debuffChance(enemy) > 0)).toEqual([true, true, true])
    // E2's turn-start stack only: 5 + 1. Nothing from the E4 debuff.
    expect(read('slashed_dream')).toBe(6)
    expect(battle.member('acheron').instance.attackerState('enemy1').characterConditionals).toMatchObject({ e1EnemyDebuffed: true })
  })

  it('below E4 the enemies start without it', () => {
    const { battle } = setup({ members: [acheron(3)], enemyCount: 3, cycles: 1, policy: [{ unit: 'acheron', use: 'basic', when: [] }] })
    battle.run()
    expect(battle.enemies.ids.some((enemy) => battle.debuffChance(enemy) > 0)).toBe(false)
  })
})

describe('what she tells the kernel', () => {
  it('reports each enemy\'s debuff state separately, and zeroes Fribbels\' own knot and Thunder Core counters', () => {
    const { battle } = setup({ enemyCount: 3 })
    battle.applyDebuff({ id: 'test.debuff', target: 'enemy1', source: 'acheron' })
    const state = (enemy: string) => battle.member('acheron').instance.attackerState(enemy)
    expect(state('enemy1').characterConditionals).toMatchObject({ e1EnemyDebuffed: true, crimsonKnotStacks: 0, stygianResurgeHitsOnTarget: 0 })
    expect(state('enemy2').characterConditionals).toMatchObject({ e1EnemyDebuffed: false })
    expect(state('enemy2')).not.toHaveProperty('scaling') // the kernel's own hit multiples are used, not the kit's
  })
})

describe('toughness (K7)', () => {
  // Internal units from `node tools/gamedata/kit-text.mjs 1308`: Basic 30/0/0, Skill 60/0/30, Rainblade 15/15/0, Stygian Resurge 0/15/0.
  const use = (battle: Battle, key: string, action: string) => battle.member(key).instance.actions[action]!.use()
  const bars = (battle: Battle) => battle.enemies.ids.map((id) => battle.enemies.toughness(id))

  it('the Basic ATK removes 30 from an enemy weak to Lightning and nothing from one that is not (E0)', () => {
    const weak = setup({ weaknesses: ['Lightning'] })
    use(weak.battle, 'acheron', 'basic')
    expect(bars(weak.battle)).toEqual([450])
    const notWeak = setup({ weaknesses: ['Ice'] })
    use(notWeak.battle, 'acheron', 'basic')
    expect(bars(notWeak.battle)).toEqual([480])
  })

  it('from E6 the Basic ATK and Skill remove toughness whatever the weakness; at E5 they do not', () => {
    const e6 = setup({ members: [acheron(6)], weaknesses: ['Ice'], enemyCount: 3 })
    use(e6.battle, 'acheron', 'basic')
    expect(bars(e6.battle)).toEqual([480, 450, 480])
    use(e6.battle, 'acheron', 'skill')
    // The Skill is a blast: 60 on the target, 30 on each neighbour.
    expect(bars(e6.battle)).toEqual([450, 390, 450])
    const e5 = setup({ members: [acheron(5)], weaknesses: ['Ice'], enemyCount: 3 })
    use(e5.battle, 'acheron', 'basic')
    use(e5.battle, 'acheron', 'skill')
    expect(bars(e5.battle)).toEqual([480, 480, 480])
  })

  it('the Skill is 60 on the target and 30 on each neighbour against weak enemies', () => {
    const { battle } = setup({ enemyCount: 3 })
    use(battle, 'acheron', 'skill')
    expect(bars(battle)).toEqual([450, 420, 450])
  })

  it('the Ultimate ignores weakness: 3 Rainblades and Stygian Resurge, with the 15 to every enemy only where a knot was removed', () => {
    // No knots: three Rainblades on the target (15 each) and Stygian Resurge on everyone (15).
    const bare = setup({ weaknesses: ['Ice'], enemyCount: 3 })
    use(bare.battle, 'acheron', 'ultimate')
    expect(bars(bare.battle)).toEqual([480 - 15, 480 - 60, 480 - 15])
    // 5 knots on the target (Red Oni): detonations on the first two Rainblades only (3 knots, then 2).
    const knotted = setup({ weaknesses: ['Ice'], enemyCount: 3 })
    knotted.battle.member('acheron').instance.onBattleStart!({ techniques: false })
    use(knotted.battle, 'acheron', 'ultimate')
    expect(bars(knotted.battle)).toEqual([480 - 45, 480 - 90, 480 - 45])
  })

  it('a full-knot Ultimate removes 105 from the primary target: Fribbels\' 35 times 3', () => {
    const { battle } = setup()
    battle.member('acheron').instance.onBattleStart!({ techniques: false })
    // Nine knots, so that all three Rainblades detonate.
    battle.timeline.modifiers.apply({ id: 'acheron.crimson_knot', target: battle.primary, source: 'acheron', stacks: 9 })
    use(battle, 'acheron', 'ultimate')
    expect(bars(battle)).toEqual([480 - 105])
  })

  it('the Affinitive Eidolon follow-up removes 30 from every enemy (data: `ExRank01_Insert_Phase02` StanceValue 30, review #9)', () => {
    const { battle } = setup({
      members: [acheron(0, true), teammate(false, 90)],
      policy: skillPolicy,
      enemyCount: 3,
    })
    battle.member('acheron').instance.onBattleStart!({ techniques: false })
    use(battle, 'helper', 'basic')
    // The helper's hit has no toughness of its own; the follow-up that its hit on a knotted enemy triggers does.
    expect(bars(battle)).toEqual([450, 450, 450])
  })
})

/**
 * Fixes from the independent review (framework/validation/review-acheron-1308-2026-12.md, 2026-12-10). Each expectation is read from
 * the game text and the ability config (`Avatar_Acheron_00_Ability.json`), not from the kit's output; the row is named in each test.
 */
describe('review fixes 2026-12-10', () => {
  const KNOT = 'acheron.crimson_knot'
  const enemy = (name: string, hp: number, rank: 'minion' | 'elite' | 'boss' = 'elite') => ({
    profile: { ...profile, id: name, hp }, name, weaknesses: ['Ice' as const], rank,
  })
  const knotsOn = (battle: Battle, id: string) => battle.timeline.modifiers.get(id, KNOT)?.stacks ?? 0
  const kill = (battle: Battle, id: string) => {
    battle.enemies.takeDamage(id, 1e15)
    battle.enemies.settle()
  }
  const use = (battle: Battle, action: string) => battle.member('acheron').instance.actions[action]!.use()
  const withAlong = (eidolon = 0): MemberSetup => ({ ...acheron(eidolon), equipment: { lightCone: AlongThePassingShore, sets: [] } })

  // #1 and #13. Talent: "After an enemy target exits the field or gets defeated ... their Crimson Knot stacks will be transferred to the
  // enemy target with the most Crimson Knot stacks on the whole field." `PassiveFlag01` has no MaxLayer, so no cap: 6 + 4 = 10.
  // The primary target (enemy3, the highest HP) is not the one with the most knots.
  it('#1 / #13: a defeated enemy\'s knots go to the enemy with the most knots, with no cap at 9', () => {
    const { battle } = setup({
      enemyCount: 3,
      stage: { id: 'test', targeting: 'highest-hp', waves: [[enemy('a', 1e9), enemy('b', 1e9), enemy('c', 2e9)], [enemy('d', 1e9)]] },
    })
    expect(battle.primary).toBe('enemy3')
    battle.timeline.modifiers.apply({ id: KNOT, target: 'enemy1', source: 'acheron', stacks: 6 })
    battle.timeline.modifiers.apply({ id: KNOT, target: 'enemy2', source: 'acheron', stacks: 4 })
    kill(battle, 'enemy2')
    expect([knotsOn(battle, 'enemy1'), knotsOn(battle, 'enemy3')]).toEqual([10, 0])
  })

  // #1: `Acheron_LimboTransfer` at `OnWaveMonster`: the last enemy's knots wait in `Limbo_Count` and go to the new wave (on the
  // primary target among equals, K2: the boss, which highest-hp targeting picks by rank).
  it('#1: the last enemy of a wave takes its knots into the next wave', () => {
    const { battle, read } = setup({
      enemyCount: 2,
      stage: { id: 'test', targeting: 'highest-hp', waves: [[enemy('a', 1e9)], [enemy('minion', 1e9, 'minion'), enemy('boss', 1e9, 'boss')]] },
    })
    battle.member('acheron').instance.onBattleStart!({ techniques: false })
    expect(knotsOn(battle, 'enemy1')).toBe(5) // Red Oni
    kill(battle, 'enemy1')
    expect(battle.enemies.ids).toEqual(['enemy2', 'enemy3'])
    expect([knotsOn(battle, 'enemy2'), knotsOn(battle, 'enemy3')]).toEqual([0, 5])
    expect(read('crimson_knots')).toBe(5)
  })

  // #2: `Skill03_Phase02` puts `MAvatar_Acheron_00_AllDamageTypeResistance` (AvatarStatusConfig 10013082, StatusType Debuff) on every
  // enemy until the end of `Skill34_Phase02`. So every Ultimate hit is on a debuffed enemy: E1's +18% CRIT Rate (the fake kernel's
  // x1.18) on all of them, one debuff more for debuff counts; gone after the Ultimate. It feeds no talent (#3): Slashed Dream stays 0.
  it('#2: the Ultimate\'s RES reduction is a debuff on every enemy for the whole Ultimate (E1 on every hit), and only then', () => {
    const { battle, dealt, read } = setup({ members: [acheron(1)], enemyCount: 3 })
    const counts: number[] = []
    battle.timeline.bus.on('damageDealt', (d) => {
      if (d.ability === 'ULT') counts.push(battle.debuffCount(d.enemy))
    })
    use(battle, 'ultimate')
    const ult = dealt.filter((d) => d.ability === 'ULT')
    expect(ult.length).toBeGreaterThan(0)
    for (const d of ult) expect(d.damage / (1000 * d.scaling)).toBeCloseTo(1.18, 12)
    expect(new Set(counts)).toEqual(new Set([1]))
    expect(battle.enemies.ids.map((id) => battle.debuffChance(id))).toEqual([0, 0, 0])
    expect(read('slashed_dream')).toBe(0)
  })

  // #2 next to the behavior flags (`ModifierSpec.flags`, branch friend-gear; integration acct-integration 2026-12-11). The RES modifier
  // has no BehaviorFlagList in Avatar_Acheron_00_Ability.json: it is one more debuff for debuff counts (Pioneer Diver), but not a DEF
  // reduction (Before the Tutorial Mission Starts reads STAT_DefenceDown) and not a DoT (Prisoner in Deep Confinement reads STAT_DOT).
  // A DEF reduction flagged as Silver Wolf's Ultimate one (Ultra_DefenceRatioDown, STAT_DefenceDown) on enemy1 only: during the
  // Ultimate enemy1 holds 2 debuffs, 1 DEF reduction, 0 DoTs; enemy2 / enemy3 hold 1, 0, 0.
  it('#2 with the behavior flags: the RES reduction counts as a debuff, not as a DEF reduction or a DoT', () => {
    const { battle } = setup({ members: [acheron(1)], enemyCount: 3 })
    battle.applyDebuff({ id: 'test.def_down', target: 'enemy1', source: 'acheron', flags: ['STAT_DefenceDown'] })
    const seen = new Set<string>()
    battle.timeline.bus.on('damageDealt', (d) => {
      if (d.ability !== 'ULT') return
      const flagged = (flag: 'STAT_DefenceDown' | 'STAT_DOT') => battle.countPresent(d.enemy, (m) => m.flags.includes(flag))
      const resDown = battle.countPresent(d.enemy, (m) => m.id === 'acheron.ultimate_res_down' && m.flags.length === 0)
      seen.add(`${d.enemy} ${battle.debuffCount(d.enemy)} ${flagged('STAT_DefenceDown')} ${flagged('STAT_DOT')} ${resDown}`)
    })
    use(battle, 'ultimate')
    expect(seen).toEqual(new Set(['enemy1 2 1 0 1', 'enemy2 1 0 0 1', 'enemy3 1 0 0 1']))
  })

  // #3: `OnListenDeBuffAdd` / `PassiveUltra` need the caster NOT to hold `Skill03_Special` (her whole Ultimate). Along the Passing Shore's
  // Mirage Fizzle lands on all three enemies during the Ultimate but gives no Slashed Dream and no knot. Her Skill with it: +1 (Skill)
  // and +1 (talent, the Fizzle) = 2 (review #12, right before).
  it('#3: her own Ultimate\'s Mirage Fizzle feeds no talent; her Skill\'s still does', () => {
    const { battle, read } = setup({ members: [withAlong()], enemyCount: 3 })
    use(battle, 'ultimate')
    expect(battle.enemies.ids.map((id) => battle.debuffChance(id))).toEqual([1, 1, 1]) // the Fizzle landed
    expect(read('slashed_dream')).toBe(0)
    expect(battle.enemies.ids.map((id) => knotsOn(battle, id))).toEqual([0, 0, 0])
    use(battle, 'skill')
    expect(read('slashed_dream')).toBe(2)
  })

  // #15: `MEquip_23024_Main` `OnBeforeHit` adds Mirage Fizzle before the hit, so the hit that applies it is on a debuffed enemy: at E1
  // her first Basic ATK on a fresh enemy already has +18% CRIT Rate (the fake kernel's x1.18: 1,000 x 1.0 x 1.18 = 1,180). The Fizzle
  // still counts for her talent (+1 Slashed Dream).
  it('#15: Along the Passing Shore\'s Fizzle is on before the hit that applies it (E1 on the first Basic ATK)', () => {
    const { battle, dealt, read } = setup({ members: [withAlong(1)], enemyCount: 1 })
    use(battle, 'basic')
    expect(dealt.filter((d) => d.ability === 'BASIC').map((d) => d.damage)).toEqual([1180])
    expect(read('slashed_dream')).toBe(1)
  })

  // #4: `UltraSkillSpareCount_PointB1` `OnDestroy`: ModifySpecialSP + its layer count, removed at the Ultimate's settle. Three stacks: 3
  // Slashed Dream and 3 knots (on a random enemy: the primary, K2) after one Ultimate, none left.
  it('#4: three Quadrivalent Ascendance stacks all pay out after one Ultimate', () => {
    const { battle, read } = setup({
      members: [acheron(), teammate(true, 160)],
      cycles: 4,
      policy: basicPolicy.filter((r) => r.use !== 'ultimate'),
    })
    battle.run()
    expect([read('slashed_dream'), read('quadrivalent_ascendance')]).toEqual([9, 3])
    use(battle, 'ultimate')
    expect([read('slashed_dream'), read('crimson_knots'), read('quadrivalent_ascendance')]).toEqual([3, 3, 0])
  })

  // #5 on her own Skill: its +1 Slashed Dream goes through the same clamp (`Acheron_CheckCurrentSpecialSPChange`): at 9 it becomes a
  // Quadrivalent Ascendance stack and puts no knot. Red Oni 5 + four Skills = 9 knots; the fifth Skill leaves them at 9.
  it('#5: her Skill at 9 Slashed Dream adds Quadrivalent Ascendance and no knot', () => {
    const { battle, read } = setup({ cycles: 1 })
    battle.member('acheron').instance.onBattleStart!({ techniques: false })
    battle.gainSkillPoints(2)
    for (let i = 0; i < 4; i++) use(battle, 'skill')
    expect([read('slashed_dream'), read('crimson_knots'), read('quadrivalent_ascendance')]).toEqual([9, 9, 0])
    use(battle, 'skill')
    expect([read('slashed_dream'), read('crimson_knots'), read('quadrivalent_ascendance')]).toEqual([9, 9, 1])
  })

  // #7: `SkillMaze_Acheron_Modifier` `OnEnterBattle` at every wave: a Quadrivalent Ascendance stack and 200% ATK to all enemies; Toughness
  // only from wave 2 (`ByCompareWaveCount Greater 1`), `Stance_One` = the Technique's 60, forced (the enemies here are weak to Ice only).
  // AttackType Maze: priced without The Abyss and E6 (switches off for that request only).
  it('#7: the Technique hits at every wave (Toughness 60 from wave 2, whatever the weakness) and gives a stack each time', () => {
    const seen: ConditionalValues[] = []
    const recording: DamageKernel = {
      actionDamage(request) {
        if (request.attacker.characterId === '1308') seen.push({ ...request.attacker.characterConditionals })
        return kernel.actionDamage(request)
      },
    }
    const { battle, dealt, read } = setup({
      kernel: recording,
      cycles: 1,
      enemyCount: 1,
      policy: [{ unit: 'acheron', use: 'basic', when: [] }],
      stage: { id: 'test', targeting: 'highest-hp', waves: [[enemy('a', 1)], [enemy('b', 1e12)]] },
    })
    const conditionalsAtTechnique: ConditionalValues[] = []
    battle.timeline.bus.on('damageDealt', (d) => {
      if (d.ability === 'BASIC' && d.scaling === 2) conditionalsAtTechnique.push(seen.at(-1)!)
    })
    const waves: number[] = []
    battle.timeline.bus.on('techniqueAttack', ({ wave }) => waves.push(wave))
    battle.run()
    expect(waves).toEqual([1, 2])
    expect(dealt.filter((d) => d.scaling === 2).map((d) => d.enemy)).toEqual(['enemy1', 'enemy2'])
    // Wave 2's enemy lost 60 to the Technique and nothing to her Basic ATKs (Lightning, not a weakness).
    expect(battle.enemies.toughness('enemy2')).toBe(480 - 60)
    expect(read('quadrivalent_ascendance')).toBe(2)
    expect(conditionalsAtTechnique.map((c) => [c.nihilityTeammatesBuff, c.e6UltBuffs])).toEqual([[false, false], [false, false]])
    expect(seen.at(-1)).toMatchObject({ nihilityTeammatesBuff: true, e6UltBuffs: true })

    // Wave 1's hit has no Toughness (the FailedTaskList has no StanceValue): a one-wave stage keeps its full bar.
    const one = setup({
      cycles: 1,
      enemyCount: 1,
      policy: [{ unit: 'acheron', use: 'basic', when: [] }],
      stage: { id: 'test', targeting: 'highest-hp', waves: [[enemy('a', 1e12)]] },
    })
    one.battle.run()
    expect(one.dealt.filter((d) => d.scaling === 2)).toHaveLength(1)
    expect(one.battle.enemies.toughness('enemy1')).toBe(480)
  })

  // #16: `Rank04_Listen_OnCharacterCreate`: every enemy that enters later gets the vulnerability too.
  it('#16: E4\'s vulnerability is on the next wave\'s enemies too', () => {
    const { battle } = setup({
      members: [acheron(4)],
      enemyCount: 1,
      stage: { id: 'test', targeting: 'highest-hp', waves: [[enemy('a', 1e9)], [enemy('b', 1e9)]] },
    })
    battle.member('acheron').instance.onBattleStart!({ techniques: false })
    kill(battle, 'enemy1')
    expect(battle.presence('enemy2', 'acheron.e4_ultimate_vulnerability')).toBe(1)
  })

  // #17: Thunder Core lasts 3 turns (PointB3 param 2). E2 alone: the Ultimate on her 4th turn gives 3 stacks; they are up at the start
  // of her turns 5, 6 and 7 (the turn it was given in does not count) and gone at turn 8.
  it('#17: Thunder Core lasts 3 of her turns', () => {
    const { battle } = setup({
      members: [acheron(2)],
      cycles: 8,
      start: { energy: 0.5, skillPoints: 0, techniques: false },
      policy: [{ unit: 'acheron', use: 'ultimate', when: [] }, { unit: 'acheron', use: 'basic', when: [] }],
    })
    const atTurn: number[] = []
    battle.timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === 'acheron') atTurn.push(battle.member('acheron').instance.quantities!.thunder_core!() as number)
    })
    battle.run()
    expect(atTurn.slice(4, 8)).toEqual([3, 3, 3, 0])
  })
})
