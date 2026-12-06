import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { Bronya } from '../kits/bronya'
import type { Kit } from '../kits/kit'
import type { Rule } from '../scenario/types'
import { ButTheBattleIsntOver } from './butTheBattleIsntOver'
import { EQUIPMENT } from './index'
import { ThiefOfShootingMeteor } from './thiefOfShootingMeteor'

/**
 * Thief of Shooting Meteor (set 111) and But the Battle Isn't Over (23003), against a fake kernel. The generic enemy is slowed to SPD 1
 * where only allies should act.
 */

const generic = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

const kernel: DamageKernel = {
  actionDamage: (request) => fakeResult(
    { BASIC: [{ damage: 900, scaling: 1 }], BREAK: [{ damage: request.enemy?.weaknessBroken === true ? 5000 : 4500 }] },
    { ...ZERO_STATS, CD: 1 },
  ),
}

/** A breaker with energy: `basic` is one 30-toughness hit; `buff` puts a buff on the named ally in an Ultimate (or a Skill). */
const makeAlly = (maxEnergy = 100): Kit => ({
  characterId: 'ally',
  path: 'Harmony',
  element: 'Fire',
  maxEnergy,
  create: (battle, self) => {
    const buff = (kind: 'skill' | 'ultimate', name: string) => ({
      kind,
      canUse: () => true,
      use: (target?: string) => battle.performAction(self.key, name, kind, () => {
        if (target !== undefined) battle.timeline.modifiers.apply({ id: `test.${name}`, target, source: self.key, duration: { turns: 1, tick: 'turnEnd' } })
      }),
    })
    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () => battle.performAction(self.key, 'basic', 'basic', () =>
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0, toughness: 30 }] })),
        },
        skill: buff('skill', 'skill'),
        ultimate: buff('ultimate', 'ultimate'),
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

const member = (key: string, baseSpd: number, kit: Kit, extra: Partial<MemberSetup> = {}): MemberSetup => ({
  key,
  kit,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd },
  kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
  ...extra,
})

