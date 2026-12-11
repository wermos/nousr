import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EnemySpec } from '../battle/enemies'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import { levelsFromScan } from '../levels/resolve'
import type { Kit } from './kit'
import { E4_RES_MODIFIER, EXPOSED_MODIFIER, Pela, pelaScalings, TECHNIQUE_DEF_MODIFIER } from './pela'

/**
 * Pela (1106) on the fake kernel: 1,000 damage per 100% ATK. Worked numbers come from the in-game text (docs/kit-text/1106.txt) and the
 * level table (data/levels/1106.json), not from the kit.
 */
const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const table = loadLevelTable('1106', 0)!

/** Pela's hits as Fribbels builds them: hit 1 of each ability is E6's 40% Additional DMG, present only with `enemyDebuffed`. */
function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      if (request.attacker.characterId !== '1106') return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 100 }] })
      const e = request.attacker.eidolon
      const s = pelaScalings(e)
      const e6 = e >= 6 && request.attacker.characterConditionals?.enemyDebuffed === true
      const hit = (scaling: number) => ({ damage: 1000 * scaling, scaling })
      const extra = e6 ? [hit(0.4)] : []
      return fakeResult({ BASIC: [hit(s.basic), ...extra], SKILL: [hit(s.skill), ...extra], ULT: [hit(s.ult), ...extra], BREAK: [{ damage: 100 }] })
    },
  }
}

