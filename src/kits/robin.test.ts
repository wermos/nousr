import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Rule } from '../scenario/types'
import type { Kit } from './kit'
import { CONCERTO_ABILITY, concertoCountdownId, E2_SPD_MODIFIER, Robin, robinScalings, SKILL_MODIFIER } from './robin'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** Robin's ATK in the fake kernel without Concerto; with it, Fribbels' own 22.8% conversion and flat 200 on top. */
const ROBIN_ATK = 3000
const robinAtk = (concerto: boolean, e: number) => {
  const s = robinScalings(e)
  return concerto ? ROBIN_ATK * (1 + s.concertoAtkShare) + s.concertoAtkFlat : ROBIN_ATK
}

/**
 * A teammate: `basic` (100% single, +1 SP), `aoe` (an AoE), `additional` (only an Additional DMG part), `buff` (no attack) and
 * `fua` (a follow-up).
 */
const makeAlly = (): Kit => ({
  characterId: 'ally',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => {
    const act = (name: string, kind: 'basic' | 'skill' | 'followUp', body: () => void) => ({
      kind: (kind === 'followUp' ? 'skill' : kind) as 'basic' | 'skill',
      canUse: () => true,
      use: () => battle.performAction(self.key, name, kind, body),
    })
    const hit = (parts: Parameters<Battle['attack']>[0]['parts']) => battle.attack({ attacker: self.key, ability: 'BASIC', parts })
    return {
      actions: {
        basic: act('basic', 'basic', () => {
          battle.gainSkillPoints(1)
          hit([{ shape: 'single', scaling: 1, hit: 0 }])
        }),
        aoe: act('aoe', 'skill', () => hit([{ shape: 'aoe', scaling: 1, hit: 0 }])),
        additional: act('additional', 'skill', () => hit([{ shape: 'single', scaling: 1, hit: 0, additional: true }])),
        buff: act('buff', 'skill', () => {}),
        fua: act('fua', 'followUp', () => hit([{ shape: 'single', scaling: 1, hit: 0 }])),
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      if (request.attacker.characterId !== '1309') return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] })
      const e = request.attacker.eidolon
      const s = robinScalings(e)
      const concerto = request.attacker.characterConditionals?.concertoActive === true
      return fakeResult(
        {
          BASIC: [{ damage: 1000 * s.basic, scaling: s.basic }],
          // As Fribbels: the Additional DMG hit exists only in Concerto.
          UNIQUE: concerto ? [{ damage: 500 * s.concertoAdditional, scaling: s.concertoAdditional }] : [],
        },
        { ...ZERO_STATS, ATK: robinAtk(concerto, e) },
      )
    },
  }
}

