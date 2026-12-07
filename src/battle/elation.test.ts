import { describe, expect, it } from 'vitest'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { SurvivalOfTheFittest } from '../periods'
import type { Path } from './party'
import type { Rule } from '../scenario/types'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import {
  AHA_ID,
  CB_MODIFIER_PREFIX,
  CERTIFIED_BANGER_TURNS,
  PUNCHLINE_PER_ELATION_CHARACTER,
  START_CERTIFIED_BANGER,
  type AhaInstant,
} from './elation'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/**
 * BASIC: 1,000 per 100%. ELATION_SKILL: 100 x the `punchlineStacks` conditional per 100%, so a price shows the Punchline the kit
 * passed. ULT: 1,000 per 100%.
 */
function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const p = Number(request.attacker.characterConditionals?.punchlineStacks ?? 0)
      return fakeResult({
        BASIC: [{ damage: 1000, scaling: 1 }],
        ULT: [{ damage: 1000, scaling: 1 }],
        ELATION_SKILL: [{ damage: 100 * p, scaling: 1 }],
      })
    },
  }
}

interface ElationKitOptions {
  /** Punchline the Basic ATK gains. */
  basicPunchline?: number
  /** Punchline the Elation Skill gains, before its attack. */
  skillPunchline?: number
  /** Register no Elation Skill. */
  noSkill?: boolean
  /** Energy cost of an Ultimate (0: none). */
  ultCost?: number
  /** Called inside the Elation Skill, with what it sees. */
  onSkill?: (seen: { member: string, taken: number, instant: Readonly<AhaInstant> }) => void
}

/** A made-up character: Basic ATK 100% single (+1 SP, +`basicPunchline`), an Ultimate, and an Elation Skill (100% AoE). */
function testKit(path: Path, options: ElationKitOptions = {}): Kit {
  return {
    characterId: 'x',
    path,
    element: 'Fire',
    maxEnergy: options.ultCost ?? 100,
    create: (battle, self) => {
      const me = self.key
      if (path === 'Elation' && !options.noSkill) {
        battle.elation.registerElationSkill(me, {
          use: (instant) => {
            if (options.skillPunchline) battle.elation.gainPunchline(options.skillPunchline, me)
            options.onSkill?.({ member: me, taken: battle.elation.punchlineTakenIntoAccount(), instant })
            battle.attack({ attacker: me, ability: 'ELATION_SKILL', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] })
          },
        })
      }
      return {
        actions: {
          basic: {
            kind: 'basic',
            canUse: () => true,
            use: () =>
              battle.performAction(me, 'basic', 'basic', () => {
                battle.gainSkillPoints(1)
                if (options.basicPunchline) battle.elation.gainPunchline(options.basicPunchline, me)
                battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
              }),
          },
          ultimate: {
            kind: 'ultimate',
            canUse: () => battle.party.get(me).energy >= (options.ultCost ?? 100),
            use: () =>
              battle.performAction(me, 'ultimate', 'ultimate', () => {
                battle.party.setEnergy(me, 0)
                battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
              }),
          },
        },
        attackerState: () => ({ characterConditionals: { punchlineStacks: battle.elation.punchlineTakenIntoAccount() } }),
        teammateState: () => ({}),
      }
    },
  }
}

