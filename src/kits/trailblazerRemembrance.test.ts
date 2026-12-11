import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { LightConeModule } from '../equipment/equipment'
import { BLINK_DMG, VictoryInABlink } from '../equipment/victoryInABlink'
import { LevelView, loadLevelTable, maxLevels, type MemberLevels } from '../levels/levels'
import type { StageModeSetup } from '../modes/mode'
import { Archer } from './archer'
import type { Kit } from './kit'
import {
  makeTrailblazerRemembrance,
  memId,
  SUPPORT_MODIFIER,
  TrailblazerRemembrance,
  trailblazerRemembranceLevelled,
  trailblazerRemembranceScalings,
} from './trailblazerRemembrance'

// Trailblazer (Remembrance) (8008) with a fake kernel. Members: 'rmc' (SPD 50, Max HP 3,000, CRIT DMG 150%, no Energy Regeneration
// Rate, so energy is unscaled), 'a' (an ally with 220 Max Energy, the Support target by default) and 'b' (an ally with 0 Max Energy).
// Enemies: 3, SPD 1, idle (they never act in these tests). Prices per 100%: her BASIC hit 0 1,000 and hit 1 (Mem's half of the
// Enhanced Basic ATK) 2,000; ULT 3,000; MEMO_SKILL 500; an ally's BASIC 1,000.

const RMC = 'rmc'
const MEM = memId(RMC)
const RMC_HP = 3000
const IDLE: EnemyAttack = { id: 'idle', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'enhance' }
const profile: EnemyProfile = { id: 'idle', level: 95, atk: 100, spd: 1, hp: 1e12, toughness: 600, res: 0, controlRes: 0, attacks: [IDLE], pattern: [IDLE] }
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

function makeKernel(requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      if (request.attacker.characterId !== '8008') return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] })
      const enhanced = request.attacker.characterConditionals?.enhancedBasic === true
      return fakeResult({
        BASIC: enhanced ? [{ damage: 1000, scaling: 1 }, { damage: 2000, scaling: 1 }] : [{ damage: 1000, scaling: 1 }],
        ULT: [{ damage: 3000, scaling: 1 }],
        MEMO_SKILL: [{ damage: 500, scaling: 1 }],
      })
    },
  }
}

/** An ally with a Basic ATK and `maxEnergy`. */
const ally = (maxEnergy: number): Kit => ({
  characterId: 'ally',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () =>
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }),
          ),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

/** A memosprite owner for E2: 'summon' puts 'o.sprite' (no SPD) on the field, 'sprite' makes it act. */
const owner: Kit = {
  characterId: 'owner',
  path: 'Remembrance',
  element: 'Wind',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) },
      summon: {
        kind: 'skill',
        canUse: () => true,
        use: () => battle.addMemosprite({ id: 'o.sprite', owner: self.key, name: 'sprite', maxHp: 100, baseAggro: 1, takeTurn: () => {} }),
      },
      sprite: { kind: 'skill', canUse: () => true, use: () => battle.performAction('o.sprite', 'sprite', 'skill', () => {}) },
      spriteFollowUp: { kind: 'skill', canUse: () => true, use: () => battle.performAction('o.sprite', 'spriteFollowUp', 'followUp', () => {}) },
      pet: {
        kind: 'skill',
        canUse: () => true,
        use: () => {
          if (!battle.isSummon('o.pet')) battle.addSummon({ id: 'o.pet', owner: self.key, baseSpd: 1, takeTurn: () => {} })
          battle.performAction('o.pet', 'pet', 'skill', () => {})
        },
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const member = (key: string, kit: Kit, eidolon: number, baseSpd: number, id: string, critDmg?: number): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: key === RMC ? RMC_HP : 5000, def: 1000, baseSpd, energyRegen: 0, ...(critDmg !== undefined && { critDmg }) },
  kernel: { unit: { characterId: id, lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
})

interface Options {
  /** Max Energy of ally 'a' (default 220). */
  aEnergy?: number
  kit?: Kit
  techniques?: boolean
  battleStart?: boolean
  withOwner?: boolean
  /** A light cone module she wears, at S5. */
  lightCone?: LightConeModule
  /** Her levels (a view on data/levels/8008.json); left out: everything at maximum. */
  levels?: LevelView
}

function setup(eidolon = 6, options: Options = {}) {
  const requests: DamageRequest[] = []
  const rmc: MemberSetup = { ...member(RMC, options.kit ?? TrailblazerRemembrance, eidolon, 50, '8008', 1.5), ...(options.levels && { levels: options.levels }) }
  const members = [
    options.lightCone
      ? { ...rmc, equipment: { lightCone: options.lightCone, sets: [] }, kernel: { ...rmc.kernel, unit: { ...rmc.kernel.unit, lightConeId: options.lightCone.id, superimposition: 5 } } }
      : rmc,
    member('a', ally(options.aEnergy ?? 220), 0, 10, 'ally'),
    member('b', ally(0), 0, 10, 'ally'),
    ...(options.withOwner ? [member('o', owner, 0, 10, 'owner')] : []),
  ]
  const arg: BattleSetup = {
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: options.techniques ?? false },
    kernel: makeKernel(requests),
  }
  const battle = new Battle(arg)
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const attacks: EngineEvents['attackResolved'][] = []
  battle.timeline.bus.on('attackResolved', (a) => attacks.push(a))
  if (options.battleStart) for (const m of battle.members) m.instance.onBattleStart?.({ techniques: options.techniques ?? false })
  const self = battle.member(RMC).instance
  const q = (name: string) => self.quantities![name]!()
  return { battle, requests, dealt, actions, attacks, q }
}
type Setup = ReturnType<typeof setup>
const use = (t: Setup, who: string, action: string) => t.battle.member(who).instance.actions[action]!.use()
const total = (t: Setup, ability: string) => t.dealt.filter((d) => d.ability === ability).reduce((s, d) => s + d.damage, 0)
const energy = (t: Setup, who = RMC) => t.battle.party.get(who).energy
const step = (battle: Battle) => battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
/** Steps the timeline until `unit` has taken a turn. */
function stepUntil(t: Setup, unit: string): void {
  for (let i = 0; i < 20; i++) {
    const s = step(t.battle)
    if (s.kind === 'turn' && s.unit === unit) return
  }
  throw new Error(`${unit} took no turn in 20 steps`)
}
/** The last request in which `attacker` attacked, and what RMC told the kernel there as a teammate. */
const lastTeammate = (t: Setup, attacker: string) => {
  const r = [...t.requests].reverse().find((x) => x.attacker.characterId === attacker)!
  return r.teammates.find((m) => m.characterId === '8008')!.characterConditionals!
}
const lastOwn = (t: Setup) => [...t.requests].reverse().find((x) => x.attacker.characterId === '8008')!.attacker.characterConditionals!

