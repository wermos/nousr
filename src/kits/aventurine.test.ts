import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EnemySpec } from '../battle/enemies'
import type { EngineEvents, TurnInfo } from '../engine'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest, InjectedBuff } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import { MONTE_CARLO_DRAWS } from '../run/monteCarlo'
import type { Rule } from '../scenario/types'
import {
  Aventurine,
  aventurineScalings,
  BINGO_SHIELD,
  BLIND_BET_CAP,
  defShieldAmount,
  FRIBBELS_BINGO_SHARE,
  makeAventurine,
  TOUGHNESS_FOLLOW_UP_HIT,
  ULT_BET_EXPECTED,
} from './aventurine'
import { KITS, kitFor } from './index'
import type { Kit } from './kit'

/**
 * Aventurine (1304) on a fake kernel: his DEF is 3000 (times DEF% the requests carry), every hit is 1,000 per 100% of DEF, and his
 * Skill Shield hit is Fribbels' formula times a Shield Effect factor (1.2 = Knight of Purity Palace 4-pc unless a test says otherwise).
 * Worked numbers (E0, DEF 3000, x1.2): Skill FW (0.24 x 3000 + 320) x 1.2 = 1,248; cap 2,496; Bingo! (0.072 x 3000 + 96) x 1.2 = 374.4.
 */

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const DEF = 3000
const FW = 'av.fortified_wager'
const SKILL_FW = (0.24 * DEF + 320) * 1.2
const BINGO_FW = (0.072 * DEF + 96) * 1.2

/** A teammate: a Basic ATK of 100%, and a Follow-Up ('fua', kind followUp) of 100% on the primary target. */
const Ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 100,
  create: (battle, self) => {
    const hit = (name: string, kind: 'basic' | 'followUp') =>
      battle.performAction(self.key, name, kind, () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }))
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: () => hit('basic', 'basic') },
        fua: { kind: 'skill', canUse: () => true, use: () => hit('fua', 'followUp') },
        buff: { kind: 'skill', canUse: () => true, use: () => battle.performAction(self.key, 'buff', 'skill', () => undefined) },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

const defPercent = (buffs: InjectedBuff[] | undefined) => (buffs ?? []).filter((b) => b.stat === 'DEF_PERCENT').reduce((t, b) => t + b.value, 0)

function makeKernel(requests: DamageRequest[], shieldFactor: number): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      if (request.attacker.characterId !== '1304') {
        return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 100 }] }, { ATK: 0, DEF: DEF * (1 + defPercent(request.injectedBuffs)), HP: 0, SPD: 0, CR: 0, CD: 0, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: 0 })
      }
      const e = request.attacker.eidolon
      const cc = request.attacker.characterConditionals ?? {}
      const def = DEF * (1 + defPercent(request.injectedBuffs) + (e >= 4 && cc.e4DefBuff === true ? 0.4 : 0))
      const s = aventurineScalings(e)
      const dmg = (scaling: number) => ({ damage: 1000 * scaling, scaling })
      const shield = defShieldAmount(s.skillShield, def) * shieldFactor
      return fakeResult(
        {
          BASIC: [dmg(s.basic)],
          ULT: [dmg(s.ult)],
          FUA: [dmg(s.followUpPerHit * s.followUpHits), { damage: (FRIBBELS_BINGO_SHARE * def + 96) * shieldFactor, output: 'SHIELD' }],
          SKILL_SHIELD: [{ damage: shield, output: 'SHIELD' }],
          BREAK: [{ damage: 100 }],
        },
        { ATK: 0, DEF: def, HP: 0, SPD: 0, CR: 0, CD: 0, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: 0 },
      )
    },
  }
}

const av = (eidolon = 0, kit: Kit = Aventurine, levels?: LevelView, baseSpd = 100): MemberSetup => ({
  key: 'av',
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd },
  kernel: { unit: { characterId: '1304', lightConeId: '24002', eidolon, superimposition: 5 }, build: noBuild },
  ...(levels !== undefined && { levels }),
})

