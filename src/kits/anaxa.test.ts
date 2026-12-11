import { describe, expect, it } from 'vitest'
import { Battle, CYRENE_KERNEL_ID } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import type { EnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { stageBattleSetup } from '../run/run'
import type { Element } from '../scenario/types'
import { loadStage } from '../stage/stage'
import { Anaxa, anaxaScalings } from './anaxa'
import type { Kit } from './kit'
import { SilverWolf } from './silverWolf'
import { expectedWeaknessTypes, MAX_WEAKNESS_TYPES, scenarioWeaknessTypes, weaknessTypesFor } from './weaknessTypes'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/**
 * A fake kernel. Anaxa's hits (BASIC, SKILL and ULT, one hit each, as Fribbels' ability list has it) cost 1000 per 100% ATK, times
 * (1 + 0.3 with Qualitative Disclosure on + the injected DMG%). The scaling it reports is arbitrary: the battle prices per 100%.
 * So a part of multiple m against an enemy in Disclosure costs 1300 m.
 */
function makeKernel(requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const conditionals = request.attacker.characterConditionals ?? {}
      const injected = (request.injectedBuffs ?? []).filter((b) => b.stat === 'DMG_PERCENT').reduce((sum, b) => sum + b.value, 0)
      const price = 1000 * (1 + (conditionals.exposedNature === true ? 0.3 : 0) + injected)
      const hit = (scaling: number) => ({ damage: price * scaling, scaling })
      return fakeResult({ BASIC: [hit(1)], SKILL: [hit(0.7)], ULT: [hit(1.6)], FUA: [hit(1)], BREAK: [{ damage: 500 }] }, ZERO_STATS)
    },
  }
}

const anaxaMember = (eidolon = 0, extra: Partial<MemberSetup> = {}): MemberSetup => ({
  key: 'anaxa',
  kit: Anaxa,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: '1405', lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
  ...extra,
})

/** A teammate with a Basic ATK, of any path, so that its requests carry Anaxa's teammate conditionals. */
const allyKit = (path: Kit['path']): Kit => ({
  characterId: 'ally',
  path,
  element: 'Fire',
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
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})
const allyMember = (key: string, path: Kit['path'] = 'Hunt'): MemberSetup => ({
  key,
  kit: allyKit(path),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 90 },
  kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})
/** A stand-in for Cyrene (kernel character 1415): `setCyreneEffect` accepts it as the source of Ode to Reason. */
const cyreneStub: MemberSetup = {
  key: 'cyrene',
  kit: { ...allyKit('Remembrance'), characterId: 'cyrene-stub' },
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 80 },
  kernel: { unit: { characterId: CYRENE_KERNEL_ID, lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
}

interface Options {
  eidolon?: number
  enemies?: number
  weaknesses?: 'all' | Element[]
  techniques?: boolean
  members?: MemberSetup[]
  profile?: EnemyProfile
  energyRegen?: number
}

function setup(o: Options = {}) {
  const requests: DamageRequest[] = []
  const eidolon = o.eidolon ?? 0
  const members: MemberSetup[] = o.members ?? [anaxaMember(eidolon, o.energyRegen !== undefined ? { stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100, energyRegen: o.energyRegen } } : {})]
  const battleSetup: BattleSetup = {
    members,
    policy: [],
    profile: o.profile ?? profile,
    enemyCount: o.enemies ?? 1,
    weaknesses: o.weaknesses ?? 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: o.techniques ?? false },
    kernel: makeKernel(requests),
  }
  const battle = new Battle(battleSetup)
  const dealt: EngineEvents['damageDealt'][] = []
  /** The damage events of each action, in order. */
  const byAction: EngineEvents['damageDealt'][][] = []
  const actions: EngineEvents['actionUsed'][] = []
  let pending: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => {
    dealt.push(d)
    pending.push(d)
  })
  battle.timeline.bus.on('actionUsed', (a) => {
    actions.push(a)
    byAction.push(pending)
    pending = []
  })
  const skipped: EngineEvents['enemyTurnSkipped'][] = []
  battle.timeline.bus.on('enemyTurnSkipped', (s) => skipped.push(s))
  const act = battle.member('anaxa').instance.actions
  const q = (name: string) => battle.member('anaxa').instance.quantities![name]!()
  let serial = 100
  const turn = (unit: string): TurnInfo => ({ unit, serial: ++serial, index: 1, at: 0, cycle: 1 })
  /** One of the unit's turns ends: durations clocked on it count down, and listeners to turnEnd see it. */
  const endTurn = (unit: string) => {
    const t = turn(unit)
    battle.timeline.bus.emit('turnEnd', t)
    battle.timeline.modifiers.tick(t, 'turnEnd')
  }
  /** One of the unit's turns starts (modifiers "until the start of the turn" end, listeners to turnStart run). */
  const startTurn = (unit: string) => {
    const t = turn(unit)
    battle.timeline.bus.emit('turnStart', t)
    battle.timeline.modifiers.tick(t, 'turnStart')
  }
  const start = () => battle.member('anaxa').instance.onBattleStart?.({ techniques: o.techniques ?? false })
  const types = (enemy = 'enemy1') => weaknessTypesFor(battle, 'anaxa', enemy)
  /** The scaling each enemy got in one action's damage events, summed over the calls. */
  const scalingByEnemy = (events: readonly EngineEvents['damageDealt'][]) => {
    const out: Record<string, number> = {}
    for (const d of events) out[d.enemy] = (out[d.enemy] ?? 0) + d.scaling
    return out
  }
  const anaxaRequests = () => requests.filter((r) => r.attacker.characterId === '1405')
  return { battle, requests, dealt, byAction, actions, skipped, act, q, endTurn, startTurn, start, types, scalingByEnemy, anaxaRequests }
}

const ids = (n: number) => Array.from({ length: n }, (_, i) => `enemy${i + 1}`)
const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0)

describe('anaxaScalings', () => {
  it('E0 is the Lv6 / Lv10 / Lv10 / Lv10 text, E3 raises Basic ATK and Ultimate, E5 the Skill and the Talent', () => {
    expect(anaxaScalings(0)).toEqual({ basic: 1, skill: 0.7, ult: 1.6, disclosure: 0.3 })
    expect(anaxaScalings(2)).toEqual(anaxaScalings(0))
    expect(anaxaScalings(3)).toEqual({ basic: 1.1, skill: 0.7, ult: 1.76, disclosure: 0.3 })
    expect(anaxaScalings(4)).toEqual(anaxaScalings(3))
    expect(anaxaScalings(5)).toEqual({ basic: 1.1, skill: 0.77, ult: 1.76, disclosure: 0.324 })
    expect(anaxaScalings(6)).toEqual(anaxaScalings(5))
  })
})

describe('the Weakness Type count (K28): weaknessTypes.ts', () => {
  it('the scenario count is 7 for "all", else the length of the list (a repeated element counts once)', () => {
    const count = (weaknesses: 'all' | Element[]) => scenarioWeaknessTypes(setup({ weaknesses }).battle)
    expect(count('all')).toBe(MAX_WEAKNESS_TYPES)
    expect(count(['Ice'])).toBe(1)
    expect(count(['Ice', 'Fire', 'Wind'])).toBe(3)
    expect(count(['Ice', 'Ice'])).toBe(1)
    expect(count([])).toBe(0)
  })

  it('a member with no registered count reads the scenario count', () => {
    const { battle } = setup({ weaknesses: ['Ice', 'Fire'], members: [anaxaMember(), allyMember('a')] })
    expect(weaknessTypesFor(battle, 'a', 'enemy1')).toBe(2)
    expect(weaknessTypesFor(battle, 'anaxa', 'enemy1')).toBe(2)
  })
})

describe('Qualitative Disclosure and Qualitative Shift under the default "all"', () => {
  it.each([1, 3, 5])('with %i enemies every enemy has 7 Types from the start: the DEF ignore and Disclosure are on in every request', (enemies) => {
    const { act, anaxaRequests, q, types } = setup({ enemies })
    expect(q('weakness_types')).toBe(7)
    expect(q('disclosure')).toBe(1)
    act.skill!.use()
    for (const request of anaxaRequests()) {
      expect(request.attacker.characterConditionals).toMatchObject({ enemyWeaknessTypes: 7, exposedNature: true, eruditionTeammateBuffs: true })
      expect(request.injectedBuffs).toBeUndefined()
      expect(request.enemy?.count).toBe(enemies)
    }
    for (const id of ids(enemies)) expect(types(id)).toBe(7)
  })

  it('a Skill is followed by the Talent\'s extra Skill, which costs no Skill Point; both price at Disclosure (1300 per 100%)', () => {
    const { battle, act, actions, dealt } = setup()
    battle.party.setEnergy('anaxa', 0)
    act.skill!.use()
    expect(actions.map((a) => [a.actor, a.action, a.kind])).toEqual([['anaxa', 'skill', 'skill'], ['anaxa', 'skill_extra', 'skill']])
    expect(battle.skillPoints).toBe(2)
    // 5 instances x 0.7 at 1300 per 100%, twice.
    expect(sum(dealt.map((d) => d.damage))).toBeCloseTo(2 * 5 * 0.7 * 1300, 6)
    // +6 energy per instance: 30 for the Skill, 30 for the extra Skill (IN-GAME CHECK).
    expect(battle.party.get('anaxa').energy).toBeCloseTo(60, 9)
  })

  it('the extra Skill is not followed by another, and a Basic ATK is followed by one', () => {
    const { battle, act, actions } = setup()
    act.basic!.use()
    expect(actions.map((a) => a.action)).toEqual(['basic', 'skill_extra'])
    expect(battle.skillPoints).toBe(4)
  })
})

