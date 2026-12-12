import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { EnemyInteraction, RageState } from '../stage/interactions'
import { Battle } from './battle'
import type { MemberSetup } from './battle'
import type { EnemySpec } from './enemies'
import { RAGE_SPD } from './enemyMechanics'

// `rage-state` (local fork 2026-12-07, framework ledger 74: Hoolay's Moon Rage), `ally_delay` and the summon timer's delay in a rage.
// Generic, from the stage data (tools/gamedata/stages/interactions.mjs).

const atk = (id: string, over: Partial<EnemyAttack> = {}): EnemyAttack => ({ id, target: 'single', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, ...over })
const quiet = (id: string): EnemyAttack => atk(id, { target: 'none' })

function boss(attacks: EnemyAttack[], pattern: EnemyAttack[], interactions: EnemyInteraction[], over: Partial<EnemySpec> = {}, prof: Partial<EnemyProfile> = {}): EnemySpec {
  const profile: EnemyProfile = { id: 'boss', level: 95, atk: 100, spd: 100, hp: 1e9, toughness: 600, res: 0.2, controlRes: 0, attacks, pattern, ...prof }
  return { profile, name: 'boss', weaknesses: ['Fire'], rank: 'boss', interactions, ...over }
}

/** A Fire character whose Basic deals 1 DMG and `toughness` Toughness, SPD `spd`; `attacks` false: it never attacks (a buff only). */
const striker = (attacks = true, toughness = 0): Kit => ({
  characterId: 'striker',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => {
          battle.gainSkillPoints(1)
          if (attacks) battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness }] })
        }),
      },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 1, scaling: 1 }], BREAK: [{ damage: 0 }] }) }

const ally = (spd: number, attacks = true, toughness = 0): MemberSetup => ({
  key: 'a',
  kit: striker(attacks, toughness),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 0, baseSpd: spd },
  kernel: {
    unit: { characterId: 'striker', lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
})

function run(enemy: EnemySpec, cycles: number, member = ally(100, false)) {
  const b = new Battle({
    members: [member],
    policy: [{ unit: 'a', use: 'basic', when: [] }],
    profile: enemy.profile,
    enemyCount: 1,
    weaknesses: ['Fire'],
    cycles,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'rage', waves: [[enemy]], targeting: 'highest-hp' },
  })
  const log: string[] = []
  b.timeline.bus.on('enemyAction', (e) => log.push(`${Math.round(b.timeline.now * 10) / 10} ${e.enemy === 'enemy1' ? '' : `${e.enemy}:`}${e.attack}`))
  return { b, log }
}

const rageOf = (b: Battle, e: string) => (b as unknown as { enemyMechanics: { rageOf(e: string): { raging: boolean, ownerRaging: boolean, irate: number, count: number } | undefined } }).enemyMechanics.rageOf(e)

const rage = (over: Partial<RageState> = {}): RageState => ({
  kind: 'rage-state', triggerAttacks: 3, spdPct: [0.5], patterns: [['r1', 'r2']], countdownSpd: 40, summonTimerAfterCountdown: 0.1, summonsExtraActions: 0, ...over,
})

