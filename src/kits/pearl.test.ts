import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import { AHA_ID, CB_MODIFIER_PREFIX } from '../battle/elation'
import type { Path } from '../battle/party'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, HitResult } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import type { Kit } from './kit'
import {
  ARCHETYPE_CB_ID, archetypeAdvance, archetypeHitId, DEEP_LEARNING_MODIFIER, elationSkillTier, LOW_HP_KEY, makePearl, Pearl, PEARL_CB_ID, pearlScalings,
  procHitId, REPELLENCY_KEY,
} from './pearl'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const PEARL = '1503'

/**
 * Prices per 100% of each hit, so every price shows the switch it was given:
 * - Pearl BASIC hit 0: 1,000. BASIC hit 1 (Imagenate's Elation, only with `deepLearning` and `certifiedBanger`): 100 + `certifiedBangerStacks`.
 * - Pearl ELATION_SKILL hit 0: 100 + `punchlineStacks`. BASIC_HEAL hit 0: 500 with `deepLearning`, else 0. SKILL_HEAL hit 0: 800.
 * - Others: BASIC 1,000, ELATION_SKILL 100 + their `punchlineStacks`.
 * - An extra Elation hit (K23) of anyone: EXTRA, per 100%: 10,000 + 100 x its `punchline`, + 1,000,000 when it is Ice, + 5,000 when the
 *   request's enemy is weak (so the hit's Punchline, element and weakness each show in the number).
 */
function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const c = request.attacker.characterConditionals ?? {}
      const extra: Record<string, HitResult[]> = request.extraHits === undefined ? {} : {
        EXTRA: request.extraHits.map((h) => {
          const perUnit = 10_000 + 100 * (h.damageType === 'ELATION' ? h.punchline : 0) + (h.element === 'Ice' ? 1_000_000 : 0) + (request.enemy?.elementalWeak === true ? 5000 : 0)
          return { damage: perUnit * h.multiple, scaling: h.multiple }
        }),
      }
      if (request.attacker.characterId !== PEARL) {
        const p = Number(c.punchlineStacks ?? 0)
        return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], ELATION_SKILL: [{ damage: 100 + p, scaling: 1 }], BREAK: [{ damage: 0 }], ...extra }, ZERO_STATS)
      }
      const dl = c.deepLearning === true
      const basic: HitResult[] = [{ damage: 1000, scaling: 1 }]
      if (dl && c.certifiedBanger === true) basic.push({ damage: 100 + Number(c.certifiedBangerStacks ?? 0), scaling: 1 })
      return fakeResult({
        BASIC: basic,
        ELATION_SKILL: [{ damage: 100 + Number(c.punchlineStacks ?? 0), scaling: 1 }],
        BASIC_HEAL: [{ damage: dl ? 500 : 0, output: 'HEAL' }],
        SKILL_HEAL: [{ damage: 800, output: 'HEAL' }],
        BREAK: [{ damage: 0 }],
      }, ZERO_STATS)
    },
  }
}

/** A teammate: Basic ATK, an Ultimate (no damage, needs 100 energy), and an Elation Skill (100% AoE) on the Elation path. */
const seen: { key: string, cb: number, punchline: number, extra: boolean }[] = []
const makeAlly = (path: Path): Kit => ({
  characterId: 'ally',
  path,
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => {
    if (path === 'Elation') {
      battle.elation.registerElationSkill(self.key, {
        use: () => battle.attack({ attacker: self.key, ability: 'ELATION_SKILL', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] }),
      })
    }
    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () => {
            seen.push({ key: self.key, cb: battle.elation.certifiedBanger(self.key), punchline: battle.elation.punchline, extra: false })
            battle.performAction(self.key, 'basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }))
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => battle.party.get(self.key).energy >= 100,
          use: () => battle.performAction(self.key, 'ultimate', 'ultimate', () => battle.party.setEnergy(self.key, 0)),
        },
      },
      attackerState: () => ({ characterConditionals: { punchlineStacks: battle.elation.punchlineTakenIntoAccount() } }),
      teammateState: () => ({}),
    }
  },
})

