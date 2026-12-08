import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EnemySpec } from '../battle/enemies'
import type { EngineEvents, TurnInfo } from '../engine'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Rule } from '../scenario/types'
import type { EnemyPhase } from '../stage/stage'
import type { Kit } from './kit'
import { SilverWolfLv999 } from './silverWolfLv999'

/**
 * Silver Wolf LV.999's Enhanced Basic ATK on a stage, where enemies die: its segments, "When dealing fatal damage to all enemies on
 * the field, this ability ends", and the continuation's extra turn "After attackable enemy targets appear" (decoded from
 * `Avatar_SilverWolf999_00_Ability.json`; docs/in-game-checks.md "Silver Wolf LV.999: the kill continuation").
 *
 * Prices: every hit is 1,000 per 100%. A bounce hit is 2.4% (24), a box 90% split among the enemies (900 in all), the Final Hit 100%
 * split (1,000 in all). Hidden MMR stays below 60, so the Hidden MMR factor is 1.
 */
const WAIT: EnemyAttack = { id: 'wait', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'charge' }
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

function enemyProfile(id: string, hp: number): EnemyProfile {
  return { id, level: 95, atk: 100, spd: 50, hp, toughness: 300, res: 0.2, controlRes: 0, attacks: [WAIT], pattern: [WAIT] }
}
const spec = (name: string, hp: number, over: Partial<EnemySpec> = {}): EnemySpec => ({ profile: enemyProfile(name, hp), name, weaknesses: ['Imaginary'], rank: 'elite', ...over })
const phase: EnemyPhase = { hpRatio: 1, opening: [], pattern: [WAIT], acts: true }
/** A boss with a second phase of `ratio` x its HP. */
const boss = (name: string, hp: number, ratio: number): EnemySpec =>
  spec(name, hp, { maxPhase: 2, phases: [phase, { ...phase, hpRatio: ratio, enter: { trigger: 'hp-zero', dispel: false, killSummons: false, actions: [] } }] })

const kernel: DamageKernel = {
  actionDamage(request) {
    const cb = request.attacker.characterConditionals?.certifiedBanger === true
    return fakeResult({
      BASIC: [{ damage: 1000, scaling: 1 }, ...(cb ? [{ damage: 1000, scaling: 1 }] : [])],
      SKILL: [{ damage: 1000, scaling: 1 }],
      UNIQUE: [{ damage: 1000, scaling: 1 }],
      ELATION_SKILL: [],
      BREAK: [{ damage: 0 }],
    })
  },
}