const ally = (key: string, baseSpd = 100, maxHp = 1_000_000): MemberSetup => ({
  key,
  kit: Ally,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp, def: 1000, baseSpd },
  kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

const basicPolicy: Rule[] = [
  { unit: 'av', use: 'basic', when: [] },
  { unit: 'dps', use: 'basic', when: [] },
  { unit: 'sup', use: 'basic', when: [] },
]

function setup(o: Partial<BattleSetup> & { eidolon?: number, kit?: Kit, levels?: LevelView, shieldFactor?: number, avSpd?: number } = {}) {
  const { eidolon, kit, levels, shieldFactor, avSpd, ...rest } = o
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members: [av(eidolon ?? 0, kit, levels, avSpd), ally('dps'), ally('sup')],
    policy: basicPolicy,
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel: makeKernel(requests, shieldFactor ?? 1.2),
    ...rest,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const used: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('actionUsed', (a) => used.push(a))
  const act = battle.member('av').instance.actions
  const q = (name: string) => battle.member('av').instance.quantities![name]!()
  const fw = (unit: string) => battle.party.shieldOf(unit, FW)
  /** The last kernel request for `attacker`'s `ability`... read as the conditionals the kit sent (the last request of that attacker). */
  const lastConditionals = (characterId: string) => [...requests].reverse().find((r) => r.attacker.characterId === characterId)!
  /** An enemy attack on `units` (each targeted with chance `targeted`), as the battle emits it. */
  const attacked = (units: Record<string, number>) => {
    battle.timeline.bus.emit('enemyAttack', { enemy: battle.primary, attack: 'strike' })
    for (const [unit, targeted] of Object.entries(units)) {
      battle.timeline.bus.emit('allyHit', { unit, enemy: battle.primary, attack: 'strike', hits: targeted, damage: 0, targeted })
    }
    battle.timeline.bus.emit('enemyAttackDone', { enemy: battle.primary, attack: 'strike' })
  }
  const enemyTurnDone = () => {
    const turn: TurnInfo = { unit: battle.primary, serial: 0, index: 1, at: battle.timeline.now, cycle: 1 }
    battle.timeline.bus.emit('turnActionsDone', turn)
  }
  return { battle, requests, dealt, used, act, q, fw, lastConditionals, attacked, enemyTurnDone }
}

const followUps = (used: EngineEvents['actionUsed'][]) => used.filter((a) => a.actor === 'av' && a.kind === 'followUp')

// ---------------------------------------------------------------- numbers from the text

describe('Aventurine: ability numbers from the kit text', () => {
  it('multiples and the Skill Shield by eidolon (Lv6/7 Basic, Lv10/12 others)', () => {
    const e0 = aventurineScalings(0)
    expect([e0.basic, e0.ult, e0.unnervedCritDmg, e0.followUpPerHit, e0.followUpHits]).toEqual([1.0, 2.7, 0.15, 0.25, 7])
    expect(e0.skillShield).toEqual({ defShare: 0.24, flat: 320 })
    // E3: Ultimate +2 (291.6%, 16.2%), Basic ATK +1 (110%).
    const e3 = aventurineScalings(3)
    expect([e3.basic, e3.ult, e3.unnervedCritDmg, e3.followUpPerHit]).toEqual([1.1, 2.916, 0.162, 0.25])
    // E4: 10 Follow-Up hits. E5: Skill +2 (25.6% + 356), Talent +2 (27.5%).
    expect(aventurineScalings(4).followUpHits).toBe(10)
    const e5 = aventurineScalings(5)
    expect(e5.skillShield).toEqual({ defShare: 0.256, flat: 356 })
    expect(e5.followUpPerHit).toBe(0.275)
    expect(defShieldAmount(e0.skillShield, DEF)).toBe(1040)
    // Bingo! follows the text (7.2%), not Fribbels' 7%.
    expect(BINGO_SHIELD).toEqual({ defShare: 0.072, flat: 96 })
    expect(FRIBBELS_BINGO_SHARE).toBe(0.07)
    expect(ULT_BET_EXPECTED).toBe(4)
    expect(BLIND_BET_CAP).toBe(10)
  })

  it('is registered under 1304 with its option, and the Monte Carlo lists the Ultimate Blind Bet as drawn', () => {
    expect(KITS.get('1304')?.name).toBe('Aventurine')
    expect(kitFor('1304')).toBe(Aventurine)
    expect(kitFor('1304', KITS, { technique_def: 'def_60' }).characterId).toBe('1304')
    expect(Aventurine.maxEnergy).toBe(110)
    expect([Aventurine.path, Aventurine.element]).toEqual(['Preservation', 'Imaginary'])
    expect(Aventurine.levelsModelled).toEqual({ abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] })
    expect(MONTE_CARLO_DRAWS.some((d) => d.startsWith("Aventurine's Ultimate Blind Bet"))).toBe(true)
    expect(() => makeAventurine({ techniqueDef: 'def_99' as never })).toThrow(/technique_def/)
  })
})

// ---------------------------------------------------------------- actions

