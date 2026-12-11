import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { AlongThePassingShore } from '../equipment/alongThePassingShore'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { Acheron } from './acheron'
import { Anaxa } from './anaxa'
import { Jiaoqiu } from './jiaoqiu'
import type { Kit } from './kit'
import { Welt } from './welt'

/**
 * Acheron's Talent on debuffs inflicted outside an ally action (local fork, 2026-12-11; DESIGN.md "Debuffs inflicted and ability uses"),
 * on the fake kernel. The rule, decoded from `Avatar_Acheron_00_Ability.json` (kit header): "When any unit inflicts debuffs on an enemy
 * target while using their ability, Acheron gains 1 point of Slashed Dream and inflicts 1 stack of Crimson Knot ... This effect can
 * only trigger once for every ability use." The window opens at ANY unit's skill use / inserted ability (`CallBackBefore_
 * OnListenBeforeSkillUse` / `_OnListenInsertAbilityStart`, the once-per-use mark removed) and at a Technique's battle entry
 * (`OnEnterBattleFlag`); the knot of an enemy's action goes to the acting enemy (`AcheronPassiveSkillTarget`), a Technique entry's to
 * the enemy with the most knots (`AcheronPassiveModifierTarget`).
 */

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const kernel: DamageKernel = {
  actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], SKILL: [{ damage: 1600, scaling: 1.6 }], ULT: [{ damage: 3000, scaling: 3 }], FUA: [{ damage: 1000, scaling: 1 }], DOT: [{ damage: 1000, scaling: 1 }] }),
}
const KNOT = 'acheron.crimson_knot'

const acheron = (): MemberSetup => ({
  key: 'acheron',
  kit: Acheron,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: '1308', lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: noBuild },
})

/** A made-up teammate whose only effect is a debuff on each enemy that takes an action (a Zone like Jiaoqiu's, without his kit). */
const zoneKit = (chance = 1): Kit => ({
  characterId: 'zone',
  path: 'Nihility',
  element: 'Ice',
  maxEnergy: 0,
  create: (battle, self) => {
    battle.timeline.bus.on('enemyAction', ({ enemy }) => {
      battle.applyDebuff({ id: 'zone.debuff', target: enemy, source: self.key, chance, duration: { turns: 1, tick: 'turnEnd' } })
    })
    return {
      actions: { basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.gainSkillPoints(1)) } },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})
const zone = (chance = 1, baseSpd = 1): MemberSetup => ({
  key: 'zone',
  kit: zoneKit(chance),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd },
  kernel: { unit: { characterId: 'zone', lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: noBuild },
})

function setup(overrides: Partial<BattleSetup> = {}) {
  const battle = new Battle({
    members: [acheron()],
    // Her Basic ATK inflicts no debuff (no light cone here), so only the debuffs a test makes count.
    policy: [{ unit: 'acheron', use: 'basic', when: [] }],
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0.5, skillPoints: 3, techniques: false },
    kernel,
    ...overrides,
  })
  const read = (name: string) => battle.member('acheron').instance.quantities![name]!() as number
  const knots = (enemy: string) => battle.timeline.modifiers.get(enemy, KNOT)?.stacks ?? 0
  const inflicted: EngineEvents['debuffInflicted'][] = []
  battle.timeline.bus.on('debuffInflicted', (e) => inflicted.push(e))
  /** Red Oni without running the battle: 5 Slashed Dream and 5 knots on the primary target (enemy2, the middle one, K3). */
  const start = () => battle.member('acheron').instance.onBattleStart!({ techniques: false })
  return { battle, read, knots, inflicted, start }
}

const debuff = (battle: Battle, target: string, chance = 1) =>
  battle.applyDebuff({ id: `test.debuff.${target}`, target, source: 'acheron', chance, duration: { turns: 1, tick: 'turnEnd' } })