const member = (key: string, kit: Kit, baseSpd: number): MemberSetup => ({
  key,
  kit,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000_000, def: 1000, baseSpd },
  kernel: { unit: { characterId: key, lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

function setup(members: MemberSetup[], extra: Partial<BattleSetup> = {}) {
  const requests: DamageRequest[] = []
  const policy: Rule[] = members.map((m) => ({ unit: m.key, use: 'basic', when: [] }))
  const battle = new Battle({
    members,
    policy,
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 2,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(requests),
    ...extra,
  })
  const events: Array<{ type: string, payload: unknown }> = []
  const record = <K extends keyof EngineEvents>(type: K) => battle.timeline.bus.on(type, (payload) => events.push({ type, payload }))
  for (const type of ['punchlineChanged', 'ahaInstantStarted', 'elationSkillStarted', 'ahaInstantEnded', 'certifiedBangerGained', 'actionUsed', 'turnStart'] as const) record(type)
  return { battle, requests, events }
}

const ofType = <K extends keyof EngineEvents>(events: Array<{ type: string, payload: unknown }>, type: K) =>
  events.filter((e) => e.type === type).map((e) => e.payload as EngineEvents[K])

describe('a team with no Elation character', () => {
  it('never gains Punchline and has no Aha: nothing of the Elation path happens', () => {
    const { battle, events } = setup([member('a', testKit('Hunt'), 100), member('b', testKit('Harmony'), 120)])
    battle.run()
    expect(battle.elation.punchline).toBe(0)
    expect(battle.timeline.has(AHA_ID)).toBe(false)
    expect(events.filter((e) => e.type !== 'actionUsed' && e.type !== 'turnStart')).toEqual([])
    expect(battle.elation.certifiedBanger('a')).toBe(0)
  })
})

describe('battle start', () => {
  it('each Elation character gets a 20-point Certified Banger state for 2 turns, and the team 1 Punchline per Elation character', () => {
    const { battle } = setup([member('e1', testKit('Elation'), 100), member('h', testKit('Hunt'), 110), member('e2', testKit('Elation'), 120)])
    battle.elation.onBattleStart()
    expect(battle.elation.certifiedBanger('e1')).toBe(START_CERTIFIED_BANGER)
    expect(battle.elation.certifiedBanger('e2')).toBe(20)
    expect(battle.elation.certifiedBanger('h')).toBe(0)
    const state = battle.timeline.modifiers.on('e1').find((m) => m.id.startsWith(CB_MODIFIER_PREFIX))!
    expect(state.turnsLeft).toBe(CERTIFIED_BANGER_TURNS)
    expect(state.duration?.tick).toBe('turnEnd')
    expect(battle.elation.punchline).toBe(2 * PUNCHLINE_PER_ELATION_CHARACTER)
    expect(battle.elation.accumulatedPunchline).toBe(2)
    // Aha is on the bar with a full gauge.
    expect(battle.timeline.has(AHA_ID)).toBe(true)
    expect(battle.timeline.gauge(AHA_ID)).toBe(10_000)
    // A second call (Battle.run calls it) does nothing more.
    battle.elation.onBattleStart()
    expect(battle.elation.punchline).toBe(2)
  })
})

describe("Aha's SPD", () => {
  it('is 80 + fastest Elation SPD / 5 + second / 10 + third / 20 + fourth / 40, live', () => {
    const { battle } = setup([
      member('e1', testKit('Elation'), 100),
      member('e2', testKit('Elation'), 160),
      member('e3', testKit('Elation'), 120),
      member('e4', testKit('Elation'), 140),
    ])
    // 80 + 160/5 + 140/10 + 120/20 + 100/40 = 80 + 32 + 14 + 6 + 2.5
    expect(battle.elation.ahaSpd()).toBeCloseTo(134.5, 10)
    battle.elation.onBattleStart()
    expect(battle.timeline.spd(AHA_ID)).toBeCloseTo(134.5, 10)
    // e1 +100% SPD: now the fastest (200): 80 + 40 + 16 + 7 + 3
    battle.timeline.modifiers.apply({ id: 'buff', target: 'e1', source: 'e1', spdPct: 1 })
    expect(battle.timeline.spd(AHA_ID)).toBeCloseTo(146, 10)
  })

  it('counts only Elation characters, and only those on the field', () => {
    const { battle } = setup([member('e1', testKit('Elation'), 100), member('h', testKit('Hunt'), 200), member('e2', testKit('Elation'), 150)])
    expect(battle.elation.ahaSpd()).toBeCloseTo(80 + 30 + 10, 10)
    battle.party.takeDamage('e2', 2_000_000_000, 'enemy.0')
    expect(battle.elation.ahaSpd()).toBeCloseTo(80 + 20, 10)
  })

  it("decides when Aha's first turn comes: a full gauge at its SPD", () => {
    // Aha SPD 80 + 120/5 + 100/10 = 114: its first turn at 10,000 / 114 = 87.72 AV.
    const { battle, events } = setup([member('e1', testKit('Elation'), 100), member('e2', testKit('Elation'), 120)])
    battle.run()
    const ahaTurns = ofType(events, 'turnStart').filter((t) => t.unit === AHA_ID)
    expect(ahaTurns[0]!.at).toBeCloseTo(10_000 / 114, 9)
    expect(ahaTurns[0]!.extra).toBeUndefined()
  })
})

describe('a natural Aha Instant', () => {
  // Game data: ExcelOutput/ElationSkill.json PriorityValue (Pearl 104, Yao Guang 116, Sparxie 144, Silver Wolf LV.999 999); the
  // user's note (2026-12-04): "fixed per character ... nothing to do with lineup slot number".
  it('orders the Elation Skills by Participant ID, not by lineup: Pearl, Yao Guang, Sparxie, Silver Wolf LV.999', () => {
    const seen: string[] = []
    const as = (characterId: string): Kit => ({ ...testKit('Elation', { onSkill: ({ member: m }) => seen.push(m) }), characterId })
    const lineup = [member('sparxie', as('1501'), 146), member('sw', as('1506'), 196), member('yaoguang', as('1502'), 184), member('pearl', as('1503'), 161)]
    const { battle, events } = setup(lineup, { cycles: 1 })
    battle.run()
    expect(ofType(events, 'ahaInstantStarted')[0]!.participants).toEqual(['pearl', 'yaoguang', 'sparxie', 'sw'])
    expect(seen.slice(0, 4)).toEqual(['pearl', 'yaoguang', 'sparxie', 'sw'])
  })

  it('characters without a Participant ID keep lineup order (after those with one)', () => {
    const kit = testKit('Elation')
    const { battle, events } = setup([member('e2', kit, 120), member('pearl', { ...kit, characterId: '1503' }, 100), member('e1', kit, 110)], { cycles: 1 })
    battle.run()
    expect(ofType(events, 'ahaInstantStarted')[0]!.participants).toEqual(['pearl', 'e2', 'e1'])
  })

  it('every Elation character uses its Elation Skill once, in party order, as an elationSkill action', () => {
    const seen: string[] = []
    const kit = testKit('Elation', { onSkill: ({ member: m }) => seen.push(m) })
    const { battle, events } = setup([member('e1', kit, 100), member('h', testKit('Hunt'), 300), member('e2', kit, 120)], { cycles: 1 })
    battle.run()
    const started = ofType(events, 'ahaInstantStarted')
    expect(started.length).toBeGreaterThan(0)
    expect(started[0]!.kind).toBe('natural')
    expect(started[0]!.participants).toEqual(['e1', 'e2'])
    expect(seen.slice(0, 2)).toEqual(['e1', 'e2'])
    const skills = ofType(events, 'actionUsed').filter((a) => a.kind === 'elationSkill')
    expect(skills.slice(0, 2).map((a) => [a.actor, a.action])).toEqual([['e1', 'elation_skill'], ['e2', 'elation_skill']])
    // Each skill is announced before it acts.
    const order = events.filter((e) => e.type === 'elationSkillStarted' || (e.type === 'actionUsed' && (e.payload as EngineEvents['actionUsed']).kind === 'elationSkill'))
    expect(order.slice(0, 4).map((e) => e.type)).toEqual(['elationSkillStarted', 'actionUsed', 'elationSkillStarted', 'actionUsed'])
  })

  it('takes the live pool into account (growing during the Instant), then grants it as Certified Banger, consumes it and refills it', () => {
    const taken: number[] = []
    // Each skill gains 3 Punchline first. Pool at the Instant: 2 (battle start) + basics' gains.
    const kit = testKit('Elation', { skillPunchline: 3, onSkill: ({ taken: t }) => taken.push(t) })
    const { battle, events, requests } = setup([member('e1', kit, 100), member('e2', kit, 120)], { cycles: 1 })
    let poolBefore = 0
    battle.timeline.bus.on('ahaInstantStarted', (e) => {
      if (e.serial === 1) poolBefore = battle.elation.punchline
    })
    let cbAtEnd: number[] = []
    let poolAtEnd = -1
    battle.timeline.bus.on('ahaInstantEnded', (e) => {
      if (e.serial !== 1) return
      cbAtEnd = ['e1', 'e2'].map((k) => battle.elation.certifiedBanger(k))
      poolAtEnd = battle.elation.punchline
    })
    battle.run()
    expect(poolBefore).toBe(2)
    expect(taken.slice(0, 2)).toEqual([5, 8])
    const ended = ofType(events, 'ahaInstantEnded')[0]!
    expect(ended.punchline).toBe(8)
    // The Elation Skill was priced with the Punchline the kit passed: 100 x 5 and 100 x 8 per 100%.
    expect(requests.some((r) => r.attacker.characterConditionals?.punchlineStacks === 5)).toBe(true)
    // Certified Banger: the 20 from battle start (still on: neither has had 2 turn ends? e1 at SPD 100 had none before AV 87) + 8.
    const e1Turns = ofType(events, 'turnStart').filter((t) => t.unit === 'e1' && t.at < ended.at).length
    expect(e1Turns).toBe(0)
    expect(cbAtEnd).toEqual([28, 28])
    // Consumed to 0, then 1 per Elation character.
    expect(poolAtEnd).toBe(2)
    const changes = ofType(events, 'punchlineChanged').filter((c) => c.at === ended.at)
    expect(changes.map((c) => [c.reason, c.delta])).toEqual([['gain', 3], ['gain', 3], ['consume', -8], ['gain', 2]])
  })

  it('opens no Ultimate window inside the Instant: an Ultimate charged during it waits until Aha has finished', () => {
    const log: string[] = []
    const kit = testKit('Elation', {
      ultCost: 1,
      onSkill: ({ member: m }) => {
        log.push(`skill ${m}`)
      },
    })
    const policy: Rule[] = [
      { unit: 'e2', use: 'ultimate', when: [] },
      { unit: 'e1', use: 'basic', when: [] },
      { unit: 'e2', use: 'basic', when: [] },
    ]
    const { battle } = setup([member('e1', kit, 100), member('e2', kit, 120)], { cycles: 1, policy })
    battle.timeline.bus.on('actionUsed', (a) => {
      if (a.kind === 'ultimate') log.push(`ult ${a.actor}`)
    })
    // e1's skill fills e2's energy: e2's Ultimate must come after both skills.
    battle.timeline.bus.on('elationSkillStarted', (e) => {
      if (e.member === 'e1' && e.instant === 1) battle.party.setEnergy('e2', 1)
    })
    battle.run()
    const first = log.indexOf('skill e1')
    expect(log.slice(first, first + 3)).toEqual(['skill e1', 'skill e2', 'ult e2'])
  })
})

describe('an extra Aha turn with a fixed amount', () => {
  it('takes the fixed amount into account, grants it as Certified Banger and leaves the pool alone; it comes right after the action', () => {
    const taken: Array<[number, string]> = []
    const kit = testKit('Elation', { onSkill: ({ taken: t, instant }) => taken.push([t, instant.kind]) })
    const { battle, events } = setup([member('e1', kit, 100), member('e2', kit, 120)], { cycles: 1 })
    battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'e2' && a.kind === 'basic' && a.serial === 1) {
        battle.elation.gainPunchline(5) // a pool unlike the refill (2), so a consumed pool would show
        battle.elation.grantAhaExtraTurn({ fixedPunchline: 20, source: 'e2' })
      }
    })
    let poolBefore = -1
    let poolAfter = -1
    let cb = -1
    battle.timeline.bus.on('ahaInstantStarted', (e) => {
      if (e.kind === 'extra') poolBefore = battle.elation.punchline
    })
    battle.timeline.bus.on('ahaInstantEnded', (e) => {
      if (e.kind === 'extra') {
        poolAfter = battle.elation.punchline
        cb = battle.elation.certifiedBanger('e1')
      }
    })
    battle.run()
    const extra = ofType(events, 'ahaInstantStarted').find((e) => e.kind === 'extra')!
    expect(extra.fixedPunchline).toBe(20)
    expect(extra.source).toBe('e2')
    expect(extra.punchline).toBe(20)
    expect(taken.filter(([, k]) => k === 'extra').map(([t]) => t)).toEqual([20, 20])
    // Not consumed, but refilled: +1 per Elation character (2 here), as after any Aha action.
    expect(poolAfter).toBe(poolBefore + 2)
    expect(poolBefore).toBeGreaterThan(2)
    expect(cb).toBe(START_CERTIFIED_BANGER + 20)
    // Right after e2's first Basic ATK: the next turn started is Aha's extra one, at the same AV.
    const turns = ofType(events, 'turnStart')
    const e2First = ofType(events, 'actionUsed').find((a) => a.actor === 'e2' && a.serial === 1)!
    const next = turns.find((t) => t.at >= e2First.at && t.unit !== 'e2')!
    expect(next.unit).toBe(AHA_ID)
    expect(next.extra).toBe(true)
  })

  it('refuses a negative amount', () => {
    const { battle } = setup([member('e1', testKit('Elation'), 100)])
    expect(() => battle.elation.grantAhaExtraTurn({ fixedPunchline: -1, source: 'x' })).toThrow(/non-negative/)
  })
})