describe('Aventurine: Basic ATK, Skill, Ultimate', () => {
  it('Basic ATK: +1 SP, +20 energy, 100% DEF on the target, 30 toughness, no RES debuff before E2', () => {
    const { battle, dealt, act, lastConditionals } = setup({ start: { energy: 0, skillPoints: 2, techniques: false } })
    act.basic!.use()
    expect(battle.skillPoints).toBe(3)
    expect(battle.party.get('av').energy).toBe(20)
    expect(dealt).toHaveLength(1)
    expect(dealt[0]).toMatchObject({ ability: 'BASIC', scaling: 1, damage: 1000 })
    expect(battle.enemies.toughness(battle.primary)).toBe(profile.toughness - 30)
    expect(lastConditionals('1304').attacker.characterConditionals).toMatchObject({ e2ResShred: false })
  })

  it("E2: the Basic ATK's All-Type RES -12% is on the target before its own hit, for 3 of the enemy's turns", () => {
    const { battle, act, requests } = setup({ eidolon: 2 })
    act.basic!.use()
    const basicRequest = requests.filter((r) => r.attacker.characterId === '1304').at(-1)!
    expect(basicRequest.attacker.characterConditionals).toMatchObject({ e2ResShred: true })
    const mod = battle.timeline.modifiers.get(battle.primary, 'av.e2_res_down')
    expect(mod?.turnsLeft).toBe(3)
  })

  it('Skill: -1 SP, +30 energy, FW of 1,248 on every ally (Shield Effect x1.2 from the kernel), 3 turns, his source', () => {
    const { battle, act, fw } = setup()
    act.skill!.use()
    expect(battle.skillPoints).toBe(4)
    expect(battle.party.get('av').energy).toBe(30)
    for (const unit of ['av', 'dps', 'sup']) {
      expect(fw(unit)).toBeCloseTo(SKILL_FW, 9)
      expect(battle.party.shieldFrom(unit, 'av')).toBeCloseTo(SKILL_FW, 9)
      expect(battle.timeline.modifiers.get(unit, FW)?.turnsLeft).toBe(3)
    }
  })

  it('FW stacks up to 200% of the Skill Shield at his current DEF: 1,248, 2,496, then 2,496', () => {
    const { act, fw } = setup()
    act.skill!.use()
    act.skill!.use()
    expect(fw('dps')).toBeCloseTo(2 * SKILL_FW, 9)
    act.skill!.use()
    expect(fw('dps')).toBeCloseTo(2 * SKILL_FW, 9)
  })

  it('the Shield Effect factor is read from the kernel: x1.0 gives 1,040, x1.22 gives 1,268.8', () => {
    for (const [factor, want] of [[1, 1040], [1.22, 1268.8]] as const) {
      const { act, fw } = setup({ shieldFactor: factor })
      act.skill!.use()
      expect(fw('sup'), `x${factor}`).toBeCloseTo(want, 9)
    }
  })

  it("a FW expires at the end of the holder's third turn, and a hit that wears it to 0 removes it", () => {
    const worn = setup()
    worn.act.skill!.use()
    worn.battle.party.takeDamage('dps', 5000, worn.battle.primary)
    expect(worn.fw('dps')).toBe(0)
    expect(worn.fw('sup')).toBeCloseTo(SKILL_FW, 9)
    // B3 locked, so no Bingo! Shield renews it: 'sup' (SPD 100) ends its third turn at AV 300.
    const table = loadLevelTable('1304', 0)!
    const view = new LevelView(table, { ...maxLevels(table, 0), majorTraces: [true, true, false] }, 0)
    const { battle, act } = setup({ levels: view, cycles: 3 })
    act.skill!.use()
    const ends: number[] = []
    battle.timeline.bus.on('modifierRemoved', ({ modifier }) => { if (modifier.id === FW && modifier.target === 'sup') ends.push(battle.timeline.now) })
    battle.run()
    expect(ends[0]).toBeCloseTo(300, 9)
    expect(battle.party.shieldOf('sup', FW)).toBe(0)
  })

  it('Ultimate: costs 110, +5 energy; Blind Bet +4 (expected value), Unnerved before the hit, 270% DEF, 90 toughness', () => {
    const { battle, act, dealt, q, requests } = setup()
    expect(act.ultimate!.canUse()).toBe(false)
    battle.party.setEnergy('av', 110)
    act.ultimate!.use()
    expect(battle.party.get('av').energy).toBe(5)
    expect(q('blind_bet')).toBe(4)
    expect(q('primary_unnerved')).toBe(true)
    expect(dealt.find((d) => d.ability === 'ULT')).toMatchObject({ scaling: 2.7, damage: 2700 })
    expect(battle.enemies.toughness(battle.primary)).toBe(profile.toughness - 90)
    const ult = requests.filter((r) => r.attacker.characterId === '1304').at(-1)!
    expect(ult.attacker.characterConditionals).toMatchObject({ enemyUnnervedDebuff: true })
    expect(battle.timeline.modifiers.get(battle.primary, 'av.unnerved')?.turnsLeft).toBe(3)
  })

  it('E1: after the Ultimate every ally gets FW equal to the Skill\'s; E0 gives none', () => {
    const e1 = setup({ eidolon: 1 })
    e1.battle.party.setEnergy('av', 110)
    e1.act.ultimate!.use()
    expect(e1.fw('dps')).toBeCloseTo(SKILL_FW, 9)
    const e0 = setup()
    e0.battle.party.setEnergy('av', 110)
    e0.act.ultimate!.use()
    expect(e0.fw('dps')).toBe(0)
  })

  it('in a seeded battle the Ultimate gains a whole 1 to 7, uniform: every value appears and the mean is near 4', () => {
    const seen = new Map<number, number>()
    let total = 0
    const n = 700
    for (let seed = 1; seed <= n; seed++) {
      const { battle, act, q } = setup({ random: { seed } })
      battle.party.setEnergy('av', 110)
      act.ultimate!.use()
      const bet = q('blind_bet') as number
      // A gain of 7 launches the Follow-Up at once and leaves 0.
      const gained = bet === 0 ? 7 : bet
      expect(Number.isInteger(gained) && gained >= 1 && gained <= 7).toBe(true)
      seen.set(gained, (seen.get(gained) ?? 0) + 1)
      total += gained
    }
    expect([...seen.keys()].sort()).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(Math.abs(total / n - 4)).toBeLessThan(0.2)
  })
})

