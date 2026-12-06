import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { BrokenKeel } from '../../equipment/brokenKeel'
import { ButTheBattleIsntOver } from '../../equipment/butTheBattleIsntOver'
import { GeniusOfBrilliantStars } from '../../equipment/geniusOfBrilliantStars'
import { LushakaTheSunkenSeas } from '../../equipment/lushakaTheSunkenSeas'
import { PastAndFuture } from '../../equipment/pastAndFuture'
import { SacerdosRelivedOrdeal } from '../../equipment/sacerdosRelivedOrdeal'
import { TengokuLivestream } from '../../equipment/tengokuLivestream'
import { TheFinaleOfALie } from '../../equipment/theFinaleOfALie'
import { ThiefOfShootingMeteor } from '../../equipment/thiefOfShootingMeteor'
import { Archer } from '../../kits/archer'
import { Bronya } from '../../kits/bronya'
import { candleLightsDmg, RuanMei, TALENT_BREAK, THANATOPLUM_BREAK } from '../../kits/ruanMei'
import type { DamageKernel, DamageRequest, DamageResult, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Ruan Mei (1303, E0) and Bronya (1101, E3) through the real kernel, each with Archer (E0, The Finale of a Lie) as the teammate who
 * attacks. Their equipment is the account's sets: Ruan Mei Past and Future S5, Thief of Shooting Meteor 4 + Lushaka; Bronya But the
 * Battle Isn't Over S1, Sacerdos' Relived Ordeal 4 + Broken Keel. What these pin:
 * - Every switch the kits give Fribbels is a key it accepts, with live values, and what they give Archer equals the same request with
 *   the kit's switches off and the text's numbers injected (Ruan Mei: DMG +32% + Candle Lights, RES PEN +25%, Break Effect +20%, SPD
 *   +10%; Bronya: Skill DMG +66%, Military Might DMG +10%, Ultimate ATK +59.4% and CRIT DMG 16.8% x her CRIT DMG + 21.6%, Technique
 *   ATK +15%, Battlefield DEF +20%).
 * - Overtone's Weakness Break Efficiency reaches the kernel's `breakEfficiency` (+50%) on Archer's request.
 * - Ruan Mei's Talent and Thanatoplum Break DMG are 120% / 50% of her own kernel BREAK number against that enemy.
 * - Bronya's Ultimate snapshot is her basic (sheet) CRIT DMG, the kernel's `basicStats` (CriticalDamageBase); But the Battle Isn't Over's `postSkillDmgBuff` is Fribbels' +30%.
 */

const archerBuild: KernelBuild = {
  relicSet1: Sets.GeniusOfBrilliantStars,
  relicSet2: Sets.GeniusOfBrilliantStars,
  ornamentSet: Sets.TengokuLivestream,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Quantum_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.CR]: 12, [Stats.CD]: 10 },
}
const ruanMeiBuild: KernelBuild = {
  relicSet1: Sets.ThiefOfShootingMeteor,
  relicSet2: Sets.ThiefOfShootingMeteor,
  ornamentSet: Sets.LushakaTheSunkenSeas,
  body: Stats.ATK_P,
  feet: Stats.SPD,
  planarSphere: Stats.HP_P,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.BE]: 10, [Stats.SPD]: 6 },
}
const bronyaBuild: KernelBuild = {
  relicSet1: Sets.SacerdosRelivedOrdeal,
  relicSet2: Sets.SacerdosRelivedOrdeal,
  ornamentSet: Sets.BrokenKeel,
  body: Stats.CD,
  feet: Stats.SPD,
  planarSphere: Stats.Wind_DMG,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.CD]: 8, [Stats.SPD]: 6 },
}
const generic = loadEnemyProfile('generic-moc')
const BIG = 1e9

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

class Spy implements DamageKernel {
  calls: DamageRequest[] = []
  constructor(private readonly inner: DamageKernel) {}
  actionDamage(request: DamageRequest): DamageResult {
    this.calls.push(request)
    return this.inner.actionDamage(request)
  }
  last(characterId: string, where: (r: DamageRequest) => boolean = () => true): DamageRequest {
    const found = [...this.calls].reverse().find((r) => r.attacker.characterId === characterId && where(r))
    if (!found) throw new Error(`no request for ${characterId}`)
    return found
  }
}

