import { describe, expect, it } from 'vitest'
import type { MemberSetup } from '../battle/battle'
import type { Kit } from '../kits/kit'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import { BLINK_DMG, VictoryInABlink } from './victoryInABlink'

/**
 * Victory In a Blink (21050). Game text: "When the wearer's memosprite uses an ability on an ally target, increases the DMG dealt by all
 * ally targets by 8%, lasting for 3 turn(s)"; config: `OnBeforeSkillUse` on the wearer's servant, when the skill's targets include an
 * ally. Fribbels' switch `teamDmgBuff` (default on). 'h' wears it and owns the memosprite 'h.memo'; 'o' is a teammate.
 */

const MEMO = 'h.memo'

/** The wearer: `summon` puts its memosprite on the field; the memosprite aims an ability at 'o' or attacks; `aim` is the wearer's own. */
const owner: Kit = {
  characterId: 'h',
  path: 'Remembrance',
  element: 'Wind',
  maxEnergy: 0,
  create: (battle) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction('h', 'basic', 'basic', () => {}) },
      summon: { kind: 'skill', canUse: () => true, use: () => battle.performAction('h', 'summon', 'skill', () => battle.addMemosprite({ id: MEMO, owner: 'h', name: 'test_memo', maxHp: 1000, baseAggro: 1, takeTurn: () => {} })) },
      memoAlly: { kind: 'skill', canUse: () => true, use: () => battle.performAction(MEMO, 'memo_ally', 'skill', () => battle.targetAlly(MEMO, 'o')) },
      memoEnemy: {
        kind: 'skill',
        canUse: () => true,
        use: () => battle.performAction(MEMO, 'memo_enemy', 'skill', () => battle.attack({ attacker: 'h', ability: 'SKILL', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }], dealtBy: MEMO })),
      },
      aim: { kind: 'skill', canUse: () => true, use: () => battle.performAction('h', 'aim', 'skill', () => battle.targetAlly('h', 'o')) },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

function setup() {
  const { kernel } = recordingKernel()
  const h: MemberSetup = { ...memberOf('h', owner), equipment: { lightCone: VictoryInABlink, sets: [] } }
  const battle = battleOf([h, memberOf('o', scriptedKit('o'))], [idle('h'), idle('o')], kernel)
  const use = (a: string) => battle.member('h').instance.actions[a]!.use()
  const cone = battle.member('h').equipmentInstances[0]!
  const own = () => cone.attackerState!(battle.primary).lightConeConditionals
  const mate = () => cone.teammateState!(battle.member('o'), battle.primary).lightConeConditionals
  return { battle, use, own, mate }
}

describe('Victory In a Blink', () => {
  it('off until the memosprite aims an ability at an ally; then on for the wearer and the teammates, 3 turns each', () => {
    const t = setup()
    t.use('summon')
    expect(t.own()).toEqual({ teamDmgBuff: false })
    expect(t.mate()).toEqual({ teamDmgBuff: false })
    t.use('memoAlly')
    expect(t.own()).toEqual({ teamDmgBuff: true })
    expect(t.mate()).toEqual({ teamDmgBuff: true })
    for (const k of ['h', 'o']) expect(t.battle.timeline.modifiers.get(k, `${BLINK_DMG}:h`)?.duration).toMatchObject({ turns: 3, tick: 'turnEnd', clock: k })
  })

  it("not for a memosprite ability on enemies (Little Ica's only skill), nor for the wearer's own ability on an ally", () => {
    const t = setup()
    t.use('summon')
    t.use('memoEnemy')
    t.use('aim')
    expect(t.own()).toEqual({ teamDmgBuff: false })
    expect(t.mate()).toEqual({ teamDmgBuff: false })
  })

  it("each holder's own buff counts: the wearer's gone (its 3 turns ran out first), the teammate's still there", () => {
    const t = setup()
    t.use('summon')
    t.use('memoAlly')
    t.battle.timeline.modifiers.remove('h', `${BLINK_DMG}:h`)
    expect(t.own()).toEqual({ teamDmgBuff: false })
    expect(t.mate()).toEqual({ teamDmgBuff: true })
  })

  it('a downed teammate does not get it', () => {
    const t = setup()
    t.use('summon')
    t.battle.party.knockDown('o')
    t.use('memoAlly')
    expect(t.battle.timeline.modifiers.has('o', `${BLINK_DMG}:h`)).toBe(false)
    expect(t.own()).toEqual({ teamDmgBuff: true })
  })
})