describe('an Elation Skill used at once outside an Instant (useElationSkillNow)', () => {
  it('runs the skill now as its own elationSkill action at the fixed amount; no Instant events, no Certified Banger, pool untouched', () => {
    const seen: Array<{ taken: number, kind: string, participants: string[], current: string | undefined }> = []
    const kit = testKit('Elation', { onSkill: ({ taken, instant }) => seen.push({ taken, kind: instant.kind, participants: [...instant.participants], current: instant.current }) })
    const { battle, events, requests } = setup([member('e1', kit, 100), member('e2', kit, 120)])
    battle.elation.gainPunchline(7)
    const cbBefore = battle.elation.certifiedBanger('e1')
    expect(battle.elation.hasElationSkill('e1')).toBe(true)
    expect(battle.elation.useElationSkillNow('e1', { fixedPunchline: 20, source: 'e2' })).toBe(true)
    expect(seen).toEqual([{ taken: 20, kind: 'insert', participants: ['e1'], current: 'e1' }])
    // Priced at 20 (100 x 20 per 100%), whatever the pool (7).
    expect(requests.at(-1)!.attacker.characterConditionals!.punchlineStacks).toBe(20)
    expect(ofType(events, 'actionUsed').map((a) => `${a.actor}:${a.kind}`)).toEqual(['e1:elationSkill'])
    expect(ofType(events, 'elationSkillStarted')).toEqual([expect.objectContaining({ member: 'e1', insertedBy: 'e2' })])
    expect(ofType(events, 'ahaInstantStarted')).toEqual([])
    expect(ofType(events, 'ahaInstantEnded')).toEqual([])
    expect(battle.elation.punchline).toBe(7)
    expect(battle.elation.certifiedBanger('e1')).toBe(cbBefore)
    expect(battle.elation.instant).toBeUndefined()
    expect(battle.elation.punchlineTakenIntoAccount()).toBe(7)
  })

  it('does nothing for a member with no Elation Skill, a downed one, or during an Aha Instant; refuses a negative amount', () => {
    const inner: boolean[] = []
    const kit = testKit('Elation', {
      onSkill: ({ member: who }) => {
        if (who === 'e1') inner.push(battle.elation.useElationSkillNow('e2', { fixedPunchline: 20, source: 'e1' }))
      },
    })
    const { battle, events } = setup([member('e1', kit, 100), member('e2', kit, 120), member('h', testKit('Harmony'), 90)])
    expect(battle.elation.hasElationSkill('h')).toBe(false)
    expect(battle.elation.useElationSkillNow('h', { fixedPunchline: 20, source: 'e1' })).toBe(false)
    expect(() => battle.elation.useElationSkillNow('e1', { fixedPunchline: -1, source: 'x' })).toThrow(/non-negative/)
    battle.elation.gainPunchline(5)
    battle.timeline.advance(AHA_ID, 1)
    battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: unknown) => void }).takeTurn(turn))
    expect(inner).toEqual([false])
    ;(battle.party.get('e2') as { downed: boolean }).downed = true
    expect(battle.elation.useElationSkillNow('e2', { fixedPunchline: 20, source: 'e1' })).toBe(false)
    expect(ofType(events, 'elationSkillStarted').filter((e) => e.insertedBy !== undefined)).toEqual([])
  })
})

