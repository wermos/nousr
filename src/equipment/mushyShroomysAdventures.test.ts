import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { lightConeWithoutBehaviour } from './equipment'
import { MUSHY_DEBUFF, MushyShroomysAdventures } from './mushyShroomysAdventures'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

function makeKernel(requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], ELATION_SKILL: [{ damage: 100, scaling: 1 }] })
    },
  }
}

/** An Elation character: Basic ATK, and an Elation Skill (100% AoE). */
const elationKit: Kit = {
  characterId: 'k',
  path: 'Elation',
  element: 'Fire',
  maxEnergy: 0,
  create: (battle, self) => {
    battle.elation.registerElationSkill(self.key, {
      use: () => battle.attack({ attacker: self.key, ability: 'ELATION_SKILL', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] }),
    })
    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
        },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

const member = (key: string, wears: boolean): MemberSetup => ({
  key,
  kit: elationKit,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: 'k', lightConeId: wears ? '21064' : 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
  equipment: { lightCone: wears ? MushyShroomysAdventures : lightConeWithoutBehaviour({ id: 'x', name: 'x', reason: 'test' }), sets: [] },
})

function setup(enemies = 3) {
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members: [member('w', true), member('m', false)],
    policy: [{ unit: 'w', use: 'basic', when: [] }, { unit: 'm', use: 'basic', when: [] }],
    profile,
    enemyCount: enemies,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(requests),
  })
  const step = () => battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
  return { battle, requests, step }
}

const lc = (r: DamageRequest, wearerAsTeammate: boolean) =>
  wearerAsTeammate ? r.teammates.find((t) => t.lightConeId === '21064')!.lightConeConditionals : r.attacker.lightConeConditionals

describe("Mushy Shroomy's Adventures", () => {
  it('off until the wearer uses an Elation Skill; then on every enemy, for the wearer and for teammates, from that skill on', () => {
    const { battle, requests, step } = setup()
    battle.member('w').instance.actions.basic!.use()
    expect(lc(requests.at(-1)!, false)).toEqual({ elationVulnerability: false })
    battle.member('m').instance.actions.basic!.use()
    expect(lc(requests.at(-1)!, true)).toEqual({ elationVulnerability: false })

    battle.elation.gainPunchline(1)
    battle.elation.grantAhaExtraTurn({ fixedPunchline: 10, source: 'test' })
    const used: Array<{ actor: string, debuffed: string[] }> = []
    battle.timeline.bus.on('actionUsed', (a) => used.push({ actor: a.actor, debuffed: a.debuffed }))
    step()
    for (const enemy of battle.enemies.ids) expect(battle.timeline.modifiers.get(enemy, `${MUSHY_DEBUFF}:w`)?.debuff).toBe(true)
    // Applied as the wearer's skill begins: the wearer's own Elation Skill is already priced with it, and counts it as inflicted.
    const wearerSkill = requests.find((r) => r.attacker.lightConeId === '21064' && r.attacker.lightConeConditionals?.elationVulnerability === true)
    expect(wearerSkill).toBeDefined()
    expect(used[0]).toEqual({ actor: 'w', debuffed: battle.enemies.ids })
    expect(used[1]!.debuffed).toEqual([])
    battle.member('m').instance.actions.basic!.use()
    expect(lc(requests.at(-1)!, true)).toEqual({ elationVulnerability: true })
  })

  it("lasts 2 of each enemy's own turns", () => {
    const { battle, step } = setup(1)
    battle.elation.gainPunchline(1)
    battle.elation.grantAhaExtraTurn({ fixedPunchline: 10, source: 'test' })
    step()
    const enemy = battle.enemies.ids[0]!
    const id = `${MUSHY_DEBUFF}:w`
    const turn = (index: number): TurnInfo => ({ unit: enemy, serial: 100 + index, index, at: 0, cycle: 1 })
    battle.timeline.modifiers.tick(turn(1), 'turnEnd')
    expect(battle.timeline.modifiers.has(enemy, id)).toBe(true)
    battle.timeline.modifiers.tick(turn(2), 'turnEnd')
    expect(battle.timeline.modifiers.has(enemy, id)).toBe(false)
  })

  it("a teammate's Elation Skill does not apply it", () => {
    const { battle, step } = setup(1)
    const original = battle.member('w')
    // Only m participates: w is downed.
    battle.party.takeDamage(original.key, 2e9, battle.enemies.ids[0]!)
    battle.elation.gainPunchline(1)
    battle.elation.grantAhaExtraTurn({ fixedPunchline: 10, source: 'test' })
    step()
    expect(battle.timeline.modifiers.has(battle.enemies.ids[0]!, `${MUSHY_DEBUFF}:w`)).toBe(false)
  })
})