const pearl = (eidolon = 0, levels?: LevelView, kit: Kit = Pearl): MemberSetup => ({
  key: 'pearl',
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 10_000, def: 3000, baseSpd: 100 },
  kernel: { unit: { characterId: PEARL, lightConeId: '23055', eidolon, superimposition: 1 }, build: noBuild },
  ...(levels && { levels }),
})
const ally = (key: string, path: Path, baseSpd = 90): MemberSetup => ({
  key,
  kit: makeAlly(path),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 10_000, def: 1000, baseSpd },
  kernel: { unit: { characterId: key, lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

/** Pearl plus `elation` Elation allies and `other` non-Elation allies (keys a1.., n1..). */
function setup(options: { eidolon?: number, enemies?: number, elation?: number, other?: number, skillPoints?: number, policy?: Rule[], levels?: LevelView, extra?: Partial<BattleSetup>, kit?: Kit } = {}) {
  seen.length = 0
  const requests: DamageRequest[] = []
  const members = [
    pearl(options.eidolon ?? 0, options.levels, options.kit),
    ...Array.from({ length: options.elation ?? 0 }, (_, i) => ally(`a${i + 1}`, 'Elation', 90 - i)),
    ...Array.from({ length: options.other ?? 0 }, (_, i) => ally(`n${i + 1}`, 'Harmony', 80 - i)),
  ]
  const battle = new Battle({
    members,
    policy: options.policy ?? members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: options.skillPoints ?? 5, techniques: false },
    kernel: makeKernel(requests),
    ...options.extra,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const self = battle.member('pearl').instance
  const q = (name: string) => self.quantities![name]!()
  const cb = () => battle.elation.certifiedBanger('pearl')
  return { battle, requests, dealt, act: self.actions, self, q, cb }
}

const total = (dealt: EngineEvents['damageDealt'][], ability?: string, attacker?: string) =>
  dealt.filter((d) => (ability === undefined || d.ability === ability) && (attacker === undefined || d.attacker === attacker)).reduce((sum, d) => sum + d.damage, 0)
const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 9)
const step = (battle: Battle) => battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
const ahaNow = (battle: Battle) => {
  battle.timeline.advance(AHA_ID, 1)
  step(battle)
}
const enemyTurn = (battle: Battle) =>
  battle.enemies.takeTurn({ unit: battle.enemies.ids[0]!, serial: 1, index: 1, at: 0, cycle: 1 })
const lastPearl = (requests: DamageRequest[]) => [...requests].reverse().find((r) => r.attacker.characterId === PEARL)!

describe('scalings', () => {
  it('E0 / E3 / E5 numbers from the in-game text and the level table', () => {
    expect(pearlScalings(0)).toMatchObject({ basic: 0.9, enhanced: 1, enhancedElation: 0.15, elationSkill: [0.1, 0.15, 0.2, 0.4], lowHpReduction: 0.3 })
    expect(pearlScalings(3)).toMatchObject({ basic: 0.99, enhanced: 1.1, enhancedElation: 0.1625, elationSkill: [0.105, 0.1575, 0.21, 0.42] })
    expect(pearlScalings(5)).toMatchObject({ elationSkill: [0.11, 0.165, 0.22, 0.44], lowHpReduction: 0.33 })
    expect([1, 2, 3, 4, 5].map(archetypeAdvance)).toEqual([0.1, 0.15, 0.3, 0.3, 0.3])
    expect([1, 2, 3, 4, 5].map(elationSkillTier)).toEqual([0, 1, 2, 3, 3])
  })
})

describe('Basic ATK', () => {
  it('90% DEF to one enemy, +1 Skill Point, +20 energy, toughness 30; deepLearning off', () => {
    const { battle, act, dealt, requests } = setup({ skillPoints: 3, enemies: 3 })
    act.basic!.use()
    close(total(dealt), 900)
    expect(dealt.map((d) => d.enemy)).toEqual([battle.primary])
    expect(battle.skillPoints).toBe(4)
    expect(battle.party.get('pearl').energy).toBe(20)
    expect(battle.enemies.toughness(battle.primary)).toBe(profile.toughness - 30)
    expect(lastPearl(requests).attacker.characterConditionals?.deepLearning).toBe(false)
  })
})

describe('Talent: her Certified Banger is indefinite and capped at 50', () => {
  it("the core's battle-start 20 becomes her one named indefinite state", () => {
    const { battle, cb } = setup({ elation: 1 })
    battle.elation.onBattleStart()
    expect(cb()).toBe(20)
    const states = battle.timeline.modifiers.on('pearl').filter((m) => m.id.startsWith(CB_MODIFIER_PREFIX))
    expect(states.map((m) => m.id)).toEqual([`${CB_MODIFIER_PREFIX}${PEARL_CB_ID}`])
    expect(states[0]!.turnsLeft).toBeUndefined()
  })

  it('an Aha Instant adds the Punchline taken into account to it, up to 50; it never runs out', () => {
    const { battle, cb } = setup({ elation: 1 })
    battle.elation.onBattleStart() // 20 each, 2 Punchline
    battle.elation.gainPunchline(18) // 20
    ahaNow(battle)
    expect(cb()).toBe(40)
    battle.elation.gainPunchline(30)
    ahaNow(battle)
    expect(cb()).toBe(50)
    // The ally's own states are ordinary 2-turn states.
    expect(battle.timeline.modifiers.on('a1').filter((m) => m.id.startsWith(CB_MODIFIER_PREFIX)).every((m) => m.turnsLeft !== undefined)).toBe(true)
    // Her state has no duration to run out.
    expect(battle.timeline.modifiers.get('pearl', `${CB_MODIFIER_PREFIX}${PEARL_CB_ID}`)!.turnsLeft).toBeUndefined()
  })
})

describe('Skill', () => {
  it('-1 Skill Point, +30 energy, +15 Certified Banger, heals every ally and the lowest-HP% ally twice; deals no damage', () => {
    const { battle, act, dealt, cb } = setup({ elation: 1, other: 1, skillPoints: 3 })
    battle.party.consumeHp('n1', 6000) // n1 at 40%
    battle.party.consumeHp('a1', 3000) // a1 at 70%
    const healed: EngineEvents['healed'][] = []
    battle.timeline.bus.on('healed', (h) => healed.push(h))
    act.skill!.use()
    expect(battle.skillPoints).toBe(2)
    expect(battle.party.get('pearl').energy).toBe(30)
    expect(cb()).toBe(15)
    expect(dealt).toEqual([])
    expect(healed.map((h) => h.unit).sort()).toEqual(['a1', 'n1', 'n1', 'pearl'])
    expect(battle.party.get('n1').hp).toBe(4000 + 1600)
    expect(battle.party.get('a1').hp).toBe(7800)
  })

  it('cannot be used without a Skill Point', () => {
    const { act } = setup({ skillPoints: 0 })
    expect(act.skill!.canUse()).toBe(false)
  })
})

describe('Ultimate', () => {
  it('needs an ally character other than Pearl as its target', () => {
    const { battle, act } = setup({ elation: 1 })
    battle.party.setEnergy('pearl', 180)
    expect(act.ultimate!.canUse()).toBe(true)
    expect(() => act.ultimate!.use()).toThrow(/needs a target/)
    expect(() => act.ultimate!.use('pearl')).toThrow(/cannot target Pearl/)
  })

  it('180 energy, +5; 20 Certified Banger; Deep Learning (3 Charge) on the target; advance 15% with 2 Elation characters, no extra turn', () => {
    const { battle, act, q, cb } = setup({ elation: 1, other: 1 })
    battle.party.setEnergy('pearl', 180)
    const before = battle.timeline.gauge('a1')
    act.ultimate!.use('a1')
    expect(battle.party.get('pearl').energy).toBe(5)
    expect(cb()).toBe(20)
    expect(q('deep_learning')).toBe(true)
    expect(q('deep_learning_charge')).toBe(3)
    expect(battle.timeline.modifiers.has('a1', DEEP_LEARNING_MODIFIER)).toBe(true)
    close(before - battle.timeline.gauge('a1'), 0.15 * 10_000)
    expect(battle.timeline.pendingExtraTurns()).toEqual([])
  })

  it('advance 10% / 30% with 1 / 3 Elation characters (a non-Elation target)', () => {
    for (const [elation, advance] of [[0, 0.1], [2, 0.3]] as const) {
      const { battle, act } = setup({ elation, other: 1 })
      battle.party.setEnergy('pearl', 180)
      const before = battle.timeline.gauge('n1')
      act.ultimate!.use('n1')
      close(before - battle.timeline.gauge('n1'), advance * 10_000)
      expect(battle.timeline.pendingExtraTurns()).toEqual([]) // 3 Elation characters: no extra turn
    }
  })

  it('with 4 Elation characters: also an extra turn, with 30 Certified Banger and 60 Punchline during it, removed at its end', () => {
    const { battle, act } = setup({ elation: 3 })
    battle.party.setEnergy('pearl', 180)
    const before = battle.timeline.gauge('a2')
    act.ultimate!.use('a2')
    close(before - battle.timeline.gauge('a2'), 0.3 * 10_000)
    expect(battle.timeline.pendingExtraTurns()).toEqual(['a2'])
    const gained = battle.elation.accumulatedPunchline
    step(battle)
    expect(seen).toEqual([{ key: 'a2', cb: 30, punchline: 60, extra: false }])
    expect(battle.elation.accumulatedPunchline - gained).toBe(60) // IN-GAME CHECK: a gain, counted as accumulated
    expect(battle.elation.certifiedBanger('a2')).toBe(0)
    expect(battle.timeline.modifiers.has('a2', `${CB_MODIFIER_PREFIX}${ARCHETYPE_CB_ID}`)).toBe(false)
    expect(battle.elation.punchline).toBe(0)
  })

  it("the Archetype's ordinary turn before its owed extra turn gets neither the Certified Banger nor the Punchline", () => {
    const { battle, act } = setup({ elation: 3 })
    battle.party.setEnergy('pearl', 180)
    act.ultimate!.use('a2')
    battle.timeline.bus.emit('turnStart', { unit: 'a2', serial: 1, index: 1, at: 0, cycle: 1 })
    expect(battle.elation.certifiedBanger('a2')).toBe(0)
    expect(battle.elation.punchline).toBe(0)
  })

  it('E2: doubles the extra turn (60 / 120) and advances the other Elation characters too, not Pearl', () => {
    const { battle, act } = setup({ elation: 3, eidolon: 2 })
    battle.party.setEnergy('pearl', 180)
    const g = (k: string) => battle.timeline.gauge(k)
    const before = { a1: g('a1'), a3: g('a3'), pearl: g('pearl') }
    act.ultimate!.use('a2')
    close(before.a1 - g('a1'), 3000)
    close(before.a3 - g('a3'), 3000)
    expect(g('pearl')).toBe(before.pearl)
    step(battle)
    expect(seen[0]).toMatchObject({ key: 'a2', cb: 60, punchline: 120 })
  })

  it('E0 advances only the target', () => {
    const { battle, act } = setup({ elation: 3 })
    battle.party.setEnergy('pearl', 180)
    const before = battle.timeline.gauge('a1')
    act.ultimate!.use('a2')
    expect(battle.timeline.gauge('a1')).toBe(before)
  })
})

describe('Enhanced Basic ATK (Deep Learning)', () => {
  it('Imagenate (Elation Archetype): 100% DEF AoE, toughness 90 each, +30 energy, +1 SP, 15% Elation to all while holding CB, heals', () => {
    const { battle, act, dealt, q, cb } = setup({ elation: 1, enemies: 3, skillPoints: 2 })
    battle.party.setEnergy('pearl', 180)
    act.ultimate!.use('a1') // 20 CB
    battle.party.consumeHp('a1', 5000)
    act.basic!.use()
    // Hit 0: 1,000 x 100% on 3 enemies; hit 1: (100 + 20) x 15% on 3.
    close(total(dealt, 'BASIC'), 3 * 1000 + 3 * 120 * 0.15)
    for (const enemy of battle.enemies.ids) expect(battle.enemies.toughness(enemy)).toBe(profile.toughness - 90)
    expect(battle.skillPoints).toBe(3)
    close(battle.party.get('pearl').energy, 5 + 30)
    expect(battle.party.get('a1').hp).toBe(5000 + 1000)
    expect(q('deep_learning_charge')).toBe(2)
    expect(cb()).toBe(20)
    // Nothing is left unpriced, so the kit raises no warning.
    expect([...(battle as unknown as { kitWarnings: Map<string, { code: string }> }).kitWarnings.values()]).toEqual([])
  })

  it("Imagenate's 60% Ice Elation DMG on the Archetype's stats: an Ice Elation extra hit of the Archetype, on every enemy", () => {
    const { battle, act, dealt, requests } = setup({ elation: 1, enemies: 3, skillPoints: 2 })
    battle.party.setEnergy('pearl', 180)
    act.ultimate!.use('a1')
    battle.elation.gainPunchline(7)
    act.basic!.use()
    // Per 100%: 10,000 + 100 x 7 Punchline + 1,000,000 (Ice) + 5,000 (weak to all). 60% on each of 3 enemies, dealt by a1.
    const archetype = dealt.filter((d) => d.ability === 'EXTRA')
    expect(archetype.map((d) => d.attacker)).toEqual(['a1', 'a1', 'a1'])
    expect(new Set(archetype.map((d) => d.enemy))).toEqual(new Set(battle.enemies.ids))
    close(total(dealt, 'EXTRA', 'a1'), 3 * 0.6 * 1_015_700)
    const asked = requests.filter((r) => r.extraHits !== undefined)
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.every((r) => r.attacker.characterId === 'a1')).toBe(true)
    expect(asked[0]!.extraHits).toEqual([{ id: archetypeHitId('pearl'), damageType: 'ELATION', element: 'Ice', multiple: 1, punchline: 7 }])
    // Only while it is dealt: a1's next request carries no extra hit.
    battle.member('a1').instance.actions.basic!.use()
    expect(requests.at(-1)!.extraHits).toBeUndefined()
    // E3: 66%.
    const e3 = setup({ eidolon: 3, elation: 1 })
    e3.battle.party.setEnergy('pearl', 180)
    e3.act.ultimate!.use('a1')
    e3.act.basic!.use()
    close(total(e3.dealt, 'EXTRA', 'a1'), 0.66 * 1_015_000)
  })

  it('the Archetype hit is priced against the weakness to Ice, not to the Archetype\'s element (Fire)', () => {
    for (const [weaknesses, weak] of [[['Fire'], false], [['Ice'], true]] as const) {
      const { battle, act, dealt, requests } = setup({ elation: 1, extra: { weaknesses: [...weaknesses] } })
      battle.party.setEnergy('pearl', 180)
      act.ultimate!.use('a1')
      act.basic!.use()
      close(total(dealt, 'EXTRA', 'a1'), 0.6 * (1_010_000 + (weak ? 5000 : 0)))
      // Both weakness states were asked for a1 with the hit; the result kept the one of Ice.
      const flags = requests.filter((r) => r.extraHits !== undefined).map((r) => r.enemy?.elementalWeak)
      expect(new Set(flags)).toEqual(new Set([true, false]))
    }
  })

  it('Render the Great Wave (non-Elation Archetype): no Elation hit; at E6 every Enhanced Basic ATK adds 240% Ice Elation DMG on the Archetype', () => {
    const { battle, act, dealt } = setup({ other: 1, enemies: 2 })
    battle.party.setEnergy('pearl', 180)
    act.ultimate!.use('n1')
    act.basic!.use()
    close(total(dealt, 'BASIC'), 2 * 1000)
    expect(total(dealt, 'EXTRA')).toBe(0)
    const e6 = setup({ eidolon: 6, other: 1, enemies: 2 })
    e6.battle.party.setEnergy('pearl', 180)
    e6.act.ultimate!.use('n1')
    e6.act.basic!.use()
    close(total(e6.dealt, 'EXTRA', 'n1'), 2 * 2.4 * 1_015_000)
    // E6 Imagenate: 66% (E3 levels) + 240% in one hit.
    const both = setup({ eidolon: 6, elation: 1 })
    both.battle.party.setEnergy('pearl', 180)
    both.act.ultimate!.use('a1')
    both.act.basic!.use()
    close(total(both.dealt, 'EXTRA', 'a1'), (0.66 + 2.4) * 1_015_000)
  })

  it('no Archetype hit when the Archetype is downed', () => {
    const { battle, act, dealt } = setup({ elation: 1, other: 1 })
    battle.party.setEnergy('pearl', 180)
    act.ultimate!.use('a1')
    battle.party.takeDamage('a1', 1e9, 'x')
    expect(battle.party.get('a1').downed).toBe(true)
    act.basic!.use()
    expect(total(dealt, 'EXTRA')).toBe(0)
  })

  it('3 Charge: the 4th Basic ATK is the plain one and Deep Learning is gone', () => {
    const { battle, act, dealt, q } = setup({ other: 1, enemies: 1 })
    battle.party.setEnergy('pearl', 180)
    act.ultimate!.use('n1')
    for (let i = 0; i < 3; i++) act.basic!.use()
    expect(q('deep_learning')).toBe(false)
    expect(battle.timeline.modifiers.has('n1', DEEP_LEARNING_MODIFIER)).toBe(false)
    act.basic!.use()
    close(total(dealt, 'BASIC'), 3 * 1000 + 900)
  })
})

describe('Elation Skill', () => {
  it('each ally gets a proc for its next attack (40% with 4 Elation characters); Pearl\'s is ELATION_SKILL hit 0 after her next attack', () => {
    const { battle, act, dealt, requests, q } = setup({ elation: 3, enemies: 1 })
    battle.elation.gainPunchline(10)
    battle.elation.grantCertifiedBanger('a1', 30)
    battle.elation.grantCertifiedBanger('pearl', 17)
    // Each proc's attacker's Certified Banger at the moment it is dealt.
    const cbAt = new Map<string, number>()
    battle.timeline.bus.on('damageDealt', (d) => {
      if (d.ability === 'EXTRA') cbAt.set(d.attacker, battle.elation.certifiedBanger(d.attacker))
    })
    ahaNow(battle)
    // Pearl's Elation Skill itself deals nothing; the allies' Elation Skills come after it in the same Instant and are attacks.
    expect(q('proc_pending')).toBe(true)
    // Each ally's proc: an Elation extra hit on its own stats and element (not Ice), priced with ITS OWN Certified Banger (config:
    // not the Instant's 10 Punchline), on the enemy its attack hit: 0.4 x (10,000 + 100 x CB + 5,000 weak) each.
    const asked = requests.flatMap((r) => r.extraHits ?? []).filter((h) => h.id === procHitId('pearl'))
    expect(asked.map((h) => (h.damageType === 'ELATION' ? h.punchline : undefined))).toContain(30)
    for (const key of ['a1', 'a2', 'a3']) {
      const own = dealt.filter((d) => d.ability === 'EXTRA' && d.attacker === key)
      expect(own.map((d) => d.enemy)).toEqual([battle.primary])
      close(own[0]!.damage, 0.4 * (15_000 + 100 * cbAt.get(key)!))
    }
    close(dealt.filter((d) => d.ability === 'EXTRA' && d.attacker === 'a1')[0]!.damage, 0.4 * (15_000 + 100 * 30))
    expect(battle.party.get('pearl').energy).toBe(5)
    const before = total(dealt, 'ELATION_SKILL', 'pearl')
    expect(before).toBe(0)
    const pearlCb = battle.elation.certifiedBanger('pearl')
    expect(pearlCb).not.toBe(battle.elation.punchlineTakenIntoAccount())
    act.basic!.use()
    // Her own proc: ELATION_SKILL hit 0 with `punchlineStacks` = her Certified Banger while it is dealt. 0.4 x (100 + CB).
    close(total(dealt, 'ELATION_SKILL', 'pearl'), 0.4 * (100 + pearlCb))
    expect(q('proc_pending')).toBe(false)
    act.basic!.use()
    close(total(dealt, 'ELATION_SKILL', 'pearl'), 0.4 * (100 + pearlCb))
  })

  it('tiers 10% / 15% / 20% by Elation characters; E4 doubles (21% at E3+ levels -> 42%)', () => {
    for (const [elation, eidolon, multiple] of [[0, 0, 0.1], [1, 0, 0.15], [2, 0, 0.2], [2, 4, 0.42]] as const) {
      const { battle, act, dealt } = setup({ elation, eidolon })
      battle.elation.gainPunchline(5)
      ahaNow(battle)
      const cb = battle.elation.certifiedBanger('pearl')
      act.basic!.use()
      close(total(dealt, 'ELATION_SKILL', 'pearl'), multiple * (100 + cb))
    }
  })

  it("an ally's proc waits for its next attack: a non-attacking action does not use it", () => {
    const { battle, dealt, requests } = setup({ other: 1 })
    battle.elation.gainPunchline(5)
    ahaNow(battle)
    const proc = () => total(dealt, 'EXTRA', 'n1')
    expect(proc()).toBe(0)
    battle.party.setEnergy('n1', 100)
    battle.member('n1').instance.actions.ultimate!.use()
    expect(proc()).toBe(0)
    battle.member('n1').instance.actions.basic!.use()
    // 10% (1 Elation character), priced with n1's Certified Banger (a non-Elation ally holds none): 0.1 x (10,000 + 0 + 5,000).
    expect(battle.elation.certifiedBanger('n1')).toBe(0)
    close(proc(), 0.1 * 15_000)
    expect(requests.filter((r) => r.extraHits !== undefined).flatMap((r) => r.extraHits!)).toContainEqual(
      { id: procHitId('pearl'), damageType: 'ELATION', multiple: 1, punchline: 0 },
    )
    battle.member('n1').instance.actions.basic!.use()
    close(proc(), 0.1 * 15_000)
  })

  it("the proc hits every standing enemy the attack hit (AttackTargetList.GetAliveOnly), each at the attack's hit chance", () => {
    // n1's Basic is single target: the proc hits that one enemy.
    const one = setup({ other: 1, enemies: 3 })
    one.battle.elation.gainPunchline(5)
    ahaNow(one.battle)
    one.battle.member('n1').instance.actions.basic!.use()
    expect(one.dealt.filter((d) => d.ability === 'EXTRA' && d.attacker === 'n1').map((d) => d.enemy)).toEqual([one.battle.primary])
    // An attack on every enemy: the proc hits all three.
    const all = setup({ other: 1, enemies: 3 })
    all.battle.elation.gainPunchline(5)
    ahaNow(all.battle)
    all.battle.performAction('n1', 'sweep', 'skill', () => all.battle.attack({ attacker: 'n1', ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] }))
    const procs = all.dealt.filter((d) => d.ability === 'EXTRA' && d.attacker === 'n1')
    expect(new Set(procs.map((d) => d.enemy))).toEqual(new Set(all.battle.enemies.ids))
    for (const d of procs) close(d.damage, 0.1 * 15_000)
    // A bounce of 2 hits on 3 enemies: each enemy at its chance 1 - (2/3)^2 = 5/9.
    const bounce = setup({ other: 1, enemies: 3 })
    bounce.battle.elation.gainPunchline(5)
    ahaNow(bounce.battle)
    bounce.battle.performAction('n1', 'zap', 'skill', () => bounce.battle.attack({ attacker: 'n1', ability: 'BASIC', parts: [{ shape: 'bounce', scaling: 1, hits: 2, hit: 0 }] }))
    const bprocs = bounce.dealt.filter((d) => d.ability === 'EXTRA' && d.attacker === 'n1')
    expect(bprocs).toHaveLength(3)
    for (const d of bprocs) close(d.damage, (5 / 9) * 0.1 * 15_000)
  })
})

describe('Sensory Latitude (B2)', () => {
  it('+5 Certified Banger at each ally turn start, at most 50 between two of her turn starts', () => {
    const { battle, cb, self } = setup({ other: 1 })
    const turnStart = (unit: string) => battle.timeline.bus.emit('turnStart', { unit, serial: 1, index: 1, at: 0, cycle: 1 })
    turnStart('n1')
    expect(cb()).toBe(5)
    for (let i = 0; i < 12; i++) turnStart('n1')
    expect(cb()).toBe(50)
    expect(self.quantities!.repellency!()).toBe(50 * 200)
  })

  it('the budget resets at her turn start (her own turn start then gives 5)', () => {
    const { battle, cb } = setup({ other: 1 })
    const turnStart = (unit: string) => battle.timeline.bus.emit('turnStart', { unit, serial: 1, index: 1, at: 0, cycle: 1 })
    for (let i = 0; i < 10; i++) turnStart('n1')
    expect(cb()).toBe(50)
    for (let i = 0; i < 8; i++) enemyTurn(battle) // Repellency spends some
    const x = cb()
    expect(x).toBeLessThan(40)
    turnStart('n1') // budget used up: nothing
    expect(cb()).toBe(x)
    turnStart('pearl')
    close(cb(), x + 5)
    turnStart('n1')
    close(cb(), Math.min(50, x + 10))
  })
})

describe('Aesthetic Firewall (B3)', () => {
  it("the Elation Archetype's next Ultimate gives Pearl a fixed 90 energy, once", () => {
    const { battle, act } = setup({ elation: 1 })
    battle.party.setEnergy('pearl', 180)
    act.ultimate!.use('a1')
    const ult = battle.member('a1').instance.actions.ultimate!
    battle.party.setEnergy('a1', 100)
    ult.use()
    expect(battle.party.get('pearl').energy).toBe(5 + 90)
    battle.party.setEnergy('a1', 100)
    ult.use()
    expect(battle.party.get('pearl').energy).toBe(95)
  })

  it('not for a non-Elation Archetype', () => {
    const { battle, act } = setup({ other: 1 })
    battle.party.setEnergy('pearl', 180)
    act.ultimate!.use('n1')
    battle.party.setEnergy('n1', 100)
    battle.member('n1').instance.actions.ultimate!.use()
    expect(battle.party.get('pearl').energy).toBe(5)
  })
})

describe('Talent: Repellency and the low-HP reduction', () => {
  const hpLoss = (withCb: number, attacks = 1) => {
    const { battle, cb } = setup({ other: 1 })
    for (let i = 0; i < withCb; i += 5) battle.timeline.bus.emit('turnStart', { unit: 'n1', serial: 1, index: 1, at: 0, cycle: 1 })
    const start = cb()
    const lost = new Map<string, number>()
    battle.timeline.bus.on('hpLost', (h) => lost.set(h.unit, (lost.get(h.unit) ?? 0) + h.amount))
    for (let i = 0; i < attacks; i++) enemyTurn(battle)
    return { lost, start, after: cb(), battle, sum: [...lost.values()].reduce((a, b) => a + b, 0) }
  }

  it('offsets 60% of every ally hit while Repellency lasts, paid at 200 per Certified Banger point', () => {
    const plain = hpLoss(0)
    const covered = hpLoss(50)
    expect(plain.sum).toBeGreaterThan(0)
    for (const [unit, amount] of plain.lost) close(covered.lost.get(unit)!, 0.4 * amount)
    close((covered.start - covered.after) * 200, 0.6 * plain.sum)
  })

  it('when Repellency runs out the rest is taken after all', () => {
    const plain = hpLoss(0, 4)
    const small = hpLoss(5, 4) // 1,000 Repellency
    expect(0.6 * plain.sum).toBeGreaterThan(1000) // the attacks are bigger than the Repellency
    close(small.sum, plain.sum - 1000)
    expect(small.after).toBe(0)
  })

  it('allies at 50% HP or lower take 30% less DMG (a reduction set from their HP)', () => {
    const { battle } = setup({ other: 1 })
    battle.party.consumeHp('n1', 4000)
    expect(battle.party.damageTakenMultiplier('n1')).toBe(1)
    battle.party.consumeHp('n1', 1000) // 50%
    close(battle.party.damageTakenMultiplier('n1'), 0.7)
    battle.party.heal('n1', 2000, 'pearl')
    expect(battle.party.damageTakenMultiplier('n1')).toBe(1)
  })

  it('talent Lv8 (the account): 26.25%, from the level table', () => {
    const table = loadLevelTable('1503', 0)!
    const levels = { ...maxLevels(table, 0), abilities: { ...maxLevels(table, 0).abilities, talent: 8 } }
    const { battle } = setup({ other: 1, levels: new LevelView(table, levels, 0) })
    battle.party.consumeHp('n1', 6000)
    close(battle.party.damageTakenMultiplier('n1'), 1 - 0.2625)
  })

  it('Pearl downed: both reductions are gone', () => {
    const { battle } = setup({ other: 1 })
    battle.timeline.bus.emit('turnStart', { unit: 'n1', serial: 1, index: 1, at: 0, cycle: 1 })
    enemyTurn(battle)
    battle.party.consumeHp('n1', 6000)
    battle.party.takeDamage('pearl', 1e9, 'x')
    expect(battle.party.damageTakenMultiplier('n1')).toBe(1)
    expect(LOW_HP_KEY).not.toBe(REPELLENCY_KEY)
  })
})

describe('levels below the maximum (K15)', () => {
  it("Ultimate Lv8: the Archetype's Ice Elation DMG is 52.5% (the table's 150303 parameter 1), not 60%", () => {
    const table = loadLevelTable('1503', 0)!
    const max = maxLevels(table, 0)
    const { battle, act, dealt } = setup({ elation: 1, levels: new LevelView(table, { ...max, abilities: { ...max.abilities, ult: 8 } }, 0) })
    battle.party.setEnergy('pearl', 180)
    act.ultimate!.use('a1')
    act.basic!.use()
    close(total(dealt, 'EXTRA', 'a1'), 0.525 * 1_015_000)
  })

  it('Basic ATK Lv5: 81% DEF; Elation Skill Lv8: 35% at 4 Elation characters', () => {
    const table = loadLevelTable('1503', 0)!
    const max = maxLevels(table, 0)
    const levels = { ...max, abilities: { ...max.abilities, basic: 5, elation: 8 } }
    const { battle, act, dealt } = setup({ elation: 3, levels: new LevelView(table, levels, 0) })
    act.basic!.use()
    close(total(dealt, 'BASIC'), 810)
    battle.elation.gainPunchline(6)
    ahaNow(battle)
    const before = total(dealt, 'ELATION_SKILL', 'pearl')
    const cb = battle.elation.certifiedBanger('pearl')
    act.basic!.use()
    close(total(dealt, 'ELATION_SKILL', 'pearl') - before, 0.35 * (100 + cb))
  })
})

describe('Technique and E1', () => {
  it('technique: 20 Certified Banger and Deep Learning (2 Charge) on the first other Elation character; Firewall armed', () => {
    const { battle, q, cb } = setup({ other: 1, elation: 1 })
    battle.member('pearl').instance.onBattleStart!({ techniques: true })
    expect(cb()).toBe(20)
    expect(q('deep_learning_charge')).toBe(2)
    expect(battle.timeline.modifiers.has('a1', DEEP_LEARNING_MODIFIER)).toBe(true)
    battle.party.setEnergy('a1', 100)
    battle.member('a1').instance.actions.ultimate!.use()
    expect(battle.party.get('pearl').energy).toBe(90)
  })

  it('technique_target: Deep Learning on the named member (the overworld active character), not the first Elation one', () => {
    // Recording 21.56.14.24 (ledger row 41): SW LV.999, in slot 4, was the active character at combat entry and held the Archetype.
    const { battle, q, cb } = setup({ elation: 2, kit: makePearl({ techniqueTarget: 'a2' }) })
    battle.member('pearl').instance.onBattleStart!({ techniques: true })
    expect(cb()).toBe(20)
    expect(q('deep_learning_charge')).toBe(2)
    expect(battle.timeline.modifiers.has('a2', DEEP_LEARNING_MODIFIER)).toBe(true)
    expect(battle.timeline.modifiers.has('a1', DEEP_LEARNING_MODIFIER)).toBe(false)
    // Aesthetic Firewall follows the named Archetype: a1's Ultimate gives Pearl nothing, a2's gives 90 Energy.
    battle.party.setEnergy('a1', 100)
    battle.member('a1').instance.actions.ultimate!.use()
    expect(battle.party.get('pearl').energy).toBe(0)
    battle.party.setEnergy('a2', 100)
    battle.member('a2').instance.actions.ultimate!.use()
    expect(battle.party.get('pearl').energy).toBe(90)
  })

  it('E1: a fatal blow on an ally leaves it at 50% Max HP instead, twice per battle', () => {
    const { battle } = setup({ other: 1, eidolon: 1 })
    for (let i = 0; i < 2; i++) {
      battle.party.takeDamage('n1', 1e9, 'x')
      expect(battle.party.get('n1').hp).toBe(5000)
    }
    battle.party.takeDamage('n1', 1e9, 'x')
    expect(battle.party.get('n1').downed).toBe(true)
  })
})

describe('kernel conditionals', () => {
  it('as the attacker and as a teammate', () => {
    const { battle, act, requests } = setup({ other: 1 })
    battle.party.setEnergy('pearl', 180)
    act.ultimate!.use('n1')
    act.basic!.use()
    expect(lastPearl(requests).attacker.characterConditionals).toMatchObject({
      deepLearning: true, certifiedBanger: true, certifiedBangerStacks: 20, lowestHpTargetHeal: false, traceDefToElation: true, e1ElationShare: false, e6Buffs: false,
    })
    battle.member('n1').instance.actions.basic!.use()
    const mate = requests.at(-1)!.teammates.find((t) => t.characterId === PEARL)!
    expect(mate.characterConditionals).toMatchObject({ deepLearning: true, elationSkillProc: false, certifiedBangerStacks: 20, traceEffectRes: true, e1ElationShare: false })
  })
})