describe('rage-state', () => {
  it('after the Nth enemy attack: acts at once, SPD up, its rage pattern; the countdown ends it (own order from the start)', () => {
    const [a, b2, r1, r2] = [atk('a'), atk('b'), atk('r1'), atk('r2')]
    const { b, log } = run(boss([a, b2, r1, r2], [a, b2], [rage()]), 7)
    const spdAt = new Map<string, number>()
    b.timeline.bus.on('enemyAction', () => spdAt.set(log.at(-1)!, b.timeline.spd('enemy1')), { priority: -1 })
    b.run()
    // a (100), b (200), a (300) = 3rd attack: the rage at once (300), SPD 150 (366.7, 433.3, 500), the countdown (SPD 40) at 550 ends it:
    // the turn due at 566.7 (1/4 of a gauge at SPD 150) comes at 575 at SPD 100, from the start of its own order.
    expect(log.slice(0, 9)).toEqual(['100 a', '200 b', '300 a', '300 r1', '366.7 r2', '433.3 r1', '500 r2', '575 a', '675 b'])
    expect(spdAt.get('366.7 r2')).toBe(150)
    expect(spdAt.get('575 a')).toBe(100)
    expect(b.timeline.modifiers.on('enemy1').some((m) => m.id === RAGE_SPD)).toBe(false)
  })

  it('its rage loop is its phase\'s: phase 1 one loop, phase 2 another (MR3, Hoolay: own loop in phase 1, Barrenness loop in phase 2)', () => {
    // Data (framework job recheck-fixes): Hoolay's RageStatus (phase 1) sets AIFlag 1 = his own loop from Skill01; RageStatusPhase2 sets
    // AIFlag 5 = Skill04 first. Recording 2026.12.10 01.38.28.12: a phase-1 rage began Fang (skill01), Severed Iron (skill02).
    const [a, r1, r2] = [atk('a'), atk('r1'), atk('r2')]
    const p = { hpRatio: 1, opening: [], pattern: [a], acts: true }
    const spec = boss([a, r1, r2], [a], [rage({ triggerAttacks: 1, spdPct: [0, 0], patterns: [['r1'], ['r2']], countdownSpd: 1 })], {
      maxPhase: 2, phases: [p, { ...p, enter: { trigger: 'hp-zero', dispel: false, killSummons: false, actions: [] } }],
    }, { hp: 3 })
    // The ally (SPD 50: AV 200, 400, 600) deals 1 a Basic: phase 1 ends at AV 600. Boss a at 100 starts the rage: r1 at once, then each 100.
    const { b, log } = run(spec, 8, ally(50, true))
    b.run()
    // The phase change at 600 ends the rage (its gauge kept: it acts at 600); its own a (the trigger) starts a phase-2 rage: r2 at once.
    expect(log.slice(0, 9)).toEqual(['100 a', '100 r1', '200 r1', '300 r1', '400 r1', '500 r1', '600 a', '600 r2', '700 r2'])
  })

  it('attacks in the rage do not count toward the next; actions without damage never count', () => {
    const [a, w, r1] = [atk('a'), quiet('w'), atk('r1')]
    const { b, log } = run(boss([a, w, r1], [a, w], [rage({ patterns: [['r1']], countdownSpd: 1000 })]), 8)
    b.run()
    // a, w, a, w, a: the third attack is at 500. Countdown SPD 1000: ends at 510. Then a (counted 1) ...
    expect(log.slice(0, 6)).toEqual(['100 a', '200 w', '300 a', '400 w', '500 a', '500 r1'])
    expect(rageOf(b, 'enemy1')).toMatchObject({ raging: false })
    const rages = log.filter((l) => l.endsWith(' r1')).length
    // Over 8 cycles (850 AV): the first rage at 500, the next needs 3 more of its own attacks (a at ~600, ~800, ...): at most one more.
    expect(rages).toBeLessThanOrEqual(2)
  })

  it('counter: +1 per enemy attack, +1 more for its own; at max it uses its attack at once and the counter is 0', () => {
    const [a, r1, chase] = [atk('a'), atk('r1'), atk('chase')]
    const def = rage({
      triggerAttacks: 1, patterns: [['r1']], countdownSpd: 1,
      counter: { start: 3, max: 8, perEnemyAttack: 1, perOwnAttack: 1, perAllyAttack: 1, attack: 'chase', atZero: { toughness: 0, delay: 0, reset: 4 } },
    })
    const { b, log } = run(boss([a, r1, chase], [a], [def]), 3)
    const irate: number[] = []
    b.timeline.bus.on('enemyAttackDone', () => irate.push(rageOf(b, 'enemy1')!.irate), { priority: -1 })
    b.run()
    // a at 100 starts the rage (3, right after that attack: review EA-5). r1 at once: 5, then at 166.7: 7, 233.3: 8 = max -> chase at once (not counted), 0.
    expect(log.slice(0, 6)).toEqual(['100 a', '100 r1', '166.7 r1', '233.3 r1', '233.3 chase', '300 r1'])
    expect(irate.slice(0, 6)).toEqual([3, 5, 7, 8, 8, 2])
  })

  it('counter: each ally action that attacks takes 1 off below the max; taken to 0: Toughness lost, delayed, reset', () => {
    const [a, r1, chase] = [atk('a'), quiet('r1'), atk('chase')]
    const def = rage({
      triggerAttacks: 1, spdPct: [0], patterns: [['r1']], countdownSpd: 1,
      counter: { start: 3, max: 8, perEnemyAttack: 1, perOwnAttack: 1, perAllyAttack: 1, attack: 'chase', atZero: { toughness: 180, delay: 0.25, reset: 4 } },
    })
    // Ally SPD 200 (AV 50, 100, ...) attacks; the boss's rage turns deal nothing (r1 quiet: no counter gain).
    const { b, log } = run(boss([a, r1, chase], [a], [def]), 4, ally(200, true))
    const at: { now: number, irate: number, tough: number }[] = []
    b.timeline.bus.on('attackResolved', () => at.push({ now: b.timeline.now, irate: rageOf(b, 'enemy1')!.irate, tough: b.enemies.toughness('enemy1') }), { priority: -1 })
    const atTurn = new Map<number, number>()
    b.timeline.bus.on('turnStart', ({ unit }) => { if (unit === 'a') atTurn.set(Math.round(b.timeline.now), rageOf(b, 'enemy1')!.irate) })
    b.run()
    // After the AV-250 action took it to 0: reset to 4 (the ally's AV-300 turn starts at 4).
    expect(atTurn.get(300)).toBe(4)
    // Boss a at 100 -> rage, counter 3 (r1 at once at 100). Ally 150: 2, 200: 1, 250: 0 -> after it: 180 Toughness off, delayed 25%, counter 4.
    expect(at.filter((x) => x.now > 100).slice(0, 3).map((x) => x.irate)).toEqual([2, 1, 0])
    expect(rageOf(b, 'enemy1')!.irate).toBeLessThanOrEqual(4)
    expect(b.enemies.toughness('enemy1')).toBeLessThanOrEqual(600 - 180)
    // Its r1 turns: 100 (at once), 200, then the 25% delay at 250 moves 300 to 325.
    expect(log.filter((l) => l.endsWith(' r1')).slice(0, 3)).toEqual(['100 r1', '200 r1', '325 r1'])
  })

  it('a Weakness Break ends its own part (SPD, pattern); its summons keep their extra actions until the countdown', () => {
    const [a, r1] = [atk('a'), atk('r1')]
    const wolf: EnemySpec = { profile: { id: 'wolf', level: 95, atk: 100, spd: 100, hp: 1e9, toughness: 90, res: 0.2, controlRes: 0, attacks: [atk('bite'), atk('gnaw')], pattern: [atk('bite'), atk('gnaw')] }, name: 'wolf', weaknesses: ['Fire'], rank: 'minion' }
    const timer: EnemyInteraction = { kind: 'summon-timer', spd: 1, count: 1, actsOnPhaseChange: false, phases: [{ phase: 1, summons: [{ keys: ['wolf'], odds: [1], delay: 1 }] }] }
    const spec = boss([a, r1], [a], [rage({ triggerAttacks: 2, patterns: [['r1']], summonsExtraActions: 1, countdownSpd: 20 }), timer], { summons: [{ spec: wolf, count: 1 }] }, { toughness: 60 })
    // Ally SPD 100 attacks with 30 Toughness: the boss (60) breaks at AV 200.
    const { b, log } = run(spec, 4, ally(100, true, 30))
    b.run()
    // The boss and the wolf (summoned at once, first turn at 100) attack at 100: the 2nd attack -> rage after the wolf's turn.
    expect(log.slice(0, 3)).toEqual(['100 a', '100 enemy2:bite', '100 r1'])
    // In the rage the wolf takes 2 actions a turn (until the countdown at 600); the boss is broken at 200: back to its own order.
    expect(log).toContain('200 enemy2:gnaw')
    expect(log).toContain('200 enemy2:bite')
    expect(rageOf(b, 'enemy1')).toMatchObject({ ownerRaging: false })
    expect(b.timeline.modifiers.on('enemy1').some((m) => m.id === RAGE_SPD)).toBe(false)
  })

  it('the count reached while it is Weakness Broken still starts the rage, with its own part: it acts at once (review EA-1)', () => {
    // RageControllerV2: Hoolay's Skill07 only when not broken, else the level's RageStart; both give every Moon Rage unit RageMarkV2 and the
    // RageListener gives the owner its part with no Break check (SetActionDelay 0, RageStatus, BloodRage).
    const [a, r1] = [atk('a'), atk('r1')]
    const minion: EnemySpec = { profile: { id: 'wolf', level: 95, atk: 100, spd: 100, hp: 1e6, toughness: 90, res: 0.2, controlRes: 0, attacks: [atk('bite')], pattern: [atk('bite')] }, name: 'wolf', weaknesses: ['Fire'], rank: 'minion' }
    const spec = boss([a, r1], [a], [rage({ triggerAttacks: 1, patterns: [['r1']], countdownSpd: 1 })], {}, { spd: 50, toughness: 60 })
    const b = new Battle({
      members: [ally(200, true, 30)],
      policy: [{ unit: 'a', use: 'basic', when: [] }],
      profile: spec.profile,
      enemyCount: 1,
      weaknesses: ['Fire'],
      cycles: 1,
      start: { energy: 0, skillPoints: 3, techniques: false },
      kernel,
      stage: { id: 'rage', waves: [[spec, minion]], targeting: 'highest-hp' },
    })
    const log: string[] = []
    let brokenAtRage: boolean | undefined
    b.timeline.bus.on('enemyAction', (e) => {
      log.push(`${Math.round(b.timeline.now * 10) / 10} ${e.enemy === 'enemy1' ? '' : `${e.enemy}:`}${e.attack}`)
      if (e.enemy === 'enemy2' && brokenAtRage === undefined) brokenAtRage = b.enemies.isBroken('enemy1')
    })
    b.run()
    // The ally (SPD 200, 30 Toughness a hit) breaks the boss at AV 100; the wolf's bite at 100 is the count: the boss, broken, rages and
    // acts at once (its turn ends the break), in its rage pattern.
    expect(brokenAtRage).toBe(true)
    expect(log.slice(0, 2)).toEqual(['100 enemy2:bite', '100 r1'])
    expect(rageOf(b, 'enemy1')).toMatchObject({ raging: true, ownerRaging: true, count: 0 })
  })

  it("the rage starts right after the attack that reaches the count, before the next action of the attacker's turn (review EA-5)", () => {
    const [a, b2, r1] = [atk('a'), atk('b'), atk('r1')]
    const { b, log } = run(boss([a, b2, r1], [a, b2], [rage({ triggerAttacks: 1, patterns: [['r1']], countdownSpd: 1 })], { oneMorePerTurn: { extra: 1 } }), 1)
    const spdAt: number[] = []
    b.timeline.bus.on('enemyAction', () => spdAt.push(b.timeline.spd('enemy1')), { priority: -1 })
    b.run()
    // Two actions a turn: 'a' at 100 starts the rage, so its extra action is already the rage pattern at the rage SPD; then it acts at once.
    expect(log.slice(0, 4)).toEqual(['100 a', '100 r1', '100 r1', '100 r1'])
    expect(spdAt.slice(0, 2)).toEqual([100, 150])
  })

  it('counter at its max while an action block holds it: no Lupine Chase and the count stays at the max; the next enemy attack after the block sets it off (review EA-3)', () => {
    const [a, r1, chase] = [atk('a'), atk('r1'), atk('chase')]
    const def = rage({
      triggerAttacks: 1, patterns: [['r1']], countdownSpd: 1,
      counter: { start: 3, max: 8, perEnemyAttack: 1, perOwnAttack: 1, perAllyAttack: 1, attack: 'chase', atZero: { toughness: 0, delay: 0, reset: 4 } },
    })
    const { b, log } = run(boss([a, r1, chase], [a], [def]), 3)
    b.enemies.addActionBlock(() => b.timeline.now < 250)
    const irate: string[] = []
    b.timeline.bus.on('enemyAttackDone', (e) => irate.push(`${e.attack} ${rageOf(b, 'enemy1')!.irate}`), { priority: -1 })
    b.run()
    // As in the counter test, the max is reached at 233.3, but blocked: no chase, still 8. The next attack (300) asks again: chase, then 0.
    expect(log.slice(0, 6)).toEqual(['100 a', '100 r1', '166.7 r1', '233.3 r1', '300 r1', '300 chase'])
    expect(irate.slice(0, 6)).toEqual(['a 3', 'r1 5', 'r1 7', 'r1 8', 'r1 8', 'chase 8'])
    expect(rageOf(b, 'enemy1')!.irate).toBeLessThan(8)
  })

  it('the summon timer next turn is SET to summonTimerAfterCountdown AV after the countdown first turn (framework ledger 128)', () => {
    const [a, r1] = [atk('a'), atk('r1')]
    const wolf: EnemySpec = { profile: { id: 'wolf', level: 95, atk: 100, spd: 1, hp: 1e9, toughness: 90, res: 0.2, controlRes: 0, attacks: [atk('bite')], pattern: [atk('bite')] }, name: 'wolf', weaknesses: ['Fire'], rank: 'minion' }
    const at = (after: number, timerSpd: number) => {
      const timer: EnemyInteraction = { kind: 'summon-timer', spd: timerSpd, count: 1, actsOnPhaseChange: false, actsAtOnce: false, phases: [{ phase: 1, summons: [{ keys: ['wolf'], odds: [1], delay: 1 }] }] }
      const { b } = run(boss([a, r1], [a], [rage({ triggerAttacks: 1, patterns: [['r1']], summonTimerAfterCountdown: after, countdownSpd: 50 }), timer], { summons: [{ spec: wolf, count: 1 }] }, { spd: 200 }), 4)
      const summoned: number[] = []
      const countdown: number[] = []
      b.timeline.bus.on('turnStart', ({ unit }) => {
        const now = Math.round(b.timeline.now * 10) / 10
        if (unit === 'enemy1:summon-timer') summoned.push(now)
        if (unit === 'enemy1:rage-countdown') countdown.push(now)
      })
      b.run()
      return [countdown[0], summoned[0]]
    }
    // The boss's first attack at AV 50 starts the rage; the countdown (SPD 50) acts a full gauge later, at 250. The timer (SPD 100, due
    // at 100) is moved to 0.1 AV after it: 250.1 (the old reading, a 0.1-gauge delay, gave 110).
    expect(at(0.1, 100)).toEqual([250, 250.1])
    expect(at(5, 100)).toEqual([250, 255])
    // A set, not a delay: a timer due later (SPD 4: at 2,500) comes right after the countdown too.
    expect(at(0.1, 4)).toEqual([250, 250.1])
  })
})

describe('ally_delay', () => {
  it('each ally an attack hits is delayed by that share of a gauge', () => {
    const slam = atk('slam', { target: 'aoe', allyDelay: 0.2 })
    const turns = (attack: EnemyAttack) => {
      const { b } = run(boss([attack], [attack], [], {}, { spd: 125 }), 2)
      const t: number[] = []
      b.timeline.bus.on('turnStart', ({ unit }) => { if (unit === 'a') t.push(Math.round(b.timeline.now * 10) / 10) })
      b.run()
      return t.slice(0, 2)
    }
    // Boss SPD 125 (AV 80, 160): each hit delays the ally 20% (20 AV): its turns due at 100, 200 come at 120, 240.
    expect(turns(slam)).toEqual([120, 240])
    expect(turns(atk('slam', { target: 'aoe' }))).toEqual([100, 200])
  })
})
