import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { Element } from '../scenario/types'
import type { EnemyInteraction, PhaseSummons, TallyState } from '../stage/interactions'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'

// Summoned squads with a protective state (src/stage/interactions.ts: phase-summons, tally-state, immunity-from-summons; framework
// ledger row 49, The Long-Suffering Conductor's Daybreak Squadron). Generic, from the stage data.

const STRIKE: EnemyAttack = { id: 'strike', target: 'single', multiplier: 1, adjacentMultiplier: 0, hits: 1, energy: 0 }
const SLASH: EnemyAttack = { id: 'slash', target: 'single', multiplier: 2, adjacentMultiplier: 0, hits: 1, energy: 0 }
const WILL: EnemyAttack = { id: 'will', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'enhance' }
const DANCE: EnemyAttack = { id: 'dance', target: 'single', multiplier: 8, adjacentMultiplier: 0, hits: 1, energy: 0 }

function profile(id: string, hp: number, over: Partial<EnemyProfile> = {}): EnemyProfile {
  return { id, level: 95, atk: 100, spd: 1, hp, toughness: 600, res: 0, controlRes: 0, attacks: [STRIKE], pattern: [STRIKE], ...over }
}

/** A character of `element`: Basic of `shape` (30 toughness), SPD 100 (AV 100, 200, ...). */
const striker = (element: Element, shape: 'single' | 'aoe' | 'bounce' = 'single'): Kit => ({
  characterId: `striker-${element}`,
  path: 'Hunt',
  element,
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => {
          battle.gainSkillPoints(1)
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [shape === 'bounce' ? { shape, scaling: 1, hits: 1, hit: 0 } : { shape, scaling: 1, hit: 0, toughness: 30 }] })
        }),
      },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

/** 1,000 per Basic x (1 + FINAL_DMG) x (1 + VULNERABILITY) x (1 + RES_PEN); with `elation` the hit is Elation DMG. */
const kernelOf = (elation = false): DamageKernel => ({
  actionDamage: (request: DamageRequest) => {
    const sum = (stat: string) => (request.injectedBuffs ?? []).filter((b) => b.stat === stat).reduce((s, b) => s + b.value, 0)
    const damage = 1000 * (1 + sum('FINAL_DMG')) * (1 + sum('VULNERABILITY')) * (1 + sum('RES_PEN'))
    return fakeResult({ BASIC: [{ damage, scaling: 1, ...(elation && { elation: true as const }) }], BREAK: [{ damage: 0 }] })
  },
})