describe('Skill: where the instances land (exact expected values)', () => {
  it('1 enemy: all five instances on it', () => {
    const { act, byAction, scalingByEnemy, actions } = setup({ enemies: 1, weaknesses: ['Ice'] })
    act.skill!.use()
    expect(scalingByEnemy(byAction[0]!)).toEqual({ enemy1: expect.closeTo(5 * 0.7, 12) })
    expect(actions[0]!.hitChance).toEqual({ enemy1: 1 })
  })

  it('3 enemies: the designated and the two covering instances reach each enemy once, the other two land at 1/3 each', () => {
    const { act, byAction, scalingByEnemy, actions } = setup({ enemies: 3, weaknesses: ['Ice'] })
    act.skill!.use()
    // Each enemy: 0.7 once, plus 2 free instances x 0.7 / 3. Total 3.5.
    const per = 0.7 + (2 * 0.7) / 3
    const by = scalingByEnemy(byAction[0]!)
    for (const id of ids(3)) expect(by[id]).toBeCloseTo(per, 12)
    expect(sum(Object.values(by))).toBeCloseTo(3.5, 12)
    // Every enemy is hit for certain (the covering instances reach the two others), so 3 enemies are hit in expectation.
    for (const id of ids(3)) expect(actions[0]!.hitChance[id]).toBeCloseTo(1, 12)
    expect(actions[0]!.expectedEnemiesHit).toBeCloseTo(3, 12)
  })

  it('5 enemies: each enemy is hit exactly once, with no instance left over', () => {
    const { act, byAction, scalingByEnemy, actions } = setup({ enemies: 5, weaknesses: ['Ice'] })
    act.skill!.use()
    const by = scalingByEnemy(byAction[0]!)
    for (const id of ids(5)) expect(by[id]).toBeCloseTo(0.7, 12)
    expect(actions[0]!.expectedEnemiesHit).toBeCloseTo(5, 12)
  })

  it('7 enemies (more than the instances can cover): the four added instances reach each of the 6 others with probability 4/6', () => {
    const { act, byAction, scalingByEnemy, actions } = setup({ enemies: 7, weaknesses: ['Ice'] })
    act.skill!.use()
    const by = scalingByEnemy(byAction[0]!)
    expect(by.enemy4).toBeCloseTo(0.7, 12) // the primary of 7 is the middle one
    expect(by.enemy1).toBeCloseTo((0.7 * 4) / 6, 12)
    expect(sum(Object.values(by))).toBeCloseTo(3.5, 12)
    expect(actions[0]!.hitChance.enemy1).toBeCloseTo(4 / 6, 12)
    expect(actions[0]!.hitChance.enemy4).toBe(1)
  })

  it('E5: 77% an instance; E0: 70%', () => {
    for (const [eidolon, multiple] of [[0, 0.7], [5, 0.77]] as const) {
      const { act, byAction, scalingByEnemy } = setup({ eidolon, enemies: 5, weaknesses: ['Ice'] })
      act.skill!.use()
      expect(scalingByEnemy(byAction[0]!).enemy3).toBeCloseTo(multiple, 12)
    }
  })

  it('toughness: the designated hit 30, each added instance 15 (Fribbels\' 10 + 5 per hit, times 3), whatever the enemy count', () => {
    // 1 enemy: 30 + 4 x 15 = 90, and the extra Skill (Disclosure after 5 implants) removes another 90.
    const one = setup({ enemies: 1, weaknesses: 'all' })
    one.act.skill!.use()
    expect(one.battle.enemies.toughness('enemy1')).toBe(profile.toughness - 180)
    // 5 enemies: the primary loses 30, each other enemy one instance of 15 (Disclosure is off: 2 Types).
    const five = setup({ enemies: 5, weaknesses: ['Wind'] })
    five.act.skill!.use()
    expect(five.battle.enemies.toughness('enemy3')).toBe(profile.toughness - 30)
    expect(five.battle.enemies.toughness('enemy1')).toBe(profile.toughness - 15)
  })

  it('the kernel is told the Skill has one more instance than the added ones (skillHits), and the enemy count', () => {
    const { act, anaxaRequests } = setup({ enemies: 3, weaknesses: ['Ice'] })
    act.skill!.use()
    expect(anaxaRequests()[0]!.attacker.characterConditionals!.skillHits).toBe(4)
    expect(anaxaRequests()[0]!.enemy?.count).toBe(3)
  })

  it('-1 Skill Point and +6 energy per instance (30); it cannot be used with none', () => {
    const { battle, act } = setup({ weaknesses: ['Ice'], enemies: 5 })
    battle.party.setEnergy('anaxa', 0)
    act.skill!.use()
    expect(battle.skillPoints).toBe(2)
    expect(battle.party.get('anaxa').energy).toBeCloseTo(30, 9)
    battle.spendSkillPoints(2)
    expect(act.skill!.canUse()).toBe(false)
  })
})

