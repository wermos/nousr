import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import { CERYDRA_ADDITIONAL_HIT, CERYDRA_MERIT, CERYDRA_VICI_SPD, Cerydra } from './cerydra'
import type { Kit } from './kit'
import { Phainon } from './phainon'

/**
 * Cerydra (1412) against a fake kernel. The numbers are the in-game text's (`docs/kit-text/1412.txt`): every kernel hit is 1,000 per
 * 100% of the multiple, her ATK is 3,000, so a part's damage is 1,000 x its multiple and the holder's ATK value is 3,000.
 */

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const ATK = 3000
const PER = 1000

/** A holder: Basic ATK (single), Skill (blast, 1 SP), a Skill that hits nothing (like Soulscorch Edict), an ally-aimed Skill that hits, an Ultimate (AoE). */
const Holder: Kit = {
  characterId: 'holder',
  path: 'Destruction',
  element: 'Physical',
  maxEnergy: 100,
  create: (battle, self) => {
    const me = self.key
    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () => battle.performAction(me, 'basic', 'basic', () => battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              battle.attack({ attacker: me, ability: 'SKILL', parts: [{ shape: 'blast', scaling: 1, adjacent: 0.5, hit: 0 }] })
            }),
        },
        edict: { kind: 'skill', canUse: () => true, use: () => battle.performAction(me, 'edict', 'skill', () => {}) },
        aimed: {
          kind: 'skill',
          canUse: () => true,
          use: (target) =>
            battle.performAction(me, 'aimed', 'skill', () => {
              battle.targetAlly(me, target!)
              battle.attack({ attacker: me, ability: 'SKILL', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => true,
          use: () => battle.performAction(me, 'ultimate', 'ultimate', () => battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] })),
        },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

function makeKernel(requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: PER, scaling: 1 }]
      return fakeResult(
        {
          BASIC: hit,
          SKILL: hit,
          ULT: hit,
          FUA: hit,
          BREAK: [{ damage: 0 }],
          ...(request.extraHits && { EXTRA: request.extraHits.map((h) => ({ damage: PER * h.multiple, scaling: h.multiple })) }),
        },
        { ...ZERO_STATS, ATK, HP: 10_000 },
      )
    },
  }
}

interface Options {
  eidolon?: number
  enemies?: number
  sp?: number
  levels?: (table: ReturnType<typeof loadLevelTable> & object, eidolon: number) => LevelView
  members?: (cer: MemberSetup) => MemberSetup[]
  techniques?: boolean
  policy?: Rule[]
  cycles?: number
}