describe('scalings', () => {
  it('E0 / E3 / E5 numbers from the in-game Lv lines (Basic Lv6/7, Skill and Talent Lv10/12, Memosprite Skill Lv6/7)', () => {
    expect(trailblazerRemembranceScalings(0)).toEqual({
      basic: 1.0, enhanced: 1.2, skillHeal: 0.6, ult: 2.4, memHp: { pct: 0.8, flat: 640 }, bounce: 0.36, memAoe: 0.9, trueDmg: 0.28,
      teamCd: { pct: 0.12, flat: 0.24 },
    })
    expect(trailblazerRemembranceScalings(3)).toMatchObject({ basic: 1.0, skillHeal: 0.66, memHp: { pct: 0.86, flat: 688 }, teamCd: { pct: 0.132, flat: 0.264 }, bounce: 0.36 })
    expect(trailblazerRemembranceScalings(5)).toMatchObject({ basic: 1.1, enhanced: 1.32, ult: 2.64, bounce: 0.396, memAoe: 0.99, trueDmg: 0.3 })
  })
})

describe('Basic ATK and Skill', () => {
  it('Basic ATK: +1 Skill Point, +20 energy, 110% (E0 100%) to one enemy, toughness 30', () => {
    for (const [e, mult] of [[6, 1.1], [0, 1.0]] as const) {
      const t = setup(e)
      const sp = t.battle.skillPoints
      use(t, RMC, 'basic')
      expect(t.battle.skillPoints).toBe(sp + 1)
      expect(energy(t)).toBe(20)
      expect(total(t, 'BASIC')).toBeCloseTo(1000 * mult, 9)
      expect(t.attacks.at(-1)!.parts).toEqual([{ shape: 'single', scaling: mult, hit: 0, toughness: 30 }])
    }
  })

  it('Skill: -1 Skill Point, +30 energy, summons Mem (SPD 130, Max HP 86% of hers + 688; E0 80% + 640) with 50% + 40% (first summon) + 3% (the 30 energy)', () => {
    for (const [e, hp] of [[6, 0.86 * RMC_HP + 688], [0, 0.8 * RMC_HP + 640]] as const) {
      const t = setup(e)
      const sp = t.battle.skillPoints
      use(t, RMC, 'skill')
      expect(t.battle.skillPoints).toBe(sp - 1)
      expect(energy(t)).toBe(30)
      expect(t.battle.isMemosprite(MEM)).toBe(true)
      expect(t.battle.ownerOf(MEM)).toBe(RMC)
      expect(t.battle.timeline.spd(MEM)).toBe(130)
      expect(t.battle.party.get(MEM).maxHp).toBeCloseTo(hp, 9)
      expect(t.q('mem')).toBe(true)
      expect(t.q('charge')).toBe(93)
      expect(t.q('mem_ready')).toBe(false)
    }
  })

  it('needs a Skill Point', () => {
    const t = setup()
    t.battle.spendSkillPoints(3)
    expect(t.battle.member(RMC).instance.actions.skill!.canUse()).toBe(false)
  })

  it('Skill with Mem on the field heals Mem 66% of its Max HP and gives 10% Charge', () => {
    const t = setup()
    use(t, RMC, 'skill')
    const max = t.battle.party.get(MEM).maxHp
    t.battle.party.consumeHp(MEM, 0.8 * max, MEM)
    use(t, RMC, 'skill')
    expect(t.battle.party.get(MEM).hp).toBeCloseTo(0.2 * max + 0.66 * max, 9)
    // 93 + 10 reaches 100: Mem is ready and advanced to act at once; the 30 energy that follows is lost to the cap.
    expect(t.q('charge')).toBe(100)
    expect(t.q('mem_ready')).toBe(true)
    expect(t.battle.timeline.gauge(MEM)).toBe(0)
  })

  it('a later summon gives 50% only (the trace\'s 40% is for the first summon)', () => {
    const t = setup()
    use(t, RMC, 'skill')
    t.battle.removeMemosprite(MEM, 'removed')
    expect(t.q('mem')).toBe(false)
    use(t, RMC, 'skill')
    expect(t.q('charge')).toBe(50 + 3)
  })
})

describe('Charge from energy (Talent)', () => {
  it('each whole 10 energy any ally regenerates is 1% Charge, the rest carried over', () => {
    const t = setup()
    use(t, RMC, 'skill')
    expect(t.q('charge')).toBe(93)
    t.battle.party.gainEnergy('a', 7)
    expect(t.q('charge')).toBe(93)
    t.battle.party.gainEnergy('a', 7)
    expect(t.q('charge')).toBe(94)
    t.battle.party.gainEnergy(RMC, 26)
    // 4 left over + 26 = 30: 3% more.
    expect(t.q('charge')).toBe(97)
  })

  it('counts nothing while Mem is not on the field, and the tally restarts at each summon', () => {
    const t = setup()
    t.battle.party.gainEnergy('a', 50)
    use(t, RMC, 'skill')
    expect(t.q('charge')).toBe(93)
    t.battle.party.gainEnergy('a', 9)
    t.battle.removeMemosprite(MEM, 'removed')
    use(t, RMC, 'skill')
    // The 9 is gone: 50% + 3% (the Skill's 30), and 5 more is not yet 1%.
    t.battle.party.gainEnergy('a', 5)
    expect(t.q('charge')).toBe(53)
  })

  it('energy at the cap gives nothing (it is the energy actually regenerated that counts)', () => {
    const t = setup()
    use(t, RMC, 'skill')
    t.battle.party.setEnergy('a', 220)
    t.battle.party.gainEnergy('a', 100)
    expect(t.q('charge')).toBe(93)
  })
})