// ---------------------------------------------------------------- Blind Bet and the Follow-Up

describe('Aventurine: Blind Bet and the Talent Follow-Up', () => {
  it('an attacked ally holding FW gives its chance to be targeted (1 per attack), him 2; without FW nothing, him included', () => {
    const { act, q, attacked } = setup()
    attacked({ av: 1, dps: 1 })
    expect(q('blind_bet')).toBe(0)
    act.skill!.use()
    attacked({ dps: 0.5 })
    expect(q('blind_bet')).toBeCloseTo(0.5, 12)
    attacked({ av: 0.25, sup: 1 })
    expect(q('blind_bet')).toBeCloseTo(0.5 + 0.5 + 1, 12)
  })

  it('FW is read before the hits: a Shield broken by the attack still counts, one given during it does not', () => {
    const { battle, act, q } = setup()
    act.skill!.use()
    const bus = battle.timeline.bus
    bus.emit('enemyAttack', { enemy: battle.primary, attack: 'strike' })
    battle.party.takeDamage('dps', 1e6, battle.primary)
    bus.emit('allyHit', { unit: 'dps', enemy: battle.primary, attack: 'strike', hits: 1, damage: 1e6, targeted: 1 })
    bus.emit('enemyAttackDone', { enemy: battle.primary, attack: 'strike' })
    expect(q('blind_bet')).toBe(1)
    // Now 'dps' holds none; a FW given between the attack's start and its hit does not count for that attack.
    bus.emit('enemyAttack', { enemy: battle.primary, attack: 'strike' })
    act.skill!.use()
    bus.emit('allyHit', { unit: 'dps', enemy: battle.primary, attack: 'strike', hits: 1, damage: 0, targeted: 1 })
    bus.emit('enemyAttackDone', { enemy: battle.primary, attack: 'strike' })
    expect(q('blind_bet')).toBe(1)
  })

  it('at 7 after an enemy turn: 7 hits of 25% DEF on random enemies, 10 toughness each, +7 energy, 7 spent', () => {
    const { battle, act, q, attacked, enemyTurnDone, dealt, used } = setup({ enemyCount: 3 })
    act.skill!.use()
    for (let i = 0; i < 3; i++) attacked({ av: 1, dps: 1 })
    expect(q('blind_bet')).toBe(9)
    expect(followUps(used)).toHaveLength(0)
    const toughness = battle.enemies.ids.map((id) => battle.enemies.toughness(id))
    const energy = battle.party.get('av').energy
    enemyTurnDone()
    expect(followUps(used)).toHaveLength(1)
    expect(q('blind_bet')).toBe(2)
    expect(battle.party.get('av').energy - energy).toBeCloseTo(7, 12)
    const fua = dealt.filter((d) => d.ability === 'FUA')
    // A bounce: 7 hits split evenly over 3 enemies (expected value), each hit 25% of DEF.
    expect(fua.reduce((t, d) => t + d.damage, 0)).toBeCloseTo(7 * 250, 6)
    expect(fua.reduce((t, d) => t + d.scaling, 0)).toBeCloseTo(7 * 0.25, 12)
    const lost = battle.enemies.ids.map((id, i) => toughness[i]! - battle.enemies.toughness(id))
    // The text: "toughness 10/0/0" per hit, 70 in all.
    expect(TOUGHNESS_FOLLOW_UP_HIT).toBe(10)
    expect(lost.reduce((a, b) => a + b, 0)).toBeCloseTo(70, 9)
  })

  it('Blind Bet is capped at 10', () => {
    const { act, q, attacked } = setup()
    act.skill!.use()
    for (let i = 0; i < 4; i++) attacked({ av: 1, dps: 1, sup: 1 })
    expect(q('blind_bet')).toBe(10)
  })

  it('after an ally action that filled Blind Bet the Follow-Up comes right away; never while he is downed', () => {
    const t = setup()
    t.act.skill!.use()
    t.attacked({ av: 1, dps: 1, sup: 1 })
    t.attacked({ av: 1, dps: 1 })
    expect(t.q('blind_bet')).toBe(7)
    t.battle.member('dps').instance.actions.buff!.use()
    expect(followUps(t.used)).toHaveLength(1)
    const d = setup()
    d.act.skill!.use()
    d.attacked({ av: 1, dps: 1, sup: 1 })
    d.attacked({ av: 1, dps: 1 })
    d.battle.party.knockDown('av')
    d.enemyTurnDone()
    expect(followUps(d.used)).toHaveLength(0)
  })

  it('his Ultimate taking Blind Bet to 7 launches the Follow-Up after it', () => {
    const { battle, act, q, attacked, used } = setup()
    act.skill!.use()
    attacked({ av: 1, sup: 1 })
    expect(q('blind_bet')).toBe(3)
    battle.party.setEnergy('av', 110)
    act.ultimate!.use()
    const mine = used.filter((a) => a.actor === 'av').map((a) => a.kind)
    expect(mine).toEqual(['skill', 'ultimate', 'followUp'])
    expect(q('blind_bet')).toBe(0)
  })

  it('E4: 10 hits, his DEF +40% for 2 turns first (the kernel sees e4DefBuff on the Follow-Up)', () => {
    const { battle, act, attacked, enemyTurnDone, dealt, requests } = setup({ eidolon: 4 })
    act.skill!.use()
    attacked({ av: 1, dps: 1, sup: 1 })
    attacked({ av: 1, dps: 1 })
    const energy = battle.party.get('av').energy
    enemyTurnDone()
    const fua = dealt.filter((d) => d.ability === 'FUA')
    expect(fua.reduce((t, d) => t + d.scaling, 0)).toBeCloseTo(10 * 0.25, 12)
    expect(battle.party.get('av').energy - energy).toBeCloseTo(10, 12)
    expect(battle.timeline.modifiers.get('av', 'av.e4_def')?.turnsLeft).toBe(2)
    expect(requests.filter((r) => r.attacker.characterId === '1304').at(-1)!.attacker.characterConditionals).toMatchObject({ e4DefBuff: true })
  })
})

