import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest, InjectedBuff } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import { stageBattleSetup } from '../run/run'
import type { Rule } from '../scenario/types'
import { loadStage, stageEnemyCount } from '../stage/stage'
import { Gilgamesh, gilgameshScalings, INTEREST_SPD_MODIFIER, KINGS_ACK_MODIFIER, KINGS_BURDEN_MODIFIER } from './gilgamesh'
import type { Kit } from './kit'
import { GILGAMESH_SABER_ULT_MODIFIER, Saber } from './saber'

// Worked numbers come from the in-game text (docs/kit-text/1509.txt) and his ability config, read in the kit header: Max Energy 360;
// Interest +1 per other ally's Basic ATK / Skill, SPD +10% per Interest, Interest Piqued at 10; the attack tally counts his and Saber's
// attacks up to 8; the Joint ATK: his 400% (toughness 60) and her 600% (no toughness), +10 energy and +3 Interest for him, a fixed 120
// energy and the x2 next-Ultimate factor for her.

const profile = loadEnemyProfile('generic-moc')
const TABLE = loadLevelTable('1509', 0)!
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** Every hit `per100.value` per 100%: a part's damage is that times its multiple. */
function makeKernel(requests: DamageRequest[], per100: { value: number }): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const one = [{ damage: per100.value, scaling: 1 }]
      return fakeResult({ BASIC: one, SKILL: one, ULT: one, UNIQUE: one, FUA: one, BREAK: one })
    },
  }
}