describe('Mem\'s turn', () => {
  it('below 100%: Baddies! Trouble!: 4 bounces of 39.6% and 99% on all enemies, +5% Charge (A4), +3% (E4: Mem has 0 Max Energy), +10 energy', () => {
    const t = setup(6)
    use(t, RMC, 'skill')
    expect(t.q('charge')).toBe(93)
    stepUntil(t, MEM)
    const action = t.actions.at(-1)!
    expect(action).toMatchObject({ actor: MEM, owner: RMC, action: 'baddies_trouble', kind: 'skill' })
    // 500 per 100%: 4 x 39.6% + 3 enemies x 99%.
    expect(total(t, 'MEMO_SKILL')).toBeCloseTo(500 * (4 * 0.396 + 3 * 0.99), 9)
    expect(t.attacks.at(-1)!.parts).toEqual([
      { shape: 'bounce', scaling: 0.396, hits: 4, hit: 0, toughness: 15 },
      { shape: 'aoe', scaling: 0.99, hit: 0, toughness: 30 },
    ])
    // 93 + 3 + 5 = 101: capped at 100 and ready; she got Mem's 10 energy (30 + 10).
    expect(t.q('charge')).toBe(100)
    expect(t.q('mem_ready')).toBe(true)
    expect(energy(t)).toBe(40)
    // Reached during its own turn: it acts again at once (config ModifyCurrentSkillDelayCost 0 + SetActionDelay 0).
    expect(t.battle.timeline.gauge(MEM)).toBe(0)
  })

  it('E3 (no E4, Memosprite Skill Lv6): 36% / 90%, and the Charge is 93 + 5 + 1 (the 10 energy)', () => {
    const t = setup(3)
    use(t, RMC, 'skill')
    stepUntil(t, MEM)
    expect(total(t, 'MEMO_SKILL')).toBeCloseTo(500 * (4 * 0.36 + 3 * 0.9), 9)
    expect(t.q('charge')).toBe(99)
    expect(t.q('mem_ready')).toBe(false)
  })

  it('at 100%: Lemme! Help You!: Charge to 0, the target advanced 100% with Mem\'s Support for 3 turns, +10 energy, no attack', () => {
    const t = setup(6)
    use(t, RMC, 'skill')
    use(t, RMC, 'skill')
    expect(t.q('mem_ready')).toBe(true)
    const energyBefore = energy(t)
    expect(t.battle.timeline.gauge('a')).toBeGreaterThan(0)
    stepUntil(t, MEM)
    const action = t.actions.at(-1)!
    expect(action).toMatchObject({ actor: MEM, owner: RMC, action: 'lemme_help_you', kind: 'skill', expectedEnemiesHit: 0 })
    expect(t.battle.timeline.gauge('a')).toBe(0)
    expect(t.battle.timeline.modifiers.get('a', SUPPORT_MODIFIER)!.turnsLeft).toBe(3)
    expect(t.battle.timeline.modifiers.has('b', SUPPORT_MODIFIER)).toBe(false)
    expect(t.q('mem_ready')).toBe(false)
    // Charge 0, then the 10 energy: 1% (the tally had 0 left from the two Skills' 30s).
    expect(t.q('charge')).toBe(1)
    expect(energy(t)).toBe(energyBefore + 10)
  })
})

describe('Ultimate and Epic', () => {
  it('costs 160, +5 energy; summons Mem (50 + 40 + 40: ready), Mem deals 264% to all enemies (dealtBy Mem), toughness 60; 1 Epic', () => {
    const t = setup(6)
    t.battle.party.setEnergy(RMC, 160)
    expect(t.battle.member(RMC).instance.actions.ultimate!.canUse()).toBe(true)
    use(t, RMC, 'ultimate')
    expect(energy(t)).toBe(5)
    expect(t.q('mem')).toBe(true)
    expect(t.q('mem_ready')).toBe(true)
    expect(total(t, 'ULT')).toBeCloseTo(3000 * 2.64 * 3, 9)
    expect(t.attacks.at(-1)).toMatchObject({ ability: 'ULT', dealtBy: MEM, parts: [{ shape: 'aoe', scaling: 2.64, hit: 0, toughness: 60 }] })
    expect(t.q('epic')).toBe(1)
    expect(lastOwn(t).e6UltCrBoost).toBe(true)
  })

  it('the 40% Charge comes before the hit; E5 has no E6 CRIT switch; Epic is capped at 2', () => {
    const t = setup(5)
    use(t, RMC, 'skill')
    t.battle.removeMemosprite(MEM, 'removed')
    use(t, RMC, 'skill')
    expect(t.q('charge')).toBe(53)
    let atHit = -1
    t.battle.timeline.bus.on('attackResolved', (a) => {
      if (a.ability === 'ULT') atHit = t.q('charge') as number
    })
    for (let i = 0; i < 3; i++) {
      t.battle.party.setEnergy(RMC, 160)
      use(t, RMC, 'ultimate')
      if (i === 0) expect(atHit).toBe(53 + 40)
    }
    expect(lastOwn(t).e6UltCrBoost).toBe(false)
    expect(t.q('epic')).toBe(2)
  })

  it("the Ultimate's +5 energy comes after the summon (the summon resets the tally, so the +5 stays in it)", () => {
    const t = setup(0)
    use(t, RMC, 'skill') // first summon: 50 + 40, then +30 energy: +3 = 93
    t.battle.removeMemosprite(MEM, 'removed')
    t.battle.party.setEnergy(RMC, 160)
    use(t, RMC, 'ultimate') // summon (50, tally 0), +40 Charge, then +5 energy: tally 5
    expect(t.q('charge')).toBe(90)
    // 5 more energy from an ally (no Energy Regeneration Rate): tally 10 -> +1%. Had the +5 come before the summon, the reset would have
    // wiped it (tally 5 here, still 90).
    t.battle.party.gainEnergy('a', 5)
    expect(t.q('charge')).toBe(91)
  })

  it('needs 160 energy', () => {
    const t = setup()
    t.battle.party.setEnergy(RMC, 159)
    expect(t.battle.member(RMC).instance.actions.ultimate!.canUse()).toBe(false)
  })

  it('Enhanced Basic ATK (Epic and Mem): her 132% then Mem\'s on all enemies, toughness 15 each, +1 SP, +30 energy, Mem +10%, 1 Epic used', () => {
    const t = setup(6)
    t.battle.party.setEnergy(RMC, 160)
    use(t, RMC, 'ultimate')
    use(t, RMC, 'skill')
    t.battle.removeMemosprite(MEM, 'removed')
    use(t, RMC, 'skill')
    expect(t.q('charge')).toBe(53)
    expect(t.q('enhanced_basic')).toBe(true)
    const sp = t.battle.skillPoints
    const e0 = energy(t)
    const before = t.attacks.length
    use(t, RMC, 'basic')
    expect(t.actions.at(-1)).toMatchObject({ actor: RMC, action: 'enhanced_basic', kind: 'basic' })
    const mine = t.attacks.slice(before)
    expect(mine).toEqual([
      // Hers first (config timestamps 2.83 against Mem's 2.833), then Mem's (a Mem attack: dealtBy).
      { attacker: RMC, ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1.32, hit: 0, toughness: 15 }] },
      { attacker: RMC, ability: 'BASIC', dealtBy: MEM, parts: [{ shape: 'aoe', scaling: 1.32, hit: 1, toughness: 15 }] },
    ])
    expect(total(t, 'BASIC')).toBeCloseTo(3 * 1.32 * (1000 + 2000), 9)
    // The kernel was told enhancedBasic during it, and is not afterwards.
    expect(lastOwn(t).enhancedBasic).toBe(true)
    expect(t.q('enhanced_basic_active')).toBe(false)
    expect(t.battle.skillPoints).toBe(sp + 1)
    expect(energy(t)).toBe(e0 + 30)
    // 53 + 10 + 3 (30 energy).
    expect(t.q('charge')).toBe(66)
    expect(t.q('epic')).toBe(0)
    // The next one is the plain Basic ATK again (the kernel's answers are cached by request, so no new request need be sent).
    use(t, RMC, 'basic')
    expect(t.actions.at(-1)!.action).toBe('basic')
    expect(t.attacks.at(-1)!.parts).toEqual([{ shape: 'single', scaling: 1.1, hit: 0, toughness: 30 }])
  })

  it('without Mem on the field the Basic ATK is the plain one and the Epic is kept', () => {
    const t = setup(6)
    t.battle.party.setEnergy(RMC, 160)
    use(t, RMC, 'ultimate')
    t.battle.removeMemosprite(MEM, 'removed')
    expect(t.q('enhanced_basic')).toBe(false)
    use(t, RMC, 'basic')
    expect(t.actions.at(-1)!.action).toBe('basic')
    expect(t.q('epic')).toBe(1)
  })
})