describe('Weakness implants (the Talent): the count of Types as an expected value', () => {
  it('3 enemies, [Ice]: each enemy ends the Skill at 1 + 1 (the designated or covering instance) + 2/3 (two free instances at 1/3) Types; Disclosure stays off', () => {
    const { act, types, q, actions } = setup({ enemies: 3, weaknesses: ['Ice'] })
    expect(types()).toBe(1)
    act.skill!.use()
    for (const id of ids(3)) expect(types(id)).toBeCloseTo(1 + 1 + 2 / 3, 12)
    expect(q('disclosure')).toBe(0)
    expect(actions.map((a) => a.action)).toEqual(['skill'])
  })

  it('5 enemies, [Ice]: one implant each, 2 Types', () => {
    const { act, types } = setup({ enemies: 5, weaknesses: ['Ice'] })
    act.skill!.use()
    for (const id of ids(5)) expect(types(id)).toBe(2)
  })

  it('1 enemy, [Ice]: the Skill leaves 5 implants (6 Types) and Disclosure, but casts no extra Skill (read before it, review AN-1); the next Basic ATK does', () => {
    const { act, types, q, actions } = setup({ enemies: 1, weaknesses: ['Ice'] })
    act.skill!.use()
    expect(actions.map((a) => a.action)).toEqual(['skill'])
    expect(types()).toBe(6)
    expect(q('disclosure')).toBe(1)
    act.basic!.use()
    expect(actions.map((a) => a.action)).toEqual(['skill', 'basic', 'skill_extra'])
    expect(types()).toBe(MAX_WEAKNESS_TYPES)
  })

  it('AN-1: Disclosure is read before the Basic ATK: 4 Types + the Basic\'s implant = 5 gives no extra Skill now, one after the next Basic ATK', () => {
    const { act, actions, q } = setup({ enemies: 1, weaknesses: ['Ice', 'Fire', 'Lightning', 'Quantum'] })
    act.basic!.use()
    expect(q('disclosure')).toBe(1)
    expect(actions.map((a) => a.action)).toEqual(['basic'])
    act.basic!.use()
    expect(actions.map((a) => a.action)).toEqual(['basic', 'basic', 'skill_extra'])
  })

  it('1 enemy: the instances see the Types the earlier ones implanted; the fifth instance (5 Types) is the first in Disclosure', () => {
    const { act, anaxaRequests } = setup({ enemies: 1, weaknesses: ['Ice'] })
    act.skill!.use()
    const seen = anaxaRequests().map((r) => [r.attacker.characterConditionals!.enemyWeaknessTypes, r.attacker.characterConditionals!.exposedNature])
    // Qualitative Shift: the DEF ignore is 4% a Type (the kernel's `enemyWeaknessTypes`), read at its own count each time.
    expect(seen).toEqual([[1, false], [2, false], [3, false], [4, false], [5, true]])
  })

  it('a fraction of a Type is kept: each instance of 3 enemies [Ice, Fire, Lightning] is priced at the state the earlier ones left', () => {
    const { act, anaxaRequests } = setup({ enemies: 3, weaknesses: ['Ice', 'Fire', 'Lightning'] })
    act.skill!.use()
    const priced = anaxaRequests().map((r) => ({
      types: r.attacker.characterConditionals!.enemyWeaknessTypes as number,
      disclosure: (r.injectedBuffs ?? []).find((b) => b.stat === 'DMG_PERCENT')?.value ?? 0,
      on: r.attacker.characterConditionals!.exposedNature,
    }))
    // The designated hit and the covering call: 3 Types. The first free instance: 3 + 1 implant = 4, no Disclosure (needs 5).
    // The second free instance: 4 + 1/3, and Disclosure at the chance the first free instance landed on the enemy: 1/3 of 30%.
    // No extra Skill follows: Disclosure was off before the Skill (review AN-1).
    expect(priced[0]).toEqual({ types: 3, disclosure: 0, on: false })
    expect(priced[1]).toEqual({ types: 4, disclosure: 0, on: false })
    expect(priced[2]!.types).toBeCloseTo(4 + 1 / 3, 12)
    expect(priced[2]!.disclosure).toBeCloseTo(0.3 / 3, 12)
    expect(priced.every((p) => p.on === false)).toBe(true)
  })

  it('the extra Skill is priced in the state that triggers it (3 enemies, 3 Types, then a Basic ATK, w = 5/9): E[Types | 5+ before] = 5.2, 6.2 after the Basic\'s implant, 7 after its own; the others unconditioned', () => {
    const { act, actions, byAction, anaxaRequests } = setup({ enemies: 3, weaknesses: ['Ice', 'Fire', 'Lightning'] })
    act.skill!.use()
    act.basic!.use()
    expect(actions.map((a) => a.action)).toEqual(['skill', 'basic', 'skill_extra'])
    const w = 5 / 9
    // Before the Basic ATK the target has 4 + Bin(2, 1/3) Types: in Disclosure with 5/9, and given that 5 (4/5) or 6 (1/5). The Basic's
    // own implant moves that to 6.2; the extra Skill's designated hit sees 6.2 with Disclosure certain, its next hit 7 (capped).
    const primary = anaxaRequests().map((r) => r.attacker.characterConditionals!).filter((c) => c.exposedNature === true)
    expect(primary.map((c) => c.enemyWeaknessTypes as number).slice(0, 2)).toEqual([expect.closeTo(6.2, 12), 7])
    // Its damage in the extra Skill: w x (0.7 + 2 x 0.7 / 3) at 1300 per 100% (no 30% x w shortfall).
    const extra = byAction[2]!.filter((d) => d.enemy === 'enemy2')
    expect(sum(extra.map((d) => d.damage))).toBeCloseTo(w * (0.7 + (2 * 0.7) / 3) * 1300, 6)
    // The others keep their own chance of being in Disclosure (5/9 of 30%): priced below 1300 per 100%.
    const other = byAction[2]!.filter((d) => d.enemy === 'enemy1')
    expect(sum(other.map((d) => d.damage)) / sum(other.map((d) => d.scaling))).toBeLessThan(1300)
  })

  it('the extra Skill is cast at the Disclosure chance (K21): 5/9 of the damage, toughness, energy and implants, and its hit chance is 5/9 everywhere', () => {
    const { battle, act, actions, byAction, scalingByEnemy, requests } = setup({ enemies: 3, weaknesses: ['Ice', 'Fire', 'Lightning'] })
    battle.party.setEnergy('anaxa', 0)
    act.skill!.use()
    act.basic!.use()
    expect(actions.map((a) => a.action)).toEqual(['skill', 'basic', 'skill_extra'])
    const w = 5 / 9
    const by = scalingByEnemy(byAction[2]!)
    for (const id of ids(3)) expect(by[id]).toBeCloseTo(w * (0.7 + (2 * 0.7) / 3), 12)
    // All or nothing: every enemy is hit exactly when the extra Skill is cast, not at independent chances per instance.
    for (const id of ids(3)) expect(actions[2]!.hitChance[id]).toBeCloseTo(w, 12)
    // Skill 30, Basic ATK 20 + 10, the extra Skill 30 x w.
    expect(battle.party.get('anaxa').energy).toBeCloseTo(30 + 30 + 30 * w, 9)
    expect(battle.skillPoints).toBe(3)
    // The first Skill's own hits: 3 Types, no Disclosure, no injected bonus; the first Skill hit in the kernel at price 1000.
    const first = requests.find((r) => r.attacker.characterId === '1405')!
    expect(first.attacker.characterConditionals).toMatchObject({ enemyWeaknessTypes: 3, exposedNature: false })
    expect(first.injectedBuffs).toBeUndefined()
  })

  it('a partial Disclosure is its DMG bonus times the chance, injected (exposedNature stays off)', () => {
    // 7 enemies, 4 Types: after one Skill an enemy that is not the primary has an implant with probability 4/6, so it is in
    // Disclosure (5 Types) with that chance: a bonus of 0.3 x 4/6 = 0.2, which the second Skill's covering instances see.
    const { act, anaxaRequests } = setup({ enemies: 7, weaknesses: ['Ice', 'Fire', 'Lightning', 'Quantum'] })
    act.skill!.use()
    act.skill!.use()
    const injected = anaxaRequests().filter((r) => (r.injectedBuffs ?? []).some((b) => b.stat === 'DMG_PERCENT'))
    expect(injected.length).toBeGreaterThan(0)
    const buff = injected[0]!.injectedBuffs!.find((b) => b.stat === 'DMG_PERCENT')!
    expect(buff.value).toBeCloseTo(0.3 * (4 / 6), 12)
    expect(buff.target).toBe('self')
    expect(injected[0]!.attacker.characterConditionals!.exposedNature).toBe(false)
  })

  it('an implant lasts for 3 of its enemy\'s turns, counted at the end of each', () => {
    const { act, types, endTurn } = setup({ enemies: 5, weaknesses: ['Ice'] })
    act.skill!.use()
    expect(types('enemy1')).toBe(2)
    expect(types('enemy2')).toBe(2)
    endTurn('enemy1')
    endTurn('enemy1')
    expect(types('enemy1')).toBe(2)
    endTurn('enemy1')
    expect(types('enemy1')).toBe(1)
    // Another enemy's turns count for that enemy only.
    expect(types('enemy2')).toBe(2)
  })

  it('an implant put on during its own enemy turn (an Ultimate between its action and its end) does not count that turn: 3 more turns follow', () => {
    const { battle, act, types, endTurn } = setup({ enemies: 1, weaknesses: ['Ice'] })
    const during = { unit: 'enemy1', serial: 777, index: 1, at: 0, cycle: 1 } satisfies TurnInfo
    Object.defineProperty(battle.timeline, 'activeTurn', { get: () => during })
    act.basic!.use()
    expect(types()).toBe(2)
    battle.timeline.bus.emit('turnEnd', during)
    endTurn('enemy1')
    endTurn('enemy1')
    expect(types()).toBe(2)
    endTurn('enemy1')
    expect(types()).toBe(1)
  })

  it('the E1-less Basic ATK implants 1 Type on its target (chance 1)', () => {
    const { act, types } = setup({ enemies: 3, weaknesses: ['Ice'] })
    act.basic!.use()
    expect(types('enemy2')).toBe(2)
    expect(types('enemy1')).toBe(1)
  })

  it('implants count as a debuff on the enemy (one marker each); a hit at a chance leaves it at that chance', () => {
    const { act, actions, battle } = setup({ enemies: 7, weaknesses: ['Ice'] })
    act.skill!.use()
    expect(actions[0]!.debuffed).toHaveLength(7)
    expect(actions[0]!.debuffChance.enemy4).toBe(1)
    expect(actions[0]!.debuffChance.enemy1).toBeCloseTo(4 / 6, 12)
    expect(battle.debuffChance('enemy4')).toBe(1)
  })
})

describe('Sublimation (the Ultimate) and the Control RES rule (K29)', () => {
  const ultimate = (o: Options = {}) => {
    const s = setup(o)
    s.battle.party.setEnergy('anaxa', 140)
    s.act.ultimate!.use()
    return s
  }

  it('costs 140 energy, gives 5 back, and deals 160% to all enemies (E3: 176%), 60 toughness each, before any Disclosure matters', () => {
    const { battle, act, byAction, scalingByEnemy } = ultimate({ enemies: 3, weaknesses: ['Ice'] })
    expect(battle.party.get('anaxa').energy).toBeCloseTo(5, 9)
    expect(act.ultimate!.canUse()).toBe(false)
    const by = scalingByEnemy(byAction[0]!)
    for (const id of ids(3)) expect(by[id]).toBeCloseTo(1.6, 12)
    // The scenario's weakness list has no Wind, but Sublimation gives every Type, so the toughness is removed.
    for (const id of ids(3)) expect(battle.enemies.toughness(id)).toBe(profile.toughness - 60)
    const e3 = ultimate({ eidolon: 3, enemies: 3, weaknesses: ['Ice'] })
    expect(e3.scalingByEnemy(e3.byAction[0]!).enemy1).toBeCloseTo(1.76, 12)
  })

  it('the hit already sees 7 Types and Disclosure (Sublimation first); Sublimation does not remove the Wind RES (review AN-2)', () => {
    const { anaxaRequests, act, battle } = ultimate({ enemies: 3, weaknesses: ['Ice'] })
    const request = anaxaRequests()[0]!
    expect(request.attacker.characterConditionals).toMatchObject({ enemyWeaknessTypes: 7, exposedNature: true })
    // Data: `MAvatar_Anaxa_00_UltraDebuff` stacks Weaknesses and has no RES task, so nothing cancels the profile's RES.
    expect(request.injectedBuffs).toBeUndefined()
    // Nor on a later hit while Sublimation holds.
    battle.gainSkillPoints(1)
    act.basic!.use()
    for (const r of anaxaRequests().slice(1)) expect((r.injectedBuffs ?? []).filter((b) => b.stat === 'RES_PEN')).toEqual([])
  })

  it('Sublimation is a debuff on every enemy, until the start of that enemy\'s turn; all seven Types hold until then', () => {
    const { battle, actions, types, startTurn } = ultimate({ enemies: 3, weaknesses: ['Ice'] })
    expect(actions[0]!.debuffed).toEqual(ids(3))
    for (const id of ids(3)) {
      expect(battle.timeline.modifiers.get(id, 'anaxa.sublimation')!.debuff).toBe(true)
      expect(types(id)).toBe(7)
    }
    startTurn('enemy2')
    expect(battle.timeline.modifiers.has('enemy2', 'anaxa.sublimation')).toBe(false)
    expect(battle.timeline.modifiers.has('enemy1', 'anaxa.sublimation')).toBe(true)
    // After it ends: 1 Type of the scenario plus the Ultimate hit's implant. Data (`TAvatar_Anaxa_00_AddWeakness`, review AN-7): with
    // every Type held, the odds are 0.000999 for each Type held but not innately and 0 for an innate one, so the implant is one of
    // the 6 non-innate Types, none implanted yet: a new Type for certain (the kit read 6 of 7 until 2026-12-09).
    expect(types('enemy2')).toBe(2)
    expect(types('enemy1')).toBe(7)
  })

  it('AN-7: an implant in Sublimation is a new Type only where no live implant holds its Type: (6 - 1) / 6 after one implant on [Ice]', () => {
    const { battle, act, types, startTurn } = setup({ enemies: 1, weaknesses: ['Ice'] })
    act.basic!.use()
    expect(types()).toBe(2)
    battle.party.setEnergy('anaxa', 140)
    act.ultimate!.use()
    startTurn('enemy1')
    // 1 innate + the Basic's implant + the Ultimate's at 5/6 (it renews the Basic's Type with 1/6: a renewal is not modelled).
    expect(types()).toBeCloseTo(2 + 5 / 6, 12)
  })

  it('an enemy in Sublimation still takes its turn: the state ends at the start of the turn, then it attacks (data OnPhase1; J3 0:42)', () => {
    const { battle, skipped, startTurn } = ultimate({ enemies: 2 })
    // Data `MAvatar_Anaxa_00_UltraDebuff`: `OnPhase1` removes the modifier (and its DisableAction) before the turn's action.
    expect(battle.enemies.willSkipTurn('enemy1')).toBe(false)
    expect(battle.enemies.willSkipTurn('enemy2')).toBe(false)
    const attacks: string[] = []
    battle.timeline.bus.on('enemyAttack', (a) => attacks.push(a.enemy))
    startTurn('enemy1')
    expect(battle.timeline.modifiers.has('enemy1', 'anaxa.sublimation')).toBe(false)
    battle.enemies.takeTurn({ unit: 'enemy1', serial: 900, index: 1, at: 0, cycle: 1 })
    expect(skipped).toEqual([])
    expect(attacks).toEqual(['enemy1'])
    // The other enemy keeps the state until its own turn starts.
    expect(battle.timeline.modifiers.has('enemy2', 'anaxa.sublimation')).toBe(true)
  })

  it('"unable to take action" blocks actions OUTSIDE its turn while Sublimation holds, with Control RES 0 only (Enemies.canActOutOfTurn; AN-C6)', () => {
    const { battle, startTurn } = ultimate({ enemies: 2 })
    expect(battle.enemies.canActOutOfTurn('enemy1')).toBe(false)
    startTurn('enemy1')
    expect(battle.enemies.canActOutOfTurn('enemy1')).toBe(true)
    expect(battle.enemies.canActOutOfTurn('enemy2')).toBe(false)
    const controlled = ultimate({ enemies: 1, profile: { ...profile, controlRes: 0.5 } })
    expect(controlled.battle.enemies.canActOutOfTurn('enemy1')).toBe(true)
  })

  it('Control RES changes nothing the engine models: an enemy with 0.5 gets the same debuff and acts too', () => {
    const controlled: EnemyProfile = { ...profile, controlRes: 0.5 }
    const { battle, skipped, actions } = ultimate({ enemies: 2, profile: controlled })
    expect(battle.enemies.willSkipTurn('enemy1')).toBe(false)
    expect(actions[0]!.debuffed).toEqual(ids(2))
    battle.enemies.takeTurn({ unit: 'enemy1', serial: 900, index: 1, at: 0, cycle: 1 })
    expect(skipped).toEqual([])
  })

  it('the Ultimate is not followed by an extra Skill', () => {
    const { actions } = ultimate()
    expect(actions.map((a) => a.action)).toEqual(['ultimate'])
  })
})