function battleOf(members: MemberSetup[], o: { toughness?: number, enemies?: number, policy?: Rule[], cycles?: number } = {}) {
  return new Battle({
    members,
    policy: o.policy ?? members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile: { ...generic, spd: 1, toughness: o.toughness ?? 30 },
    enemyCount: o.enemies ?? 1,
    weaknesses: 'all',
    cycles: o.cycles ?? 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
}

describe('Thief of Shooting Meteor', () => {
  it('is registered by name and set id 111', () => {
    expect(EQUIPMENT.setsById.get('111')).toBe(ThiefOfShootingMeteor)
    expect(EQUIPMENT.setsByName.get('Thief of Shooting Meteor')).toBe(ThiefOfShootingMeteor)
  })

  it('4 pieces: 3 energy (ERR-scaled) per enemy the wearer breaks; none for a teammate\'s break; 2 pieces: none', () => {
    const wearer = (pieces: 2 | 4) =>
      member('a', 100, makeAlly(), { stats: { maxHp: 1e9, def: 1000, baseSpd: 100, energyRegen: 0.2 }, equipment: { lightCone: ButTheBattleIsntOver, sets: [{ module: ThiefOfShootingMeteor, pieces }] } })
    const four = battleOf([wearer(4), member('b', 90, makeAlly())], { enemies: 3 })
    four.member('a').instance.actions.basic!.use()
    expect(four.party.get('a').energy).toBeCloseTo(3 * 3 * 1.2, 9)

    const teammate = battleOf([wearer(4), member('b', 90, makeAlly())], { enemies: 3 })
    teammate.member('b').instance.actions.basic!.use()
    expect(teammate.party.get('a').energy).toBe(0)

    const two = battleOf([wearer(2), member('b', 90, makeAlly())], { enemies: 3 })
    two.member('a').instance.actions.basic!.use()
    expect(two.party.get('a').energy).toBe(0)
  })
})

describe("But the Battle Isn't Over", () => {
  const wearerSetup = (superimposition = 1) => {
    const battle = battleOf([
      member('w', 100, makeAlly(), { kernel: { unit: { characterId: 'ally', lightConeId: '23003', eidolon: 0, superimposition }, build: noBuild }, equipment: { lightCone: ButTheBattleIsntOver, sets: [] } }),
      member('dps', 90, makeAlly()),
      member('sup', 80, makeAlly()),
    ], { toughness: 480, cycles: 2 })
    const told = (key: string) => battle.member('w').equipmentInstances[0]!.teammateState!(battle.member(key), battle.primary).lightConeConditionals!.postSkillDmgBuff
    const act = battle.member('w').instance.actions
    return { battle, told, act }
  }

  it('is registered as 23003 and refuses a bad superimposition', () => {
    expect(EQUIPMENT.lightCones.get('23003')).toBe(ButTheBattleIsntOver)
    expect(() => wearerSetup(6)).toThrow(/superimposition must be 1 to 5/)
  })

  it('the Skill: the ally character first in the order (not the wearer) gets postSkillDmgBuff at once, until its turn ends', () => {
    const { battle, told, act } = wearerSetup()
    act.skill!.use()
    // At the Skill's end (config: OnAfterSkillUse -> ByIsTopActionDelayTarget), before dps's turn: an Ultimate now would get it.
    expect(told('dps')).toBe(true)
    expect(told('sup')).toBe(false)
    const during: Record<string, boolean[]> = { dps: [], sup: [] }
    battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'dps' || a.actor === 'sup') during[a.actor]!.push(told(a.actor) as boolean)
    })
    battle.run()
    // The wearer acts first (SPD 100) but is excluded; dps (90) is next: on for its first action only; sup never.
    expect(during.dps!.slice(0, 2)).toEqual([true, false])
    expect(during.sup!.every((x) => !x)).toBe(true)
  })

  it('an Ultimate on an ally: 1 Skill Point on the 1st, 3rd, ... such Ultimate; an Ultimate that buffs no ally gives none', () => {
    const { battle, act } = wearerSetup()
    const sp = () => battle.skillPoints
    battle.spendSkillPoints(3)
    act.ultimate!.use()
    expect(sp()).toBe(0)
    act.ultimate!.use('dps')
    expect(sp()).toBe(1)
    act.ultimate!.use('dps')
    expect(sp()).toBe(1)
    act.ultimate!.use('sup')
    expect(sp()).toBe(2)
  })

  it('the Skill Point cooldown ends at the next Ultimate of any kind, on an ally or not (config: MEquip_23003_TriggerCD)', () => {
    const { battle, act } = wearerSetup()
    battle.spendSkillPoints(3)
    act.ultimate!.use('dps')
    expect(battle.skillPoints).toBe(1)
    act.ultimate!.use()
    expect(battle.skillPoints).toBe(1)
    act.ultimate!.use('dps')
    expect(battle.skillPoints).toBe(2)
  })

  it('with Bronya: her Skill target is the ally that gets the boost, her Ultimate on the team counts as on an ally', () => {
    const bronya: MemberSetup = {
      key: 'bronya',
      kit: Bronya,
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1e9, def: 1000, baseSpd: 100, critDmg: 0.5 },
      kernel: { unit: { characterId: '1101', lightConeId: '23003', eidolon: 0, superimposition: 1 }, build: noBuild },
      equipment: { lightCone: ButTheBattleIsntOver, sets: [] },
    }
    const battle = battleOf([bronya, member('dps', 90, makeAlly()), member('sup', 120, makeAlly())], { toughness: 480, cycles: 1 })
    const told = (key: string) => battle.member('bronya').equipmentInstances[0]!.teammateState!(battle.member(key), battle.primary).lightConeConditionals!.postSkillDmgBuff
    battle.member('bronya').instance.actions.skill!.use('dps')
    // SetActionDelay 0 puts dps at the front, so it holds the boost from the Skill's end (an Ultimate before its turn gets it).
    expect(told('dps')).toBe(true)
    const first: EngineEvents['actionUsed'][] = []
    let boosted: boolean | undefined
    battle.timeline.bus.on('actionUsed', (a) => {
      first.push(a)
      if (boosted === undefined) boosted = told(a.actor) as boolean
    })
    battle.run()
    // dps was advanced to act at once, ahead of the faster sup.
    expect(first[0]!.actor).toBe('dps')
    expect(boosted).toBe(true)
    battle.spendSkillPoints(battle.skillPoints)
    battle.party.setEnergy('bronya', 120)
    battle.member('bronya').instance.actions.ultimate!.use()
    expect(battle.skillPoints).toBe(1)
  })
})