const memberOf = (kit: Kit): MemberSetup => ({
  key: 'a',
  kit,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 100_000, def: 0, baseSpd: 100 },
  kernel: {
    unit: { characterId: kit.characterId, lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
})

const tally = (immune: Element[], over: Partial<TallyState> = {}): TallyState => ({
  kind: 'tally-state', immune, dmgReduction: 0.75, toughnessProtection: true, count: 3, perAttack: 1, perElationAttack: 2,
  enteredBy: 'will', enterScope: 'self', exitHpLoss: 0.3, exitActionGauge: 1, debuffTurns: 2, debuffDmgTaken: 0.3, debuffResDown: 0.6,
  statePattern: ['dance'], exitRotation: ['strike', 'slash', 'will'], ...over,
})

/** A squad member: 100,000 HP, SPD 100 unless given, its own `tally-state`. */
const squad = (name: string, def: TallyState, prof: Partial<EnemyProfile> = {}): EnemySpec => ({
  profile: profile(name, 100_000, { spd: 100, attacks: [STRIKE, SLASH, WILL, DANCE], pattern: [STRIKE], ...prof }),
  name, weaknesses: ['Fire', 'Ice'], rank: 'elite', interactions: [def],
})

const summons = (phases: PhaseSummons['phases'], over: Partial<PhaseSummons> = {}): PhaseSummons =>
  ({ kind: 'phase-summons', phases, replace: true, enterState: true, ...over })

function boss(interactions: EnemyInteraction[], members: EnemySpec[], over: Partial<EnemySpec> = {}): EnemySpec {
  return { profile: profile('boss', 1_000_000), name: 'boss', weaknesses: ['Fire', 'Ice'], rank: 'boss', interactions, summons: members.map((spec) => ({ spec, count: 1 })), ...over }
}

function battle(b: EnemySpec, kit: Kit, over: Partial<BattleSetup> & { elation?: boolean } = {}): Battle {
  const { elation, ...rest } = over
  return new Battle({
    members: [memberOf(kit)],
    policy: [{ unit: 'a', use: 'basic', when: [] }],
    profile: b.profile,
    enemyCount: 1,
    weaknesses: ['Fire'],
    cycles: 20,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: kernelOf(elation),
    stage: { id: 'squad', waves: [[b]], targeting: 'highest-hp' },
    ...rest,
  })
}
const at = (target: string): Partial<BattleSetup> => ({ policy: [{ unit: 'a', use: 'basic', when: [], enemyTarget: target }] })
interface Mechanics { tallyOf(e: string): { inState: boolean, tally: number, debuffTurns: number } | undefined, immuneTo(e: string): Element[] }
const mechanics = (b: Battle) => (b as unknown as { enemyMechanics: Mechanics }).enemyMechanics
/** Damage the attacker dealt to each enemy, in order, per attack. */
const hits = (b: Battle) => {
  const out: { at: number, enemy: string, damage: number }[] = []
  b.timeline.bus.on('damageDealt', (d) => out.push({ at: d.at, enemy: d.enemy, damage: d.damage }))
  return out
}

describe('phase-summons', () => {
  const fireGuard = squad('fireGuard', tally(['Fire']))
  const iceGuard = squad('iceGuard', tally(['Ice']))

  it('summons the phase-1 list at its appearance, each first turn after delay x a full gauge, in the tally state', () => {
    const b = battle(boss([summons([{ phase: 1, summons: [{ key: 'fireGuard', delay: 1.2 }, { key: 'iceGuard', delay: 0.5 }] }])], [fireGuard, iceGuard]), striker('Fire'), { cycles: 1 })
    expect(b.enemies.ids).toEqual(['enemy1', 'enemy2', 'enemy3'])
    expect(b.enemies.summonerOf('enemy2')).toBe('enemy1')
    // SPD 100: a full gauge is 100 AV; 1.2 -> AV 120, 0.5 -> AV 50.
    expect(b.timeline.gauge('enemy2')).toBeCloseTo(12_000)
    expect(b.timeline.gauge('enemy3')).toBeCloseTo(5_000)
    expect(mechanics(b).tallyOf('enemy2')?.inState).toBe(true)
    expect(mechanics(b).tallyOf('enemy3')?.inState).toBe(true)
  })

  it('without enterState they come out of the state; the field holds at most 5', () => {
    const list = Array.from({ length: 6 }, () => ({ key: 'fireGuard', delay: 1 }))
    const b = battle(boss([summons([{ phase: 1, summons: list }], { enterState: false })], [fireGuard]), striker('Fire'), { cycles: 1 })
    expect(b.enemies.ids).toHaveLength(5)
    expect(mechanics(b).tallyOf('enemy2')?.inState).toBe(false)
  })

  it('at a phase change the old ones leave (forced) and the phase-2 list comes', () => {
    const p = { hpRatio: 1, opening: [], pattern: [STRIKE], acts: true }
    const b0 = boss([summons([{ phase: 1, summons: [{ key: 'fireGuard', delay: 1 }] }, { phase: 2, summons: [{ key: 'iceGuard', delay: 1 }, { key: 'fireGuard', delay: 1 }] }])],
      [fireGuard, iceGuard], { profile: profile('boss', 2000), maxPhase: 2, phases: [p, { ...p, enter: { trigger: 'hp-zero', dispel: false, killSummons: false, actions: [] } }] })
    // Ice attacker (the boss is immune to Fire only): 1,000 per Basic, phase 1 ends at AV 200.
    const b = battle(b0, striker('Ice'), { ...at('enemy1'), cycles: 3 })
    const defeated: { enemy: string, forced: boolean }[] = []
    b.timeline.bus.on('enemyDefeated', (d) => defeated.push({ enemy: d.enemy, forced: d.forced === true }))
    b.run()
    expect(b.enemies.phaseOf('enemy1')).toBe(2)
    expect(defeated[0]).toEqual({ enemy: 'enemy2', forced: true })
    expect(b.enemies.specOf('enemy3').name).toBe('iceGuard')
    expect(b.enemies.specOf('enemy4').name).toBe('fireGuard')
  })
})

describe('immunity-from-summons', () => {
  const immunity: EnemyInteraction = { kind: 'immunity-from-summons', toughnessProtection: true }

  it('the summoner takes no DMG of its summons\' immune Types and no Toughness loss while one is in its state', () => {
    const fireGuard = squad('fireGuard', tally(['Fire'], { count: 100 }))
    const b = battle(boss([summons([{ phase: 1, summons: [{ key: 'fireGuard', delay: 5 }] }]), immunity], [fireGuard]), striker('Fire'), { ...at('enemy1'), cycles: 2 })
    const dealt = hits(b)
    b.run()
    expect(mechanics(b).immuneTo('enemy1')).toEqual(['Fire'])
    expect(dealt.filter((d) => d.enemy === 'enemy1').every((d) => d.damage === 0)).toBe(true)
    expect(b.enemies.toughness('enemy1')).toBe(600)
    expect(b.enemies.toughnessProtection('enemy1')).toBe(true)
  })

  it('other Types still hit it (no Toughness loss), and it all comes back when the summon leaves its state', () => {
    const fireGuard = squad('fireGuard', tally(['Fire'], { count: 1 }))
    // Ice attacker, AoE: the first Basic (AV 100) counts on the summon and ends its state; the boss took 1,000 (Ice) but no Toughness.
    const b = battle(boss([summons([{ phase: 1, summons: [{ key: 'fireGuard', delay: 5 }] }]), immunity], [fireGuard]), striker('Ice', 'aoe'), { cycles: 1 })
    const dealt = hits(b)
    b.run()
    expect(dealt.find((d) => d.enemy === 'enemy1')!.damage).toBe(1000)
    expect(b.enemies.toughness('enemy1')).toBe(600)
    expect(b.enemies.toughnessProtection('enemy1')).toBe(false)
    expect(mechanics(b).immuneTo('enemy1')).toEqual([])
  })

  it('without the interaction the summoner is not immune', () => {
    const fireGuard = squad('fireGuard', tally(['Fire'], { count: 100 }))
    const b = battle(boss([summons([{ phase: 1, summons: [{ key: 'fireGuard', delay: 5 }] }])], [fireGuard]), striker('Fire'), { ...at('enemy1'), cycles: 1 })
    const dealt = hits(b)
    b.run()
    expect(dealt.find((d) => d.enemy === 'enemy1')!.damage).toBe(1000)
  })
})

describe('tally-state', () => {
  const one = (def: TallyState, prof: Partial<EnemyProfile> = {}) =>
    boss([summons([{ phase: 1, summons: [{ key: 'guard', delay: 5 }] }])], [squad('guard', def, prof)])

  it('in the state: no DMG of its own Type, DMG taken -dmgReduction, no Toughness loss', () => {
    const own = battle(one(tally(['Fire'])), striker('Fire'), { ...at('guard'), cycles: 1 })
    const d1 = hits(own)
    own.run()
    expect(d1.find((d) => d.enemy === 'enemy2')!.damage).toBe(0)
    const other = battle(one(tally(['Fire'])), striker('Ice'), { ...at('guard'), cycles: 1 })
    const d2 = hits(other)
    other.run()
    expect(d2.find((d) => d.enemy === 'enemy2')!.damage).toBeCloseTo(250)
    expect(other.enemies.toughness('enemy2')).toBe(600)
  })

  it('its reduction multiplies with the kits final-DMG boosts (AllDamageReduce; review-sw4-conductor CD-R3)', () => {
    // A kit's +100% inside the kernel's FINAL_DMG sum: 1,000 x 2 x 0.25 = 500 (summed: 1,000 x (1 + 1 - 0.75) = 1,250).
    const boosted: DamageKernel = {
      actionDamage: (request: DamageRequest) => {
        const sum = (stat: string) => (request.injectedBuffs ?? []).filter((b) => b.stat === stat).reduce((s, b) => s + b.value, 0)
        return fakeResult({ BASIC: [{ damage: 1000 * (1 + 1 + sum('FINAL_DMG')) * (1 + sum('VULNERABILITY')), scaling: 1 }], BREAK: [{ damage: 0 }] })
      },
    }
    const b = battle(one(tally(['Fire'])), striker('Ice'), { ...at('guard'), cycles: 1, kernel: boosted })
    const d = hits(b)
    b.run()
    expect(d.find((x) => x.enemy === 'enemy2')!.damage).toBeCloseTo(500)
  })

  it('leaves after `count` attacks that hit it (perAttack each), at the end of the filling attack', () => {
    const b = battle(one(tally(['Fire'])), striker('Ice'), { ...at('guard'), cycles: 3 })
    const states: [number, boolean][] = []
    // Counted once per attack when the action ends (T1: the game's OnAfterBeingAttackedEnd): read at the ally's turn end.
    b.timeline.bus.on('turnEnd', ({ unit }) => { if (unit === 'a') states.push([b.timeline.now, mechanics(b).tallyOf('enemy2')!.inState]) })
    b.run()
    expect(states.slice(0, 3)).toEqual([[100, true], [200, true], [300, false]])
  })

  it('one attack counts once however many Battle.attack calls it makes; a follow-up action and a standalone attack count on their own; a chance-p attack counts p (K3, T1 / T2)', () => {
    // Game: MMonster_W5_Ranger_00_Shield_IF counts at OnAfterBeingAttackedEnd once per attack (+1, or +2 with any Elation hit).
    const multi = (calls: number, extra?: (battle: Battle, key: string) => void): Kit => ({
      ...striker('Ice'),
      create: (battle, self) => ({
        ...striker('Ice').create(battle, self),
        actions: {
          basic: {
            kind: 'basic',
            canUse: () => true,
            use: () => battle.performAction(self.key, 'basic', 'basic', () => {
              for (let i = 0; i < calls; i++) battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
              extra?.(battle, self.key)
            }),
          },
          skill: { kind: 'skill', canUse: () => false, use: () => undefined },
          ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
        },
      }),
    })
    const after = (kit: Kit) => {
      const b = battle(one(tally(['Fire'], { count: 100 })), kit, { ...at('guard'), cycles: 1 })
      let counted = -1
      b.timeline.bus.on('turnEnd', ({ unit }) => { if (unit === 'a' && counted < 0) counted = mechanics(b).tallyOf('enemy2')!.tally })
      b.run()
      return counted
    }
    expect(after(multi(3))).toBe(1)
    // A follow-up (its own action inside this one) is its own attack: 2.
    expect(after(multi(1, (battle, key) => battle.performAction(key, 'fua', 'followUp', () => battle.attack({ attacker: key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }))))).toBe(2)
    // A standalone attack that happened with chance 0.25 (a Top Loot Box): 1 + 0.25; inside the attack (not standalone) it adds nothing.
    const box = (standalone: boolean) => multi(1, (battle, key) => battle.attack({ attacker: key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 0.25, hit: 0 }], chance: 0.25, ...(standalone && { standalone: true }) }))
    expect(after(box(true))).toBeCloseTo(1.25, 12)
    expect(after(box(false))).toBe(1)
  })

  it('AttackSpec.chance: the hit chance of every enemy it reaches is times that (damageDealt.chance)', () => {
    const b = battle(one(tally(['Fire'], { count: 100 })), striker('Ice'), { ...at('guard'), cycles: 1 })
    const seen: number[] = []
    b.timeline.bus.on('damageDealt', (d) => seen.push(d.chance))
    b.run()
    b.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 0.1, hit: 0 }], chance: 0.1 })
    expect(seen.slice(-2).map((c) => +c.toFixed(12))).toEqual([0.1, 0.1])
    expect(() => b.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 0.1, hit: 0 }], chance: 2 })).toThrow(/chance must be in \[0, 1\]/)
  })

  it('an attack with Elation DMG counts perElationAttack', () => {
    const b = battle(one(tally(['Fire'], { count: 4 })), striker('Ice'), { ...at('guard'), cycles: 2, elation: true })
    const states: [number, boolean, number][] = []
    b.timeline.bus.on('turnEnd', ({ unit }) => { if (unit !== 'a') return; const t = mechanics(b).tallyOf('enemy2')!; states.push([b.timeline.now, t.inState, t.tally]) })
    b.run()
    expect(states.slice(0, 2)).toEqual([[100, true, 2], [200, false, 0]])
  })

  it('an AoE counts on every summon in the state; a single-target attack on the boss counts on none', () => {
    const def = tally(['Fire'], { count: 100 })
    const two = boss([summons([{ phase: 1, summons: [{ key: 'guard', delay: 5 }, { key: 'guard', delay: 5 }] }])], [squad('guard', def)])
    const aoe = battle(two, striker('Ice', 'aoe'), { cycles: 1 })
    aoe.run()
    expect(mechanics(aoe).tallyOf('enemy2')!.tally).toBe(1)
    expect(mechanics(aoe).tallyOf('enemy3')!.tally).toBe(1)
    const single = battle(two, striker('Ice'), { ...at('enemy1'), cycles: 1 })
    single.run()
    expect(mechanics(single).tallyOf('enemy2')!.tally).toBe(0)
  })

  it('a random-target hit counts at the chance it hit it (expected value)', () => {
    // One bounce hit shared between the boss and the guard (both far from 0 HP): half a hit each.
    const b = battle(one(tally(['Fire'], { count: 100 })), striker('Ice', 'bounce'), { cycles: 1 })
    b.run()
    expect(mechanics(b).tallyOf('enemy2')!.tally).toBeCloseTo(0.5)
  })

  it('on leaving: HP loss, the debuff (DMG taken; RES down only for its immune Type), its action gauge, then exitRotation', () => {
    // count 1: the AV 100 Basic ends it. SPD 100 summon with delay 5 (gauge 500 AV) is set to one full gauge: acts at AV 200.
    const b = battle(one(tally(['Fire'], { count: 1 })), striker('Ice'), { ...at('guard'), cycles: 4 })
    const dealt = hits(b)
    const used: [number, string][] = []
    b.timeline.bus.on('enemyAction', (a) => { if (a.enemy === 'enemy2') used.push([b.timeline.now, a.attack]) })
    let hpAfterExit = 0
    b.timeline.bus.on('turnEnd', ({ unit }) => { if (unit === 'a' && b.timeline.now === 100) hpAfterExit = b.enemies.hp('enemy2') })
    b.run()
    // 100,000 - 250 (the hit in the state) - 30% of Max HP (30,000). Allies win AV ties, so the AV 200 and 300 hits come before its
    // own turns there: with the debuff (2 turns) they deal 1,300; its 2nd turn (AV 300) ends it, so the AV 400 hit deals 1,000.
    expect(hpAfterExit).toBeCloseTo(69_750)
    const onGuard = dealt.filter((d) => d.enemy === 'enemy2')
    expect(onGuard.slice(0, 4).map((d) => Math.round(d.damage))).toEqual([250, 1300, 1300, 1000])
    expect(used.slice(0, 3)).toEqual([[200, 'strike'], [300, 'slash'], [400, 'will']])
    // 'will' (AV 400) puts it back in the state.
    expect(mechanics(b).tallyOf('enemy2')!.inState).toBe(true)
  })

  it("OneMorePerTurn follows the state: entered at its summon it acts once per turn (enteredBy's stops); its exitedBy re-adds it (ledger 77)", () => {
    const DISP: EnemyAttack = { id: 'disp', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0 }
    const holder = (def: TallyState) => boss([summons([{ phase: 1, summons: [{ key: 'guard', delay: 1 }] }])],
      [squad('guard', def, { attacks: [STRIKE, SLASH, WILL, DANCE, DISP] })].map((s) => ({ ...s, oneMorePerTurn: { extra: 1, stops: ['will'], restarts: ['disp'] } })))
    const used = (b: Battle) => {
      const out: string[] = []
      b.timeline.bus.on('enemyAction', (a) => { if (a.enemy === 'enemy2') out.push(`${Math.round(b.timeline.now)} ${a.attack}`) })
      return out
    }
    // In the state from its summon (count 100: it stays): one Shadow Dance per turn, not two.
    const stays = battle(holder(tally(['Fire'], { count: 100, exitedBy: 'disp' })), striker('Ice'), { ...at('enemy1'), cycles: 2 })
    const u1 = used(stays)
    stays.run()
    expect(u1.slice(0, 2)).toEqual(['100 dance', '200 dance'])
    // count 1: the AV-100 Basic ends it; the exit inserts `disp` (re-adds it), so its AV-200 turn has two actions, then `will` stops it.
    const leaves = battle(holder(tally(['Fire'], { count: 1, exitedBy: 'disp' })), striker('Ice'), { ...at('guard'), cycles: 4 })
    const u2 = used(leaves)
    leaves.run()
    expect(u2.slice(0, 3)).toEqual(['200 strike', '200 slash', '300 will'])
    // Without exitedBy it stays stopped after the state: one action per turn.
    const noExit = battle(holder(tally(['Fire'], { count: 1 })), striker('Ice'), { ...at('guard'), cycles: 4 })
    const u3 = used(noExit)
    noExit.run()
    expect(u3.slice(0, 3)).toEqual(['200 strike', '300 slash', '400 will'])
  })

  it('the exit debuff lowers RES only for attackers of its immune Type', () => {
    const b = battle(one(tally(['Fire'], { count: 1, debuffDmgTaken: 0 })), striker('Fire'), { ...at('guard'), cycles: 2 })
    // A Fire attacker: immune in the state (0, but the attack counts), out of it with RES -60%: 1,600.
    const dealt = hits(b)
    b.run()
    const onGuard = dealt.filter((d) => d.enemy === 'enemy2')
    expect(onGuard[0]!.damage).toBe(0)
    expect(onGuard[1]!.damage).toBeCloseTo(1600)
  })

  it('in the state its turns follow statePattern; entering with scope "all" puts the other members back too', () => {
    const lead = tally(['Fire'], { count: 1, enterScope: 'all', exitRotation: ['will'] })
    const mate = tally(['Ice'], { count: 1, exitRotation: ['strike'] })
    const squadBoss = boss([summons([{ phase: 1, summons: [{ key: 'lead', delay: 5 }, { key: 'mate', delay: 5 }] }])],
      [squad('lead', lead), squad('mate', mate)])
    // A Lightning AoE at AV 100 ends both states; at AV 200 both act: 'lead' uses 'will' (all back in), 'mate' its 'strike'.
    const b = battle(squadBoss, striker('Lightning', 'aoe'), { cycles: 2 })
    const used: [string, string][] = []
    b.timeline.bus.on('enemyAction', (a) => { if (a.enemy !== 'enemy1') used.push([a.enemy, a.attack]) })
    b.run()
    expect(used.slice(0, 2)).toEqual([['enemy2', 'will'], ['enemy3', 'dance']])
    expect(mechanics(b).tallyOf('enemy2')!.inState).toBe(true)
    expect(mechanics(b).tallyOf('enemy3')!.inState).toBe(true)
  })
})