describe('Mem leaving', () => {
  it('No... Regrets: at 0 HP Mem leaves and her action advances 25%; removed by the kit, no advance', () => {
    const t = setup()
    use(t, RMC, 'skill')
    const g = t.battle.timeline.gauge(RMC)
    t.battle.party.takeDamage(MEM, 1e9, 'enemy1')
    expect(t.q('mem')).toBe(false)
    expect(t.battle.timeline.gauge(RMC)).toBeCloseTo(g - 2500, 6)
    const t2 = setup()
    use(t2, RMC, 'skill')
    const g2 = t2.battle.timeline.gauge(RMC)
    t2.battle.removeMemosprite(MEM, 'removed')
    expect(t2.battle.timeline.gauge(RMC)).toBe(g2)
  })
})

describe('what the kernel is told', () => {
  it('as a teammate: the team CRIT DMG only with Mem on the field, Mem\'s CRIT DMG = her basic CRIT DMG, Support switches only for the holder', () => {
    const t = setup(6)
    use(t, 'a', 'basic')
    expect(lastTeammate(t, 'ally')).toEqual({ teamCdBuff: false, memCDValue: 1.5, memsSupport: false, energyTrueDmgValue: false, e1CrBuff: false, e4TrueDmgBoost: false })
    use(t, RMC, 'skill')
    use(t, RMC, 'skill')
    stepUntil(t, MEM)
    use(t, 'a', 'basic')
    expect(lastTeammate(t, 'ally')).toEqual({ teamCdBuff: true, memCDValue: 1.5, memsSupport: true, energyTrueDmgValue: false, e1CrBuff: true, e4TrueDmgBoost: false })
    use(t, 'b', 'basic')
    expect(lastTeammate(t, 'ally')).toMatchObject({ memsSupport: false, e1CrBuff: false })
    // Her own price: the Mem talent, E6, not the holder.
    use(t, RMC, 'basic')
    expect(lastOwn(t)).toEqual({ enhancedBasic: false, teamCdBuff: true, e6UltCrBoost: true, memsSupport: false, energyTrueDmgValue: false, e1CrBuff: false, e4TrueDmgBoost: false })
  })

  it('E4\'s +6% for a holder with 0 Max Energy (from E4); E1\'s CRIT Rate from E1', () => {
    for (const [e, e4, e1] of [[4, true, true], [3, false, true], [1, false, true], [0, false, false]] as const) {
      const t = setup(e, { kit: makeTrailblazerRemembrance({ supportTarget: 'b' }) })
      use(t, RMC, 'skill')
      use(t, RMC, 'skill')
      if (!t.q('mem_ready')) t.battle.party.gainEnergy('a', 200)
      stepUntil(t, MEM)
      expect(t.battle.timeline.modifiers.has('b', SUPPORT_MODIFIER)).toBe(true)
      use(t, 'b', 'basic')
      expect(lastTeammate(t, 'ally')).toMatchObject({ memsSupport: true, e4TrueDmgBoost: e4, e1CrBuff: e1 })
    }
  })

  it('stops with a clear error without the member\'s basic CRIT DMG', () => {
    const requests: DamageRequest[] = []
    const battle = new Battle({
      members: [{ ...member(RMC, TrailblazerRemembrance, 6, 50, '8008') }, member('a', ally(220), 0, 10, 'ally')],
      policy: [], profile, enemyCount: 1, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 3, techniques: false }, kernel: makeKernel(requests),
    })
    expect(() => battle.member('a').instance.actions.basic!.use()).toThrow(/stats\.critDmg/)
  })
})

describe('Mem\'s Support target (kit option support_target)', () => {
  it('names a member; a downed one is replaced by the first other standing member; herself is allowed', () => {
    const t = setup(6, { kit: makeTrailblazerRemembrance({ supportTarget: 'b' }) })
    use(t, RMC, 'skill')
    use(t, RMC, 'skill')
    stepUntil(t, MEM)
    expect(t.battle.timeline.modifiers.has('b', SUPPORT_MODIFIER)).toBe(true)
    expect(t.battle.timeline.gauge('b')).toBe(0)

    const t2 = setup(6, { kit: makeTrailblazerRemembrance({ supportTarget: 'b' }) })
    t2.battle.party.knockDown('b')
    use(t2, RMC, 'skill')
    use(t2, RMC, 'skill')
    stepUntil(t2, MEM)
    expect(t2.battle.timeline.modifiers.has('a', SUPPORT_MODIFIER)).toBe(true)

    const t3 = setup(6, { kit: makeTrailblazerRemembrance({ supportTarget: RMC }) })
    use(t3, RMC, 'skill')
    use(t3, RMC, 'skill')
    stepUntil(t3, MEM)
    expect(t3.battle.timeline.modifiers.has(RMC, SUPPORT_MODIFIER)).toBe(true)
    use(t3, RMC, 'basic')
    expect(lastOwn(t3)).toMatchObject({ memsSupport: true, e1CrBuff: true })
  })

  it('an unknown member key stops the battle setup', () => {
    expect(() => setup(6, { kit: makeTrailblazerRemembrance({ supportTarget: 'nobody' }) })).toThrow(/support_target "nobody"/)
  })
})