/** A teammate with an attacking Basic ATK and Skill, and an Ultimate that is always ready and deals nothing. */
const makeAlly = (maxEnergy: number): Kit => ({
  characterId: 'ally',
  path: 'Harmony',
  element: 'Ice',
  maxEnergy,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => {
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
        }),
      },
      skill: { kind: 'skill', canUse: () => true, use: () => battle.performAction(self.key, 'skill', 'skill', () => {}) },
      ultimate: {
        kind: 'ultimate',
        canUse: () => true,
        use: () => {
          battle.party.setEnergy(self.key, 0)
          battle.performAction(self.key, 'ultimate', 'ultimate', () => {})
        },
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

interface GilOptions { eidolon?: number, energyRegen?: number, levels?: LevelView, saberEnergyRegen?: number, saberEidolon?: number }
const gil = (o: GilOptions): MemberSetup => ({
  key: 'gil',
  kit: Gilgamesh,
  eidolon: o.eidolon ?? 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100, ...(o.energyRegen !== undefined && { energyRegen: o.energyRegen }) },
  kernel: { unit: { characterId: '1509', lightConeId: '24000', eidolon: o.eidolon ?? 0, superimposition: 1 }, build: noBuild },
  ...(o.levels && { levels: o.levels }),
})
const saberMember = (o: GilOptions): MemberSetup => ({
  key: 'saber',
  kit: Saber,
  eidolon: o.saberEidolon ?? 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100, ...(o.saberEnergyRegen !== undefined && { energyRegen: o.saberEnergyRegen }) },
  kernel: { unit: { characterId: '1014', lightConeId: '23045', eidolon: o.saberEidolon ?? 0, superimposition: 1 }, build: noBuild },
})
const allyMember = (maxEnergy: number): MemberSetup => ({
  key: 'ally',
  kit: makeAlly(maxEnergy),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 90 },
  kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

const policy: Rule[] = [
  { unit: 'gil', use: 'skill', when: [] },
  { unit: 'gil', use: 'basic', when: [] },
  { unit: 'saber', use: 'basic', when: [] },
  { unit: 'ally', use: 'basic', when: [] },
]

type Setup = Partial<BattleSetup> & GilOptions & { withSaber?: boolean, allyMaxEnergy?: number, techniques?: boolean, start_?: boolean }
function setup(o: Setup = {}) {
  const { eidolon, energyRegen, levels, saberEnergyRegen, saberEidolon, withSaber, allyMaxEnergy, techniques, start_, ...rest } = o
  const requests: DamageRequest[] = []
  const per100 = { value: 1000 }
  const members = [gil({ eidolon, energyRegen, levels }), ...(withSaber === false ? [] : [saberMember({ saberEnergyRegen, saberEidolon })]), allyMember(allyMaxEnergy ?? 120)]
  const battle = new Battle({
    members,
    policy: withSaber === false ? policy.filter((r) => r.unit !== 'saber') : policy,
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: techniques ?? false },
    kernel: makeKernel(requests, per100),
    ...rest,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const resolved: EngineEvents['attackResolved'][] = []
  battle.timeline.bus.on('attackResolved', (a) => resolved.push(a))
  const actions: string[] = []
  // In start order (a reaction's own actionUsed comes before the listener here sees the action it reacted to).
  battle.timeline.bus.on('actionStarted', (a) => actions.push(`${a.actor}:${a.action}`))
  /** Gilgamesh's teammate state for Saber, read while each of her attacks is priced. */
  const forSaber: { ability: string, buffs: InjectedBuff[] }[] = []
  battle.timeline.bus.on('damageDealt', (d) => {
    if (d.attacker !== 'saber' || battle.attackInProgress === undefined) return
    const own = battle.member('gil').instance.teammateState(battle.member('saber'), d.enemy)
    forSaber.push({ ability: d.ability, buffs: own.injectedBuffs ?? [] })
  })
  if (start_ !== false) for (const m of battle.members) m.instance.onBattleStart?.({ techniques: techniques ?? false })
  const inst = battle.member('gil').instance
  const act = (key: string, action: string) => battle.member(key).instance.actions[action]!.use()
  const q = (name: string) => inst.quantities![name]!()
  const sq = (name: string) => battle.member('saber').instance.quantities![name]!()
  const energy = (key = 'gil') => battle.party.get(key).energy
  const setEnergy = (v: number, key = 'gil') => battle.party.setEnergy(key, v)
  const own = () => inst.attackerState(battle.primary)
  const cond = () => own().characterConditionals as Record<string, unknown>
  const mate = (key: string) => inst.teammateState(battle.member(key), battle.primary)
  const buff = (label: RegExp, list: InjectedBuff[] | undefined): InjectedBuff | undefined => list?.find((b) => label.test(b.label ?? ''))
  /** n other-ally Basic ATKs (each +1 Interest; the ally's attacks do not count for the tally). */
  const allyBasics = (n: number) => { for (let i = 0; i < n; i++) act('ally', 'basic') }
  return { battle, dealt, resolved, actions, forSaber, requests, per100, act, q, sq, energy, setEnergy, own, cond, mate, buff, allyBasics }
}
type T = ReturnType<typeof setup>
const scalingsOf = (dealt: EngineEvents['damageDealt'][], attacker: string, ability: string) =>
  dealt.filter((d) => d.attacker === attacker && d.ability === ability).map((d) => +d.scaling.toFixed(6))
/** Raises the tally to `n` with Gilgamesh's attacks: Basic ATK, or the Skill in Interest Piqued. */
const gilAttack = (t: T) => t.act('gil', t.q('interest_piqued') ? 'skill' : 'basic')
const tallyTo = (t: T, n: number) => {
  if (n >= 8) throw new Error('tallyTo: the 8th attack sets off the Joint ATK, which resets the tally (use jointNow)')
  while ((t.q('attack_tally') as number) < n) gilAttack(t)
}
/** Raises the tally to 7, then his 8th attack sets off the Joint ATK. */
const jointNow = (t: T) => {
  tallyTo(t, 7)
  gilAttack(t)
}
const levelsWith = (edit: (l: MemberLevels) => void, eidolon = 0) => {
  const l = maxLevels(TABLE, eidolon)
  edit(l)
  return new LevelView(TABLE, l, eidolon)
}

describe('Gilgamesh: ability numbers', () => {
  it('multiples by eidolon, from the Lv6 / Lv7 and Lv10 / Lv12 lines', () => {
    expect(gilgameshScalings(0)).toEqual({
      basic: 1.0, skill: 2.8, skillAdjacent: 1.4, defIgnore: 0.3, ult: 4.0, ultHit: 1.0, kingsBurden: 0.4, joint: 4.0, jointSaber: 6.0, saberUlt: 2.0,
    })
    const e3 = gilgameshScalings(3)
    expect([e3.basic, e3.skill, e3.skillAdjacent, e3.defIgnore, e3.ult, e3.joint]).toEqual([1.1, 3.08, 1.54, 0.33, 4.0, 4.0])
    const e5 = gilgameshScalings(5)
    expect([e5.ult, e5.ultHit, e5.kingsBurden, e5.joint, e5.jointSaber, e5.saberUlt, e5.skill]).toEqual([4.4, 1.1, 0.44, 4.4, 6.6, 2.16, 3.08])
  })

  it('the numbers agree with the level table (data/levels/1509.json) at the maximum level', () => {
    const row = (key: 'basic' | 'skill' | 'ult' | 'talent', id: string, level: number) => TABLE.abilities[key]!.skills[id]!.levels[level - 1]!
    expect(row('basic', '150901', 6)[0]).toBeCloseTo(1.0, 9)
    expect(row('basic', '150901', 7)[0]).toBeCloseTo(1.1, 9)
    expect(row('skill', '150902', 10)).toEqual([2.8, 1.4, 0.2, 10, 0.3, 3, 2])
    expect(row('skill', '150902', 12).slice(0, 2).map((x) => +x.toFixed(6))).toEqual([3.08, 1.54])
    expect(row('ult', '150903', 10)).toEqual([4, 1, 10])
    expect(row('talent', '150904', 10)).toEqual([3, 10, 0.4, 0.1])
    expect(row('talent', '150905', 10)).toEqual([4, 6, 3, 120, 8, 2])
    expect(row('talent', '150905', 12).map((x) => +x.toFixed(6))).toEqual([4.4, 6.6, 3, 120, 8, 2.16])
  })
})

describe('Gilgamesh: Interest, its SPD and Interest Piqued', () => {
  it('+1 per other ally Basic ATK or Skill; none for his own actions or an Ultimate (READING GG-A)', () => {
    const t = setup()
    t.act('ally', 'basic')
    t.act('ally', 'skill')
    t.act('saber', 'basic')
    expect(t.q('interest')).toBe(3)
    t.act('gil', 'basic')
    expect(t.q('interest')).toBe(3)
    t.act('ally', 'ultimate')
    // Epic's Opening (B1) adds 2 for another character's Ultimate; the Talent's +1 does not.
    expect(t.q('interest')).toBe(5)
  })

  it('SPD +10% per Interest on the timeline (no cap), removed when Interest is cleared', () => {
    const t = setup()
    t.allyBasics(4)
    expect(t.battle.timeline.modifiers.get('gil', INTEREST_SPD_MODIFIER)?.spdPct).toBeCloseTo(0.4, 12)
    expect(t.battle.timeline.spd('gil')).toBeCloseTo(140, 9)
    expect(t.cond().interestSpdStacks).toBe(4)
    t.allyBasics(10)
    expect(t.battle.timeline.spd('gil')).toBeCloseTo(240, 9)
    t.act('gil', 'skill')
    expect(t.q('interest')).toBe(0)
    expect(t.battle.timeline.modifiers.has('gil', INTEREST_SPD_MODIFIER)).toBe(false)
    expect(t.battle.timeline.spd('gil')).toBeCloseTo(100, 9)
  })

  it('Basic ATK only until Interest reaches 10; then Skill only, for the rest of the battle (Skill clearing Interest does not undo it)', () => {
    const t = setup()
    const actions = t.battle.member('gil').instance.actions
    t.allyBasics(9)
    expect([actions.basic!.canUse(), actions.skill!.canUse()]).toEqual([true, false])
    expect(() => actions.skill!.use()).toThrow(/disabled until Interest Piqued/)
    t.allyBasics(1)
    expect(t.q('interest_piqued')).toBe(true)
    expect([actions.basic!.canUse(), actions.skill!.canUse()]).toEqual([false, true])
    expect(() => actions.basic!.use()).toThrow(/disabled in Interest Piqued/)
    t.act('gil', 'skill')
    expect(t.q('interest')).toBe(0)
    expect([actions.basic!.canUse(), actions.skill!.canUse(), t.q('interest_piqued')]).toEqual([false, true, true])
  })

  it('Hero\'s Hauteur (B2): a layer per Interest gained, at most 6, kept when Interest is cleared', () => {
    const t = setup()
    t.allyBasics(4)
    expect(t.cond().herosHauteurStacks).toBe(4)
    t.allyBasics(6)
    expect(t.cond().herosHauteurStacks).toBe(6)
    t.act('gil', 'skill')
    expect(t.cond().herosHauteurStacks).toBe(6)
    expect(t.q('heros_hauteur')).toBe(6)
  })
})

describe('Gilgamesh: Basic ATK, Skill, Ultimate', () => {
  it('Basic ATK: 100% to one enemy, toughness 30, +1 Skill Point, +20 energy (ERR)', () => {
    const t = setup({ energyRegen: 0.5 })
    const sp = t.battle.skillPoints
    t.act('gil', 'basic')
    expect(scalingsOf(t.dealt, 'gil', 'BASIC')).toEqual([1])
    expect(t.resolved.at(-1)!.parts[0]).toMatchObject({ shape: 'single', toughness: 30, hitSplit: [0.3, 0.3, 0.4] })
    expect(t.battle.skillPoints).toBe(sp + 1)
    expect(t.energy()).toBeCloseTo(30, 9)
  })

  it('Skill: no Skill Point, King\'s Acknowledgement for 3 turns, blast 280% / 140% (toughness 60 / 30), +30 energy', () => {
    const t = setup()
    t.allyBasics(10)
    const sp = t.battle.skillPoints
    t.act('gil', 'skill')
    expect(t.battle.skillPoints).toBe(sp)
    expect(t.battle.timeline.modifiers.get('gil', KINGS_ACK_MODIFIER)?.turnsLeft).toBe(3)
    expect(t.resolved.at(-1)!.parts[0]).toMatchObject({ shape: 'blast', scaling: 2.8, adjacent: 1.4, toughness: 60, adjacentToughness: 30 })
    expect(t.energy()).toBeCloseTo(30, 9)
    expect(t.cond().kingsAcknowledgement).toBe(true)
  })

  it('E1: the Skill gives 40 fixed energy (not scaled by ERR); E2: +100% / +50% Skill multiples', () => {
    const t = setup({ eidolon: 2, energyRegen: 0.5 })
    t.allyBasics(10)
    t.act('gil', 'skill')
    expect(t.energy()).toBeCloseTo(40 + 45, 9)
    expect(t.resolved.at(-1)!.parts[0]).toMatchObject({ scaling: 3.8, adjacent: 1.9 })
  })

  it('Ultimate: pays 360, +5 energy, 400% AoE (toughness 120) and 10 bounces of 100% (toughness 6 each)', () => {
    const t = setup()
    t.setEnergy(360)
    t.act('gil', 'ultimate')
    expect(t.energy()).toBeCloseTo(5, 9)
    expect(t.resolved.at(-1)!.parts).toMatchObject([
      { shape: 'aoe', scaling: 4, toughness: 120 },
      { shape: 'bounce', scaling: 1, hits: 10, toughness: 6 },
    ])
    expect(scalingsOf(t.dealt, 'gil', 'ULT').map((x) => +x.toFixed(6))).toEqual([4 + 10 / 3, 4 + 10 / 3, 4 + 10 / 3].map((x) => +x.toFixed(6)))
  })

  it('the Ultimate is usable before Interest Piqued (READING GG-U); B1 +2 Interest, E2 +5 more', () => {
    const t = setup({ eidolon: 2 })
    // E2 entry: +5.
    expect(t.q('interest')).toBe(5)
    t.setEnergy(360)
    expect(t.battle.member('gil').instance.actions.ultimate!.canUse()).toBe(true)
    t.act('gil', 'ultimate')
    expect(t.q('interest')).toBe(12)
    expect(t.q('interest_piqued')).toBe(true)
  })

  it('E6: bounces +80%; a teammate Ultimate gives Golden Rule (at most 3), his Ultimate prices and spends them all', () => {
    const t = setup({ eidolon: 6 })
    for (let i = 0; i < 4; i++) t.act('ally', 'ultimate')
    expect(t.q('golden_rule')).toBe(3)
    expect(t.cond().goldenRuleStacks).toBe(0)
    t.setEnergy(360)
    t.act('gil', 'ultimate')
    const ult = t.requests.filter((r) => r.attacker.characterId === '1509').at(-1)!
    expect(ult.attacker.characterConditionals).toMatchObject({ goldenRuleStacks: 3, e6ResPen: true })
    // E6 includes E5's Ultimate +2: 110% + 80%.
    expect(t.resolved.at(-1)!.parts[1]!.scaling).toBeCloseTo(1.9, 12)
    expect(t.q('golden_rule')).toBe(0)
    expect(t.cond().goldenRuleStacks).toBe(0)
  })
})

describe('Gilgamesh: teammates\' Ultimates (Talent, Epic\'s Opening)', () => {
  it('King\'s Burden for 3 of his turns; B1: fixed energy 30% of the Ultimate\'s cost (its Max Energy) and +2 Interest', () => {
    const t = setup({ energyRegen: 0.5, allyMaxEnergy: 120 })
    t.act('ally', 'ultimate')
    expect(t.battle.timeline.modifiers.get('gil', KINGS_BURDEN_MODIFIER)?.turnsLeft).toBe(3)
    expect(t.cond().kingsBurden).toBe(true)
    expect(t.energy()).toBeCloseTo(36, 9)
    expect(t.q('interest')).toBe(2)
  })

  it('B1 gives no energy for an ally with no energy bar (special energy: maxEnergy 0), but the Interest', () => {
    const t = setup({ allyMaxEnergy: 0 })
    t.act('ally', 'ultimate')
    expect(t.energy()).toBe(0)
    expect(t.q('interest')).toBe(2)
  })

  it('Saber\'s Ultimate counts too (360: 108 energy)', () => {
    const t = setup()
    t.setEnergy(360, 'saber')
    t.act('saber', 'ultimate')
    expect(t.energy()).toBeCloseTo(108, 9)
  })
})

describe('Gilgamesh and Saber: the attack tally', () => {
  it('+1 for each attack of his or Saber\'s (one per action), never for another ally\'s; at most 8', () => {
    const t = setup()
    t.act('gil', 'basic')
    t.act('saber', 'basic')
    t.act('ally', 'basic')
    expect(t.q('attack_tally')).toBe(2)
    t.setEnergy(360, 'saber')
    t.act('saber', 'ultimate')
    // Her Ultimate's AoE and bounces are one attack.
    expect(t.q('attack_tally')).toBe(3)
  })

  it('without Saber in the team there is no tally and no Joint ATK', () => {
    const t = setup({ withSaber: false })
    for (let i = 0; i < 9; i++) t.act('gil', 'basic')
    expect(t.q('attack_tally')).toBe(0)
    expect(t.actions.filter((a) => a.includes('joint'))).toEqual([])
  })
})

describe('Gilgamesh and Saber: the Joint ATK', () => {
  it('fires right after the attack that brings the tally to 8, then resets it; both halves are follow-ups in his action', () => {
    const t = setup()
    tallyTo(t, 7)
    expect(t.actions.filter((a) => a.includes('joint'))).toEqual([])
    t.act('saber', 'basic')
    expect(t.actions.slice(-2)).toEqual(['saber:basic', 'gil:joint_follow_up'])
    expect(t.q('attack_tally')).toBe(0)
    const joint = t.resolved.slice(-2)
    expect(joint.map((a) => [a.attacker, a.ability])).toEqual([['gil', 'UNIQUE'], ['saber', 'UNIQUE']])
    expect(joint[0]!.parts).toEqual([{ shape: 'aoe', scaling: 4, hit: 0, toughness: 60, hitSplit: [0.2, 0.2, 0.2, 0.4] }])
    // Saber's half: no toughness.
    expect(joint[1]!.parts).toEqual([{ shape: 'aoe', scaling: 6, hit: 0 }])
    expect(scalingsOf(t.dealt, 'gil', 'UNIQUE')).toEqual([4, 4, 4])
    expect(scalingsOf(t.dealt, 'saber', 'UNIQUE')).toEqual([6, 6, 6])
  })

  it('energy: +10 for him (ERR), a fixed 120 for Saber (ERR does not scale it); +3 Interest for him; no Skill Point', () => {
    const t = setup({ energyRegen: 0.5, saberEnergyRegen: 0.5, start: { energy: 0, skillPoints: 0, techniques: false } })
    let joint: EngineEvents['actionUsed'] | undefined
    t.battle.timeline.bus.on('actionUsed', (a) => { if (a.action === 'joint_follow_up') joint = a })
    jointNow(t)
    expect(t.actions.length).toBe(9)
    // 8 Basic ATKs at 30 each, then the Joint ATK's 15.
    expect(t.energy()).toBeCloseTo(8 * 30 + 15, 9)
    // Saber: 216 from Blessing of the Lake at entry, then 120.
    expect(t.energy('saber')).toBeCloseTo(216 + 120, 9)
    expect(t.q('interest')).toBe(3)
    expect(joint!.skillPointsAfter).toBe(joint!.skillPointsBefore)
  })

  it('Saber\'s 120 overflows into her Blessing of the Lake store', () => {
    const t = setup()
    tallyTo(t, 7)
    t.setEnergy(300, 'saber')
    t.act('gil', 'basic')
    expect(t.energy('saber')).toBe(360)
    expect(t.sq('overflow_energy')).toBeCloseTo(60, 9)
  })

  it('Saber\'s 120 can complete her Mana Burst check (B1): +1 Skill Point', () => {
    const t = setup()
    tallyTo(t, 7)
    // 250 + 8 x 1 CR + 30 < 360 before; 370 after.
    t.setEnergy(250, 'saber')
    expect(t.sq('mana_burst')).toBe(true)
    t.battle.spendSkillPoints(3)
    const sp = t.battle.skillPoints
    t.act('gil', 'basic')
    // +1 for his Basic ATK, +1 for Mana Burst.
    expect(t.battle.skillPoints).toBe(sp + 2)
    expect(t.sq('mana_burst')).toBe(false)
  })

  it('her next Ultimate deals x2 (its hits only, not its Break DMG), once; a second Joint ATK before it does not stack', () => {
    const t = setup()
    t.setEnergy(360, 'saber')
    t.act('saber', 'ultimate')
    const plain = t.dealt.filter((d) => d.attacker === 'saber' && d.ability === 'ULT').reduce((s, d) => s + d.damage, 0)
    t.dealt.length = 0
    jointNow(t)
    expect(t.sq('gilgamesh_ult_factor')).toBe(true)
    jointNow(t)
    expect(t.actions.filter((a) => a.includes('joint')).length).toBe(2)
    // Her Basic ATK (enhanced after her Ultimate) is not boosted.
    t.dealt.length = 0
    t.act('saber', 'basic')
    const basic = t.dealt.filter((d) => d.attacker === 'saber' && d.ability === 'BASIC').reduce((s, d) => s + d.damage, 0)
    expect(basic).toBeCloseTo(1000 * 1.5 * 3, 6)
    t.setEnergy(360, 'saber')
    t.dealt.length = 0
    t.act('saber', 'ultimate')
    const boosted = t.dealt.filter((d) => d.attacker === 'saber' && d.ability === 'ULT').reduce((s, d) => s + d.damage, 0)
    expect(boosted).toBeCloseTo(2 * plain, 6)
    const factor = t.forSaber.filter((x) => x.ability === 'ULT').at(-1)!.buffs.find((b) => b.stat === 'FINAL_DMG_MULTIPLY')
    expect(factor).toMatchObject({ value: 1, target: 'team', exceptAbilityKinds: ['BREAK', 'SUPER_BREAK', 'DOT', 'EXTRA'], exceptElation: true })
    // Not on her Joint ATK half or her Basic ATK while she held it.
    expect(t.forSaber.filter((x) => x.ability !== 'ULT').every((x) => x.buffs.length === 0)).toBe(true)
    expect(t.sq('gilgamesh_ult_factor')).toBe(false)
    t.act('saber', 'basic')
    t.setEnergy(360, 'saber')
    t.dealt.length = 0
    t.act('saber', 'ultimate')
    const after = t.dealt.filter((d) => d.attacker === 'saber' && d.ability === 'ULT').reduce((s, d) => s + d.damage, 0)
    expect(after).toBeCloseTo(plain, 6)
  })

  it('the factor is not on Saber\'s other attacks or on anyone else\'s Ultimate', () => {
    const t = setup()
    jointNow(t)
    expect(t.buff(/Saber Ultimate/, t.mate('saber').injectedBuffs)).toBeUndefined()
    expect(t.buff(/Saber Ultimate/, t.mate('ally').injectedBuffs)).toBeUndefined()
  })

  it('blocked while either is downed, Imprisoned or departed; tried again after the next attack of any unit (enemies included)', () => {
    const t = setup()
    tallyTo(t, 7)
    t.battle.setDeparted('gil', true)
    t.act('saber', 'basic')
    expect(t.q('attack_tally')).toBe(8)
    t.act('saber', 'basic')
    expect(t.actions.filter((a) => a.includes('joint'))).toEqual([])
    t.battle.setDeparted('gil', false)
    ;(t.battle as unknown as { imprisonedAllies: Set<string> }).imprisonedAllies.add('saber')
    t.act('ally', 'basic')
    expect(t.actions.filter((a) => a.includes('joint'))).toEqual([])
    ;(t.battle as unknown as { imprisonedAllies: Set<string> }).imprisonedAllies.delete('saber')
    // An action without an attack does not try it.
    t.act('ally', 'skill')
    expect(t.actions.filter((a) => a.includes('joint'))).toEqual([])
    t.battle.timeline.bus.emit('enemyAttackDone', { enemy: t.battle.primary, attack: 'x' })
    expect(t.actions.at(-1)).toBe('gil:joint_follow_up')
    expect(t.q('attack_tally')).toBe(0)
  })

  it('a downed Saber blocks it (his attacks still count: the config has no check on her there)', () => {
    const t = setup()
    tallyTo(t, 7)
    t.battle.party.takeDamage('saber', 10_000_000, 'test')
    expect(t.battle.party.get('saber').downed).toBe(true)
    t.act('gil', 'basic')
    expect(t.q('attack_tally')).toBe(8)
    t.act('ally', 'basic')
    expect(t.actions.filter((a) => a.includes('joint'))).toEqual([])
  })
})

describe('Gilgamesh: pricing switches', () => {
  it('as the attacker: B3, King\'s Acknowledgement, King\'s Burden, Hero\'s Hauteur live; E6 off below E6', () => {
    const t = setup()
    expect(t.cond()).toEqual({
      herosHauteurStacks: 0, interestSpdStacks: 0, kingsAcknowledgement: false, kingsBurden: false, a6TeamBuff: true, e6ResPen: false, goldenRuleStacks: 0,
    })
  })

  it('as a teammate: B3 while he stands; King\'s Acknowledgement only at E1 while he holds it; E6 RES PEN at E6', () => {
    const t = setup({ eidolon: 1 })
    expect(t.mate('saber').characterConditionals).toEqual({ a6TeamBuff: true, kingsAcknowledgement: false, e6ResPen: false })
    t.allyBasics(10)
    t.act('gil', 'skill')
    expect(t.mate('saber').characterConditionals).toEqual({ a6TeamBuff: true, kingsAcknowledgement: true, e6ResPen: false })
    const e0 = setup()
    e0.allyBasics(10)
    e0.act('gil', 'skill')
    expect(e0.mate('saber').characterConditionals).toMatchObject({ kingsAcknowledgement: false })
    t.battle.party.takeDamage('gil', 10_000_000, 'test')
    expect(t.mate('saber').characterConditionals).toEqual({ a6TeamBuff: false, kingsAcknowledgement: false, e6ResPen: false })
  })

  it('E4: Energy Regeneration Rate +20% on the party (his Basic ATK gives 24)', () => {
    const t = setup({ eidolon: 4 })
    t.act('gil', 'basic')
    expect(t.energy()).toBeCloseTo(24, 9)
  })
})

describe('Gilgamesh: levels below the maximum (invented levels)', () => {
  it('Talent Lv1: Joint ATK 200% / 300%, Saber\'s factor x1.2, King\'s Burden 20% (injected -20%)', () => {
    const t = setup({ levels: levelsWith((l) => { l.abilities.talent = 1 }) })
    t.act('ally', 'ultimate')
    expect(t.buff(/King's Burden/, t.own().injectedBuffs)).toMatchObject({ stat: 'DMG_PERCENT', abilityKind: 'ULT' })
    expect(t.buff(/King's Burden/, t.own().injectedBuffs)!.value).toBeCloseTo(-0.2, 9)
    jointNow(t)
    expect(t.resolved.slice(-2).map((a) => a.parts[0]!.scaling)).toEqual([2, 3])
    t.setEnergy(360, 'saber')
    t.act('saber', 'ultimate')
    const ult = t.forSaber.filter((x) => x.ability === 'ULT').at(-1)!
    expect(ult.buffs.find((b) => b.stat === 'FINAL_DMG_MULTIPLY')!.value).toBeCloseTo(0.2, 9)
  })

  it('Skill Lv1: 140% / 70%, DEF ignore 15% (injected -15%); Basic Lv1 50%; Ultimate Lv1 200% + 10 x 50%', () => {
    const t = setup({ levels: levelsWith((l) => { l.abilities.skill = 1; l.abilities.basic = 1; l.abilities.ult = 1 }) })
    t.act('gil', 'basic')
    expect(t.resolved.at(-1)!.parts[0]!.scaling).toBeCloseTo(0.5, 9)
    t.allyBasics(10)
    t.act('gil', 'skill')
    expect(t.resolved.at(-1)!.parts[0]).toMatchObject({ scaling: 1.4, adjacent: 0.7 })
    expect(t.buff(/Acknowledgement/, t.own().injectedBuffs)!.value).toBeCloseTo(-0.15, 9)
    t.setEnergy(360)
    t.act('gil', 'ultimate')
    expect(t.resolved.at(-1)!.parts.map((p) => p.scaling)).toEqual([2, 0.5])
  })

  it('locked major traces: no B1 energy / Interest, no Hero\'s Hauteur layers, B3 off for everyone', () => {
    const t = setup({ levels: levelsWith((l) => { l.majorTraces = [false, false, false] }) })
    t.act('ally', 'ultimate')
    expect(t.energy()).toBe(0)
    expect(t.q('interest')).toBe(0)
    t.allyBasics(3)
    expect(t.cond()).toMatchObject({ herosHauteurStacks: 0, a6TeamBuff: false })
    expect(t.mate('saber').characterConditionals).toMatchObject({ a6TeamBuff: false })
  })
})

describe('Gilgamesh: Technique and E2 at battle entry', () => {
  it('techniques on: 200% ATK to all enemies (no toughness) at wave 1, +3 Interest, and it counts for the tally (READING GG-T)', () => {
    const t = setup({ techniques: true, start_: false, cycles: 1 })
    const first: EngineEvents['damageDealt'][] = []
    let tallyAtFirstTurn: number | boolean | undefined
    let interestAtFirstTurn: number | boolean | undefined
    t.battle.timeline.bus.on('turnStart', () => {
      if (tallyAtFirstTurn !== undefined) return
      first.push(...t.dealt)
      tallyAtFirstTurn = t.q('attack_tally')
      interestAtFirstTurn = t.q('interest')
    })
    t.battle.run()
    const technique = first.filter((d) => d.attacker === 'gil')
    expect(technique.map((d) => [d.ability, d.scaling])).toEqual([['BASIC', 2], ['BASIC', 2], ['BASIC', 2]])
    expect(t.resolved[0]!.parts).toEqual([{ shape: 'aoe', scaling: 2, hit: 0, toughness: 0 }])
    expect(tallyAtFirstTurn).toBe(1)
    expect(interestAtFirstTurn).toBe(3)
  })

  it('E2: +5 Interest when entering combat', () => {
    expect(setup({ eidolon: 2 }).q('interest')).toBe(5)
    expect(setup({ eidolon: 1 }).q('interest')).toBe(0)
  })
})

describe('Gilgamesh and Saber: a real stage (MoC 1036 node 1)', () => {
  it('the Joint ATK due when the attack that reached 8 cleared the wave waits for the next wave\'s enemies (InsertCheckSelf)', () => {
    const stage = loadStage('moc-1036-12-node1')
    const requests: DamageRequest[] = []
    const per100 = { value: 1 }
    const battle = new Battle({
      members: [gil({}), saberMember({}), allyMember(120)],
      policy,
      profile,
      enemyCount: stageEnemyCount(stage),
      weaknesses: 'all',
      cycles: 30,
      start: { energy: 0, skillPoints: 3, techniques: false },
      kernel: makeKernel(requests, per100),
      stage: stageBattleSetup({ stage, targeting: 'highest-hp', bigHelp: false }),
    })
    const inst = battle.member('gil').instance
    const q = (name: string) => inst.quantities![name]!()
    const log: string[] = []
    battle.timeline.bus.on('waveStarted', ({ wave }) => {
      log.push(`wave ${wave}`)
      per100.value = 1
    })
    battle.timeline.bus.on('actionStarted', (a) => {
      if (a.action === 'joint_follow_up') log.push(`joint vs ${battle.enemies.ids.length}, held ${String(q('joint_held'))}`)
    })
    while ((q('attack_tally') as number) < 7) inst.actions.basic!.use()
    battle.party.setEnergy('gil', 360)
    per100.value = 1e12
    inst.actions.ultimate!.use()
    // No Joint ATK in the empty field: wave 2 first, then the Joint ATK on its enemies.
    expect(log).toEqual(['wave 2', `joint vs ${stage.waves[1]!.enemies.length}, held false`])
    expect(q('joint_held')).toBe(false)
    expect(q('attack_tally')).toBe(0)
  })

  it('runs a whole stage with both kits: the tally never passes 8 and every Joint ATK meets standing enemies', () => {
    const stage = loadStage('moc-1036-12-node1')
    const rules: Rule[] = [
      { unit: 'gil', use: 'ultimate', when: [] },
      { unit: 'saber', use: 'ultimate', when: [] },
      ...policy,
    ]
    const battle = new Battle({
      members: [gil({}), saberMember({}), allyMember(120)],
      policy: rules,
      profile,
      enemyCount: stageEnemyCount(stage),
      weaknesses: 'all',
      cycles: 30,
      start: { energy: 0.5, skillPoints: 3, techniques: true },
      kernel: makeKernel([], { value: 300_000 }),
      stage: stageBattleSetup({ stage, targeting: 'highest-hp', bigHelp: false }),
    })
    const inst = battle.member('gil').instance
    let maxTally = 0
    const standing: number[] = []
    battle.timeline.bus.on('attackResolved', () => { maxTally = Math.max(maxTally, inst.quantities!.attack_tally!() as number) })
    battle.timeline.bus.on('actionStarted', ({ action }) => { if (action === 'joint_follow_up') standing.push(battle.enemies.ids.length) })
    const r = battle.run()
    expect(r.stage?.cleared).toBe(true)
    expect(maxTally).toBeLessThanOrEqual(8)
    expect(standing.length).toBeGreaterThan(0)
    expect(standing.every((n) => n > 0)).toBe(true)
  })
})

describe('Gilgamesh: edge rules (mutation-check gaps)', () => {
  const imprison = (t: T, unit: string, on: boolean) => {
    const set = (t.battle as unknown as { imprisonedAllies: Set<string> }).imprisonedAllies
    if (on) set.add(unit)
    else set.delete(unit)
  }

  it('an ally\'s follow-up attack gives no Interest (only Basic ATK and Skill do)', () => {
    const t = setup()
    t.battle.performAction('ally', 'fua', 'followUp', () => {
      t.battle.attack({ attacker: 'ally', ability: 'FUA', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    })
    expect(t.q('interest')).toBe(0)
  })

  it('one action counts once per attacker for the tally, however many attack calls it makes', () => {
    const t = setup()
    const hit = (attacker: string) => t.battle.attack({ attacker, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    t.battle.performAction('gil', 'x', 'basic', () => { hit('gil'); hit('gil'); hit('saber') })
    expect(t.q('attack_tally')).toBe(2)
  })

  it('an attack that is only Additional DMG is no attack: no tally, and it does not retry a held Joint ATK', () => {
    const t = setup()
    const extra = () => t.battle.attack({ attacker: 'gil', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, additional: true }] })
    t.battle.performAction('ally', 'x', 'skill', extra)
    expect(t.q('attack_tally')).toBe(0)
    tallyTo(t, 7)
    imprison(t, 'saber', true)
    gilAttack(t)
    expect(t.q('attack_tally')).toBe(8)
    imprison(t, 'saber', false)
    t.battle.performAction('ally', 'x', 'skill', extra)
    expect(t.actions.filter((a) => a.includes('joint'))).toEqual([])
  })

  it('Hero\'s Hauteur gains as many layers as the Interest gained at once (B1\'s +2 for an ally\'s Ultimate)', () => {
    const t = setup()
    t.act('ally', 'ultimate')
    expect(t.q('interest')).toBe(2)
    expect(t.cond().herosHauteurStacks).toBe(2)
  })

  it('a memosprite\'s Ultimate-kind action gives no B1 Interest or energy (another character\'s Ultimate only)', () => {
    const t = setup()
    t.battle.addMemosprite({ id: 'ally.sprite', owner: 'ally', name: 'test_sprite', maxHp: 1000, baseAggro: 1, takeTurn: () => {} })
    t.battle.performAction('ally.sprite', 'x', 'ultimate', () => {})
    expect(t.q('interest')).toBe(0)
    expect(t.energy()).toBe(0)
  })

  it('a held Joint ATK is tried again after a Technique attack', () => {
    const t = setup()
    tallyTo(t, 7)
    imprison(t, 'saber', true)
    gilAttack(t)
    expect(t.q('attack_tally')).toBe(8)
    imprison(t, 'saber', false)
    t.battle.timeline.bus.emit('techniqueAttack', { attacker: 'ally', wave: 1, at: 0 })
    expect(t.actions.at(-1)).toBe('gil:joint_follow_up')
    expect(t.q('attack_tally')).toBe(0)
  })
})
