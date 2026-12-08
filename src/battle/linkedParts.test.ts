import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { ChargeState, EnemyInteraction } from '../stage/interactions'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'

// Linked parts and charge states (src/stage/interactions.ts: linked-summons, part-broken, weakness-from-summons, super-armor that
// follows its summoner, charge-state; framework ledger row 47, the Guide of Withering and Decay). Generic, from the stage data.

const STRIKE: EnemyAttack = { id: 'strike', target: 'single', multiplier: 1, adjacentMultiplier: 0, hits: 1, energy: 0 }

function profile(id: string, hp: number, over: Partial<EnemyProfile> = {}): EnemyProfile {
  return { id, level: 95, atk: 100, spd: 1, hp, toughness: 600, res: 0.2, controlRes: 0, attacks: [STRIKE], pattern: [STRIKE], ...over }
}

function enemy(name: string, hp: number, interactions: EnemyInteraction[] = [], over: Partial<EnemySpec> = {}, prof: Partial<EnemyProfile> = {}): EnemySpec {
  return { profile: profile(name, hp, prof), name, weaknesses: ['Fire'], rank: 'boss', interactions, ...over }
}

/** A Fire character: Basic (`shape`, 30 toughness; first pays `hpCost` of its own HP), SPD 100 (AV 100, 200, ...). */
const striker = (shape: 'single' | 'aoe' = 'single', hpCost = 0): Kit => ({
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
          if (hpCost > 0) battle.party.consumeHp(self.key, hpCost, self.key)
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape, scaling: 1, hit: 0, toughness: 30 }] })
        }),
      },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})
const Striker = striker()

/** 1,000 per Basic x (1 + FINAL_DMG) x (1 + VULNERABILITY) from the injected buffs; no Break DMG. */
const kernel: DamageKernel = {
  actionDamage: (request: DamageRequest) => {
    const sum = (stat: string) => (request.injectedBuffs ?? []).filter((b) => b.stat === stat).reduce((s, b) => s + b.value, 0)
    return fakeResult({ BASIC: [{ damage: 1000 * (1 + sum('FINAL_DMG')) * (1 + sum('VULNERABILITY')), scaling: 1 }], BREAK: [{ damage: 0 }] })
  },
}

/** The ally: 1,000 HP, no DEF (an enemy STRIKE takes 100 = 10% of its Max HP). */
const member: MemberSetup = {
  key: 'a',
  kit: Striker,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1000, def: 0, baseSpd: 100 },
  kernel: {
    unit: { characterId: 'striker', lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
}

function battle(boss: EnemySpec, over: Partial<BattleSetup> = {}): Battle {
  return new Battle({
    members: [member],
    policy: [{ unit: 'a', use: 'basic', when: [] }],
    profile: boss.profile,
    enemyCount: 1,
    weaknesses: ['Fire'],
    cycles: 20,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'linked', waves: [[boss]], targeting: 'highest-hp' },
    ...over,
  })
}

/** An Arm: minion, SPD 1 (no turn in these fights unless given), its own listed Weakness and a 30 bar (one Basic breaks it). */
const arm = (name: string, weak: EnemySpec['weaknesses'], interactions: EnemyInteraction[] = [], prof: Partial<EnemyProfile> = {}): EnemySpec =>
  enemy(name, 600_000, interactions, { rank: 'minion', weaknesses: weak }, { toughness: 30, ...prof })
const linked = (sharedHp = true): EnemyInteraction => ({ kind: 'linked-summons', summons: [{ key: 'armL', place: 'before' }, { key: 'armR', place: 'after' }], sharedHp })
const withArms = (interactions: EnemyInteraction[], arms: EnemySpec[], prof: Partial<EnemyProfile> = {}): EnemySpec =>
  enemy('boss', 10_000, interactions, { summons: arms.map((spec) => ({ spec, count: 1 })) }, prof)