// Lemme! Help You! is aimed at one ally (config Skill11: UseType SelectEntity, TargetType FriendSelect); Baddies! Trouble! (Skill01) at
// AllEnemy. Victory In a Blink (S5 text: "When the wearer's memosprite uses an ability on an ally target, increases the DMG dealt by all
// ally targets by 16%, lasting for 3 turn(s)") reacts to the declaration.
describe('Lemme! Help You! declares its ally target (Battle.targetAlly)', () => {
  it('allyTargeted { actor: Mem, target }, in the same action, before the advance and the Support; Baddies! Trouble! declares none', () => {
    for (const [option, target] of [[undefined, 'a'], ['b', 'b'], [RMC, RMC]] as const) {
      const t = setup(6, option ? { kit: makeTrailblazerRemembrance({ supportTarget: option }) } : {})
      const seen: { event: EngineEvents['allyTargeted'], gauge: number, support: boolean }[] = []
      t.battle.timeline.bus.on('allyTargeted', (event) =>
        seen.push({ event, gauge: t.battle.timeline.gauge(event.target), support: t.battle.timeline.modifiers.has(event.target, SUPPORT_MODIFIER) }))
      use(t, RMC, 'skill')
      stepUntil(t, MEM)
      expect(t.actions.at(-1)!.action).toBe('baddies_trouble')
      expect(seen).toEqual([])
      stepUntil(t, MEM)
      const action = t.actions.at(-1)!
      expect(action.action).toBe('lemme_help_you')
      expect(seen.map((s) => s.event)).toEqual([{ actor: MEM, target, serial: action.serial, at: action.at }])
      // Declared before the 100% advance (the target still has gauge left) and before Mem's Support goes on.
      expect(seen[0]!.gauge).toBeGreaterThan(0)
      expect(seen[0]!.support).toBe(false)
      expect(t.battle.timeline.modifiers.has(target, SUPPORT_MODIFIER)).toBe(true)
    }
  })

  it('Victory In a Blink worn by her (S5): every standing ally holds the DMG buff for 3 of its turns after Lemme! Help You!, not after Baddies! Trouble!', () => {
    const t = setup(6, { lightCone: VictoryInABlink })
    const id = `${BLINK_DMG}:${RMC}`
    const coneOf = (attacker: string, holder: string) => {
      const r = [...t.requests].reverse().find((x) => x.attacker.characterId === attacker)!
      return (holder === attacker ? r.attacker : r.teammates.find((m) => m.characterId === holder)!).lightConeConditionals
    }
    t.battle.party.knockDown('b')
    use(t, RMC, 'skill')
    stepUntil(t, MEM)
    expect(t.actions.at(-1)!.action).toBe('baddies_trouble')
    for (const k of [RMC, 'a', 'b']) expect(t.battle.timeline.modifiers.has(k, id)).toBe(false)
    use(t, 'a', 'basic')
    expect(coneOf('ally', '8008')).toEqual({ teamDmgBuff: false })

    stepUntil(t, MEM)
    expect(t.actions.at(-1)!.action).toBe('lemme_help_you')
    for (const k of [RMC, 'a']) expect(t.battle.timeline.modifiers.get(k, id)?.duration).toMatchObject({ turns: 3, tick: 'turnEnd', clock: k })
    expect(t.battle.timeline.modifiers.has('b', id)).toBe(false)
    use(t, 'a', 'basic')
    expect(coneOf('ally', '8008')).toEqual({ teamDmgBuff: true })
    use(t, RMC, 'basic')
    expect(coneOf('8008', '8008')).toEqual({ teamDmgBuff: true })
  })
})

// Levels (data/levels/8008.json, the in-game Lv lines; local fork 2026-12-11). At E0 the maxima are Basic 6, Skill / Ultimate / Talent
// 10, Memosprite Skill / Talent 6. Lv1 rows: Basic ATK 50%, Enhanced 60% per part, Skill heal 30%, Ultimate 120%, Mem's Max HP 50% + 400,
// Baddies! Trouble! 18% x 4 + 45%, Mem's Support 18%, Friends! Together! 6% + 12%. Skill Lv8 (E6 at base 6): heal 52.5%.
const TABLE = loadLevelTable('8008', 0)!
/** Her levels at `eidolon`: everything at maximum, then `change`. */
function levelsAt(eidolon: number, change: (l: MemberLevels) => void = () => {}): LevelView {
  const l = maxLevels(TABLE, eidolon)
  change(l)
  return new LevelView(TABLE, l, eidolon)
}
const allAt1 = (l: MemberLevels) => {
  for (const k of ['basic', 'skill', 'ult', 'talent', 'memo_skill', 'memo_talent'] as const) l.abilities[k] = 1
}
/** A fixed sequence touching every number that follows a level or a trace; what it priced and left behind. */
function script(t: Setup): string {
  use(t, RMC, 'skill')
  const memHp = t.battle.party.get(MEM).maxHp
  stepUntil(t, MEM)
  stepUntil(t, MEM)
  t.battle.party.setEnergy(RMC, 160)
  use(t, RMC, 'ultimate')
  use(t, RMC, 'basic')
  use(t, 'a', 'basic')
  use(t, RMC, 'basic')
  return JSON.stringify({ memHp, requests: t.requests, dealt: t.dealt, charge: t.q('charge'), epic: t.q('epic'), energy: energy(t) })
}

