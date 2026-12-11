import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { EQUIPMENT, resolveEquipment } from '../../equipment/index'
import { Cerydra, CERYDRA_ADDITIONAL_HIT, cerydraScalings } from '../../kits/cerydra'
import { Phainon } from '../../kits/phainon'
import { LevelView, loadLevelTable, maxLevels } from '../../levels/levels'
import type { DamageKernel, DamageRequest, DamageResult, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Cerydra (1412) through the real kernel, with Phainon (1408) holding Military Merit. What these pin:
 * - Her Basic ATK and Ultimate are Fribbels' own BASIC / ULT hit for the request the battle sent (E0, E3, E4, E5; 1, 3 and 5 enemies).
 * - Her Merit Additional DMG (her own K23 extra hit, which Fribbels does not have) is priced per 100% of her ATK like her own Wind
 *   hits: the same per-100% price as her Basic ATK (her build has no Basic-ATK-only boost), times 60% (66% at E5, +300% at E6).
 * - Everything she gives the holder reaches its price with the text's numbers: the request with her live switches prices as the same
 *   request with her switches off and the text's buffs injected (K15a): ATK + 24% of her ATK, SPD +20 (Vici), E1 DEF ignored 16%,
 *   E2 DMG +40%, E6 RES PEN +20%; with Peerage, on Skill DMG: CRIT DMG +72%, RES PEN +10%, and E1's further 20% DEF ignored.
 *   The ATK value the kit reads is the kernel's ATK for her. Below the maximum level, the injected difference gives the level's value.
 * - The Forever Victual: each stack is +16% ATK at S5 (the request with 3 stacks has the ATK of 0 stacks plus 48% ATK).
 */

// 2 + 2 pieces: no Basic-ATK-only boost (Musketeer's 4 pieces would add 10% Basic ATK DMG), so her Basic ATK and her Additional DMG
// share one price per 100%.
const cerydraBuild: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.EagleOfTwilightLine,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.ATK_P,
  feet: Stats.SPD,
  planarSphere: Stats.Wind_DMG,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.ATK_P]: 12, [Stats.SPD]: 8, [Stats.CR]: 4 },
}
const phainonBuild: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Physical_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.CR]: 12, [Stats.CD]: 10 },
}
const profile = loadEnemyProfile('generic-moc')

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
  last(characterId: string): DamageRequest {
    const found = [...this.calls].reverse().find((r) => r.attacker.characterId === characterId)
    if (!found) throw new Error(`no request for ${characterId}`)
    return found
  }
}

const CERYDRA = '1412'
const PHAINON = '1408'

const cerydra = (eidolon: number, levels?: (e: number) => LevelView): MemberSetup => {
  const unit = { characterId: CERYDRA, lightConeId: '22005', eidolon, superimposition: 5 }
  return {
    key: 'cer',
    kit: Cerydra,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 104 },
    kernel: { unit, build: cerydraBuild },
    equipment: resolveEquipment(unit, cerydraBuild, EQUIPMENT),
    ...(levels && { levels: levels(eidolon) }),
  }
}
const phainon = (): MemberSetup => {
  const unit = { characterId: PHAINON, lightConeId: '23044', eidolon: 0, superimposition: 1 }
  return {
    key: 'ph',
    kit: Phainon,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 106 },
    kernel: { unit, build: phainonBuild },
    equipment: resolveEquipment(unit, phainonBuild, EQUIPMENT),
  }
}

function setup(eidolon: number, enemies = 3, levels?: (e: number) => LevelView) {
  const spy = new Spy(kernel)
  const members = [phainon(), cerydra(eidolon, levels)]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: enemies,
    weaknesses: 'all',
    cycles: 2,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel: spy,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  const act = (who: string, action: string, target?: string) => {
    const from = dealt.length
    battle.member(who).instance.actions[action]!.use(target)
    return dealt.slice(from)
  }
  const q = (name: string) => battle.member('cer').instance.quantities![name]!()
  return { battle, spy, dealt, act, q }
}

const sum = (list: EngineEvents['damageDealt'][], ability: string) => list.filter((d) => d.ability === ability).reduce((s, d) => s + d.damage, 0)
const close = (actual: number | undefined, expected: number) => expect((actual ?? NaN) / expected).toBeCloseTo(1, 9)

