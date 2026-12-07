import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { Bronya } from '../kits/bronya'
import { DanHengPT } from '../kits/danHengPT'
import type { Kit } from '../kits/kit'
import { Pearl } from '../kits/pearl'
import { RobinSummeretto } from '../kits/robinSummeretto'
import { Sparkle } from '../kits/sparkle'
import { Sunday } from '../kits/sunday'
import { TrailblazerElation } from '../kits/trailblazerElation'
import type { RunWarning } from '../run/warnings'
import { ELATION_BRIMMING_MODIFIER, ElationBrimmingWithBlessings } from './elationBrimmingWithBlessings'

/**
 * Elation Brimming With Blessings on any wearer (review EMC-R1, 2026-12-07): every registered kit whose Skill or Ultimate is aimed at one
 * ally declares its target (`Battle.targetAlly`), so the light cone's Elation buff reaches that ally whoever wears it; and a Skill or
 * Ultimate that neither attacked nor declared a target is reported once.
 */

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const kernel: DamageKernel = {
  actionDamage: () => fakeResult({ BASIC: [{ damage: 1, scaling: 1 }], SKILL: [{ damage: 1, scaling: 1 }], ULT: [{ damage: 1, scaling: 1 }], BREAK: [{ damage: 0 }], ELATION_SKILL: [{ damage: 1, scaling: 1 }] }, { ...ZERO_STATS, CD: 1.5 }),
}

const wearer = (kit: Kit, characterId: string): MemberSetup => ({
  key: 'w',
  kit,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: 100, critDmg: 1.5 },
  kernel: { unit: { characterId, lightConeId: '24006', eidolon: 0, superimposition: 5 }, build: noBuild },
  equipment: { lightCone: ElationBrimmingWithBlessings, sets: [] },
})

const plainAlly = (key: string): MemberSetup => ({
  key,
  kit: {
    characterId: 'ally',
    path: 'Destruction',
    element: 'Ice',
    maxEnergy: 100,
    create: (battle, self) => ({
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) },
        skill: { kind: 'skill', canUse: () => true, use: () => battle.performAction(self.key, 'buff', 'skill', () => {}) },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }),
  },
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: 90 },
  kernel: { unit: { characterId: key, lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

function setup(members: MemberSetup[]) {
  return new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel,
  })
}
const warnings = (battle: Battle): RunWarning[] => [...(battle as unknown as { kitWarnings: Map<string, RunWarning> }).kitWarnings.values()]

describe('the registered kits with a Skill or Ultimate on one ally declare their target', () => {
  const cases: [string, Kit, string, 'skill' | 'ultimate'][] = [
    ['Trailblazer (Elation) Ultimate', TrailblazerElation, '8010', 'ultimate'],
    ['Pearl Ultimate', Pearl, '1503', 'ultimate'],
    ['Sparkle Skill', Sparkle, '1306', 'skill'],
    ['Sunday Skill', Sunday, '1313', 'skill'],
    ['Sunday Ultimate', Sunday, '1313', 'ultimate'],
    ['Bronya Skill', Bronya, '1101', 'skill'],
    ['Dan Heng • Permansor Terrae Skill', DanHengPT, '1414', 'skill'],
    ['Robin • Summeretto Ultimate', RobinSummeretto, '1512', 'ultimate'],
  ]
  it.each(cases)('%s: the target gets the Elation buff for 2 turns; no warning', (_name, kit, id, action) => {
    const battle = setup([wearer(kit, id), plainAlly('a')])
    battle.party.setEnergy('w', 1000)
    const targeted: string[] = []
    battle.timeline.bus.on('allyTargeted', (e) => targeted.push(`${e.actor}->${e.target}`))
    battle.member('w').instance.actions[action]!.use('a')
    expect(targeted).toEqual(['w->a'])
    expect(battle.timeline.modifiers.get('a', ELATION_BRIMMING_MODIFIER)?.turnsLeft).toBe(2)
    expect(warnings(battle).filter((w) => w.message.startsWith('Elation Brimming'))).toEqual([])
  })
})

describe('a Skill or Ultimate that neither attacked nor declared a target', () => {
  it('is reported once, as info, naming the wearer; an attacking Skill is not', () => {
    const battle = setup([wearer(plainAlly('x').kit, 'x'), plainAlly('a')])
    battle.member('w').instance.actions.basic!.use()
    expect(warnings(battle)).toEqual([])
    battle.member('w').instance.actions.skill!.use()
    battle.member('w').instance.actions.skill!.use()
    const found = warnings(battle).filter((w) => w.message.startsWith('Elation Brimming'))
    expect(found).toEqual([expect.objectContaining({ severity: 'info', code: 'elation-not-modelled', member: 'w' })])
    const emc = setup([wearer(TrailblazerElation, '8010'), plainAlly('a')])
    emc.member('w').instance.actions.skill!.use()
    expect(warnings(emc)).toEqual([])
  })
})
