import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import type { EngineEvents } from '../engine'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { EQUIPMENT } from './index'
import { ResolutionShinesAsPearlsOfSweat } from './resolutionShinesAsPearlsOfSweat'

/**
 * Resolution Shines As Pearls of Sweat (21015): the wearer's hit Ensnares the enemy (DEF -12% to -16% by superimposition, 1 turn), not
 * renewed while it holds; Fribbels' `targetEnsnared` live for teammates. Worked numbers from the in-game text (`lc-text.mjs 21015`).
 */

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** Basic ATK: one hit on `aim` (the primary when unset); Skill: one random hit (a bounce of 1). */
let aim: string | undefined
const kitOf = (id: string): Kit => ({
  characterId: id,
  path: 'Nihility',
  element: 'Ice',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () =>
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, ...(aim && { target: aim }) }] })),
      },
      skill: {
        kind: 'skill',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'skill', 'skill', () =>
          battle.attack({ attacker: self.key, ability: 'SKILL', parts: [{ shape: 'bounce', scaling: 1, hits: 1, hit: 0 }] })),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

function setup(o: { enemies?: number, superimposition?: number } = {}) {
  const { enemies = 1, superimposition = 5 } = o
  aim = undefined
  const requests: DamageRequest[] = []
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(request)
      return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], SKILL: [{ damage: 1000, scaling: 1 }] })
    },
  }
  const member = (key: string, wears: boolean): MemberSetup => ({
    key,
    kit: kitOf(key),
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 1 },
    kernel: { unit: { characterId: key, lightConeId: wears ? '21015' : '20000', eidolon: 0, superimposition }, build: noBuild },
    ...(wears && { equipment: { lightCone: ResolutionShinesAsPearlsOfSweat, sets: [] } }),
  })
  const battle = new Battle({
    members: [member('w', true), member('mate', false)],
    policy: [{ unit: 'w', use: 'basic', when: [] }, { unit: 'mate', use: 'basic', when: [] }],
    profile,
    enemyCount: enemies,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
  const id = 'lightcone.21015.ensnare:w'
  const use = (unit: string, action = 'basic') => battle.member(unit).instance.actions[action]!.use()
  const last = (unit: string) => requests.filter((r) => r.attacker.characterId === unit).at(-1)!
  /** `targetEnsnared` as the wearer's teammate's request carries it (the wearer's entry in its teammates). */
  const mateSees = () => last('mate').teammates.find((t) => t.characterId === 'w')?.lightConeConditionals?.targetEnsnared
  return { battle, id, use, last, mateSees, requests, ids: battle.enemies.ids, presence: (e: string) => battle.presence(e, id) }
}

describe('Resolution Shines As Pearls of Sweat (21015)', () => {
  it('is light cone 21015 and is registered under that id', () => {
    expect(ResolutionShinesAsPearlsOfSweat).toMatchObject({ kind: 'lightCone', id: '21015', name: 'Resolution Shines As Pearls of Sweat' })
    expect(EQUIPMENT.lightCones.get('21015')).toBe(ResolutionShinesAsPearlsOfSweat)
  })

  it('the wearer\'s hit Ensnares the enemy hit: a debuff of the wearer for 1 turn, counted at the enemy\'s turn end', () => {
    const t = setup({ enemies: 2 })
    aim = t.ids[1]
    t.use('w')
    expect(t.battle.timeline.modifiers.has(t.ids[0]!, t.id)).toBe(false)
    const m = t.battle.timeline.modifiers.get(t.ids[1]!, t.id)!
    expect([m.debuff, m.source, m.duration?.turns, m.duration?.tick]).toEqual([true, 'w', 1, 'turnEnd'])
  })

  it('Ensnare carries `STAT_DefenceDown`: an effect on DEF-reduced enemies (Before the Tutorial Mission Starts) sees it on the enemy hit only', () => {
    const t = setup({ enemies: 2 })
    const defDown = (enemy: string) => t.battle.anyPresent(enemy, (m) => m.flags.includes('STAT_DefenceDown'))
    expect(t.ids.map(defDown)).toEqual([0, 0])
    aim = t.ids[1]
    t.use('w')
    expect(t.ids.map(defDown)).toEqual([0, 1])
    expect(t.battle.timeline.modifiers.get(t.ids[1]!, t.id)!.flags).toEqual(['STAT_DefenceDown'])
  })

  it('DEF -16% at S5 and -12% at S1 for hits no character makes; nothing before the first hit; no superimposition 6', () => {
    for (const [s, value] of [[5, 0.16], [1, 0.12], [3, 0.14]] as const) {
      const t = setup({ superimposition: s })
      expect(t.battle.enemyDebuffs(t.ids[0]!).defReduction).toBe(0)
      t.use('w')
      expect(t.battle.enemyDebuffs(t.ids[0]!).defReduction, `S${s}`).toBeCloseTo(value, 12)
    }
    expect(() => setup({ superimposition: 6 })).toThrow(/superimposition 6/)
  })

  it('`targetEnsnared` is always on for the wearer\'s own hits (the hit that Ensnares already gets it)', () => {
    const t = setup()
    t.use('w')
    expect(t.last('w').attacker.lightConeConditionals?.targetEnsnared).toBe(true)
  })

  it('a teammate\'s hit: `targetEnsnared` off on a clean enemy, on once the wearer has Ensnared it', () => {
    const t = setup()
    t.use('mate')
    expect(t.mateSees()).toBe(false)
    t.use('w')
    t.use('mate')
    expect(t.mateSees()).toBe(true)
  })

  it('an Ensnare that holds is not renewed by a second hit (no new application)', () => {
    const t = setup()
    const applied: string[] = []
    t.battle.timeline.bus.on('modifierApplied', ({ modifier }) => modifier.id === t.id && applied.push(modifier.target))
    t.use('w')
    t.use('w')
    expect(applied).toEqual([t.ids[0]])
  })

  it('a random hit on 1 of 2 enemies Ensnares each at 50%: DEF -8% expected, a teammate priced in both worlds (K22); a second one unites to 75%', () => {
    const t = setup({ enemies: 2 })
    t.use('w', 'skill')
    expect(t.ids.map((e) => t.presence(e))).toEqual([0.5, 0.5])
    expect(t.battle.enemyDebuffs(t.ids[0]!).defReduction).toBeCloseTo(0.08, 12)
    const before = t.requests.length
    t.use('mate')
    const seen = t.requests.slice(before).filter((r) => r.attacker.characterId === 'mate')
      .map((r) => r.teammates.find((m) => m.characterId === 'w')?.lightConeConditionals?.targetEnsnared)
    expect(new Set(seen)).toEqual(new Set([true, false]))
    t.use('w', 'skill')
    expect(t.presence(t.ids[0]!)).toBeCloseTo(0.75, 12)
  })

  it('the Ensnare is in the action\'s `debuffed` list (Acheron\'s Talent reads it); a second hit adds nothing', () => {
    const t = setup()
    const actions: EngineEvents['actionUsed'][] = []
    t.battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
    t.use('w')
    t.use('w')
    expect(actions.map((a) => a.debuffed.length)).toEqual([1, 0])
  })

  it('wears off after the enemy\'s turn', () => {
    const t = setup()
    t.use('w')
    let reason: string | undefined
    t.battle.timeline.bus.on('modifierRemoved', (e) => {
      if (e.modifier.id === t.id && reason === undefined) reason = e.reason
    })
    t.battle.run()
    expect(reason).toBe('expired')
  })
})

describe('Belobog of the Architects (304)', () => {
  it('is registered as a set without behaviour (its Effect Hit Rate threshold is Fribbels\' own)', () => {
    const set = EQUIPMENT.setsById.get('304')!
    expect(set).toMatchObject({ name: 'Belobog of the Architects', setId: '304' })
    expect(EQUIPMENT.setsByName.get('Belobog of the Architects')).toBe(set)
  })
})