describe('Traces', () => {
  it('Roaming Signifier: Basic ATK +20 and +10 energy, scaled by Energy Regeneration Rate', () => {
    const plain = setup({ weaknesses: ['Ice'], enemies: 5 })
    plain.battle.party.setEnergy('anaxa', 0)
    plain.act.basic!.use()
    expect(plain.battle.party.get('anaxa').energy).toBeCloseTo(30, 9)
    const err = setup({ weaknesses: ['Ice'], enemies: 5, energyRegen: 0.1 })
    err.battle.party.setEnergy('anaxa', 0)
    err.act.basic!.use()
    expect(err.battle.party.get('anaxa').energy).toBeCloseTo(33, 9)
  })

  it('Roaming Signifier: at the start of his turn +30 energy when no enemy is in Disclosure, none when one is (and none under "all")', () => {
    const off = setup({ weaknesses: ['Ice'], enemies: 3 })
    off.battle.party.setEnergy('anaxa', 0)
    off.startTurn('anaxa')
    expect(off.battle.party.get('anaxa').energy).toBeCloseTo(30, 9)
    const all = setup({ enemies: 3 })
    all.battle.party.setEnergy('anaxa', 0)
    all.startTurn('anaxa')
    expect(all.battle.party.get('anaxa').energy).toBe(0)
    // Another unit's turn does nothing.
    const other = setup({ weaknesses: ['Ice'], members: [anaxaMember(), allyMember('a')] })
    other.battle.party.setEnergy('anaxa', 0)
    other.startTurn('a')
    expect(other.battle.party.get('anaxa').energy).toBe(0)
  })

  it('Roaming Signifier with a fractional Disclosure: 30 x the chance that no enemy is in it', () => {
    const { battle, act, startTurn } = setup({ enemies: 3, weaknesses: ['Ice', 'Fire', 'Lightning'] })
    act.skill!.use()
    // After the Skill every enemy has 4 + Bin(2, 1/3) Types: in Disclosure with 5/9 (no extra Skill: it was off before the Skill).
    battle.party.setEnergy('anaxa', 0)
    const chance = battle.member('anaxa').instance.quantities!.disclosure!() as number
    expect(chance).toBeCloseTo(5 / 9, 12)
    startTurn('anaxa')
    // All three enemies share one chance (the kit treats them as independent).
    expect(battle.party.get('anaxa').energy).toBeCloseTo(30 * (1 - chance) ** 3, 9)
  })

  it('Imperative Hiatus: the kernel is told to apply it; the kit counts the Erudition characters by path', () => {
    const solo = setup({ members: [anaxaMember(), allyMember('a', 'Hunt')] })
    expect(solo.q('erudition_members')).toBe(1)
    const duo = setup({ members: [anaxaMember(), allyMember('a', 'Erudition')] })
    expect(duo.q('erudition_members')).toBe(2)
    duo.act.skill!.use()
    expect(duo.anaxaRequests()[0]!.attacker.characterConditionals!.eruditionTeammateBuffs).toBe(true)
    duo.battle.member('a').instance.actions.basic!.use()
    const teammate = duo.requests.find((r) => r.attacker.characterId === 'ally')!.teammates.find((t) => t.characterId === '1405')!
    expect(teammate.characterConditionals).toMatchObject({ eruditionTeammateBuffs: true })
  })

  it('Qualitative Shift: the kernel gets the enemy\'s expected Type count for the 4% a Type DEF ignore', () => {
    const { act, anaxaRequests } = setup({ enemies: 3, weaknesses: ['Ice'] })
    act.skill!.use()
    const counts = anaxaRequests().map((r) => r.attacker.characterConditionals!.enemyWeaknessTypes as number)
    // Designated hit: 1 Type. The covering call: 1 (they are not touched before). The free instances see 1 + 1 (+ a third at 1/3).
    expect(counts[0]).toBe(1)
    expect(counts.some((c) => c > 1 && c < 3)).toBe(true)
  })
})

describe('Technique', () => {
  it('on, with a list without Wind: every enemy gets a Wind implant, 1 more Type for 3 turns; off or with Wind weak: nothing', () => {
    const on = setup({ enemies: 3, weaknesses: ['Ice'], techniques: true })
    on.start()
    for (const id of ids(3)) expect(on.types(id)).toBe(2)
    const off = setup({ enemies: 3, weaknesses: ['Ice'], techniques: false })
    off.start()
    for (const id of ids(3)) expect(off.types(id)).toBe(1)
    const wind = setup({ enemies: 3, weaknesses: ['Ice', 'Wind'], techniques: true })
    wind.start()
    for (const id of ids(3)) expect(wind.types(id)).toBe(2)
    const all = setup({ enemies: 3, techniques: true })
    all.start()
    for (const id of ids(3)) expect(all.types(id)).toBe(7)
  })

  it('it lasts 3 of the enemy\'s turns', () => {
    const { types, start, endTurn } = setup({ enemies: 1, weaknesses: ['Ice'], techniques: true })
    start()
    endTurn('enemy1')
    endTurn('enemy1')
    expect(types()).toBe(2)
    endTurn('enemy1')
    expect(types()).toBe(1)
  })
})