describe('Certified Banger', () => {
  it('states add up, each lasts 2 of the holder\'s turns (counted at turn ends) and ends on its own', () => {
    const { battle } = setup([member('e1', testKit('Elation'), 100)])
    battle.elation.grantCertifiedBanger('e1', 10)
    const turn = (index: number) => ({ unit: 'e1', serial: index, index, at: 0, cycle: 1 })
    battle.timeline.modifiers.tick(turn(1), 'turnEnd')
    battle.elation.grantCertifiedBanger('e1', 5)
    expect(battle.elation.certifiedBanger('e1')).toBe(15)
    expect(battle.elation.holdsCertifiedBanger('e1')).toBe(true)
    battle.timeline.modifiers.tick(turn(2), 'turnEnd')
    expect(battle.elation.certifiedBanger('e1')).toBe(5)
    battle.timeline.modifiers.tick(turn(3), 'turnEnd')
    expect(battle.elation.certifiedBanger('e1')).toBe(0)
    expect(battle.elation.holdsCertifiedBanger('e1')).toBe(false)
  })

  it('a duration bonus adds turns to every later state; an indefinite named state is replaced by the same id and removed by it', () => {
    const { battle, events } = setup([member('e1', testKit('Elation'), 100)])
    battle.elation.addCertifiedBangerDuration('e1', 1)
    const id = battle.elation.grantCertifiedBanger('e1', 7)!
    expect(battle.timeline.modifiers.get('e1', id)!.turnsLeft).toBe(3)
    battle.elation.grantCertifiedBanger('e1', 10, { id: 'pearl', indefinite: true })
    battle.elation.grantCertifiedBanger('e1', 12, { id: 'pearl', indefinite: true })
    expect(battle.elation.certifiedBanger('e1')).toBe(19)
    expect(battle.timeline.modifiers.get('e1', `${CB_MODIFIER_PREFIX}pearl`)!.duration).toBeUndefined()
    battle.elation.removeCertifiedBanger('e1', 'pearl')
    expect(battle.elation.certifiedBanger('e1')).toBe(7)
    expect(ofType(events, 'certifiedBangerGained').map((e) => [e.points, e.turns])).toEqual([[7, 3], [10, undefined], [12, undefined]])
  })

  it('an explicit turn count wins; a downed character gets nothing; a non-character is refused', () => {
    const { battle } = setup([member('e1', testKit('Elation'), 100), member('e2', testKit('Elation'), 100)])
    const id = battle.elation.grantCertifiedBanger('e1', 1, { turns: 5 })!
    expect(battle.timeline.modifiers.get('e1', id)!.turnsLeft).toBe(5)
    battle.party.takeDamage('e2', 2_000_000_000, 'enemy.0')
    expect(battle.elation.grantCertifiedBanger('e2', 1)).toBeUndefined()
    expect(() => battle.elation.grantCertifiedBanger('enemy.0', 1)).toThrow(/not a character/)
  })
})