const at = (target: string): Partial<BattleSetup> => ({ policy: [{ unit: 'a', use: 'basic', when: [], enemyTarget: target }] })
const mechanics = (b: Battle) => (b as unknown as { enemyMechanics: { chargeOf(e: string): { mode: string, gauge: number, protections: boolean } | undefined } }).enemyMechanics

describe('linked-summons', () => {
  it('stand before / after it from the start, share its HP (a hit on one takes its HP), never die, and leave with it', () => {
    // Every Basic (1,000) on the R Arm: the boss loses 1,000 per AV and falls at AV 1,000; both Arms leave with it.
    const b = battle(withArms([linked()], [arm('armL', ['Fire']), arm('armR', ['Ice'])]), at('armR'))
    expect(b.enemies.ids).toEqual(['enemy2', 'enemy1', 'enemy3'])
    expect(b.enemies.specOf('enemy2').name).toBe('armL')
    expect(b.enemies.hpHolder('enemy3')).toBe('enemy1')
    // A bounce never takes a linked summon off the field (only its summoner's defeat does).
    expect(b.enemies.damageToFatal('enemy3')).toBe(Infinity)
    const result = b.run()
    expect(result.stage).toMatchObject({ cleared: true, clearedAt: 1000 })
    expect(result.stage!.enemies.find((e) => e.name === 'armR')!.defeatedAt).toBe(1000)
  })

  it('without shared HP the hits stay on the Arm', () => {
    const b = battle(withArms([linked(false)], [arm('armL', ['Fire']), arm('armR', ['Ice'])]), { ...at('armR'), cycles: 3 })
    b.run()
    expect(b.enemies.hp('enemy1')).toBe(10_000)
    expect(b.enemies.hp('enemy3')).toBe(597_000)
  })

  it('keep their place when the summoner comes back from limbo (a phase change)', () => {
    const p = { hpRatio: 1, opening: [], pattern: [STRIKE], acts: true }
    const boss = enemy('boss', 2000, [linked()], {
      summons: [{ spec: arm('armL', ['Fire']), count: 1 }, { spec: arm('armR', ['Ice']), count: 1 }], maxPhase: 2,
      phases: [p, { ...p, enter: { trigger: 'hp-zero', dispel: false, killSummons: false, actions: [] } }],
    })
    const b = battle(boss, { ...at('armR'), cycles: 3 })
    b.run()
    expect(b.enemies.phaseOf('enemy1')).toBe(2)
    expect(b.enemies.ids).toEqual(['enemy2', 'enemy1', 'enemy3'])
  })
})

describe('part-broken', () => {
  const part: EnemyInteraction = { kind: 'part-broken', toughness: 210, hpLoss: 0.03 }
  const guard: ChargeState = { kind: 'charge-state', dmgReduction: 0, toughnessProtection: true, fill: 1, counter: 0.3, emptyHpLoss: 0.15, actionDelay: 0 }

  it('after the action, the summoner loses toughness through Toughness Protection and a share of its Max HP', () => {
    // The L Arm (Fire) breaks at AV 100: the boss (protected: an attack on it would remove nothing) loses 210 Toughness and 3% (300)
    // after the action: 10,000 - 1,000 (the hit, shared) - 300 = 8,700. During the action its bar is still full.
    const b = battle(withArms([linked(), guard], [arm('armL', ['Fire'], [part]), arm('armR', ['Ice'], [part])]), { ...at('armL'), cycles: 1 })
    const during: number[] = []
    b.timeline.bus.on('damageDealt', (d) => { if (d.damage > 0) during.push(b.enemies.toughness('enemy1')) })
    b.run()
    expect(during).toEqual([600])
    expect(b.enemies.toughness('enemy1')).toBe(390)
    expect(b.enemies.hp('enemy1')).toBeCloseTo(8700, 6)
  })

  it('may break the summoner (a break with no attacker and no Break DMG); nothing while the summoner is already broken', () => {
    // Toughness 200: the 210 breaks the boss after the AV-100 action, then its 3%. The R Arm (Fire here) breaks at AV 200 while the
    // boss is still broken (its turns: SPD 1): no second cost (HP 10,000 - 1,000 - 300 - 1,000).
    const b = battle(withArms([linked()], [arm('armL', ['Fire'], [part]), arm('armR', ['Fire'], [part])], { toughness: 200 }), {
      cycles: 2,
      policy: [
        { unit: 'a', use: 'basic', when: [{ what: 'battle.cycle', max: 1 }], enemyTarget: 'armL' },
        { unit: 'a', use: 'basic', when: [], enemyTarget: 'armR' },
      ],
    })
    const breaks: string[] = []
    b.timeline.bus.on('weaknessBroken', (e) => breaks.push(`${Math.round(e.at)} ${e.enemy} by ${e.attacker}`))
    b.run()
    expect(breaks).toEqual(['100 enemy2 by a', '100 enemy1 by enemy1', '200 enemy3 by a'])
    expect(b.enemies.hp('enemy1')).toBeCloseTo(7700, 6)
  })
})

