import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import { AHA_ID } from '../battle/elation'
import type { Path } from '../battle/party'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { ELATION_BRIMMING_MODIFIER, ElationBrimmingWithBlessings } from '../equipment/elationBrimmingWithBlessings'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, HitResult } from '../kernel/types'
import { LevelView } from '../levels/levels'
import type { RunWarning } from '../run/warnings'
import type { Kit } from './kit'
import {
  E2_ELATION_MODIFIER,
  E4_DEBUFF,
  E6_MODIFIER,
  makeTrailblazerElation,
  TECHNIQUE_MODIFIER,
  techniqueElation,
  TrailblazerElation,
  trailblazerElationScalings,
  ULT_CRIT_DMG_MODIFIER,
} from './trailblazerElation'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const EMC = '8010'

/**
 * A fake kernel, per 100%:
 * - EMC: BASIC hit 0 1,000; SKILL hit 0 2,000 and, while her `certifiedBanger` switch is on, hit 1 100 + `certifiedBangerStacks`;
 *   ELATION_SKILL hit 0 100 + `punchlineStacks`.
 * - Others: BASIC 1,000; ELATION_SKILL 100 + `punchlineStacks`.
 */
function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const c = request.attacker.characterConditionals ?? {}
      const p = Number(c.punchlineStacks ?? 0)
      const hits: Record<string, HitResult[]> = { BREAK: [{ damage: 0 }], BASIC: [{ damage: 1000, scaling: 1 }], ELATION_SKILL: [{ damage: 100 + p, scaling: 1 }] }
      if (request.attacker.characterId === EMC) {
        hits.SKILL = [{ damage: 2000, scaling: 1 }]
        if (c.certifiedBanger === true) hits.SKILL.push({ damage: 100 + Number(c.certifiedBangerStacks), scaling: 1 })
      }
      return fakeResult(hits, ZERO_STATS)
    },
  }
}

/** A teammate: Basic ATK, and (on the Elation path) an Elation Skill of 100% to all enemies. */
const makeAlly = (path: Path): Kit => ({
  characterId: 'ally',
  path,
  element: 'Ice',
  maxEnergy: 0,
  create: (battle, self) => {
    const key = self.key
    if (path === 'Elation') {
      battle.elation.registerElationSkill(key, {
        use: () => battle.attack({ attacker: key, ability: 'ELATION_SKILL', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] }),
      })
    }
    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () => battle.performAction(key, 'basic', 'basic', () =>
            battle.attack({ attacker: key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
        },
      },
      attackerState: () => ({ characterConditionals: { punchlineStacks: battle.elation.punchlineTakenIntoAccount() } }),
      teammateState: () => ({}),
    }
  },
})

const locked = (...off: (1 | 2 | 3)[]) =>
  new LevelView(undefined, { abilities: {}, majorTraces: [1, 2, 3].map((n) => !off.includes(n as 1 | 2 | 3)), minorTraces: [], source: 'scenario', abilityVersion: 0 }, 0)

