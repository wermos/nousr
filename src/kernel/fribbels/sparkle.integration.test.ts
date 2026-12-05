import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { EQUIPMENT, resolveEquipment } from '../../equipment/index'
import { Acheron } from '../../kits/acheron'
import { Sparkle, sparkleScalings } from '../../kits/sparkle'
import type { DamageKernel, DamageRequest, DamageResult, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Sparkle (buffed version 1, Fribbels 1306b1) through the real kernel. What these pin:
 * - Her own Basic ATK is Fribbels' BASIC hit 0 for the same state (E0, E1, E3; 1 and 3 enemies), with the multiple the text gives.
 * - Every buff she gives reaches the attacker's price with its live value, never Fribbels' defaults: the request the battle really
 *   sends is captured, and its price is compared with the same request carrying the text's numbers as injected buffs (K15a) on top of
 *   her switches all off. The Skill (CRIT DMG from her CRIT DMG, Nocturne's RES PEN), Nocturne's ATK, Figment, Cipher, E1's ATK and
 *   E2's DEF reduction; on a teammate (Acheron) and on herself.
 * Her standard equipment here: Dance! Dance! Dance! S5, Sacerdos' Relived Ordeal 4 pieces, Lushaka, the Sunken Seas.
 */

const sparkleBuild: KernelBuild = {
  relicSet1: Sets.SacerdosRelivedOrdeal,
  relicSet2: Sets.SacerdosRelivedOrdeal,
  ornamentSet: Sets.LushakaTheSunkenSeas,
  body: Stats.CD,
  feet: Stats.SPD,
  planarSphere: Stats.HP_P,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.CD]: 12, [Stats.SPD]: 8, [Stats.RES]: 4 },
}
const acheronBuild: KernelBuild = {
  relicSet1: Sets.PioneerDiverOfDeadWaters,
  relicSet2: Sets.PioneerDiverOfDeadWaters,
  ornamentSet: Sets.IzumoGenseiAndTakamaDivineRealm,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Lightning_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 12, [Stats.CD]: 8 },
}
const profile = loadEnemyProfile('generic-moc')
const SPARKLE_ID = '1306b1'
const DANCE = '21018'

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

/** Records every request the battle sends (the battle caches by request, so only distinct ones arrive). */
class Spy implements DamageKernel {
  calls: DamageRequest[] = []
  constructor(private readonly inner: DamageKernel) {}
  actionDamage(request: DamageRequest): DamageResult {
    this.calls.push(request)
    return this.inner.actionDamage(request)
  }
  last(characterId: string): DamageRequest {
    const found = [...this.calls].reverse().find((r) => r.attacker.characterId === characterId)
    if (!found) throw new Error(`no request for ${characterId}`)
    return found
  }
}

const sparkle = (eidolon: number): MemberSetup => {
  const unit = { characterId: SPARKLE_ID, lightConeId: DANCE, eidolon, superimposition: 5 }
  return {
    key: 'sparkle',
    kit: Sparkle,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 101 },
    kernel: { unit, build: sparkleBuild },
    equipment: resolveEquipment(unit, sparkleBuild, EQUIPMENT),
  }
}
const acheron = (): MemberSetup => {
  const unit = { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }
  return {
    key: 'acheron',
    kit: Acheron,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 101 },
    kernel: { unit, build: acheronBuild },
    equipment: resolveEquipment(unit, acheronBuild, EQUIPMENT),
  }
}

function setup(eidolon: number, options: { enemies?: number } = {}) {
  const spy = new Spy(kernel)
  const members = [sparkle(eidolon), acheron()]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: 2,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel: spy,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  const act = battle.member('sparkle').instance.actions
  return { battle, spy, dealt, members, act }
}

const sum = (dealt: EngineEvents['damageDealt'][], ability: string, attacker: string) =>
  dealt.filter((d) => d.ability === ability && d.attacker === attacker).reduce((total, d) => total + d.damage, 0)
const closeTo = (actual: number, expected: number) => expect(actual / expected).toBeCloseTo(1, 9)

const TEAMMATE_OFF = { skillBuffs: false, teammateCDValue: 0, cipherBuff: false, talentStacks: 0, teamAtkBuff: false, e2DefPen: false }
const SELF_OFF = { skillBuffs: false, cipherBuff: false, talentStacks: 0, teamAtkBuff: false, e1SpdBuff: false, e2DefPen: false }