describe('levels below the maximum (levelsModelled: every ability, A2 / A4 / A6, the special trace)', () => {
  it('a view on her table at the maximum changes nothing: the same battle, number for number, as no view (E0 and E6)', () => {
    for (const e of [0, 6]) {
      expect(script(setup(e, { levels: levelsAt(e), battleStart: true }))).toBe(script(setup(e, { battleStart: true })))
    }
  })

  it('the numbers at each level are the table row\'s; at the maximum the eidolon\'s, with nothing to inject', () => {
    const low = trailblazerRemembranceLevelled(0, levelsAt(0, allAt1))
    expect(low).toMatchObject({ basic: 0.5, enhanced: 0.6, skillHeal: 0.3, ult: 1.2, memHp: { pct: 0.5, flat: 400 }, bounce: 0.18, memAoe: 0.45, trueDmg: 0.18 })
    expect(low.teamCd.pct).toBeCloseTo(0.06, 9)
    expect(low.teamCd.flat).toBeCloseTo(0.12, 9)
    // Fribbels prices Mem's Support at 28% and the team CRIT DMG at 12% + 24% (E0 maxima): the differences.
    expect(low.delta.trueDmg).toBeCloseTo(-0.1, 9)
    expect(low.delta.teamCdPct).toBeCloseTo(-0.06, 9)
    expect(low.delta.teamCdFlat).toBeCloseTo(-0.12, 9)
    for (const e of [0, 3, 5, 6]) {
      const top = trailblazerRemembranceLevelled(e, levelsAt(e))
      expect({ ...top, delta: undefined }).toEqual({ ...trailblazerRemembranceScalings(e), delta: undefined })
      expect(top.delta).toEqual({ trueDmg: 0, teamCdPct: 0, teamCdFlat: 0 })
      // The table at each eidolon's maximum holds the numbers the kit was written with (the Lv6 / Lv7, Lv10 / Lv12 lines).
      const view = levelsAt(e)
      const row = (k: 'basic' | 'skill' | 'ult' | 'memo_skill' | 'memo_talent' | 'talent', id: string, p: number) => view.value(k, id, p)
      const s = trailblazerRemembranceScalings(e)
      expect([row('basic', '800801', 0), row('basic', '800808', 0), row('skill', '800802', 0), row('ult', '800803', 0)]).toEqual([s.basic, s.enhanced, s.skillHeal, s.ult])
      expect([row('talent', '800804', 1), row('talent', '800804', 3), row('memo_skill', '1800701', 0), row('memo_skill', '1800701', 2), row('memo_skill', '1800707', 0)])
        .toEqual([s.memHp.pct, s.memHp.flat, s.bounce, s.memAoe, s.trueDmg])
      expect([row('memo_talent', '1800703', 0), row('memo_talent', '1800703', 1)]).toEqual([s.teamCd.pct, s.teamCd.flat])
    }
    // The priced account's case: E6, Skill at base 6, so Lv8 of 12: the heal on Mem 52.5% (66% at Lv12); nothing else moves.
    const priced = trailblazerRemembranceLevelled(6, levelsAt(6, (l) => { l.abilities.skill = 8 }))
    expect(priced).toEqual({ ...trailblazerRemembranceLevelled(6, levelsAt(6)), skillHeal: 0.525 })
  })

  it('every ability at Lv1 (E0) in battle: Mem 50% + 400 HP, Baddies! Trouble! 18% x 4 + 45%, Basic ATK 50%, Ultimate 120%', () => {
    const t = setup(0, { levels: levelsAt(0, allAt1) })
    use(t, RMC, 'skill')
    expect(t.battle.party.get(MEM).maxHp).toBeCloseTo(0.5 * RMC_HP + 400, 9)
    stepUntil(t, MEM)
    expect(t.actions.at(-1)!.action).toBe('baddies_trouble')
    expect(total(t, 'MEMO_SKILL')).toBeCloseTo(500 * (4 * 0.18 + 3 * 0.45), 9)
    use(t, RMC, 'basic')
    expect(total(t, 'BASIC')).toBeCloseTo(1000 * 0.5, 9)
    t.battle.party.setEnergy(RMC, 160)
    use(t, RMC, 'ultimate')
    expect(total(t, 'ULT')).toBeCloseTo(3000 * 1.2 * 3, 9)
    // Enhanced Basic ATK: 60% per part on 3 enemies (hers at 1,000 per 100%, Mem's at 2,000).
    const before = total(t, 'BASIC')
    use(t, RMC, 'basic')
    expect(total(t, 'BASIC') - before).toBeCloseTo(3 * 0.6 * (1000 + 2000), 9)
  })

  it('the Skill heal on Mem at Lv1: 30% of its Max HP', () => {
    const t = setup(0, { levels: levelsAt(0, allAt1) })
    use(t, RMC, 'skill')
    const hp = t.battle.party.get(MEM).maxHp
    t.battle.party.takeDamage(MEM, hp * 0.9, 'e0')
    use(t, RMC, 'skill')
    expect(t.battle.party.get(MEM).hp).toBeCloseTo(hp * 0.1 + hp * 0.3, 6)
  })

  it('what Fribbels is told below the maximum: the team CRIT DMG and Mem\'s Support differences, for the holder only', () => {
    // Memosprite Talent Lv1: (6% - 12%) x Mem's CRIT DMG 150% + (12% - 24%) = -21%; Memosprite Skill Lv1: Support 18% - 28% = -10%.
    const t = setup(0, { levels: levelsAt(0, allAt1) })
    use(t, RMC, 'skill')
    use(t, RMC, 'skill')
    stepUntil(t, MEM)
    stepUntil(t, MEM)
    expect(t.battle.timeline.modifiers.has('a', SUPPORT_MODIFIER)).toBe(true)
    const buffsOf = (who: string) => {
      use(t, who, 'basic')
      const id = who === RMC ? '8008' : 'ally'
      return [...t.requests].reverse().find((x) => x.attacker.characterId === id)!.injectedBuffs ?? []
    }
    const a = buffsOf('a')
    expect(a.filter((b) => b.stat === 'CRIT_DMG')).toEqual([expect.objectContaining({ target: 'team', value: expect.closeTo(-0.21, 9) })])
    expect(a.filter((b) => b.stat === 'TRUE_DMG').map((b) => b.value).sort()).toEqual([expect.closeTo(-0.1, 9), 0.2]) // A6 for 220 Max Energy
    const b = buffsOf('b')
    expect(b.filter((x) => x.stat === 'CRIT_DMG')).toEqual([expect.objectContaining({ value: expect.closeTo(-0.21, 9) })])
    expect(b.filter((x) => x.stat === 'TRUE_DMG')).toEqual([])
    const own = buffsOf(RMC)
    expect(own.filter((x) => x.stat === 'CRIT_DMG')).toEqual([expect.objectContaining({ target: 'self', value: expect.closeTo(-0.21, 9) })])
    expect(own.filter((x) => x.stat === 'TRUE_DMG')).toEqual([])
  })

  it('A2 locked: no battle-start advance and no +40% at the first summon; A4 locked: no +5% for Baddies! Trouble!', () => {
    const open = setup(6, { battleStart: true })
    const a2 = setup(6, { battleStart: true, levels: levelsAt(6, (l) => { l.majorTraces[0] = false }) })
    expect(open.battle.timeline.gauge(RMC)).toBeCloseTo(10000 * 0.7, 6)
    expect(a2.battle.timeline.gauge(RMC)).toBeCloseTo(10000, 6)
    use(a2, RMC, 'skill')
    expect(a2.q('charge')).toBe(53) // 50 + 3 (the Skill's 30 energy), no 40
    const a4 = setup(6, { levels: levelsAt(6, (l) => { l.majorTraces[1] = false }) })
    use(a4, RMC, 'skill')
    expect(a4.q('charge')).toBe(93)
    stepUntil(a4, MEM)
    expect(a4.actions.at(-1)!.action).toBe('baddies_trouble')
    expect(a4.q('charge')).toBe(97) // 93 + 3 (E4) + 1 (the 10 energy), no 5
  })

  it('A6 locked: no Magnets and Long Chains for the holder; special trace locked: no Epic, so no Enhanced Basic ATK', () => {
    const a6 = setup(6, { levels: levelsAt(6, (l) => { l.majorTraces[2] = false }) })
    use(a6, RMC, 'skill')
    use(a6, RMC, 'skill')
    stepUntil(a6, MEM)
    stepUntil(a6, MEM)
    use(a6, 'a', 'basic')
    const req = [...a6.requests].reverse().find((x) => x.attacker.characterId === 'ally')!
    expect(a6.battle.timeline.modifiers.has('a', SUPPORT_MODIFIER)).toBe(true)
    expect((req.injectedBuffs ?? []).filter((b) => b.stat === 'TRUE_DMG')).toEqual([])

    const sp = setup(6, { levels: levelsAt(6, (l) => { l.special = false }) })
    use(sp, RMC, 'skill')
    sp.battle.party.setEnergy(RMC, 160)
    use(sp, RMC, 'ultimate')
    expect(sp.q('epic')).toBe(0)
    expect(sp.q('enhanced_basic')).toBe(false)
    use(sp, RMC, 'basic')
    expect(sp.actions.at(-1)!.action).toBe('basic')
  })
})

