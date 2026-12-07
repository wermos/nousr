import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { SkillSummons } from '../stage/interactions'
import { parseStage } from '../stage/stage'
import { Battle } from './battle'
import type { MemberSetup } from './battle'
import type { EnemySpec } from './enemies'
// @ts-expect-error: a plain .mjs generator module (no types)
import { guardName } from '../../tools/gamedata/stages/summons.mjs'

// Summons made by a skill (src/stage/interactions.ts `skill-summons`, decoded for any monster by tools/gamedata/stages/summons.mjs;
// datamine audit 2026-12 B1: the Noontide Gryphon's Heralding the Dawn deals damage AND summons four Meteoric Eagles).

const CALL: EnemyAttack = { id: 'call', target: 'single', multiplier: 1, adjacentMultiplier: 0, hits: 1, energy: 0 }
const PECK: EnemyAttack = { id: 'peck', target: 'single', multiplier: 1, adjacentMultiplier: 0, hits: 1, energy: 0 }

const profile = (id: string, hp: number, over: Partial<EnemyProfile> = {}): EnemyProfile =>
  ({ id, level: 95, atk: 100, spd: 100, hp, toughness: 600, res: 0, controlRes: 0, attacks: [CALL, PECK], pattern: [CALL], ...over })

/** A Basic that deals nothing (SPD 100). */
const idle: Kit = {
  characterId: 'idle',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.gainSkillPoints(1)) },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}
const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 0 }] }) }
const member: MemberSetup = {
  key: 'a', kit: idle, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 1e9, def: 0, baseSpd: 100 },
  kernel: { unit: { characterId: 'idle', lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} } },
}
const eagle: EnemySpec = { profile: profile('eagle', 1000, { attacks: [PECK], pattern: [PECK] }), name: 'eagle', weaknesses: ['Fire'], rank: 'minion' }
const summons = (over: Partial<SkillSummons> = {}): SkillSummons =>
  ({ kind: 'skill-summons', skill: 'call', summons: [{ key: 'eagle', delay: 0.5 }, { key: 'eagle', delay: 1.5 }], replace: true, ...over })
const gryphon = (def: SkillSummons, pattern: EnemyAttack[] = [CALL]): EnemySpec => ({
  profile: profile('gryphon', 1e9, { pattern }), name: 'gryphon', weaknesses: ['Fire'], rank: 'boss', interactions: [def], summons: [{ spec: eagle, count: 1 }],
})
const battle = (boss: EnemySpec, cycles = 1) => new Battle({
  members: [member], policy: [{ unit: 'a', use: 'basic', when: [] }], profile: boss.profile, enemyCount: 1, weaknesses: ['Fire'], cycles,
  start: { energy: 0, skillPoints: 3, techniques: false }, kernel, stage: { id: 'skill-summons', waves: [[boss]], targeting: 'highest-hp' },
})

describe('skill-summons', () => {
  it('the attack summons the list, each first turn after delay x a full gauge, and still deals its damage', () => {
    const b = battle(gryphon(summons()))
    const gauges: Record<string, number> = {}
    let attacked = 0
    b.timeline.bus.on('enemyAttack', ({ attack }) => { if (attack === 'call') attacked++ })
    b.timeline.bus.on('turnEnd', ({ unit }) => {
      if (unit !== 'enemy1' || Object.keys(gauges).length > 0) return
      for (const id of b.enemies.ids) if (id !== 'enemy1') gauges[id] = b.timeline.gauge(id)
    })
    b.run()
    expect(attacked).toBeGreaterThan(0)
    // SPD 100: a full gauge is 10,000; 0.5 -> 5,000, 1.5 -> 15,000.
    expect(Object.values(gauges)).toEqual([5_000, 15_000])
    expect(b.enemies.summonerOf('enemy2')).toBe('enemy1')
  })

  it('with replace the eagles of the previous use leave (forced) before the new ones come', () => {
    const b = battle(gryphon(summons()), 2)
    const defeated: { enemy: string, forced: boolean }[] = []
    b.timeline.bus.on('enemyDefeated', (d) => defeated.push({ enemy: d.enemy, forced: d.forced === true }))
    b.run()
    expect(defeated.slice(0, 2)).toEqual([{ enemy: 'enemy2', forced: true }, { enemy: 'enemy3', forced: true }])
    expect(b.enemies.ids).toContain('enemy4')
  })

  it('without replace they add up (the field holds at most 5); another attack summons nothing', () => {
    const b = battle(gryphon(summons({ replace: false })), 3)
    b.run()
    expect(b.enemies.ids).toHaveLength(5)
    const quiet = battle(gryphon(summons({ skill: 'other' })), 2)
    quiet.run()
    expect(quiet.enemies.ids).toEqual(['enemy1'])
  })

  it('fieldBelow: only while fewer than N enemies stand (a "fewer than N units" guard below the field cap: review SU-1)', () => {
    const at = (fieldBelow: number | undefined) => {
      const b = battle(gryphon(summons({ replace: false, ...(fieldBelow !== undefined && { fieldBelow }) })), 3)
      b.run()
      return b.enemies.ids.length
    }
    // Two eagles a use, three uses: 5 (the cap) without the guard; with fewer than 2: the first use only (1 + 2 = 3); fewer than 4: two uses.
    expect([at(undefined), at(2), at(4)]).toEqual([5, 3, 5])
    const g = (n: number) => guardName({ $type: 'RPG.GameCore.ByCompareCharacterNumber', TargetType: { Alias: 'AllTeamMember' }, CompareType: 'Less', CompareNumber: { IsDynamic: false, FixedValue: { Value: n } } })
    // The generator: N >= 5 is the engine's own cap; N < 5 a real condition (field_below N).
    expect([g(5), g(6), g(4), g(3)]).toEqual(['field-cap', 'field-cap', 'field-below:4', 'field-below:3'])
  })

  it('a stage file with skill-summons does not warn that the summons never appear', () => {
    const attack = { id: 'call', target: 'single', multiplier: 1, energy: 0 }
    const stage = parseStage({
      format: 'nousr-stage', version: 1, id: 't', mode: 'moc', name: 't', level: 95,
      waves: [{ enemies: ['gryphon'] }],
      enemies: {
        gryphon: { name: 'Gryphon', rank: 'Elite', level: 95, hp: 1000, atk: 100, def: 1000, spd: 100, toughness: 300, weaknesses: ['fire'], res: 0.2, attacks: [attack], pattern: ['call'], mechanics: [], summons: ['eagle'],
          interactions: [{ kind: 'skill-summons', skill: 'call', summons: [{ key: 'eagle', delay: 0.5 }], replace: true }] },
        eagle: { name: 'Eagle', rank: 'MinionLv2', level: 95, hp: 100, atk: 100, def: 1000, spd: 100, toughness: 90, weaknesses: ['fire'], res: 0.2, attacks: [attack], pattern: ['call'], mechanics: [] },
      },
    })
    expect(stage.unmodelled.join(' ')).not.toMatch(/never appear/)
    expect(stage.enemies.gryphon!.interactions).toEqual([{ kind: 'skill-summons', skill: 'call', summons: [{ key: 'eagle', delay: 0.5 }], replace: true }])
  })
})