const robin = (eidolon = 1, baseSpd = 100, energyRegen?: number): MemberSetup => ({
  key: 'robin',
  kit: Robin,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd, ...(energyRegen !== undefined && { energyRegen }) },
  kernel: { unit: { characterId: '1309', lightConeId: '23026', eidolon, superimposition: 1 }, build: noBuild },
})
const ally = (key: string, baseSpd = 100): MemberSetup => ({
  key,
  kit: makeAlly(),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd },
  kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

const basicPolicy: Rule[] = [
  { unit: 'robin', use: 'basic', when: [] },
  { unit: 'dps', use: 'basic', when: [] },
  { unit: 'sup', use: 'basic', when: [] },
]

function setup(overrides: Partial<BattleSetup> & { eidolon?: number, robinSpd?: number, energyRegen?: number, enemies?: number } = {}) {
  const { eidolon, robinSpd, energyRegen, enemies, ...rest } = overrides
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members: [robin(eidolon ?? 1, robinSpd, energyRegen), ally('dps', 100), ally('sup', 90)],
    policy: basicPolicy,
    profile,
    enemyCount: enemies ?? 1,
    weaknesses: 'all',
    cycles: 2,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(requests),
    ...rest,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const act = battle.member('robin').instance.actions
  const allyAct = (key: string) => battle.member(key).instance.actions
  const told = (key = 'dps') => battle.member('robin').instance.teammateState(battle.member(key), battle.primary).characterConditionals!
  const own = () => battle.member('robin').instance.attackerState(battle.primary).characterConditionals!
  const read = (name: string) => battle.member('robin').instance.quantities![name]!()
  const energy = () => battle.party.get('robin').energy
  const ult = () => {
    battle.party.setEnergy('robin', 160)
    act.ultimate!.use()
  }
  const unique = () => dealt.filter((d) => d.ability === CONCERTO_ABILITY && d.attacker === 'robin')
  return { battle, dealt, requests, act, allyAct, told, own, read, energy, ult, unique }
}

describe('Robin: ability numbers from the kit text', () => {
  it('multiples by eidolon (Lv6/Lv10 lines; E3 Skill and Ultimate Lv12, E5 Basic ATK Lv7 and Talent Lv12)', () => {
    expect(robinScalings(0)).toEqual({
      basic: 1.0, skillDmg: 0.5, concertoAtkShare: 0.228, concertoAtkFlat: 200, concertoAdditional: 1.2, talentCd: 0.2, talentEnergy: 2,
    })
    expect(robinScalings(2).talentEnergy).toBe(3)
    const e3 = robinScalings(3)
    expect([e3.basic, e3.skillDmg, e3.concertoAtkShare, e3.concertoAtkFlat, e3.concertoAdditional, e3.talentCd]).toEqual([1.0, 0.55, 0.2432, 230, 1.296, 0.2])
    const e5 = robinScalings(5)
    expect([e5.basic, e5.talentCd]).toEqual([1.1, 0.23])
  })
})

describe('Robin: Basic ATK and Talent energy', () => {
  it('Basic ATK: +1 SP, 20 energy and the Talent\'s 2 for her own attack, 30 toughness, BASIC hit 0 at 100%', () => {
    const { battle, act, dealt, energy } = setup({ start: { energy: 0, skillPoints: 2, techniques: false } })
    act.basic!.use()
    expect(battle.skillPoints).toBe(3)
    expect(energy()).toBe(22)
    expect(dealt).toHaveLength(1)
    expect(dealt[0]).toMatchObject({ ability: 'BASIC', scaling: 1, damage: 1000, attacker: 'robin' })
    expect(battle.enemies.toughness(battle.primary)).toBe(profile.toughness - 30)
  })

  it('an ally attack gives her 2 energy (E2: 3), ERR-scaled; once per action, even an AoE on 3 enemies', () => {
    for (const [eidolon, gain] of [[0, 2], [2, 3]] as const) {
      const s = setup({ eidolon, enemies: 3 })
      s.allyAct('dps').aoe!.use()
      expect(s.energy(), `E${eidolon}`).toBe(gain)
    }
    const err = setup({ energyRegen: 0.5 })
    err.allyAct('dps').basic!.use()
    expect(err.energy()).toBeCloseTo(3, 12)
  })

  it('no energy for an action that is only Additional DMG, or that does not attack', () => {
    const { allyAct, energy } = setup()
    allyAct('dps').additional!.use()
    allyAct('dps').buff!.use()
    expect(energy()).toBe(0)
  })

  it('no energy and no Additional DMG for an attack that reached no enemy (a part with no damage)', () => {
    const { battle, ult, energy, unique } = setup()
    ult()
    battle.performAction('dps', 'nothing', 'skill', () => {
      battle.attack({ attacker: 'dps', ability: 'BASIC', parts: [{ shape: 'single', scaling: 0, hit: 0 }] })
    })
    expect(energy()).toBe(5)
    expect(unique()).toHaveLength(0)
  })
})

describe('Robin: Skill', () => {
  it('-1 SP, 30 + 5 (Sequential Passage) energy, no damage; all allies get skillDmgBuff', () => {
    const { battle, act, dealt, energy, told, own } = setup()
    expect(told().skillDmgBuff).toBe(false)
    act.skill!.use()
    expect(battle.skillPoints).toBe(2)
    expect(energy()).toBe(35)
    expect(dealt).toHaveLength(0)
    expect(told().skillDmgBuff).toBe(true)
    expect(told('sup').skillDmgBuff).toBe(true)
    expect(own().skillDmgBuff).toBe(true)
  })

  it('3 turns counted at the start of her turns: Skill, Basic, Basic, then the buff is gone and she Skills again', () => {
    const policy: Rule[] = [
      { unit: 'robin', use: 'skill', when: [{ what: 'robin.skill_turns', max: 0 }] },
      ...basicPolicy,
    ]
    const { battle } = setup({ policy, cycles: 8, start: { energy: 0, skillPoints: 5, techniques: false } })
    const seen: string[] = []
    battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'robin') seen.push(a.action)
    })
    const result = battle.run()
    expect(result.downed).toEqual([])
    expect(seen.slice(0, 7)).toEqual(['skill', 'basic', 'basic', 'skill', 'basic', 'basic', 'skill'])
    expect(battle.timeline.modifiers.get('robin', SKILL_MODIFIER)?.duration?.tick).toBe('turnStart')
  })
})

