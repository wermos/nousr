import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { Barrier, EnemyInteraction } from '../stage/interactions'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import type { EnemySpec, TargetStrategy } from './enemies'

// Enemy-side mechanics (src/stage/interactions.ts): barrier, summon-defeated, summon timer, super armor. Generic, from the stage data.

const STRIKE: EnemyAttack = { id: 'strike', target: 'single', multiplier: 1, adjacentMultiplier: 0, hits: 1, energy: 10 }

function profile(id: string, hp: number, over: Partial<EnemyProfile> = {}): EnemyProfile {
  return { id, level: 95, atk: 100, spd: 1, hp, toughness: 300, res: 0.2, controlRes: 0, attacks: [STRIKE], pattern: [STRIKE], ...over }
}

function enemy(name: string, hp: number, interactions: EnemyInteraction[] = [], over: Partial<EnemySpec> = {}, prof: Partial<EnemyProfile> = {}): EnemySpec {
  return { profile: profile(name, hp, prof), name, weaknesses: ['Fire'], rank: 'boss', interactions, ...over }
}

const barrier = (over: Partial<Barrier> = {}): Barrier => ({
  kind: 'barrier', phase: 1, threshold: 0.7, hpFloor: 0.3, shield: 0.1, reduction: 0.75, exempt: 'elation', breakHpLoss: 0.35, breakDelay: 0, ...over,
})

/** A Fire character: Basic, single target, 30 toughness, at SPD 100 (AV 100, 200, ...). */
const Striker: Kit = {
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
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }] })
        }),
      },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

/** `per` damage per Basic, Elation DMG when `elation`, x (1 + FINAL_DMG) x (1 + VULNERABILITY) from the injected buffs. */
function kernel(per: number, elation = false): DamageKernel {
  return {
    actionDamage: (request: DamageRequest) => {
      const sum = (stat: string) => (request.injectedBuffs ?? []).filter((b) => b.stat === stat).reduce((s, b) => s + b.value, 0)
      const damage = per * (1 + sum('FINAL_DMG')) * (1 + sum('VULNERABILITY'))
      return fakeResult({ BASIC: [{ damage, scaling: 1, ...(elation && { elation: true }) }], BREAK: [{ damage: 0 }] })
    },
  }
}

