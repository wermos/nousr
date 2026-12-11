import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import { AHA_ID } from '../battle/elation'
import type { EnemySpec } from '../battle/enemies'
import type { Path } from '../battle/party'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, HitResult } from '../kernel/types'
import { LevelView, loadLevelTable } from '../levels/levels'
import type { Rule } from '../scenario/types'
import { a2HitId, AeonAha, aeonAhaScalings, FACES_MODIFIER, TALENT_CD_MODIFIER } from './aeonAha'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const AHA = '1511'

/**
 * A fake kernel. Per 100%:
 * - Aeon Aha: BASIC, SKILL and ULT 1,000 + `certifiedBangerStacks` (her Certified Banger as the Punchline); ELATION_SKILL 100 +
 *   `punchlineStacks`.
 * - Others: BASIC 1,000; ELATION_SKILL 100 + `punchlineStacks`.
 * - An Elation extra hit (A2 on the Emanator): 1,000 + its `punchline`.
 */
function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const c = request.attacker.characterConditionals ?? {}
      const p = Number(c.punchlineStacks ?? 0)
      const cb = Number(c.certifiedBangerStacks ?? 0)
      const per = (damage: number, scaling: number): HitResult[] => [{ damage: damage * scaling, scaling }]
      const hits: Record<string, HitResult[]> = request.attacker.characterId === AHA
        ? { BASIC: per(1000 + cb, 0.5), SKILL: per(1000 + cb, 0.5), ULT: per(1000 + cb, 2), ELATION_SKILL: per(100 + p, 0.6), BREAK: [{ damage: 0 }] }
        : { BASIC: per(1000, 1), ELATION_SKILL: per(100 + p, 1), BREAK: [{ damage: 0 }] }
      if (request.extraHits !== undefined && request.extraHits.length > 0) {
        hits.EXTRA = request.extraHits.map((h) => ({ damage: (1000 + (h.damageType === 'ELATION' ? h.punchline : 0)) * h.multiple, scaling: h.multiple }))
      }
      return fakeResult(hits, { ...ZERO_STATS })
    },
  }
}

/** A teammate: Basic ATK 100% on one enemy; an Elation one also has an Elation Skill of 100% on every enemy. */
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