describe('Eidolons', () => {
  it('E1: after the first Skill +1 Skill Point (once); Skill hits lower DEF 16% for 2 turns, a debuff, for him and the team', () => {
    const { battle, act, anaxaRequests, requests, endTurn } = setup({ eidolon: 1, enemies: 3, weaknesses: ['Ice'], members: [anaxaMember(1), allyMember('a')] })
    act.skill!.use()
    // 3 - 1 + 1.
    expect(battle.skillPoints).toBe(3)
    act.skill!.use()
    expect(battle.skillPoints).toBe(2)
    for (const id of ids(3)) {
      const marker = battle.timeline.modifiers.get(id, 'anaxa.e1_def_down')!
      expect(marker.debuff).toBe(true)
      expect(marker.chance).toBe(1)
      expect(marker.turnsLeft).toBe(2)
    }
    // The next requests see the debuff: his own and a teammate's.
    battle.member('a').instance.actions.basic!.use()
    const ally = requests.filter((r) => r.attacker.characterId === 'ally').at(-1)!
    expect(ally.teammates.find((t) => t.characterId === '1405')!.characterConditionals).toMatchObject({ e1DefPen: true })
    expect(anaxaRequests()[0]!.attacker.characterConditionals!.e1DefPen).toBe(false) // the very first hit, before any debuff
    endTurn('enemy1')
    endTurn('enemy1')
    expect(battle.timeline.modifiers.has('enemy1', 'anaxa.e1_def_down')).toBe(false)
    expect(battle.timeline.modifiers.has('enemy2', 'anaxa.e1_def_down')).toBe(true)
  })

  it('E1: the DEF debuff builds hit by hit: with 1 enemy the instances after the first are priced with it', () => {
    const { act, anaxaRequests } = setup({ eidolon: 1, enemies: 1, weaknesses: ['Ice'] })
    act.skill!.use()
    const flags = anaxaRequests().slice(0, 5).map((r) => r.attacker.characterConditionals!.e1DefPen)
    expect(flags).toEqual([false, true, true, true, true])
  })

  it('E1: a hit at a chance is a debuff at that chance (7 enemies: 4/6 on those the added instances may miss)', () => {
    const { act, battle } = setup({ eidolon: 1, enemies: 7, weaknesses: ['Ice'] })
    act.skill!.use()
    expect(battle.timeline.modifiers.get('enemy4', 'anaxa.e1_def_down')!.chance).toBe(1)
    expect(battle.timeline.modifiers.get('enemy1', 'anaxa.e1_def_down')!.chance).toBeCloseTo(4 / 6, 12)
  })

  it('E1: without it nothing of the kind', () => {
    const { act, battle, anaxaRequests } = setup({ eidolon: 0, enemies: 3, weaknesses: ['Ice'] })
    act.skill!.use()
    expect(battle.timeline.modifiers.has('enemy1', 'anaxa.e1_def_down')).toBe(false)
    expect(battle.skillPoints).toBe(2)
    expect(anaxaRequests()[0]!.attacker.characterConditionals!.e1DefPen).toBe(false)
  })

  it('E1: when the first Skill is an extra Skill cast at a chance, the Skill Point comes at that chance, and the rest later', () => {
    // 1 enemy, 4 Types: the first Basic ATK takes it to 5 (no extra Skill: Disclosure is read before the ability); the second
    // Basic ATK is followed by the extra Skill with certainty, which is the first Skill: +1.
    const { battle, act } = setup({ eidolon: 1, enemies: 1, weaknesses: ['Ice', 'Fire', 'Lightning', 'Quantum'] })
    act.basic!.use()
    expect(battle.skillPoints).toBe(3 + 1)
    battle.spendSkillPoints(2) // room under the cap of 5
    act.basic!.use()
    expect(battle.skillPoints).toBe(2 + 1 + 1)
    act.skill!.use() // -1, and the first-Skill point is spent already
    expect(battle.skillPoints).toBe(3)
    // At a chance: E2 + Technique on 1 enemy with 3 Types: E2's implant (4 Types), then the Wind implant at 1 - 1/4 = 3/4. The first
    // Basic ATK reads Disclosure at 3/4, so the extra Skill (the first Skill) gives 3/4 of the point, and the next Skill the rest.
    const partial = setup({ eidolon: 2, enemies: 1, weaknesses: ['Ice', 'Fire', 'Lightning'], techniques: true })
    partial.start()
    partial.act.basic!.use()
    expect(partial.battle.skillPoints).toBeCloseTo(3 + 1 + 0.75, 12)
    partial.act.skill!.use()
    expect(partial.battle.skillPoints).toBeCloseTo(3 + 1 + 0.75 - 1 + 0.25, 12)
  })

  it('E2: enemies get one implant and All-Type RES -20% (a debuff) at the start of battle; E1 alone does not', () => {
    const e2 = setup({ eidolon: 2, enemies: 3, weaknesses: ['Ice'], members: [anaxaMember(2), allyMember('a')] })
    e2.start()
    for (const id of ids(3)) {
      expect(e2.types(id)).toBe(2)
      expect(e2.battle.timeline.modifiers.get(id, 'anaxa.e2_res_down')!.debuff).toBe(true)
    }
    e2.battle.member('a').instance.actions.basic!.use()
    const ally = e2.requests.find((r) => r.attacker.characterId === 'ally')!
    expect(ally.teammates.find((t) => t.characterId === '1405')!.characterConditionals).toMatchObject({ e2ResPen: true })
    e2.act.basic!.use()
    expect(e2.anaxaRequests()[0]!.attacker.characterConditionals!.e2ResPen).toBe(true)
    const e1 = setup({ eidolon: 1, enemies: 3, weaknesses: ['Ice'] })
    e1.start()
    expect(e1.types('enemy1')).toBe(1)
    expect(e1.battle.timeline.modifiers.has('enemy1', 'anaxa.e2_res_down')).toBe(false)
  })

  it('E2 with the Technique: the Wind implant adds a Type only when E2\'s random implant did not take Wind (5/6 with 1 Type known)', () => {
    const { types, start } = setup({ eidolon: 2, enemies: 1, weaknesses: ['Ice'], techniques: true })
    start()
    // 1 + 1 (E2, certain) + 5/6 (the Technique's Wind, unless E2's random implant was Wind: 1 of the 6 lacking Types).
    expect(types()).toBeCloseTo(1 + 1 + 5 / 6, 12)
  })

  it('E2 under "all": nothing changes the 7 Types', () => {
    const { types, start } = setup({ eidolon: 2, enemies: 3, techniques: true })
    start()
    expect(types('enemy2')).toBe(7)
  })

  it('E3: Basic ATK 110% and Ultimate 176%; E5: Skill 77% and Disclosure 32.4%', () => {
    const e3 = setup({ eidolon: 3, enemies: 5, weaknesses: ['Ice'] })
    e3.act.basic!.use()
    expect(e3.dealt[0]!.scaling).toBeCloseTo(1.1, 12)
    const e5 = setup({ eidolon: 5, enemies: 3, weaknesses: ['Ice', 'Fire', 'Lightning'], members: [anaxaMember(5)] })
    e5.act.skill!.use()
    // The second free instance is in Disclosure at 1/3 (see the test of fractional Types): 32.4% x 1/3.
    const buff = e5.anaxaRequests().flatMap((r) => r.injectedBuffs ?? []).find((b) => b.stat === 'DMG_PERCENT')
    expect(buff!.value).toBeCloseTo(0.324 / 3, 12)
  })

  it('E4: each Skill gives ATK +30% for 2 turns, 2 stacks, and the Skill that gives it is priced with it', () => {
    const { battle, act, anaxaRequests, endTurn, q } = setup({ eidolon: 4, enemies: 5, weaknesses: ['Ice'], members: [anaxaMember(4)] })
    expect(q('e4_stacks')).toBe(0)
    act.skill!.use()
    expect(q('e4_stacks')).toBe(1)
    expect(anaxaRequests()[0]!.attacker.characterConditionals!.e4AtkBuffStacks).toBe(1)
    act.skill!.use()
    expect(q('e4_stacks')).toBe(2)
    battle.gainSkillPoints(5)
    act.skill!.use()
    expect(q('e4_stacks')).toBe(2)
    // 2 turns of his own, counted at the end of each (not the turn it was applied in, which is outside any turn here).
    endTurn('anaxa')
    expect(q('e4_stacks')).toBe(2)
    endTurn('anaxa')
    expect(q('e4_stacks')).toBe(0)
  })

  it('E4: the extra Skill, cast at a chance, adds that share of a stack (3 enemies, 3 Types, a Skill then a Basic ATK: 5/9)', () => {
    const { act, q } = setup({ eidolon: 4, enemies: 3, weaknesses: ['Ice', 'Fire', 'Lightning'], members: [anaxaMember(4)] })
    act.skill!.use()
    expect(q('e4_stacks')).toBe(1)
    act.basic!.use()
    expect(q('e4_stacks')).toBeCloseTo(1 + 5 / 9, 12)
  })

  it('E4: below E4 the kernel gets no stacks', () => {
    const { act, anaxaRequests } = setup({ eidolon: 3, enemies: 5, weaknesses: ['Ice'], members: [anaxaMember(3)] })
    act.skill!.use()
    expect(anaxaRequests()[0]!.attacker.characterConditionals!.e4AtkBuffStacks).toBe(0)
  })

  it('E6: his DMG x1.3 and both Hiatus effects are on for him and the team', () => {
    const e6 = setup({ eidolon: 6, enemies: 5, weaknesses: ['Ice'], members: [anaxaMember(6), allyMember('a')] })
    e6.act.skill!.use()
    expect(e6.anaxaRequests()[0]!.attacker.characterConditionals).toMatchObject({ e6Buffs: true })
    e6.battle.member('a').instance.actions.basic!.use()
    const ally = e6.requests.find((r) => r.attacker.characterId === 'ally')!
    expect(ally.teammates.find((t) => t.characterId === '1405')!.characterConditionals).toMatchObject({ e6Buffs: true })
    const e5 = setup({ eidolon: 5, enemies: 5, weaknesses: ['Ice'] })
    e5.act.skill!.use()
    expect(e5.anaxaRequests()[0]!.attacker.characterConditionals!.e6Buffs).toBe(false)
  })
})

