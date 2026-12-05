import { describe, expect, it } from 'vitest'
import { Battle, FROZEN } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import type { EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { E6_MODIFIER, Herta, TALENT_ACTION, TECHNIQUE_MODIFIER, hertaScalings } from './herta'
import type { Kit } from './kit'

const base = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/**
 * Per 100%: 1,000 for every hit, except Herta's Skill, x1.45 while `enemyHpGte50` (Skill +20%, Efficiency +25%), her Ultimate x1.2
 * against a Frozen enemy (`targetFrozen`), and her Talent hit at `fua` per 100%. Her BASIC has hit 1 (E1's 40% Additional DMG) only
 * while `enemyHpLte50`, as in Fribbels. The ally's hits are 1,000 per 100%.
 */
function makeKernel(requests: DamageRequest[], fua = 1000): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const c = request.attacker.characterConditionals ?? {}
      if (request.attacker.characterId !== '1013') return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 0 }] })
      return fakeResult({
        BASIC: [{ damage: 1100, scaling: 1.1 }, ...(c.enemyHpLte50 === true ? [{ damage: 400, scaling: 0.4 }] : [])],
        SKILL: [{ damage: 1100 * (c.enemyHpGte50 === true ? 1.45 : 1), scaling: 1.1 }],
        ULT: [{ damage: 2160 * (c.targetFrozen === true ? 1.2 : 1), scaling: 2.16 }],
        FUA: [{ damage: fua * 0.43, scaling: 0.43 }],
        BREAK: [{ damage: 0 }],
      })
    },
  }
}

/** A teammate: `basic` single (scaling `allyScaling`) on the primary, `aoe` on all, `extra` a bare Additional DMG hit (no action). */
function allyKit(allyScaling: () => number): Kit {
  return {
    characterId: 'ally',
    path: 'Harmony',
    element: 'Quantum',
    maxEnergy: 0,
    create: (battle, self) => ({
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: allyScaling(), hit: 0 }] })),
        },
        aoe: {
          kind: 'skill',
          canUse: () => true,
          use: () => battle.performAction(self.key, 'aoe', 'skill', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'aoe', scaling: allyScaling(), hit: 0 }] })),
        },
        buff: { kind: 'skill', canUse: () => true, use: () => battle.performAction(self.key, 'buff', 'skill', () => {}) },
        extra: {
          kind: 'skill',
          canUse: () => true,
          use: () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: allyScaling(), hit: 0, additional: true }] }),
        },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }),
  }
}

interface Options {
  eidolon?: number
  enemies?: number
  hp?: number | undefined
  fua?: number
  techniques?: boolean
  /** Default: weak to Fire only (no toughness removed by Ice or Quantum, so no break). */
  iceWeak?: boolean
}