describe('Aventurine: Bingo! (B3)', () => {
  it("a teammate's Follow-Up while it holds FW: +1, at most 3 until his next turn starts; none without FW; none for his own", () => {
    const { battle, act, q } = setup()
    const dpsFua = () => battle.member('dps').instance.actions.fua!.use()
    dpsFua()
    expect(q('blind_bet')).toBe(0)
    act.skill!.use()
    for (let i = 0; i < 4; i++) dpsFua()
    expect(q('blind_bet')).toBe(3)
    expect(q('bingo_left')).toBe(0)
    // A turn start of his resets the count.
    battle.timeline.bus.emit('turnStart', { unit: 'av', serial: 1, index: 1, at: 0, cycle: 1 })
    expect(q('bingo_left')).toBe(3)
    dpsFua()
    expect(q('blind_bet')).toBe(4)
  })

  it('after his Follow-Up: every ally +374.4 (7.2% DEF + 96, x1.2), and one more on the ally with the lowest HP among the unshielded', () => {
    const { battle, act, fw, attacked, enemyTurnDone } = setup()
    act.skill!.use()
    attacked({ av: 1, dps: 1, sup: 1 })
    attacked({ av: 1, dps: 1 })
    // 'sup' loses its FW (and HP), 'dps' loses its FW too but keeps more HP: 'sup' is chosen.
    battle.party.takeDamage('sup', SKILL_FW + 1000, battle.primary)
    battle.party.takeDamage('dps', SKILL_FW + 10, battle.primary)
    enemyTurnDone()
    expect(fw('av')).toBeCloseTo(SKILL_FW + BINGO_FW, 9)
    expect(fw('dps')).toBeCloseTo(BINGO_FW, 9)
    expect(fw('sup')).toBeCloseTo(2 * BINGO_FW, 9)
  })

  it('with every ally shielded, the extra one goes to the lowest Shield (another source counts)', () => {
    const { battle, act, fw, attacked, enemyTurnDone } = setup()
    act.skill!.use()
    attacked({ av: 1, dps: 1, sup: 1 })
    attacked({ av: 1, dps: 1 })
    battle.party.setShield('sup', 'other', 5000, 'sup')
    battle.party.takeDamage('dps', 100, battle.primary)
    enemyTurnDone()
    expect(fw('dps')).toBeCloseTo(SKILL_FW - 100 + 2 * BINGO_FW, 9)
    expect(fw('av')).toBeCloseTo(SKILL_FW + BINGO_FW, 9)
  })

  it('B3 locked: no Bingo! points and no Shields after the Follow-Up', () => {
    const table = loadLevelTable('1304', 0)!
    const levels = maxLevels(table, 0)
    const view = new LevelView(table, { ...levels, majorTraces: [true, true, false] }, 0)
    const { battle, act, fw, q, attacked, enemyTurnDone } = setup({ levels: view })
    act.skill!.use()
    battle.member('dps').instance.actions.fua!.use()
    expect(q('blind_bet')).toBe(0)
    attacked({ av: 1, dps: 1, sup: 1 })
    attacked({ av: 1, dps: 1 })
    enemyTurnDone()
    expect(fw('dps')).toBeCloseTo(SKILL_FW, 9)
  })
})