describe('eidolons E2 and E4', () => {
  it('E2: an ally memosprite other than Mem using an ability gives her 8 energy, once per her turn', () => {
    for (const [e, expected] of [[2, 8], [1, 0]] as const) {
      const t = setup(e, { withOwner: true })
      use(t, 'o', 'summon')
      use(t, 'o', 'sprite')
      expect(energy(t)).toBe(expected)
      use(t, 'o', 'sprite')
      expect(energy(t)).toBe(expected)
      // Her own action does not count (Mem is excluded too).
      if (e === 2) {
        stepUntil(t, RMC)
        const after = energy(t)
        use(t, 'o', 'sprite')
        expect(energy(t)).toBe(after + 8)
      }
    }
  })

  // Review RMC-R5: the config listens to servants' skill uses AND insert abilities (follow-ups); a summon is not a servant.
  it('E2: a memosprite follow-up counts; a summon acting does not', () => {
    const t = setup(2, { withOwner: true })
    use(t, 'o', 'pet')
    expect(energy(t)).toBe(0)
    use(t, 'o', 'summon')
    use(t, 'o', 'spriteFollowUp')
    expect(energy(t)).toBe(8)
  })

  it('E4: an ally with 0 Max Energy using an ability gives Mem 3% Charge; one with energy does not; not before E4', () => {
    for (const [e, gain] of [[4, 3], [3, 0]] as const) {
      const t = setup(e)
      use(t, RMC, 'skill')
      const c = t.q('charge') as number
      use(t, 'b', 'basic')
      expect(t.q('charge')).toBe(c + gain)
      use(t, 'a', 'basic')
      expect(t.q('charge')).toBe(c + gain)
    }
  })
})

describe('battle start', () => {
  it('Rhapsode\'s Scepter advances her 30%; the Technique delays every enemy 50%', () => {
    for (const techniques of [true, false]) {
      const t = setup(6, { techniques })
      const g = t.battle.timeline.gauge(RMC)
      const enemies = t.battle.enemies.ids.map((id) => t.battle.timeline.gauge(id))
      for (const m of t.battle.members) m.instance.onBattleStart?.({ techniques })
      expect(t.battle.timeline.gauge(RMC)).toBeCloseTo(g - 3000, 6)
      t.battle.enemies.ids.forEach((id, i) => expect(t.battle.timeline.gauge(id)).toBeCloseTo(enemies[i]! + (techniques ? 5000 : 0), 6))
    }
  })
})

describe('review fixes (framework review RMC-R2 / R3 / R6)', () => {
  it('R2: a Mem already at 100% goes to the front again on any further Charge gain (config: SetActionDelay 0 on every change at 100%)', () => {
    const t = setup(6)
    use(t, RMC, 'skill')
    use(t, RMC, 'skill')
    expect(t.q('mem_ready')).toBe(true)
    expect(t.battle.timeline.gauge(MEM)).toBe(0)
    // A wave change refills every gauge; the next 10 energy any ally regenerates moves the ready Mem to the front again.
    t.battle.timeline.resetGauges()
    expect(t.battle.timeline.gauge(MEM)).toBeGreaterThan(0)
    t.battle.party.gainEnergy('a', 10)
    expect(t.q('charge')).toBe(100)
    expect(t.battle.timeline.gauge(MEM)).toBe(0)
  })

  it('R2: but not during its own Lemme! Help You! (E4\'s +3% before it): after that turn Mem waits a full gauge', () => {
    const t = setup(6)
    use(t, RMC, 'skill')
    use(t, RMC, 'skill')
    stepUntil(t, MEM)
    expect(t.actions.at(-1)!.action).toBe('lemme_help_you')
    expect(t.battle.timeline.gauge(MEM)).toBe(10_000)
  })

  it('R3: Mem\'s team CRIT DMG reads the CriticalDamageBase buffs recorded on Mem (critDmgBase), as long as they are on it', () => {
    const t = setup(6)
    use(t, RMC, 'skill')
    t.battle.timeline.modifiers.apply({ id: 'some.cd', target: MEM, source: RMC, critDmgBase: 0.3 })
    use(t, 'a', 'basic')
    expect(lastTeammate(t, 'ally').memCDValue).toBeCloseTo(1.8, 12)
    // A buff on her (not on Mem) does not count.
    t.battle.timeline.modifiers.remove(MEM, 'some.cd')
    t.battle.timeline.modifiers.apply({ id: 'some.cd', target: RMC, source: RMC, critDmgBase: 0.3 })
    use(t, 'b', 'basic')
    expect(lastTeammate(t, 'ally').memCDValue).toBe(1.5)
  })

  it('R6: the A6 bonus as the config computes it (floored, capped), injected as TRUE_DMG: 135 Max Energy 6%, 220 20%, 100 none', () => {
    for (const [aEnergy, fix] of [[135, 0.06], [220, 0.2], [100, undefined], [0, undefined]] as const) {
      const t = setup(6, { aEnergy })
      use(t, RMC, 'skill')
      use(t, RMC, 'skill')
      stepUntil(t, MEM)
      expect(t.battle.timeline.modifiers.has('a', SUPPORT_MODIFIER)).toBe(true)
      use(t, 'a', 'basic')
      const r = [...t.requests].reverse().find((x) => x.attacker.characterId === 'ally')!
      const buffs = (r.injectedBuffs ?? []).filter((b) => b.stat === 'TRUE_DMG')
      if (fix === undefined) expect(buffs).toEqual([])
      else {
        expect(buffs).toHaveLength(1)
        expect(buffs[0]).toMatchObject({ target: 'team' })
        expect(buffs[0]!.value).toBeCloseTo(fix, 12)
      }
    }
  })
})

