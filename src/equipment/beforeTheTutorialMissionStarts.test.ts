import { describe, expect, it } from 'vitest'
import type { Battle, MemberSetup } from '../battle/battle'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { Anaxa } from '../kits/anaxa'
import { SilverWolf, silverWolfScalings } from '../kits/silverWolf'
import { BeforeTheTutorialMissionStarts, TUTORIAL_ENERGY } from './beforeTheTutorialMissionStarts'
import type { MemberEquipment } from './equipment'
import { battleOf, idle, memberOf, noBuild, recordingKernel, scriptedKit, type Step } from './setTestKit'

/**
 * Before the Tutorial Mission Starts (22000). Game text: "When the wearer attacks DEF-reduced enemies, regenerates 4 [5 / 6 / 7 / 8]
 * Energy"; config `MEquip_22000_Main`: once per attack (`MaxNumber 1` over the attacked enemies flagged STAT_DefenceDown), `ModifySPNew
 * AddValue` (Energy Regeneration Rate applies). 'w' wears it (max Energy 100, starts at 50), 'o' is a teammate; every action is an
 * AoE attack.
 */

const DEF_DOWN = ['STAT_DefenceDown'] as const
const cone = (): MemberEquipment => ({ lightCone: BeforeTheTutorialMissionStarts, sets: [] })
const withLevel = (m: MemberSetup, s: number): MemberSetup => ({ ...m, kernel: { ...m.kernel, unit: { ...m.kernel.unit, lightConeId: '22000', superimposition: s } } })

function setup(opts: { s?: number, err?: number, enemies?: number, script?: Step[] } = {}) {
  const { kernel } = recordingKernel()
  const w = withLevel({ ...memberOf('w', scriptedKit('w', opts.script ?? [], 100), undefined, { energyRegen: opts.err ?? 0 }), equipment: cone() }, opts.s ?? 1)
  const o = memberOf('o', scriptedKit('o', [], 100))
  const battle = battleOf([w, o], [idle('w'), idle('o')], kernel, { enemyCount: opts.enemies ?? 1 })
  const energy = () => battle.party.get('w').energy
  const act = (who = 'w') => battle.member(who).instance.actions.basic!.use()
  return { battle, energy, act }
}
const defDown = (battle: Battle, enemy: string, chance = 1) =>
  battle.applyDebuff({ id: `test.def:${enemy}`, target: enemy, source: 'o', flags: DEF_DOWN, chance })

describe('Before the Tutorial Mission Starts', () => {
  it('no Energy against an enemy that is not DEF-reduced, and none for a debuff without the flag', () => {
    const t = setup()
    t.act()
    expect(t.energy()).toBe(50)
    t.battle.applyDebuff({ id: 'test.res', target: t.battle.primary, source: 'o' })
    t.act()
    expect(t.energy()).toBe(50)
  })

  it('4 Energy per attack on a DEF-reduced enemy (S1), 8 at S5, scaled by Energy Regeneration Rate', () => {
    const s1 = setup()
    defDown(s1.battle, s1.battle.primary)
    s1.act()
    expect(s1.energy()).toBeCloseTo(54, 9)
    const s5 = setup({ s: 5, err: 0.194 })
    defDown(s5.battle, s5.battle.primary)
    s5.act()
    // 8 x 1.194 = 9.552
    expect(s5.energy()).toBeCloseTo(50 + 9.552, 9)
    expect(TUTORIAL_ENERGY).toEqual([4, 5, 6, 7, 8])
  })

  it('once per attack, not per DEF-reduced enemy: an AoE on 3 DEF-reduced enemies gives 4', () => {
    const t = setup({ enemies: 3 })
    for (const e of t.battle.enemies.ids) defDown(t.battle, e)
    t.act()
    expect(t.energy()).toBeCloseTo(54, 9)
  })

  it('chance-weighted: the chance at least one attacked enemy is DEF-reduced, 1 - (1 - 0.5)(1 - 0.5) = 0.75 -> 3 Energy', () => {
    const t = setup({ enemies: 2 })
    for (const e of t.battle.enemies.ids) defDown(t.battle, e, 0.5)
    t.act()
    expect(t.energy()).toBeCloseTo(53, 9)
  })

  it('a random-target attack that reaches the DEF-reduced enemy with chance 0.5 (a bounce) gives 4 x 0.5 = 2', () => {
    const t = setup({ enemies: 2 })
    const [reduced, other] = t.battle.enemies.ids as [string, string]
    defDown(t.battle, reduced)
    t.battle.timeline.bus.emit('actionUsed', {
      actor: 'w', action: 'bounce', kind: 'skill', serial: 1, at: 0, cycle: 1, damage: 0, skillPointsBefore: 3, skillPointsAfter: 3,
      enemiesHit: [reduced, other], hitChance: { [reduced]: 0.5, [other]: 1 }, expectedEnemiesHit: 1.5, debuffed: [], debuffChance: {},
    })
    expect(t.energy()).toBeCloseTo(52, 9)
  })

  it("a teammate's attack on a DEF-reduced enemy gives the wearer nothing", () => {
    const t = setup()
    defDown(t.battle, t.battle.primary)
    t.act('o')
    expect(t.energy()).toBe(50)
  })

  it('an action that attacks nothing gives nothing', () => {
    const t = setup({ script: [{ use: 'basic', attack: false }] })
    defDown(t.battle, t.battle.primary)
    t.act()
    expect(t.energy()).toBe(50)
  })
})