const cerydra = (eidolon: number, levels?: LevelView, energyRegen = 0): MemberSetup => ({
  key: 'cer',
  kit: Cerydra,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 10_000, def: 1000, baseSpd: 100, energyRegen },
  kernel: { unit: { characterId: '1412', lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
  ...(levels && { levels }),
})
const holder = (key: string, baseSpd = 120): MemberSetup => ({
  key,
  kit: Holder,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 10_000, def: 1000, baseSpd, energyRegen: 0 },
  kernel: { unit: { characterId: key, lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

function setup(options: Options = {}) {
  const e = options.eidolon ?? 0
  const table = loadLevelTable('1412', 0)!
  const levels = options.levels ? options.levels(table, e) : undefined
  const cer = cerydra(e, levels)
  const members = options.members ? options.members(cer) : [holder('dps'), cer, holder('other', 90)]
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members,
    policy: options.policy ?? members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
    profile,
    enemyCount: options.enemies ?? 3,
    weaknesses: 'all',
    cycles: options.cycles ?? 2,
    start: { energy: 0, skillPoints: options.sp ?? 4, techniques: options.techniques ?? false },
    kernel: makeKernel(requests),
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const q = (name: string) => battle.member('cer').instance.quantities![name]!()
  const use = (who: string, action: string, target?: string) => battle.member(who).instance.actions[action]!.use(target)
  /** The newest request with `who` (a character id) attacking. */
  const last = (who: string) => requests.filter((r) => r.attacker.characterId === who).at(-1)!
  /** Cerydra's conditionals in the newest request of `who`. */
  const given = (who: string) => last(who).teammates.find((t) => t.characterId === '1412')!.characterConditionals!
  const extra = () => dealt.filter((d) => d.attacker === 'cer' && d.ability === 'EXTRA')
  const sum = (list: EngineEvents['damageDealt'][]) => list.reduce((s, d) => s + d.damage, 0)
  return { battle, requests, dealt, actions, q, use, last, given, extra, sum, energy: (u: string) => battle.party.get(u).energy }
}
type Setup = ReturnType<typeof setup>

/** Charge up to `n` on 'dps': her Skill, then the holder's Basic ATKs. */
function chargeTo(t: Setup, n: number) {
  t.use('cer', 'skill', 'dps')
  while ((t.q('charge') as number) < n) t.use('dps', 'basic')
}

describe('her own abilities', () => {
  it('Basic ATK: +1 SP, +20 energy, 100% ATK (110% at E3) single, toughness 30', () => {
    for (const [e, mult] of [[0, 1.0], [3, 1.1]] as const) {
      const t = setup({ eidolon: e })
      const sp = t.battle.skillPoints
      t.use('cer', 'basic')
      expect(t.battle.skillPoints).toBe(sp + 1)
      expect(t.energy('cer')).toBe(20)
      const basic = t.dealt.filter((d) => d.ability === 'BASIC')
      expect(basic).toHaveLength(1)
      expect(basic[0]!.damage).toBeCloseTo(PER * mult, 9)
    }
  })

  it('Ultimate: 130 energy, then +5; +2 Charge; 240% (259.2% at E5, +240% at E4) to every enemy; toughness 60 each', () => {
    for (const [e, mult] of [[0, 2.4], [4, 4.8], [5, 2.592 + 2.4], [6, 2.592 + 2.4]] as const) {
      for (const enemies of [1, 3, 5]) {
        const t = setup({ eidolon: e, enemies })
        t.battle.party.setEnergy('cer', 130)
        const toughness = t.battle.enemies.ids.map((id) => t.battle.enemies.toughness(id))
        t.use('cer', 'ultimate')
        expect(t.energy('cer')).toBe(5)
        expect(t.q('charge')).toBe(2)
        const ult = t.dealt.filter((d) => d.ability === 'ULT')
        expect(ult).toHaveLength(enemies)
        for (const d of ult) expect(d.damage).toBeCloseTo(PER * mult, 9)
        t.battle.enemies.ids.forEach((id, i) => expect(toughness[i]! - t.battle.enemies.toughness(id)).toBeCloseTo(60, 9))
        expect(t.last('1412').attacker.characterConditionals!.e4UltDmg).toBe(e >= 4)
      }
    }
  })

  it('Skill: -1 SP, +30 energy, Merit + 1 Charge, Vici SPD +20 for 3 turns on her and the target, E1 +2 fixed energy to the target', () => {
    for (const e of [0, 1]) {
      const t = setup({ eidolon: e })
      t.use('cer', 'skill', 'dps')
      expect(t.battle.skillPoints).toBe(3)
      expect(t.energy('cer')).toBe(30)
      expect(t.energy('dps')).toBe(e >= 1 ? 2 : 0)
      expect(t.q('charge')).toBe(1)
      expect(t.q('merit_dps')).toBe(true)
      expect(t.q('merit_other')).toBe(false)
      expect(t.battle.timeline.modifiers.has('dps', CERYDRA_MERIT)).toBe(true)
      for (const unit of ['cer', 'dps']) {
        const spd = t.battle.timeline.modifiers.get(unit, CERYDRA_VICI_SPD)!
        expect(spd.spdFlat).toBe(20)
        expect(spd.turnsLeft).toBe(3)
      }
      expect(t.battle.timeline.modifiers.has('other', CERYDRA_VICI_SPD)).toBe(false)
    }
  })

  it('refuses a Skill on herself, on nobody, on a non-member', () => {
    const t = setup()
    expect(() => t.use('cer', 'skill', 'cer')).toThrow(/herself/)
    expect(() => t.use('cer', 'skill')).toThrow(/needs a target/)
    expect(() => t.use('cer', 'skill', 'nobody')).toThrow(/not an ally/)
  })
})

describe('Charge, Merit and Peerage', () => {
  it('the holder\'s Basic ATK and Skill give 1 Charge each and 5 energy to her (Vici); its Ultimate does not, other allies\' actions do not', () => {
    const t = setup()
    t.use('cer', 'skill', 'dps')
    t.use('dps', 'basic')
    expect(t.q('charge')).toBe(2)
    expect(t.energy('cer')).toBe(35)
    t.use('dps', 'skill')
    expect(t.q('charge')).toBe(3)
    expect(t.energy('cer')).toBe(40)
    t.use('other', 'basic')
    t.use('other', 'skill')
    expect(t.q('charge')).toBe(3)
    expect(t.energy('cer')).toBe(40)
  })

  it('Vici\'s 5 energy is scaled by her Energy Regeneration Rate (`AddValue`; framework review CE #17), E1\'s 2 to the holder is not', () => {
    const t = setup({ eidolon: 1, members: () => [holder('dps'), cerydra(1, undefined, 0.194), holder('other', 90)] })
    t.use('cer', 'skill', 'dps')
    // Her Skill: 30 x 1.194; the holder's E1 +2 is fixed (FixedAddValue), its own Skill... the holder kit gains nothing itself.
    expect(t.energy('cer')).toBeCloseTo(30 * 1.194, 9)
    expect(t.energy('dps')).toBe(2)
    t.use('dps', 'basic')
    expect(t.energy('cer')).toBeCloseTo(35 * 1.194, 9)
  })

  it('Vidi: the holder\'s first Ultimate gives 1 Charge, once per battle', () => {
    const t = setup()
    t.use('cer', 'skill', 'dps')
    t.use('dps', 'ultimate')
    expect(t.q('charge')).toBe(2)
    t.use('dps', 'ultimate')
    expect(t.q('charge')).toBe(2)
  })

  it('6 Charge from the holder\'s action: Peerage after that action (its own price without), from her Skill: at once', () => {
    const t = setup()
    chargeTo(t, 5)
    expect(t.q('peerage')).toBe(false)
    t.use('dps', 'basic')
    expect(t.given('dps').peerage).toBe(false)
    expect(t.q('charge')).toBe(6)
    expect(t.q('peerage')).toBe(true)
    expect(t.q('charge_to_peerage')).toBe(0)

    const u = setup()
    u.use('cer', 'skill', 'dps')
    for (let i = 0; i < 4; i++) u.use('dps', 'basic')
    expect(u.q('charge')).toBe(5)
    u.use('cer', 'skill', 'dps')
    expect(u.q('charge')).toBe(6)
    expect(u.q('peerage')).toBe(true)
  })

  it('Charge is capped at 8', () => {
    const t = setup()
    chargeTo(t, 6)
    for (let i = 0; i < 5; i++) t.use('dps', 'basic')
    expect(t.q('charge')).toBe(8)
  })

  it('a new target resets Charge to 0 (then +1) and ends the old holder\'s Merit and Peerage', () => {
    const t = setup()
    chargeTo(t, 7)
    t.use('cer', 'skill', 'other')
    expect(t.q('charge')).toBe(1)
    expect(t.q('peerage')).toBe(false)
    expect(t.q('merit_dps')).toBe(false)
    expect(t.battle.timeline.modifiers.has('dps', CERYDRA_MERIT)).toBe(false)
    t.use('dps', 'basic')
    expect(t.given('dps')).toMatchObject({ militaryMerit: false, peerage: false, teammateATKValue: 0 })
  })

  it('the Ultimate with no holder gives Merit to the first member BEFORE its own damage (E2 / E6 already on); with a holder it keeps it', () => {
    // Skill03_Phase02: AddModifier Merit before DamageByAttackProperty (framework review CE #5).
    for (const e of [2, 6]) {
      const t = setup({ eidolon: e, members: (c) => [holder('first'), c, holder('second')] })
      t.battle.party.setEnergy('cer', 130)
      const before = t.requests.length
      t.use('cer', 'ultimate')
      const own = t.requests.slice(before).filter((r) => r.attacker.characterId === '1412')
      expect(own.length).toBeGreaterThan(0)
      for (const r of own) expect(r.attacker.characterConditionals![e === 2 ? 'e2DmgBoost' : 'e6Buffs'], `E${e}`).toBe(true)
      expect(t.q('merit_first')).toBe(true)
      expect(t.q('merit_second')).toBe(false)
      expect(t.q('charge')).toBe(2)
    }
    // A downed first member is skipped (LightTeamLeftWithoutServant reads the team on the field).
    const d = setup({ members: (c) => [holder('first'), holder('second'), c] })
    d.battle.party.knockDown('first')
    d.battle.party.setEnergy('cer', 130)
    d.use('cer', 'ultimate')
    expect(d.q('merit_second')).toBe(true)

    const u = setup()
    u.use('cer', 'skill', 'other')
    u.battle.party.setEnergy('cer', 130)
    u.use('cer', 'ultimate')
    expect(u.q('merit_other')).toBe(true)
    expect(u.q('merit_dps')).toBe(false)
    expect(u.q('charge')).toBe(3)
  })

  it('the Ultimate with no holder while she is the first member: she would hold Merit herself, not modelled, the run stops (CE #6)', () => {
    const t = setup({ members: (c) => [c, holder('first'), holder('second')] })
    t.battle.party.setEnergy('cer', 130)
    expect(() => t.use('cer', 'ultimate')).toThrow(/first member of the team, cer herself.*not modelled/)
    // With a holder already there, nothing to give: no error.
    const u = setup({ members: (c) => [c, holder('first'), holder('second')] })
    u.use('cer', 'skill', 'second')
    u.battle.party.setEnergy('cer', 130)
    u.use('cer', 'ultimate')
    expect(u.q('merit_second')).toBe(true)
  })

  it('the holder or Cerydra downed ends Merit and resets Charge', () => {
    for (const who of ['dps', 'cer']) {
      const t = setup()
      chargeTo(t, 4)
      t.battle.party.knockDown(who)
      expect(t.q('has_merit_holder')).toBe(false)
      expect(t.q('charge')).toBe(0)
    }
  })
})

describe('Coup de Main', () => {
  it('the holder\'s Skill on enemies in Peerage is used again at once, one SP for both, no Charge; then 6 Charge go and Peerage ends', () => {
    const t = setup({ enemies: 3 })
    chargeTo(t, 7)
    const sp = t.battle.skillPoints
    const energy = t.energy('cer')
    const before = t.actions.length
    t.use('dps', 'skill')
    // By serial: the copy's actionUsed is emitted inside the original's (her listener), so it is logged first here.
    const skills = t.actions.slice(before).filter((a) => a.actor === 'dps' && a.action === 'skill').sort((a, b) => a.serial - b.serial)
    expect(skills).toHaveLength(2)
    expect(t.battle.skillPoints).toBe(sp - 1)
    expect(skills[1]!.skillPointsBefore).toBe(sp - 1)
    expect(skills[1]!.skillPointsAfter).toBe(sp - 1)
    expect(t.q('charge')).toBe(1)
    expect(t.q('peerage')).toBe(false)
    expect(t.q('merit_dps')).toBe(true)
    // Vici's 5 energy after each of the two.
    expect(t.energy('cer')).toBe(energy + 10)
    // Both Skills priced with Peerage: 2 x (100% + 2 x 50%) at 1,000.
    const skillDmg = t.sum(t.dealt.filter((d) => d.ability === 'SKILL'))
    expect(skillDmg).toBeCloseTo(2 * PER * 2, 9)
    expect(t.given('dps').peerage).toBe(true)
  })

  it('with 1 SP left the copy still comes (the original pays, the copy is free)', () => {
    const t = setup({ sp: 5 })
    chargeTo(t, 6)
    while (t.battle.skillPoints > 1) t.battle.spendSkillPoints(1)
    t.use('dps', 'skill')
    expect(t.actions.filter((a) => a.actor === 'dps' && a.action === 'skill')).toHaveLength(2)
    expect(t.battle.skillPoints).toBe(0)
  })

  it('a Skill that hits no enemy (Soulscorch Edict) does not trigger it and gains Charge', () => {
    const t = setup()
    chargeTo(t, 6)
    t.use('dps', 'edict')
    expect(t.actions.filter((a) => a.action === 'edict')).toHaveLength(1)
    expect(t.q('peerage')).toBe(true)
    expect(t.q('charge')).toBe(7)
  })

  it('a Basic ATK in Peerage gains Charge and triggers nothing', () => {
    const t = setup()
    chargeTo(t, 6)
    t.use('dps', 'basic')
    expect(t.q('charge')).toBe(7)
    expect(t.q('peerage')).toBe(true)
    expect(t.actions.filter((a) => a.actor === 'dps' && a.action === 'basic').at(-1)).toBeDefined()
  })

  it('a Skill aimed at an ally that hits enemies stops the run (not modelled)', () => {
    const t = setup()
    chargeTo(t, 6)
    expect(() => t.use('dps', 'aimed', 'other')).toThrow(/aimed at an ally/)
  })
})

describe('the Merit Additional DMG', () => {
  it('after each holder attack: 60% of her ATK (66% at E5, +300% at E6), on her stats, to an enemy it hit', () => {
    for (const [e, mult] of [[0, 0.6], [5, 0.66], [6, 0.66 + 3]] as const) {
      const t = setup({ eidolon: e, enemies: 1 })
      t.use('cer', 'skill', 'dps')
      expect(t.extra()).toHaveLength(0)
      t.use('dps', 'basic')
      const extra = t.extra()
      expect(extra).toHaveLength(1)
      expect(extra[0]!.damage).toBeCloseTo(PER * mult, 9)
      // Priced as her own request with her extra hit at multiple 1.
      const request = t.last('1412')
      expect(request.extraHits).toEqual([{ id: CERYDRA_ADDITIONAL_HIT, damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 }])
      expect(t.q('additional_left')).toBe(19)
    }
  })

  it('goes to one random enemy among those hit: a blast on 3 of 5 enemies spreads 1/3 to each, an AoE 1/5', () => {
    const t = setup({ enemies: 5 })
    t.use('cer', 'skill', 'dps')
    t.use('dps', 'skill')
    let extra = t.extra()
    expect(extra.map((d) => d.enemy).sort()).toEqual([...t.battle.adjacentEnemies(t.battle.primary), t.battle.primary].sort())
    for (const d of extra) {
      expect(d.damage).toBeCloseTo((PER * 0.6) / 3, 9)
      expect(d.chance).toBeCloseTo(1 / 3, 9)
    }
    const before = extra.length
    t.use('dps', 'ultimate')
    extra = t.extra().slice(before)
    expect(extra).toHaveLength(5)
    expect(t.sum(extra)).toBeCloseTo(PER * 0.6, 9)
  })

  it('counts down from 20 (no more at 0, none for other allies or her own attacks); her Ultimate resets it to 20', () => {
    const t = setup({ enemies: 1 })
    t.use('cer', 'skill', 'dps')
    for (let i = 0; i < 25; i++) t.use('dps', 'basic')
    expect(t.extra()).toHaveLength(20)
    expect(t.q('additional_left')).toBe(0)
    t.use('other', 'basic')
    t.use('cer', 'basic')
    expect(t.extra()).toHaveLength(20)
    t.battle.party.setEnergy('cer', 130)
    t.use('cer', 'ultimate')
    expect(t.q('additional_left')).toBe(20)
    t.use('dps', 'basic')
    expect(t.extra()).toHaveLength(21)
  })

  it('after an action that hit nothing, none; Coup de Main\'s copy gets its own', () => {
    const t = setup({ enemies: 1 })
    chargeTo(t, 6)
    const before = t.extra().length
    t.use('dps', 'edict')
    expect(t.extra()).toHaveLength(before)
    t.use('dps', 'skill')
    expect(t.extra()).toHaveLength(before + 2)
  })
})

describe('what the holder and the others are priced with', () => {
  it('holder: Merit, her live ATK as the value, SPD while Vici is on it, E1 / E2 / E6 by eidolon, Peerage only in Peerage', () => {
    for (const e of [0, 1, 2, 6]) {
      const t = setup({ eidolon: e })
      t.use('cer', 'skill', 'dps')
      t.use('dps', 'basic')
      expect(t.given('dps')).toEqual({
        militaryMerit: true,
        peerage: false,
        teammateATKValue: ATK,
        spdBuff: true,
        cyreneSpecialEffect: false,
        e1DefPen: e >= 1,
        e2DmgBoost: e >= 2,
        e6Buffs: e >= 6,
      })
      expect(t.last('dps').injectedBuffs ?? []).toEqual([])
    }
    const t = setup()
    chargeTo(t, 6)
    t.use('dps', 'basic')
    expect(t.given('dps').peerage).toBe(true)
  })

  it('others: every switch off, ATK value 0; a former holder still under Vici gets SPD +20 injected', () => {
    const t = setup()
    t.use('cer', 'skill', 'dps')
    t.use('other', 'basic')
    expect(t.given('other')).toEqual({
      militaryMerit: false, peerage: false, teammateATKValue: 0, spdBuff: false, cyreneSpecialEffect: false, e1DefPen: false, e2DmgBoost: false, e6Buffs: false,
    })
    expect(t.last('other').injectedBuffs ?? []).toEqual([])
    t.use('cer', 'skill', 'other')
    t.use('dps', 'basic')
    expect(t.given('dps')).toMatchObject({ militaryMerit: false, spdBuff: false })
    expect(t.last('dps').injectedBuffs).toEqual([{ stat: 'SPD', value: 20, target: 'team', label: 'Cerydra Vici SPD (former holder)' }])
  })

  it('others at E1 / E2 / E6: the eidolon switches stay off without Merit', () => {
    const t = setup({ eidolon: 6 })
    t.use('cer', 'skill', 'dps')
    t.use('other', 'basic')
    expect(t.given('other')).toMatchObject({ militaryMerit: false, e1DefPen: false, e2DmgBoost: false, e6Buffs: false })
  })

  it('her own: CRIT Rate (B2), ATK to CRIT DMG (B1), SPD while Vici is up, E2 / E6 only while a teammate holds Merit', () => {
    for (const e of [0, 2, 6]) {
      const t = setup({ eidolon: e })
      t.use('cer', 'basic')
      expect(t.last('1412').attacker.characterConditionals).toEqual({ spdBuff: false, crBuff: true, atkToCd: true, e2DmgBoost: false, e4UltDmg: e >= 4, e6Buffs: false })
      t.use('cer', 'skill', 'dps')
      t.use('cer', 'basic')
      expect(t.last('1412').attacker.characterConditionals).toEqual({ spdBuff: true, crBuff: true, atkToCd: true, e2DmgBoost: e >= 2, e4UltDmg: e >= 4, e6Buffs: e >= 6 })
    }
  })
})

describe('ability levels and traces (K15, K15a)', () => {
  const at = (abilities: Record<string, number>, majors = [true, true, true]) =>
    (table: NonNullable<ReturnType<typeof loadLevelTable>>, e: number) => {
      const full = maxLevels(table, e)
      return new LevelView(table, { ...full, abilities: { ...full.abilities, ...abilities }, majorTraces: majors }, e)
    }

  it('Basic ATK Lv5 90%, Ultimate Lv8 216% (E4 +240% unscaled), Talent Lv8 Additional DMG 52.5%', () => {
    const t = setup({ eidolon: 4, enemies: 1, levels: at({ basic: 5, ult: 8, talent: 8 }) })
    t.use('cer', 'basic')
    expect(t.dealt.at(-1)!.damage).toBeCloseTo(PER * 0.9, 9)
    t.battle.party.setEnergy('cer', 130)
    t.use('cer', 'ultimate')
    expect(t.dealt.at(-1)!.damage).toBeCloseTo(PER * (2.16 + 2.4), 9)
    t.use('cer', 'skill', 'dps')
    t.use('dps', 'basic')
    expect(t.extra().at(-1)!.damage).toBeCloseTo(PER * 0.525, 9)
  })

  it('Talent Lv8: the holder\'s ATK share 22.5% (injected -1.5% of her ATK); Skill Lv8 Peerage: CRIT DMG 63%, RES PEN 9.5% for Skill DMG', () => {
    const t = setup({ levels: at({ talent: 8, skill: 8 }) })
    chargeTo(t, 6)
    t.use('dps', 'basic')
    const buffs = t.last('dps').injectedBuffs!
    const value = (stat: string) => buffs.find((b) => b.stat === stat)!
    expect(value('ATK').value).toBeCloseTo(-0.015 * ATK, 9)
    expect(value('UNCONVERTIBLE_ATK').value).toBeCloseTo(-0.015 * ATK, 9)
    expect(value('CRIT_DMG')).toMatchObject({ damageType: 'SKILL', target: 'team' })
    expect(value('CRIT_DMG').value).toBeCloseTo(0.63 - 0.72, 9)
    expect(value('RES_PEN')).toMatchObject({ damageType: 'SKILL' })
    expect(value('RES_PEN').value).toBeCloseTo(0.095 - 0.1, 9)
  })

  it('B1 off: no ATK to CRIT DMG; B2 off: no CRIT Rate and no Vidi Charge; B3 off: no SPD and no 5 energy', () => {
    const t = setup({ levels: at({}, [false, false, false]) })
    t.use('cer', 'skill', 'dps')
    expect(t.battle.timeline.modifiers.has('cer', CERYDRA_VICI_SPD)).toBe(false)
    expect(t.battle.timeline.modifiers.has('dps', CERYDRA_VICI_SPD)).toBe(false)
    t.use('dps', 'basic')
    expect(t.energy('cer')).toBe(30)
    t.use('dps', 'ultimate')
    expect(t.q('charge')).toBe(2)
    t.use('cer', 'basic')
    expect(t.last('1412').attacker.characterConditionals).toMatchObject({ crBuff: false, atkToCd: false, spdBuff: false })
    expect(t.given('dps').spdBuff).toBe(false)
  })
})

describe('Technique', () => {
  it('a free Skill on the first other member at battle entry (inserted action, no SP), Charge 1; nothing with techniques off', () => {
    for (const techniques of [true, false]) {
      const t = setup({ techniques, members: (c) => [c, holder('lead'), holder('second')], cycles: 1, sp: 3 })
      let seen: { charge: unknown, merit: unknown, sp: number } | undefined
      t.battle.timeline.bus.on('turnStart', () => {
        seen ??= { charge: t.q('charge'), merit: t.q('merit_lead'), sp: t.battle.skillPoints }
      })
      t.battle.run()
      if (techniques) {
        expect(seen).toEqual({ charge: 1, merit: true, sp: 3 })
        expect(t.actions[0]).toMatchObject({ actor: 'cer', action: 'skill', at: 0, skillPointsBefore: 3, skillPointsAfter: 3 })
      } else {
        expect(seen).toEqual({ charge: 0, merit: false, sp: 3 })
      }
    }
  })
})

describe('with Phainon (1408)', () => {
  const phainon = (): MemberSetup => ({
    key: 'ph',
    kit: Phainon,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 10_000, def: 1000, baseSpd: 106 },
    kernel: { unit: { characterId: '1408', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
  })

  it('her Skill gives him a Coreflame; his Skill in Peerage is used twice (+2 Coreflame each, one SP)', () => {
    const t = setup({ members: (c) => [phainon(), c, holder('other', 90)] })
    const coreflame = () => t.battle.member('ph').instance.quantities!.coreflame!() as number
    const start = coreflame()
    t.use('cer', 'skill', 'ph')
    expect(coreflame()).toBe(start + 1)
    while ((t.q('charge') as number) < 6) t.use('ph', 'basic')
    expect(t.q('peerage')).toBe(true)
    const flame = coreflame()
    const sp = t.battle.skillPoints
    t.use('ph', 'skill')
    expect(t.actions.filter((a) => a.actor === 'ph' && a.action === 'skill')).toHaveLength(2)
    expect(coreflame()).toBe(Math.min(12, flame + 4))
    expect(t.battle.skillPoints).toBe(sp - 1)
    expect(t.q('peerage')).toBe(false)
  })

  it('Khaslana keeps Merit: Ferry gives Charge and Additional DMG; Stardeath in Peerage is copied with the Scourge left; Edict is not copied', () => {
    const t = setup({ members: (c) => [phainon(), c, holder('other', 90)] })
    const ph = t.battle.member('ph').instance
    const qp = (n: string) => ph.quantities![n]!()
    t.use('cer', 'skill', 'ph')
    while ((qp('coreflame') as number) < 12) {
      t.battle.gainSkillPoints(1)
      t.use('cer', 'skill', 'ph')
    }
    // Charge: 1 per Skill on him (same target), capped at 8.
    expect(t.q('charge')).toBe(8)
    expect(t.q('peerage')).toBe(true)
    t.use('ph', 'ultimate')
    expect(qp('transformed')).toBe(true)
    const left = () => t.q('additional_left') as number
    const extraBefore = left()
    t.use('ph', 'soulscorch_edict')
    expect(left()).toBe(extraBefore)
    expect(t.actions.filter((a) => a.action === 'soulscorch_edict')).toHaveLength(1)
    expect(t.q('peerage')).toBe(true)
    const scourge = qp('scourge') as number
    expect(scourge).toBe(7)
    t.use('ph', 'stardeath_verdict')
    const verdicts = t.actions.filter((a) => a.action === 'stardeath_verdict')
    // The original spends 4 Scourge, the copy the 3 left.
    expect(verdicts).toHaveLength(2)
    expect(qp('scourge')).toBe(0)
    expect(t.q('peerage')).toBe(false)
    // One Additional DMG per Stardeath (spread over the enemies it hit).
    expect(left()).toBe(extraBefore - verdicts.length)
    const charge = t.q('charge') as number
    t.use('ph', 'bloodthorn_ferry')
    expect(t.q('charge')).toBe(charge + 1)
    expect(left()).toBe(extraBefore - verdicts.length - 1)
    // Her buffs reach Khaslana's price.
    expect(t.given('1408').militaryMerit).toBe(true)
  })
})