describe('the engine: debuffInflicted and ability uses', () => {
  it('reports the innermost use: none outside, the action inside an action, the enemy action inside an enemy action', () => {
    const { battle, inflicted } = setup()
    debuff(battle, 'enemy1')
    battle.performAction('acheron', 'basic', 'basic', () => debuff(battle, 'enemy2'))
    const enemyUse = battle.abilityUse('enemyAction', 'enemy3', () => {
      debuff(battle, 'enemy3', 0.5)
      // An ally's counter inside the enemy's action is its own use (an inserted ability resets the mark).
      battle.performAction('acheron', 'counter', 'followUp', () => debuff(battle, 'enemy1'))
    })
    expect(inflicted.map((e) => [e.enemy, e.use?.kind, e.chance])).toEqual([
      ['enemy1', undefined, 1],
      ['enemy2', 'action', 1],
      ['enemy3', 'enemyAction', 0.5],
      ['enemy1', 'action', 1],
    ])
    expect(inflicted[2]!.use).toEqual(enemyUse)
    expect(enemyUse).toEqual({ kind: 'enemyAction', actor: 'enemy3', serial: 1 })
    // Action serials are not consumed by enemy uses (the result's action log keeps its numbering).
    expect(battle.run().actions.map((a) => a.serial).slice(0, 2)).toEqual([1, 2])
  })

  it('abilityUseEnded carries the use\'s own debuffs, with their landing chances combined as for actions (K22)', () => {
    const { battle } = setup()
    const ended: EngineEvents['abilityUseEnded'][] = []
    battle.timeline.bus.on('abilityUseEnded', (e) => ended.push(e))
    battle.abilityUse('enemyAction', 'enemy1', () => {
      debuff(battle, 'enemy1', 0.5)
      battle.applyDebuff({ id: 'other', target: 'enemy1', source: 'acheron', chance: 0.5 })
      battle.performAction('acheron', 'counter', 'followUp', () => debuff(battle, 'enemy2'))
    })
    // 1 - 0.5 x 0.5 = 0.75 on enemy1; enemy2's debuff belongs to the nested action.
    expect(ended).toHaveLength(1)
    expect(ended[0]!.debuffed).toEqual(['enemy1'])
    expect(ended[0]!.debuffChance.enemy1).toBeCloseTo(0.75, 12)
  })

  it('fails fast: a NaN or negative chance, and a Technique entry inside an action', () => {
    const { battle } = setup()
    expect(() => debuff(battle, 'enemy1', Number.NaN)).toThrow(/chance NaN/)
    expect(() => debuff(battle, 'enemy1', -0.1)).toThrow(/fail fast/)
    expect(() => battle.performAction('acheron', 'basic', 'basic', () => battle.techniqueEntry('acheron', () => {}))).toThrow(/inside an action/)
    expect(() => battle.techniqueEntry('nobody', () => {})).toThrow()
  })
})

