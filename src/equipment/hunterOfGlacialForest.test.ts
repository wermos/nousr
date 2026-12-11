import { describe, expect, it } from 'vitest'
import { HUNTER_CD, HunterOfGlacialForest } from './hunterOfGlacialForest'
import { byAttacker, battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'

/**
 * Hunter of Glacial Forest (set 104), 4 pieces. Config `MRelic_104_Main`: `OnBeforeSkillUse` (Ultra) -> CRIT DMG (`CriticalDamageBase`)
 * +25% on the wearer for 2 of its turns; Fribbels' switch `enabledHunterOfGlacialForest` (default on). 'w' wears it.
 */

const NAME = 'Hunter of Glacial Forest'

function setup(pieces: 2 | 4 = 4) {
  const { kernel, requests } = recordingKernel()
  const battle = battleOf([memberOf('w', scriptedKit('w'), { module: HunterOfGlacialForest, pieces }), memberOf('o', scriptedKit('o'))], [idle('w'), idle('o')], kernel)
  const on = () => battle.member('w').equipmentInstances[1]!.attackerState?.(battle.primary).setConditionals?.[NAME]
  const use = (who: string, a: string) => battle.member(who).instance.actions[a]!.use()
  return { battle, requests, on, use }
}

describe('Hunter of Glacial Forest', () => {
  it('off until the Ultimate; the Ultimate itself is priced with it (applied before the skill); 2 turns of the wearer, +25% CriticalDamageBase', () => {
    const t = setup()
    t.use('w', 'basic')
    expect(byAttacker(t.requests, 'w').map((r) => r.setConditionals?.[NAME])).toEqual([false])
    t.use('w', 'ultimate')
    expect(byAttacker(t.requests, 'w').map((r) => r.setConditionals?.[NAME])).toEqual([false, true])
    expect(t.on()).toBe(true)
    const m = t.battle.timeline.modifiers.get('w', HUNTER_CD)
    expect(m?.duration).toMatchObject({ turns: 2, tick: 'turnEnd', clock: 'w' })
    expect(m?.critDmgBase).toBe(0.25)
  })

  it("a teammate's Ultimate or the wearer's Skill does not turn it on", () => {
    const t = setup()
    t.use('o', 'ultimate')
    t.use('w', 'skill')
    expect(t.on()).toBe(false)
  })

  it('2 pieces: nothing supplied', () => {
    const t = setup(2)
    t.use('w', 'ultimate')
    expect(t.on()).toBeUndefined()
    expect(t.battle.timeline.modifiers.has('w', HUNTER_CD)).toBe(false)
  })
})
