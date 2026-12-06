import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, HitPart, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Rule } from '../scenario/types'
import type { Kit } from './kit'
import {
  candleLightsDmg, OVERTONE_MODIFIER, rebloomDelay, RuanMei, ruanMeiScalings, SPD_MODIFIER, TALENT_BREAK, THANATOPLUM_BREAK, ZONE_MODIFIER,
} from './ruanMei'

/**
 * Ruan Mei (1303) against a fake kernel. Her Break DMG (the kernel's BREAK for her) is 1000 against a broken enemy; her Break Effect is
 * 180% unless a test says otherwise. A teammate's Weakness Break Efficiency is +50% while her `skillOvertoneBuff` switch reaches it, as
 * Fribbels does. The generic enemy has SPD 158.4.
 */

const generic = loadEnemyProfile('generic-moc')
const ENEMY_SPD = 158.4
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const RM_BREAK = 1000

/** `be` may depend on her own request (a test that needs her Break Effect to move without an action of hers). */
function makeKernel(be: number | ((request: DamageRequest) => number), requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const broken = request.enemy?.weaknessBroken === true
      if (request.attacker.characterId === '1303') {
        return fakeResult(
          { BASIC: [{ damage: 100, scaling: 1 }], BREAK: [{ damage: broken ? RM_BREAK : RM_BREAK * 0.9 }] },
          { ...ZERO_STATS, BE: typeof be === 'number' ? be : be(request) },
        )
      }
      const rm = request.teammates.find((t) => t.characterId === '1303')
      const wbe = rm?.characterConditionals?.skillOvertoneBuff === true ? 0.5 : 0
      return fakeResult({ BASIC: [{ damage: 900, scaling: 1 }], BREAK: [{ damage: 5000 }] }, { ...ZERO_STATS, breakEfficiency: wbe })
    },
  }
}

/** A teammate whose `basic` hits with the given parts (default: one 30-toughness single hit). */
const makeAlly = (parts: () => HitPart[]): Kit => ({
  characterId: 'ally',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: parts() })),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const single = (toughness = 30): HitPart[] => [{ shape: 'single', scaling: 1, hit: 0, toughness }]

