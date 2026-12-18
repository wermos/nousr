import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { parseStage } from '../stage/stage'
import { Battle } from './battle'
import type { MemberSetup } from './battle'
import type { EnemySpec } from './enemies'

// Enemy timing from the datamine (audit 2026-12): MonsterTemplateConfig InitialDelayRatio (B7: its first turn after that many full
// action gauges) and MonsterSkillConfig DelayRatio (B8: after that skill as its turn's action, its next turn after that many).

const WAIT: EnemyAttack = { id: 'wait', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'enhance' }
const SLOW: EnemyAttack = { ...WAIT, id: 'slow', delayRatio: 2 }
const profile = (id: string, hp: number, pattern: EnemyAttack[] = [WAIT]): EnemyProfile =>
  ({ id, level: 95, atk: 100, spd: 100, hp, toughness: 600, res: 0, controlRes: 0, attacks: [WAIT, SLOW], pattern })
const enemy = (name: string, over: Partial<EnemySpec> = {}, pattern?: EnemyAttack[]): EnemySpec =>
  ({ profile: profile(name, 1e9, pattern), name, weaknesses: ['Fire'], rank: 'minion', ...over })

/** Basic: 1,000 damage to the primary (SPD 100: AV 100, 200, ...). */
const striker: Kit = {
  characterId: 'striker', path: 'Hunt', element: 'Fire', maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => { battle.gainSkillPoints(1); battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }) }) },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}
const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] }) }
const member: MemberSetup = {
  key: 'a', kit: striker, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 1e9, def: 0, baseSpd: 100 },
  kernel: { unit: { characterId: 'striker', lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} } },
}
/** The AV of every turn of each enemy unit, over `cycles`. */
function turns(waves: EnemySpec[][], cycles = 3): Record<string, number[]> {
  const b = new Battle({
    members: [member], policy: [{ unit: 'a', use: 'basic', when: [] }], profile: waves[0]![0]!.profile, enemyCount: 1, weaknesses: ['Fire'], cycles,
    start: { energy: 0, skillPoints: 3, techniques: false }, kernel, stage: { id: 't', waves, targeting: 'highest-hp' },
  })
  const out: Record<string, number[]> = {}
  b.timeline.bus.on('turnStart', ({ unit, at }) => { if (unit.startsWith('enemy')) (out[unit] ??= []).push(+at.toFixed(3)) })
  b.run()
  return out
}

describe('InitialDelayRatio (B7)', () => {
  it('its first turn comes after initialDelay x a full gauge; 0 acts at once; left out, a full gauge', () => {
    const t = turns([[enemy('half', { initialDelay: 0.5 }), enemy('now', { initialDelay: 0 }), enemy('plain')]], 1)
    expect(t.enemy1!.slice(0, 2)).toEqual([50, 150])
    expect(t.enemy2![0]).toBe(0)
    expect(t.enemy3![0]).toBe(100)
  })

  it('a MoC wave change resets every gauge, then the new wave\'s enemies keep their own first-turn delay', () => {
    // Wave 1: one enemy of 1,000 HP (dies to the Basic at AV 100); wave 2 appears then, its enemy at 0.25 of a gauge.
    const first: EnemySpec = { ...enemy('first'), profile: profile('first', 1000) }
    const t = turns([[first], [enemy('quick', { initialDelay: 0.25 })]], 1)
    expect(t.enemy2![0]).toBe(125)
  })

  it('the stage file\'s initial_delay_ratio is read (1 is the default and not kept)', () => {
    const attack = { id: 'call', target: 'single', multiplier: 1, energy: 0 }
    const base = { name: 'M', rank: 'MinionLv2', level: 95, hp: 100, atk: 100, def: 1150, spd: 100, toughness: 90, weaknesses: ['fire'], res: 0.2, attacks: [attack], pattern: ['call'], mechanics: [] }
    const stage = parseStage({
      format: 'nousr-stage', version: 1, id: 't', mode: 'moc', name: 't', level: 95, waves: [{ enemies: ['a', 'b'] }],
      enemies: { a: { ...base, initial_delay_ratio: 0.5, attacks: [{ ...attack, delay_ratio: 1.5 }] }, b: { ...base, initial_delay_ratio: 1 } },
    })
    expect(stage.enemies.a!.initialDelay).toBe(0.5)
    expect(stage.enemies.a!.profile.attacks[0]!.delayRatio).toBe(1.5)
    expect(stage.enemies.b!.initialDelay).toBeUndefined()
    expect(stage.unmodelled.join(' ')).not.toMatch(/not read/)
  })
})

describe('skill DelayRatio (B8)', () => {
  it('after an action with delayRatio 2 its next turn comes two full gauges later', () => {
    const t = turns([[enemy('slowpoke', {}, [SLOW, WAIT])]], 6)
    // SPD 100: turn at 100 (slow -> next after 200 AV), 300 (wait -> next after 100), 400 (slow), 600.
    expect(t.enemy1!.slice(0, 4)).toEqual([100, 300, 400, 600])
  })

  // Local fork 2026-12-18 (framework job as-n3-followups; supersedes "only the natural action of the turn counts"): recording rec-0023,
  // the Silver Knight's [Skill11 1.5 + Skill14 1.6] turn -> its next turn 1.6 gauges later, [Skill02 1.0 + Skill05 1.25] -> 1.25.
  it('an extra action in the same turn sets it in turn: the last action of the turn decides', () => {
    const t = turns([[enemy('hasty', { extraTurns: { wait: 1 } }, [WAIT, SLOW])]], 5)
    // AV 100: wait (1), then slow (2) as an extra action -> next turn at 300; again at 500.
    expect(t.enemy1!.slice(0, 3)).toEqual([100, 300, 500])
  })

  it('the Silver Knight\'s turns: 1.5 then 1.6 -> 1.6 gauges; an extra action with no ratio (1) undoes an earlier 2', () => {
    const a: EnemyAttack = { ...WAIT, id: 'skill11', delayRatio: 1.5 }
    const b: EnemyAttack = { ...WAIT, id: 'skill14', delayRatio: 1.6 }
    const knight = turns([[enemy('knight', { extraTurns: { skill11: 1 } }, [a, b])]], 5)
    expect(knight.enemy1!.slice(0, 3)).toEqual([100, 260, 420])
    const undo = turns([[enemy('undo', { extraTurns: { slow: 1 } }, [SLOW, WAIT])]], 4)
    expect(undo.enemy1!.slice(0, 3)).toEqual([100, 200, 300])
  })

  it('a OneMorePerTurn holder\'s extra action sets it too (relative to the first action\'s ratio)', () => {
    const a: EnemyAttack = { ...WAIT, id: 'skill02' }
    const b: EnemyAttack = { ...WAIT, id: 'skill05', delayRatio: 1.25 }
    const t = turns([[enemy('holder', { oneMorePerTurn: { extra: 1 } }, [a, b])]], 5)
    expect(t.enemy1!.slice(0, 3)).toEqual([100, 225, 350])
  })
})