describe('Robin: Ultimate and Concerto', () => {
  it('needs 160 energy; costs it all, +5 back; not usable again while in Concerto', () => {
    const { battle, act, energy } = setup()
    expect(battle.party.get('robin').maxEnergy).toBe(160)
    battle.party.setEnergy('robin', 159)
    expect(act.ultimate!.canUse()).toBe(false)
    battle.party.setEnergy('robin', 160)
    expect(act.ultimate!.canUse()).toBe(true)
    act.ultimate!.use()
    expect(energy()).toBe(5)
    battle.party.setEnergy('robin', 160)
    expect(act.ultimate!.canUse()).toBe(false)
  })

  it('advances every other ally 100%, suspends her, and adds a SPD-90 countdown', () => {
    const { battle, ult, read } = setup()
    const tl = battle.timeline
    tl.advance('robin', 0.25)
    const before = tl.gauge('robin')
    ult()
    expect(tl.gauge('dps')).toBe(0)
    expect(tl.gauge('sup')).toBe(0)
    expect(tl.isSuspended('robin')).toBe(true)
    expect(tl.gauge('robin')).toBe(before)
    const countdown = concertoCountdownId('robin')
    expect(battle.isSummon(countdown)).toBe(true)
    expect(tl.spd(countdown)).toBe(90)
    expect(tl.av(countdown)).toBeCloseTo(10_000 / 90, 9)
    expect(read('concerto')).toBe(true)
    expect(read('concerto_av')).toBeCloseTo(10_000 / 90, 9)
  })

  it('after every ally attack in Concerto: one Additional DMG hit of 120% (E3: 129.6%) on the primary target, UNIQUE hit 0', () => {
    for (const eidolon of [1, 3]) {
      const { allyAct, ult, unique, battle } = setup({ eidolon, enemies: 3 })
      allyAct('dps').basic!.use()
      expect(unique(), 'none outside Concerto').toHaveLength(0)
      ult()
      allyAct('dps').basic!.use()
      allyAct('sup').aoe!.use()
      const hits = unique()
      expect(hits, `E${eidolon}`).toHaveLength(2)
      const s = robinScalings(eidolon)
      for (const h of hits) {
        expect(h.enemy).toBe(battle.primary)
        expect(h.scaling).toBeCloseTo(s.concertoAdditional, 12)
        expect(h.damage).toBeCloseTo(500 * s.concertoAdditional, 9)
      }
    }
  })

  it('the Additional DMG goes to the highest-HP hit enemy when the primary was not hit', () => {
    const { battle, ult, unique, allyAct } = setup({ enemies: 3 })
    ult()
    const other = battle.enemies.ids.find((id) => id !== battle.primary)!
    battle.performAction('dps', 'side', 'skill', () => {
      battle.attack({ attacker: 'dps', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, target: other }] })
    })
    expect(unique()).toHaveLength(1)
    expect(unique()[0]!.enemy).toBe(other)
    allyAct('dps').additional!.use()
    allyAct('dps').buff!.use()
    expect(unique(), 'no hit for Additional-only or non-attacking actions').toHaveLength(1)
  })

  it('the Additional DMG is not an action and does not count as an ally attack (no energy for it, nothing reacts)', () => {
    const { ult, allyAct, energy, battle } = setup()
    const actions: string[] = []
    battle.timeline.bus.on('actionUsed', (a) => actions.push(`${a.actor}.${a.action}`))
    ult()
    allyAct('dps').basic!.use()
    // 5 from the Ultimate, 2 from dps' attack; the Additional DMG gives nothing.
    expect(energy()).toBe(7)
    expect(actions).toEqual(['robin.ultimate', 'dps.basic'])
  })

  it('teammates: Concerto switches and her ATK without the Concerto ATK (teammateATKValue)', () => {
    const { told, ult, own } = setup({ eidolon: 1 })
    expect(told()).toEqual({
      concertoActive: false, teammateATKValue: 0, skillDmgBuff: false, talentCdBuff: true, traceFuaCdBoost: false,
      e1UltResPen: false, e2UltSpdBuff: false, e4TeamResBuff: false,
    })
    ult()
    expect(told()).toEqual({
      concertoActive: true, teammateATKValue: ROBIN_ATK, skillDmgBuff: false, talentCdBuff: true, traceFuaCdBoost: true,
      e1UltResPen: true, e2UltSpdBuff: false, e4TeamResBuff: false,
    })
    expect(own()).toEqual({
      concertoActive: true, skillDmgBuff: false, talentCdBuff: true, e1UltResPen: true, e2UltSpdBuff: false, e4TeamResBuff: false, e6UltCDBoost: false,
    })
  })

  it('E0 has no RES PEN; E4 Effect RES and E2 SPD flags are on in Concerto', () => {
    const e0 = setup({ eidolon: 0 })
    e0.ult()
    expect(e0.told().e1UltResPen).toBe(false)
    const e4 = setup({ eidolon: 4 })
    e4.ult()
    expect(e4.told()).toMatchObject({ e1UltResPen: true, e2UltSpdBuff: true, e4TeamResBuff: true })
  })

  it('E2: every ally character +16% SPD for the length of Concerto, removed when it ends', () => {
    const { battle, ult } = setup({ eidolon: 2 })
    ult()
    expect(battle.timeline.spd('dps')).toBeCloseTo(116, 9)
    expect(battle.timeline.spd('sup')).toBeCloseTo(90 * 1.16, 9)
    expect(battle.timeline.spd(concertoCountdownId('robin'))).toBe(90)
    battle.run()
    expect(battle.timeline.modifiers.has('dps', E2_SPD_MODIFIER)).toBe(false)
    const e1 = setup({ eidolon: 1 })
    e1.ult()
    expect(e1.battle.timeline.spd('dps')).toBe(100)
  })

  it('E6: the Additional DMG has e6UltCDBoost for its first 8 hits of each Concerto', () => {
    const { ult, allyAct, battle } = setup({ eidolon: 6 })
    const flags: boolean[] = []
    battle.timeline.bus.on('damageDealt', (d) => {
      if (d.ability === CONCERTO_ABILITY) flags.push(battle.member('robin').instance.attackerState(battle.primary).characterConditionals!.e6UltCDBoost as boolean)
    })
    ult()
    for (let i = 0; i < 10; i++) allyAct('dps').basic!.use()
    // Read at each hit's damage event, before the count drops for it: the 8 first hits have it, the 9th and 10th not.
    expect(flags).toEqual([true, true, true, true, true, true, true, true, false, false])
  })

  it('the Concerto ATK value follows her ATK, re-read after each action (here: an ATK that rises with a buff on her)', () => {
    // The battle caches the kernel by request, so the fake ATK changes with something in her request: the Skill's switch.
    const kernel: DamageKernel = {
      actionDamage(request) {
        const base = makeKernel().actionDamage(request)
        const bonus = request.attacker.characterId === '1309' && request.attacker.characterConditionals?.skillDmgBuff === true ? 500 : 0
        return { ...base, stats: { ...base.stats, ATK: base.stats.ATK + bonus } }
      },
    }
    const s = setup({ kernel })
    s.ult()
    expect(s.told().teammateATKValue).toBe(ROBIN_ATK)
    s.battle.timeline.modifiers.apply({ id: SKILL_MODIFIER, target: 'robin', source: 'robin' })
    expect(s.told().teammateATKValue, 'not re-read before an action').toBe(ROBIN_ATK)
    s.allyAct('dps').basic!.use()
    expect(s.told().teammateATKValue).toBe(ROBIN_ATK + 500)
  })
})