const aha = (o: { eidolon?: number, levels?: LevelView, baseSpd?: number } = {}): MemberSetup => ({
  key: 'aha',
  kit: AeonAha,
  eidolon: o.eidolon ?? 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: o.baseSpd ?? 100 },
  kernel: { unit: { characterId: AHA, lightConeId: '23065', eidolon: o.eidolon ?? 0, superimposition: 1 }, build: noBuild },
  ...(o.levels && { levels: o.levels }),
})
const ally = (key: string, path: Path = 'Elation', baseSpd = 90): MemberSetup => ({
  key,
  kit: makeAlly(path),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd },
  kernel: { unit: { characterId: key, lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})
const locked = (...off: (1 | 2 | 3)[]) =>
  new LevelView(undefined, { abilities: {}, majorTraces: [1, 2, 3].map((n) => !off.includes(n as 1 | 2 | 3)), minorTraces: [], source: 'scenario', abilityVersion: 0 }, 0)

function setup(options: { members?: MemberSetup[], enemies?: number, skillPoints?: number, policy?: Rule[], extra?: Partial<BattleSetup>, techniques?: boolean } = {}) {
  const requests: DamageRequest[] = []
  const members = options.members ?? [aha(), ally('a'), ally('b', 'Harmony', 80)]
  const battle = new Battle({
    members,
    policy: options.policy ?? members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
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
  const self = battle.members.find((m) => m.key === 'aha')?.instance
  const q = (name: string) => self!.quantities![name]!()
  const act = (key: string) => battle.member(key).instance.actions
  const step = () => battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
  const start = () => {
    battle.elation.onBattleStart()
    for (const m of battle.members) m.instance.onBattleStart?.({ techniques: options.techniques ?? false })
    battle.timeline.bus.emit('battleStart', { at: 0 })
  }
  /** Aha (the battle event) acts now. */
  const ahaTurn = () => {
    battle.timeline.advance(AHA_ID, 1)
    step()
  }
  return { battle, requests, dealt, actions, act, q, step, self, start, ahaTurn }
}

const sum = (dealt: EngineEvents['damageDealt'][], filter: (d: EngineEvents['damageDealt']) => boolean) =>
  dealt.filter(filter).reduce((t, d) => t + d.damage, 0)
const own = (t: ReturnType<typeof setup>) => t.self!.attackerState(t.battle.primary).characterConditionals ?? {}
const mate = (t: ReturnType<typeof setup>, key: string) => t.self!.teammateState(t.battle.member(key), t.battle.primary)

describe('the kit', () => {
  it('is Elation, Quantum, no Energy bar (Wishpower is its own), version 0, every ability and trace followed', () => {
    expect([AeonAha.characterId, AeonAha.path, AeonAha.element, AeonAha.maxEnergy, AeonAha.abilityVersions]).toEqual(['1511', 'Elation', 'Quantum', 0, [0]])
    expect(AeonAha.levelsModelled).toEqual({ abilities: ['basic', 'skill', 'ult', 'talent', 'elation'], majorTraces: [1, 2, 3] })
  })

  it("numbers by eidolon (the text's Lv6 / Lv7, Lv10 / Lv12; Fribbels' Lv11 for the Elation Skill at E3)", () => {
    expect(aeonAhaScalings(0)).toEqual({ basic: 0.5, emanatorElation: 0.2, fua: 0.5, ultAoe: 2, ultBounce: 0.6, talentCritDmg: 0.4, elation: 0.6, trueDmg: 0.2 })
    expect(aeonAhaScalings(3)).toMatchObject({ basic: 0.55, ultAoe: 2.16, ultBounce: 0.648, elation: 0.63, fua: 0.5 })
    expect(aeonAhaScalings(5)).toMatchObject({ emanatorElation: 0.22, fua: 0.55, talentCritDmg: 0.44, elation: 0.66, trueDmg: 0.25 })
  })
})

describe('Basic ATK', () => {
  it('50% on one enemy priced with her Certified Banger (20 from the battle start: 0.5 x 1,020 = 510), +1 Skill Point, +1 Wishpower', () => {
    const t = setup()
    t.start()
    t.act('aha').basic!.use()
    expect(sum(t.dealt, (d) => d.attacker === 'aha')).toBeCloseTo(510, 9)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.q('wishpower')).toBe(1)
  })
})

describe('Skill: Emanator of Elation, then the Follow-up ATK', () => {
  it('-1 +1 Skill Point (A2), +1 Wishpower; the Follow-up (its own action) 50% on all, priced with her CB; A2 20% dealt by the Emanator', () => {
    const t = setup({ enemies: 2 })
    t.start()
    const targeted: string[] = []
    t.battle.timeline.bus.on('allyTargeted', (e) => targeted.push(`${e.actor}->${e.target}`))
    t.act('aha').skill!.use('a')
    expect(targeted).toEqual(['aha->a'])
    expect(t.actions.map((a) => [a.actor, a.action, a.kind])).toEqual([['aha', 'skill', 'skill'], ['aha', 'emanator_follow_up', 'followUp']])
    expect(t.battle.skillPoints).toBe(3)
    expect(t.q('wishpower')).toBe(1)
    expect(t.q('has_emanator')).toBe(true)
    // Follow-up: 0.5 x (1,000 + 20) on each of 2 enemies.
    expect(sum(t.dealt, (d) => d.attacker === 'aha' && d.ability === 'SKILL')).toBeCloseTo(2 * 510, 9)
    // A2: the Emanator's Elation extra hit, 0.2 x (1,000 + its 20 Certified Banger) on each enemy, booked to 'a'.
    const a2 = t.dealt.filter((d) => d.attacker === 'a' && d.ability === 'EXTRA')
    expect(a2).toHaveLength(2)
    expect(sum(a2, () => true)).toBeCloseTo(2 * 204, 9)
    const extra = t.requests.find((r) => r.attacker.characterId === 'a' && (r.extraHits?.length ?? 0) > 0)!
    expect(extra.extraHits).toEqual([{ id: a2HitId('aha'), damageType: 'ELATION', multiple: 1, punchline: 20 }])
  })

  it("the Emanator's Elation buff (Fribbels' emanatorElationBuff) for that attacker only; it moves on re-target", () => {
    const t = setup()
    t.start()
    expect(mate(t, 'a').characterConditionals?.emanatorElationBuff).toBe(false)
    t.act('aha').skill!.use('a')
    expect(mate(t, 'a').characterConditionals?.emanatorElationBuff).toBe(true)
    expect(mate(t, 'b').characterConditionals?.emanatorElationBuff).toBe(false)
    t.act('aha').skill!.use('b')
    expect(mate(t, 'a').characterConditionals?.emanatorElationBuff).toBe(false)
    expect(mate(t, 'b').characterConditionals?.emanatorElationBuff).toBe(true)
    // No target: the current Emanator again.
    t.act('aha').skill!.use()
    expect(mate(t, 'b').characterConditionals?.emanatorElationBuff).toBe(true)
  })

  it("+1 Wishpower at each of the Emanator's turn starts (not another ally's)", () => {
    const t = setup()
    t.start()
    t.act('aha').skill!.use('a')
    expect(t.q('wishpower')).toBe(1)
    t.battle.timeline.advance('b', 1)
    t.step()
    expect(t.q('wishpower')).toBe(1)
    t.battle.timeline.advance('a', 1)
    t.step()
    expect(t.q('wishpower')).toBe(2)
  })

  it('refuses herself, a missing target with no Emanator yet, and a downed ally', () => {
    const t = setup()
    t.start()
    expect(() => t.act('aha').skill!.use('aha')).toThrow(/another ally/)
    expect(() => t.act('aha').skill!.use()).toThrow(/needs a target/)
    t.battle.party.knockDown('b')
    expect(() => t.act('aha').skill!.use('b')).toThrow(/downed/)
  })

  it('A2 locked: no Elation hit for the Emanator and no Skill Point back', () => {
    const t = setup({ members: [aha({ levels: locked(1) }), ally('a'), ally('b', 'Harmony', 80)] })
    t.start()
    t.act('aha').skill!.use('a')
    expect(t.battle.skillPoints).toBe(2)
    expect(t.dealt.filter((d) => d.ability === 'EXTRA')).toEqual([])
  })
})

describe('Wishpower and the Ultimate', () => {
  it('caps at 10 (8 plus the overflow); the Ultimate needs 8 and keeps the overflow', () => {
    const t = setup()
    t.start()
    for (let i = 0; i < 7; i++) t.act('aha').basic!.use()
    expect(t.self!.actions.ultimate!.canUse()).toBe(false)
    t.act('aha').basic!.use()
    expect(t.self!.actions.ultimate!.canUse()).toBe(true)
    for (let i = 0; i < 4; i++) t.act('aha').basic!.use()
    expect(t.q('wishpower')).toBe(10)
    t.act('aha').ultimate!.use()
    expect(t.q('wishpower')).toBe(2)
  })

  it('advances Aha 20%, gives Faces of Elation for 3 of her turn starts, 200% on all + 5 x 60% at random (1 enemy: 5,100)', () => {
    const t = setup()
    t.start()
    for (let i = 0; i < 8; i++) t.act('aha').basic!.use()
    const before = t.battle.timeline.gauge(AHA_ID)
    const dealtBefore = sum(t.dealt, (d) => d.attacker === 'aha')
    t.act('aha').ultimate!.use()
    expect(before - t.battle.timeline.gauge(AHA_ID)).toBeCloseTo(2000, 6)
    // ULT per 100%: 1,000 + 20 CB. 2.0 x 1,020 + 5 x 0.6 x 1,020 = 5,100.
    expect(sum(t.dealt, (d) => d.attacker === 'aha') - dealtBefore).toBeCloseTo(5100, 6)
    expect(t.q('faces_of_elation')).toBe(true)
    expect(t.q('faces_turns')).toBe(3)
    expect(own(t).facesOfElation).toBe(true)
    expect(mate(t, 'a').characterConditionals?.facesOfElation).toBe(true)
    const modifier = t.battle.timeline.modifiers.get('aha', FACES_MODIFIER)!
    expect(modifier.duration).toMatchObject({ turns: 3, tick: 'turnStart', clock: 'aha' })
  })
})

describe('Talent', () => {
  it('Punchline reaching 40: +1 Wishpower and every ally CRIT DMG +40% for 3 turns; once until an Aha turn ends', () => {
    const t = setup()
    t.start()
    t.battle.elation.gainPunchline(37)
    expect(t.q('wishpower')).toBe(0)
    t.battle.elation.gainPunchline(1) // 2 from the start + 38 = 40
    expect(t.q('wishpower')).toBe(1)
    for (const key of ['aha', 'a', 'b']) expect(t.battle.timeline.modifiers.get(key, TALENT_CD_MODIFIER)?.duration).toMatchObject({ turns: 3, tick: 'turnEnd' })
    expect(own(t).talentCdBuff).toBe(true)
    expect(mate(t, 'b').characterConditionals?.talentCdBuff).toBe(true)
    t.battle.elation.gainPunchline(5)
    expect(t.q('wishpower')).toBe(1)
    expect(t.q('talent_armed')).toBe(false)
    t.ahaTurn()
    expect(t.q('talent_armed')).toBe(true)
    t.battle.elation.gainPunchline(40)
    expect(t.q('wishpower')).toBe(3) // + her Elation Skill's 1, + the Talent's 1
  })

  it('inside an action the insert comes after it', () => {
    const t = setup()
    t.start()
    const order: string[] = []
    t.battle.timeline.bus.on('actionUsed', (a) => order.push(`${a.actor}:${a.action}:${String(t.q('wishpower'))}`))
    t.battle.performAction('a', 'gift', 'basic', () => {
      t.battle.elation.gainPunchline(50)
      order.push(`inside:${String(t.q('wishpower'))}`)
    })
    order.push(`after:${String(t.q('wishpower'))}`)
    // Not inside the action (0); at its end (the kit's actionUsed listener runs before this test's, so 1 there).
    expect(order).toEqual(['inside:0', 'a:gift:1', 'after:1'])
  })
})

describe('Elation Skill: always last, then True DMG of 20% of the Instant\'s non-True DMG', () => {
  it('1 enemy, pool 30: the ally 130, her 0.6 x 130 = 78; True DMG 0.2 x 208 = 41.6', () => {
    const t = setup({ members: [aha(), ally('a')] })
    t.start()
    t.battle.elation.gainPunchline(28) // 2 + 28 = 30
    t.ahaTurn()
    const skills = t.actions.filter((a) => a.kind === 'elationSkill').map((a) => a.actor)
    expect(skills).toEqual(['a', 'aha'])
    expect(sum(t.dealt, (d) => d.attacker === 'a' && d.ability === 'ELATION_SKILL')).toBeCloseTo(130, 9)
    expect(sum(t.dealt, (d) => d.attacker === 'aha' && d.ability === 'ELATION_SKILL')).toBeCloseTo(78, 9)
    const trues = t.dealt.filter((d) => d.kind === 'TRUE')
    expect(trues).toHaveLength(1)
    expect(trues[0]).toMatchObject({ attacker: 'aha', ability: 'ELATION_SKILL_TRUE_DMG' })
    expect(trues[0]!.damage).toBeCloseTo(41.6, 9)
    expect(t.q('true_dmg_dealt')).toBeCloseTo(41.6, 9)
  })

  it('2 enemies: the total (0.2 x 416 = 83.2) split evenly, 41.6 each; Fribbels\' own True DMG taken out of her hit', () => {
    const t = setup({ members: [aha(), ally('a')], enemies: 2 })
    t.start()
    t.battle.elation.gainPunchline(28)
    t.ahaTurn()
    const trues = t.dealt.filter((d) => d.kind === 'TRUE')
    expect(trues.map((d) => d.enemy).sort()).toEqual([...t.battle.enemies.ids].sort())
    for (const d of trues) expect(d.damage).toBeCloseTo(41.6, 9)
    const mine = t.requests.find((r) => r.attacker.characterId === AHA)!
    expect(mine.injectedBuffs).toContainEqual(expect.objectContaining({ stat: 'TRUE_DMG', value: -0.2, abilityKind: 'ELATION_SKILL', target: 'self' }))
    expect(mate(t, 'a').characterConditionals?.elationSkillTrueDmg).toBe(false)
  })

  it('an ally\'s True DMG in the Instant is not tallied; its other flat DMG is (the "non-True" filter, framework review AA #12)', () => {
    for (const [kind, extra] of [['TRUE', 0], ['FLAT', 0.2 * 1000]] as const) {
      const t = setup({ members: [aha(), ally('a')] })
      t.start()
      t.battle.elation.gainPunchline(28)
      t.battle.timeline.bus.on('ahaInstantStarted', () => {
        t.battle.dealFlatDamage({ attacker: 'a', enemy: t.battle.enemies.ids[0]!, amount: 1000, kind, label: 'TEST' })
      })
      t.ahaTurn()
      expect(t.q('true_dmg_dealt'), kind).toBeCloseTo(41.6 + extra, 9)
    }
  })

  it('a second Instant counts only its own damage (the tally restarts)', () => {
    const t = setup({ members: [aha(), ally('a')] })
    t.start()
    t.battle.elation.gainPunchline(28)
    t.ahaTurn()
    // After the natural turn: pool 0 + 2 = 2.
    t.ahaTurn()
    const trues = t.dealt.filter((d) => d.kind === 'TRUE')
    // Second Instant: ally 102, her 0.6 x 102 = 61.2: 0.2 x 163.2 = 32.64.
    expect(trues[1]!.damage).toBeCloseTo(32.64, 9)
  })

  it('inserted outside an Aha Instant (the Elation Trailblazer\'s Ultimate): no Elation time, no True DMG', () => {
    const t = setup({ members: [aha(), ally('a')] })
    t.start()
    // An Instant first, so a tally exists (41.6 of True DMG from it); the inserted use after it adds none.
    t.battle.elation.gainPunchline(28)
    t.ahaTurn()
    expect(t.dealt.filter((d) => d.kind === 'TRUE')).toHaveLength(1)
    const from = t.dealt.length
    expect(t.battle.elation.useElationSkillNow('aha', { fixedPunchline: 20, source: 'a' })).toBe(true)
    const inserted = t.dealt.slice(from)
    expect(sum(inserted, (d) => d.ability === 'ELATION_SKILL')).toBeCloseTo(72, 9)
    expect(inserted.filter((d) => d.kind === 'TRUE')).toEqual([])
    expect(t.q('wishpower')).toBe(2)
  })
})

describe('Bliss (Faces of Elation): 10% of the Punchline consumed in the Instant comes back at its end', () => {
  it('pool 30 consumed with Faces of Elation: 0 + 2 (refill) + 3 = 5; without: 2', () => {
    for (const faces of [true, false]) {
      const t = setup({ members: [aha(), ally('a')] })
      t.start()
      if (faces) {
        for (let i = 0; i < 8; i++) t.act('aha').basic!.use()
        t.act('aha').ultimate!.use()
      }
      t.battle.elation.gainPunchline(30 - t.battle.elation.punchline)
      t.ahaTurn()
      expect(t.battle.elation.punchline).toBeCloseTo(faces ? 5 : 2, 9)
    }
  })
})

describe('A4: healing or a Shield from a teammate, +1 Wishpower once per Ultimate', () => {
  it('once; not her own; again after the Ultimate', () => {
    const t = setup()
    t.start()
    const heal = (source: string) => t.battle.timeline.bus.emit('healed', { unit: 'aha', amount: 100, overheal: 0, source })
    heal('aha')
    expect(t.q('wishpower')).toBe(0)
    heal('a')
    t.battle.timeline.bus.emit('shieldGranted', { unit: 'aha', key: 's', amount: 10, previous: 0, source: 'b' })
    expect(t.q('wishpower')).toBe(1)
    for (let i = 0; i < 7; i++) t.act('aha').basic!.use()
    t.act('aha').ultimate!.use()
    expect(t.q('wishpower')).toBe(0)
    t.battle.timeline.bus.emit('shieldGranted', { unit: 'aha', key: 's', amount: 10, previous: 0, source: 'b' })
    expect(t.q('wishpower')).toBe(1)
  })

  it('a heal at full HP (no HP restored) still counts: the data has no amount check (framework review AA #18)', () => {
    const t = setup()
    t.start()
    t.battle.timeline.bus.emit('healed', { unit: 'aha', amount: 0, overheal: 100, source: 'a' })
    expect(t.q('wishpower')).toBe(1)
  })

  it('locked: nothing', () => {
    const t = setup({ members: [aha({ levels: locked(2) }), ally('a')] })
    t.start()
    t.battle.timeline.bus.emit('healed', { unit: 'aha', amount: 100, overheal: 0, source: 'a' })
    expect(t.q('wishpower')).toBe(0)
  })
})

describe('battle start: A6 advance 30%, Technique, E1', () => {
  it('A6 advances her 30%; locked, not', () => {
    for (const [levels, moved] of [[undefined, 3000], [locked(3), 0]] as const) {
      const t = setup({ members: [aha({ ...(levels && { levels }) }), ally('a')] })
      const before = t.battle.timeline.gauge('aha')
      t.start()
      expect(before - t.battle.timeline.gauge('aha')).toBeCloseTo(moved, 6)
      expect(own(t).traceSpdElation).toBe(levels === undefined)
    }
  })

  it('the Technique gives Aha an extra turn with a fixed 20 Punchline; E1 starts at 5 Wishpower with Merrymake', () => {
    const t = setup({ members: [aha({ eidolon: 1 }), ally('a')], techniques: true })
    const instants: (number | undefined)[] = []
    t.battle.timeline.bus.on('ahaInstantStarted', (e) => instants.push(e.fixedPunchline))
    t.start()
    expect(t.q('wishpower')).toBe(5)
    expect(own(t).e1Merrymake).toBe(true)
    t.step()
    expect(instants).toEqual([20])
  })
})

describe('Elation Debt (READING AA-DEBT): a phase change costs the new phase 10% of its Max HP', () => {
  const STRIKE: EnemyAttack = { id: 'strike', target: 'single', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0 }
  const bossProfile: EnemyProfile = { id: 'boss', level: 95, atk: 100, spd: 1, hp: 2500, toughness: 300, res: 0.2, controlRes: 0, attacks: [STRIKE], pattern: [STRIKE] }
  const boss: EnemySpec = {
    profile: bossProfile,
    name: 'boss',
    weaknesses: ['Quantum'],
    rank: 'boss',
    maxPhase: 2,
    phases: [
      { hpRatio: 1, opening: [], pattern: [STRIKE], acts: true },
      { hpRatio: 2, opening: [], pattern: [STRIKE], acts: true, enter: { trigger: 'hp-zero', dispel: false, killSummons: false, actions: [] } },
    ],
  }
  const run = (withAha: boolean) => {
    const members = withAha ? [aha(), ally('a')] : [ally('a'), ally('b')]
    const t = setup({ members, extra: { profile: bossProfile, enemyCount: 1, weaknesses: ['Quantum'], stage: { id: 'debt', waves: [[boss]], targeting: 'highest-hp' } } })
    const enemy = t.battle.enemies.ids[0]!
    t.battle.performAction('a', 'kill', 'basic', () => t.battle.dealFlatDamage({ attacker: 'a', enemy, amount: 2500, kind: 'FLAT', label: 'x' }))
    t.battle.enemies.settle()
    return { hp: t.battle.enemies.hp(enemy), max: t.battle.enemies.maxHp(enemy), t }
  }

  it('phase 2 (Max HP 5,000) starts at 4,500 with her on the field, 5,000 without', () => {
    const on = run(true)
    expect([on.max, on.hp]).toEqual([5000, 4500])
    expect(on.t.q('elation_debt_hp')).toBe(500)
    const off = run(false)
    expect(off.hp).toBe(5000)
  })
})

describe('levels below the maximum (K15a)', () => {
  it('scale the multiples from the level table and inject the Talent / Emanator differences', () => {
    const table = loadLevelTable('1511', 0)!
    const row = (key: 'basic' | 'skill' | 'talent', skill: string, level: number) => table.abilities[key]!.skills[skill]!.levels[level - 1]!
    const levels = new LevelView(table, { abilities: { basic: 3, talent: 9, skill: 9 }, majorTraces: [true, true, true], minorTraces: [], source: 'scenario', abilityVersion: 0 }, 0)
    const t = setup({ members: [aha({ levels }), ally('a'), ally('b', 'Harmony', 80)] })
    t.start()
    t.act('aha').basic!.use()
    // Basic ATK level 3: 35% instead of 50%: 0.35 x 1,020.
    expect(row('basic', '151101', 3)[0]).toBe(0.35)
    expect(sum(t.dealt, (d) => d.attacker === 'aha')).toBeCloseTo(0.35 * 1020, 9)
    t.act('aha').skill!.use('a')
    t.battle.elation.gainPunchline(50)
    const buffs = mate(t, 'a').injectedBuffs ?? []
    expect(buffs.find((b) => b.stat === 'ELATION')?.value).toBeCloseTo(row('skill', '151102', 9)[0]! - 0.2, 9)
    expect(buffs.find((b) => b.stat === 'CRIT_DMG')?.value).toBeCloseTo(row('talent', '151104', 9)[8]! - 0.4, 9)
    expect(buffs.find((b) => b.stat === 'CRIT_DMG')!.value).toBeLessThan(0)
  })
})
