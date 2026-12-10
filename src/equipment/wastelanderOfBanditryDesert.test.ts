import { describe, expect, it } from 'vitest'
import { byAttacker, battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import { WastelanderOfBanditryDesert } from './wastelanderOfBanditryDesert'

/**
 * Wastelander of Banditry Desert (set 112), 4 pieces. Config `MRelic_112_Main`: before each hit, a debuffed defender gives CRIT Rate
 * +10%, an Imprisoned one (STAT_Confine) also CRIT DMG +20%. Fribbels' menu: 0 none, 1 debuffed, 2 Imprisoned. 'w' wears it.
 */

const NAME = 'Wastelander of Banditry Desert'

function setup(pieces: 2 | 4 = 4) {
  const { kernel, requests } = recordingKernel()
  const battle = battleOf([memberOf('w', scriptedKit('w'), { module: WastelanderOfBanditryDesert, pieces }), memberOf('o', scriptedKit('o'))], [idle('w'), idle('o')], kernel)
  const value = () => battle.member('w').equipmentInstances[1]!.attackerState?.(battle.primary).setConditionals?.[NAME]
  return { battle, requests, value }
}

describe('Wastelander of Banditry Desert', () => {
  it('0 against an enemy with no debuff, 1 with any debuff, 2 when Imprisoned (the shared Imprisoned state)', () => {
    const t = setup()
    expect(t.value()).toBe(0)
    t.battle.applyDebuff({ id: 'test.slow', target: t.battle.primary, source: 'o', spdPct: -0.1 })
    expect(t.value()).toBe(1)
    const u = setup()
    u.battle.imprison(u.battle.primary, 'o', 0, false)
    expect(u.value()).toBe(2)
  })

  it('a debuff present with chance 0.5 is priced in both states: one request at 0, one at 1', () => {
    const t = setup()
    t.battle.applyDebuff({ id: 'test.maybe', target: t.battle.primary, source: 'o', chance: 0.5 })
    t.battle.member('w').instance.actions.basic!.use()
    const values = byAttacker(t.requests, 'w').map((r) => r.setConditionals?.[NAME]).sort()
    expect(values).toEqual([0, 1])
  })

  it('2 pieces: nothing supplied (the 4-piece menu is not touched)', () => {
    const t = setup(2)
    t.battle.imprison(t.battle.primary, 'o', 0, false)
    expect(t.value()).toBeUndefined()
  })
})
