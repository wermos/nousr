import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { ACTION_GAUGE } from '../engine/timeline'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Rule } from '../scenario/types'
import type { Kit } from './kit'
import { BATTLEFIELD_MODIFIER, Bronya, bronyaScalings, E2_SPD_MODIFIER, SKILL_MODIFIER, TECHNIQUE_MODIFIER, ULT_MODIFIER } from './bronya'

/**
 * Bronya (1101) against a fake kernel. Her sheet (basic) CRIT DMG is 80% (`stats.critDmg`); in battle the kernel reports 100%, or 150%
 * while her own `ultBuff` switch is on (so a reading that wrongly takes in-battle CRIT DMG, or her own Ultimate boost, shows). The generic enemy is slowed to SPD 1 where a test needs only allies to act.
 */

const generic = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      if (request.attacker.characterId === '1101') {
        const ult = request.attacker.characterConditionals?.ultBuff === true
        return fakeResult({ BASIC: [{ damage: 100, scaling: 1 }] }, { ...ZERO_STATS, CD: ult ? 1.5 : 1.0 })
      }
      return fakeResult({ BASIC: [{ damage: 900, scaling: 1 }] })
    },
  }
}

const makeAlly = (): Kit => ({
  characterId: 'ally',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () =>
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const bronya = (eidolon: number, baseSpd: number): MemberSetup => ({
  key: 'bronya',
  kit: Bronya,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd, critDmg: 0.8 },
  kernel: { unit: { characterId: '1101', lightConeId: '23003', eidolon, superimposition: 1 }, build: noBuild },
})
const ally = (key: string, baseSpd: number): MemberSetup => ({
  key,
  kit: makeAlly(),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd },
  kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

const basics: Rule[] = [
  { unit: 'bronya', use: 'basic', when: [] },
  { unit: 'dps', use: 'basic', when: [] },
  { unit: 'sup', use: 'basic', when: [] },
]

function setup(o: { eidolon?: number, spd?: number, dpsSpd?: number, supSpd?: number, cycles?: number, policy?: Rule[], techniques?: boolean, skillPoints?: number } = {}) {
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members: [bronya(o.eidolon ?? 0, o.spd ?? 100), ally('dps', o.dpsSpd ?? 90), ally('sup', o.supSpd ?? 80)],
    policy: o.policy ?? basics,
    profile: { ...generic, spd: 1 },
    enemyCount: 1,
    weaknesses: 'all',
    cycles: o.cycles ?? 1,
    start: { energy: 0, skillPoints: o.skillPoints ?? 3, techniques: o.techniques ?? false },
    kernel: makeKernel(requests),
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const me = () => battle.member('bronya').instance
  const act = me().actions
  const told = (key = 'dps') => me().teammateState(battle.member(key), battle.primary).characterConditionals!
  const own = () => me().attackerState(battle.primary).characterConditionals!
  const energy = () => battle.party.get('bronya').energy
  const ult = () => {
    battle.party.setEnergy('bronya', 120)
    act.ultimate!.use()
  }
  const mods = battle.timeline.modifiers
  return { battle, requests, dealt, act, told, own, energy, ult, mods }
}

describe('Bronya: ability numbers from the kit text', () => {
  it('multiples by eidolon (Lv6/Lv10; E3 Ultimate and Talent Lv12, E5 Skill Lv12 and Basic ATK Lv7)', () => {
    expect(bronyaScalings(0)).toEqual({ basic: 1.0, skillDmg: 0.66, ultAtk: 0.55, ultCdShare: 0.16, ultCdFlat: 0.2, talentAdvance: 0.3 })
    const e3 = bronyaScalings(3)
    expect([e3.basic, e3.skillDmg, e3.ultAtk, e3.ultCdShare, e3.ultCdFlat, e3.talentAdvance]).toEqual([1.0, 0.66, 0.594, 0.168, 0.216, 0.33])
    const e5 = bronyaScalings(5)
    expect([e5.basic, e5.skillDmg]).toEqual([1.1, 0.726])
  })

  it('refuses E4 and above; E3 runs', () => {
    expect(() => setup({ eidolon: 4 })).toThrow(/NOT MODELLED: Bronya E4/)
    expect(() => setup({ eidolon: 3 })).not.toThrow()
  })
})

describe('Bronya: Basic ATK and Talent', () => {
  it('Basic ATK: +1 SP, 20 energy, BASIC hit 0 at 100%, 30 toughness; her next action advanced 30% (E3: 33%)', () => {
    for (const [eidolon, advance] of [[0, 0.3], [3, 0.33]] as const) {
      const s = setup({ eidolon, skillPoints: 2 })
      s.act.basic!.use()
      expect(s.battle.skillPoints).toBe(3)
      expect(s.energy()).toBe(20)
      expect(s.dealt[0]).toMatchObject({ ability: 'BASIC', scaling: 1, attacker: 'bronya' })
      expect(s.battle.enemies.toughness(s.battle.primary)).toBe(generic.toughness - 30)
      expect(s.battle.timeline.gauge('bronya')).toBeCloseTo(ACTION_GAUGE * (1 - advance), 9)
    }
  })

  it('the advance shortens her next turn in a run (SPD 100: second turn at 100 + 70 AV)', () => {
    const s = setup({ spd: 100, dpsSpd: 1, supSpd: 1, cycles: 2 })
    const turns: number[] = []
    s.battle.timeline.bus.on('turnStart', (t) => {
      if (t.unit === 'bronya') turns.push(t.at)
    })
    s.battle.run()
    expect(turns[0]).toBeCloseTo(100, 9)
    expect(turns[1]).toBeCloseTo(170, 9)
  })
})

describe('Bronya: Skill', () => {
  it('-1 SP, 30 energy, needs an ally character; the target acts next (advanced 100%) and holds the DMG boost', () => {
    const s = setup()
    expect(() => s.act.skill!.use()).toThrow(/needs a target/)
    s.act.skill!.use('dps')
    expect(s.battle.skillPoints).toBe(2)
    expect(s.energy()).toBe(30)
    expect(s.battle.timeline.gauge('dps')).toBe(0)
    expect(s.battle.timeline.order()[0]!.unit).toBe('dps')
    expect(s.told('dps').skillBuff).toBe(true)
    expect(s.told('sup').skillBuff).toBe(false)
    expect(s.own().skillBuff).toBe(false)
  })

  it('the boost lasts through the target\'s next turn and ends with it', () => {
    const s = setup({ cycles: 1 })
    const atEnd: boolean[] = []
    s.battle.timeline.bus.on('turnStart', (t) => {
      if (t.unit === 'dps') atEnd.push(s.mods.has('dps', SKILL_MODIFIER))
    })
    s.act.skill!.use('dps')
    s.battle.run()
    // Up when its (immediate) turn starts, gone by its next one.
    expect(atEnd.slice(0, 2)).toEqual([true, false])
  })

  it('on herself, in her turn: the boost covers her NEXT turn (the turn it was given in does not count; LifeTime 1, no LifeStepImmediately)', () => {
    const s = setup({ cycles: 3, spd: 100, dpsSpd: 1, supSpd: 1 })
    const atStart: boolean[] = []
    s.battle.timeline.bus.on('turnStart', (t) => {
      if (t.unit !== 'bronya') return
      atStart.push(s.mods.has('bronya', SKILL_MODIFIER))
      if (atStart.length === 1) s.act.skill!.use('bronya')
    })
    s.battle.run()
    // Turn 1: none yet (the Skill is used in it); turn 2: on; turn 3: gone (ended with turn 2).
    expect(atStart.slice(0, 3)).toEqual([false, true, false])
  })

  it('on herself: no advance, her own skillBuff', () => {
    const s = setup()
    const before = s.battle.timeline.gauge('bronya')
    s.act.skill!.use('bronya')
    expect(s.battle.timeline.gauge('bronya')).toBe(before)
    expect(s.own().skillBuff).toBe(true)
  })
})

describe('Bronya: Ultimate', () => {
  it('costs 120, +5; every character holds it for 2 turns; her sheet CRIT DMG (CriticalDamageBase) reaches teammates as teammateCDValue', () => {
    const s = setup()
    s.ult()
    expect(s.energy()).toBe(5)
    for (const key of ['bronya', 'dps', 'sup']) expect(s.mods.get(key, ULT_MODIFIER)?.turnsLeft, key).toBe(2)
    // 80% from her basic stats, not the 100% the kernel reports in battle.
    expect(s.told()).toMatchObject({ ultBuff: true, teammateCDValue: 0.8 })
    expect(s.own().ultBuff).toBe(true)
  })

  it('the snapshot leaves out the boost of an earlier Ultimate she still holds', () => {
    const s = setup()
    s.ult()
    expect(s.own().ultBuff).toBe(true)
    s.ult()
    // With her own boost the fake kernel reports 150%; the snapshot reads her sheet, 80%.
    expect(s.told().teammateCDValue).toBe(0.8)
  })

  it("in-battle CriticalDamageBase buffs on her at the cast count (Broken Keel's +10%, recorded as critDmgBase); a snapshot", () => {
    // Bronya_00_Skill03_Phase02 reads her CriticalDamageBase property, into which in-battle CRIT DMG buffs stack (MRelic_310_Sub:
    // StackProperty CriticalDamageBase 0.1): 80% sheet + 10% = 90% (framework review-bronya-1101-2026-12-08 row 1).
    const s = setup()
    s.mods.apply({ id: 'test.keel', target: 'bronya', source: 'sup', critDmgBase: 0.1 })
    s.ult()
    expect(s.told().teammateCDValue).toBeCloseTo(0.9, 12)
    // A snapshot: the buff ending after the cast changes nothing.
    s.mods.remove('bronya', 'test.keel')
    expect(s.told().teammateCDValue).toBeCloseTo(0.9, 12)
    // A buff on a teammate is not hers.
    const t = setup()
    t.mods.apply({ id: 'test.keel', target: 'dps', source: 'sup', critDmgBase: 0.1 })
    t.ult()
    expect(t.told().teammateCDValue).toBe(0.8)
  })

  it('refuses an Ultimate when the member has no basic CRIT DMG (a scenario run always sets it)', () => {
    const s = setup()
    delete (s.battle.member('bronya').stats as { critDmg?: number }).critDmg
    expect(() => s.ult()).toThrow(/no stats.critDmg/)
  })

  it('without it, teammateCDValue is 0 and ultBuff is off (also once it has run out on the attacker)', () => {
    const s = setup()
    s.ult()
    s.mods.remove('dps', ULT_MODIFIER)
    expect(s.told()).toMatchObject({ ultBuff: false, teammateCDValue: 0 })
  })

  it('LifeStepImmediately: cast during an ally\'s turn, that ally\'s turn counts (1 left at its end); the others keep 2', () => {
    const s = setup({ dpsSpd: 200, cycles: 1 })
    let castIn: number | undefined
    let after: { dps?: number, sup?: number } | undefined
    s.battle.timeline.bus.on('turnStart', (t) => {
      if (t.unit === 'dps' && castIn === undefined) {
        castIn = t.serial
        s.ult()
      } else if (castIn !== undefined && after === undefined) {
        // The next turn of anyone: the dps turn's end (and its countdown) is behind us.
        after = { dps: s.mods.get('dps', ULT_MODIFIER)?.turnsLeft, sup: s.mods.get('sup', ULT_MODIFIER)?.turnsLeft }
      }
    })
    s.battle.run()
    expect(after).toEqual({ dps: 1, sup: 2 })
  })
})

describe('Bronya: Technique, traces', () => {
  it('Technique: every character ATK +15% for 2 turns (techniqueBuff); Battlefield DEF +20% for 2 turns always (battleStartDefBuff)', () => {
    const on = setup({ techniques: true })
    on.battle.member('bronya').instance.onBattleStart!({ techniques: true })
    for (const key of ['bronya', 'dps', 'sup']) {
      expect(on.mods.get(key, TECHNIQUE_MODIFIER)?.turnsLeft).toBe(2)
      expect(on.mods.get(key, BATTLEFIELD_MODIFIER)?.turnsLeft).toBe(2)
    }
    expect(on.told()).toMatchObject({ techniqueBuff: true, battleStartDefBuff: true })
    expect(on.own()).toMatchObject({ techniqueBuff: true, battleStartDefBuff: true })
    const off = setup()
    off.battle.member('bronya').instance.onBattleStart!({ techniques: false })
    expect(off.told()).toMatchObject({ techniqueBuff: false, battleStartDefBuff: true })
  })

  it('Military Might: teamDmgBuff while she is on the field, off when downed', () => {
    const s = setup()
    expect(s.told().teamDmgBuff).toBe(true)
    s.battle.party.knockDown('bronya')
    expect(s.told().teamDmgBuff).toBe(false)
  })
})

describe('Bronya: E1 and E2', () => {
  const skillEveryTurn: Rule[] = [
    { unit: 'bronya', use: 'skill', target: 'dps', when: [{ what: 'team.skill_points', min: 1 }] },
    { unit: 'bronya', use: 'basic', when: [] },
    { unit: 'dps', use: 'basic', when: [] },
    { unit: 'sup', use: 'basic', when: [] },
  ]

  it('E1: 0.5 SP per Skill while the cooldown is off; the cooldown covers her next turn with the chance it triggered', () => {
    const s = setup({ eidolon: 1, spd: 100, dpsSpd: 1, supSpd: 1, cycles: 3, policy: skillEveryTurn })
    const skills: EngineEvents['actionUsed'][] = []
    s.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'bronya' && a.kind === 'skill') skills.push(a)
    })
    s.battle.run()
    const net = skills.map((a) => a.skillPointsAfter - a.skillPointsBefore + 1)
    expect(net[0]).toBeCloseTo(0.5, 12)
    expect(net[1]).toBeCloseTo(0.25, 12)
    expect(net[2]).toBeCloseTo(0.375, 12)
  })

  it('E0: no Skill Point back', () => {
    const s = setup({ eidolon: 0 })
    s.act.skill!.use('dps')
    expect(s.battle.skillPoints).toBe(2)
  })

  it('E2: after the target\'s next action, SPD +30% (timeline, e2SkillSpdBuff) through its next turn, then gone', () => {
    const s = setup({ eidolon: 2, dpsSpd: 100, cycles: 2 })
    s.act.skill!.use('dps')
    expect(s.mods.has('dps', E2_SPD_MODIFIER)).toBe(false)
    const spdAtStart: number[] = []
    s.battle.timeline.bus.on('turnStart', (t) => {
      if (t.unit === 'dps') spdAtStart.push(s.battle.timeline.spd('dps'))
    })
    let afterFirst: { spd: number, told: boolean } | undefined
    s.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'dps' && afterFirst === undefined) afterFirst = { spd: s.battle.timeline.spd('dps'), told: s.told('dps').e2SkillSpdBuff as boolean }
    })
    s.battle.run()
    expect(afterFirst).toEqual({ spd: 130, told: true })
    // Its immediate turn at 100 SPD, its next one with +30%, the one after back to 100.
    expect(spdAtStart.slice(0, 3)).toEqual([100, 130, 100])
  })

  it('E1 off below E2 too: E0 and E1 give no SPD', () => {
    const s = setup({ eidolon: 1, dpsSpd: 100, cycles: 1 })
    s.act.skill!.use('dps')
    s.battle.run()
    expect(s.mods.has('dps', E2_SPD_MODIFIER)).toBe(false)
  })
})