/** A teammate whose "killThenSpend" deals 100% to the primary target and then consumes a Skill Point, in one action. */
const Ally: Kit = {
  characterId: 'ally',
  path: 'Harmony',
  element: 'Imaginary',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.gainSkillPoints(1)) },
      killThenSpend: {
        kind: 'skill',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'killThenSpend', 'skill', () => {
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
          battle.spendSkillPoints(1, self.key)
        }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const member = (key: string, kit: Kit, characterId: string, baseSpd: number, eidolon = 0): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd },
  kernel: { unit: { characterId, lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

/** SW (SPD 100) and the ally (SPD 90) on a plain stage; her policy tries the Skill first. She enters Godmode at once (Hidden MMR 20). */
function swStage(waves: EnemySpec[][], options: { certifiedBanger?: boolean, eidolon?: number } = {}) {
  const policy: Rule[] = [
    { unit: 'sw', use: 'skill', when: [] },
    { unit: 'sw', use: 'basic', when: [] },
    { unit: 'a', use: 'basic', when: [] },
  ]
  const b = new Battle({
    members: [member('sw', SilverWolfLv999, '1506', 100, options.eidolon ?? 0), member('a', Ally, 'ally', 90)],
    policy,
    profile: waves[0]![0]!.profile,
    enemyCount: waves.flat().length,
    weaknesses: ['Imaginary'],
    cycles: 10,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'test-stage', waves, targeting: 'highest-hp' },
  })
  if (options.certifiedBanger === true) b.elation.onBattleStart()
  const self = b.member('sw').instance
  const q = (name: string) => self.quantities![name]!() as number
  b.elation.gainPunchline(60, 'test')
  b.elation.losePunchline(60, 'test')
  self.actions.ultimate!.use()
  const dealt: EngineEvents['damageDealt'][] = []
  b.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  /** The hits of every bounce part she attacks with, in order. */
  const bounces: number[] = []
  b.timeline.bus.on('attackResolved', (e) => {
    for (const p of e.parts) if (p.shape === 'bounce' && e.attacker === 'sw') bounces.push(p.hits)
  })
  const actions: string[] = []
  used.set(b, actions)
  b.timeline.bus.on('actionUsed', (e) => actions.push(e.action))
  const on = (enemy: string, ability: string) => dealt.filter((d) => d.enemy === enemy && d.ability === ability).reduce((s, d) => s + d.damage, 0)
  return { b, self, q, dealt, bounces, on }
}
const step = (b: Battle) => b.timeline.step((turn) => (b as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
const close = (a: number, x: number) => expect(a).toBeCloseTo(x, 6)
/** The last action used (enemies are named enemy1, enemy2, ... in spawn order). */
const used = new WeakMap<Battle, string[]>()
const lastAction = (b: Battle) => used.get(b)!.at(-1)

describe('the Enhanced Basic ATK in segments (SilverWolf999_00_Skill11_Shoot)', () => {
  it('a fresh use: 34 bounces, a box, 34, a box, 32, a box, then the Final Hit', () => {
    const { b, self, bounces } = swStage([[spec('w1', 1e9)]])
    const order: string[] = []
    b.timeline.bus.on('attackResolved', (e) => order.push(e.parts.map((p) => (p.shape === 'bounce' ? `bounce ${p.hits}` : `${e.ability} ${p.shape}`)).join('+')))
    self.actions.basic!.use()
    expect(bounces).toEqual([34, 34, 32])
    expect(order).toEqual(['bounce 34', 'UNIQUE aoe', 'bounce 34', 'UNIQUE aoe', 'bounce 32', 'UNIQUE aoe', 'BASIC aoe'])
  })
})

describe('the Hidden MMR factor, read per segment (OnBeforeHitAll)', () => {
  it('a Funky Munch Bean from box 1 that takes Hidden MMR to 120 raises the next segments to x1.3', () => {
    const { b, self, q, dealt } = swStage([[spec('w1', 1e9)]])
    // Hidden MMR 20 after the Ultimate; +99.5 makes 119.5 (factor 1.15). Box 1 (the first roll, uniform) is a Bean with 1/3: +1.
    b.elation.gainPunchline(99.5, 'test')
    b.elation.losePunchline(99.5, 'test')
    expect(q('hidden_mmr')).toBeCloseTo(119.5, 9)
    self.actions.basic!.use()
    const basic = dealt.filter((d) => d.ability === 'BASIC').map((d) => d.damage)
    close(basic[0]!, 34 * 24 * 1.15)
    close(basic[1]!, 34 * 24 * 1.3)
  })
})

describe('the kill continuation (DamagePerformFinishOnKillAll, IsStackingSkill11Succession)', () => {
  it('bounces that kill the whole field end the ability: no box, no Final Hit, no use spent; the extra turn comes when the next wave appears, before anyone acts, and carries on with what was left', () => {
    const { b, self, q, bounces, on } = swStage([[spec('w1', 500)], [spec('w2', 1e9)]])
    expect(q('enhanced_basic_left')).toBe(3)
    self.actions.basic!.use()
    // 500 HP / 24 per bounce: wave 1 down after 20.83 bounces of the first 34.
    expect(bounces).toEqual([34])
    expect(b.enemies.wave).toBe(2)
    expect(q('kill_continuations')).toBe(1)
    expect(q('enhanced_basic_left')).toBe(3)
    expect(on('enemy1', 'UNIQUE') + on('enemy1', 'BIG_FLIPPING_SWORD')).toBe(0)
    expect(b.timeline.pendingExtraTurns()).toEqual(['sw'])
    // The next turn is hers, an extra turn; her policy's Skill is not usable in it: the continuation is the Enhanced Basic ATK.
    const turn = step(b)
    expect(turn).toMatchObject({ kind: 'turn', unit: 'sw', extra: true })
    expect(lastAction(b)).toBe('alpha_wolf_instant_continued')
    expect(b.skillPoints).toBeGreaterThanOrEqual(3)
    // Totals are what was left (100 - 500 / 24 bounces, 3 boxes): ceil(79.17 / 3) = 27, 27, then the 25.17 left.
    const left = 100 - 500 / 24
    expect(bounces.length).toBe(4)
    expect(bounces.slice(1, 3)).toEqual([27, 27])
    close(bounces[3]!, left - 54)
    // On wave 2: the bounces left and the Final Hit (BASIC), the 3 boxes; the use is spent at the Final Hit.
    close(on('enemy2', 'BASIC'), left * 24 + 1000)
    close(on('enemy2', 'UNIQUE'), 3 * 900)
    expect(q('enhanced_basic_left')).toBe(2)
    expect(b.timeline.pendingExtraTurns()).toEqual([])
  })

  it('a box that kills the whole field ends it too: the continuation has the boxes and bounces after it', () => {
    // 34 bounces (816) leave 684 of 1,500; box 1 (900) kills.
    const { b, self, bounces, on } = swStage([[spec('w1', 1500)], [spec('w2', 1e9)]])
    self.actions.basic!.use()
    expect(on('enemy1', 'UNIQUE')).toBeCloseTo(900, 6)
    step(b)
    expect(bounces).toEqual([34, 33, 33])
    close(on('enemy2', 'BASIC'), 66 * 24 + 1000)
    close(on('enemy2', 'UNIQUE'), 2 * 900)
  })

  it('a kill by the last box leaves only the Final Hit for the continuation', () => {
    // 100 bounces (2,400) + 2 boxes (1,800) + their Swords (at most 360) stay below 4,800; box 3 (900) kills.
    const { b, self, q, bounces, on } = swStage([[spec('w1', 4800)], [spec('w2', 1e9)]])
    self.actions.basic!.use()
    expect(q('kill_continuations')).toBe(1)
    step(b)
    expect(bounces).toEqual([34, 34, 32])
    close(on('enemy2', 'BASIC'), 1000)
    expect(on('enemy2', 'UNIQUE')).toBe(0)
    expect(q('enhanced_basic_left')).toBe(2)
  })

  it("an enemy held by its phase change's HP lock: the segment's bounces go on (spent), and the continuation comes after the new phase", () => {
    const { b, self, q, bounces, on } = swStage([[boss('boss', 500, 100)]])
    self.actions.basic!.use()
    expect(q('kill_continuations')).toBe(1)
    expect(b.enemies.ids).toEqual(['enemy1'])
    step(b)
    expect(lastAction(b)).toBe('alpha_wolf_instant_continued')
    // 66 bounces left (not 100 - 500 / 24): 22, 22, 22.
    expect(bounces).toEqual([34, 22, 22, 22])
    // The boss under its lock still takes its share of the segment (Bounce_SelectTarget: HP > 0): all 34 land on it, 316 of them
    // wasted; then the 66 left and the Final Hit in phase 2.
    close(on('enemy1', 'BASIC'), 34 * 24 + 66 * 24 + 1000)
  })

  it('an extra turn of hers queued before the kill comes first and is not the continuation; the continuation follows', () => {
    const { b, self, bounces, q } = swStage([[spec('w1', 500)], [spec('w2', 1e9)]])
    b.grantExtraTurn('sw')
    self.actions.basic!.use()
    expect(b.timeline.pendingExtraTurns()).toEqual(['sw', 'sw'])
    // That turn is a plain Godmode turn: her Skill is not usable in Godmode (Skill02 UsableConditions), so it is a FRESH Enhanced
    // Basic ATK (no succession mark: `Skill11_Phase02` starts at 100 bounces / 3 boxes), which completes on wave 2 and spends a use.
    step(b)
    expect(lastAction(b)).toBe('alpha_wolf_instant')
    expect(bounces.slice(1, 4)).toEqual([34, 34, 32])
    expect(q('enhanced_basic_left')).toBe(2)
    // The continuation's turn follows; the fresh use overwrote the use in progress (the kit keeps one `progress`), so it is a fresh use
    // too. What the game's `Skill11_Shoot_LeftCount` / `Item_LeftCount` hold after such a fresh use is not decoded (assumptions SW999-Q1).
    step(b)
    expect(lastAction(b)).toBe('alpha_wolf_instant')
    expect(q('enhanced_basic_left')).toBe(1)
  })

  it('a kill-all still waiting when a turn begins is lost (OnListenAllowAction), and the next use starts afresh', () => {
    const { b, self, q, bounces } = swStage([[spec('w1', 500)], [spec('w2', 1e9)]])
    // Inside another action the field is settled only at its end: a turn beginning before that drops the wait.
    b.performAction('a', 'outer', 'skill', () => {
      self.actions.basic!.use()
      b.timeline.bus.emit('turnStart', { unit: 'a', serial: 999, index: 1, at: 0, cycle: 1 })
    })
    expect(b.enemies.wave).toBe(2)
    expect(b.timeline.pendingExtraTurns()).toEqual([])
    expect(q('enhanced_basic_left')).toBe(3)
    self.actions.basic!.use()
    expect(lastAction(b)).toBe('alpha_wolf_instant')
    expect(bounces).toEqual([34, 34, 34, 32])
  })

  it("E2: an extra turn earned while a kill-all waits comes after the continuation (Rank02InsertRetarget waits for it)", () => {
    const { b, self, q } = swStage([[spec('w1', 500)], [spec('w2', 1e9)]], { eidolon: 2 })
    // Inside another action the field settles only at its end: the kill-all waits while 110 Hidden MMR come (E2: 20 + 110 >= 120).
    b.performAction('a', 'outer', 'skill', () => {
      self.actions.basic!.use()
      b.elation.gainPunchline(110, 'test')
      b.elation.losePunchline(110, 'test')
      expect(b.timeline.pendingExtraTurns()).toEqual([])
    })
    expect(b.timeline.pendingExtraTurns()).toEqual(['sw', 'sw'])
    expect(q('enhanced_basic_left')).toBe(4)
    step(b)
    expect(lastAction(b)).toBe('alpha_wolf_instant_continued')
  })

  it('no continuation after the last wave: the stage is cleared', () => {
    const { b, self, q } = swStage([[spec('w1', 500)]])
    self.actions.basic!.use()
    expect(q('kill_continuations')).toBe(1)
    expect(b.enemies.cleared).toBe(true)
    expect(b.timeline.pendingExtraTurns()).toEqual([])
  })

  it('every buff on her lasts 1 more turn at each kill-all (once in a turn), debuffs do not', () => {
    const { b, self } = swStage([[spec('w1', 500)], [spec('w2', 500)], [spec('w3', 1e9)]])
    const { modifiers } = b.timeline
    modifiers.apply({ id: 'buff', target: 'sw', source: 'sw', duration: { turns: 2, tick: 'turnEnd' } })
    modifiers.apply({ id: 'debuff', target: 'sw', source: 'sw', debuff: true, duration: { turns: 2, tick: 'turnEnd' } })
    const left = (id: string) => modifiers.on('sw').find((m) => m.id === id)!.turnsLeft
    self.actions.basic!.use()
    expect(left('buff')).toBe(3)
    expect(left('debuff')).toBe(2)
    // The continuation (its own turn) wipes wave 2: +1 again, then its turn end ticks.
    step(b)
    expect(lastAction(b)).toBe('alpha_wolf_instant_continued')
    expect(b.enemies.wave).toBe(3)
    expect(left('buff')).toBe(3)
    expect(left('debuff')).toBe(1)
  })
})

describe('a Zone Top Loot Box with no enemy standing ("it will instead trigger on a newly entering enemy target")', () => {
  it('waits for the next wave; the field settles again after it, not inside the first event', () => {
    const { b, on, dealt } = swStage([[spec('w1', 500)], [spec('w2', 900)], [spec('w3', 1e9)]], { certifiedBanger: true })
    let depth = 0
    let deepest = 0
    const standing: number[] = []
    b.timeline.bus.on('fieldSettled', (e) => {
      depth += 1
      deepest = Math.max(deepest, depth)
      standing.push(e.standing)
    }, { priority: 1000 })
    b.timeline.bus.on('fieldSettled', () => { depth -= 1 }, { priority: -1000 })
    b.member('a').instance.actions.killThenSpend!.use()
    expect(dealt.filter((d) => d.ability === 'UNIQUE' && d.enemy === 'enemy1')).toEqual([])
    // The held box (900 on its own) defeats wave 2 when it lands: wave 3 is on the field after the same action.
    close(on('enemy2', 'UNIQUE'), 900)
    expect(b.enemies.wave).toBe(3)
    expect(deepest).toBe(1)
    expect(standing).toEqual([1, 1])
  })

  it('is lost when no enemy comes', () => {
    const { b, dealt } = swStage([[spec('w1', 500)]], { certifiedBanger: true })
    b.member('a').instance.actions.killThenSpend!.use()
    expect(b.enemies.cleared).toBe(true)
    expect(dealt.filter((d) => d.ability === 'UNIQUE')).toEqual([])
  })
})