describe('part-broken in one action', () => {
  it("two parts broken by one attack: the first's cost breaks the summoner, so the second's (paid after the action) is skipped", () => {
    // An AoE Basic hits the boss and both Arms (shared HP: 3,000) and breaks both Arms (Fire); the boss (toughness 200, no Weakness of
    // its own here: Ice) breaks on the first 210 and the second Arm's cost is skipped: 10,000 - 3,000 - 300 = 6,700.
    const part: EnemyInteraction = { kind: 'part-broken', toughness: 210, hpLoss: 0.03 }
    const boss = enemy('boss', 10_000, [linked()], { weaknesses: ['Ice'], summons: [{ spec: arm('armL', ['Fire'], [part]), count: 1 }, { spec: arm('armR', ['Fire'], [part]), count: 1 }] }, { toughness: 200 })
    const b = battle(boss, { members: [{ ...member, kit: striker('aoe') }], cycles: 1 })
    b.run()
    expect(b.enemies.isBroken('enemy1')).toBe(true)
    expect(b.enemies.hp('enemy1')).toBeCloseTo(6700, 6)
  })
})

describe('weakness-from-summons', () => {
  it('none of its own; a broken summon lends its listed Weakness to it and the other summons until its break ends', () => {
    // The boss lists Fire but has none. The L Arm (Fire, SPD 50: turn at AV 200) breaks at AV 100: Fire to the boss and the R Arm;
    // the break delays its turn by 25% of a gauge (50 AV at SPD 50) to AV 250, which ends the break and the loan.
    const lend: EnemyInteraction = { kind: 'weakness-from-summons', own: [] }
    const b = battle(withArms([linked(), lend], [arm('armL', ['Fire'], [], { spd: 50 }), arm('armR', ['Ice'])]), { ...at('armL'), cycles: 3 })
    const w: string[] = []
    const look = () => w.push(`${Math.round(b.timeline.now)} [${String(b.weaknessesOf('enemy1'))}] [${String(b.weaknessesOf('enemy3'))}] [${String(b.weaknessesOf('enemy2'))}]`)
    look()
    b.timeline.bus.on('weaknessBroken', look)
    b.timeline.bus.on('toughnessRecovered', look)
    b.run()
    expect(w[0]).toBe('0 [] [Ice] [Fire]')
    expect(w[1]).toBe('100 [Fire] [Ice,Fire] [Fire]')
    expect(w[2]).toBe('250 [] [Ice] [Fire]')
  })

  it('an attack on it removes no Toughness without a loan (no own Weakness)', () => {
    const b = battle(withArms([linked(), { kind: 'weakness-from-summons', own: [] }], [arm('armL', ['Ice']), arm('armR', ['Ice'])]), { cycles: 2 })
    b.run()
    expect(b.enemies.toughness('enemy1')).toBe(600)
  })
})