describe('Acheron\'s Talent outside an ally action', () => {
  // One debuff in an enemy's action: +1 Slashed Dream, and the knot on the ACTING enemy (enemy1), not on the enemy with the most
  // knots (enemy2 holds Red Oni's 5): `AcheronPassiveSkillTarget` for a TeamDark actor is the actor with its skill targets.
  it('a debuff in an enemy\'s action gives 1 Slashed Dream and 1 knot on the acting enemy', () => {
    const { battle, read, knots, start } = setup()
    start()
    battle.abilityUse('enemyAction', 'enemy1', () => debuff(battle, 'enemy1'))
    expect(read('slashed_dream')).toBe(6)
    expect([knots('enemy1'), knots('enemy2'), knots('enemy3')]).toEqual([1, 5, 0])
  })

  it('once per ability use: two debuffs in one enemy action give 1; a second action gives 1 more', () => {
    const { battle, read, knots, start } = setup()
    start()
    battle.abilityUse('enemyAction', 'enemy3', () => {
      debuff(battle, 'enemy3')
      debuff(battle, 'enemy1')
    })
    expect(read('slashed_dream')).toBe(6)
    expect([knots('enemy1'), knots('enemy3')]).toEqual([0, 1])
    battle.abilityUse('enemyAction', 'enemy3', () => debuff(battle, 'enemy3'))
    expect(read('slashed_dream')).toBe(7)
    expect(knots('enemy3')).toBe(2)
  })

  it('a debuff outside every use (a wave entry, a turn start) gives nothing; an enemy action without debuffs gives nothing', () => {
    const { battle, read, knots, start } = setup()
    start()
    debuff(battle, 'enemy1')
    battle.abilityUse('enemyAction', 'enemy1', () => {})
    expect(read('slashed_dream')).toBe(5)
    expect(knots('enemy1')).toBe(0)
  })

  // The use closes when its body ends: a debuff after an enemy's action (its turn end, the next turn's start) is outside every use.
  it('a debuff right after an enemy action is outside it: nothing, and no use reported', () => {
    const { battle, read, inflicted, start } = setup()
    start()
    battle.abilityUse('enemyAction', 'enemy1', () => debuff(battle, 'enemy1'))
    battle.abilityUse('enemyAction', 'enemy3', () => {})
    debuff(battle, 'enemy3')
    expect(read('slashed_dream')).toBe(6)
    expect(inflicted.at(-1)!.use).toBeUndefined()
  })

  // K22: a 60% debuff (the Zone's base chance, if it were drawn) gives 0.6 Slashed Dream and 0.6 of a knot.
  it('a chance-weighted debuff in an enemy action gives its landing chance', () => {
    const { battle, read, knots, start } = setup()
    start()
    battle.abilityUse('enemyAction', 'enemy1', () => debuff(battle, 'enemy1', 0.6))
    expect(read('slashed_dream')).toBeCloseTo(5.6, 12)
    expect(knots('enemy1')).toBeCloseTo(0.6, 12)
  })

  // A Technique entry: debuffs on all three enemies give 1 (once per Technique), its knot at once on the enemy with the most (enemy2, 5).
  it('a Technique entry\'s debuffs give 1, the knot on the enemy with the most knots', () => {
    const { battle, read, knots, start } = setup()
    start()
    battle.techniqueEntry('acheron', () => {
      for (const enemy of battle.enemies.ids) debuff(battle, enemy)
    })
    expect(read('slashed_dream')).toBe(6)
    expect([knots('enemy1'), knots('enemy2'), knots('enemy3')]).toEqual([0, 6, 0])
  })

  // The acting enemy takes the knot even when the enemy it debuffed holds more (enemy2, Red Oni's 5): the data's target for a TeamDark
  // actor is the actor with its skill targets (the allies), not the debuffed enemies.
  it('an enemy action that debuffs another enemy: the knot still goes to the acting enemy (AC-DT4)', () => {
    const { battle, read, knots, start } = setup()
    start()
    battle.abilityUse('enemyAction', 'enemy1', () => debuff(battle, 'enemy2'))
    expect(read('slashed_dream')).toBe(6)
    expect([knots('enemy1'), knots('enemy2')]).toEqual([1, 5])
  })

  // A Technique entry that debuffs only enemy3: the knot goes at once to the enemy with the most knots on the field (enemy2), not to the
  // debuffed one (`AcheronPassiveModifierTarget` is every enemy).
  it('a Technique entry that debuffs one enemy: the knot on the enemy with the most knots, not the debuffed one', () => {
    const { battle, knots, start } = setup()
    start()
    battle.techniqueEntry('acheron', () => debuff(battle, 'enemy3'))
    expect([knots('enemy2'), knots('enemy3')]).toEqual([6, 0])
  })

  it('inside an ally action nested in an enemy action, the debuff counts once, for the action', () => {
    const { battle, read, knots, start } = setup()
    start()
    battle.abilityUse('enemyAction', 'enemy1', () => {
      battle.performAction('acheron', 'counter', 'followUp', () => debuff(battle, 'enemy3'))
    })
    expect(read('slashed_dream')).toBe(6)
    expect([knots('enemy1'), knots('enemy3')]).toEqual([0, 1])
  })

  it('a downed Acheron gains nothing from an enemy action (`RemoveWhenCasterDead`)', () => {
    const { battle, read, start } = setup()
    start()
    battle.party.knockDown('acheron')
    battle.abilityUse('enemyAction', 'enemy1', () => debuff(battle, 'enemy1'))
    expect(read('slashed_dream')).toBe(5)
  })

  // `RemoveWhenCasterDead` on `MAvatar_Acheron_00_PassiveUltra` and `OnListenDeBuffAdd` (2026-12-11, user decision): a teammate's
  // debuffing action gives 1 while she stands (5 -> 6) and nothing once she is downed (still 6).
  it('a downed Acheron gains nothing from a teammate\'s debuffing action either', () => {
    const { battle, read, start } = setup({ members: [acheron(), zone()] })
    start()
    battle.performAction('zone', 'basic', 'basic', () => debuff(battle, 'enemy1'))
    expect(read('slashed_dream')).toBe(6)
    battle.party.knockDown('acheron')
    battle.performAction('zone', 'basic', 'basic', () => debuff(battle, 'enemy1'))
    expect(read('slashed_dream')).toBe(6)
  })

  // `MAvatar_Acheron_00_PassiveFlag01` is `RemoveWhenCasterDead`: downed, every knot goes (Red Oni's 5 on enemy2 and enemy1's 1), and a
  // later enemy action's debuff adds none. A fatal hit a knockdown guard holds at 1 HP is not a death: the knots stay.
  it('a downed Acheron\'s knots leave every enemy; held up by a guard she keeps them', () => {
    const { battle, knots, start } = setup()
    start()
    battle.abilityUse('enemyAction', 'enemy1', () => debuff(battle, 'enemy1'))
    expect([knots('enemy1'), knots('enemy2'), knots('enemy3')]).toEqual([1, 5, 0])
    battle.party.addKnockdownGuard('test.guard', () => 1)
    battle.party.takeDamage('acheron', 1e12, 'enemy1')
    expect(battle.party.get('acheron').downed).toBe(false)
    expect([knots('enemy1'), knots('enemy2'), knots('enemy3')]).toEqual([1, 5, 0])
    battle.party.knockDown('acheron')
    expect([knots('enemy1'), knots('enemy2'), knots('enemy3')]).toEqual([0, 0, 0])
    battle.abilityUse('enemyAction', 'enemy3', () => debuff(battle, 'enemy3'))
    expect(knots('enemy3')).toBe(0)
  })

  it('at 9 a debuff in an enemy action adds Quadrivalent Ascendance and no knot (review #5)', () => {
    const { battle, read, knots, start } = setup()
    start()
    for (let i = 0; i < 4; i++) battle.abilityUse('enemyAction', 'enemy1', () => debuff(battle, 'enemy1'))
    expect([read('slashed_dream'), knots('enemy1'), read('quadrivalent_ascendance')]).toEqual([9, 4, 0])
    battle.abilityUse('enemyAction', 'enemy1', () => debuff(battle, 'enemy1'))
    expect([read('slashed_dream'), knots('enemy1'), read('quadrivalent_ascendance')]).toEqual([9, 4, 1])
  })
})