const sparkleIn = (request: DamageRequest) => request.teammates.find((t) => t.characterId === SPARKLE_ID)!
const withSparkleOff = (request: DamageRequest): DamageRequest => ({
  ...request,
  teammates: request.teammates.map((t) => (t.characterId === SPARKLE_ID ? { ...t, characterConditionals: { ...TEAMMATE_OFF } } : t)),
})
const withBuffs = (request: DamageRequest, buffs: InjectedBuff[]): DamageRequest => ({
  ...request,
  injectedBuffs: [...(request.injectedBuffs ?? []), ...buffs],
})

interface TextState {
  eidolon: number
  /** The holder's Skill boost, with Sparkle's CRIT DMG it was given with. */
  skillCd?: number
  stacks: number
  cipher: boolean
}

/** What Sparkle gives the attacker, from the in-game text, as injected buffs. */
function textBuffs(s: TextState): InjectedBuff[] {
  const n = sparkleScalings(s.eidolon)
  const team = (stat: InjectedBuff['stat'], value: number): InjectedBuff => ({ stat, value, target: 'team', label: 'text' })
  const buffs: InjectedBuff[] = [team('ATK_PERCENT', 0.45)] // Nocturne
  if (s.skillCd !== undefined) {
    buffs.push(team('CRIT_DMG', n.skillCdShare * s.skillCd + n.skillCdFlat))
    buffs.push(team('RES_PEN', 0.1)) // Nocturne, for the holder
  }
  if (s.stacks > 0) buffs.push(team('VULNERABILITY', s.stacks * (n.figmentPerStack + (s.cipher ? n.cipherPerStack : 0))))
  if (s.cipher && s.eidolon >= 1) buffs.push(team('ATK_PERCENT', 0.4))
  if (s.eidolon >= 2 && s.stacks > 0) buffs.push(team('DEF_PEN', 0.1 * s.stacks))
  return buffs
}

describe("Sparkle's own hit, priced as Fribbels prices it", () => {
  it('Basic ATK equals the kernel number for the same state at E0, E1 and E3, on 1 and 3 enemies', () => {
    for (const eidolon of [0, 1, 3]) {
      for (const enemies of [1, 3]) {
        const { dealt, act, spy, battle } = setup(eidolon, { enemies })
        if (eidolon >= 1) battle.member('sparkle').instance.onBattleStart!({ techniques: false })
        act.basic!.use()
        const request = spy.last(SPARKLE_ID)
        expect(request.attacker.characterConditionals, `E${eidolon}`).toEqual({
          ...SELF_OFF,
          teamAtkBuff: true,
          e1SpdBuff: eidolon >= 1,
          e2DefPen: eidolon >= 2,
        })
        const expected = kernel.actionDamage(request)
        // A single-target hit: one enemy takes it, whatever the enemy count.
        expect(sum(dealt, 'BASIC', 'sparkle'), `E${eidolon} x${enemies}`).toBeCloseTo(expected.damage.BASIC!, 6)
        expect(expected.hits.BASIC).toHaveLength(1)
        expect(expected.hits.BASIC![0]!.scaling).toBeCloseTo(eidolon >= 3 ? 1.1 : 1.0, 12)
        // Nocturne's ATK on her own price is the text's 45%.
        const text = kernel.actionDamage(withBuffs({ ...request, attacker: { ...request.attacker, characterConditionals: { ...SELF_OFF, e1SpdBuff: eidolon >= 1 } } }, textBuffs({ eidolon, stacks: 0, cipher: false })))
        closeTo(expected.damage.BASIC!, text.damage.BASIC!)
      }
    }
  })

  it('the Skill on herself: her Basic ATK carries 24% of her CRIT DMG + 45% and 10% RES PEN', () => {
    for (const eidolon of [0, 3]) {
      const { act, spy, battle } = setup(eidolon)
      const cdBefore = battle.combatStats('sparkle').CD
      act.skill!.use('sparkle')
      act.basic!.use()
      const request = spy.last(SPARKLE_ID)
      expect(request.attacker.characterConditionals).toMatchObject({ skillBuffs: true, talentStacks: 1 })
      const live = kernel.actionDamage(request)
      const off = { ...request, attacker: { ...request.attacker, characterConditionals: { ...SELF_OFF } } }
      const text = kernel.actionDamage(withBuffs(off, textBuffs({ eidolon, skillCd: cdBefore, stacks: 1, cipher: false })))
      closeTo(live.damage.BASIC!, text.damage.BASIC!)
    }
  })
})

