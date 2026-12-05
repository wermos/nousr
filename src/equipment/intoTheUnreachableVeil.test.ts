import { describe, expect, it } from 'vitest'
import type { MemberSetup } from '../battle/battle'
import type { Kit } from '../kits/kit'
import { IntoTheUnreachableVeil, veilBuffId } from './intoTheUnreachableVeil'
import { battleOf, noBuild, recordingKernel } from './setTestKit'

/**
 * A wearer whose Ultimate costs its whole bar (energy to 0, then the hit, then +5), as the roster's kits do; `skill` attacks and
 * gains energy first (energy only rises).
 */
const kit = (key: string, maxEnergy: number): Kit => ({
  characterId: key,
  path: 'Erudition',
  element: 'Ice',
  maxEnergy,
  create: (battle) => {
    const hit = (ability: string) => battle.attack({ attacker: key, ability, parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(key, 'basic', 'basic', () => hit('BASIC')) },
        skill: {
          kind: 'skill',
          canUse: () => true,
          use: () => battle.performAction(key, 'skill', 'skill', () => {
            battle.party.gainEnergy(key, 30)
            hit('SKILL')
          }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => battle.party.get(key).energy >= maxEnergy,
          use: () => battle.performAction(key, 'ultimate', 'ultimate', () => {
            battle.party.setEnergy(key, 0)
            hit('ULT')
            battle.party.gainEnergy(key, 5)
          }),
        },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

const member = (key: string, maxEnergy: number, superimposition = 1): MemberSetup => ({
  key,
  kit: kit(key, maxEnergy),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: key, lightConeId: '23037', eidolon: 0, superimposition }, build: noBuild },
  equipment: { lightCone: IntoTheUnreachableVeil, sets: [] },
})

function setup(maxEnergy = 220, superimposition = 1) {
  const { kernel, requests } = recordingKernel()
  const battle = battleOf([member('w', maxEnergy, superimposition)], [{ unit: 'w', use: 'basic', when: [] }], kernel, {
    cycles: 4,
    start: { energy: 0, skillPoints: 2, techniques: false },
  })
  const flag = () => battle.member('w').equipmentInstances[0]!.attackerState!(battle.primary).lightConeConditionals!.skillUltDmgBoost
  /** The switch at each damage event of the wearer, by ability. */
  const seen: Array<[string, unknown]> = []
  battle.timeline.bus.on('damageDealt', (d) => seen.push([d.ability, flag()]))
  const act = battle.member('w').instance.actions
  // The bar is filled by a gain (an `energyGained` event), as every kit fills it in a battle.
  const ult = () => {
    battle.party.gainEnergy('w', maxEnergy, { fixed: true })
    act.ultimate!.use()
  }
  return { battle, flag, seen, act, ult, requests }
}

describe('Into the Unreachable Veil', () => {
  it('is the light cone Fribbels calls 23037', () => {
    expect(IntoTheUnreachableVeil.id).toBe('23037')
    expect(IntoTheUnreachableVeil.name).toBe('Into the Unreachable Veil')
  })

  it('off before any Ultimate, for a Skill that gains energy too', () => {
    const { flag, act, seen } = setup()
    expect(flag()).toBe(false)
    act.skill!.use()
    act.basic!.use()
    expect(seen).toEqual([['SKILL', false], ['BASIC', false]])
  })

  it('the Ultimate that grants it is priced with it, and the Skills after it', () => {
    const { ult, act, seen, flag } = setup()
    ult()
    act.skill!.use()
    expect(seen).toEqual([['ULT', true], ['SKILL', true]])
    expect(flag()).toBe(true)
  })

  it('the Ultimate is recognised from the energy it spent: a Skill right after it, in the same window, is not an Ultimate', () => {
    const { ult, act, seen, battle } = setup()
    ult()
    battle.timeline.modifiers.remove('w', veilBuffId('w'))
    act.skill!.use()
    expect(seen).toEqual([['ULT', true], ['SKILL', false]])
  })

  it('lasts 3 of the wearer\'s turns, counted at their ends', () => {
    const { battle, ult } = setup()
    ult()
    const seen: boolean[] = []
    battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'w') seen.push(battle.timeline.modifiers.has('w', veilBuffId('w')))
    })
    battle.run()
    expect(seen.slice(0, 4)).toEqual([true, true, true, false])
  })

  it('+1 Skill Point after an Ultimate that cost 140 or more; none for a 120-energy Ultimate (the buff still comes)', () => {
    const big = setup(220)
    big.ult()
    expect(big.battle.skillPoints).toBe(3)
    const at140 = setup(140)
    at140.ult()
    expect(at140.battle.skillPoints).toBe(3)
    const small = setup(120)
    small.ult()
    expect(small.battle.skillPoints).toBe(2)
    expect(small.flag()).toBe(true)
  })

  it('refuses a superimposition outside 1 to 5', () => {
    expect(() => setup(220, 0)).toThrow(/superimposition/)
  })
})
