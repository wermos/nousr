import { describe, expect, it } from 'vitest'
import type { Battle, MemberSetup } from '../battle/battle'
import type { Kit } from '../kits/kit'
import type { LightConeModule } from './equipment'
import { EQUIPMENT } from './index'
import { MemoriesOfThePast } from './memoriesOfThePast'
import { MeshingCogs } from './meshingCogs'
import { oncePerTurnEnergy } from './oncePerTurnEnergy'
import { Passkey } from './passkey'
import { battleOf, noBuild, recordingKernel } from './setTestKit'

/** What the test kit's Skill does: attack, buff (hit no enemy), or two Skill actions in one turn. */
type SkillMode = 'attack' | 'buff' | 'double'

const kit = (key: string, mode: SkillMode): Kit => ({
  characterId: key,
  path: 'Harmony',
  element: 'Fire',
  maxEnergy: 1e9,
  create: (battle) => {
    const hit = () => battle.attack({ attacker: key, ability: 'SKILL', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    const skill = () => battle.performAction(key, 'skill', 'skill', () => (mode === 'buff' ? undefined : hit()))
    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () => battle.performAction(key, 'basic', 'basic', () => battle.attack({ attacker: key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
        },
        skill: {
          kind: 'skill',
          canUse: () => true,
          use: () => {
            skill()
            if (mode === 'double') skill()
          },
        },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

interface Wearer {
  cone?: LightConeModule
  s?: number
  energyRegen?: number
  use?: 'basic' | 'skill'
  mode?: SkillMode
}

const member = (key: string, w: Wearer): MemberSetup => ({
  key,
  kit: kit(key, w.mode ?? 'attack'),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e12, def: 1000, baseSpd: 100, energyRegen: w.energyRegen ?? 0 },
  kernel: { unit: { characterId: key, lightConeId: w.cone?.id ?? 'x', eidolon: 0, superimposition: w.s ?? 5 }, build: noBuild },
  ...(w.cone && { equipment: { lightCone: w.cone, sets: [] } }),
})

/** Runs 3 cycles; the wearer 'w' and a teammate 't' (Basic ATK). Returns the battle and how many actions / turns 'w' took. */
function run(w: Wearer): { battle: Battle, energy: number, turns: number, actions: number } {
  const { kernel } = recordingKernel()
  const battle = battleOf(
    [member('w', w), member('t', {})],
    [{ unit: 'w', use: w.use ?? 'skill', when: [] }, { unit: 't', use: 'basic', when: [] }],
    kernel,
    { cycles: 3, start: { energy: 0, skillPoints: 3, techniques: false } },
  )
  let turns = 0
  let actions = 0
  battle.timeline.bus.on('turnStart', (t) => { if (t.unit === 'w') turns += 1 })
  battle.timeline.bus.on('actionUsed', (a) => { if (a.actor === 'w') actions += 1 })
  battle.run()
  return { battle, energy: battle.party.get('w').energy, turns, actions }
}

/** The wearer's energy with the cone minus without it (enemy hits give the same base energy both ways). */
function coneEnergy(w: Wearer): { delta: number, turns: number, actions: number } {
  const withCone = run(w)
  const without = run({ ...w, cone: undefined })
  expect(withCone.turns).toBe(without.turns)
  return { delta: withCone.energy - without.energy, turns: withCone.turns, actions: withCone.actions }
}

describe('once-per-turn energy light cones', () => {
  it('are the cones Fribbels calls 20013 / 21004 / 20012, and are registered', () => {
    expect([Passkey.id, Passkey.name]).toEqual(['20013', 'Passkey'])
    expect([MemoriesOfThePast.id, MemoriesOfThePast.name]).toEqual(['21004', 'Memories of the Past'])
    expect([MeshingCogs.id, MeshingCogs.name]).toEqual(['20012', 'Meshing Cogs'])
    for (const c of [Passkey, MemoriesOfThePast, MeshingCogs]) expect(EQUIPMENT.lightCones.get(c.id)).toBe(c)
  })

  it('give Fribbels nothing (no conditionals; Memories of the Past\'s Break Effect is in Fribbels\' own light cone data)', () => {
    const { battle } = run({ cone: MemoriesOfThePast })
    const instance = battle.member('w').equipmentInstances[0]!
    expect(instance.attackerState).toBeUndefined()
    expect(instance.teammateState).toBeUndefined()
  })

  describe('Passkey', () => {
    it('after each of the wearer\'s Skills: 8 / 9 / 10 / 11 / 12 energy by superimposition', () => {
      ;[8, 9, 10, 11, 12].forEach((e, i) => {
        const r = coneEnergy({ cone: Passkey, s: i + 1 })
        expect(r.turns).toBeGreaterThan(1)
        expect(r.delta).toBeCloseTo(e * r.turns, 9)
      })
    })

    it('scales by Energy Regeneration Rate (data AddValue)', () => {
      const r = coneEnergy({ cone: Passkey, energyRegen: 0.194 })
      expect(r.delta).toBeCloseTo(12 * 1.194 * r.turns, 9)
    })

    it('a Skill that hits no enemy counts; a Basic ATK does not', () => {
      const buff = coneEnergy({ cone: Passkey, mode: 'buff' })
      expect(buff.delta).toBeCloseTo(12 * buff.turns, 9)
      expect(coneEnergy({ cone: Passkey, use: 'basic' }).delta).toBeCloseTo(0, 9)
    })

    it('two Skills in one turn give it once', () => {
      const r = coneEnergy({ cone: Passkey, mode: 'double' })
      expect(r.actions).toBe(2 * r.turns)
      expect(r.delta).toBeCloseTo(12 * r.turns, 9)
    })
  })

  describe('Memories of the Past', () => {
    it('after each of the wearer\'s attacks: 4 / 5 / 6 / 7 / 8 energy, a Basic ATK or an attacking Skill', () => {
      ;[4, 5, 6, 7, 8].forEach((e, i) => {
        const r = coneEnergy({ cone: MemoriesOfThePast, s: i + 1, use: 'basic' })
        expect(r.delta).toBeCloseTo(e * r.turns, 9)
      })
      const skill = coneEnergy({ cone: MemoriesOfThePast })
      expect(skill.delta).toBeCloseTo(8 * skill.turns, 9)
    })

    it('a Skill that hits no enemy is no attack; two attacks in one turn give it once', () => {
      expect(coneEnergy({ cone: MemoriesOfThePast, mode: 'buff' }).delta).toBeCloseTo(0, 9)
      const r = coneEnergy({ cone: MemoriesOfThePast, mode: 'double' })
      expect(r.delta).toBeCloseTo(8 * r.turns, 9)
    })
  })

  describe('Meshing Cogs', () => {
    it('after the wearer\'s attacks: 4 / 5 / 6 / 7 / 8 energy, once per turn', () => {
      ;[4, 5, 6, 7, 8].forEach((e, i) => {
        const { battle } = run({ cone: MeshingCogs, s: i + 1 })
        const gains: number[] = []
        const gain = battle.party.gainEnergy.bind(battle.party)
        battle.party.gainEnergy = (id, amount, options) => { if (id === 'w') gains.push(amount); return gain(id, amount, options) }
        battle.timeline.bus.emit('turnEnd', { unit: 't', serial: 999, at: 0 } as never)
        battle.timeline.bus.emit('actionUsed', { ...actionOf('w'), enemiesHit: ['e'] })
        battle.timeline.bus.emit('actionUsed', { ...actionOf('w'), enemiesHit: ['e'] })
        expect(gains).toEqual([e])
      })
    })

    it('after being attacked, at the chance the attack targeted the wearer; the flag is shared with attacks and cleared at any turn end', () => {
      const { battle } = run({ cone: MeshingCogs })
      const gains: number[] = []
      const gain = battle.party.gainEnergy.bind(battle.party)
      battle.party.gainEnergy = (id, amount, options) => { if (id === 'w') gains.push(amount); return gain(id, amount, options) }
      const bus = battle.timeline.bus
      const turnEnd = () => bus.emit('turnEnd', { unit: 't', serial: 999, at: 0 } as never)
      turnEnd()
      bus.emit('allyHit', { unit: 'w', enemy: 'e', attack: 'a', hits: 0.4, damage: 1, targeted: 0.4 })
      bus.emit('allyHit', { unit: 'w', enemy: 'e', attack: 'a', hits: 3, damage: 1, targeted: 0.5 }) // a bounce: targeted, not hits
      bus.emit('allyHit', { unit: 't', enemy: 'e', attack: 'a', hits: 1, damage: 1, targeted: 1 })
      bus.emit('actionUsed', { ...actionOf('w'), enemiesHit: ['e'] })
      expect(gains).toHaveLength(3)
      expect(gains[0]).toBeCloseTo(8 * 0.4, 12)
      expect(gains[1]).toBeCloseTo(8 * 0.6 * 0.5, 12)
      expect(gains[2]).toBeCloseTo(8 * 0.3, 12) // the attack fires only where neither hit did
      turnEnd()
      bus.emit('allyHit', { unit: 'w', enemy: 'e', attack: 'a', hits: 1, damage: 1 }) // no `targeted`: min(1, hits)
      expect(gains[3]).toBeCloseTo(8, 12)
    })

    it('in a battle, gains more than its attacks alone when enemies attack the wearer', () => {
      const r = coneEnergy({ cone: MeshingCogs, use: 'basic' })
      expect(r.delta).toBeGreaterThan(8 * r.turns + 1e-9)
    })
  })

  it('which actions count (review items M2, M3, M6): Passkey only a Skill; an attack is any own action that hits, an Ultimate or a follow-up included, or a Technique hit; a memosprite\'s attack is not the wearer\'s', () => {
    const gainsOf = (cone: LightConeModule) => {
      const { battle } = run({ cone })
      const gains: number[] = []
      const gain = battle.party.gainEnergy.bind(battle.party)
      battle.party.gainEnergy = (id, amount, options) => { if (id === 'w') gains.push(amount); return gain(id, amount, options) }
      const bus = battle.timeline.bus
      const fresh = () => bus.emit('turnEnd', { unit: 't', serial: 999, at: 0 } as never)
      const act = (kind: 'basic' | 'skill' | 'ultimate' | 'followUp' | 'elationSkill', hit: boolean, owner?: string) => {
        fresh()
        bus.emit('actionUsed', { ...actionOf(owner ? 'w_sprite' : 'w'), kind, enemiesHit: hit ? ['e'] : [], ...(owner && { owner }) })
        return gains.length
      }
      const technique = () => {
        fresh()
        bus.emit('techniqueAttack', { attacker: 'w', wave: 1, at: 0 })
        return gains.length
      }
      return { act, technique, gains }
    }
    const pk = gainsOf(Passkey)
    expect([pk.act('ultimate', true), pk.act('followUp', true), pk.act('elationSkill', true), pk.act('skill', true, 'w'), pk.technique()]).toEqual([0, 0, 0, 0, 0])
    expect(pk.act('skill', true)).toBe(1)
    for (const cone of [MemoriesOfThePast, MeshingCogs]) {
      const g = gainsOf(cone)
      expect(g.act('basic', true, 'w')).toBe(0) // a memosprite of the wearer's attack
      expect(g.act('ultimate', false)).toBe(0)
      expect([g.act('ultimate', true), g.act('followUp', true), g.technique()]).toEqual([1, 2, 3])
    }
  })

  it('the shared flag: a trigger outside any turn holds until the next turn ends; a downed wearer gains nothing', () => {
    const { battle } = run({})
    const trigger = oncePerTurnEnergy(battle, 'w', 10)
    const before = battle.party.get('w').energy
    trigger(1)
    trigger(1)
    expect(battle.party.get('w').energy - before).toBeCloseTo(10, 12)
    battle.timeline.bus.emit('turnEnd', { unit: 't', serial: 999, at: 0 } as never)
    trigger(0.5)
    trigger(0.5)
    expect(battle.party.get('w').energy - before).toBeCloseTo(10 + 5 + 2.5, 12)
    battle.timeline.bus.emit('turnEnd', { unit: 't', serial: 1000, at: 0 } as never)
    const state = battle.party.get('w') as { downed: boolean }
    state.downed = true
    trigger(1)
    state.downed = false
    trigger(1) // the downed trigger did not set the flag
    expect(battle.party.get('w').energy - before).toBeCloseTo(10 + 5 + 2.5 + 10, 12)
    expect(() => trigger(1.5)).toThrow(/chance must be in \[0, 1\]/)
    expect(() => oncePerTurnEnergy(battle, 'w', 0)).toThrow(/must be positive/)
  })

  it('refuse a superimposition outside 1 to 5', () => {
    expect(() => run({ cone: Passkey, s: 6 })).toThrow(/Passkey: superimposition must be 1 to 5/)
    expect(() => run({ cone: MemoriesOfThePast, s: 0 })).toThrow(/Memories of the Past: superimposition must be 1 to 5/)
    expect(() => run({ cone: MeshingCogs, s: 6 })).toThrow(/Meshing Cogs: superimposition must be 1 to 5/)
  })
})

function actionOf(actor: string) {
  return {
    actor,
    action: 'x',
    kind: 'basic' as const,
    serial: 10_000,
    at: 0,
    cycle: 1,
    damage: 0,
    skillPointsBefore: 0,
    skillPointsAfter: 0,
    enemiesHit: [] as string[],
    hitChance: {},
    expectedEnemiesHit: 0,
    debuffed: [],
    debuffChance: {},
  }
}