describe('her own hits, priced as Fribbels prices them', () => {
  it('Basic ATK: BASIC hit 0 for the request sent (E0, E3; 1, 3, 5 enemies), 100% / 110%', () => {
    for (const eidolon of [0, 3]) {
      for (const enemies of [1, 3, 5]) {
        const s = setup(eidolon, enemies)
        const dealt = s.act('cer', 'basic')
        const hit = kernel.actionDamage(s.spy.last(CERYDRA)).hits.BASIC![0]!
        expect(hit.scaling).toBeCloseTo(cerydraScalings(eidolon).basic, 12)
        close(sum(dealt, 'BASIC'), hit.damage)
      }
    }
  })

  it('Ultimate: ULT hit 0 on every enemy for the request sent (E0 240%, E4 480%, E5 499.2%)', () => {
    for (const [eidolon, multiple] of [[0, 2.4], [4, 4.8], [5, 4.992]] as const) {
      for (const enemies of [1, 3, 5]) {
        const s = setup(eidolon, enemies)
        s.battle.party.setEnergy('cer', 130)
        const dealt = s.act('cer', 'ultimate')
        const request = s.spy.calls.filter((r) => r.attacker.characterId === CERYDRA).find((r) => r.attacker.characterConditionals?.e4UltDmg === eidolon >= 4)!
        const hit = kernel.actionDamage(request).hits.ULT![0]!
        expect(hit.scaling).toBeCloseTo(multiple, 12)
        expect(dealt.filter((d) => d.ability === 'ULT')).toHaveLength(enemies)
        close(sum(dealt, 'ULT'), hit.damage * enemies)
      }
    }
  })

  it('the Merit Additional DMG: her own Additional hit, per 100% as her Basic ATK, at 60% (E5 66%, E6 366%)', () => {
    for (const [eidolon, multiple] of [[0, 0.6], [5, 0.66], [6, 3.66]] as const) {
      const s = setup(eidolon, 1)
      s.act('cer', 'skill', 'ph')
      const dealt = s.act('ph', 'basic')
      const extra = dealt.filter((d) => d.attacker === 'cer' && d.ability === 'EXTRA')
      expect(extra).toHaveLength(1)
      const request = s.spy.last(CERYDRA)
      expect(request.extraHits).toEqual([{ id: CERYDRA_ADDITIONAL_HIT, damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 }])
      const result = kernel.actionDamage(request)
      const own = result.hits.EXTRA![0]!
      const basic = result.hits.BASIC![0]!
      close(own.damage, basic.damage / basic.scaling!)
      close(extra[0]!.damage, own.damage * multiple)
    }
  })
})