describe('super armor that follows its summoner', () => {
  it('-50% DMG while the summoner stands unbroken; broken with it and +100% DMG taken; recovers with it', () => {
    // Boss (Fire, 30 toughness, SPD 50): the AV-100 Basic on it breaks it (its turn: AV 200 -> 250) and the R Arm with it. AV 200 on
    // the Arm: 1,000 x 2 = 2,000. The boss's turn at AV 250 ends both breaks: AV 300 on the Arm: 1,000 x 0.5 = 500.
    const armor: EnemyInteraction = { kind: 'super-armor', dmgReduction: 0.5, breakDelay: 0, brokenDmgTaken: 1, breakSelfDamage: 0, followsSummoner: true }
    const b = battle(withArms([linked()], [arm('armL', ['Ice']), arm('armR', ['Ice'], [armor])], { toughness: 30, spd: 50 }), {
      cycles: 3,
      policy: [
        { unit: 'a', use: 'basic', when: [{ what: 'battle.cycle', max: 1 }], enemyTarget: 'boss' },
        { unit: 'a', use: 'basic', when: [], enemyTarget: 'armR' },
      ],
    })
    let before = 10_000
    const loss: number[] = []
    b.timeline.bus.on('actionUsed', () => { loss.push(Math.round(before - b.enemies.hp('enemy1'))); before = b.enemies.hp('enemy1') })
    const armBrokenWithBoss: boolean[] = []
    b.timeline.bus.on('weaknessBroken', (e) => { if (e.enemy === 'enemy1') armBrokenWithBoss.push(b.enemies.isBroken('enemy3')) })
    b.run()
    expect(armBrokenWithBoss).toEqual([true])
    expect(loss).toEqual([1000, 2000, 500])
    expect(b.enemies.isBroken('enemy3')).toBe(false)
  })
})

