import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { AHA_ID } from '../battle/elation'
import type { TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, HitResult } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { Pearl } from '../kits/pearl'
import { ColorsForTomorrow, COLORS_DEBUFF } from './colorsForTomorrow'
import { DREAMLIT_CRIT_DMG, DREAMLIT_ELATION, DreamlitActor } from './dreamlitActor'
import { lightConeWithoutBehaviour, type MemberEquipment } from './equipment'

/**
 * Colors for Tomorrow (23055) and Dreamlit Actor (133), on Pearl (the kit whose Elation Skill is on all allies and whose Ultimate is on
 * one ally) with a fake kernel: Pearl's DEF 4,000 and Outgoing Healing Boost 25%.
 */
const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const plainCone = lightConeWithoutBehaviour({ id: 'x', name: 'x', reason: 'test' })

function makeKernel(requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      // Pearl's Elation DMG on other members' stats (K23 extra hits): 100 per 100%.
      const extra: Record<string, HitResult[]> = request.extraHits === undefined ? {} : { EXTRA: request.extraHits.map((h) => ({ damage: 100 * h.multiple, scaling: h.multiple })) }
      return fakeResult(
        { BASIC: [{ damage: 1000, scaling: 1 }, { damage: 100, scaling: 1 }], ELATION_SKILL: [{ damage: 100, scaling: 1 }], BASIC_HEAL: [{ damage: 0, output: 'HEAL' }], SKILL_HEAL: [{ damage: 0, output: 'HEAL' }], ...extra },
        { ...ZERO_STATS, DEF: 4000, OHB: 0.25 },
      )
    },
  }
}

/** An Elation teammate with an Elation Skill (AoE) and a Basic ATK. */
const mate: Kit = {
  characterId: 'm',
  path: 'Elation',
  element: 'Fire',
  maxEnergy: 0,
  create: (battle, self) => {
    battle.elation.registerElationSkill(self.key, {
      use: () => battle.attack({ attacker: self.key, ability: 'ELATION_SKILL', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] }),
    })
    return {
      actions: { basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })) } },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

function setup(equipment: MemberEquipment, options: { superimposition?: number, enemies?: number } = {}) {
  const requests: DamageRequest[] = []
  const members: MemberSetup[] = [
    {
      key: 'pearl',
      kit: Pearl,
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 10_000, def: 3000, baseSpd: 100 },
      kernel: { unit: { characterId: '1503', lightConeId: equipment.lightCone.id, eidolon: 0, superimposition: options.superimposition ?? 1 }, build: noBuild },
      equipment,
    },
    ...['a', 'b'].map((key): MemberSetup => ({
      key,
      kit: mate,
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 10_000, def: 1000, baseSpd: 90 },
      kernel: { unit: { characterId: key, lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
      equipment: { lightCone: plainCone, sets: [] },
    })),
  ]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: options.enemies ?? 2,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(requests),
  })
  const step = () => battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
  const aha = () => {
    battle.elation.gainPunchline(5)
    battle.timeline.advance(AHA_ID, 1)
    step()
  }
  return { battle, requests, step, aha }
}

describe('Colors for Tomorrow', () => {
  const equipment = { lightCone: ColorsForTomorrow, sets: [] }

  it("off until Pearl's Elation Skill; then on every enemy for 3 of its turns, for her and for teammates", () => {
    const { battle, requests, aha } = setup(equipment)
    battle.member('pearl').instance.actions.basic!.use()
    expect(requests.at(-1)!.attacker.lightConeConditionals).toEqual({ inkSplashVulnerability: false })
    aha()
    for (const enemy of battle.enemies.ids) {
      expect(battle.timeline.modifiers.get(enemy, `${COLORS_DEBUFF}:pearl`)?.turnsLeft).toBe(3)
      expect(battle.timeline.modifiers.get(enemy, `${COLORS_DEBUFF}:pearl`)?.debuff).toBe(true)
    }
    // The teammates' Elation Skills in the same Instant already see it (it is applied as Pearl's skill begins, and she is first).
    const mateRequest = requests.filter((r) => r.attacker.characterId === 'a').at(-1)!
    expect(mateRequest.teammates.find((t) => t.characterId === '1503')!.lightConeConditionals).toEqual({ inkSplashVulnerability: true })
    battle.member('pearl').instance.actions.basic!.use()
    expect(requests.at(-1)!.attacker.lightConeConditionals).toEqual({ inkSplashVulnerability: true })
  })

  it('a fixed 10 Energy for Pearl (plus the skill\'s own 5) and a heal of 10% DEF x (1 + OHB) for every ally; S5: 20%', () => {
    for (const [s, share] of [[1, 0.1], [5, 0.2]] as const) {
      const { battle, aha } = setup(equipment, { superimposition: s })
      for (const k of ['pearl', 'a', 'b']) battle.party.consumeHp(k, 5000)
      aha()
      expect(battle.party.get('pearl').energy).toBe(15)
      for (const k of ['pearl', 'a', 'b']) expect(battle.party.get(k).hp).toBeCloseTo(5000 + share * 4000 * 1.25, 9)
    }
  })

  it('another wearer (an Elation Skill on enemies) gets nothing from it', () => {
    const requests: DamageRequest[] = []
    const battle = new Battle({
      members: [{
        key: 'm', kit: mate, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 10_000, def: 1000, baseSpd: 100 },
        kernel: { unit: { characterId: 'm', lightConeId: '23055', eidolon: 0, superimposition: 1 }, build: noBuild },
        equipment: { lightCone: ColorsForTomorrow, sets: [] },
      }],
      policy: [{ unit: 'm', use: 'basic', when: [] }],
      profile, enemyCount: 1, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 3, techniques: false }, kernel: makeKernel(requests),
    })
    battle.elation.gainPunchline(5)
    battle.timeline.advance(AHA_ID, 1)
    battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
    expect(battle.timeline.modifiers.has(battle.primary, `${COLORS_DEBUFF}:m`)).toBe(false)
  })
})