const member: MemberSetup = {
  key: 'a',
  kit: Striker,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: 100 },
  kernel: {
    unit: { characterId: 'striker', lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
}

function battle(waves: EnemySpec[][], over: Partial<BattleSetup> = {}, targeting: TargetStrategy = 'highest-hp') {
  const b = new Battle({
    members: [member],
    policy: [{ unit: 'a', use: 'basic', when: [] }],
    profile: waves[0]![0]!.profile,
    enemyCount: waves.flat().length,
    weaknesses: ['Fire'],
    cycles: 20,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: kernel(1000),
    stage: { id: 'mechanics', waves, targeting },
    ...over,
  })
  const hp: string[] = []
  b.timeline.bus.on('enemyBarrier', (e) => hp.push(`barrier ${e.up ? 'up' : 'gone'} @${Math.round(e.at)}`))
  b.timeline.bus.on('actionUsed', () => { if (b.enemies.has('enemy1')) hp.push(`${Math.round(b.enemies.hp('enemy1'))}`) })
  return { b, hp }
}

describe('barrier (a shield of Max HP after an HP threshold, from the stage data)', () => {
  it('comes after the action that crosses the threshold, takes hits at x(1 - reduction), and its end costs breakHpLoss of Max HP', () => {
    // 10,000 HP; 1,000 per hit. AV 300 takes it to 7,000 (70%): barrier of 1,000 after it. Four hits of 250 end it at AV 700:
    // 7,000 - 3,500 = 3,500, then 2,500 / 1,500 / 500 and the kill at AV 1,100 (without the barrier: AV 1,000).
    const { b, hp } = battle([[enemy('boss', 10_000, [barrier()])]])
    const result = b.run()
    expect(hp.filter((x) => x.startsWith('barrier'))).toEqual(['barrier up @300', 'barrier gone @700'])
    expect(result.stage).toMatchObject({ cleared: true, clearedAt: 1100 })
    const plain = battle([[enemy('boss', 10_000)]]).b.run()
    expect(plain.stage).toMatchObject({ clearedAt: 1000 })
  })

  it('Elation DMG is not reduced against it (exempt), other DMG is', () => {
    // All Elation: the AV-400 hit takes the whole 1,000 barrier; 7,000 - 3,500 = 3,500 -> kill at AV 800.
    const { b } = battle([[enemy('boss', 10_000, [barrier()])]], { kernel: kernel(1000, true) })
    expect(b.run().stage).toMatchObject({ clearedAt: 800 })
    // Not exempt: Elation DMG is reduced like the rest (kill at AV 1,100 as above).
    const strict = battle([[enemy('boss', 10_000, [barrier({ exempt: undefined })])]], { kernel: kernel(1000, true) })
    expect(strict.b.run().stage).toMatchObject({ clearedAt: 1100 })
  })

  it('holds HP at the floor until it comes (the rest is wasted), and its end never takes HP below 1', () => {
    // One 9,500 hit: HP held at 3,000 (floor 30%), barrier after. AV 200: 2,375 -> 1,000 absorbed, its end takes HP to 1 (not
    // -500), then the 1,375 that got past it kills: cleared at AV 200.
    const { b, hp } = battle([[enemy('boss', 10_000, [barrier()])]], { kernel: kernel(9500) })
    const result = b.run()
    expect(hp[0]).toBe('3000')
    expect(result.stage).toMatchObject({ cleared: true, clearedAt: 200 })
    expect(result.stage!.overkill).toBeCloseTo(2500 + 1374, 6)
  })

  it('damageToFatal (what a bounce can still put on it): Infinity while the HP floor holds; with the barrier up, the barrier at its rate plus HP after the end loss', () => {
    // 10,000 HP. Before AV 300 the floor holds: no amount takes it off the field. After AV 300: 7,000 HP, barrier 1,000 at x0.25
    // (4,000 of non-Elation DMG, 1,000 of Elation DMG), then its end leaves 7,000 - 3,500 = 3,500.
    const { b } = battle([[enemy('boss', 10_000, [barrier()])]], { cycles: 2 })
    b.run()
    expect(b.enemies.damageToFatal('enemy1')).toBe(Infinity)
    const later = battle([[enemy('boss', 10_000, [barrier()])]], { cycles: 3 })
    later.b.run()
    expect(later.b.enemies.barrierUp('enemy1')).toBe(true)
    expect(later.b.enemies.damageToFatal('enemy1')).toBeCloseTo(4000 + 3500, 9)
    expect(later.b.enemies.damageToFatal('enemy1', 1)).toBeCloseTo(1000 + 3500, 9)
    expect(battle([[enemy('boss', 10_000)]], { cycles: 2 }).b.enemies.damageToFatal('enemy1')).toBe(10_000)
  })

  it('blocks Toughness loss while it stands', () => {
    // Toughness 120 = 4 Basics. The barrier stands from AV 300 until the AV-700 Basic ends it, so Basics 4-6 remove nothing; the
    // Basic that ends it already removes Toughness (the barrier is gone when its Toughness part lands): broken at AV 700.
    const { b } = battle([[enemy('boss', 10_000, [barrier()], {}, { toughness: 120 })]], { cycles: 7 })
    const broken: number[] = []
    b.timeline.bus.on('weaknessBroken', (e) => broken.push(Math.round(e.at)))
    b.run()
    expect(broken).toEqual([700])
  })

  it('a timer removes base of its size per turn, and finishing it shrinks the end\'s HP loss by the share it took', () => {
    // Barrier up after AV 300 (1,000). Timer SPD 100 from a full gauge: first turn at AV 400, after the AV-400 Basic (750 left =
    // 75%). base 0.8 >= 75%: it ends the barrier with 75% of it, so the end costs 35% x 25% = 875: 7,000 - 875 = 6,125.
    const timed = barrier({ timer: { spd: 100, initialGauge: 1, base: 0.8, perCharge: 0 } })
    const { b } = battle([[enemy('boss', 10_000, [timed])]], { cycles: 4 })
    b.run()
    expect(b.enemies.hp('enemy1')).toBeCloseTo(6125, 6)
    expect(b.enemies.barrierUp('enemy1')).toBe(false)
  })

  it('arms the barrier of the phase the enemy is in, again on a phase change', () => {
    const p = { hpRatio: 1, opening: [], pattern: [STRIKE], acts: true }
    const boss = enemy('boss', 4000, [barrier({ phase: 2 })], {
      maxPhase: 2,
      phases: [p, { ...p, enter: { trigger: 'hp-zero', dispel: false, killSummons: false, actions: [] } }],
    })
    // Phase 1 (no barrier: no floor, no barrier at 70%) ends at AV 400; phase 2's barrier (400) comes after AV 600 (2,000 <= 2,800) and two 250 hits end it at AV 800.
    const { b, hp } = battle([[boss]])
    b.run()
    expect(hp.filter((x) => x.startsWith('barrier'))).toEqual(['barrier up @600', 'barrier gone @800'])
  })
})

describe('summon-defeated and summon timer', () => {
  const germ = enemy('germ', 500, [], { rank: 'minion' })

  it('a summon defeated by damage costs its summoner hpLoss x Max HP; the timer summons at once', () => {
    // Timer SPD 1: only its first turn (at once) counts: 2 germs. lowest-hp-first: germs die at AV 100, 200 (boss -1,000 each),
    // then 7 more Basics: the boss falls at AV 1,000 (without the loss: AV 1,200).
    const timer: EnemyInteraction = { kind: 'summon-timer', spd: 1, count: 2, actsOnPhaseChange: false }
    const make = (loss: number) => enemy('boss', 10_000, [timer, { kind: 'summon-defeated', summons: ['germ'], hpLoss: loss }], { summons: [{ spec: germ, count: 1 }] })
    const { b } = battle([[make(0.1)]], {}, 'lowest-hp-first')
    const result = b.run()
    expect(result.stage!.enemies.filter((e) => e.name === 'germ').map((e) => e.defeatedAt)).toEqual([100, 200])
    expect(result.stage).toMatchObject({ clearedAt: 1000 })
    expect(battle([[make(0)]], {}, 'lowest-hp-first').b.run().stage).toMatchObject({ clearedAt: 1200 })
  })

  it('toughness: a summon\'s defeat breaks its summoner (no attacker), not while it is broken when unlessBroken', () => {
    const timer: EnemyInteraction = { kind: 'summon-timer', spd: 1, count: 3, actsOnPhaseChange: false }
    const boss = enemy('boss', 10_000, [timer, { kind: 'summon-defeated', summons: [], toughness: 150, unlessBroken: true }], { summons: [{ spec: germ, count: 1 }] }, { toughness: 300, spd: 1 })
    const { b } = battle([[boss]], { cycles: 3 }, 'lowest-hp-first')
    const tough: number[] = []
    b.timeline.bus.on('enemyDefeated', () => tough.push(b.enemies.toughness('enemy1')))
    b.run()
    // Germ 1: 300 -> 150; germ 2: broken (0); germ 3 while broken: nothing.
    expect(tough).toEqual([150, 0, 0])
    expect(b.enemies.isBroken('enemy1')).toBe(true)
  })
})

describe('summon timer by phase (summon-events.mjs: Hoolay’s Summon the Pack, ledger 74)', () => {
  const sable = enemy('sable', 1e9, [], { rank: 'minion' }, { spd: 100 })
  const eclipse = enemy('eclipse', 1e9, [], { rank: 'minion' }, { spd: 100 })
  const slot = (delay: number) => ({ keys: ['sable', 'eclipse'], odds: [0.5, 0.5], delay })

  it('one summon per slot, the kinds alternating at 50/50, each first turn after its delay; a phase not listed summons none', () => {
    // Timer SPD 100: turns at AV 0 (at once), 100, 200. Field below 5: boss + 3 summons, then the 4th turn (AV 300) would make 5.
    const timer: EnemyInteraction = { kind: 'summon-timer', spd: 100, count: 1, actsOnPhaseChange: false, fieldBelow: 5, phases: [{ phase: 1, summons: [slot(0.15)] }] }
    const boss = enemy('boss', 1e9, [timer], { summons: [{ spec: sable, count: 1 }, { spec: eclipse, count: 1 }] })
    const { b } = battle([[boss]], { cycles: 4 })
    const first = new Map<string, number>()
    b.timeline.bus.on('enemyAttack', (e) => { if (!first.has(e.enemy)) first.set(e.enemy, Math.round(b.timeline.now * 10) / 10) })
    b.run()
    const names = b.enemies.ids.map((id) => b.enemies.specOf(id).name)
    expect(names).toEqual(['boss', 'sable', 'eclipse', 'sable', 'eclipse'])
    // The first summon (AV 0) acts after 15% of its gauge: AV 15; the second (AV 100) at 115.
    expect(first.get('enemy2')).toBe(15)
    expect(first.get('enemy3')).toBe(115)
    const none = enemy('boss', 1e9, [{ ...timer, phases: [{ phase: 2, summons: [slot(0.15)] }] }], { summons: [{ spec: sable, count: 1 }, { spec: eclipse, count: 1 }] })
    const n = battle([[none]], { cycles: 2 })
    n.b.run()
    expect(n.b.enemies.ids).toEqual(['enemy1'])
  })

  it('fieldBelow: no summon while its side has that many units; actsAtOnce false: its first turn after a full gauge', () => {
    const timer: EnemyInteraction = { kind: 'summon-timer', spd: 100, count: 1, actsOnPhaseChange: false, fieldBelow: 2, actsAtOnce: false, phases: [{ phase: 1, summons: [slot(1)] }] }
    const boss = enemy('boss', 1e9, [timer], { summons: [{ spec: sable, count: 1 }, { spec: eclipse, count: 1 }] })
    const { b } = battle([[boss]], { cycles: 3 })
    b.run()
    // Turns at AV 100, 200, 300: only the first finds fewer than 2 units.
    expect(b.enemies.ids.map((id) => b.enemies.specOf(id).name)).toEqual(['boss', 'sable'])
    // One cycle (150 AV), no field limit: a late timer (AV 100) summons once, an at-once timer (AV 0, 100) twice.
    const count = (actsAtOnce: boolean) => {
      const t: EnemyInteraction = { kind: 'summon-timer', spd: 100, count: 1, actsOnPhaseChange: false, ...(!actsAtOnce && { actsAtOnce: false }), phases: [{ phase: 1, summons: [slot(1)] }] }
      const x = battle([[enemy('boss', 1e9, [t], { summons: [{ spec: sable, count: 1 }, { spec: eclipse, count: 1 }] })]], { cycles: 1 })
      x.b.run()
      return x.b.enemies.ids.length - 1
    }
    expect([count(false), count(true)]).toEqual([1, 2])
  })
})

describe('summon-defeated details', () => {
  const germ = enemy('germ', 500, [], { rank: 'minion' })

  it('HP loss goes to a standing barrier first (not reduced)', () => {
    // One 3,000 hit: 7,000 HP, barrier 1,000 after it. A 600 loss takes 600 of the barrier and no HP.
    const { b } = battle([[enemy('boss', 10_000, [barrier()])]], { kernel: kernel(3000), cycles: 1 })
    b.run()
    b.enemies.loseHp('enemy1', 600, { consumeBarrier: true })
    expect(b.enemies.barrierOf('enemy1')?.left).toBeCloseTo(400, 9)
    expect(b.enemies.hp('enemy1')).toBe(7000)
  })

  it("a summon's defeat that takes its summoner to 0 HP resolves in the same pass (not one action later)", () => {
    // Boss 1,500, germs 500 (lowest-hp-first): germ 1 at AV 100 (boss -750), germ 2 at AV 200 takes the boss to 0: defeated and the
    // stage cleared at AV 200, not at the next action (AV 300).
    const timer: EnemyInteraction = { kind: 'summon-timer', spd: 1, count: 2, actsOnPhaseChange: false }
    const boss = enemy('boss', 1500, [timer, { kind: 'summon-defeated', summons: [], hpLoss: 0.5 }], { summons: [{ spec: germ, count: 1 }] })
    const { b } = battle([[boss]], { cycles: 4 }, 'lowest-hp-first')
    const stage = b.run().stage!
    expect(stage).toMatchObject({ cleared: true, clearedAt: 200 })
    expect(stage.enemies.find((e) => e.name === 'boss')!.defeatedAt).toBe(200)
  })

  it("summons killed by their summoner's phase change do not count", () => {
    // Phase 1 (2,000 HP) ends at AV 200 and kills both germs (never attacked: highest-hp): phase 2 starts at its full 2,000.
    const p = { hpRatio: 1, opening: [], pattern: [STRIKE], acts: true }
    const boss = enemy('boss', 2000, [{ kind: 'summon-timer', spd: 1, count: 2, actsOnPhaseChange: false }, { kind: 'summon-defeated', summons: [], hpLoss: 0.1 }], {
      summons: [{ spec: germ, count: 1 }], maxPhase: 2,
      phases: [p, { ...p, enter: { trigger: 'hp-zero', dispel: false, killSummons: true, actions: [] } }],
    })
    const { b } = battle([[boss]], { cycles: 2 })
    b.run()
    expect(b.enemies.phaseOf('enemy1')).toBe(2)
    expect(b.enemies.ids).toEqual(['enemy1'])
    expect(b.enemies.hp('enemy1')).toBe(2000)
  })

  it("toughness on a layered summoner (TL2): its own reduction, crossing layers with carry-over, each emptied layer its own Break DMG", () => {
    // Layers of 100; 140 per germ (germs die at AV 100, 200). Germ 1: 100 -> layer 2 at 60; germ 2: 60 - 140 -> layer 1 at 20.
    // Own Break DMG per layer: 1,000 x 0.5 x (0.5 + 100 / 120) = 666.7 x DEF 0.5 x RES 0.8 (Imaginary) x 0.9 = 240.
    const timer: EnemyInteraction = { kind: 'summon-timer', spd: 1, count: 2, actsOnPhaseChange: false }
    const boss = enemy('boss', 10_000, [timer, { kind: 'summon-defeated', summons: [], toughness: 140 }], {
      summons: [{ spec: germ, count: 1 }], toughnessLayers: 3, ownBreak: { element: 'Imaginary', multiplier: 0.5, baseDamage: 1000 },
    }, { toughness: 100, spd: 1 })
    const { b } = battle([[boss]], { cycles: 2 }, 'lowest-hp-first')
    const seen: string[] = []
    b.timeline.bus.on('enemyDefeated', () => seen.push(`${b.enemies.toughnessLayersLeft('enemy1')} ${b.enemies.toughness('enemy1')} ${b.enemies.hp('enemy1').toFixed(3)}`))
    b.run()
    expect(seen.slice(0, 2)).toEqual(['2 60 9760.000', '1 20 9520.000'])
  })

  it("a break by a summon's defeat delays the summoner by the base 25%", () => {
    // Boss SPD 100 (turns at AV 100, 200, ...); germs die at AV 100, 200 (the ally acts first): the 2nd breaks it before its
    // AV-200 turn, which moves to AV 225; the next at 325.
    const timer: EnemyInteraction = { kind: 'summon-timer', spd: 1, count: 3, actsOnPhaseChange: false }
    const boss = enemy('boss', 10_000, [timer, { kind: 'summon-defeated', summons: [], toughness: 150 }], { summons: [{ spec: germ, count: 1 }] }, { toughness: 300, spd: 100 })
    const { b } = battle([[boss]], { cycles: 3 }, 'lowest-hp-first')
    const turns: number[] = []
    b.timeline.bus.on('enemyAttack', (e) => { if (e.enemy === 'enemy1') turns.push(Math.round(b.timeline.now)) })
    b.run()
    expect(turns).toEqual([100, 225, 325])
  })
})

describe('super armor', () => {
  const armor: EnemyInteraction = { kind: 'super-armor', dmgReduction: 0.5, breakDelay: 2, brokenDmgTaken: 0.5, breakSelfDamage: 0.2 }

  it('DMG -50% unbroken; on a break +200% delay and -20% Max HP; DMG taken +50% while broken', () => {
    // Toughness 60 = 2 Basics. AV 100: 500. AV 200: 500 and the break: -2,000. AV 300 (broken): 1,500. 10,000 - 4,500 = 5,500.
    const { b } = battle([[enemy('boss', 10_000, [armor], {}, { toughness: 60, spd: 100 })]], { cycles: 3 })
    const turns: number[] = []
    b.timeline.bus.on('enemyAttack', () => turns.push(Math.round(b.timeline.now)))
    b.run()
    expect(b.enemies.hp('enemy1')).toBeCloseTo(5500, 6)
    // Its turns: AV 100; at AV 200 the ally acts first and breaks it, so its turn moves by 25% + 200% to AV 425 (past 3 cycles).
    expect(turns).toEqual([100])
  })

  it('its reduction multiplies with the kits final-DMG boosts (AllDamageReduce; review-sw4-conductor CD-R3)', () => {
    // A kit's +100% inside the kernel's FINAL_DMG sum: 1,000 x 2 x 0.5 = 1,000 (summed it would be 1,000 x (1 + 1 - 0.5) = 1,500).
    const boosted: DamageKernel = {
      actionDamage: (request: DamageRequest) => {
        const sum = (stat: string) => (request.injectedBuffs ?? []).filter((b) => b.stat === stat).reduce((s, b) => s + b.value, 0)
        return fakeResult({ BASIC: [{ damage: 1000 * (1 + 1 + sum('FINAL_DMG')) * (1 + sum('VULNERABILITY')), scaling: 1 }], BREAK: [{ damage: 0 }] })
      },
    }
    const { b } = battle([[enemy('boss', 10_000, [armor], {}, { toughness: 60, spd: 100 })]], { cycles: 1, kernel: boosted })
    b.run()
    expect(b.enemies.hp('enemy1')).toBeCloseTo(9000, 6)
  })

  it('a mode battle event\'s hit (the Concordant Truce): x(1 - 0.6) unbroken, DMG taken +0.5 broken (GlobalModifier_Monster.json; ledger 224)', () => {
    // The Heartbreaker's numbers (PF 2028 Node 2): MCommon_SuperArmor AllDamageReduce 0.6, MCommon_SuperArmorBreak AllDamageTypeTakenRatio
    // 0.5; neither has an attack-type filter. rec-0151: its Truce hits are x0.4 to the unit while unbroken.
    const heart: EnemyInteraction = { kind: 'super-armor', dmgReduction: 0.6, breakDelay: 0.75, brokenDmgTaken: 0.5, breakSelfDamage: 0 }
    const { b } = battle([[enemy('boss', 10_000, [heart], {}, { toughness: 60, spd: 1 })]], { cycles: 2 })
    const seen: Array<[number, number]> = [[b.stageHitMultiplier('enemy1'), b.stageHitVulnerability('enemy1')]]
    b.timeline.bus.on('actionUsed', () => { seen.push([b.stageHitMultiplier('enemy1'), b.stageHitVulnerability('enemy1')]) })
    b.run()
    // Unbroken before and after the first Basic; the second breaks it (toughness 60 = 2 x 30).
    expect(seen.slice(0, 3)).toEqual([[expect.closeTo(0.4, 12), 0], [expect.closeTo(0.4, 12), 0], [1, 0.5]])
    // No Safeguard: neither.
    const none = battle([[enemy('boss', 10_000, [], {}, { toughness: 60 })]], { cycles: 1 }).b
    expect([none.stageHitMultiplier('enemy1'), none.stageHitVulnerability('enemy1')]).toEqual([1, 0])
  })

  it('without it the same fight takes 3,000', () => {
    const { b } = battle([[enemy('boss', 10_000, [], {}, { toughness: 60, spd: 100 })]], { cycles: 3 })
    b.run()
    expect(b.enemies.hp('enemy1')).toBeCloseTo(7000, 6)
  })
})