const emc = (eidolon: number, options: { kit?: Kit, levels?: LevelView, lightCone?: boolean, energyRegen?: number } = {}): MemberSetup => {
  const unit = { characterId: EMC, lightConeId: options.lightCone ? '24006' : 'x', eidolon, superimposition: 5 }
  return {
    key: 'emc',
    kit: options.kit ?? TrailblazerElation,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1e9, def: 1000, baseSpd: 100, ...(options.energyRegen !== undefined && { energyRegen: options.energyRegen }) },
    kernel: { unit, build: noBuild },
    ...(options.levels && { levels: options.levels }),
    ...(options.lightCone && { equipment: { lightCone: ElationBrimmingWithBlessings, sets: [] } }),
  }
}
const ally = (key: string, path: Path = 'Elation', baseSpd = 90): MemberSetup => ({
  key,
  kit: makeAlly(path),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd },
  kernel: { unit: { characterId: key, lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

function setup(options: { eidolon?: number, enemies?: number, members?: MemberSetup[], skillPoints?: number, techniques?: boolean, extra?: Partial<BattleSetup> } = {}) {
  const requests: DamageRequest[] = []
  const members = options.members ?? [emc(options.eidolon ?? 6), ally('a'), ally('h', 'Harmony')]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: options.skillPoints ?? 3, techniques: options.techniques ?? false },
    kernel: makeKernel(requests),
    ...options.extra,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (d) => actions.push(d))
  const act = (key: string) => battle.member(key).instance.actions
  const q = (name: string) => battle.member('emc').instance.quantities![name]!()
  const step = () => battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
  const lastEmc = (ability: string) => [...requests].reverse().find((r) => r.attacker.characterId === EMC && ability in fakeHits(r))!
  return { battle, requests, dealt, actions, act, q, step, lastEmc }
}
const fakeHits = (r: DamageRequest) => makeKernel().actionDamage(r).hits
const sum = (dealt: EngineEvents['damageDealt'][], f: (d: EngineEvents['damageDealt']) => boolean) => dealt.filter(f).reduce((t, d) => t + d.damage, 0)
const cbStates = (battle: Battle, key: string) =>
  battle.timeline.modifiers.on(key).filter((m) => m.id.startsWith('elation.cb.')).map((m) => m.stacks)

describe('ability numbers by eidolon (AvatarSkillConfig)', () => {
  it('E0 / E3 / E5 / E6', () => {
    expect(trailblazerElationScalings(0)).toEqual({ basic: 1.0, skill: 0.6, talent: 0.3, ultCritDmg: 0.5, elationBounce: 0.2, elationFinal: 0.6 })
    expect(trailblazerElationScalings(3)).toEqual({ basic: 1.0, skill: 0.66, talent: 0.33, ultCritDmg: 0.5, elationBounce: 0.21, elationFinal: 0.63 })
    expect(trailblazerElationScalings(5)).toEqual({ basic: 1.1, skill: 0.66, talent: 0.33, ultCritDmg: 0.54, elationBounce: 0.22, elationFinal: 0.66 })
    expect(trailblazerElationScalings(6)).toEqual(trailblazerElationScalings(5))
  })
})

describe('Basic ATK and the Talent after an attack', () => {
  it('110% at E6, toughness 30, +1 Skill Point, 20 energy + a fixed 10, +3 Punchline', () => {
    const { battle, act, dealt } = setup({ skillPoints: 2 })
    const before = battle.elation.punchline
    act('emc').basic!.use()
    // 1,000 per 100% x 1.1.
    expect(sum(dealt, (d) => d.ability === 'BASIC')).toBeCloseTo(1100, 9)
    expect(battle.enemies.toughness(battle.primary)).toBe(profile.toughness - 30)
    expect(battle.skillPoints).toBe(3)
    expect(battle.party.get('emc').energy).toBeCloseTo(30, 9)
    expect(battle.elation.punchline - before).toBeCloseTo(3, 9)
  })

  it("the Talent's 10 energy is fixed: with 20% ERR a Basic ATK gives 20 x 1.2 + 10 = 34", () => {
    const { battle, act } = setup({ members: [emc(6, { energyRegen: 0.2 }), ally('a')] })
    act('emc').basic!.use()
    expect(battle.party.get('emc').energy).toBeCloseTo(34, 9)
  })
})

describe('Skill (config order: B3 +2, AoE, Talent hit if holding Certified Banger, then +20)', () => {
  it('without Certified Banger: no Talent hit; 66% AoE with toughness 60 on each; then a 20-point state; 30 + 10 energy, -1 SP, +3 Punchline', () => {
    const { battle, act, dealt } = setup({ enemies: 3 })
    const before = battle.elation.punchline
    act('emc').skill!.use()
    for (const id of battle.enemies.ids) {
      expect(sum(dealt, (d) => d.ability === 'SKILL' && d.enemy === id)).toBeCloseTo(0.66 * 2000, 9)
      expect(battle.enemies.toughness(id)).toBe(profile.toughness - 60)
    }
    expect(cbStates(battle, 'emc')).toEqual([20])
    expect(battle.skillPoints).toBe(2)
    expect(battle.party.get('emc').energy).toBeCloseTo(40, 9)
    expect(battle.elation.punchline - before).toBeCloseTo(3, 9)
  })

  it("holding Certified Banger: the Talent's 33% is priced with the HIGHEST Certified Banger among allies, before the Skill's own 20", () => {
    const { battle, act, dealt, lastEmc } = setup()
    battle.elation.grantCertifiedBanger('emc', 15)
    battle.elation.grantCertifiedBanger('a', 50)
    act('emc').skill!.use()
    const request = lastEmc('SKILL')
    expect(request.attacker.characterConditionals).toMatchObject({ certifiedBanger: true, certifiedBangerStacks: 50 })
    // 0.66 x 2,000 + 0.33 x (100 + 50) = 1,320 + 49.5.
    expect(sum(dealt, (d) => d.ability === 'SKILL')).toBeCloseTo(1320 + 49.5, 9)
    expect(cbStates(battle, 'emc').sort((x, y) => x - y)).toEqual([15, 20])
    // The Talent hit removes no toughness (Skill02 ShowStanceList[0] = 0): only the AoE's 60.
    expect(battle.enemies.toughness(battle.primary)).toBe(profile.toughness - 60)
  })

  it("Aha, Sic 'Em!: after an ally's Elation Skill, her next Skill gains 2 Certified Banger first (enabling the Talent hit); once", () => {
    const { battle, act, dealt, q, step } = setup()
    battle.elation.gainPunchline(10)
    battle.timeline.advance(AHA_ID, 1)
    step()
    // The Instant gave her a state; remove them all to see the mark alone.
    for (const m of battle.timeline.modifiers.on('emc')) if (m.id.startsWith('elation.cb.')) battle.timeline.modifiers.remove('emc', m.id)
    expect(q('sic_em_pending')).toBe(true)
    act('emc').skill!.use()
    // 1,320 + 0.33 x (100 + highest): the +2 is held when the Talent hit is priced; the highest on the team is the ally's Instant state.
    const highest = Math.max(2, ...cbStates(battle, 'a'))
    expect(sum(dealt, (d) => d.ability === 'SKILL')).toBeCloseTo(1320 + 0.33 * (100 + highest), 9)
    expect(cbStates(battle, 'emc').sort((x, y) => x - y)).toEqual([2, 20])
    expect(q('sic_em_pending')).toBe(false)
    act('emc').skill!.use()
    expect(cbStates(battle, 'emc').sort((x, y) => x - y)).toEqual([2, 20, 20])
  })

  it('B3 locked: no mark', () => {
    const { battle, q, step } = setup({ members: [emc(6, { levels: locked(3) }), ally('a')] })
    battle.elation.gainPunchline(10)
    battle.timeline.advance(AHA_ID, 1)
    step()
    expect(q('sic_em_pending')).toBe(false)
  })
})

describe('Ultimate on an ally with an Elation Skill', () => {
  it('+5 Punchline, CRIT DMG buff (3 turns) and E2 Elation (2 turns) on the target, 10 CB, then its Elation Skill at a fixed 20 as its own action', () => {
    const { battle, act, actions, requests } = setup({ eidolon: 2 })
    battle.elation.gainPunchline(7)
    const pool = battle.elation.punchline
    battle.party.setEnergy('emc', 160)
    const started: EngineEvents['ahaInstantStarted'][] = []
    battle.timeline.bus.on('ahaInstantStarted', (e) => started.push(e))
    const elationStarts: EngineEvents['elationSkillStarted'][] = []
    battle.timeline.bus.on('elationSkillStarted', (e) => elationStarts.push(e))
    act('emc').ultimate!.use('a')
    expect(battle.timeline.modifiers.get('a', ULT_CRIT_DMG_MODIFIER)?.turnsLeft).toBe(3)
    expect(battle.timeline.modifiers.get('a', E2_ELATION_MODIFIER)?.turnsLeft).toBe(2)
    expect(cbStates(battle, 'a')).toContain(10)
    // The insert: an elationSkill action of the ally right after the Ultimate, priced at 20 whatever the pool (12).
    expect(actions.map((a) => `${a.actor}:${a.kind}`)).toEqual(['emc:ultimate', 'a:elationSkill'])
    expect(elationStarts).toEqual([expect.objectContaining({ member: 'a', insertedBy: 'emc' })])
    const ally = requests.filter((r) => r.attacker.characterId === 'a')
    expect(ally.at(-1)!.attacker.characterConditionals!.punchlineStacks).toBe(20)
    // Not an Aha Instant: no Instant event, the pool neither consumed nor refilled, no Certified Banger for the 20.
    expect(started).toEqual([])
    expect(battle.elation.punchline).toBeCloseTo(pool + 5, 9)
    expect(cbStates(battle, 'a').filter((x) => x === 20)).toEqual([])
    expect(battle.elation.instant).toBeUndefined()
  })

  it('Screw It, We Ball: +1 Skill Point after the Ultimate; +5 energy back; locked: neither SP nor its CRIT Rate', () => {
    const { battle, act } = setup({ skillPoints: 2 })
    battle.party.setEnergy('emc', 160)
    act('emc').ultimate!.use('a')
    expect(battle.skillPoints).toBe(3)
    expect(battle.party.get('emc').energy).toBeCloseTo(5, 9)
    const off = setup({ skillPoints: 2, members: [emc(6, { levels: locked(2) }), ally('a')] })
    off.battle.party.setEnergy('emc', 160)
    off.act('emc').ultimate!.use('a')
    expect(off.battle.skillPoints).toBe(2)
    off.act('emc').basic!.use()
    expect(off.lastEmc('BASIC').injectedBuffs).toEqual([expect.objectContaining({ stat: 'CRIT_RATE', value: -0.15 })])
  })

  it('on herself: she uses her own Elation Skill at 20 (with E6 CRIT DMG); her own CRIT DMG switch is on', () => {
    const { battle, act, lastEmc } = setup()
    battle.party.setEnergy('emc', 160)
    act('emc').ultimate!.use('emc')
    const r = lastEmc('ELATION_SKILL')
    expect(r.attacker.characterConditionals).toMatchObject({ punchlineStacks: 20, ultCdBuff: true, e6CritDmg: true })
  })

  it('E1: each Skill adds 2 (max 3 stacks) to the 10; spent only on an ally with an Elation Skill', () => {
    const { battle, act, q } = setup({ skillPoints: 5 })
    for (let i = 0; i < 4; i++) act('emc').skill!.use()
    expect(q('e1_stacks')).toBe(3)
    battle.party.setEnergy('emc', 160)
    act('emc').ultimate!.use('h')
    expect(q('e1_stacks')).toBe(3)
    battle.party.setEnergy('emc', 160)
    act('emc').ultimate!.use('a')
    expect(cbStates(battle, 'a')).toContain(16)
    expect(q('e1_stacks')).toBe(0)
    const e0 = setup({ eidolon: 0, skillPoints: 5 })
    e0.act('emc').skill!.use()
    e0.battle.party.setEnergy('emc', 160)
    e0.act('emc').ultimate!.use('a')
    expect(cbStates(e0.battle, 'a')).toContain(10)
    expect(e0.battle.timeline.modifiers.has('a', E2_ELATION_MODIFIER)).toBe(false)
    const e1 = setup({ eidolon: 1 })
    e1.battle.party.setEnergy('emc', 160)
    e1.act('emc').ultimate!.use('a')
    expect(e1.battle.timeline.modifiers.has('a', E2_ELATION_MODIFIER)).toBe(false)
  })
})

describe('Ultimate on an ally without an Elation Skill, and targets', () => {
  it('advances it 50% of a full gauge (not half its remaining AV), no insert, no Certified Banger', () => {
    const { battle, act, actions } = setup()
    // h (SPD 90) already advanced 30%: 70% of a gauge left, 7,000 / 90 AV. The Ultimate takes 50% of a full gauge: 20% left.
    battle.timeline.advance('h', 0.3)
    battle.party.setEnergy('emc', 160)
    act('emc').ultimate!.use('h')
    expect(battle.timeline.av('h')).toBeCloseTo(2000 / 90, 9)
    expect(actions.map((a) => a.kind)).toEqual(['ultimate'])
    expect(cbStates(battle, 'h')).toEqual([])
  })

  it('needs an ally character as its target', () => {
    const { battle, act } = setup()
    battle.party.setEnergy('emc', 160)
    expect(() => act('emc').ultimate!.use()).toThrow(/needs a target/)
    expect(() => act('emc').ultimate!.use('nobody')).toThrow(/not an ally character/)
  })
})

describe('Elation Skill', () => {
  it('8 x 22% at random (toughness 0) and 66% split over the enemies (60 toughness each), with E4 / E6 first; +5 + 10 energy, +3 Punchline', () => {
    const { battle, dealt, step, lastEmc } = setup({ enemies: 3 })
    battle.elation.gainPunchline(30)
    battle.timeline.advance(AHA_ID, 1)
    step()
    const r = lastEmc('ELATION_SKILL')
    const p = Number(r.attacker.characterConditionals!.punchlineStacks)
    // Per 100%: 100 + P. Total over 3 enemies: (8 x 0.22 + 0.66) x (100 + P).
    expect(sum(dealt, (d) => d.attacker === 'emc' && d.ability === 'ELATION_SKILL')).toBeCloseTo((8 * 0.22 + 0.66) * (100 + p), 9)
    for (const id of battle.enemies.ids) {
      expect(battle.enemies.toughness(id)).toBe(profile.toughness - 60)
      expect(battle.timeline.modifiers.get(id, E4_DEBUFF)?.turnsLeft).toBe(2)
    }
    expect(r.attacker.characterConditionals).toMatchObject({ e6CritDmg: true, e4Vulnerability: true })
    expect(battle.timeline.modifiers.get('emc', E6_MODIFIER)?.turnsLeft).toBe(3)
    expect(battle.party.get('emc').energy).toBeCloseTo(15, 9)
  })

  it("the Talent's 3 Punchline after it raise the live pool for the later participants of a natural Instant", () => {
    const { battle, requests, step } = setup()
    battle.elation.gainPunchline(30)
    const pool = battle.elation.punchline
    battle.timeline.advance(AHA_ID, 1)
    step()
    // EMC (Participant ID 120) goes before the unlisted ally: the ally's skill takes the pool + 3.
    const allyReq = requests.filter((r) => r.attacker.characterId === 'a').at(-1)!
    expect(allyReq.attacker.characterConditionals!.punchlineStacks).toBeCloseTo(pool + 3, 9)
  })

  it('E3 levels, no E4 / E6 below them', () => {
    const { battle, step, lastEmc } = setup({ eidolon: 3 })
    battle.elation.gainPunchline(10)
    battle.timeline.advance(AHA_ID, 1)
    step()
    expect(lastEmc('ELATION_SKILL').attacker.characterConditionals).toMatchObject({ e6CritDmg: false, e4Vulnerability: false })
    expect(battle.timeline.modifiers.has('emc', E6_MODIFIER)).toBe(false)
  })
})

describe('teammate state', () => {
  it('CRIT DMG and E2 only for the attacker that holds them; E4 per enemy', () => {
    const { battle, act } = setup({ enemies: 2 })
    battle.party.setEnergy('emc', 160)
    act('emc').ultimate!.use('a')
    const inst = battle.member('emc').instance
    const [e1, e2] = battle.enemies.ids as [string, string]
    expect(inst.teammateState(battle.member('a'), e1).characterConditionals).toMatchObject({ ultCdBuff: true, e2UltElation: true, e4Vulnerability: false })
    expect(inst.teammateState(battle.member('h'), e1).characterConditionals).toMatchObject({ ultCdBuff: false, e2UltElation: false })
    battle.applyDebuff({ id: E4_DEBUFF, target: e2, source: 'emc', duration: { turns: 2, tick: 'turnEnd' } })
    expect(inst.teammateState(battle.member('h'), e2).characterConditionals).toMatchObject({ e4Vulnerability: true })
  })
})

describe('Technique', () => {
  it("all allies' Elation for 3 turns: expected 20% + 10% x 0.4, or the chosen roll", () => {
    expect(techniqueElation('expected')).toBeCloseTo(0.24, 12)
    expect(techniqueElation('hearty')).toBe(0.3)
    expect(techniqueElation('irrepressible')).toBe(0.2)
    const kit = makeTrailblazerElation({ techniqueRoll: 'hearty' })
    const s = setup({ techniques: true, members: [emc(6, { kit }), ally('a')] })
    s.battle.elation.onBattleStart()
    for (const m of s.battle.members) m.instance.onBattleStart?.({ techniques: true })
    expect(s.battle.timeline.modifiers.get('a', TECHNIQUE_MODIFIER)?.turnsLeft).toBe(3)
    const inst = s.battle.member('emc').instance
    expect(inst.teammateState(s.battle.member('a'), s.battle.primary).injectedBuffs).toEqual([expect.objectContaining({ stat: 'ELATION', value: 0.3, target: 'team' })])
    expect(inst.attackerState(s.battle.primary).injectedBuffs).toEqual([expect.objectContaining({ stat: 'ELATION', value: 0.3, target: 'self' })])
    const off = setup()
    for (const m of off.battle.members) m.instance.onBattleStart?.({ techniques: false })
    expect(off.battle.timeline.modifiers.has('a', TECHNIQUE_MODIFIER)).toBe(false)
  })
})

describe('Elation Brimming With Blessings', () => {
  it("after her Ultimate on one ally: the target's Elation buff for 2 turns, read for that attacker only; before its inserted Elation Skill", () => {
    const { battle, act } = setup({ members: [emc(6, { lightCone: true }), ally('a'), ally('h', 'Harmony')] })
    let atInsert: boolean | undefined
    battle.timeline.bus.on('elationSkillStarted', () => {
      atInsert = battle.timeline.modifiers.has('a', ELATION_BRIMMING_MODIFIER)
    })
    battle.party.setEnergy('emc', 160)
    act('emc').ultimate!.use('a')
    expect(atInsert).toBe(true)
    expect(battle.timeline.modifiers.get('a', ELATION_BRIMMING_MODIFIER)?.turnsLeft).toBe(2)
    const lc = battle.member('emc').equipmentInstances[0]!
    expect(lc.teammateState!(battle.member('a'), battle.primary).lightConeConditionals).toEqual({ elationBuff: true })
    expect(lc.teammateState!(battle.member('h'), battle.primary).lightConeConditionals).toEqual({ elationBuff: false })
    expect(lc.attackerState!(battle.primary).lightConeConditionals).toEqual({ elationBuff: false })
  })

  it('only after a Skill or an Ultimate: an ally-targeted action of another kind gives nothing', () => {
    const { battle } = setup({ members: [emc(6, { lightCone: true }), ally('a')] })
    battle.performAction('emc', 'aimed_basic', 'basic', () => battle.targetAlly('emc', 'a'))
    expect(battle.timeline.modifiers.has('a', ELATION_BRIMMING_MODIFIER)).toBe(false)
    battle.performAction('emc', 'aimed_skill', 'skill', () => battle.targetAlly('emc', 'a'))
    expect(battle.timeline.modifiers.has('a', ELATION_BRIMMING_MODIFIER)).toBe(true)
  })

  it('on herself the wearer gets it; a Basic ATK or Skill on enemies gives nothing', () => {
    const { battle, act } = setup({ members: [emc(6, { lightCone: true }), ally('a')] })
    act('emc').skill!.use()
    act('emc').basic!.use()
    expect(battle.timeline.modifiers.has('emc', ELATION_BRIMMING_MODIFIER)).toBe(false)
    battle.party.setEnergy('emc', 160)
    act('emc').ultimate!.use('emc')
    expect(battle.member('emc').equipmentInstances[0]!.attackerState!(battle.primary).lightConeConditionals).toEqual({ elationBuff: true })
  })
})

const warnings = (battle: Battle): RunWarning[] => [...(battle as unknown as { kitWarnings: Map<string, RunWarning> }).kitWarnings.values()]

describe('review fixes (EMC-R2, EMC-R4)', () => {
  const enemy = (name: string, hp: number) => ({ profile: { ...profile, id: name, hp }, name, weaknesses: ['Lightning' as const], rank: 'minion' as const })

  it("EMC-R4: the final hit is split over the enemies still standing after the bounces", () => {
    // Two enemies; the first (37 HP) dies to its share of the bounces. The final 66% then goes whole to the survivor. (37, not 1 or 10:
    // there `shareBounces` stops at the enemy's room with a float residue, ~1e-16 HP, and `Enemies` keeps it on the field: an engine
    // edge reported with this review, not the kit's.)
    const { battle, dealt, step, lastEmc } = setup({
      enemies: 2,
      extra: { stage: { id: 'test', targeting: 'highest-hp', waves: [[enemy('weak', 37), enemy('tough', 5e9)], [enemy('next', 5e9)]] } },
    })
    battle.elation.gainPunchline(30)
    battle.timeline.advance(AHA_ID, 1)
    step()
    const p = Number(lastEmc('ELATION_SKILL').attacker.characterConditionals!.punchlineStacks)
    const mine = dealt.filter((d) => d.attacker === 'emc' && d.ability === 'ELATION_SKILL')
    // The last event is the final hit, on the survivor only, at 66% x (100 + P).
    expect(mine.at(-1)!.enemy).toBe('enemy2')
    expect(mine.at(-1)!.damage).toBeCloseTo(0.66 * (100 + p), 9)
    expect(mine.filter((d) => d.enemy === 'enemy1').map((d) => d.damage)).toEqual([37])
  })

  it('EMC-R2: a refused insert is reported, not dropped silently', () => {
    const { battle, act } = setup()
    // A target whose Elation Skill cannot be used now (`canUse` false): the core refuses the insert and the kit reports it.
    battle.elation.registerElationSkill('a', { canUse: () => false, use: () => {} })
    battle.party.setEnergy('emc', 160)
    act('emc').ultimate!.use('a')
    expect(warnings(battle)).toEqual([expect.objectContaining({ severity: 'warning', code: 'elation-not-modelled', member: 'emc' })])
    expect(warnings(battle)[0]!.message).toMatch(/inserted Elation Skill/)
    const ok = setup()
    ok.battle.party.setEnergy('emc', 160)
    ok.act('emc').ultimate!.use('a')
    expect(warnings(ok.battle)).toEqual([])
  })
})
