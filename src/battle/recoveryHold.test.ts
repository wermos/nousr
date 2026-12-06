import { describe, expect, it } from 'vitest'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { Element } from '../scenario/types'
import { Battle } from './battle'
import type { MemberSetup } from './battle'
import { BREAK_BASE_DELAY, THAW_ADVANCE } from './enemies'

/**
 * `Enemies.addRecoveryHold` (Ruan Mei's Thanatoplum Rebloom): a rule asked when a broken enemy's turn comes and it would recover. A
 * number keeps it broken, its turn passes without an action, and its next turn comes after that share of a full gauge counted from 0.
 * The generic enemy has SPD 158.4; the attacker (SPD 400) breaks a 30-toughness bar with its first Basic ATK at 25 AV.
 */

const generic = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const ENEMY_SPD = 158.4

const kernel: DamageKernel = {
  actionDamage: (request) => fakeResult(
    { BASIC: [{ damage: 900, scaling: 1 }], BREAK: [{ damage: request.enemy?.weaknessBroken === true ? 5000 : 4500 }] },
    ZERO_STATS,
  ),
}

const breaker = (element: Element): Kit => ({
  characterId: 'breaker',
  path: 'Destruction',
  element,
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () =>
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }] })),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const member = (element: Element): MemberSetup => ({
  key: 'a',
  kit: breaker(element),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 400 },
  kernel: { unit: { characterId: 'breaker', lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: noBuild },
})