// ---------------------------------------------------------------- traces, levels, eidolons

describe('Aventurine: traces, levels, Technique and E6', () => {
  it('Hot Hand (B2): FW of 100% of the Skill\'s on every ally at battle start; locked: none', () => {
    const on = setup()
    on.battle.member('av').instance.onBattleStart!({ techniques: false })
    expect(on.fw('dps')).toBeCloseTo(SKILL_FW, 9)
    const table = loadLevelTable('1304', 0)!
    const view = new LevelView(table, { ...maxLevels(table, 0), majorTraces: [true, false, true] }, 0)
    const off = setup({ levels: view })
    off.battle.member('av').instance.onBattleStart!({ techniques: false })
    expect(off.fw('dps')).toBe(0)
  })

  it('Leverage (B1) is Fribbels\' defToCrBoost: on at max, off when B1 is locked', () => {
    const on = setup()
    on.act.basic!.use()
    expect(on.lastConditionals('1304').attacker.characterConditionals).toMatchObject({ defToCrBoost: true })
    const table = loadLevelTable('1304', 0)!
    const off = setup({ levels: new LevelView(table, { ...maxLevels(table, 0), majorTraces: [false, true, true] }, 0) })
    off.act.basic!.use()
    expect(off.lastConditionals('1304').attacker.characterConditionals).toMatchObject({ defToCrBoost: false })
  })

  it('levels below the maximum: Basic Lv1 50%, Skill Lv1 15% + 200, Talent Lv1 12.5% per hit, Unnerved Lv1 CRIT DMG delta injected', () => {
    const table = loadLevelTable('1304', 0)!
    const max = maxLevels(table, 0)
    const view = new LevelView(table, { ...max, abilities: { ...max.abilities, basic: 1, skill: 1, ult: 1, talent: 1 } }, 0)
    const at = (key: 'basic' | 'skill' | 'ult' | 'talent', id: string, p: number) => view.value(key, id, p, 1)
    const { battle, act, fw, dealt, attacked, enemyTurnDone, requests } = setup({ levels: view })
    act.basic!.use()
    expect(dealt.at(-1)!.scaling).toBeCloseTo(at('basic', '130401', 0), 12)
    expect(at('basic', '130401', 0)).toBe(0.5)
    act.skill!.use()
    expect(fw('dps')).toBeCloseTo((at('skill', '130402', 0) * DEF + at('skill', '130402', 1)) * 1.2, 9)
    battle.party.setEnergy('av', 110)
    act.ultimate!.use()
    expect(dealt.filter((d) => d.ability === 'ULT').at(-1)!.scaling).toBeCloseTo(at('ult', '130403', 1), 12)
    act.basic!.use()
    const delta = at('ult', '130403', 2) - 0.15
    expect(delta).toBeLessThan(0)
    const buffs = requests.filter((r) => r.attacker.characterId === '1304').at(-1)!.injectedBuffs ?? []
    expect(buffs.find((b) => b.stat === 'CRIT_DMG')?.value).toBeCloseTo(delta, 12)
    attacked({ av: 1, dps: 1, sup: 1 })
    enemyTurnDone()
    const fua = dealt.filter((d) => d.ability === 'FUA')
    expect(fua.reduce((t, d) => t + d.scaling, 0)).toBeCloseTo(7 * at('talent', '130404', 2), 12)
  })

  it('E6: his DMG +50% per teammate holding any Shield, up to 3 (Fribbels e6ShieldStacks)', () => {
    const { battle, act, lastConditionals } = setup({ eidolon: 6 })
    act.basic!.use()
    expect(lastConditionals('1304').attacker.characterConditionals).toMatchObject({ e6ShieldStacks: 0 })
    battle.party.setShield('dps', 'other', 100, 'dps')
    act.basic!.use()
    expect(lastConditionals('1304').attacker.characterConditionals).toMatchObject({ e6ShieldStacks: 1 })
    act.skill!.use()
    act.basic!.use()
    expect(lastConditionals('1304').attacker.characterConditionals).toMatchObject({ e6ShieldStacks: 2 })
    const e5 = setup({ eidolon: 5 })
    e5.act.skill!.use()
    e5.act.basic!.use()
    expect(e5.lastConditionals('1304').attacker.characterConditionals).toMatchObject({ e6ShieldStacks: 0 })
  })

  it("teammates: FW's switch follows the attacker's own FW; Unnerved and E2 follow the enemy", () => {
    const { battle, act, requests: seen } = setup({ eidolon: 2 })
    const avOf = (r: DamageRequest) => r.teammates.find((t) => t.characterId === '1304')!.characterConditionals
    battle.member('dps').instance.actions.basic!.use()
    expect(avOf(seen.filter((r) => r.attacker.characterId === 'ally').at(-1)!)).toMatchObject({ fortifiedWagerBuff: false, enemyUnnervedDebuff: false, e2ResShred: false })
    act.skill!.use()
    battle.party.setEnergy('av', 110)
    act.ultimate!.use()
    act.basic!.use()
    battle.party.takeDamage('sup', 1e5, battle.primary)
    battle.member('dps').instance.actions.basic!.use()
    expect(avOf(seen.filter((r) => r.attacker.characterId === 'ally').at(-1)!)).toMatchObject({ fortifiedWagerBuff: true, enemyUnnervedDebuff: true, e2ResShred: true })
    battle.member('sup').instance.actions.basic!.use()
    expect(avOf(seen.filter((r) => r.attacker.characterId === 'ally').at(-1)!)).toMatchObject({ fortifiedWagerBuff: false })
  })

  it('Technique: DEF +24% by default, +60% with def_60, for 3 turns; Hot Hand comes before it', () => {
    for (const [kit, pct] of [[Aventurine, 0.24], [makeAventurine({ techniqueDef: 'def_60' }), 0.6]] as const) {
      const { battle, act, fw, requests } = setup({ kit })
      battle.member('av').instance.onBattleStart!({ techniques: true })
      // Hot Hand at DEF 3000.
      expect(fw('dps')).toBeCloseTo(SKILL_FW, 9)
      expect(battle.timeline.modifiers.get('dps', 'av.technique_def')?.turnsLeft).toBe(3)
      act.basic!.use()
      const mine = requests.filter((r) => r.attacker.characterId === '1304').at(-1)!
      expect(defPercent(mine.injectedBuffs)).toBeCloseTo(pct, 12)
      battle.member('dps').instance.actions.basic!.use()
      const theirs = requests.filter((r) => r.attacker.characterId === 'ally').at(-1)!
      expect(defPercent(theirs.injectedBuffs)).toBeCloseTo(pct, 12)
      // A Skill now sizes its Shield at the higher DEF: the cap rises with it.
      act.skill!.use()
      const def = DEF * (1 + pct)
      expect(fw('sup')).toBeCloseTo(Math.min(SKILL_FW + (0.24 * def + 320) * 1.2, 2 * (0.24 * def + 320) * 1.2), 9)
    }
    const off = setup()
    off.battle.member('av').instance.onBattleStart!({ techniques: false })
    expect(off.battle.timeline.modifiers.get('dps', 'av.technique_def')).toBeUndefined()
  })
})