describe('Robin: the countdown and her return', () => {
  it('Ult at AV 0: allies act at once, every ally attack gets the Additional DMG until the countdown at 111.1 AV, then she acts', () => {
    const policy: Rule[] = [{ unit: 'robin', use: 'ultimate', when: [] }, ...basicPolicy]
    const { battle, unique } = setup({ policy, start: { energy: 1, skillPoints: 3, techniques: false }, cycles: 2 })
    const result = battle.run()
    const robinActs = result.actions.filter((a) => a.actor === 'robin')
    expect(robinActs[0]).toMatchObject({ action: 'ultimate', at: 0 })
    expect(robinActs[1]!.action).toBe('basic')
    expect(robinActs[1]!.at).toBeCloseTo(10_000 / 90, 9)
    // dps (SPD 100) at 0 and 100, sup (SPD 90) at 0 and 111.1, tied with the countdown: sup was added to the timeline first and
    // acts first, still in Concerto.
    const allyActs = result.actions.filter((a) => a.actor !== 'robin' && a.at < 10_000 / 90 + 1e-6)
    expect(allyActs).toHaveLength(4)
    expect(unique().filter((u) => u.at < 10_000 / 90 + 1e-6)).toHaveLength(4)
    expect(unique().filter((u) => u.at > 10_000 / 90 + 1e-6)).toHaveLength(0)
    expect(battle.member('robin').instance.quantities!.concerto!()).toBe(false)
    expect(battle.isSummon(concertoCountdownId('robin'))).toBe(false)
    // After Concerto her teammates get no Concerto ATK value, though one was read during it.
    expect(battle.member('robin').instance.quantities!.concerto_atk!()).toBe(ROBIN_ATK)
    expect(battle.member('robin').instance.teammateState(battle.member('dps'), battle.primary).characterConditionals).toMatchObject({
      concertoActive: false,
      teammateATKValue: 0,
    })
  })

  it('her gauge after Concerto is a full one from her return turn (the gauge she had at the Ultimate is lost)', () => {
    const policy: Rule[] = [{ unit: 'robin', use: 'ultimate', when: [] }, ...basicPolicy]
    const { battle } = setup({ policy, start: { energy: 1, skillPoints: 3, techniques: false }, cycles: 3 })
    const result = battle.run()
    const robinActs = result.actions.filter((a) => a.actor === 'robin')
    expect(robinActs[2]!.at - robinActs[1]!.at).toBeCloseTo(100, 9)
  })

  it('downed in Concerto: Concerto ends, the countdown and the E2 SPD go', () => {
    const { battle, ult, read } = setup({ eidolon: 2 })
    ult()
    battle.party.takeDamage('robin', 10_000_000, 'enemy')
    expect(battle.party.get('robin').downed).toBe(true)
    expect(read('concerto')).toBe(false)
    expect(battle.isSummon(concertoCountdownId('robin'))).toBe(false)
    expect(battle.timeline.spd('dps')).toBe(100)
  })
})