describe('Cyrene: Ode to Reason (the SP and the advance are Cyrene\'s kit)', () => {
  const withOde = (o: Options = {}) => {
    const s = setup({ members: [anaxaMember(o.eidolon ?? 0), allyMember('a', 'Erudition'), cyreneStub], ...o })
    s.battle.setCyreneEffect('anaxa', true, 'cyrene')
    return s
  }

  it('the Skill has 3 more instances (8 in all): 5 enemies get 0.7 once, the 3 leftover instances land at 1/5 each', () => {
    const { act, byAction, scalingByEnemy, anaxaRequests } = withOde({ enemies: 5, weaknesses: ['Ice'] })
    act.skill!.use()
    const by = scalingByEnemy(byAction[0]!)
    // 0.7 + 3 x 0.7 / 5 = 1.12 on every enemy; the total is 8 x 0.7 = 5.6.
    for (const id of ids(5)) expect(by[id]).toBeCloseTo(1.12, 12)
    expect(sum(Object.values(by))).toBeCloseTo(5.6, 12)
    expect(anaxaRequests()[0]!.attacker.characterConditionals!.skillHits).toBe(7)
  })

  it('Skill energy is 6 per base hit: 30 with the Ode too (its 3 extra bounces carry SPHitRatio 0, review AN-5), 30 without', () => {
    // Read the energy when the Skill itself resolves (the Talent's extra Skill, at a chance, comes after).
    const afterFirst = (s: ReturnType<typeof setup>) => {
      let energy = NaN
      s.battle.timeline.bus.on('actionUsed', () => { if (Number.isNaN(energy)) energy = s.battle.party.get('anaxa').energy })
      s.battle.party.setEnergy('anaxa', 0)
      s.act.skill!.use()
      return energy
    }
    expect(afterFirst(withOde({ enemies: 5, weaknesses: ['Ice'] }))).toBeCloseTo(30, 9)
    expect(afterFirst(setup({ enemies: 5, weaknesses: ['Ice'] }))).toBeCloseTo(30, 9)
  })

  it('without the Ode a Skill has 5 instances again', () => {
    const { act, byAction, scalingByEnemy, battle } = withOde({ enemies: 5, weaknesses: ['Ice'] })
    battle.setCyreneEffect('anaxa', false, 'cyrene')
    act.skill!.use()
    expect(sum(Object.values(scalingByEnemy(byAction[0]!)))).toBeCloseTo(3.5, 12)
  })

  it('the first Basic ATK or Skill gives True Knowledge (also to the action that gives it), until the start of his next turn', () => {
    const { act, battle, anaxaRequests, q, startTurn } = withOde({ enemies: 5, weaknesses: ['Ice'] })
    expect(q('true_knowledge')).toBe(false)
    act.basic!.use()
    expect(q('true_knowledge')).toBe(true)
    // The Basic ATK's own request already carries the effect (IN-GAME CHECK).
    expect(anaxaRequests()[0]!.attacker.characterConditionals!.cyreneSpecialEffect).toBe(true)
    // Cyrene's kit ends the effect after his turn; True Knowledge stays until his next turn starts.
    battle.setCyreneEffect('anaxa', false, 'cyrene')
    expect(q('true_knowledge')).toBe(true)
    startTurn('anaxa')
    expect(q('true_knowledge')).toBe(false)
  })

  it('it reaches the Erudition teammates through his teammate state, and only while it holds', () => {
    const { act, battle, startTurn } = withOde({ enemies: 5, weaknesses: ['Ice'] })
    const allyHit = () => battle.member('anaxa').instance.teammateState(battle.member('a'), 'enemy1').characterConditionals!
    expect(allyHit().cyreneSpecialEffect).toBe(false)
    act.skill!.use()
    expect(allyHit().cyreneSpecialEffect).toBe(true)
    startTurn('anaxa')
    expect(allyHit().cyreneSpecialEffect).toBe(false)
  })

  it('True Knowledge is given once per Ode window: a second action in the same turn does not renew it; a new window gives it again', () => {
    const { act, battle, q, startTurn } = withOde({ enemies: 5, weaknesses: ['Ice'] })
    const t1 = { unit: 'anaxa', serial: 500, index: 1, at: 0, cycle: 1 } satisfies TurnInfo
    battle.timeline.bus.emit('turnStart', t1)
    act.basic!.use()
    const first = battle.timeline.modifiers.get('anaxa', 'anaxa.true_knowledge')
    expect(first).toBeDefined()
    act.basic!.use()
    expect(battle.timeline.modifiers.get('anaxa', 'anaxa.true_knowledge')).toBe(first)
    battle.setCyreneEffect('anaxa', false, 'cyrene')
    startTurn('anaxa')
    expect(q('true_knowledge')).toBe(false)
    act.basic!.use() // prices with the effect off: the window is seen to be closed
    battle.setCyreneEffect('anaxa', true, 'cyrene')
    act.basic!.use()
    expect(q('true_knowledge')).toBe(true)
  })

  it('the Talent\'s extra Skill in the Ode turn also has the 3 more instances (IN-GAME CHECK)', () => {
    const { act, byAction } = withOde({ enemies: 1 })
    act.basic!.use()
    // The extra Skill: 8 instances on the one enemy.
    expect(sum(byAction[1]!.map((d) => d.scaling))).toBeCloseTo(8 * 0.7, 12)
  })
})

describe('Anaxa: other facts', () => {
  it('Basic ATK: +1 Skill Point, 100% on the primary target, toughness 30', () => {
    const { battle, act, dealt } = setup({ enemies: 3, weaknesses: ['Wind'] })
    act.basic!.use()
    expect(battle.skillPoints).toBe(4)
    expect(dealt[0]!.enemy).toBe('enemy2')
    expect(dealt[0]!.scaling).toBe(1)
    expect(battle.enemies.toughness('enemy2')).toBe(profile.toughness - 30)
  })

  it('he is Erudition, Wind, 140 energy, written for the original kit only', () => {
    expect(Anaxa.path).toBe('Erudition')
    expect(Anaxa.element).toBe('Wind')
    expect(Anaxa.maxEnergy).toBe(140)
    expect(Anaxa.abilityVersions).toEqual([0])
  })

  it('Disclosure is off while he is downed: no bonus, no extra Skill', () => {
    const { battle, q } = setup({ enemies: 1, members: [anaxaMember(), allyMember('a')] })
    expect(q('disclosure')).toBe(1)
    battle.party.takeDamage('anaxa', 10_000_000, 'enemy1')
    expect(battle.party.get('anaxa').downed).toBe(true)
    expect(q('disclosure')).toBe(0)
  })
})

describe('stages: enemies entering in a later wave (2026-12-04)', () => {
  it('E2 applies to the enemies of each new wave, as at the start of battle', () => {
    const e2 = setup({ eidolon: 2, enemies: 3, weaknesses: ['Ice'], members: [anaxaMember(2), allyMember('a')] })
    e2.start()
    for (let i = 0; i < 3; i++) e2.endTurn('enemy2')
    expect(e2.types('enemy2')).toBe(1)
    e2.battle.timeline.modifiers.remove('enemy2', 'anaxa.e2_res_down')
    e2.battle.timeline.bus.emit('waveStarted', { wave: 2, enemies: ['enemy2'], at: 0 })
    expect(e2.types('enemy2')).toBe(2)
    expect(e2.battle.timeline.modifiers.get('enemy2', 'anaxa.e2_res_down')!.debuff).toBe(true)
    expect(e2.types('enemy1')).toBe(2)
  })

  it('the Technique Weakness is for the first wave only (data: ByCompareWaveCount Equal 1; review-anaxa-implant #10)', () => {
    const s = setup({ enemies: 3, weaknesses: ['Ice'], techniques: true })
    s.start()
    expect(s.types('enemy2')).toBe(2)
    for (let i = 0; i < 3; i++) s.endTurn('enemy2')
    expect(s.types('enemy2')).toBe(1)
    s.battle.timeline.bus.emit('waveStarted', { wave: 2, enemies: ['enemy2'], at: 0 })
    expect(s.types('enemy2')).toBe(1)
    expect(s.battle.weaknessChance('enemy2', 'Wind')).toBe(0)
  })
})

describe('a dispelling phase change removes the implants (J3 recording, the Judge\'s Phase II; j3-wave2-decode 2026-12-09)', () => {
  it('after enemyDebuffsDispelled the enemy has only its own Types, for the count and for toughness; later hits implant again', () => {
    const s = setup({ enemies: 1, weaknesses: ['Physical', 'Ice', 'Imaginary'] })
    s.act.skill!.use()
    expect(s.types()).toBe(7)
    expect(s.battle.weaknessChance('enemy1', 'Quantum')).toBe(1)
    s.battle.timeline.bus.emit('enemyDebuffsDispelled', { enemy: 'enemy1', at: 0 })
    expect(s.types()).toBe(3)
    for (const t of ['Fire', 'Lightning', 'Wind', 'Quantum'] as const) expect(s.battle.weaknessChance('enemy1', t)).toBe(0)
    expect(s.battle.weaknessChance('enemy1', 'Ice')).toBe(1)
    s.act.basic!.use()
    expect(s.types()).toBe(4)
  })

  it('another enemy keeps its implants', () => {
    const s = setup({ enemies: 2, weaknesses: ['Physical', 'Ice', 'Imaginary'] })
    s.act.skill!.use()
    const before = s.types('enemy2')
    expect(before).toBeGreaterThan(3)
    s.battle.timeline.bus.emit('enemyDebuffsDispelled', { enemy: 'enemy1', at: 0 })
    expect(s.types('enemy1')).toBe(3)
    expect(s.types('enemy2')).toBe(before)
  })
})