/** A teammate of another kit: a Basic ATK on the primary that debuffs nothing. */
const Ally: Kit = {
  characterId: 'ally',
  path: 'Destruction',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () =>
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

interface Options extends Partial<BattleSetup> {
  eidolon?: number
  /** Pela's SPD. The default 1 means she never takes a turn; tests use her actions directly. */
  spd?: number
  energyRegen?: number
  levels?: LevelView
}

function setup(o: Options = {}) {
  const { eidolon = 0, spd = 1, energyRegen = 0, levels, ...overrides } = o
  const requests: DamageRequest[] = []
  const pela: MemberSetup = {
    key: 'pela',
    kit: Pela,
    eidolon,
    affinitiveEidolon: false,
    ...(levels !== undefined && { levels }),
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: spd, energyRegen },
    kernel: { unit: { characterId: '1106', lightConeId: '21015', eidolon, superimposition: 5 }, build: noBuild },
  }
  const ally: MemberSetup = {
    key: 'ally',
    kit: Ally,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 1 },
    kernel: { unit: { characterId: 'ally', lightConeId: '20000', eidolon: 0, superimposition: 1 }, build: noBuild },
  }
  const battle = new Battle({
    members: [pela, ally],
    policy: [{ unit: 'pela', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 5,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(requests),
    ...overrides,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const act = battle.member('pela').instance.actions
  const use = (action: string) => act[action]!.use()
  const ult = () => {
    battle.party.setEnergy('pela', 110)
    use('ultimate')
  }
  const energy = () => battle.party.get('pela').energy
  const q = (name: string) => battle.member('pela').instance.quantities![name]!()
  /** Her own kernel requests so far (a request prices every ability; the name says which action the test just took). */
  const own = (_action: string) => requests.filter((r) => r.attacker.characterId === '1106')
  const allyRequests = () => requests.filter((r) => r.attacker.characterId === 'ally')
  const pelaEntry = (r: DamageRequest) => r.teammates.find((t) => t.characterId === '1106')!
  const pelaDealt = (ability: string) => dealt.filter((d) => d.attacker === 'pela' && d.ability === ability)
  return { battle, requests, dealt, use, ult, energy, q, own, allyRequests, pelaEntry, pelaDealt, ids: battle.enemies.ids }
}

const levelsWith = (eidolon: number, change: (l: MemberLevels) => MemberLevels) => new LevelView(table, change(maxLevels(table, eidolon)), eidolon)

// ---------------------------------------------------------------- numbers from the text

describe('Pela: multiples from the in-game text', () => {
  it('E0: Basic ATK 100%, Skill 210%, Ultimate 100% with DEF -40%, Talent 10 energy (Lv6 / Lv10 lines)', () => {
    expect(pelaScalings(0)).toEqual({ basic: 1.0, skill: 2.1, ult: 1.0, exposedDef: 0.4, talentEnergy: 10 })
  })

  it('E3 raises the Skill to 231% and the Basic ATK to 110% (Lv12 / Lv7); E5 the Ultimate to 108% / DEF -42% and the Talent to 11', () => {
    expect(pelaScalings(3)).toEqual({ basic: 1.1, skill: 2.31, ult: 1.0, exposedDef: 0.4, talentEnergy: 10 })
    expect(pelaScalings(5)).toEqual({ basic: 1.1, skill: 2.31, ult: 1.08, exposedDef: 0.42, talentEnergy: 11 })
  })

  it('is the original kit (version 0), a Nihility Ice character with 110 energy, following every ability and major trace', () => {
    expect(Pela).toMatchObject({ characterId: '1106', abilityVersions: [0], path: 'Nihility', element: 'Ice', maxEnergy: 110 })
    expect(Pela.levelsModelled).toEqual({ abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] })
  })

  it('the multiples reach the kernel as each hit\'s scaling, Basic / Skill on the primary and the Ultimate on every enemy', () => {
    const t = setup({ eidolon: 0, enemyCount: 3 })
    t.use('basic')
    t.use('skill')
    t.ult()
    expect(t.pelaDealt('BASIC').map((d) => d.scaling)).toEqual([1])
    expect(t.pelaDealt('SKILL').map((d) => d.scaling)).toEqual([2.1])
    expect(t.pelaDealt('ULT').map((d) => [d.enemy, d.scaling])).toEqual(t.ids.map((id) => [id, 1]))
  })
})

// ---------------------------------------------------------------- energy and Skill Points

describe('Pela: resources and the Talent', () => {
  it('Basic ATK +1 Skill Point and +20 energy; Skill -1 Skill Point and +30; Ultimate costs 110, then +5', () => {
    const t = setup()
    t.use('basic')
    // The enemy holds no debuff after a Basic ATK here (no light cone module): no Talent energy.
    expect([t.battle.skillPoints, t.energy()]).toEqual([4, 20])
    t.battle.party.setEnergy('pela', 0)
    t.use('skill')
    expect([t.battle.skillPoints, t.energy()]).toEqual([3, 30])
    t.ult()
    // +5, and the Talent's +10: Exposed is on every enemy the Ultimate attacked.
    expect(t.energy()).toBe(15)
  })

  it('cannot use the Skill without a Skill Point, nor the Ultimate below 110 energy', () => {
    const t = setup({ start: { energy: 0, skillPoints: 0, techniques: false } })
    const act = t.battle.member('pela').instance.actions
    expect(act.skill!.canUse()).toBe(false)
    t.battle.party.setEnergy('pela', 109.9)
    expect(act.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('pela', 110)
    expect(act.ultimate!.canUse()).toBe(true)
  })

  it('Talent: +10 energy once per attack when an attacked enemy holds a debuff (5 Exposed enemies: still 10); E5: 11', () => {
    const t = setup({ enemyCount: 5 })
    t.ult()
    expect(t.energy()).toBe(5 + 10)
    t.battle.party.setEnergy('pela', 0)
    t.use('basic')
    expect(t.energy()).toBe(20 + 10)
    const e5 = setup({ eidolon: 5 })
    e5.ult()
    expect(e5.energy()).toBe(5 + 11)
  })

  it('Talent on an uncertain debuff: at its chance (a 50% debuff from elsewhere: Basic ATK 20 + 0.5 x 10 = 25)', () => {
    const t = setup()
    t.battle.applyDebuff({ id: 'other.half', target: t.ids[0]!, source: 'ally', chance: 0.5 })
    t.use('basic')
    expect(t.energy()).toBeCloseTo(25, 12)
  })

  it('Talent and ability energy are scaled by Energy Regeneration Rate (PE-C1), here +20%: Ultimate 5 x 1.2 + 10 x 1.2 = 18', () => {
    const t = setup({ energyRegen: 0.2 })
    t.ult()
    expect(t.energy()).toBeCloseTo(18, 12)
  })

  it('E1: +5 energy when an ally defeats an enemy (a stage), nothing below E1', () => {
    const atk = profile.attacks[0]!
    const foe = (name: string, hp: number): EnemySpec => ({ profile: { ...profile, id: name, hp, spd: 1, pattern: [atk] }, name, rank: 'minion' })
    const stage = { id: 'two-waves', waves: [[foe('a', 500)], [foe('b', 1e9)]], targeting: 'highest-hp' as const }
    for (const [eidolon, expected] of [[1, 20 + 10 + 5], [0, 20 + 10]] as const) {
      const t = setup({ eidolon, stage })
      // The Basic ATK (1,000 damage) defeats the 500-HP enemy: +20, no Talent (no debuff on it), the stage's +10 kill energy, +5 from E1.
      t.use('basic')
      expect(t.energy(), `E${eidolon}`).toBe(expected)
    }
  })

  it('E1: a teammate\'s kill counts, a forced removal (no killer: a wave sweep, a phase change) does not (PE-C5)', () => {
    const t = setup({ eidolon: 1 })
    const defeat = (extra: { killer?: { unit: string, memosprite: boolean }, forced?: true }) =>
      t.battle.timeline.bus.emit('enemyDefeated', { enemy: 'x', wave: 1, at: 0, cycle: 1, ...extra })
    defeat({ forced: true })
    expect(t.energy()).toBe(0)
    defeat({ killer: { unit: 'ally', memosprite: false } })
    expect(t.energy()).toBe(5)
  })
})

// ---------------------------------------------------------------- Exposed, E4, technique

describe('Pela: her debuffs', () => {
  it('Ultimate: Exposed on every enemy BEFORE the damage (the Ultimate is priced with it), 2 turns counted at the enemy\'s turn ends', () => {
    const t = setup({ enemyCount: 3 })
    t.ult()
    expect(t.own('ULT').every((r) => r.attacker.characterConditionals?.ultDefPenDebuff === true)).toBe(true)
    for (const id of t.ids) {
      const m = t.battle.timeline.modifiers.get(id, EXPOSED_MODIFIER)!
      expect([m.debuff, m.duration?.turns, m.duration?.tick]).toEqual([true, 2, 'turnEnd'])
    }
    expect(t.q('exposed_count')).toBe(3)
    expect(t.q('exposed_turns')).toBe(2)
  })

  it('E4: a teammate\'s hit has `e4SkillResShred` only on an enemy that holds the Ice RES reduction', () => {
    const t = setup({ eidolon: 4 })
    t.battle.member('ally').instance.actions.basic!.use()
    expect(t.pelaEntry(t.allyRequests().at(-1)!).characterConditionals).toMatchObject({ e4SkillResShred: false })
    t.use('skill')
    t.battle.member('ally').instance.actions.basic!.use()
    expect(t.pelaEntry(t.allyRequests().at(-1)!).characterConditionals).toMatchObject({ e4SkillResShred: true })
  })

  it('a teammate\'s hit on an Exposed enemy has her `ultDefPenDebuff` on; on a clean enemy off', () => {
    const t = setup()
    t.battle.member('ally').instance.actions.basic!.use()
    expect(t.pelaEntry(t.allyRequests().at(-1)!).characterConditionals).toMatchObject({ ultDefPenDebuff: false, e4SkillResShred: false })
    t.ult()
    t.battle.member('ally').instance.actions.basic!.use()
    expect(t.pelaEntry(t.allyRequests().at(-1)!).characterConditionals).toMatchObject({ ultDefPenDebuff: true })
  })

  it('Exposed wears off after 2 of the enemy\'s turns', () => {
    const t = setup({ enemyCount: 1, cycles: 6 })
    t.ult()
    const enemy = t.ids[0]!
    // This listener runs before the engine's tick at the same turn end, so `ends` counts the turn end that removes it.
    let ends = 0
    let removedAt: number | undefined
    let reason: string | undefined
    t.battle.timeline.bus.on('turnEnd', (turn) => {
      if (turn.unit === enemy) ends += 1
    })
    t.battle.timeline.bus.on('modifierRemoved', (e) => {
      if (e.modifier.id !== EXPOSED_MODIFIER || removedAt !== undefined) return
      removedAt = ends
      reason = e.reason
    })
    t.battle.run()
    expect([removedAt, reason]).toEqual([2, 'expired'])
    expect(t.battle.timeline.modifiers.has(enemy, EXPOSED_MODIFIER)).toBe(false)
  })

  it('E4: the Skill puts Ice RES -12% on its target BEFORE the damage (2 turns, counted at turn starts); below E4 nothing', () => {
    const t = setup({ eidolon: 4 })
    t.use('skill')
    const m = t.battle.timeline.modifiers.get(t.ids[0]!, E4_RES_MODIFIER)!
    expect([m.debuff, m.duration?.turns, m.duration?.tick]).toEqual([true, 2, 'turnStart'])
    expect(t.own('SKILL').at(-1)!.attacker.characterConditionals).toMatchObject({ e4SkillResShred: true, enemyDebuffed: true })
    const e3 = setup({ eidolon: 3 })
    e3.use('skill')
    expect(e3.battle.timeline.modifiers.has(e3.ids[0]!, E4_RES_MODIFIER)).toBe(false)
    expect(e3.own('SKILL').at(-1)!.attacker.characterConditionals).toMatchObject({ e4SkillResShred: false, enemyDebuffed: false })
  })

  it('every debuff she inflicts in an action is in the action\'s `debuffed` list (Acheron\'s talent reads it)', () => {
    const t = setup({ eidolon: 4, enemyCount: 3 })
    const actions: EngineEvents['actionUsed'][] = []
    t.battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
    t.use('skill')
    t.ult()
    expect(actions.map((a) => [a.action, a.debuffed.length])).toEqual([['skill', 1], ['ultimate', 3]])
  })

  it('Exposed is registered for hits no character makes: DEF -42% at E5, -40% below', () => {
    for (const [eidolon, value] of [[5, 0.42], [0, 0.4]] as const) {
      const t = setup({ eidolon })
      expect(t.battle.enemyDebuffs(t.ids[0]!).defReduction).toBe(0)
      t.ult()
      expect(t.battle.enemyDebuffs(t.ids[0]!).defReduction, `E${eidolon}`).toBeCloseTo(value, 12)
    }
  })

  it('Technique (on): 80% ATK to one random enemy (no Toughness, outside any action), then DEF -20% on every enemy for 2 turns', () => {
    const t = setup({ enemyCount: 2, cycles: 1, start: { energy: 0, skillPoints: 3, techniques: true } })
    const order: string[] = []
    t.battle.timeline.bus.on('damageDealt', (d) => d.attacker === 'pela' && order.push(`hit:${d.enemy}`))
    const applied: [boolean, number | undefined, string | undefined][] = []
    t.battle.timeline.bus.on('modifierApplied', ({ modifier }) => {
      if (modifier.id !== TECHNIQUE_DEF_MODIFIER) return
      order.push(`def:${modifier.target}`)
      applied.push([modifier.debuff, modifier.duration?.turns, modifier.duration?.tick])
    })
    const r = t.battle.run()
    // One random hit split over 2 enemies: 0.8 / 2 = 0.4 each, before the DEF reduction.
    expect(order.slice(0, 4)).toEqual([...t.ids.map((id) => `hit:${id}`), ...t.ids.map((id) => `def:${id}`)])
    expect(t.pelaDealt('BASIC').slice(0, 2).map((d) => d.scaling)).toEqual([0.4, 0.4])
    expect(r.actions.filter((a) => a.actor === 'pela' && a.at === 0)).toEqual([])
    expect(applied).toEqual([[true, 2, 'turnStart'], [true, 2, 'turnStart']])
  })

  it('the Technique\'s DEF -20% reaches a teammate\'s hit as injected DEF_PEN and the registry; without the Technique nothing', () => {
    // The ally attacks as soon as the reduction is on (inside the battle-start insert), so its request is the first one priced with it.
    const t = setup({ cycles: 1, start: { energy: 0, skillPoints: 3, techniques: true } })
    let registry: number | undefined
    t.battle.timeline.bus.on('modifierApplied', ({ modifier }) => {
      if (modifier.id !== TECHNIQUE_DEF_MODIFIER) return
      t.battle.member('ally').instance.actions.basic!.use()
      registry = t.battle.enemyDebuffs(t.ids[0]!).defReduction
    })
    t.battle.run()
    const first = t.allyRequests()[0]!
    // A teammate's 'team' injections are merged into the attacker's own request.
    expect(first.injectedBuffs).toContainEqual({ stat: 'DEF_PEN', value: 0.2, target: 'team', label: 'Pela Technique DEF reduction' })
    expect(registry).toBeCloseTo(0.2, 12)
    const off = setup({ cycles: 1 })
    off.battle.member('ally').instance.actions.basic!.use()
    expect(off.allyRequests()[0]!.injectedBuffs ?? []).toEqual([])
  })

  it('Exposed and the Technique\'s DEF cut carry `STAT_DefenceDown` (what Before the Tutorial Mission Starts reads); E4\'s RES cut does not', () => {
    // The light cone's own test: `battle.anyPresent(enemy, (m) => m.flags.includes('STAT_DefenceDown'))`.
    const defDown = (t: ReturnType<typeof setup>, enemy: string) => t.battle.anyPresent(enemy, (m) => m.flags.includes('STAT_DefenceDown'))
    const ult = setup({ eidolon: 4, enemyCount: 3 })
    ult.use('skill')
    expect(ult.battle.timeline.modifiers.has(ult.battle.primary, E4_RES_MODIFIER)).toBe(true)
    expect(ult.ids.map((id) => defDown(ult, id))).toEqual([0, 0, 0])
    ult.ult()
    expect(ult.ids.map((id) => defDown(ult, id))).toEqual([1, 1, 1])
    expect(ult.ids.map((id) => ult.battle.timeline.modifiers.get(id, EXPOSED_MODIFIER)!.flags)).toEqual([['STAT_DefenceDown'], ['STAT_DefenceDown'], ['STAT_DefenceDown']])

    const tech = setup({ enemyCount: 2, cycles: 1, start: { energy: 0, skillPoints: 3, techniques: true } })
    const seen: number[] = []
    tech.battle.timeline.bus.on('modifierApplied', ({ modifier }) => {
      if (modifier.id === TECHNIQUE_DEF_MODIFIER) seen.push(defDown(tech, modifier.target))
    })
    tech.battle.run()
    expect(seen).toEqual([1, 1])
  })
})

// ---------------------------------------------------------------- traces and E6

describe('Pela: traces, E6', () => {
  it('Bash (B1): `enemyDebuffed` follows the enemy\'s debuffs (off on a clean enemy, on after Exposed); locked: its 20% is taken back', () => {
    const t = setup()
    t.use('basic')
    expect(t.own('BASIC').at(-1)!.attacker.characterConditionals?.enemyDebuffed).toBe(false)
    t.ult()
    t.use('basic')
    expect(t.own('BASIC').at(-1)!.attacker.characterConditionals?.enemyDebuffed).toBe(true)
    expect(t.own('BASIC').at(-1)!.injectedBuffs ?? []).toEqual([])
    const locked = setup({ levels: levelsWith(0, (l) => ({ ...l, majorTraces: [false, true, true] })) })
    locked.use('basic')
    // On a clean enemy there is no 20% to take back.
    expect(locked.own('BASIC').at(-1)!.injectedBuffs ?? []).toEqual([])
    locked.ult()
    locked.use('basic')
    expect(locked.own('BASIC').at(-1)!.injectedBuffs).toContainEqual({ stat: 'DMG_PERCENT', value: -0.2, target: 'self', label: 'Pela Bash (B1) locked' })
  })

  it('The Secret Strategy (B2): team EHR on for her and her teammates; off when locked or when she is downed', () => {
    const t = setup()
    t.use('basic')
    t.battle.member('ally').instance.actions.basic!.use()
    expect(t.own('BASIC').at(-1)!.attacker.characterConditionals?.teamEhrBuff).toBe(true)
    expect(t.pelaEntry(t.allyRequests().at(-1)!).characterConditionals?.teamEhrBuff).toBe(true)
    const locked = setup({ levels: levelsWith(0, (l) => ({ ...l, majorTraces: [true, false, true] })) })
    locked.battle.member('ally').instance.actions.basic!.use()
    expect(locked.pelaEntry(locked.allyRequests().at(-1)!).characterConditionals?.teamEhrBuff).toBe(false)
  })

  it('Wipe Out (B3) never triggers: `skillRemovedBuff` stays off after a Skill (the dispel is not modelled)', () => {
    const t = setup()
    t.use('skill')
    t.use('basic')
    expect(t.own('BASIC').at(-1)!.attacker.characterConditionals?.skillRemovedBuff).toBe(false)
  })

  it('E6: after the Ultimate on 3 enemies, 3 Additional hits of 40% ATK, one per Exposed enemy, as hit 1 of ULT', () => {
    const t = setup({ eidolon: 6, enemyCount: 3 })
    t.ult()
    // ULT: the 108% hit on each enemy, then the 40% per enemy.
    expect(t.pelaDealt('ULT').map((d) => d.scaling)).toEqual([1.08, 1.08, 1.08, 0.4, 0.4, 0.4])
    expect(t.pelaDealt('ULT').filter((d) => d.scaling === 0.4).map((d) => d.damage)).toEqual([400, 400, 400])
  })

  it('E6: a Basic ATK on an enemy with no debuff deals no Additional DMG; on an Exposed one it does; E5 never', () => {
    const t = setup({ eidolon: 6 })
    t.use('basic')
    expect(t.pelaDealt('BASIC').map((d) => d.scaling)).toEqual([1.1])
    t.ult()
    t.use('basic')
    expect(t.pelaDealt('BASIC').map((d) => d.scaling)).toEqual([1.1, 1.1, 0.4])
    const e5 = setup({ eidolon: 5 })
    e5.ult()
    e5.use('basic')
    expect(e5.pelaDealt('BASIC').map((d) => d.scaling)).toEqual([1.1])
  })

  it('E6 on an enemy that holds a debuff only by chance (50% from elsewhere): the Additional hit only in the debuffed state, 0.4 x 0.5', () => {
    const t = setup({ eidolon: 6 })
    t.battle.applyDebuff({ id: 'other.half', target: t.ids[0]!, source: 'ally', chance: 0.5 })
    t.use('basic')
    const e6 = t.pelaDealt('BASIC').slice(1)
    expect(e6.map((d) => d.scaling)).toEqual([expect.closeTo(0.2, 12)])
    // Priced in the debuffed state only (the fake kernel's hit 1 exists there): 0.5 x 400.
    expect(e6[0]!.damage).toBeCloseTo(200, 9)
  })

  it('E6 on a Skill at E6 (E4 Ice RES lands first): the Skill always gets its Additional hit', () => {
    const t = setup({ eidolon: 6 })
    t.use('skill')
    expect(t.pelaDealt('SKILL').map((d) => d.scaling)).toEqual([2.31, 0.4])
  })
})

// ---------------------------------------------------------------- levels

describe('Pela: levels below the maximum (E6 at totals Basic 2 / Skill 6 / Ultimate 10 / Talent 10)', () => {
  const low = levelsWith(6, (l) => ({ ...l, abilities: { basic: 2, skill: 6, ult: 10, talent: 10 } }))

  it('multiples from the table: Basic 0.6 (Lv2), Skill 1.575 (Lv6), Ultimate 1.0 (Lv10); E6 stays 40%', () => {
    const t = setup({ eidolon: 6, enemyCount: 1, levels: low })
    t.use('basic')
    t.use('skill')
    t.ult()
    expect(t.pelaDealt('BASIC')[0]!.scaling).toBeCloseTo(0.6, 12)
    expect(t.pelaDealt('SKILL')[0]!.scaling).toBeCloseTo(1.575, 12)
    expect(t.pelaDealt('ULT')[0]!.scaling).toBeCloseTo(1.0, 12)
    expect(t.pelaDealt('ULT')[1]!.scaling).toBe(0.4)
  })

  it('Exposed at Ultimate Lv10 is -40%: Fribbels\' -42% (E5+) plus an injected +2% DEF_PEN back, for her hits and a teammate\'s', () => {
    const t = setup({ eidolon: 6, levels: low })
    t.ult()
    const expected = { stat: 'DEF_PEN', value: expect.closeTo(-0.02, 12), target: 'team', label: 'Pela Exposed (level)' }
    expect(t.own('ULT')[0]!.injectedBuffs).toContainEqual(expected)
    t.battle.member('ally').instance.actions.basic!.use()
    expect(t.allyRequests().at(-1)!.injectedBuffs).toContainEqual(expected)
    expect(t.battle.enemyDebuffs(t.ids[0]!).defReduction).toBeCloseTo(0.4, 12)
  })

  it('Talent Lv10 gives 10 energy (11 at its E5+ maximum Lv12)', () => {
    const t = setup({ eidolon: 6, levels: low })
    t.ult()
    expect(t.energy()).toBeCloseTo(5 + 10, 12)
  })
})

describe('Pela: the account\'s scan (E6; base Basic 2 / Skill 6 / Ultimate 10 / Talent 10, reading SCAN-BASE)', () => {
  const traces = Object.fromEntries([...[1, 2, 3].map((n) => `ability_${n}`), ...Array.from({ length: 10 }, (_, i) => `stat_${i + 1}`)].map((k) => [k, true]))
  const fromScan = levelsFromScan(table, { skills: { basic: 2, skill: 6, ult: 10, talent: 10 }, traces }, 6)!
  const account = new LevelView(table, fromScan, 6)

  it('reads as totals Basic 3 / Skill 8 / Ultimate 12 / Talent 12 (E3: Basic +1, Skill +2; E5: Ultimate and Talent +2)', () => {
    expect(fromScan.abilities).toEqual({ basic: 3, skill: 8, ult: 12, talent: 12 })
  })

  it('multiples: Basic 0.7 (Lv3), Skill 1.8375 (Lv8), Ultimate 1.08 (Lv12); Exposed -42% with no level correction; Talent 11 energy', () => {
    const t = setup({ eidolon: 6, enemyCount: 1, levels: account })
    t.use('basic')
    t.use('skill')
    t.ult()
    expect(t.pelaDealt('BASIC')[0]!.scaling).toBeCloseTo(0.7, 12)
    expect(t.pelaDealt('SKILL')[0]!.scaling).toBeCloseTo(1.8375, 12)
    expect(t.pelaDealt('ULT')[0]!.scaling).toBeCloseTo(1.08, 12)
    expect((t.own('ULT').at(-1)!.injectedBuffs ?? []).filter((b) => b.label === 'Pela Exposed (level)')).toEqual([])
    expect(t.battle.enemyDebuffs(t.ids[0]!).defReduction).toBeCloseTo(0.42, 12)
  })

  it('Talent Lv12 gives 11 energy', () => {
    const t = setup({ eidolon: 6, levels: account })
    t.ult()
    expect(t.energy()).toBeCloseTo(5 + 11, 12)
  })
})

// ---------------------------------------------------------------- the dispel

describe('Pela: the Skill\'s dispel', () => {
  it('on a stage, her first Skill warns that the dispel (Wipe Out, E2) is not modelled; on the enemy profile no warning', () => {
    const atk = profile.attacks[0]!
    const foe = (name: string): EnemySpec => ({ profile: { ...profile, id: name, hp: 1e9, spd: 1, pattern: [atk] }, name, rank: 'minion' })
    const staged = setup({ cycles: 1, stage: { id: 'one', waves: [[foe('a')]], targeting: 'highest-hp' }, policy: [
      { unit: 'pela', use: 'skill', when: [] }, { unit: 'ally', use: 'basic', when: [] },
    ], spd: 100 })
    const r = staged.battle.run()
    expect(r.warnings.filter((w) => w.member === 'pela').map((w) => w.code)).toEqual(['stage-not-modelled'])
    const plain = setup({ cycles: 1, policy: [{ unit: 'pela', use: 'skill', when: [] }, { unit: 'ally', use: 'basic', when: [] }], spd: 100 })
    expect(plain.battle.run().warnings.filter((w) => w.member === 'pela')).toEqual([])
  })
})

describe('in-game hits (HitPart.hitSplit, from the ability data; the Monte Carlo crit draw only)', () => {
  it('Basic ATK 0.5 / 0.5; Skill and Ultimate one hit', () => {
    const t = setup()
    const splits: unknown[] = []
    t.battle.timeline.bus.on('attackResolved', (a) => { if (a.attacker === 'pela') splits.push(a.parts.map((p) => p.hitSplit)) })
    t.use('basic')
    t.use('skill')
    t.ult()
    expect(splits).toEqual([[[0.5, 0.5]], [undefined], [undefined]])
  })
})