function setup(element: Element = 'Fire', cycles = 1, weaknesses: 'all' | Element[] = 'all') {
  const battle = new Battle({
    members: [member(element)],
    policy: [{ unit: 'a', use: 'basic', when: [] }],
    profile: { ...generic, toughness: 30 },
    enemyCount: 1,
    weaknesses,
    cycles,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
  const log: { type: string, at: number, detail?: unknown }[] = []
  const watch = <K extends keyof EngineEvents>(type: K, detail?: (e: EngineEvents[K]) => unknown) =>
    battle.timeline.bus.on(type, (e) => log.push({ type, at: battle.timeline.now, detail: detail?.(e) }))
  watch('weaknessBroken')
  watch('toughnessRecovered')
  watch('enemyAttack')
  watch('enemyTurnSkipped', (e) => e.reason)
  const asked: { enemy: string, at: number, broken: boolean }[] = []
  return { battle, log, asked, order: () => log.map((l) => l.type), at: (type: string, n = 0) => log.filter((l) => l.type === type)[n]?.at }
}

/** The enemy's first turn after the break at 25 AV: a full gauge plus the base 25% delay. */
const FIRST_TURN = (10_000 * (1 + BREAK_BASE_DELAY)) / ENEMY_SPD

describe('Enemies.addRecoveryHold', () => {
  it('a held enemy stays broken through its turn, does not act, and its next turn comes after the delay counted from 0', () => {
    const s = setup()
    let holds = 1
    s.battle.enemies.addRecoveryHold((enemy) => {
      s.asked.push({ enemy, at: s.battle.timeline.now, broken: s.battle.enemies.isBroken(enemy) })
      return holds-- > 0 ? 0.46 : undefined
    })
    s.battle.run()
    expect(s.order().slice(0, 4)).toEqual(['weaknessBroken', 'enemyTurnSkipped', 'toughnessRecovered', 'enemyAttack'])
    expect(s.log[1]!.detail).toBe('break-extended')
    expect(s.at('enemyTurnSkipped')).toBeCloseTo(FIRST_TURN, 6)
    // 0.46 of a full gauge from the held turn, not a full gauge plus 0.46.
    expect(s.at('toughnessRecovered')).toBeCloseTo(FIRST_TURN + 4600 / ENEMY_SPD, 6)
    expect(s.at('enemyAttack')).toBe(s.at('toughnessRecovered'))
    // Asked at the held turn and again at the next one (which it lets through); always for a broken enemy.
    expect(s.asked.map((a) => a.at)).toEqual([s.at('enemyTurnSkipped'), s.at('toughnessRecovered')])
    expect(s.asked.every((a) => a.broken && a.enemy === 'enemy1')).toBe(true)
  })

  it('keeps the enemy Weakness Broken between the held turn and its next turn (isBroken, isHeld only during the held turn)', () => {
    const s = setup()
    let holds = 1
    s.battle.enemies.addRecoveryHold(() => (holds-- > 0 ? 0.5 : undefined))
    const brokenAtSkip: boolean[] = []
    const heldDuring: boolean[] = []
    s.battle.timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === 'enemy1') heldDuring.push(s.battle.enemies.isHeld('enemy1'))
    })
    s.battle.timeline.bus.on('enemyTurnSkipped', ({ enemy }) => brokenAtSkip.push(s.battle.enemies.isBroken(enemy)))
    let brokenAfter: boolean | undefined
    s.battle.timeline.bus.on('turnEnd', (turn) => {
      if (turn.unit === 'enemy1' && brokenAfter === undefined) brokenAfter = s.battle.enemies.isBroken('enemy1')
    })
    s.battle.run()
    expect(brokenAtSkip).toEqual([true])
    expect(brokenAfter).toBe(true)
    expect(heldDuring[0]).toBe(true)
    expect(heldDuring[1]).toBe(false)
  })

  it('a rule that returns undefined changes nothing: the enemy recovers and acts at its turn', () => {
    const s = setup()
    s.battle.enemies.addRecoveryHold(() => undefined)
    s.battle.run()
    expect(s.order().slice(0, 3)).toEqual(['weaknessBroken', 'toughnessRecovered', 'enemyAttack'])
    expect(s.at('toughnessRecovered')).toBeCloseTo(FIRST_TURN, 6)
  })

  it('is not asked for an enemy that is not broken, nor at a frozen turn (Freeze holds the break itself), only at the thaw turn', () => {
    // Fire against an enemy weak only to Ice: never broken, so the rule is never asked, though the enemy takes its turns.
    const fire = setup('Fire', 1, ['Ice'])
    const asked: number[] = []
    fire.battle.enemies.addRecoveryHold(() => {
      asked.push(fire.battle.timeline.now)
      return 0.5
    })
    fire.battle.run()
    expect(fire.at('enemyAttack')).toBeDefined()
    expect(asked).toEqual([])

    const ice = setup('Ice')
    const iceAsked: number[] = []
    ice.battle.enemies.addRecoveryHold(() => {
      iceAsked.push(ice.battle.timeline.now)
      return undefined
    })
    ice.battle.run()
    expect(ice.order().slice(0, 4)).toEqual(['weaknessBroken', 'enemyTurnSkipped', 'toughnessRecovered', 'enemyAttack'])
    expect(ice.log[1]!.detail).toBe('frozen')
    // Asked once, at the turn after the frozen one (half a gauge later), not at the frozen turn.
    expect(iceAsked).toHaveLength(1)
    expect(iceAsked[0]).toBeCloseTo(FIRST_TURN + (10_000 * (1 - THAW_ADVANCE)) / ENEMY_SPD, 6)
  })

  it('is not asked when a mechanic ends the break (resetToughness)', () => {
    const s = setup()
    let asked = 0
    s.battle.enemies.addRecoveryHold(() => {
      asked++
      return 0.3
    })
    s.battle.member('a').instance.actions.basic!.use()
    expect(s.battle.enemies.isBroken('enemy1')).toBe(true)
    s.battle.enemies.resetToughness('enemy1')
    expect(s.battle.enemies.isBroken('enemy1')).toBe(false)
    expect(asked).toBe(0)
  })

  it('the first rule with a number decides; a pending skip (Sublimation) ends with the held turn', () => {
    const s = setup()
    const calls: string[] = []
    let first = 1
    s.battle.enemies.addRecoveryHold(() => {
      calls.push('first')
      return first-- > 0 ? 0.2 : undefined
    })
    s.battle.enemies.addRecoveryHold(() => {
      calls.push('second')
      return 0.9
    })
    s.battle.member('a').instance.actions.basic!.use()
    s.battle.enemies.skipNextTurn('enemy1', 'sublimation')
    s.battle.run()
    expect(calls.slice(0, 3)).toEqual(['first', 'first', 'second'])
    expect(s.log.filter((l) => l.type === 'enemyTurnSkipped').map((l) => l.detail).slice(0, 2)).toEqual(['break-extended', 'break-extended'])
    // The first held turn consumed the Sublimation skip, so no 'sublimation' skip follows.
    expect(s.log.some((l) => l.detail === 'sublimation')).toBe(false)
  })

  it('keeps no hold on an enemy that the rule (its own Break DMG) defeated (review RM-5)', () => {
    const tough = { ...generic, toughness: 30, hp: 1e6 }
    const battle = new Battle({
      members: [member('Fire')],
      policy: [{ unit: 'a', use: 'basic', when: [] }],
      profile: tough,
      enemyCount: 1,
      weaknesses: 'all',
      cycles: 1,
      start: { energy: 0, skillPoints: 3, techniques: false },
      kernel,
      stage: { id: 'hold', waves: [[{ profile: tough, name: 'x', weaknesses: ['Fire'], rank: 'minion' }], [{ profile: tough, name: 'y', weaknesses: ['Fire'], rank: 'minion' }]], targeting: 'highest-hp' },
    })
    battle.enemies.addRecoveryHold((enemy) => {
      battle.enemies.loseHp(enemy, 1e9)
      return 0.3
    })
    const heldAtTurn: boolean[] = []
    battle.timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === 'enemy1') heldAtTurn.push(battle.enemies.isHeld('enemy1'))
    }, { priority: -100 })
    battle.member('a').instance.actions.basic!.use()
    expect(battle.enemies.isBroken('enemy1')).toBe(true)
    battle.run()
    expect(heldAtTurn).toEqual([false])
    expect(battle.enemies.has('enemy1')).toBe(false)
  })

  it('refuses a negative delay', () => {
    const s = setup()
    s.battle.enemies.addRecoveryHold(() => -0.1)
    expect(() => s.battle.run()).toThrow(/recovery hold on enemy1 returned -0.1/)
  })
})