describe('applied Weaknesses for toughness (review AN-3; user 2026-12-09; J3 recording, ledger 142)', () => {
  /** A teammate whose Basic ATK removes 30 toughness (internal units, 10 in game) from the primary target, in `element`. */
  const breakerMember = (element: Element): MemberSetup => ({
    ...allyMember('q'),
    kit: {
      ...allyKit('Harmony'),
      element,
      create: (battle, self) => ({
        actions: {
          basic: {
            kind: 'basic',
            canUse: () => true,
            use: () =>
              battle.performAction(self.key, 'basic', 'basic', () =>
                battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }] }),
              ),
          },
        },
        attackerState: () => ({}),
        teammateState: () => ({}),
      }),
    },
  })
  /** The Aurumaton Spectral Envoy's own Weaknesses (MoC 1036 node 3, J3): Physical, Lightning, Imaginary. */
  const ENVOY: Element[] = ['Physical', 'Lightning', 'Imaginary']
  const withQuantumAlly = (o: Options = {}) => {
    const s = setup({ enemies: 1, weaknesses: ENVOY, members: [anaxaMember(o.eidolon ?? 0), breakerMember('Quantum')], ...o })
    const broken: string[] = []
    s.battle.timeline.bus.on('weaknessBroken', (b) => broken.push(`${b.enemy}:${b.element}`))
    const quantumBasic = () => s.battle.member('q').instance.actions.basic!.use()
    return { ...s, broken, quantumBasic, bar: (id = 'enemy1') => s.battle.enemies.toughness(id) }
  }

  it('J3 93.5 s: after his Skill on a lone Envoy, a Quantum Basic ATK breaks it (no own Quantum Weakness); his later instances already use his Wind implants', () => {
    const s = withQuantumAlly({ profile: { ...profile, toughness: 60 } })
    s.act.skill!.use()
    // 5 instances on the one enemy, each implanting after its hit (OnAfterHit, AN-6). It lacks 4 Types (Fire, Ice, Wind, Quantum):
    // the k-th implant is a uniformly random lacking Type, so after k of them each of the 4 is held with k / 4; the 5th finds none
    // lacking (a renewal). Wind for his own toughness: the designated hit 30 x 0, then 15 x 1/4, 15 x 2/4, 15 x 3/4, 15 x 1 = 37.5.
    for (const t of ['Fire', 'Ice', 'Wind', 'Quantum'] as const) expect(s.battle.weaknessChance('enemy1', t)).toBe(1)
    expect(s.types()).toBe(7)
    expect(s.bar()).toBeCloseTo(60 - 37.5, 12)
    expect(s.broken).toEqual([])
    s.quantumBasic()
    expect(s.broken).toEqual(['enemy1:Quantum'])
    // RES is the enemy's own (the implant passes no RES value to MCommon_WeakType_Quantum): the kernel is told "not weak".
    const ally = s.requests.filter((r) => r.attacker.characterId === 'ally')
    expect(ally.length).toBeGreaterThan(0)
    for (const r of ally) expect(r.enemy!.elementalWeak).toBe(false)
  })

  it('one Basic ATK implants each of the 4 lacking Types at 1/4: a Quantum Basic removes 30 / 4 = 7.5; his own Basic removed none (implant after the hit)', () => {
    const s = withQuantumAlly()
    s.act.basic!.use()
    expect(s.bar()).toBe(profile.toughness)
    expect(s.battle.weaknessChance('enemy1', 'Quantum')).toBe(0.25)
    expect(s.battle.weaknessChance('enemy1', 'Physical')).toBe(1)
    s.quantumBasic()
    expect(s.bar()).toBe(profile.toughness - 7.5)
  })

  it('2 enemies, the Skill: each enemy gets 1 + 3 x 1/2 implants; Quantum on each = E[implants] / 4; his own Wind toughness hit by hit', () => {
    const s = withQuantumAlly({ enemies: 2 })
    s.act.skill!.use()
    // Designated hit on enemy1, the covering instance on enemy2, then 3 free instances at 1/2 each. Each enemy: 2.5 implants over 4
    // lacking Types alike, 0.625 a Type (exact: the Types are exchangeable).
    for (const id of ids(2)) expect(s.battle.weaknessChance(id, 'Quantum')).toBeCloseTo(0.625, 12)
    // His toughness on each enemy: the designated (or covering) instance at Wind 0; each free instance 15 x 1/2 at Wind 1/4, 3/8,
    // 1/2 (each adds 1/8).
    const anaxaOnEach = 15 * 0.5 * (0.25 + 0.375 + 0.5)
    for (const id of ids(2)) expect(s.bar(id)).toBeCloseTo(profile.toughness - anaxaOnEach, 9)
    // The Quantum Basic on the primary target (whichever has more HP left): 30 x 0.625.
    s.quantumBasic()
    expect(s.bar('enemy1') + s.bar('enemy2')).toBeCloseTo(2 * (profile.toughness - anaxaOnEach) - 30 * 0.625, 9)
  })

  it('the implant ends after 3 of the enemy\'s turns: then a Quantum Basic removes none', () => {
    const s = withQuantumAlly()
    s.act.basic!.use()
    s.endTurn('enemy1')
    s.endTurn('enemy1')
    expect(s.battle.weaknessChance('enemy1', 'Quantum')).toBe(0.25)
    s.endTurn('enemy1')
    expect(s.battle.weaknessChance('enemy1', 'Quantum')).toBe(0)
    s.quantumBasic()
    expect(s.bar()).toBe(profile.toughness)
  })

  it('Sublimation gives every Type to every attacker until the start of the enemy\'s turn; then only the implant counts (1/4 Quantum)', () => {
    const s = withQuantumAlly()
    s.battle.party.setEnergy('anaxa', 140)
    s.act.ultimate!.use()
    expect(s.bar()).toBe(profile.toughness - 60)
    s.quantumBasic()
    expect(s.bar()).toBe(profile.toughness - 90)
    s.startTurn('enemy1')
    // The Ultimate's implant, in Sublimation: one of the 4 non-innate Types (odds 0.000999 each, AN-7), so Quantum with 1/4.
    expect(s.battle.weaknessChance('enemy1', 'Quantum')).toBe(0.25)
    s.quantumBasic()
    expect(s.bar()).toBe(profile.toughness - 97.5)
  })

  it('the Technique implants Wind: his first Basic ATK on a non-Wind enemy removes 30; without it none', () => {
    const on = withQuantumAlly({ techniques: true })
    on.start()
    expect(on.battle.weaknessChance('enemy1', 'Wind')).toBe(1)
    on.act.basic!.use()
    expect(on.bar()).toBe(profile.toughness - 30)
    const off = withQuantumAlly()
    off.start()
    off.act.basic!.use()
    expect(off.bar()).toBe(profile.toughness)
  })

  it('E2 then the Technique: Wind is held for certain (E2 1/4 + the Technique the rest), Quantum at 1/4', () => {
    const s = withQuantumAlly({ eidolon: 2, techniques: true })
    s.start()
    expect(s.battle.weaknessChance('enemy1', 'Wind')).toBe(1)
    expect(s.battle.weaknessChance('enemy1', 'Quantum')).toBe(0.25)
    // 3 innate + E2's implant + the Technique's Wind at 3/4 (E2 took Wind with 1/4).
    expect(s.types()).toBeCloseTo(3 + 1 + 3 / 4, 12)
  })

  it('after the Technique\'s Wind, a Basic ATK\'s implant is one of the 3 Types still lacking: Quantum 1/3, Wind not again', () => {
    const s = withQuantumAlly({ techniques: true })
    s.start()
    s.act.basic!.use()
    // Lacking now: Fire, Ice, Quantum (Wind held by the Technique, odds 0.000999 -> 0): 1/3 each.
    expect(s.battle.weaknessChance('enemy1', 'Quantum')).toBeCloseTo(1 / 3, 12)
    expect(s.types()).toBe(5)
    s.quantumBasic()
    expect(s.bar()).toBeCloseTo(profile.toughness - 30 - 10, 9)
  })

  it('renewal (review-anaxa-implant #2): with every Type held, an implant renews one for 3 turns; 6 own Types, Imaginary implanted twice', () => {
    const s = setup({ enemies: 1, weaknesses: ['Physical', 'Fire', 'Ice', 'Lightning', 'Wind', 'Quantum'] })
    s.act.basic!.use()
    expect(s.battle.weaknessChance('enemy1', 'Imaginary')).toBe(1)
    s.endTurn('enemy1')
    s.endTurn('enemy1')
    // All seven held: the data's odds are 0.000999 for Imaginary (held, not innate) and 0 for the rest: it is renewed, 3 turns again.
    s.act.basic!.use()
    s.endTurn('enemy1')
    s.endTurn('enemy1')
    expect(s.battle.weaknessChance('enemy1', 'Imaginary')).toBe(1)
    expect(s.types()).toBe(7)
    s.endTurn('enemy1')
    expect(s.battle.weaknessChance('enemy1', 'Imaginary')).toBe(0)
    expect(s.types()).toBe(6)
  })

  it('renewal in Sublimation (review-anaxa-implant P3): [Ice], a Skill, 2 enemy turns, the Ultimate, the 3rd turn: exactly 2 Types left', () => {
    const s = setup({ enemies: 1, weaknesses: ['Ice'] })
    s.act.skill!.use()
    expect(s.types()).toBe(6)
    s.endTurn('enemy1')
    s.endTurn('enemy1')
    s.battle.party.setEnergy('anaxa', 140)
    s.act.ultimate!.use()
    s.startTurn('enemy1')
    s.endTurn('enemy1')
    // The Skill's 5 implants end now. The Ultimate's implant is one of the 6 non-innate Types: the one not implanted (a new Type) or
    // one of the 5 implanted (renewed for 3 turns): either way 1 implant outlives them, so 1 + 1 Types.
    expect(s.types()).toBeCloseTo(2, 12)
  })

  it('under "all" an implant adds nothing: every Type is innate', () => {
    const s = withQuantumAlly({ weaknesses: 'all' })
    s.act.skill!.use()
    expect(s.types()).toBe(7)
    expect(s.battle.weaknessChance('enemy1', 'Quantum')).toBe(1)
  })
})

