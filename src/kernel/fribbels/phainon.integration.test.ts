import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { AGroundedAscent } from '../../equipment/aGroundedAscent'
import { ArcadiaOfWovenDreams } from '../../equipment/arcadiaOfWovenDreams'
import { createRegistry, EQUIPMENT, resolveEquipment } from '../../equipment/index'
import { ThusBurnsTheDawn } from '../../equipment/thusBurnsTheDawn'
import { WavestriderCaptain } from '../../equipment/wavestriderCaptain'
import { BIDE_MODIFIER, khaslanaClockId, Phainon, phainonScalings } from '../../kits/phainon'
import { Sunday } from '../../kits/sunday'
import type { DamageKernel, DamageRequest, DamageResult, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Phainon through the real kernel, with Sunday (A Grounded Ascent) as the teammate. What these pin:
 * - Every action's damage is Fribbels' own hit for the request the battle sent, times the text's multiple over Fribbels' (1, 3
 *   and 5 enemies): Basic ATK and Skill (BASIC / SKILL hit 0, normal form), Bloodthorn Ferry (BASIC hit 0, transformed), Stardeath
 *   Verdict with 4 Scourge (SKILL hit 0, FOUNDATION: the full 1170% over the enemies), the Counter (FUA hit 0 x (1 + 20% x stacks))
 *   and the final hit (ULT hit 0, 960% split).
 * - With every one of his own effects up (transformed, the Talent's CRIT DMG from Sunday's Skill, E1's CRIT DMG, Blazing Sun), his
 *   request prices exactly as Fribbels' own defaults for him and his light cone (`atkBuffStacks` laid at 1: no transformation has
 *   ended yet, where Fribbels assumes 2).
 * - Sunday's Hymn (A Grounded Ascent) reaches his price as 15% DMG per stack.
 */

const phainonBuild: KernelBuild = {
  relicSet1: Sets.WavestriderCaptain,
  relicSet2: Sets.WavestriderCaptain,
  ornamentSet: Sets.ArcadiaOfWovenDreams,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Physical_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.CR]: 12, [Stats.CD]: 10 },
}
const sundayBuild: KernelBuild = {
  relicSet1: Sets.SacerdosRelivedOrdeal,
  relicSet2: Sets.SacerdosRelivedOrdeal,
  ornamentSet: Sets.LushakaTheSunkenSeas,
  body: Stats.CD,
  feet: Stats.SPD,
  planarSphere: Stats.HP_P,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.CD]: 12, [Stats.SPD]: 8, [Stats.RES]: 4 },
}
// Toughness out of reach: a break would change the request between the action and the check (the broken state prices 1.0, not 0.9).
const profile = { ...loadEnemyProfile('generic-moc'), toughness: 1e12 }
const REGISTRY = createRegistry([
  ...EQUIPMENT.lightCones.values(),
  ...EQUIPMENT.setsByName.values(),
  // Thus Burns the Dawn, A Grounded Ascent, Wavestrider Captain and Arcadia are registered in EQUIPMENT now.
])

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

const phainon = (eidolon: number): MemberSetup => {
  const unit = { characterId: '1408', lightConeId: '23044', eidolon, superimposition: 1 }
  return {
    key: 'phainon',
    kit: Phainon,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 106 },
    kernel: { unit, build: phainonBuild },
    equipment: resolveEquipment(unit, phainonBuild, REGISTRY),
  }
}
const sunday = (): MemberSetup => {
  const unit = { characterId: '1313', lightConeId: '23034', eidolon: 0, superimposition: 1 }
  return {
    key: 'sunday',
    kit: Sunday,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 96 },
    kernel: { unit, build: sundayBuild },
    equipment: resolveEquipment(unit, sundayBuild, REGISTRY),
  }
}