describe('in a run', () => {
  // The Zone-like teammate debuffs every enemy that acts. Every enemy action is one use: Slashed Dream = Red Oni's 5 + one per enemy
  // action (counted from the engine's own enemyAction events), with nobody else debuffing (the teammate never acts: SPD 1; Acheron's
  // Basic ATK debuffs nothing), up to the 9 / Quadrivalent cap.
  it('each enemy action with a debuff gives 1, so 3 enemies give 3 per enemy round', () => {
    const { battle, read } = setup({ members: [acheron(), zone()], cycles: 1 })
    let enemyActions = 0
    battle.timeline.bus.on('enemyAction', () => enemyActions++)
    battle.run()
    expect(enemyActions).toBeGreaterThanOrEqual(3)
    const total = 5 + enemyActions
    expect(read('slashed_dream')).toBe(Math.min(9, total))
    expect(read('quadrivalent_ascendance')).toBe(Math.min(3, Math.max(0, total - 9)))
  })

  it('without the teammate the enemies\' actions give nothing', () => {
    const { battle, read } = setup({ cycles: 1 })
    battle.run()
    expect(read('slashed_dream')).toBe(5)
  })

  // Jiaoqiu's Technique (`StageAbility_Maze_Jiaoqiu_00_Modifier` OnEnterBattle) and Welt's (`StageAbility_Maze_Welt_Modifier`) each
  // inflict their debuff on every enemy at battle entry: each is one Technique entry, so 5 (Red Oni) + 1 + 1 = 7 before anyone acts.
  // Acheron's own Technique here has no debuff (no light cone): its Quadrivalent Ascendance only.
  it('Jiaoqiu\'s and Welt\'s Techniques give 1 each at battle entry', () => {
    const member = (key: string, kit: Kit, characterId: string): MemberSetup => ({
      key, kit, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 1_000_000, def: 1000, baseSpd: 1 },
      kernel: { unit: { characterId, lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: noBuild },
    })
    /** Slashed Dream when the first turn starts (after every battle-entry effect), and the Technique entries seen. */
    const atFirstTurn = (members: MemberSetup[], techniques: boolean) => {
      const { battle, read } = setup({ members, start: { energy: 0.5, skillPoints: 3, techniques } })
      let first: number | undefined
      const entries: string[] = []
      battle.timeline.bus.on('turnStart', () => { first ??= read('slashed_dream') })
      battle.timeline.bus.on('abilityUseEnded', ({ use, debuffed }) => { if (use.kind === 'technique') entries.push(`${use.actor}:${debuffed.length}`) })
      battle.run()
      return { first, entries }
    }
    const team = [acheron(), member('jq', Jiaoqiu, '1218'), member('welt', Welt, '1004')]
    expect(atFirstTurn(team, false)).toEqual({ first: 5, entries: [] })
    expect(atFirstTurn(team, true)).toEqual({ first: 7, entries: expect.arrayContaining(['jq:3', 'welt:3']) })
    expect(atFirstTurn([acheron(), member('jq', Jiaoqiu, '1218')], true).first).toBe(6)
  })

  // Her own Technique hit with Along the Passing Shore: the Mirage Fizzle lands on every enemy inside the entry: 5 + 1 = 6.
  // Without the light cone the entry inflicts nothing: 5.
  it('her own Technique with Along the Passing Shore gives 1 (the Mirage Fizzle on its hit)', () => {
    const at = (withAlong: boolean) => {
      const me: MemberSetup = { ...acheron(), ...(withAlong && { equipment: { lightCone: AlongThePassingShore, sets: [] } }) }
      const { battle, read } = setup({ members: [me], start: { energy: 0.5, skillPoints: 3, techniques: true } })
      let first: number | undefined
      battle.timeline.bus.on('turnStart', () => { first ??= read('slashed_dream') })
      battle.run()
      return first
    }
    expect([at(false), at(true)]).toEqual([5, 6])
  })

  // Anaxa's Technique (`StageAbility_Maze_Anaxa_00_Modifier`): a Wind Weakness implant on each enemy not weak to Wind (here weak to
  // Ice only), inflicted during the entry: +1. With every Type a weakness she implants nothing: no debuff, nothing.
  it('Anaxa\'s Technique gives 1 when it implants a Weakness', () => {
    const anaxa: MemberSetup = {
      key: 'anaxa', kit: Anaxa, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 1_000_000, def: 1000, baseSpd: 1 },
      kernel: { unit: { characterId: '1405', lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: noBuild },
    }
    const at = (weaknesses: BattleSetup['weaknesses']) => {
      const { battle, read } = setup({ members: [acheron(), anaxa], weaknesses, start: { energy: 0.5, skillPoints: 3, techniques: true } })
      let first: number | undefined
      battle.timeline.bus.on('turnStart', () => { first ??= read('slashed_dream') })
      battle.run()
      return first
    }
    expect([at('all'), at(['Ice'])]).toEqual([5, 6])
  })
})