describe('charge-state', () => {
  // The boss strikes (SPD 100; 100 DMG = 10% of the ally's Max HP) at AV 100, 200, ...; fill 2: +20% per strike, full after its AV-500
  // turn. The ally (first at each AV) hits it for 1,000: x0.1 while it charges.
  const charge = (over: Partial<ChargeState> = {}): ChargeState => ({
    kind: 'charge-state', dmgReduction: 0.9, toughnessProtection: true, fill: 2, counter: 0.3, emptyHpLoss: 0.15, actionDelay: 0, ...over,
  })
  const fight = (c: ChargeState, cycles: number, prof: Partial<EnemyProfile> = {}) => {
    const b = battle(enemy('boss', 10_000, [c], {}, { spd: 100, toughness: 900, ...prof }), { cycles })
    const log: string[] = []
    b.timeline.bus.on('enemyChargeState', (e) => log.push(`${Math.round(e.at)} ${e.state}`))
    b.timeline.bus.on('weaknessBroken', (e) => log.push(`${Math.round(e.at)} broken`))
    b.timeline.bus.on('actionUsed', () => { if (b.enemies.has('enemy1')) log.push(`${Math.round(b.timeline.now)} ${Math.round(b.enemies.hp('enemy1'))} T${b.enemies.toughness('enemy1')}`) })
    return { b, log }
  }

  it('charges (DMG x0.1, Toughness protected) until allies have lost 5 x 20% of Max HP; then a counter of 30% Max HP; at 0 a break and -15% Max HP', () => {
    const { b, log } = fight(charge(), 10)
    b.run()
    expect(log.slice(0, 6)).toEqual(['100 9900 T900', '200 9800 T900', '300 9700 T900', '400 9600 T900', '500 9500 T900', '500 active'])
    expect(mechanics(b).chargeOf('enemy1')).toBeDefined()
    // The state: 1,000 per hit and 30 Toughness each; the counter (3,000) ends with the AV-800 hit: broken at the attack's end
    // (before the action is logged), then -1,500 after the action.
    expect(log.slice(6, 10)).toEqual(['600 8500 T870', '700 7500 T840', '800 spent', '800 broken'])
    expect(log[10]).toBe('800 6500 T0')
    // Its AV-800 turn (the ally acts first at AV 800) moves by the break's 25% to AV 825 and ends the break: charging again from 0
    // with the protections still off (AV 900: 1,000 per hit and Toughness).
    expect(log.slice(11, 13)).toEqual(['825 charging', '900 4000 T870'])
  })

  it('its reduction multiplies with the kits final-DMG boosts (AllDamageReduce; review-sw4-conductor CD-R3)', () => {
    // A kit's +100% inside the kernel's FINAL_DMG sum: 1,000 x 2 x 0.1 = 200 per hit while charging (summed: 1,000 x (1 + 1 - 0.9) = 1,100).
    const boosted: DamageKernel = {
      actionDamage: (request: DamageRequest) => {
        const sum = (stat: string) => (request.injectedBuffs ?? []).filter((b) => b.stat === stat).reduce((s, b) => s + b.value, 0)
        return fakeResult({ BASIC: [{ damage: 1000 * (1 + 1 + sum('FINAL_DMG')) * (1 + sum('VULNERABILITY')), scaling: 1 }], BREAK: [{ damage: 0 }] })
      },
    }
    const b = battle(enemy('boss', 10_000, [charge()], {}, { spd: 100, toughness: 900 }), { cycles: 1, kernel: boosted })
    b.run()
    expect(b.enemies.hp('enemy1')).toBeCloseTo(9800, 6)
  })

  it('hits on its linked summons lower the counter (and, shared, its HP); the reduction is its own (the summons take full DMG)', () => {
    // Every Basic on the R Arm: 1,000 off the boss's HP from the start (the Arm has no reduction). Full after the AV-500 turn; the
    // counter (3,000) ends with the AV-800 hit on the Arm: 10,000 - 8 x 1,000 - 1,500 = 500.
    const boss = enemy('boss', 10_000, [linked(), charge()], { summons: [{ spec: arm('armL', ['Ice']), count: 1 }, { spec: arm('armR', ['Ice']), count: 1 }] }, { spd: 100, toughness: 900 })
    const b = battle(boss, { ...at('armR'), cycles: 8 })
    const states: string[] = []
    b.timeline.bus.on('enemyChargeState', (e) => states.push(`${Math.round(e.at)} ${e.state}`))
    b.run()
    expect(states).toEqual(['500 active', '800 spent', '825 charging'])
    expect(b.enemies.hp('enemy1')).toBe(500)
  })

  it('a Weakness Break in the state ends it like an empty counter: -15% Max HP after the action', () => {
    // Toughness 60 (Fire-weak boss): protected while charging; in the state the AV-600 and AV-700 Basics break it (counter 3,000 - 2,000
    // not empty): 10,000 - 500 - 2,000 - 1,500 = 6,000.
    const { b, log } = fight(charge(), 7, { toughness: 60 })
    b.run()
    expect(log.slice(5, 9)).toEqual(['500 active', '600 8500 T30', '700 spent', '700 broken'])
    expect(b.enemies.hp('enemy1')).toBe(6000)
  })

  it('the state comes after the action that fills the gauge', () => {
    // The ally pays 500 HP (50%: gauge +100%) before its attack: that attack still meets the protections (100); the next one 1,000.
    const b = battle(enemy('boss', 10_000, [charge()], {}, { spd: 1, toughness: 900 }), { members: [{ ...member, kit: striker('single', 500), stats: { maxHp: 1000, def: 0, baseSpd: 100 } }], cycles: 2 })
    const hp: number[] = []
    b.timeline.bus.on('actionUsed', () => hp.push(b.enemies.hp('enemy1')))
    b.run()
    expect(hp).toEqual([9900, 8900])
  })

  it('the HP loss at the end comes after the action', () => {
    const { b } = fight(charge(), 8)
    const hp: number[] = []
    b.timeline.bus.on('enemyChargeState', (e) => { if (e.state === 'spent') hp.push(b.enemies.hp('enemy1')) })
    b.run()
    expect(hp).toEqual([6500])
    expect(b.enemies.hp('enemy1')).toBe(5000)
  })

  it('without the reduction or the Toughness Protection the boss takes full DMG and Toughness while charging', () => {
    const { b, log } = fight(charge({ dmgReduction: 0, toughnessProtection: false }), 1)
    b.run()
    expect(log).toEqual(['100 9000 T870'])
  })

  it('entering the state sets its action gauge to actionDelay full gauges', () => {
    // Full after its AV-500 turn: 2 full gauges at SPD 100 -> its next turn at AV 700 (not 600).
    const { b } = fight(charge({ actionDelay: 2 }), 7)
    const turns: number[] = []
    b.timeline.bus.on('enemyAttack', () => turns.push(Math.round(b.timeline.now)))
    b.run()
    expect(turns).toEqual([100, 200, 300, 400, 500, 700])
  })

  it('a Weakness Break while charging drops the protections and empties the gauge, with no HP loss', () => {
    // No Toughness Protection here, so Basics can break it: 90 toughness = 3 Basics -> broken at AV 300 (gauge 40%, emptied). Its
    // turn at AV 325 ends the break; the reduction stays off (AV 400: 1,000).
    const { b, log } = fight(charge({ toughnessProtection: false }), 4, { toughness: 90 })
    const gauge: number[] = []
    b.timeline.bus.on('weaknessBroken', () => gauge.push(mechanics(b).chargeOf('enemy1')!.gauge))
    b.run()
    expect(gauge).toEqual([0])
    expect(log).toEqual(['100 9900 T60', '200 9800 T30', '300 broken', '300 9700 T0', '325 charging', '400 8700 T60'])
  })

  it('a phase change puts the protections back and starts the gauge over', () => {
    // 5,000 HP per phase. Charging: 100 per hit to AV 500 (4,500), full after its AV-500 turn; the counter (1% = 50) ends with the
    // AV-600 hit: broken (its AV-600 turn moves to AV 625 and ends the break), 3,500 - 750 = 2,750. Without protections from then
    // on: AV 700 1,750, AV 800 750, AV 900 -> phase 2 with the
    // protections back and the gauge at 0: AV 1,000 hits for 100.
    const p = { hpRatio: 1, opening: [], pattern: [STRIKE], acts: true }
    const boss = enemy('boss', 5_000, [charge({ counter: 0.01 })], {
      maxPhase: 2, phases: [p, { ...p, enter: { trigger: 'hp-zero', dispel: false, killSummons: false, actions: [] } }],
    }, { spd: 100, toughness: 900 })
    const b = battle(boss, { cycles: 10 })
    const seen: string[] = []
    b.timeline.bus.on('enemyChargeState', (e) => seen.push(`${Math.round(e.at)} ${e.state}`))
    b.timeline.bus.on('enemyPhaseChanged', (e) => seen.push(`${Math.round(e.at)} phase ${e.phase} ${String(mechanics(b).chargeOf('enemy1')!.protections)} ${mechanics(b).chargeOf('enemy1')!.gauge}`))
    let before = 5_000
    const loss: number[] = []
    b.timeline.bus.on('actionUsed', () => { loss.push(Math.round(before - b.enemies.hp('enemy1'))); before = b.enemies.hp('enemy1') })
    b.run()
    expect(seen).toEqual(['500 active', '600 spent', '625 charging', '900 charging', '900 phase 2 true 0'])
    // Phase 1: x0.1 to AV 500, then 1,000 (AV 700 also shows the 750 lost after the AV-600 action). Phase 2 from 5,000: AV 1,000 x0.1.
    expect(loss.slice(0, 9)).toEqual([100, 100, 100, 100, 100, 1000, 1750, 1000, 1000])
    expect(b.enemies.hp('enemy1')).toBe(4900)
  })
})