function setup(eidolon: number, enemies: number) {
  const spy = new Spy(kernel)
  const members = [phainon(eidolon), sunday()]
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
  for (const m of battle.members) m.instance.onBattleStart?.({ techniques: false })
  const ph = battle.member('phainon').instance
  const q = (name: string) => ph.quantities![name]!() as number
  /** Runs one action and returns its damage per ability. */
  const act = (who: string, action: string, target?: string) => {
    const from = dealt.length
    battle.member(who).instance.actions[action]!.use(target)
    const out: Record<string, number> = {}
    for (const d of dealt.slice(from)) out[d.ability] = (out[d.ability] ?? 0) + d.damage
    return out
  }
  /** Fribbels' own hit for the newest request of Phainon's. */
  const hit = (ability: string, index = 0, request = spy.last('1408')) => kernel.actionDamage(request).hits[ability]![index]!
  /** Phainon's Coreflame up to 12 with Skills (Skill Points topped up). */
  const charge = () => {
    while (q('coreflame') < 12) {
      battle.gainSkillPoints(1)
      act('phainon', 'skill')
    }
  }
  return { battle, spy, act, hit, charge, q, dealt }
}

const close = (actual: number | undefined, expected: number) => expect((actual ?? NaN) / expected).toBeCloseTo(1, 9)