describe('the Technique at later waves (config: OnEnterBattle gated only by ByIsMazeSkillAffectCurrentWave)', () => {
  const stageEnemy = (name: string, hp: number) => ({ profile: { ...profile, id: name, hp, spd: 100 }, name, weaknesses: ['Ice' as const], rank: 'minion' as const })
  /** A Memory of Chaos stage (no mode) of two waves; wave 1 dies to her first Basic ATK. Returns wave 2's enemy gauge after the change. */
  function wave2Gauge(techniques: boolean, mode?: StageModeSetup, techniqueWaves: number[] = []): number {
    const requests: DamageRequest[] = []
    const battle = new Battle({
      members: [member(RMC, TrailblazerRemembrance, 6, 50, '8008', 1.5), member('a', ally(220), 0, 10, 'ally')],
      policy: [], profile, enemyCount: 1, weaknesses: 'all', cycles: 1,
      start: { energy: 0, skillPoints: 3, techniques }, kernel: makeKernel(requests),
      stage: { id: 'two-waves', waves: [[stageEnemy('x', 100)], [stageEnemy('y', 1e9)]], targeting: 'highest-hp', ...(mode && { mode }) },
    })
    battle.timeline.bus.on('techniqueAttack', ({ wave }) => techniqueWaves.push(wave))
    let gauge: number | undefined
    battle.timeline.bus.on('waveStarted', ({ enemies }) => {
      gauge = battle.timeline.gauge(enemies[0]!)
    }, { priority: -1000 })
    for (const m of battle.members) m.instance.onBattleStart?.({ techniques })
    battle.member(RMC).instance.actions.basic!.use()
    if (gauge === undefined) throw new Error('wave 2 did not start')
    return gauge
  }

  it('wave 2 of a Memory of Chaos stage: every new enemy delayed 50% again (after the wave\'s gauge reset)', () => {
    expect(wave2Gauge(true) - wave2Gauge(false)).toBeCloseTo(5000, 6)
  })

  it('wave 2 of a stage with a mode module (Pure Fiction / Apocalyptic Shadow): no second delay, no second hit (techniqueAffectsWave)', () => {
    // A bare mode module: only its presence matters to `Battle.techniqueAffectsWave` (later waves of PF / AS: no, IN-GAME CHECK).
    const mode: StageModeSetup = { id: 'test-mode', create: () => ({ score: () => { throw new Error('not scored here') } }) }
    const moc: number[] = []
    wave2Gauge(true, undefined, moc)
    expect(moc, 'without a mode: the wave-2 hit').toEqual([2])
    const waves: number[] = []
    const on = wave2Gauge(true, mode, waves)
    expect(waves, 'with a mode: no wave-2 hit').toEqual([])
    expect(on - wave2Gauge(false, mode)).toBeCloseTo(0, 6)
  })

  it('her Technique hit: 100% ATK to every enemy at battle entry and at each later MoC wave, outside any action, no Toughness', () => {
    const run = (techniques: boolean) => {
      const requests: DamageRequest[] = []
      const battle = new Battle({
        members: [member(RMC, TrailblazerRemembrance, 6, 50, '8008', 1.5), member('a', ally(220), 0, 10, 'ally')],
        policy: [{ unit: RMC, use: 'basic', when: [] }, { unit: 'a', use: 'basic', when: [] }], profile, enemyCount: 1, weaknesses: 'all', cycles: 4,
        start: { energy: 0, skillPoints: 3, techniques }, kernel: makeKernel(requests),
        // Wave 1: two enemies of 1,500 HP (the Technique's 1,000 each, then her Basic ATK finishes one at a time).
        stage: { id: 'two-waves', waves: [[stageEnemy('x', 1500), stageEnemy('x2', 1500)], [stageEnemy('y', 1e9)]], targeting: 'highest-hp' },
      })
      const hits: Array<{ wave: number, at: number }> = []
      const dealt: EngineEvents['damageDealt'][] = []
      const toughness: number[] = []
      battle.timeline.bus.on('techniqueAttack', ({ attacker, wave, at }) => {
        expect(attacker).toBe(RMC)
        hits.push({ wave, at })
        toughness.push(...battle.enemies.ids.map((id) => battle.enemies.toughness(id)))
      })
      battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
      const r = battle.run()
      return { hits, dealt, toughness, r }
    }
    const on = run(true)
    expect(on.hits.map((h) => h.wave)).toEqual([1, 2])
    expect(on.hits[0]!.at).toBe(0)
    // Battle entry: 1,000 (BASIC hit 0 per 100%, x 1) on each of the two enemies, before any action is logged; no Toughness.
    expect(on.dealt.slice(0, 2).map((d) => [d.attacker, d.ability, d.damage])).toEqual([[RMC, 'BASIC', 1000], [RMC, 'BASIC', 1000]])
    expect(on.r.actions[0]!.at).toBeGreaterThan(0)
    expect(on.toughness.every((x) => x === 600)).toBe(true)
    expect(run(false).hits).toEqual([])
  })

  it("Archer's Talent follow-up on her battle-entry Technique hit, even when she comes first in the line (after his Charges are set)", () => {
    const requests: DamageRequest[] = []
    const base = makeKernel(requests)
    const kernel: DamageKernel = {
      actionDamage: (request) => request.attacker.characterId === '1015'
        ? fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], SKILL: [{ damage: 3600, scaling: 3.6 }], FUA: [{ damage: 2000, scaling: 2 }] })
        : base.actionDamage(request),
    }
    const battle = new Battle({
      members: [member(RMC, TrailblazerRemembrance, 6, 50, '8008', 1.5), member('archer', Archer, 0, 10, '1015')],
      policy: [{ unit: RMC, use: 'basic', when: [] }, { unit: 'archer', use: 'basic', when: [] }], profile, enemyCount: 1, weaknesses: 'all', cycles: 1,
      start: { energy: 0, skillPoints: 3, techniques: true }, kernel,
    })
    const r = battle.run()
    expect(r.actions[0]).toMatchObject({ actor: 'archer', action: 'talent_follow_up', at: 0, skillPointsAfter: 4 })
    expect(r.actions.filter((a) => a.action === 'talent_follow_up' && a.at === 0)).toHaveLength(1)
  })

  it('the engine rule: wave 1 always; later waves only on a stage with no mode module (MoC)', () => {
    const t = setup(6)
    expect(t.battle.techniqueAffectsWave(1)).toBe(true)
    expect(t.battle.techniqueAffectsWave(2)).toBe(false)
  })
})