function setup(o: Options = {}) {
  const requests: DamageRequest[] = []
  let allyScaling = 1
  const profile: EnemyProfile = { ...base, hp: 'hp' in o ? o.hp : 10_000 }
  if (profile.hp === undefined) delete (profile as { hp?: number }).hp
  const eidolon = o.eidolon ?? 6
  const herta: MemberSetup = {
    key: 'herta',
    kit: Herta,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1e9, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: '1013', lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
  }
  const ally: MemberSetup = {
    key: 'ally',
    kit: allyKit(() => allyScaling),
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1e9, def: 1000, baseSpd: 90 },
    kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
  }
  const battle = new Battle({
    members: [herta, ally],
    policy: [{ unit: 'herta', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile,
    enemyCount: o.enemies ?? 3,
    // No weakness to Ice or Quantum: no toughness is removed, so no break (and no Freeze) gets in the way.
    weaknesses: o.iceWeak === true ? ['Ice'] : ['Fire'],
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: o.techniques ?? false },
    kernel: makeKernel(requests, o.fua),
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const q = (name: string) => battle.member('herta').instance.quantities![name]!()
  const use = (who: string, action: string, scaling?: number) => {
    if (scaling !== undefined) allyScaling = scaling
    battle.member(who).instance.actions[action]!.use()
  }
  const hp = (enemy: string) => battle.enemies.hp(enemy)
  const energy = () => battle.party.get('herta').energy
  const fua = () => dealt.filter((d) => d.attacker === 'herta' && d.ability === 'FUA')
  const start = () => {
    for (const m of battle.members) m.instance.onBattleStart?.({ techniques: o.techniques ?? false })
  }
  return { battle, requests, dealt, actions, q, use, hp, energy, fua, start }
}
type Setup = ReturnType<typeof setup>
const of = (t: Setup, ability: string) => t.dealt.filter((d) => d.attacker === 'herta' && d.ability === ability)
/** Damage numbers rounded to 1e-6 (float noise). */
const amounts = (list: readonly EngineEvents['damageDealt'][]) => list.map((d) => Math.round(d.damage * 1e6) / 1e6)

describe('scalings by eidolon', () => {
  it('E0 text values; Skill and Basic ATK from E3, Ultimate and Talent from E5', () => {
    expect(hertaScalings(0)).toEqual({ basic: 1, skill: 1, ult: 2, talent: 0.4 })
    expect(hertaScalings(3)).toEqual({ basic: 1.1, skill: 1.1, ult: 2, talent: 0.4 })
    expect(hertaScalings(5)).toEqual({ basic: 1.1, skill: 1.1, ult: 2.16, talent: 0.43 })
  })
})

describe('Skill: two hits, the >= 50% HP bonus checked per hit', () => {
  it('30% then 70%; the bonus while the enemy is at 50% or more when the hit lands', () => {
    // One enemy, 900 HP. Hit 1: 0.33 x 1,450 = 478.5 (HP 900 -> 421.5, at or below 450). Hit 2: 0.77 x 1,000 = 770, no bonus.
    const t = setup({ enemies: 1, hp: 900 })
    t.use('herta', 'skill')
    expect(amounts(of(t, 'SKILL'))).toEqual([478.5, 770])
    expect(t.battle.skillPoints).toBe(2)
  })

  it('keeps the bonus on both hits for an enemy that stays at 50% or more', () => {
    // 10,000 HP: 478.5 + 1,116.5 = 1,595; HP stays above 5,000.
    const t = setup({ enemies: 1 })
    t.use('herta', 'skill')
    expect(amounts(of(t, 'SKILL'))).toEqual([478.5, 1116.5])
  })

  it('no bonus against an enemy already below 50%', () => {
    const t = setup({ enemies: 1 })
    t.use('ally', 'basic', 6) // 10,000 -> 4,000
    t.use('herta', 'skill')
    expect(amounts(of(t, 'SKILL'))).toEqual([330, 770])
  })

  it('+30 energy, and Basic ATK +20 energy and +1 Skill Point', () => {
    const t = setup({ enemies: 1 })
    t.use('herta', 'skill')
    expect(t.energy()).toBe(30)
    t.use('herta', 'basic')
    expect(t.energy()).toBe(50)
    expect(t.battle.skillPoints).toBe(3)
  })
})

describe('Talent: triggers and the Follow-Up', () => {
  it('one Follow-Up after an ally attack, one AoE hit per enemy that fell to 50% or lower', () => {
    // 3 enemies at 10,000; the ally's AoE of 600% takes each to 4,000: 3 triggers, so 3 hits on each of the 3 enemies.
    const t = setup()
    t.use('ally', 'aoe', 6)
    expect(amounts(t.fua())).toEqual(Array(9).fill(430))
    const followUps = t.actions.filter((a) => a.actor === 'herta' && a.kind === 'followUp')
    expect(followUps).toHaveLength(1)
    // +5 energy per hit; E2 one stack per trigger.
    expect(t.energy()).toBe(15)
    expect(t.q('e2_stacks')).toBe(3)
    expect(t.q('talent_pending')).toBe(0)
  })

  it('only a fall from above 50%: an enemy already below does not trigger again', () => {
    const t = setup()
    t.use('ally', 'basic', 6) // enemy2: 10,000 -> 4,000, one trigger
    expect(t.fua()).toHaveLength(3)
    t.use('ally', 'basic', 1) // enemy2 still below: nothing
    expect(t.fua()).toHaveLength(3)
    // An attack that leaves the enemy above 50% does not trigger either.
    t.use('ally', 'aoe', 0.4) // enemy1/3: 10,000 - 430 - 400 = 9,170
    expect(t.fua()).toHaveLength(3)
  })

  it('her own Follow-Up hits that take another enemy under 50% go on in the same Follow-Up', () => {
    // Talent hits at 13,000 per 100%: 5,590 per hit. The ally's 600% on enemy2 is 1 trigger; that first hit takes enemy1 and enemy3
    // from 10,000 to 4,410 (2 more triggers), so the one Follow-Up has 3 hits.
    const t = setup({ fua: 13_000 })
    t.use('ally', 'basic', 6)
    expect(t.actions.filter((a) => a.actor === 'herta' && a.kind === 'followUp')).toHaveLength(1)
    expect(t.fua()).toHaveLength(9)
    expect(t.q('talent_pending')).toBe(0)
  })

  it('her own Skill triggers her Talent', () => {
    // One enemy at 900: the Skill takes it under 450, then a 1-hit Follow-Up.
    const t = setup({ enemies: 1, hp: 900 })
    t.use('herta', 'skill')
    expect(amounts(t.fua())).toEqual([430])
  })

  it('a crossing without an attack action waits for the next ally attack; a new wave drops it', () => {
    const t = setup()
    t.use('ally', 'extra', 6) // bare Additional DMG: a trigger, but no attack ended
    expect(t.q('talent_pending')).toBe(1)
    expect(t.fua()).toHaveLength(0)
    t.use('ally', 'buff') // an action with no attack: still nothing
    expect(t.fua()).toHaveLength(0)
    t.use('ally', 'basic', 0.01)
    expect(t.fua()).toHaveLength(3)

    const u = setup()
    u.use('ally', 'extra', 6)
    u.battle.timeline.bus.emit('waveStarted', { wave: 2, enemies: [], at: 0 })
    expect(u.q('talent_pending')).toBe(0)
    u.use('ally', 'basic', 0.01)
    expect(u.fua()).toHaveLength(0)
  })

  it('E2: CRIT Rate stacks capped at 5, sent to the kernel; none before E2', () => {
    const t = setup({ enemies: 5 })
    t.use('ally', 'aoe', 6) // 5 triggers
    // A 6th trigger (a fall reported straight on the bus): still 5 stacks, but a 6th hit.
    t.battle.timeline.bus.emit('enemyHpChanged', { enemy: 'enemy1', attacker: 'ally', ability: 'BASIC', before: 10_000, after: 0, maxHp: 10_000, at: 0 })
    t.use('ally', 'basic', 0.01)
    expect(t.fua()).toHaveLength(30)
    expect(t.q('e2_stacks')).toBe(5)
    const t2 = setup({ enemies: 5 })
    t2.use('ally', 'aoe', 6)
    expect(t2.q('e2_stacks')).toBe(5)
    // The first hit already has 1 stack (added before the hit).
    const firstFua = t2.requests.find((r) => r.attacker.characterId === '1013' && r.attacker.characterConditionals?.e2TalentCritStacks !== 0)
    expect(firstFua?.attacker.characterConditionals?.e2TalentCritStacks).toBe(1)
    const e1 = setup({ eidolon: 1 })
    e1.use('ally', 'aoe', 6)
    expect(e1.q('e2_stacks')).toBe(0)
    expect(e1.fua()[0]!.damage).toBeCloseTo(400, 9) // E1: Talent 40%
  })
})

describe('Ultimate', () => {
  it('216% AoE, +20% against a Frozen enemy, costs 110 and gives 5', () => {
    const t = setup()
    t.battle.party.setEnergy('herta', 110)
    t.battle.applyDebuff({ id: FROZEN, target: 'enemy1', source: 'ally', duration: { turns: 1, tick: 'turnEnd' } })
    t.use('herta', 'ultimate')
    expect(of(t, 'ULT').map((d) => [d.enemy, d.damage])).toEqual([['enemy1', 2592], ['enemy2', 2160], ['enemy3', 2160]])
    expect(t.energy()).toBe(5)
  })

  it('cannot be used below 110 energy', () => {
    const t = setup()
    t.battle.party.setEnergy('herta', 109)
    expect(t.battle.member('herta').instance.actions.ultimate!.canUse()).toBe(false)
  })

  it('E6: ATK +25% after the hit (not on the Ultimate itself), for 1 turn', () => {
    const t = setup()
    t.battle.party.setEnergy('herta', 110)
    t.use('herta', 'ultimate')
    const ult = t.requests.filter((r) => r.attacker.characterId === '1013')
    expect(ult.at(-1)?.attacker.characterConditionals?.e6UltAtkBuff).toBe(false)
    expect(t.q('e6_buff')).toBe(true)
    const m = t.battle.timeline.modifiers.get('herta', E6_MODIFIER)!
    expect(m.duration).toMatchObject({ turns: 1, tick: 'turnEnd', countApplicationTurn: true })
    t.use('herta', 'basic')
    expect(t.requests.at(-1)?.attacker.characterConditionals?.e6UltAtkBuff).toBe(true)
    const e5 = setup({ eidolon: 5 })
    e5.battle.party.setEnergy('herta', 110)
    e5.use('herta', 'ultimate')
    expect(e5.q('e6_buff')).toBe(false)
  })
})

describe('E1: Basic ATK Additional DMG against an enemy at 50% HP or less', () => {
  it('40% Additional DMG only if the target was at or below 50% before the hit', () => {
    const t = setup({ enemies: 1 })
    t.use('herta', 'basic')
    expect(amounts(of(t, 'BASIC'))).toEqual([1100])
    t.use('ally', 'basic', 6) // 8,900 -> 2,900
    t.use('herta', 'basic')
    expect(amounts(of(t, 'BASIC')).at(-1)).toBe(1500)
    const e0 = setup({ enemies: 1, eidolon: 0 })
    e0.use('ally', 'basic', 6)
    e0.use('herta', 'basic')
    expect(amounts(of(e0, 'BASIC'))).toEqual([1000])
  })

  it('the Basic that takes the target under 50% gets none', () => {
    // 2,000 HP: the Basic's 1,100 takes it to 900 (under 1,000), priced without the Additional DMG.
    const t = setup({ enemies: 1, hp: 2000 })
    t.use('herta', 'basic')
    expect(amounts(of(t, 'BASIC'))).toEqual([1100])
  })
})

describe('Technique and a profile without HP', () => {
  it('Technique: ATK +40% (Fribbels switch) for 3 of her turns', () => {
    const t = setup({ techniques: true })
    t.start()
    expect(t.q('technique_buff')).toBe(true)
    expect(t.battle.timeline.modifiers.get('herta', TECHNIQUE_MODIFIER)?.duration?.turns).toBe(3)
    const u = setup()
    u.start()
    expect(u.q('technique_buff')).toBe(false)
  })

  it('no HP: no Talent triggers, the Skill bonus on, no E1', () => {
    const t = setup({ hp: undefined, enemies: 1 })
    t.use('ally', 'basic', 600)
    expect(t.fua()).toHaveLength(0)
    t.use('herta', 'skill')
    expect(amounts(of(t, 'SKILL'))).toEqual([478.5, 1116.5])
    t.use('herta', 'basic')
    expect(amounts(of(t, 'BASIC'))).toEqual([1100])
  })
})

describe('review fixes (framework/validation/review-herta-1013.md)', () => {
  it('Skill bonus at exactly 50% HP (the data: GreaterEqual)', () => {
    // HP lost without an ally's damage (no Talent trigger) takes the one enemy to 5,000 of 10,000: the 30% hit still has the bonus
    // (478.5), the 70% hit does not (770).
    const t = setup({ enemies: 1 })
    t.battle.enemies.takeDamage('enemy1', 5000)
    expect(t.hp('enemy1')).toBe(5000)
    t.use('herta', 'skill')
    expect(amounts(of(t, 'SKILL'))).toEqual([478.5, 770])
  })

  it('toughness: Basic 30, Skill 9 + 21 on every enemy, Ultimate 60, Talent 15 per hit (enemies weak to Ice, bar 480)', () => {
    const t = setup({ iceWeak: true })
    const bar = () => t.battle.enemies.ids.map((id) => t.battle.enemies.toughness(id))
    t.use('herta', 'basic')
    expect(bar()).toEqual([480, 450, 480])
    t.use('herta', 'skill')
    expect(bar()).toEqual([450, 420, 450])
    t.battle.party.setEnergy('herta', 110)
    t.use('herta', 'ultimate')
    expect(bar()).toEqual([390, 360, 390])
    // The ally's 600% takes all three under 50%: 3 Talent hits of 15 on each enemy.
    t.use('ally', 'aoe', 6)
    expect(bar()).toEqual([345, 315, 345])
  })

  it('her own Follow-Up does not set off another: a fall caused by a reaction to it waits for the next ally attack', () => {
    const t = setup()
    // A teammate's reaction to Herta's Follow-Up (a bare AoE Additional DMG of 600%) takes enemy1 and enemy3 under 50%.
    let reacted = false
    t.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor !== 'herta' || a.action !== TALENT_ACTION || reacted) return
      reacted = true
      t.battle.attack({ attacker: 'ally', ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 6, hit: 0, additional: true }] })
    })
    t.use('ally', 'basic', 6) // enemy2 falls: one Follow-Up of 1 hit on 3 enemies
    expect(t.actions.filter((a) => a.actor === 'herta' && a.kind === 'followUp')).toHaveLength(1)
    expect(t.fua()).toHaveLength(3)
    expect(t.q('talent_pending')).toBe(2)
    t.use('ally', 'basic', 0.01) // the next ally attack: a 2-hit Follow-Up
    expect(t.fua()).toHaveLength(9)
  })
})