const archer = (): MemberSetup => ({
  key: 'archer',
  kit: Archer,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: BIG, def: 1000, baseSpd: 105 },
  kernel: { unit: { characterId: '1015', lightConeId: '23056', eidolon: 0, superimposition: 1 }, build: archerBuild },
  equipment: { lightCone: TheFinaleOfALie, sets: [{ module: GeniusOfBrilliantStars, pieces: 4 }, { module: TengokuLivestream, pieces: 2 }] },
})
const ruanMei = (): MemberSetup => ({
  key: 'rm',
  kit: RuanMei,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: BIG, def: 1000, baseSpd: 104 },
  kernel: { unit: { characterId: '1303', lightConeId: '21025', eidolon: 0, superimposition: 5 }, build: ruanMeiBuild },
  equipment: { lightCone: PastAndFuture, sets: [{ module: ThiefOfShootingMeteor, pieces: 4 }, { module: LushakaTheSunkenSeas, pieces: 2 }] },
})
const BRONYA_UNIT = { characterId: '1101', lightConeId: '23003', eidolon: 3, superimposition: 1 }
const bronya = (): MemberSetup => ({
  key: 'bronya',
  kit: Bronya,
  eidolon: 3,
  affinitiveEidolon: false,
  stats: { maxHp: BIG, def: 1000, baseSpd: 99, effectRes: 0.2, critDmg: kernel.basicStats(BRONYA_UNIT, bronyaBuild).CD },
  kernel: { unit: BRONYA_UNIT, build: bronyaBuild },
  equipment: { lightCone: ButTheBattleIsntOver, sets: [{ module: SacerdosRelivedOrdeal, pieces: 4 }, { module: BrokenKeel, pieces: 2 }] },
})