// ---------------------------------------------------------------- crowd control and full battles

const atk = (id: string, over: Partial<EnemyAttack> = {}): EnemyAttack => ({ id, target: 'single', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, ...over })
function boss(pattern: EnemyAttack[]): EnemySpec {
  const p: EnemyProfile = { id: 'boss', level: 95, atk: 100, spd: 125, hp: 1e12, toughness: 600, res: 0.2, controlRes: 0, attacks: pattern, pattern }
  return { profile: p, name: 'boss', weaknesses: ['Imaginary'], rank: 'boss', interactions: [] }
}

describe('Aventurine: crowd-control resistance (Monte Carlo Imprisonment)', () => {
  it('resists an Imprisonment while he holds FW, then not again until his second turn starts', () => {
    const veil = atk('veil', { allyImprison: { chance: 1, effectHitRate: 0, delay: 0.5, rolls: 1 } })
    const b = boss([veil, veil, veil, veil])
    const battle = new Battle({
      members: [av(0)],
      policy: [{ unit: 'av', use: 'basic', when: [] }],
      profile: b.profile,
      enemyCount: 1,
      weaknesses: ['Imaginary'],
      cycles: 4,
      start: { energy: 0, skillPoints: 3, techniques: false },
      kernel: makeKernel([], 1.2),
      stage: { id: 'cc', waves: [[b]], targeting: 'highest-hp' },
      random: { seed: 1, allyCc: true },
    })
    const turns: number[] = []
    battle.timeline.bus.on('actionUsed', (a) => { if (a.actor === 'av' && a.kind === 'basic') turns.push(Math.round(battle.timeline.now * 10) / 10) })
    const states: string[] = []
    battle.timeline.bus.on('enemyAttackDone', () => states.push(`${battle.timeline.now} ${battle.allyCrowdControlResisted}/${battle.allyImprisonments}`))
    battle.run()
    // Hot Hand's FW at battle start. The boss (SPD 125) at 80: resisted (cooldown to the start of his second turn); he acts at 100.
    // At 160 the cooldown still runs: Imprisoned, delayed from 200 to 250, that turn lost (its start ends the cooldown); next at 350.
    // At 240 he is still Imprisoned (not added again); at 320 the resistance is back: resisted again; at 400 the cooldown runs: lands.
    expect(states.slice(0, 5)).toEqual(['80 1/0', '160 1/1', '240 1/1', '320 2/1', '400 2/2'])
    expect(turns.slice(0, 2)).toEqual([100, 350])
  })

  it('without FW (Hot Hand locked) the first one lands', () => {
    const veil = atk('veil', { allyImprison: { chance: 1, effectHitRate: 0, delay: 0.5, rolls: 1 } })
    const b = boss([veil, atk('q', { target: 'none' }), atk('q2', { target: 'none' }), atk('q3', { target: 'none' })])
    const table = loadLevelTable('1304', 0)!
    const view = new LevelView(table, { ...maxLevels(table, 0), majorTraces: [true, false, true] }, 0)
    const battle = new Battle({
      members: [av(0, Aventurine, view)],
      policy: [{ unit: 'av', use: 'basic', when: [] }],
      profile: b.profile,
      enemyCount: 1,
      weaknesses: ['Imaginary'],
      cycles: 1,
      start: { energy: 0, skillPoints: 3, techniques: false },
      kernel: makeKernel([], 1.2),
      stage: { id: 'cc', waves: [[b]], targeting: 'highest-hp' },
      random: { seed: 1, allyCc: true },
    })
    battle.run()
    expect([battle.allyCrowdControlResisted, battle.allyImprisonments]).toEqual([0, 1])
  })
})

