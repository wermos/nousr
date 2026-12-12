import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { Sparxie } from '../kits/sparxie'
import { TrailblazerElation } from '../kits/trailblazerElation'
import { TOMORROW_TOGETHER_MODIFIER, TomorrowTogether } from './tomorrowTogether'

/**
 * Tomorrow, Together (22007). Game data (`Ability22007`, EquipmentSkillConfig 22007): after the wearer's Ultimate (OnAfterSkillUse,
 * skill type Ultra) every ally (`AllLightTeam`) gets Elation + ParamList[1] (S5: 12%) for ParamList[2] = 1 of its own turns. The value
 * itself is Fribbels' `elationBuff` switch (S5 0.12, `TomorrowTogether.ts` sValuesElation[4]); these tests pin when the switch is on.
 */

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const kernel: DamageKernel = {
  actionDamage: () => fakeResult({ BASIC: [{ damage: 1, scaling: 1 }], SKILL: [{ damage: 1, scaling: 1 }], ULT: [{ damage: 1, scaling: 1 }], BREAK: [{ damage: 0 }], ELATION_SKILL: [{ damage: 1, scaling: 1 }] }, { ...ZERO_STATS, CD: 1.5 }),
}

/** A plain unit whose Basic, Skill and Ultimate do nothing but be actions of their kind. */
const plainKit = (id: string): Kit => ({
  characterId: id,
  path: 'Elation',
  element: 'Ice',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) },
      skill: { kind: 'skill', canUse: () => true, use: () => battle.performAction(self.key, 'skill', 'skill', () => {}) },
      ultimate: { kind: 'ultimate', canUse: () => true, use: () => battle.performAction(self.key, 'ultimate', 'ultimate', () => {}) },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const member = (key: string, kit: Kit, characterId: string, baseSpd: number, wearer: boolean): MemberSetup => ({
  key,
  kit,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd },
  kernel: { unit: { characterId, lightConeId: wearer ? '22007' : 'x', eidolon: 0, superimposition: 5 }, build: noBuild },
  ...(wearer && { equipment: { lightCone: TomorrowTogether, sets: [] } }),
})

function setup(members: MemberSetup[]) {
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel,
  })
  const step = () => battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
  return { battle, step }
}
const trio = () => setup([member('w', plainKit('w'), 'w', 100, true), member('a', plainKit('a'), 'a', 90, false), member('b', plainKit('b'), 'b', 80, false)])
const held = (battle: Battle, key: string) => battle.timeline.modifiers.get(key, TOMORROW_TOGETHER_MODIFIER)

describe('Tomorrow, Together: the Elation buff after the wearer\'s Ultimate', () => {
  it('reaches every ally, the wearer included, for 1 turn, from the wearer', () => {
    const { battle } = trio()
    battle.member('w').instance.actions.ultimate!.use()
    for (const key of ['w', 'a', 'b']) {
      expect(held(battle, key)).toMatchObject({ source: 'w', turnsLeft: 1 })
    }
  })

  it('comes from the Ultimate only, not from a Basic ATK or a Skill (ByCurrentSkillType Ultra)', () => {
    const { battle } = trio()
    battle.member('w').instance.actions.basic!.use()
    battle.member('w').instance.actions.skill!.use()
    for (const key of ['w', 'a', 'b']) expect(held(battle, key)).toBeUndefined()
  })

  it("comes from the wearer's Ultimate only, not a teammate's", () => {
    const { battle } = trio()
    battle.member('a').instance.actions.ultimate!.use()
    for (const key of ['w', 'a', 'b']) expect(held(battle, key)).toBeUndefined()
  })

  it('skips a downed ally', () => {
    const { battle } = trio()
    ;(battle.party.get('b') as unknown as { downed: boolean }).downed = true
    battle.member('w').instance.actions.ultimate!.use()
    expect(held(battle, 'a')).toBeDefined()
    expect(held(battle, 'b')).toBeUndefined()
  })

  it("lasts until each holder's own next turn ends; another unit's turn does not count it down", () => {
    const { battle, step } = trio()
    battle.member('w').instance.actions.ultimate!.use()
    // SPD 100 / 90 / 80: w acts at 100 AV, a at 111.1, b at 125 (the enemies' turns in between do not count either).
    const turns: string[] = []
    battle.timeline.bus.on('actionUsed', (e) => turns.push(e.actor))
    while (!turns.includes('w')) step()
    expect(held(battle, 'w')).toBeUndefined()
    expect(held(battle, 'a')).toMatchObject({ turnsLeft: 1 })
    expect(held(battle, 'b')).toMatchObject({ turnsLeft: 1 })
    while (!turns.includes('a')) step()
    expect(held(battle, 'a')).toBeUndefined()
    expect(held(battle, 'b')).toMatchObject({ turnsLeft: 1 })
    while (!turns.includes('b')) step()
    expect(held(battle, 'b')).toBeUndefined()
  })

  it('a second Ultimate replaces the buff (ReplaceByCaster): back to 1 turn', () => {
    const { battle, step } = trio()
    battle.member('w').instance.actions.ultimate!.use()
    const turns: string[] = []
    battle.timeline.bus.on('actionUsed', (e) => turns.push(e.actor))
    while (!turns.includes('w')) step()
    battle.member('w').instance.actions.ultimate!.use()
    expect(held(battle, 'a')).toMatchObject({ turnsLeft: 1 })
    expect(battle.timeline.modifiers.on('a').filter((m) => m.id === TOMORROW_TOGETHER_MODIFIER)).toHaveLength(1)
  })

  it("sets Fribbels' elationBuff switch only while the attacker holds the wearer's buff", () => {
    const { battle } = trio()
    const w = battle.member('w').equipmentInstances[0]!
    const a = battle.member('a')
    expect(w.attackerState!('enemy1')).toEqual({ lightConeConditionals: { elationBuff: false } })
    expect(w.teammateState!(a, 'enemy1')).toEqual({ lightConeConditionals: { elationBuff: false } })
    battle.member('w').instance.actions.ultimate!.use()
    expect(w.attackerState!('enemy1')).toEqual({ lightConeConditionals: { elationBuff: true } })
    expect(w.teammateState!(a, 'enemy1')).toEqual({ lightConeConditionals: { elationBuff: true } })
    battle.timeline.modifiers.remove('a', TOMORROW_TOGETHER_MODIFIER)
    expect(w.teammateState!(a, 'enemy1')).toEqual({ lightConeConditionals: { elationBuff: false } })
    expect(w.attackerState!('enemy1')).toEqual({ lightConeConditionals: { elationBuff: true } })
  })
})

describe("on the Elation Trailblazer: her Ultimate's inserted Elation Skill already has the buff", () => {
  it('the target holds it when its inserted Elation Skill starts (OnAfterSkillUse comes before the insert)', () => {
    const { battle } = setup([member('w', TrailblazerElation, '8010', 150, true), member('sparxie', Sparxie, '1501', 100, false)])
    battle.elation.gainPunchline(3)
    battle.party.setEnergy('w', 1000)
    const seen: (string | undefined)[] = []
    battle.timeline.bus.on('elationSkillStarted', (e) => {
      if (e.insertedBy === 'w') seen.push(held(battle, e.member)?.source)
    })
    battle.member('w').instance.actions.ultimate!.use('sparxie')
    expect(seen).toEqual(['w'])
  })
})