describe('what she gives a teammate reaches the price, live', () => {
  /** Sparkle acts as given on Acheron, then Acheron's Basic ATK is priced; returns the request. */
  function scenario(eidolon: number, steps: { skill?: boolean, ultimate?: boolean } = {}) {
    const s = setup(eidolon)
    if (steps.skill ?? true) s.act.skill!.use('acheron')
    if (steps.ultimate) {
      s.battle.party.setEnergy('sparkle', 110)
      s.act.ultimate!.use()
    }
    const cd = s.battle.combatStats('sparkle').CD
    s.spy.calls.length = 0
    s.battle.member('acheron').instance.actions.basic!.use()
    const request = s.spy.last('1308')
    return { ...s, request, cd }
  }

  it('the Skill: CRIT DMG from her live CRIT DMG, RES PEN, Nocturne and 1 Figment stack (E0, E2, E3)', () => {
    for (const eidolon of [0, 2, 3]) {
      const s = scenario(eidolon)
      const c = sparkleIn(s.request).characterConditionals!
      expect(c, `E${eidolon}`).toEqual({ ...TEAMMATE_OFF, skillBuffs: true, teammateCDValue: c.teammateCDValue, talentStacks: 1, teamAtkBuff: true, e2DefPen: eidolon >= 2 })
      expect(c.teammateCDValue).toBeCloseTo(s.cd, 9)
      expect(s.cd, 'a CRIT DMG build').toBeGreaterThan(1.5)
      const live = kernel.actionDamage(s.request)
      expect(sum(s.dealt, 'BASIC', 'acheron')).toBeCloseTo(live.damage.BASIC!, 6)
      const text = kernel.actionDamage(withBuffs(withSparkleOff(s.request), textBuffs({ eidolon, skillCd: s.cd, stacks: 1, cipher: false })))
      closeTo(live.damage.BASIC!, text.damage.BASIC!)
      // ... and not Fribbels' teammate defaults, which have every buff on (3 stacks, Cipher, a 250% CRIT DMG).
      const defaults = kernel.actionDamage({ ...s.request, teammates: s.request.teammates.map((t) => (t.characterId === SPARKLE_ID ? { ...t, characterConditionals: undefined } : t)) })
      expect(defaults.damage.BASIC).toBeGreaterThan(live.damage.BASIC! * 1.05)
    }
  })

  it('the Ultimate: Cipher raises each Figment stack by 6% (6.48% at E5), and E1 gives Cipher holders 40% ATK', () => {
    for (const eidolon of [0, 1, 2, 5]) {
      const s = scenario(eidolon, { ultimate: true })
      const c = sparkleIn(s.request).characterConditionals!
      expect(c, `E${eidolon}`).toMatchObject({ cipherBuff: true, skillBuffs: true, talentStacks: 1 })
      const live = kernel.actionDamage(s.request)
      const text = kernel.actionDamage(withBuffs(withSparkleOff(s.request), textBuffs({ eidolon, skillCd: s.cd, stacks: 1, cipher: true })))
      closeTo(live.damage.BASIC!, text.damage.BASIC!)
    }
  })

  it('three Figment stacks with Cipher and no Skill boost: Vulnerability 3 x 10%', () => {
    const s = setup(0)
    s.act.skill!.use('sparkle')
    s.act.skill!.use('sparkle')
    s.act.skill!.use('sparkle')
    s.battle.party.setEnergy('sparkle', 110)
    s.act.ultimate!.use()
    s.spy.calls.length = 0
    s.battle.member('acheron').instance.actions.basic!.use()
    const request = s.spy.last('1308')
    expect(sparkleIn(request).characterConditionals).toEqual({ ...TEAMMATE_OFF, cipherBuff: true, talentStacks: 3, teamAtkBuff: true })
    const live = kernel.actionDamage(request)
    const text = kernel.actionDamage(withBuffs(withSparkleOff(request), textBuffs({ eidolon: 0, stacks: 3, cipher: true })))
    closeTo(live.damage.BASIC!, text.damage.BASIC!)
  })
})