function setup(support: MemberSetup, toughness = generic.toughness, techniques = false) {
  const spy = new Spy(kernel)
  const battle = new Battle({
    members: [archer(), support],
    policy: [
      { unit: 'archer', use: 'basic', when: [] },
      { unit: support.key, use: 'basic', when: [] },
    ],
    profile: { ...generic, toughness },
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 5, techniques },
    kernel: spy,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  return { battle, spy, dealt, act: battle.member(support.key).instance.actions }
}

const closeTo = (actual: number, expected: number) => expect(actual / expected).toBeCloseTo(1, 9)
const team = (stat: InjectedBuff['stat'], value: number): InjectedBuff => ({ stat, value, target: 'team', label: 'text' })
const withBuffs = (request: DamageRequest, buffs: InjectedBuff[]): DamageRequest => ({ ...request, injectedBuffs: [...(request.injectedBuffs ?? []), ...buffs] })
const entry = (request: DamageRequest, id: string) => request.teammates.find((t) => t.characterId === id)!
const withConditionals = (request: DamageRequest, id: string, characterConditionals: Record<string, boolean | number>): DamageRequest => ({
  ...request,
  teammates: request.teammates.map((t) => (t.characterId === id ? { ...t, characterConditionals } : t)),
})

describe('Ruan Mei through the kernel', () => {
  it('Skill + Ultimate: Archer\'s Basic ATK carries DMG +32% + Candle Lights, RES PEN +25%, Break Effect +20%, SPD +10%', () => {
    const { battle, spy, act } = setup(ruanMei())
    battle.member('rm').instance.onBattleStart!({ techniques: false })
    act.skill!.use()
    battle.party.setEnergy('rm', 130)
    act.ultimate!.use()
    battle.member('archer').instance.actions.basic!.use()
    const request = spy.last('1015')
    const be = battle.member('rm').instance.quantities!.break_effect!() as number
    closeTo(be, battle.combatStats('rm').BE)
    expect(be).toBeGreaterThan(1.2)
    const candle = candleLightsDmg(be)
    expect(entry(request, '1303').characterConditionals).toEqual({
      skillOvertoneBuff: true, teamSpdBuff: true, teamBEBuff: true, ultFieldActive: true, teamDmgBuff: candle, e2AtkBoost: false,
    })
    const off = withConditionals(request, '1303', { skillOvertoneBuff: false, teamSpdBuff: false, teamBEBuff: false, ultFieldActive: false, teamDmgBuff: 0, e2AtkBoost: false })
    const live = kernel.actionDamage(request)
    const text = kernel.actionDamage(withBuffs(off, [
      team('DMG_PERCENT', 0.32 + candle), team('RES_PEN', 0.25), team('BREAK_EFFECT', 0.2), team('SPD_PERCENT', 0.1),
    ]))
    closeTo(live.damage.BASIC!, text.damage.BASIC!)
    closeTo(live.stats.BE, text.stats.BE)
    closeTo(live.stats.SPD, text.stats.SPD)
    // Overtone's Weakness Break Efficiency: +50% on the teammate's request, none without it.
    expect(live.stats.breakEfficiency).toBeCloseTo(0.5, 12)
    expect(kernel.actionDamage(off).stats.breakEfficiency ?? 0).toBe(0)
  })

  it('Talent: an ally\'s break deals 120% of her own kernel BREAK against that (broken) enemy', () => {
    const { battle, dealt } = setup(ruanMei(), 30)
    battle.member('archer').instance.actions.basic!.use()
    const talent = dealt.filter((d) => d.ability === TALENT_BREAK)
    expect(talent).toHaveLength(1)
    const breakDmg = battle.kernelHits('rm', 'BREAK', talent[0]!.enemy).reduce((sum, h) => sum + h.damage, 0)
    expect(breakDmg).toBeGreaterThan(0)
    closeTo(talent[0]!.damage, 1.2 * breakDmg)
  })

  it('Thanatoplum Rebloom: at the recovery, 50% of her kernel BREAK, and the hold', () => {
    const { battle, dealt, act } = setup(ruanMei(), 30)
    battle.party.setEnergy('rm', 130)
    act.ultimate!.use()
    battle.member('archer').instance.actions.basic!.use()
    const enemy = battle.primary
    const breakDmg = battle.kernelHits('rm', 'BREAK', enemy).reduce((sum, h) => sum + h.damage, 0)
    battle.run()
    const rebloom = dealt.filter((d) => d.ability === THANATOPLUM_BREAK)
    expect(rebloom.length).toBeGreaterThanOrEqual(1)
    closeTo(rebloom[0]!.damage, 0.5 * breakDmg)
  })
})

describe('Bronya through the kernel', () => {
  const BRONYA_OFF = { teamDmgBuff: false, skillBuff: false, ultBuff: false, battleStartDefBuff: false, techniqueBuff: false, e2SkillSpdBuff: false, teammateCDValue: 0 }

  it('Skill on Archer + Ultimate + Technique (E3): DMG +66% +10%, ATK +59.4% +15%, CRIT DMG 16.8% x hers + 21.6%, DEF +20%', () => {
    const { battle, spy, act } = setup(bronya(), generic.toughness, true)
    battle.member('bronya').instance.onBattleStart!({ techniques: true })
    const sheetCd = kernel.basicStats(BRONYA_UNIT, bronyaBuild).CD
    act.skill!.use('archer')
    battle.party.setEnergy('bronya', 120)
    act.ultimate!.use()
    battle.member('archer').instance.actions.basic!.use()
    const request = spy.last('1015')
    const snap = entry(request, '1101').characterConditionals!.teammateCDValue as number
    closeTo(snap, sheetCd)
    expect(entry(request, '1101').characterConditionals).toEqual({
      teamDmgBuff: true, skillBuff: true, ultBuff: true, battleStartDefBuff: true, techniqueBuff: true, e2SkillSpdBuff: false, teammateCDValue: snap,
    })
    const live = kernel.actionDamage(request)
    const text = kernel.actionDamage(withBuffs(withConditionals(request, '1101', BRONYA_OFF), [
      team('DMG_PERCENT', 0.66 + 0.1), team('ATK_PERCENT', 0.594 + 0.15), team('CRIT_DMG', 0.168 * snap + 0.216), team('DEF_PERCENT', 0.2),
    ]))
    closeTo(live.damage.BASIC!, text.damage.BASIC!)
    closeTo(live.stats.ATK, text.stats.ATK)
    closeTo(live.stats.CD, text.stats.CD)
  })

  it('E2 (switch e2SkillSpdBuff) is SPD +30% in the kernel for the holder', () => {
    const { battle, spy, act } = setup(bronya())
    act.skill!.use('archer')
    battle.member('archer').instance.actions.basic!.use()
    battle.member('archer').instance.actions.basic!.use()
    const request = spy.last('1015')
    expect(entry(request, '1101').characterConditionals!.e2SkillSpdBuff).toBe(true)
    const live = kernel.actionDamage(request)
    const text = kernel.actionDamage(withBuffs(withConditionals(request, '1101', { ...entry(request, '1101').characterConditionals!, e2SkillSpdBuff: false }), [team('SPD_PERCENT', 0.3)]))
    closeTo(live.stats.SPD, text.stats.SPD)
  })

  it('But the Battle Isn\'t Over: the Skill target\'s postSkillDmgBuff is Fribbels\' +30% DMG', () => {
    const { battle, spy, act } = setup(bronya())
    act.skill!.use('archer')
    battle.run()
    const request = spy.last('1015', (r) => entry(r, '1101').lightConeConditionals?.postSkillDmgBuff === true)
    const live = kernel.actionDamage(request)
    const off = { ...request, teammates: request.teammates.map((t) => (t.characterId === '1101' ? { ...t, lightConeConditionals: { postSkillDmgBuff: false } } : t)) }
    const text = kernel.actionDamage(withBuffs(off, [team('DMG_PERCENT', 0.3)]))
    for (const ability of Object.keys(live.damage)) {
      if (!(live.damage[ability]! > 0)) continue
      closeTo(live.damage[ability]!, text.damage[ability]!)
    }
  })
})