describe('every applied Weakness counts: Silver Wolf\'s implant on a real stage (user ruling 2026-12-11)', () => {
  // MoC 1036 node 3, wave 1: enemy1 Ichor Memosprite: Winged Serpent (own Weaknesses Physical, Fire, Ice: 3 Types). Anaxa is first in
  // the lineup, so his Wind is the Type Silver Wolf's implant prefers; the team's Types are Wind and Quantum.
  const swMember: MemberSetup = {
    key: 'sw',
    kit: SilverWolf,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 90 },
    kernel: { unit: { characterId: '1006b1', lightConeId: '21001', eidolon: 0, superimposition: 5 }, build: noBuild },
  }
  function onStage(techniques: boolean) {
    const requests: DamageRequest[] = []
    const battle = new Battle({
      members: [anaxaMember(), swMember],
      policy: [],
      profile,
      enemyCount: 2,
      weaknesses: ['Physical'],
      cycles: 3,
      start: { energy: 0, skillPoints: 9, techniques },
      kernel: makeKernel(requests),
      stage: stageBattleSetup({ stage: loadStage('moc-1036-12-node3'), targeting: 'highest-hp', bigHelp: false }),
    })
    const actions: string[] = []
    battle.timeline.bus.on('actionUsed', (a) => actions.push(`${a.actor}:${a.action}`))
    battle.enemies.setPrimaryOverride('enemy1')
    battle.member('anaxa').instance.onBattleStart?.({ techniques })
    const q = (name: string) => battle.member('anaxa').instance.quantities![name]!()
    const use = (unit: string, action: 'basic' | 'skill') => battle.member(unit).instance.actions[action]!.use()
    const chances = () => Object.fromEntries(['Wind', 'Lightning', 'Quantum', 'Imaginary'].map((t) => [t, battle.weaknessChance('enemy1', t as Element)]))
    return { battle, actions, q, use, chances }
  }

  it('his Technique gives Wind (4 Types); her implant then takes Quantum (Wind is held): 5 Types, Qualitative Disclosure on, and his Basic ATK casts the extra Skill', () => {
    const s = onStage(true)
    expect(s.battle.weaknessesOf('enemy1')).toEqual(['Physical', 'Fire', 'Ice'])
    expect(s.chances()).toEqual({ Wind: 1, Lightning: 0, Quantum: 0, Imaginary: 0 })
    expect([s.q('weakness_types'), s.q('disclosure')]).toEqual([4, 0])
    s.use('sw', 'skill')
    expect(s.chances()).toEqual({ Wind: 1, Lightning: 0, Quantum: 1, Imaginary: 0 })
    // Every source counts: his count (the Disclosure step, Qualitative Shift) and the generic one (The Great Cosmic Enterprise on anyone).
    expect([s.q('weakness_types'), s.q('disclosure')]).toEqual([5, 1])
    expect(weaknessTypesFor(s.battle, 'anaxa', 'enemy1')).toBe(5)
    expect(weaknessTypesFor(s.battle, 'sw', 'enemy1')).toBe(5)
    expect(expectedWeaknessTypes(s.battle, 'enemy1')).toBe(5)
    s.use('anaxa', 'basic')
    expect(s.actions).toEqual(['sw:skill', 'anaxa:basic', 'anaxa:skill_extra'])
  })

  it('without her Skill the Serpent stays at 4: no Disclosure, no extra Skill', () => {
    const s = onStage(true)
    s.use('anaxa', 'basic')
    expect(s.actions).toEqual(['anaxa:basic'])
  })

  it('his implant avoids the Type hers holds (held, not lacking): her Wind, then his Basic ATK adds Lightning, Quantum or Imaginary alike: 5 Types for certain', () => {
    const s = onStage(false)
    s.use('sw', 'skill')
    expect(s.chances()).toEqual({ Wind: 1, Lightning: 0, Quantum: 0, Imaginary: 0 })
    expect([s.q('weakness_types'), s.q('disclosure')]).toEqual([4, 0])
    s.use('anaxa', 'basic')
    // Read before the Basic ATK: 4 Types, no extra Skill. Reading her Wind as lacking would give Wind 1/4: 4.75 Types, Disclosure 0.75.
    expect(s.actions).toEqual(['sw:skill', 'anaxa:basic'])
    const c = s.chances()
    expect(c.Wind).toBe(1)
    for (const type of ['Lightning', 'Quantum', 'Imaginary']) expect(c[type]).toBeCloseTo(1 / 3, 12)
    expect([s.q('weakness_types'), s.q('disclosure')]).toEqual([5, 1])
  })

  it('uncertain Types are disjoint (both kits pick lacking Types): his Basic ATK then her Skill give 5 Types for certain, in both counts and for toughness', () => {
    // His Basic ATK: Wind, Lightning, Quantum or Imaginary at 1/4 each (4 Types). Her Skill prefers Wind, lacking 1 - 1/4 = 3/4; the
    // rest, 1/4, goes to Quantum (lacking 3/4; disjoint: min(1/4, 3/4) = 1/4). Her implant is there for certain (3/4 + 1/4), one more
    // Type: 5 for certain, as in the game (his Wind leaves her Quantum, any other leaves her Wind). Per Type, disjoint: Wind 1/4 + 3/4
    // = 1, Quantum 1/4 + 1/4 = 1/2, Lightning and Imaginary 1/4: 3 + 2 = 5. (Independent sources, until 2026-12-11: 4.703125,
    // Disclosure 0.624, Wind 0.8125.)
    const s = onStage(false)
    s.use('anaxa', 'basic')
    s.use('sw', 'skill')
    const c = s.chances()
    expect(c.Wind).toBe(1)
    expect(c.Quantum).toBeCloseTo(0.5, 12)
    expect(c.Lightning).toBeCloseTo(0.25, 12)
    expect(c.Imaginary).toBeCloseTo(0.25, 12)
    expect(s.q('weakness_types')).toBe(5)
    expect(expectedWeaknessTypes(s.battle, 'enemy1')).toBe(5)
    expect(s.q('disclosure')).toBe(1)
    // Toughness: a Wind hit of 30 on the Serpent now counts in full (Wind 1; 0.8125 x 30 = 24.375 before).
    const before = s.battle.enemies.toughness('enemy1')
    s.battle.attack({ attacker: 'anaxa', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, target: 'enemy1', toughness: 30 }] })
    expect(before - s.battle.enemies.toughness('enemy1')).toBe(30)
  })

  it('his implant after hers, both at fractional chances on one Type: lacking is 1 - min(1, his + hers); 4 Types in both counts', () => {
    // Generic profile, one enemy weak to Physical only (1 Type). His Basic ATK: the six other Types at 1/6 each. Her Skill: Wind
    // (lacking 5/6) 5/6, Quantum min(1/6, 5/6) = 1/6. His second Basic ATK: lacking Wind 1 - (1/6 + 5/6) = 0, Quantum 1 - 1/3 = 2/3,
    // Fire / Ice / Lightning / Imaginary 5/6 each (sum 4): Quantum 1/6 more, each of the four 5/24. Every implant is one Type: 1 + 3.
    // (Independent lacking, (1 - his)(1 - hers), would give Wind 5/36 of his implant, lost to the cap: the counts would part.)
    const requests: DamageRequest[] = []
    const battle = new Battle({
      members: [anaxaMember(), swMember],
      policy: [],
      profile,
      enemyCount: 1,
      weaknesses: ['Physical'],
      cycles: 3,
      start: { energy: 0, skillPoints: 9, techniques: false },
      kernel: makeKernel(requests),
    })
    const use = (unit: string, action: 'basic' | 'skill') => battle.member(unit).instance.actions[action]!.use()
    const enemy = battle.enemies.ids[0]!
    use('anaxa', 'basic')
    use('sw', 'skill')
    use('anaxa', 'basic')
    const chance = (t: Element) => battle.weaknessChance(enemy, t)
    expect(chance('Wind')).toBe(1)
    expect(chance('Quantum')).toBeCloseTo(1 / 2, 12)
    for (const type of ['Fire', 'Ice', 'Lightning', 'Imaginary'] as const) expect(chance(type)).toBeCloseTo(1 / 6 + 5 / 24, 12)
    expect(battle.member('anaxa').instance.quantities!.weakness_types!()).toBeCloseTo(4, 12)
    expect(expectedWeaknessTypes(battle, enemy)).toBeCloseTo(4, 12)
  })

  it('a chance-held Weakness from another source: Disclosure is P(5 or more Types), not a step of the expected count', () => {
    // Her implant on the Serpent at half a chance (a stand-in for one that landed with 50%: a transfer of a chance-held implant),
    // with his Technique's Wind: 4 Types, or 5 with chance 1/2. Expected 4.5; P(5 or more) = 1/2 (a step of 4.5 would give 0).
    const s = onStage(true)
    s.use('sw', 'skill')
    const id = 'silver_wolf.implant_Quantum:sw'
    s.battle.timeline.modifiers.remove('enemy1', id)
    s.battle.timeline.modifiers.apply({ id, target: 'enemy1', source: 'sw', chance: 0.5, debuff: true, duration: { turns: 3, tick: 'turnEnd' } })
    expect(s.battle.weaknessChance('enemy1', 'Quantum')).toBe(0.5)
    expect(s.q('weakness_types')).toBeCloseTo(4.5, 12)
    expect(s.q('disclosure')).toBeCloseTo(0.5, 12)
    expect(expectedWeaknessTypes(s.battle, 'enemy1')).toBeCloseTo(4.5, 12)
  })
})