describe("What is DEF-reduced: the game's STAT_DefenceDown flag on the kits' DEF reductions", () => {
  /** Silver Wolf (buffed, E0) wearing the cone at S1, from 0 Energy, one enemy, 1,000 per 100% ATK. */
  function silverWolf() {
    const kernel: DamageKernel = {
      actionDamage: (request) => {
        const s = silverWolfScalings(request.attacker.eidolon)
        const hit = (scaling: number) => ({ damage: 1000 * scaling, scaling })
        return fakeResult({ BASIC: [hit(s.basic)], SKILL: [hit(s.skill)], ULT: [hit(s.ult)], BREAK: [{ damage: 100 }] })
      },
    }
    const sw: MemberSetup = {
      key: 'sw',
      kit: SilverWolf,
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1e9, def: 1000, baseSpd: 1 },
      kernel: { unit: { characterId: '1006b1', lightConeId: '22000', eidolon: 0, superimposition: 1 }, build: noBuild },
      equipment: cone(),
    }
    const battle = battleOf([sw], [idle('sw')], kernel, { start: { energy: 0, skillPoints: 3, techniques: false } })
    return { battle, energy: () => battle.party.get('sw').energy, use: (a: string) => battle.member('sw').instance.actions[a]!.use() }
  }

  it("her Ultimate's DEF reduction is flagged: the Ultimate itself gets the 4 (5 for the Ultimate + 4)", () => {
    const t = silverWolf()
    t.battle.party.setEnergy('sw', 110)
    t.use('ultimate')
    expect(t.energy()).toBeCloseTo(5 + 4, 9)
    const flagged = t.battle.timeline.modifiers.on(t.battle.primary).filter((m) => m.flags.includes('STAT_DefenceDown'))
    expect(flagged.map((m) => m.id)).toContain('silver_wolf.ult_def:sw')
  })

  it('her DEF Bug is flagged and the others are not: a first Basic ATK gives 4 x 1/3 (the DEF Bug lands with 1/3), the second 4 x 5/9', () => {
    const t = silverWolf()
    t.use('basic')
    // +20 for the Basic ATK, then the cone: the Bug implanted after this attack is checked at the end of the action (BT-1).
    expect(t.energy()).toBeCloseTo(20 + 4 / 3, 9)
    t.use('basic')
    // Two independent 1/3 applications of the DEF Bug: present with 1 - (2/3)^2 = 5/9.
    expect(t.energy()).toBeCloseTo(40 + 4 / 3 + (4 * 5) / 9, 9)
    const bugs = t.battle.timeline.modifiers.on(t.battle.primary).filter((m) => m.id.startsWith('silver_wolf.bug_'))
    expect(bugs.map((m) => [m.id, m.flags])).toEqual([
      ['silver_wolf.bug_atk:sw', []],
      ['silver_wolf.bug_def:sw', ['STAT_DefenceDown']],
      ['silver_wolf.bug_spd:sw', []],
    ])
  })

  it("Anaxa's E1 DEF reduction is flagged (MReference_DefenceRatioDown)", () => {
    const { kernel } = recordingKernel()
    const anaxa: MemberSetup = {
      ...memberOf('an', Anaxa),
      eidolon: 1,
      kernel: { unit: { characterId: '1405', lightConeId: 'x', eidolon: 1, superimposition: 1 }, build: noBuild },
    }
    const battle = battleOf([anaxa], [idle('an')], kernel)
    battle.member('an').instance.actions.skill!.use()
    const e1 = battle.timeline.modifiers.on(battle.primary).find((m) => m.id === 'anaxa.e1_def_down')
    expect(e1?.flags).toEqual(['STAT_DefenceDown'])
  })
})