describe('Dreamlit Actor', () => {
  const four = { lightCone: plainCone, sets: [{ module: DreamlitActor, pieces: 4 as const }] }

  it("Pearl's Ultimate on one ally: Elation +16% on it, CRIT DMG +12% on everyone (she holds 20+ CB); 3 turns each", () => {
    const { battle, requests } = setup(four)
    battle.party.setEnergy('pearl', 180)
    battle.member('pearl').instance.actions.ultimate!.use('a')
    expect(battle.timeline.modifiers.get('a', `${DREAMLIT_ELATION}:pearl`)?.turnsLeft).toBe(3)
    expect(battle.timeline.modifiers.has('b', `${DREAMLIT_ELATION}:pearl`)).toBe(false)
    for (const k of ['pearl', 'a', 'b']) expect(battle.timeline.modifiers.get(k, `${DREAMLIT_CRIT_DMG}:pearl`)?.turnsLeft).toBe(3)
    // Her own price: the select at 2, no injected CRIT DMG (the select already gives it). The target's: the whole team set (and no
    // injected CRIT DMG on top). The other ally's: CRIT DMG +12% alone, injected for the team.
    const dreamlitCd = (r: DamageRequest) => (r.injectedBuffs ?? []).filter((b) => b.label?.startsWith('Dreamlit Actor') === true)
    battle.member('pearl').instance.actions.basic!.use()
    // (Her Enhanced Basic ATK ends with the Archetype's Elation hit, a request of a's: read her own last request.)
    const hers = requests.filter((r) => r.attacker.characterId === '1503').at(-1)!
    expect(hers.setConditionals).toEqual({ 'Dreamlit Actor': 2 })
    expect(dreamlitCd(hers)).toEqual([])
    battle.member('a').instance.actions.basic!.use()
    expect(requests.at(-1)!.teammates.find((t) => t.characterId === '1503')!.teamRelicSet).toBe('Dreamlit Actor')
    expect(dreamlitCd(requests.at(-1)!)).toEqual([])
    battle.member('b').instance.actions.basic!.use()
    expect(requests.at(-1)!.teammates.find((t) => t.characterId === '1503')!.teamRelicSet).toBeUndefined()
    expect(dreamlitCd(requests.at(-1)!)).toEqual([{ stat: 'CRIT_DMG', value: 0.12, target: 'team', label: 'Dreamlit Actor CRIT DMG (pearl)' }])
  })

  it('an ally that no longer holds the CRIT DMG buff gets nothing injected', () => {
    const { battle, requests } = setup(four)
    battle.party.setEnergy('pearl', 180)
    battle.member('pearl').instance.actions.ultimate!.use('a')
    battle.timeline.modifiers.remove('b', `${DREAMLIT_CRIT_DMG}:pearl`)
    battle.member('b').instance.actions.basic!.use()
    expect(requests.at(-1)!.injectedBuffs ?? []).toEqual([])
  })

  it('her Skill (on all allies) does not trigger it; nor does anything below 4 pieces', () => {
    const { battle, requests } = setup(four)
    battle.member('pearl').instance.actions.skill!.use()
    expect(battle.timeline.modifiers.has('pearl', `${DREAMLIT_CRIT_DMG}:pearl`)).toBe(false)
    battle.member('pearl').instance.actions.basic!.use()
    expect(requests.at(-1)!.setConditionals).toEqual({ 'Dreamlit Actor': 0 })
    const two = setup({ lightCone: plainCone, sets: [{ module: DreamlitActor, pieces: 2 }] })
    two.battle.party.setEnergy('pearl', 180)
    two.battle.member('pearl').instance.actions.ultimate!.use('a')
    expect(two.battle.timeline.modifiers.has('a', `${DREAMLIT_ELATION}:pearl`)).toBe(false)
  })

  it('below 10 Certified Banger only the Elation half', () => {
    const { battle } = setup(four)
    // Make her Ultimate's own +20 the only Certified Banger, then drain it below 10 before the Ultimate resolves: use a listener.
    battle.timeline.bus.on('modifierApplied', ({ modifier }) => {
      if (modifier.id === 'pearl.deep_learning') battle.timeline.modifiers.apply({ id: 'elation.cb.pearl', target: 'pearl', source: 'pearl', stacks: 5 })
    })
    battle.party.setEnergy('pearl', 180)
    battle.member('pearl').instance.actions.ultimate!.use('a')
    expect(battle.timeline.modifiers.has('a', `${DREAMLIT_ELATION}:pearl`)).toBe(true)
    expect(battle.timeline.modifiers.has('b', `${DREAMLIT_CRIT_DMG}:pearl`)).toBe(false)
  })
})