describe('heals in a charge state (counterHeal, part-broken stateHeal)', () => {
  // Data: the Guide's _Strengthen_Shield heals AllLightTeam (energy bar before the attack - after) x SkillP03[1] of their Max HP; the
  // Arms' _SkillP01_Insert02_Phase02 (run from _Link, which Fragrance of Death adds) heals SkillP01[3] / [2] of Max HP.
  const charge = (over: Partial<ChargeState> = {}): ChargeState => ({
    kind: 'charge-state', dmgReduction: 0.9, toughnessProtection: true, fill: 2, counter: 0.25, emptyHpLoss: 0.15, actionDelay: 0, ...over,
  })
  const heals = (b: Battle) => {
    const out: string[] = []
    b.timeline.bus.on('healed', (e) => out.push(`${Math.round(b.timeline.now)} ${e.unit} ${Math.round(e.amount + e.overheal)} ${e.source}`))
    return out
  }

  it('each attack on it in the state heals every ally counterHeal x the share of the counter it took x Max HP; nothing while charging', () => {
    // Full after the boss's AV-500 turn; counter 2,500: the AV-600 and AV-700 hits take 1,000 each (0.3 x 0.4 x 1,000 = 120), the AV-800
    // hit only the 500 left (60). In all, 0.3 of Max HP.
    const b = battle(enemy('boss', 10_000, [charge({ counterHeal: 0.3 })], {}, { spd: 100, toughness: 900 }), { cycles: 8 })
    const seen = heals(b)
    b.run()
    expect(seen).toEqual(['600 a 120 enemy1', '700 a 120 enemy1', '800 a 60 enemy1'])
  })

  it('without counterHeal the state heals nobody', () => {
    const b = battle(enemy('boss', 10_000, [charge()], {}, { spd: 100, toughness: 900 }), { cycles: 8 })
    const seen = heals(b)
    b.run()
    expect(seen).toEqual([])
  })

  // The boss's AV-100 strike fills the gauge at once (fill 10); the ally breaks the L Arm (a 30 bar) with its first Basic. `atk` sets
  // the strike: 100 leaves the ally at 900, 1,100 at -100 (negative HP allowed by `negative-hp`).
  const partHeal = { kind: 'part-broken', toughness: 0, hpLoss: 0, stateHeal: { other: 0.15, overloaded: 0.3 } } as const
  const armsFight = (atk: number, firstHit: number) => {
    const boss = withArms(
      [linked(), charge({ fill: 10, counter: 0.9 }), { kind: 'negative-hp', turns: 5, dmgDown: 0, breakDown: 0 }],
      [arm('armL', ['Fire'], [partHeal]), arm('armR', ['Ice'], [partHeal])],
      { spd: 100, toughness: 900, atk },
    )
    const b = battle(boss, { ...at('armL'), cycles: 3, members: [{ ...member, stats: { maxHp: 1000, def: 0, baseSpd: firstHit } }] })
    return { b, seen: heals(b) }
  }

  it('a part broken while its summoner is in the state heals every ally first: stateHeal.other of Max HP at 0 HP or more', () => {
    // Ally SPD 50: its first Basic at AV 200, after the AV-100 strike (900 HP, state on): the break heals 150 (100 restored).
    const { b, seen } = armsFight(100, 50)
    b.run()
    expect(seen[0]).toBe('200 a 150 enemy1')
  })

  it('stateHeal.overloaded for an ally below 0 HP', () => {
    const { b, seen } = armsFight(1100, 50)
    b.run()
    expect(seen[0]).toBe('200 a 300 enemy1')
  })

  it('a part broken while its summoner is still charging heals nobody', () => {
    // Ally SPD 100: its first Basic at AV 100 breaks the Arm before the boss's strike (the gauge is still empty).
    const { b, seen } = armsFight(100, 100)
    b.run()
    expect(seen.filter((l) => l.startsWith('100 '))).toEqual([])
  })
})