describe('Phainon through the real kernel', () => {
  for (const enemies of [1, 3, 5]) {
    it(`normal form, ${enemies} enemies: Basic ATK and Skill are Fribbels' BASIC / SKILL hit 0 at the text's multiples`, () => {
      const t = setup(1, enemies)
      const basic = t.act('phainon', 'basic')
      const b = t.hit('BASIC')
      expect(t.spy.last('1408').attacker.characterConditionals!.transformedState).toBe(false)
      close(basic.BASIC, b.damage)
      expect(b.scaling).toBeCloseTo(1, 9)
      const skill = t.act('phainon', 'skill')
      const sk = t.hit('SKILL')
      expect(sk.scaling).toBeCloseTo(3, 9)
      const s = phainonScalings(1)
      close(skill.SKILL, (sk.damage / 3) * (s.skill + (enemies > 1 ? 2 * s.skillAdjacent : 0)))
    })

    it(`transformed, ${enemies} enemies: Ferry, Stardeath Verdict (4 Scourge), the Counter and the final hit`, () => {
      const t = setup(1, enemies)
      t.charge()
      t.act('phainon', 'ultimate')
      const s = phainonScalings(1)

      const ferry = t.act('phainon', 'bloodthorn_ferry')
      const b = t.hit('BASIC')
      expect(b.scaling).toBeCloseTo(2.5, 9)
      const adjacent = enemies === 1 ? 0 : 2
      close(ferry.BASIC, (b.damage / 2.5) * (s.ferry + adjacent * s.ferryAdjacent))

      const verdict = t.act('phainon', 'stardeath_verdict')
      const sk = t.hit('SKILL')
      // Fribbels' hit is the full 26 x 45% split over the enemies; every enemy takes that share.
      expect(sk.scaling).toBeCloseTo((26 * 0.45) / enemies, 9)
      close(verdict.SKILL, sk.damage * enemies)

      t.act('phainon', 'soulscorch_edict')
      // Soulscorch is still up at the start of an extra turn: the Counter, with the Edict's 1 stack (no enemy acted yet).
      t.battle.timeline.bus.emit('turnStart', { unit: 'phainon', serial: 9_999, index: 1, at: 0, cycle: 1, extra: true })
      const counter = t.dealt.filter((d) => d.ability === 'FUA').reduce((sum, d) => sum + d.damage, 0)
      const fua = t.hit('FUA')
      expect(fua.scaling).toBeCloseTo(0.4 + 4 * 0.3, 9)
      // Per enemy 40% AoE plus its share of the 4 x 30% bounces, x 1.2 for 1 stack.
      close(counter, (fua.damage / 1.6) * 1.2 * (0.4 * enemies + 4 * 0.3))

      // The countdown's 8th turn: the final hit (driven by hand; the battle's summon list is private).
      const clock = (t.battle as unknown as { summonMap: Map<string, { takeTurn: (turn: unknown) => void }> }).summonMap.get(khaslanaClockId('phainon'))!
      for (let k = 1; k <= 7; k++) clock.takeTurn({ unit: 'x', serial: 10_000 + k, index: k, at: 0, cycle: 1 })
      const before = t.dealt.length
      clock.takeTurn({ unit: 'x', serial: 10_008, index: 8, at: 0, cycle: 1 })
      const ult = t.dealt.slice(before).filter((d) => d.ability === 'ULT').reduce((sum, d) => sum + d.damage, 0)
      const u = t.hit('ULT', 0, t.spy.calls.filter((r) => r.attacker.characterId === '1408' && r.attacker.characterConditionals?.transformedState === true).at(-1))
      expect(u.scaling).toBeCloseTo(9.6, 9)
      close(ult, u.damage)
      expect(t.q('transformed')).toBe(false)
    })
  }

  it('with all his effects up, his request prices as Fribbels\' defaults (atkBuffStacks 1) and the switches are live', () => {
    const t = setup(1, 1)
    t.battle.gainSkillPoints(5)
    // Sunday's Skill on him twice: Talent CRIT DMG, Hymn x2, Wavestrider's Help x2, Coreflame.
    t.act('sunday', 'skill', 'phainon')
    t.battle.gainSkillPoints(1)
    t.act('sunday', 'skill', 'phainon')
    t.charge()
    t.act('phainon', 'ultimate')
    t.act('phainon', 'bloodthorn_ferry')
    const request = t.spy.last('1408')
    expect(request.attacker.characterConditionals).toMatchObject({
      transformedState: true, enhancedSkillType: 0, atkBuffStacks: 1, cdBuff: true, e1Buffs: true, spdBuff: false, cyreneSpecialEffect: false,
    })
    expect(request.attacker.lightConeConditionals).toEqual({ defPen: true, dmgBuff: true })
    expect(request.setConditionals).toEqual({ 'Wavestrider Captain': true, 'Arcadia of Woven Dreams': 1 })
    const defaults: DamageRequest = {
      ...request,
      attacker: { ...request.attacker, characterConditionals: { atkBuffStacks: 1 }, lightConeConditionals: undefined },
    }
    const ours = kernel.actionDamage(request).hits.BASIC![0]!.damage
    close(ours, kernel.actionDamage(defaults).hits.BASIC![0]!.damage)
  })

  it('a light cone of another Path (Dan Heng PT in In the Name of the World): its module\'s switches are dropped, not refused', () => {
    const unit = { characterId: '1414', lightConeId: '23004', eidolon: 0, superimposition: 1 }
    const request: DamageRequest = { attacker: unit, teammates: [], build: sundayBuild }
    const withSwitches: DamageRequest = { ...request, attacker: { ...unit, lightConeConditionals: { enemyDebuffedDmgBoost: true, skillAtkBoost: true } } }
    close(kernel.actionDamage(withSwitches).hits.BASIC![0]!.damage, kernel.actionDamage(request).hits.BASIC![0]!.damage)
    // A key the cone does not have is still a typo, on either Path.
    expect(() => kernel.actionDamage({ ...request, attacker: { ...unit, lightConeConditionals: { enemyDebuffedDmgBoostt: true } } })).toThrow(/Unknown conditional/)
    const typo: DamageRequest = { attacker: { characterId: '1408', lightConeId: '23044', eidolon: 0, superimposition: 1, lightConeConditionals: { dmgBufff: true } }, teammates: [], build: phainonBuild }
    expect(() => kernel.actionDamage(typo)).toThrow(/Unknown conditional "dmgBufff"/)
  })

  it('Sunday\'s Hymn reaches his price as 15% DMG per stack (A Grounded Ascent S1)', () => {
    const t = setup(1, 1)
    t.act('phainon', 'basic')
    const none = t.spy.last('1408')
    t.act('sunday', 'skill', 'phainon')
    t.act('phainon', 'basic')
    const one = t.spy.last('1408')
    const sundayIn = (r: DamageRequest) => r.teammates.find((m) => m.characterId === '1313')!
    expect(sundayIn(one).lightConeConditionals).toEqual({ dmgBuffStacks: 1 })
    // Same request with Hymn at 0 and a +15% DMG injected must price the same.
    const zero: DamageRequest = {
      ...one,
      teammates: one.teammates.map((m) => (m.characterId === '1313' ? { ...m, lightConeConditionals: { dmgBuffStacks: 0 } } : m)),
      injectedBuffs: [...(one.injectedBuffs ?? []), { stat: 'DMG_PERCENT', value: 0.15, target: 'team', label: 'Hymn' }],
    }
    close(kernel.actionDamage(one).hits.BASIC![0]!.damage, kernel.actionDamage(zero).hits.BASIC![0]!.damage)
    expect(sundayIn(none).lightConeConditionals).toEqual({ dmgBuffStacks: 0 })
  })
})