describe('the Punchline pool', () => {
  it('a gain puts Aha on the bar; losing all of it takes Aha off (gauge kept); a gain brings it back', () => {
    const { battle } = setup([member('e1', testKit('Elation', { noSkill: true }), 100)])
    battle.elation.gainPunchline(3, 'e1')
    expect(battle.elation.ahaOnBar).toBe(true)
    battle.timeline.advance(AHA_ID, 0.25)
    battle.elation.losePunchline(5, 'e1')
    expect(battle.elation.punchline).toBe(0)
    expect(battle.elation.ahaOnBar).toBe(false)
    battle.elation.gainPunchline(0.5)
    expect(battle.elation.ahaOnBar).toBe(true)
    expect(battle.timeline.gauge(AHA_ID)).toBe(7500)
    expect(battle.elation.accumulatedPunchline).toBe(3.5)
    expect(() => battle.elation.gainPunchline(-1)).toThrow(/non-negative/)
  })

  it('policies read team.punchline and <member>.certified_banger', () => {
    const used = (punchlineMin: number, cbMin: number) => {
      const policy: Rule[] = [
        { unit: 'e1', use: 'ultimate', when: [{ what: 'team.punchline', min: punchlineMin }, { what: 'e1.certified_banger', min: cbMin }] },
        { unit: 'e1', use: 'basic', when: [] },
      ]
      const { battle, events } = setup([member('e1', testKit('Elation'), 100)], { policy, cycles: 1, start: { energy: 1, skillPoints: 3, techniques: false } })
      battle.run()
      // Before the first turn: 1 Punchline (one Elation character) and 20 Certified Banger.
      return ofType(events, 'actionUsed')[0]!.kind === 'ultimate'
    }
    expect(used(1, 20)).toBe(true)
    expect(used(2, 20)).toBe(false)
    expect(used(1, 21)).toBe(false)
  })

  it('with no character able to use an Elation Skill, Aha warns ("Let There Be Laughter" is not modelled) and still consumes the pool', () => {
    const { battle, events } = setup([member('e1', testKit('Elation', { noSkill: true }), 100)], { cycles: 1 })
    const result = battle.run()
    expect(result.warnings.map((w) => w.code)).toContain('elation-not-modelled')
    const consumed = ofType(events, 'punchlineChanged').filter((c) => c.reason === 'consume')
    expect(consumed.length).toBeGreaterThan(0)
  })
})

