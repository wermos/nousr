import { describe, expect, it } from 'vitest'
import { AsNavigatorIseeSeesIt } from './asNavigatorIseeSeesIt'
import { battleOf, idle, instanceOf, memberOf, policyOf, recordingKernel, scriptedKit, watch } from './setTestKit'
import type { Step } from './setTestKit'
import type { SetPieces } from './equipment'

/**
 * As Navigator Isee Sees It (set 131). Expected values from the game text and the config (Equip43 `MRelic_131_Main` / `_Sub`, header):
 * 1 stack on entering the battle (wave 1), +1 before each Skill (cap 3), -1 at the start of the wearer's turn, -1 after its Ultimate.
 */

const NAME = 'As Navigator Isee Sees It'

function setup(script: readonly Step[] = [], pieces: SetPieces = 4, opts: { teammate?: readonly Step[], wearerSpd?: number } = {}) {
  const { kernel } = recordingKernel()
  // The teammate (SPD 200, first turn at AV 50) acts before the wearer (SPD 100, AV 100): one turn each in cycle 1 at most.
  const battle = battleOf(
    [
      memberOf('w', scriptedKit('w', script), { module: AsNavigatorIseeSeesIt, pieces }, { baseSpd: opts.wearerSpd ?? 100 }),
      memberOf('m', scriptedKit('m', opts.teammate ?? []), undefined, { baseSpd: 200 }),
    ],
    [...policyOf('w', script), ...policyOf('m', opts.teammate ?? []), idle('w'), idle('m')],
    kernel,
  )
  const stacks = () => instanceOf(battle, 'w').attackerState!('e').setConditionals?.[NAME]
  const use = (action: 'basic' | 'skill' | 'ultimate', key = 'w') => battle.member(key).instance.actions[action]!.use()
  return { battle, stacks, use }
}

describe('As Navigator Isee Sees It (4 pieces)', () => {
  it('enters the battle with 1 stack (OnEnterBattle, wave 1)', () => {
    const t = setup()
    expect(t.stacks()).toBe(1)
  })

  it('a Skill adds its stack BEFORE its own hit (OnBeforeSkillUse, F5): 1 -> the Skill is priced with 2, then 3, then capped at 3', () => {
    const t = setup()
    const seen = watch(t.battle, 'w', t.stacks)
    t.use('skill')
    t.use('skill')
    t.use('skill')
    t.use('skill')
    expect(seen).toEqual([2, 3, 3, 3])
  })

  it('the Ultimate is priced with the stack it removes AFTER it (OnAfterSkillUse Ultra): 3 -> hit at 3 -> 2', () => {
    const t = setup()
    t.use('skill')
    t.use('skill')
    const seen = watch(t.battle, 'w', t.stacks)
    t.use('ultimate')
    expect(seen).toEqual([3])
    expect(t.stacks()).toBe(2)
    t.use('ultimate')
    t.use('ultimate')
    expect(t.stacks()).toBe(0)
  })

  it('never goes below 0: an Ultimate at 0 stacks leaves 0, and the next Skill has 1', () => {
    const t = setup()
    t.use('ultimate')
    expect(t.stacks()).toBe(0)
    t.use('ultimate')
    expect(t.stacks()).toBe(0)
    const seen = watch(t.battle, 'w', t.stacks)
    t.use('skill')
    expect(seen).toEqual([1])
  })

  it("the start of the wearer's turn removes 1 (OnPhase1): the battle's first Skill, in its first turn, has 1 + 1 - 1 = 1", () => {
    const t = setup([{ use: 'skill' }])
    const seen = watch(t.battle, 'w', t.stacks)
    t.battle.run()
    expect(seen[0]).toBe(1)
  })

  it("a teammate's turn, Skill and Ultimate change nothing (only the wearer's own)", () => {
    const t = setup([], 4, { teammate: [{ use: 'skill' }] })
    const atTeammate: unknown[] = []
    t.battle.timeline.bus.on('actionUsed', (a) => a.actor === 'm' && atTeammate.push(t.stacks()))
    t.use('skill', 'm')
    t.use('ultimate', 'm')
    expect(atTeammate).toEqual([1, 1])
    // The teammate's own turn (AV 50, before the wearer's at AV 100) removes nothing from the wearer.
    t.battle.timeline.bus.on('turnStart', (turn) => turn.unit === 'm' && atTeammate.push(t.stacks()))
    t.battle.run()
    expect(atTeammate[2]).toBe(1)
  })

  it('turn starts in a row: two of the wearer\'s turns with a Basic ATK only go 1 -> 0 -> 0', () => {
    // SPD 400: turns at AV 25, 50, ... in cycle 1; the teammate (SPD 200) acts in between.
    const t = setup([], 4, { wearerSpd: 400 })
    const atTurn: unknown[] = []
    t.battle.timeline.bus.on('turnStart', (turn) => turn.unit === 'w' && atTurn.push(t.stacks()))
    t.battle.run()
    // Read at turnStart after the module's own listener (it subscribed first): the value after the removal.
    expect(atTurn.slice(0, 3)).toEqual([0, 0, 0])
  })

  it('a later wave adds nothing (the entry stack is wave 1 only: ByCompareWaveCount Equal 1)', () => {
    const t = setup()
    t.use('ultimate')
    t.battle.timeline.bus.emit('waveStarted', { wave: 2, enemies: [], at: 0 })
    expect(t.stacks()).toBe(0)
  })

  it('a Basic ATK adds nothing', () => {
    const t = setup()
    t.use('basic')
    expect(t.stacks()).toBe(1)
  })
})

describe('As Navigator Isee Sees It (2 pieces)', () => {
  it('supplies no 4-piece count (Fribbels adds the ATK +12% itself)', () => {
    const t = setup([], 2)
    t.use('skill')
    expect(instanceOf(t.battle, 'w').attackerState?.('e')).toBeUndefined()
  })
})