describe("Phainon's own numbers that Fribbels gates or does not hold (framework review-phainon-1408-2026-12-08)", () => {
  it("BaseSpeed (the countdown's speed, PH-H): the kernel's base SPD is 94 + Thus Burns the Dawn's AbilityProperty BaseSpeed 12 = 106", () => {
    // AvatarPromotionConfig SpeedBase 94; EquipmentSkillConfig 23044 Level 1 AbilityProperty BaseSpeed 12. The scenario runner gives
    // the member `stats.baseSpd` = this `baseSPD` (src/run/run.ts), which the kit reads for the countdown.
    const unit = (lightConeId: string) => ({ characterId: '1408', lightConeId, eidolon: 1, superimposition: 1 })
    expect(kernel.basicStats(unit('23044'), phainonBuild).baseSPD).toBe(106)
    // In the Name of the World (23004): no BaseSpeed property.
    expect(kernel.basicStats(unit('23004'), phainonBuild).baseSPD).toBe(94)
  })

  it("Bide in Flames (PH-R11): DMG +45% with a teammate Fribbels does not count as a sustain (Sunday), the same as Fribbels' own with one", () => {
    const t = setup(1, 1)
    t.charge()
    t.act('phainon', 'ultimate')
    t.act('phainon', 'bloodthorn_ferry')
    const off = t.spy.last('1408')
    t.battle.timeline.modifiers.apply({ id: BIDE_MODIFIER, target: 'phainon', source: 'phainon', duration: { turns: 4, tick: 'turnEnd' } })
    t.act('phainon', 'bloodthorn_ferry')
    const on = t.spy.last('1408')
    // Fribbels' switch is never sent on: its 0.45 needs Hyacine or an Abundance / Preservation teammate (`teamHasSustain`).
    expect(on.attacker.characterConditionals!.sustainDmgBuff).toBe(false)
    const price = (r: DamageRequest) => kernel.actionDamage(r).hits.BASIC![0]!.damage
    // With Sunday (Harmony) Fribbels' own switch adds nothing; the kit's DMG +45% does.
    const fribbelsOnly: DamageRequest = { ...on, attacker: { ...on.attacker, characterConditionals: { ...on.attacker.characterConditionals, sustainDmgBuff: true } }, injectedBuffs: off.injectedBuffs }
    close(price(fribbelsOnly), price(off))
    expect(price(on) / price(off)).toBeGreaterThan(1.1)
    // Where Fribbels does count a sustain (Fu Xuan, Preservation), the kit's injection prices exactly as Fribbels' own switch.
    const fx = { characterId: '1208', lightConeId: '21016', eidolon: 0, superimposition: 1 }
    const ours: DamageRequest = { ...on, teammates: [fx] }
    const theirs: DamageRequest = { ...fribbelsOnly, teammates: [fx] }
    close(price(ours), price(theirs))
    expect(price(theirs)).toBeGreaterThan(price({ ...off, teammates: [fx] }) * 1.1)
  })
})