describe('what she gives the holder reaches its price with the text\'s numbers', () => {
  const OFF = { militaryMerit: false, peerage: false, teammateATKValue: 0, spdBuff: false, cyreneSpecialEffect: false, e1DefPen: false, e2DmgBoost: false, e6Buffs: false }
  const withHerOff = (request: DamageRequest, buffs: InjectedBuff[]): DamageRequest => ({
    ...request,
    teammates: request.teammates.map((t) => (t.characterId === CERYDRA ? { ...t, characterConditionals: { ...OFF } } : t)),
    injectedBuffs: [...(request.injectedBuffs ?? []), ...buffs],
  })
  const team = (stat: InjectedBuff['stat'], value: number, extra: Partial<InjectedBuff> = {}): InjectedBuff => ({ stat, value, target: 'team', label: 'text', ...extra })

  /** The text's buffs on the holder. `skillDmg`: the request is for Skill DMG, where Peerage's buffs apply. */
  const textBuffs = (eidolon: number, atk: number, peerage: boolean, share = cerydraScalings(eidolon).talentAtk, cd = cerydraScalings(eidolon).peerageCd, pen = cerydraScalings(eidolon).peerageResPen) => {
    const buffs = [team('ATK', share * atk), team('UNCONVERTIBLE_ATK', share * atk), team('SPD', 20)]
    if (eidolon >= 1) buffs.push(team('DEF_PEN', 0.16))
    if (eidolon >= 2) buffs.push(team('DMG_PERCENT', 0.4))
    if (eidolon >= 6) buffs.push(team('RES_PEN', 0.2))
    if (peerage) {
      buffs.push(team('CRIT_DMG', cd, { damageType: 'SKILL' }), team('RES_PEN', pen, { damageType: 'SKILL' }))
      if (eidolon >= 1) buffs.push(team('DEF_PEN', 0.2, { damageType: 'SKILL' }))
    }
    return buffs
  }

  it('Merit (E0, E1, E2, E6): the holder\'s Basic ATK; her ATK value is the kernel\'s ATK for her', () => {
    for (const eidolon of [0, 1, 2, 6]) {
      const s = setup(eidolon)
      s.act('cer', 'skill', 'ph')
      s.act('ph', 'basic')
      const request = s.spy.calls.filter((r) => r.attacker.characterId === PHAINON).at(-1)!
      const given = request.teammates.find((t) => t.characterId === CERYDRA)!.characterConditionals!
      expect(given).toMatchObject({ militaryMerit: true, peerage: false, spdBuff: true })
      const atk = given.teammateATKValue as number
      close(s.battle.combatStats('cer').ATK, atk)
      expect(atk).toBeGreaterThan(2000)
      const live = kernel.actionDamage(request).damage.BASIC!
      const text = kernel.actionDamage(withHerOff(request, textBuffs(eidolon, atk, false))).damage.BASIC!
      close(live, text)
      // Not a trivial equality: without her it is less.
      expect(kernel.actionDamage(withHerOff(request, [])).damage.BASIC!).toBeLessThan(live * 0.99)
    }
  })

  it('Peerage (E0, E1): the holder\'s Skill DMG gets the Skill-only CRIT DMG, RES PEN (and E1 DEF ignored)', () => {
    for (const eidolon of [0, 1]) {
      const s = setup(eidolon)
      s.act('cer', 'skill', 'ph')
      while ((s.q('charge') as number) < 6) s.act('ph', 'basic')
      expect(s.q('peerage')).toBe(true)
      const from = s.spy.calls.length
      s.act('ph', 'skill')
      const request = s.spy.calls.slice(from).find((r) => r.attacker.characterId === PHAINON)!
      const given = request.teammates.find((t) => t.characterId === CERYDRA)!.characterConditionals!
      expect(given).toMatchObject({ militaryMerit: true, peerage: true })
      const atk = given.teammateATKValue as number
      const live = kernel.actionDamage(request).damage.SKILL!
      close(live, kernel.actionDamage(withHerOff(request, textBuffs(eidolon, atk, true))).damage.SKILL!)
      // Peerage's buffs do not reach his Basic ATK.
      close(kernel.actionDamage(request).damage.BASIC!, kernel.actionDamage(withHerOff(request, textBuffs(eidolon, atk, false))).damage.BASIC!)
    }
  })

  it('below the maximum level (Talent Lv8 22.5%, Skill Lv8 63% / 9.5%), the injected difference gives the level\'s numbers', () => {
    const table = loadLevelTable(CERYDRA, 0)!
    const levels = (e: number) => {
      const full = maxLevels(table, e)
      return new LevelView(table, { ...full, abilities: { ...full.abilities, talent: 8, skill: 8 } }, e)
    }
    const s = setup(0, 3, levels)
    s.act('cer', 'skill', 'ph')
    while ((s.q('charge') as number) < 6) s.act('ph', 'basic')
    const from = s.spy.calls.length
    s.act('ph', 'skill')
    const request = s.spy.calls.slice(from).find((r) => r.attacker.characterId === PHAINON)!
    const atk = request.teammates.find((t) => t.characterId === CERYDRA)!.characterConditionals!.teammateATKValue as number
    // Her injected level differences stay in the request; the text side lays the level's full values on top of her switches off.
    const own = (request.injectedBuffs ?? []).filter((b) => !b.label?.startsWith('Cerydra'))
    const text = { ...withHerOff({ ...request, injectedBuffs: own }, textBuffs(0, atk, true, 0.225, 0.63, 0.095)) }
    close(kernel.actionDamage(request).damage.SKILL!, kernel.actionDamage(text).damage.SKILL!)
  })
})

describe('The Forever Victual (S5)', () => {
  it('each stack is +16% ATK: 3 Skills give the ATK of 0 stacks plus 48% ATK', () => {
    const s = setup(0)
    s.act('cer', 'basic')
    const before = s.spy.last(CERYDRA)
    expect(before.attacker.lightConeConditionals).toEqual({ atkStacks: 0 })
    for (let i = 0; i < 3; i++) {
      s.battle.gainSkillPoints(1)
      s.act('cer', 'skill', 'ph')
    }
    s.act('cer', 'basic')
    const after = s.spy.last(CERYDRA)
    expect(after.attacker.lightConeConditionals).toEqual({ atkStacks: 3 })
    const withStacks = kernel.actionDamage(after).stats.ATK
    const injected = kernel.actionDamage({ ...after, attacker: { ...after.attacker, lightConeConditionals: { atkStacks: 0 } }, injectedBuffs: [...(after.injectedBuffs ?? []), { stat: 'ATK_PERCENT', value: 0.48, target: 'self', label: 'text' }] }).stats.ATK
    close(withStacks, injected)
  })
})