describe('Skill Points consumed from an offset resource', () => {
  it('emit skillPointsChanged with the amount, the resource and the pool unchanged', () => {
    const { battle } = setup([member('e1', testKit('Elation'), 100)])
    const seen: EngineEvents['skillPointsChanged'][] = []
    battle.timeline.bus.on('skillPointsChanged', (e) => seen.push(e))
    battle.consumeSkillPointOffset(1, 'e1', 'thrill')
    expect(seen).toEqual([{ by: 'e1', requested: -1, delta: -1, before: 3, after: 3, at: 0, offset: 'thrill' }])
    expect(battle.skillPoints).toBe(3)
    expect(() => battle.consumeSkillPointOffset(0, 'e1', 'thrill')).toThrow(/positive/)
  })
})

describe('Survival of the Fittest with an Elation team', () => {
  it('an ally Ultimate gains 5 Punchline; every cycle but the first starts with an Aha extra turn at a fixed 20', () => {
    const kit = testKit('Elation', { ultCost: 50 })
    const policy: Rule[] = [{ unit: 'e1', use: 'ultimate', when: [] }, { unit: 'e1', use: 'basic', when: [] }, { unit: 'h', use: 'basic', when: [] }]
    const { battle, events } = setup([member('e1', kit, 100), member('h', testKit('Hunt'), 100)], {
      policy,
      cycles: 3,
      start: { energy: 1, skillPoints: 3, techniques: false },
      period: SurvivalOfTheFittest,
    })
    battle.run()
    const extras = ofType(events, 'ahaInstantStarted').filter((e) => e.kind === 'extra')
    // Cycles 2 and 3 only: none at the battle's start (recording 21.56.14.24, ledger row 41).
    expect(extras.map((e) => [e.fixedPunchline, e.source])).toEqual([[20, 'period'], [20, 'period']])
    const turns = ofType(events, 'turnStart')
    expect(turns[0]!.extra === true && turns[0]!.unit === AHA_ID).toBe(false)
    // Each comes before anyone else's turn in its cycle.
    for (const cycle of [2, 3]) {
      const first = turns.find((t) => t.cycle === cycle)!
      expect(first.unit).toBe(AHA_ID)
      expect(first.extra).toBe(true)
    }
    const ults = ofType(events, 'actionUsed').filter((a) => a.kind === 'ultimate')
    expect(ults.length).toBeGreaterThan(0)
    const fromUlts = ofType(events, 'punchlineChanged').filter((c) => c.reason === 'gain' && c.source === 'e1' && c.delta === 5)
    expect(fromUlts).toHaveLength(ults.length)
  })

  it('the +5 Punchline comes BEFORE the Ultimate (its own hits see it): BattleEventAbility_Challenge_Month_49 OnListenBeforeSkillUse', () => {
    const kit = testKit('Elation', { ultCost: 50 })
    const policy: Rule[] = [{ unit: 'e1', use: 'ultimate', when: [] }, { unit: 'e1', use: 'basic', when: [] }]
    const { battle, requests } = setup([member('e1', kit, 100)], { policy, cycles: 1, start: { energy: 1, skillPoints: 3, techniques: false }, period: SurvivalOfTheFittest })
    let before: number | undefined
    let index: number | undefined
    // Before every other listener: the Punchline the Ultimate starts with, and where its kernel request will be.
    battle.timeline.bus.on('actionStarted', (a) => {
      if (a.kind !== 'ultimate' || before !== undefined) return
      before = battle.elation.punchlineTakenIntoAccount()
      index = requests.length
    }, { priority: 10_000 })
    battle.run()
    const ult = requests[index!]
    expect(before).toBeDefined()
    expect(Number(ult!.attacker.characterConditionals?.punchlineStacks)).toBe(before! + 5)
  })

})