const ruanMei = (eidolon = 0, baseSpd = 100, energyRegen?: number): MemberSetup => ({
  key: 'rm',
  kit: RuanMei,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd, ...(energyRegen !== undefined && { energyRegen }) },
  kernel: { unit: { characterId: '1303', lightConeId: '21025', eidolon, superimposition: 5 }, build: noBuild },
})
const ally = (key: string, baseSpd: number, parts: () => HitPart[] = single): MemberSetup => ({
  key,
  kit: makeAlly(parts),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd },
  kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

const basics: Rule[] = [
  { unit: 'rm', use: 'basic', when: [] },
  { unit: 'dps', use: 'basic', when: [] },
]

function setup(o: {
  eidolon?: number, rmSpd?: number, dpsSpd?: number, toughness?: number, be?: number | ((request: DamageRequest) => number), enemies?: number, parts?: () => HitPart[],
  techniques?: boolean, energyRegen?: number, cycles?: number, policy?: Rule[], enemySpd?: number
} & Partial<Pick<BattleSetup, 'start'>> = {}) {
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members: [ruanMei(o.eidolon ?? 0, o.rmSpd ?? 100, o.energyRegen), ally('dps', o.dpsSpd ?? 120, o.parts)],
    policy: o.policy ?? basics,
    profile: { ...generic, toughness: o.toughness ?? 480, spd: o.enemySpd ?? ENEMY_SPD },
    enemyCount: o.enemies ?? 1,
    weaknesses: 'all',
    cycles: o.cycles ?? 1,
    start: o.start ?? { energy: 0, skillPoints: 3, techniques: o.techniques ?? false },
    kernel: makeKernel(o.be ?? 1.8, requests),
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const log: { type: string, at: number, detail?: unknown }[] = []
  const watch = <K extends keyof EngineEvents>(type: K, detail?: (e: EngineEvents[K]) => unknown) =>
    battle.timeline.bus.on(type, (e) => log.push({ type, at: battle.timeline.now, detail: detail?.(e) }))
  watch('weaknessBroken')
  watch('toughnessRecovered')
  watch('enemyAttack')
  watch('enemyTurnSkipped', (e) => e.reason)
  const rm = () => battle.member('rm').instance
  const act = rm().actions
  const told = () => rm().teammateState(battle.member('dps'), battle.primary).characterConditionals!
  const own = () => rm().attackerState(battle.primary)
  const read = (name: string) => rm().quantities![name]!()
  const energy = () => battle.party.get('rm').energy
  const ult = () => {
    battle.party.setEnergy('rm', 130)
    act.ultimate!.use()
  }
  const breaks = (label: string) => dealt.filter((d) => d.ability === label && d.attacker === 'rm')
  return { battle, requests, dealt, log, act, told, own, read, energy, ult, breaks }
}

describe('Ruan Mei: ability numbers from the kit text', () => {
  it('multiples by eidolon (Lv6/Lv10; E3 Ultimate and Talent Lv12, E5 Skill Lv12 and Basic ATK Lv7)', () => {
    expect(ruanMeiScalings(0)).toEqual({ basic: 1.0, overtoneDmg: 0.32, zoneResPen: 0.25, rebloomBreak: 0.5, talentSpd: 0.1, talentBreak: 1.2 })
    const e3 = ruanMeiScalings(3)
    expect([e3.basic, e3.overtoneDmg, e3.zoneResPen, e3.rebloomBreak, e3.talentSpd, e3.talentBreak]).toEqual([1.0, 0.32, 0.27, 0.54, 0.104, 1.32])
    const e5 = ruanMeiScalings(5)
    expect([e5.basic, e5.overtoneDmg]).toEqual([1.1, 0.352])
  })

  it('Candle Lights: 6% per full 10% of Break Effect above 120%, at most 36% (Fribbels\' formula)', () => {
    expect(candleLightsDmg(1.0)).toBe(0)
    expect(candleLightsDmg(1.2)).toBe(0)
    expect(candleLightsDmg(1.29)).toBe(0)
    expect(candleLightsDmg(1.3)).toBeCloseTo(0.06, 12)
    expect(candleLightsDmg(1.7)).toBeCloseTo(0.3, 12)
    expect(candleLightsDmg(1.8)).toBeCloseTo(0.36, 12)
    expect(candleLightsDmg(2.6)).toBeCloseTo(0.36, 12)
  })

  it('Thanatoplum Rebloom delay: 20% of her Break Effect + 10%', () => {
    expect(rebloomDelay(1.8)).toBeCloseTo(0.46, 12)
    expect(rebloomDelay(0)).toBeCloseTo(0.1, 12)
  })

  it('refuses E2 and above; E1 runs (its DEF ignore is Fribbels\' under ultFieldActive)', () => {
    expect(() => setup({ eidolon: 2 })).toThrow(/NOT MODELLED: Ruan Mei E2/)
    expect(() => setup({ eidolon: 1 })).not.toThrow()
  })
})

describe('Ruan Mei: Basic ATK, Skill, Ultimate', () => {
  it('Basic ATK: +1 SP, 20 energy, BASIC hit 0 at 100%, 30 toughness', () => {
    const s = setup({ start: { energy: 0, skillPoints: 2, techniques: false } })
    s.act.basic!.use()
    expect(s.battle.skillPoints).toBe(3)
    expect(s.energy()).toBe(20)
    expect(s.dealt).toHaveLength(1)
    expect(s.dealt[0]).toMatchObject({ ability: 'BASIC', scaling: 1, attacker: 'rm' })
    expect(s.battle.enemies.toughness(s.battle.primary)).toBe(480 - 30)
  })

  it('Skill: -1 SP, 30 energy, Overtone for 3 of her turns counted at their starts (gone at the start of the third turn after)', () => {
    const s = setup({ rmSpd: 100, dpsSpd: 1, enemySpd: 1, cycles: 4 })
    const turnsAt: number[] = []
    s.battle.timeline.bus.on('turnStart', (t) => {
      if (t.unit === 'rm') turnsAt.push(s.read('overtone_turns') as number)
    })
    s.act.skill!.use()
    expect(s.battle.skillPoints).toBe(2)
    expect(s.energy()).toBe(30)
    expect(s.read('overtone_turns')).toBe(3)
    expect(s.told()).toMatchObject({ skillOvertoneBuff: true })
    s.battle.timeline.bus.on('turnEnd', (t) => {
      if (t.unit === 'rm') turnsAt.push(s.battle.timeline.modifiers.get('rm', OVERTONE_MODIFIER)?.turnsLeft ?? 0)
    })
    s.battle.run()
    // At each of her turns' start (listeners run before the countdown) then end: 3 -> 2, 2 -> 1, 1 -> gone.
    expect(turnsAt.slice(0, 6)).toEqual([3, 2, 2, 1, 1, 0])
  })

  it('Overtone gives teammates DMG (Fribbels skillOvertoneBuff) and Candle Lights while it holds, nothing after', () => {
    const s = setup({ be: 1.8 })
    s.battle.member('rm').instance.onBattleStart!({ techniques: false })
    expect(s.told()).toMatchObject({ skillOvertoneBuff: false, teamDmgBuff: 0 })
    s.act.skill!.use()
    expect(s.told().skillOvertoneBuff).toBe(true)
    expect(s.told().teamDmgBuff).toBeCloseTo(0.36, 12)
    s.battle.timeline.modifiers.remove('rm', OVERTONE_MODIFIER)
    expect(s.told()).toMatchObject({ skillOvertoneBuff: false, teamDmgBuff: 0 })
  })

  it('Candle Lights follows her Break Effect: 130% gives 6%, 119% none', () => {
    for (const [be, dmg] of [[1.3, 0.06], [1.19, 0]] as const) {
      const s = setup({ be })
      s.battle.member('rm').instance.onBattleStart!({ techniques: false })
      s.act.skill!.use()
      expect(s.told().teamDmgBuff, `BE ${be}`).toBeCloseTo(dmg, 12)
    }
  })

  it('her own hits: Fribbels\' Candle Lights is taken back while Overtone is down (injected), and left while it holds', () => {
    const s = setup({ be: 1.8 })
    s.battle.member('rm').instance.onBattleStart!({ techniques: false })
    expect(s.own().injectedBuffs).toEqual([expect.objectContaining({ stat: 'DMG_PERCENT', value: -0.36, target: 'self' })])
    s.act.skill!.use()
    expect(s.own().injectedBuffs).toBeUndefined()
    expect(s.own().characterConditionals).toMatchObject({ skillOvertoneBuff: true, teamBEBuff: true, ultFieldActive: false })
  })

  it('Ultimate: costs 130, +5, a Zone for 2 of her turns counted at their starts; ultFieldActive for her and the team', () => {
    const s = setup({ rmSpd: 100, dpsSpd: 1, enemySpd: 1, cycles: 3 })
    s.ult()
    expect(s.energy()).toBe(5)
    expect(s.read('zone_turns')).toBe(2)
    expect(s.told().ultFieldActive).toBe(true)
    expect(s.own().characterConditionals!.ultFieldActive).toBe(true)
    const zoneAtStart: boolean[] = []
    s.battle.timeline.bus.on('turnEnd', (t) => {
      if (t.unit === 'rm') zoneAtStart.push(s.battle.timeline.modifiers.has('rm', ZONE_MODIFIER))
    })
    s.battle.run()
    // Her first turn: 2 -> 1 at its start (still up at its end); her second turn: gone at its start.
    expect(zoneAtStart.slice(0, 2)).toEqual([true, false])
    expect(s.told().ultFieldActive).toBe(false)
  })

  it('Weakness Break Efficiency +50% under Overtone: a teammate\'s 30-toughness hit removes 45', () => {
    const s = setup()
    s.battle.member('dps').instance.actions.basic!.use()
    expect(s.battle.enemies.toughness('enemy1')).toBe(450)
    s.act.skill!.use()
    s.battle.member('dps').instance.actions.basic!.use()
    expect(s.battle.enemies.toughness('enemy1')).toBe(450 - 45)
  })
})

describe('Ruan Mei: Talent', () => {
  it('teammates\' SPD +10% (timeline modifier, Fribbels teamSpdBuff), not hers; gone when she is downed', () => {
    const s = setup({ rmSpd: 100, dpsSpd: 120 })
    s.battle.member('rm').instance.onBattleStart!({ techniques: false })
    expect(s.battle.timeline.spd('dps')).toBeCloseTo(132, 9)
    expect(s.battle.timeline.spd('rm')).toBeCloseTo(100, 9)
    expect(s.battle.timeline.modifiers.has('rm', SPD_MODIFIER)).toBe(false)
    expect(s.told().teamSpdBuff).toBe(true)
    s.battle.party.knockDown('rm')
    expect(s.battle.timeline.spd('dps')).toBeCloseTo(120, 9)
    expect(s.told()).toMatchObject({ teamSpdBuff: false, teamBEBuff: false })
  })

  it('memosprites get the SPD too, at battle start and when added later; gone when she is downed (config: OnListenCharacterCreate)', () => {
    const s = setup({ rmSpd: 100, dpsSpd: 120 })
    const memo = (id: string) => ({ id, owner: 'dps', name: 'x', maxHp: 100, baseAggro: 4, baseSpd: 200, takeTurn: () => undefined })
    s.battle.addMemosprite(memo('dps.a'))
    s.battle.member('rm').instance.onBattleStart!({ techniques: false })
    expect(s.battle.timeline.spd('dps.a')).toBeCloseTo(220, 9)
    s.battle.addMemosprite(memo('dps.b'))
    expect(s.battle.timeline.spd('dps.b')).toBeCloseTo(220, 9)
    s.battle.party.knockDown('rm')
    expect(s.battle.timeline.spd('dps.a')).toBeCloseTo(200, 9)
    s.battle.removeMemosprite('dps.b')
    s.battle.addMemosprite(memo('dps.b'))
    expect(s.battle.timeline.spd('dps.b')).toBeCloseTo(200, 9)
  })

  it('her Basic ATK reads her Break Effect right before the hit (Candle Lights taken back at the current value)', () => {
    // Her Break Effect is 130% while the Zone is up, 180% without it.
    const s = setup({ be: (r) => (r.attacker.characterConditionals?.ultFieldActive === true ? 1.3 : 1.8) })
    s.battle.member('rm').instance.onBattleStart!({ techniques: false })
    s.ult()
    expect(s.read('break_effect')).toBeCloseTo(1.3, 12)
    // The Zone goes without an action of hers: her Break Effect is 180% again, but the last read is still 130%.
    s.battle.timeline.modifiers.remove('rm', ZONE_MODIFIER)
    s.requests.length = 0
    s.act.basic!.use()
    const basic = s.requests.filter((r) => r.attacker.characterId === '1303' && r.injectedBuffs !== undefined)
    // The last request is the hit's (the read before it asks for her stats with the old value, which does not change her BE).
    expect(basic.at(-1)!.injectedBuffs).toEqual([expect.objectContaining({ stat: 'DMG_PERCENT', value: -0.36 })])
  })

  it('an ally\'s break: she deals 120% of her Ice Break DMG to that enemy (her kernel BREAK against it, broken)', () => {
    const s = setup({ toughness: 30, enemies: 3, parts: () => [{ shape: 'aoe', scaling: 1, hit: 0, toughness: 30 }] })
    s.battle.member('dps').instance.actions.basic!.use()
    const talent = s.breaks(TALENT_BREAK)
    expect(talent.map((d) => d.enemy).sort()).toEqual(['enemy1', 'enemy2', 'enemy3'])
    for (const d of talent) expect(d.damage).toBeCloseTo(1.2 * RM_BREAK, 9)
    // E3 would be 132%: the multiple comes from the scalings.
    expect(ruanMeiScalings(3).talentBreak * RM_BREAK).toBeCloseTo(1320, 9)
  })

  it('her own break counts too ("allies"); nothing when she is downed', () => {
    const own = setup({ toughness: 30 })
    own.act.basic!.use()
    expect(own.breaks(TALENT_BREAK)).toHaveLength(1)
    const downed = setup({ toughness: 30 })
    downed.battle.party.knockDown('rm')
    downed.battle.member('dps').instance.actions.basic!.use()
    expect(downed.log.filter((l) => l.type === 'weaknessBroken')).toHaveLength(1)
    expect(downed.breaks(TALENT_BREAK)).toHaveLength(0)
  })
})

describe('Ruan Mei: Thanatoplum Rebloom', () => {
  /** Ruan Mei too slow to act; the teammate (SPD 400) breaks the 30-toughness enemy at 25 AV. */
  const rebloomSetup = (o: { zone?: boolean, be?: number, parts?: () => HitPart[], enemies?: number, cycles?: number } = {}) => {
    const s = setup({ rmSpd: 1, dpsSpd: 400, toughness: 30, be: o.be ?? 1.8, enemies: o.enemies ?? 1, cycles: o.cycles ?? 1, ...(o.parts !== undefined && { parts: o.parts }) })
    if (o.zone !== false) s.ult()
    return s
  }
  const FIRST_ENEMY_TURN = 12_500 / ENEMY_SPD

  it('an attack in the Zone puts it on the enemy; at its recovery the enemy stays broken, takes 50% of her Break DMG, and acts 46% later', () => {
    const s = rebloomSetup()
    s.battle.run()
    expect(s.log.map((l) => l.type).slice(0, 4)).toEqual(['weaknessBroken', 'enemyTurnSkipped', 'toughnessRecovered', 'enemyAttack'])
    expect(s.log[1]!.detail).toBe('break-extended')
    expect(s.log[1]!.at).toBeCloseTo(FIRST_ENEMY_TURN, 6)
    expect(s.log[2]!.at).toBeCloseTo(FIRST_ENEMY_TURN + 4600 / ENEMY_SPD, 6)
    const rebloom = s.breaks(THANATOPLUM_BREAK)
    expect(rebloom).toHaveLength(1)
    expect(rebloom[0]!.damage).toBeCloseTo(0.5 * RM_BREAK, 9)
  })

  it('the delay follows her Break Effect (100%: 30%)', () => {
    const s = rebloomSetup({ be: 1.0 })
    s.battle.run()
    expect(s.log[2]!.at - s.log[1]!.at).toBeCloseTo(3000 / ENEMY_SPD, 6)
  })

  it('without the Zone nothing is applied: the enemy recovers at its turn', () => {
    const s = rebloomSetup({ zone: false })
    s.battle.run()
    expect(s.log.map((l) => l.type).slice(0, 3)).toEqual(['weaknessBroken', 'toughnessRecovered', 'enemyAttack'])
    expect(s.breaks(THANATOPLUM_BREAK)).toHaveLength(0)
  })

  it('once per break: after it triggers the enemy cannot get it again until it recovers; then a new attack in the Zone re-applies it', () => {
    const s = rebloomSetup({ cycles: 3 })
    // Keep the Zone up for the whole run (she never acts at SPD 1, so it does not count down anyway).
    s.battle.run()
    const types = s.log.map((l) => l.type)
    // The teammate keeps hitting while the enemy is held (no new Rebloom), then breaks it again after it recovers: a second hold.
    const skips = s.log.filter((l) => l.type === 'enemyTurnSkipped')
    const recoveries = s.log.filter((l) => l.type === 'toughnessRecovered')
    expect(skips.length).toBeGreaterThanOrEqual(2)
    // Every hold is followed by a recovery before the next hold.
    let held = false
    for (const t of types) {
      if (t === 'enemyTurnSkipped') {
        expect(held).toBe(false)
        held = true
      }
      if (t === 'toughnessRecovered') held = false
    }
    expect(recoveries.length).toBeGreaterThanOrEqual(skips.length)
    expect(s.breaks(THANATOPLUM_BREAK)).toHaveLength(skips.length)
  })

  it('stays on the enemy after the Zone ends', () => {
    const s = rebloomSetup()
    s.battle.member('dps').instance.actions.basic!.use()
    expect(s.read('rebloom_count')).toBe(1)
    s.battle.timeline.modifiers.remove('rm', ZONE_MODIFIER)
    s.battle.run()
    expect(s.breaks(THANATOPLUM_BREAK)).toHaveLength(1)
  })

  it('a break a mechanic ends (resetToughness): its Break DMG at once, Rebloom gone, no delay (config: OnEndBreak)', () => {
    const s = rebloomSetup()
    s.battle.member('dps').instance.actions.basic!.use()
    expect(s.read('rebloom_count')).toBe(1)
    const gauge = s.battle.timeline.gauge('enemy1')
    s.battle.enemies.resetToughness('enemy1')
    const rebloom = s.breaks(THANATOPLUM_BREAK)
    expect(rebloom).toHaveLength(1)
    // The break has ended when it is dealt: her Break DMG against an enemy that is not broken.
    expect(rebloom[0]!.damage).toBeCloseTo(0.5 * RM_BREAK * 0.9, 9)
    expect(s.read('rebloom_count')).toBe(0)
    expect(s.battle.timeline.gauge('enemy1')).toBe(gauge)
    // The next break is a normal one (Rebloom is applied again by that attack in the Zone, and holds at the recovery once).
    s.battle.run()
    expect(s.breaks(THANATOPLUM_BREAK)).toHaveLength(2)
    expect(s.log.filter((l) => l.detail === 'break-extended')).toHaveLength(1)
  })

  it('is removed when she is downed (RemoveWhenCasterDead): no hold, no Break DMG', () => {
    const s = rebloomSetup()
    s.battle.member('dps').instance.actions.basic!.use()
    expect(s.read('rebloom_count')).toBe(1)
    s.battle.party.knockDown('rm')
    s.battle.run()
    expect(s.log.some((l) => l.detail === 'break-extended')).toBe(false)
    expect(s.breaks(THANATOPLUM_BREAK)).toHaveLength(0)
  })

  it('a random-target part puts it only on enemies hit with a chance of 50% or more', () => {
    // One bounce hit on 3 enemies: each is hit with chance 1/3, so none gets Rebloom.
    const one = rebloomSetup({ enemies: 3, parts: () => [{ shape: 'bounce', scaling: 1, hit: 0, hits: 1, toughness: 0 }] })
    one.battle.member('dps').instance.actions.basic!.use()
    expect(one.read('rebloom_count')).toBe(0)
    // Three bounce hits on 3 enemies: 1 - (2/3)^3 = 0.70 each, so all three get it.
    const three = rebloomSetup({ enemies: 3, parts: () => [{ shape: 'bounce', scaling: 1, hit: 0, hits: 3, toughness: 0 }] })
    three.battle.member('dps').instance.actions.basic!.use()
    expect(three.read('rebloom_count')).toBe(3)
  })
})

describe('Ruan Mei: Technique and Days Wane', () => {
  it('Technique: her Skill inserted at battle entry, no Skill Point, 30 energy, Overtone; an action of kind skill', () => {
    const s = setup({ techniques: true, rmSpd: 100, dpsSpd: 1, enemySpd: 1, cycles: 1 })
    const actions: EngineEvents['actionUsed'][] = []
    s.battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
    let firstTurn: { energy: number, sp: number, overtone: number } | undefined
    s.battle.timeline.bus.on('turnStart', (t) => {
      if (t.unit === 'rm' && firstTurn === undefined) firstTurn = { energy: s.energy(), sp: s.battle.skillPoints, overtone: s.read('overtone_turns') as number }
    })
    s.battle.run()
    expect(actions[0]).toMatchObject({ actor: 'rm', kind: 'skill', at: 0, skillPointsBefore: 3, skillPointsAfter: 3 })
    // 30 from the Skill, then Days Wane's 5 at her turn start (listeners before the countdown: Overtone still 3).
    expect(firstTurn).toEqual({ energy: 35, sp: 3, overtone: 3 })
  })

  it('no Technique: no inserted Skill', () => {
    const s = setup({ techniques: false, rmSpd: 100, dpsSpd: 1 })
    const actions: EngineEvents['actionUsed'][] = []
    s.battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
    s.battle.run()
    expect(actions[0]!.kind).toBe('basic')
  })

  it('Days Wane: 5 energy at the start of each of her turns, scaled by ERR', () => {
    const s = setup({ rmSpd: 100, dpsSpd: 120, enemySpd: 1, cycles: 2, energyRegen: 0.2, policy: [{ unit: 'rm', use: 'skill', when: [] }, { unit: 'rm', use: 'basic', when: [] }, { unit: 'dps', use: 'basic', when: [] }] })
    const atStart: number[] = []
    s.battle.timeline.bus.on('turnStart', (t) => {
      if (t.unit === 'rm') atStart.push(s.energy())
    })
    s.battle.run()
    // Turn 1: 0 + 5 x 1.2 = 6 (read after her listener). Then a Skill (30 x 1.2 = 36): turn 2 starts at 42 + 6 = 48.
    expect(atStart[0]).toBeCloseTo(6, 9)
    expect(atStart[1]).toBeCloseTo(48, 9)
  })
})