describe('Robin: start of battle', () => {
  it('Coloratura Cadenza advances her 25%; the Technique gives 5 energy (ERR-scaled) only with techniques on', () => {
    const off = setup({ energyRegen: 0.2 })
    off.battle.member('robin').instance.onBattleStart!({ techniques: false })
    expect(off.battle.timeline.gauge('robin')).toBe(7500)
    expect(off.energy()).toBe(0)
    const on = setup({ energyRegen: 0.2 })
    on.battle.member('robin').instance.onBattleStart!({ techniques: true })
    expect(on.battle.timeline.gauge('robin')).toBe(7500)
    expect(on.energy()).toBeCloseTo(6, 12)
  })
})

describe('stages: the Technique energy at the start of each wave (2026-12-04)', () => {
  it('+5 energy (ERR-scaled) at battle start and again when a new wave starts, with techniques on only', () => {
    const on = setup()
    on.battle.member('robin').instance.onBattleStart!({ techniques: true })
    const first = on.energy()
    on.battle.timeline.bus.emit('waveStarted', { wave: 2, enemies: [], at: 0 })
    expect(on.energy() - first).toBeCloseTo(first, 9)
    expect(first).toBeGreaterThan(0)
    const off = setup()
    off.battle.member('robin').instance.onBattleStart!({ techniques: false })
    off.battle.timeline.bus.emit('waveStarted', { wave: 2, enemies: [], at: 0 })
    expect(off.energy()).toBe(0)
  })
})