describe('Aventurine: full battles on the generic profile (X8: E0 / E1 / E2 / E4 / E6 x 1 / 3 / 5 enemies)', () => {
  const policy: Rule[] = [
    { unit: 'av', use: 'ultimate', when: [] },
    { unit: 'av', use: 'skill', when: [{ what: 'av.fw_missing', min: 1 }, { what: 'team.skill_points', min: 1 }] },
    { unit: 'av', use: 'basic', when: [] },
    { unit: 'dps', use: 'basic', when: [] },
    { unit: 'sup', use: 'basic', when: [] },
  ]
  it.each([0, 1, 2, 4, 6].flatMap((e) => [1, 3, 5].map((n) => [e, n] as const)))('E%i vs %i enemies: enemy attacks fill Blind Bet, Follow-Ups come, numbers stay finite', (e, n) => {
    const { battle, used, q } = setup({ eidolon: e, enemyCount: n, policy, cycles: 5, start: { energy: 0.5, skillPoints: 3, techniques: true } })
    const result = battle.run()
    expect(Number.isFinite(result.totalDamage) && result.totalDamage > 0).toBe(true)
    expect(followUps(used).length, `E${e} x${n}`).toBeGreaterThan(0)
    const bet = q('blind_bet') as number
    expect(bet >= 0 && bet <= BLIND_BET_CAP).toBe(true)
    for (const unit of ['av', 'dps', 'sup']) expect(Number.isFinite(battle.party.shield(unit))).toBe(true)
    expect(result.damageByAbility.av?.FUA ?? 0).toBeGreaterThan(0)
  })
})
