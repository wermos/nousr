import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { ACTION_GAUGE } from '../engine/timeline'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { Element } from '../scenario/types'
import { parseInteractions } from '../stage/interactions'
import type { WarArmor } from '../stage/interactions'
import { loadStage } from '../stage/stage'
import { Battle } from './battle'
import type { AttackSpec, BattleSetup, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'

// War Armor ("Polis Protector", local fork 2026-12-13): decoded for any monster by tools/gamedata/stages/war-armor.mjs, run by
// src/battle/enemyMechanics.ts. Expected values come from the game data (the Furiae Philosopher's PassiveSkillInitiate
// [3, 0.3, 0.1, 0.1, 0.06, 0.3] = MDF_MaxLayer, MDF_CrackedEffect, MDF_DamageResistance, MDF_CrackedDamageAfter, MDF_ModifySP,
// MDF_CrackedDamage; MMonster_Heaven_StoneShieldController / MMonster_Heaven_StoneShield, Monster_W4_Claymore_00_Ability.json).

const ROOT = resolve(import.meta.dirname, '../..')
const STRIKE: EnemyAttack = { id: 'strike', target: 'single', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0 }

/** The Furiae Philosopher's numbers (PF 2028 node 2). */
const ARMOR: WarArmor = {
  kind: 'war-armor', layers: 3, dmgReduction: 0.1, energyRatio: 0.06, energyScaled: true, destroyDelay: 0.3, destroyDamage: 0.3,
  afterDamage: 0.1, element: 'Imaginary', refillUnless: ['Break', 'DisableAction', 'STAT_CTRL'],
}

function profile(id: string, hp: number, spd: number): EnemyProfile {
  return { id, level: 95, atk: 100, spd, hp, toughness: 600, res: 0, controlRes: 0, attacks: [STRIKE], pattern: [STRIKE] }
}
/** An enemy weak to Imaginary (RES 0 to its own hit), 1,000,000 HP unless given, SPD 1 (no turn) unless given. */
const armored = (name: string, over: { hp?: number, spd?: number, armor?: Partial<WarArmor> } = {}): EnemySpec => ({
  profile: profile(name, over.hp ?? 1_000_000, over.spd ?? 1), name, weaknesses: ['Fire', 'Imaginary'], rank: 'minion',
  interactions: [{ ...ARMOR, ...over.armor }],
})

/**
 * A Fire character (Max Energy 100): its Basic is `attacks` Battle.attack calls of `spec` (default one single-target hit of 1,000, no
 * Toughness); its Ultimate (at full Energy) is an AoE that spends it.
 */
const striker = (key: string, o: { calls?: number, spec?: Partial<AttackSpec> } = {}): Kit => ({
  characterId: `striker-${key}`,
  path: 'Hunt',
  element: 'Fire' as Element,
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => {
          for (let i = 0; i < (o.calls ?? 1); i++) battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 0 }], ...o.spec })
        }),
      },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: {
        kind: 'ultimate',
        canUse: () => battle.party.get(self.key).energy >= 100 - 1e-9,
        use: () => battle.performAction(self.key, 'ultimate', 'ultimate', () => {
          battle.party.setEnergy(self.key, 0)
          battle.attack({ attacker: self.key, ability: 'ULT', parts: [{ shape: 'aoe', scaling: 1, hit: 0, toughness: 0 }] })
        }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

/** 1,000 per hit, times the battle's separate multipliers (War Armor's reduction is one). */
const kernel: DamageKernel = {
  actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], ULT: [{ damage: 1000, scaling: 1 }], DOT: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 0 }] }),
}

const memberOf = (key: string, kit: Kit, spd = 100, energyRegen = 0): MemberSetup => ({
  key,
  kit,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 100_000, def: 0, baseSpd: spd, energyRegen },
  kernel: {
    unit: { characterId: kit.characterId, lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
})

function battle(wave: EnemySpec[], members: MemberSetup[], over: Partial<BattleSetup> = {}): Battle {
  return new Battle({
    members,
    policy: [...members.map((m) => ({ unit: m.key, use: 'ultimate' as const, when: [] })), ...members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] }))],
    profile: wave[0]!.profile,
    enemyCount: 1,
    weaknesses: ['Fire'],
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'war-armor', waves: [wave], targeting: 'highest-hp', killEnergy: { value: 10, scaledByErr: true } },
    ...over,
  })
}

interface Mechanics { warArmorOf(e: string): number | undefined, warArmorDestroyed: { enemy: string, by: string, at: number }[] }
const mechanics = (b: Battle) => (b as unknown as { enemyMechanics: Mechanics }).enemyMechanics

interface Snapshot { at: number, layers: Record<string, number | undefined>, energy: Record<string, number>, hp: Record<string, number>, alive: Record<string, boolean> }

/**
 * Runs the battle and returns `after(av)`: the state once everything at `av` has resolved (taken at the next turn's start, or at the
 * end of the run), plus the run's result.
 */
function play(b: Battle, members: string[], enemies: string[]) {
  const snaps: Snapshot[] = []
  const snap = (at: number): Snapshot => ({
    at,
    layers: Object.fromEntries(enemies.map((e) => [e, mechanics(b).warArmorOf(e)])),
    energy: Object.fromEntries(members.map((m) => [m, b.party.get(m).energy])),
    hp: Object.fromEntries(enemies.map((e) => [e, b.enemies.hp(e)])),
    alive: Object.fromEntries(enemies.map((e) => [e, b.enemies.has(e)])),
  })
  b.timeline.bus.on('turnStart', (t) => { snaps.push(snap(t.at)) })
  const result = b.run()
  const last = snap(Infinity)
  return { result, after: (av: number): Snapshot => snaps.find((s) => s.at > av + 1e-6) ?? last }
}

// The hit itself: Max HP x share, fixed DMG (ByBaseDamage; rec-0933 popups exactly 10% / 30% of Max HP; ledger 221).
const selfHit = (maxHp: number, share: number) => maxHp * share

describe('war-armor', () => {
  it('a mode battle event\'s attack (the Concordant Truce): x0.9 while a layer is left, a layer per attack, no Energy to anyone (ledger 221)', () => {
    const b = battle([armored('P')], [memberOf('a', striker('a'))], { cycles: 1 })
    expect(b.stageHitMultiplier('enemy1')).toBeCloseTo(0.9, 12)
    const hp = b.enemies.hp('enemy1')
    // Below one half the chance it was hit: no layer.
    b.stageAttack('pf.concordant_truce', new Map([['enemy1', 0.4]]))
    expect(mechanics(b).warArmorOf('enemy1')).toBe(3)
    for (const left of [2, 1]) {
      b.stageAttack('pf.concordant_truce', new Map([['enemy1', 0.6]]))
      expect(mechanics(b).warArmorOf('enemy1')).toBe(left)
    }
    b.stageAttack('pf.concordant_truce', new Map([['enemy1', 1]]))
    expect(mechanics(b).warArmorOf('enemy1')).toBe(0)
    expect(mechanics(b).warArmorDestroyed).toEqual([expect.objectContaining({ enemy: 'enemy1', by: 'pf.concordant_truce' })])
    // The destroyer's Energy goes to the battle event: no character gains any; the self-hit (30% Max HP, fixed) still lands.
    expect(b.party.get('a').energy).toBe(0)
    expect(hp - b.enemies.hp('enemy1')).toBeCloseTo(selfHit(1_000_000, 0.3), 6)
    expect(b.stageHitMultiplier('enemy1')).toBe(1)
  })

  it('each attack is priced x0.9 while a layer is left (the third too: OnAfterBeingAttacked comes after it), then 1,000', () => {
    const b = battle([armored('P')], [memberOf('a', striker('a'))], { cycles: 4 })
    const dealt: number[] = []
    b.timeline.bus.on('damageDealt', (d) => { if (d.enemy === 'enemy1') dealt.push(d.damage) })
    b.run()
    expect(dealt.map((x) => Math.round(x))).toEqual([900, 900, 900, 1000])
  })

  it('two Technique hits at battle entry (Battle.techniqueAttack) are two attacks: 1 layer is left at the first turn (I1, ledger 178)', () => {
    const base = striker('t')
    const tech: Kit = {
      ...base,
      create: (b, self) => ({
        ...base.create(b, self),
        onBattleStart: ({ techniques }) => {
          if (!techniques) return
          b.insertAtBattleStart(() => {
            for (let i = 0; i < 2; i++) b.techniqueAttack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0, toughness: 0 }] }, 1)
          })
        },
      }),
    }
    const b = battle([armored('P')], [memberOf('t', tech)], { start: { energy: 0, skillPoints: 3, techniques: true } })
    const { after } = play(b, ['t'], ['enemy1'])
    expect(after(-1).layers['enemy1']).toBe(1)
    expect(after(-1).hp['enemy1']).toBeCloseTo(1_000_000 - 1_800, 6)
  })

  it('layers 3 -> 2 -> 1 -> 0: the third attack destroys it; the destroyer gets 6% of 100 Max Energy; it takes 30% of its Max HP', () => {
    const b = battle([armored('P')], [memberOf('a', striker('a'))])
    const { after } = play(b, ['a'], ['enemy1'])
    expect(after(0).layers['enemy1']).toBe(3)
    expect(after(100).layers['enemy1']).toBe(2)
    expect(after(200).layers['enemy1']).toBe(1)
    expect(after(200).energy['a']).toBe(0)
    expect(after(300).layers['enemy1']).toBe(0)
    expect(mechanics(b).warArmorDestroyed).toEqual([{ enemy: 'enemy1', by: 'a', at: 300 }])
    // 0.06 x 100 = 6 Energy (ERR 0).
    expect(after(300).energy['a']).toBeCloseTo(6, 9)
    // 1,000,000 - 3 x 900 - 0.3 x 1,000,000 (fixed DMG: no DEF, RES or reduction).
    expect(after(300).hp['enemy1']).toBeCloseTo(1_000_000 - 2_700 - selfHit(1_000_000, 0.3), 6)
  })

  it('F11: the Energy is scaled by the destroyer\'s Energy Regeneration Rate (AddMaxSPRatio, not FixedAddMaxSPRatio): 6 x 1.2 = 7.2', () => {
    const { after } = play(battle([armored('P')], [memberOf('a', striker('a'), 100, 0.2)]), ['a'], ['enemy1'])
    expect(after(300).energy['a']).toBeCloseTo(7.2, 9)
  })

  it('a fixed-Energy armor (energy_scaled false) ignores ERR: 6', () => {
    const { after } = play(battle([armored('P', { armor: { energyScaled: false } })], [memberOf('a', striker('a'), 100, 0.2)]), ['a'], ['enemy1'])
    expect(after(300).energy['a']).toBeCloseTo(6, 9)
  })

  it('with no layer left, each attack also deals it 10% of its Max HP (100,000 here, fixed DMG); it is destroyed only once', () => {
    const b = battle([armored('P')], [memberOf('a', striker('a'))], { cycles: 5 })
    const { after } = play(b, ['a'], ['enemy1'])
    expect(after(300).hp['enemy1']! - after(400).hp['enemy1']!).toBeCloseTo(1000 + selfHit(1_000_000, 0.1), 6)
    expect(mechanics(b).warArmorDestroyed).toHaveLength(1)
    expect(after(500).energy['a']).toBeCloseTo(6, 9)
  })

  it('the destroying attack delays it by 30% of a full gauge (ModifyActionDelay AddNormalizedValue 0.3)', () => {
    const b = battle([armored('P', { spd: 50 })], [memberOf('a', striker('a'), 400)], { cycles: 1 })
    const delays: number[] = []
    b.timeline.bus.on('gaugeChanged', (g) => { if (g.unit === 'enemy1' && g.cause === 'delay') delays.push(g.after - g.before) })
    b.run()
    expect(mechanics(b).warArmorDestroyed).toEqual([{ enemy: 'enemy1', by: 'a', at: 75 }])
    expect(delays).toEqual([0.3 * ACTION_GAUGE])
  })

  it('counts once per game attack: an action of three Battle.attack calls on it takes one layer', () => {
    const { after } = play(battle([armored('P')], [memberOf('a', striker('a', { calls: 3 }))]), ['a'], ['enemy1'])
    expect(after(100).layers['enemy1']).toBe(2)
  })

  it('F15: an attack that hit it with a chance below one half takes no layer; one half does', () => {
    const below = play(battle([armored('P')], [memberOf('a', striker('a', { spec: { chance: 0.49 } }))]), ['a'], ['enemy1'])
    expect(below.after(100).layers['enemy1']).toBe(3)
    const half = play(battle([armored('P')], [memberOf('a', striker('a', { spec: { chance: 0.5 } }))]), ['a'], ['enemy1'])
    expect(half.after(100).layers['enemy1']).toBe(2)
  })

  it('a DoT tick is not an attack: no layer', () => {
    const { after } = play(battle([armored('P')], [memberOf('a', striker('a', { spec: { ability: 'DOT' } }))]), ['a'], ['enemy1'])
    expect(after(300).layers['enemy1']).toBe(3)
  })

  it('F5: the Energy comes after the attack and before the Ultimate window after it: at 94 Energy the third Basic lets the Ultimate fire at once', () => {
    const b = battle([armored('P')], [memberOf('a', striker('a'))], { start: { energy: 0.94, skillPoints: 3, techniques: false } })
    const { result } = play(b, ['a'], ['enemy1'])
    expect(result.actions.filter((x) => x.actor === 'a').map((x) => `${x.kind}@${x.at}`)).toEqual(['basic@100', 'basic@200', 'basic@300', 'ultimate@300'])
  })

  it('WA-D: an attack that takes its last layer AND its last HP still gives the attacker the Energy (KeepOnDeathrattle; ModifySPNew not alive-gated)', () => {
    // 2,500 HP: 900 + 900 leave 700; the third Basic (layer 1) kills it. 6 (War Armor) + 10 (kill, ERR 0).
    const b = battle([armored('P', { hp: 2_500 })], [memberOf('a', striker('a'))])
    const { after } = play(b, ['a'], ['enemy1'])
    expect(after(300).alive['enemy1']).toBe(false)
    expect(mechanics(b).warArmorDestroyed).toEqual([{ enemy: 'enemy1', by: 'a', at: 300 }])
    expect(after(300).energy['a']).toBeCloseTo(16, 9)
  })

  it('WA-D: a holder killed with two layers left gives no War Armor Energy (only the kill Energy)', () => {
    // 1,500 HP: 900, then the second Basic (layer 2 -> 1) kills it.
    const b = battle([armored('P', { hp: 1_500 })], [memberOf('a', striker('a'))])
    const { after } = play(b, ['a'], ['enemy1'])
    expect(after(200).alive['enemy1']).toBe(false)
    expect(mechanics(b).warArmorDestroyed).toEqual([])
    expect(after(200).energy['a']).toBeCloseTo(10, 9)
  })

  it('the Energy goes to the attacker that destroyed it, not to the one that took the first layers', () => {
    const b = battle([armored('P')], [memberOf('a', striker('a'), 100), memberOf('b', striker('b'), 99)])
    const { after } = play(b, ['a', 'b'], ['enemy1'])
    // a at 100, b at 101.0, a at 200: a destroys it.
    expect(mechanics(b).warArmorDestroyed.map((x) => x.by)).toEqual(['a'])
    expect(after(200).energy['a']).toBeCloseTo(6, 9)
    expect(after(200).energy['b']).toBe(0)
  })

  it('its own hit has no killer: a kill by it gives no kill Energy (6 from the armor only), and it is defeated', () => {
    // 3,000 HP: 3 x 900 leaves 300; its own hit 0.3 x 3,000 x 0.45 = 405 defeats it.
    const b = battle([armored('P', { hp: 3_000 }), armored('Q')], [memberOf('a', striker('a'))], { policy: [{ unit: 'a', use: 'basic', when: [], enemyTarget: 'enemy1' }] })
    const { after } = play(b, ['a'], ['enemy1'])
    expect(after(200).alive['enemy1']).toBe(true)
    expect(after(300).alive['enemy1']).toBe(false)
    expect(after(300).energy['a']).toBeCloseTo(6, 9)
  })

  it('refills at the end of its own turn when it acted: 2 layers left -> 3 after its turn', () => {
    // It acts at 10,000 / 60 = 166.7 AV, between the attacks at 100 and 200.
    const { after } = play(battle([armored('P', { spd: 60 })], [memberOf('a', striker('a'))]), ['a'], ['enemy1'])
    expect(after(100).layers['enemy1']).toBe(2)
    expect(after(10_000 / 60).layers['enemy1']).toBe(3)
    expect(after(200).layers['enemy1']).toBe(2)
  })

  it('refills from 0 after it was destroyed, at the end of its turn (delayed by the destroy)', () => {
    // SPD 200 ally: 50, 100, 150 (destroys it), 200. Its turn: 166.7 + 3,000 / 60 = 216.7.
    const { after } = play(battle([armored('P', { spd: 60 })], [memberOf('a', striker('a'), 200)]), ['a'], ['enemy1'])
    expect(after(150).layers['enemy1']).toBe(0)
    expect(after(200).layers['enemy1']).toBe(0)
    expect(after(10_000 / 60 + 50).layers['enemy1']).toBe(3)
  })

  it('no refill at the end of a turn it did not act in (Frozen: the controller\'s STAT_CTRL guard)', () => {
    const b = battle([armored('P', { spd: 60 })], [memberOf('a', striker('a'))])
    b.timeline.bus.on('turnStart', (t) => { if (t.unit === 'a' && t.index === 1) b.enemies.freeze('enemy1') })
    const { after } = play(b, ['a'], ['enemy1'])
    expect(after(100).layers['enemy1']).toBe(2)
    expect(after(10_000 / 60).layers['enemy1']).toBe(2)
  })

  it('two holders keep their own layers; an AoE Ultimate takes one from each', () => {
    const b = battle([armored('P'), armored('Q')], [memberOf('a', striker('a'))], { start: { energy: 1, skillPoints: 3, techniques: false } })
    const { after } = play(b, ['a'], ['enemy1', 'enemy2'])
    // The Ultimate at battle start hits both, then the Basic at 100 hits the primary.
    expect(Object.values(after(100).layers).sort()).toEqual([1, 2])
  })
})

describe('war-armor in the stage file', () => {
  it('parses; an unknown refill flag or a non-element is a file problem', () => {
    const problems: string[] = []
    const out = parseInteractions('p', 'enemies.p', [{
      kind: 'war-armor', layers: 3, dmg_reduction: 0.1, energy_ratio: 0.06, energy_scaled: true, destroy_delay: 0.3, destroy_damage: 0.3,
      after_damage: 0.1, element: 'imaginary', refill_unless: ['Break', 'DisableAction', 'STAT_CTRL'],
    }], problems, [], [])
    expect(problems).toEqual([])
    expect(out).toEqual([ARMOR])
    const bad: string[] = []
    parseInteractions('p', 'enemies.p', [{ kind: 'war-armor', layers: 3, dmg_reduction: 0.1, energy_ratio: 0.06, destroy_delay: 0.3, destroy_damage: 0.3, after_damage: 0.1, element: 'void', refill_unless: ['Sleep'] }], bad, [], [])
    expect(bad).toHaveLength(2)
  })

  it('PF 2028 node 2: the Furiae Philosopher has the War Armor of its PassiveSkillInitiate [3, 0.3, 0.1, 0.1, 0.06, 0.3]', () => {
    const s = loadStage('pf-2028-4-node2')
    expect(s.enemies['furiae-philosopher-4012020']!.interactions).toContainEqual(expect.objectContaining({
      kind: 'war-armor', layers: 3, dmgReduction: 0.1, energyRatio: 0.06, energyScaled: true, destroyDelay: 0.3, destroyDamage: 0.3, afterDamage: 0.1, element: 'Imaginary',
    }))
  })

  it('PF 2028 node 1 and MoC 1037 node 2: the Furiae Warrior the same; the Praetor and the Savage God their own; the Savage God\'s variants run (stack-shield)', () => {
    expect(loadStage('pf-2028-4-node1').enemies['furiae-warrior-4012010']!.interactions).toContainEqual(expect.objectContaining({ kind: 'war-armor', layers: 3, energyRatio: 0.06 }))
    const moc = loadStage('moc-1037-12-node2')
    // Praetor PassiveSkillInitiate [6, 0.2, 0.1, 0.03, 0.15, 0.15]; Savage God PassiveSkill01 [7, 0.1, 0.1, 0.15, 0.1, 0.01] (other hashes).
    expect(moc.enemies['furiae-praetor-4013010']!.interactions).toContainEqual(expect.objectContaining({ kind: 'war-armor', layers: 6, destroyDelay: 0.2, dmgReduction: 0.1, afterDamage: 0.03, energyRatio: 0.15, destroyDamage: 0.15 }))
    expect(moc.enemies['savage-god-mad-king-incarnation-of-strife-4014012']!.interactions).toContainEqual(expect.objectContaining({ kind: 'war-armor', layers: 7, energyRatio: 0.15, destroyDamage: 0.1, afterDamage: 0.01 }))
    // Its variants (Titanic Corpus, EnhanceShield) run as the hand-read stack-shield, which covers the decoder's note (src/battle/stackShield.ts).
    expect(moc.unmodelled.some((u) => /War Armor variants not run/.test(u))).toBe(false)
    expect(moc.enemies['savage-god-mad-king-incarnation-of-strife-4014012']!.interactions).toContainEqual(expect.objectContaining({ kind: 'stack-shield' }))
  })
})

// The decoder on the real monster configs. Skipped without the datamine copy (.gamedata-stages, tools/gamedata/fetch.mjs --needs).
describe.skipIf(!existsSync(resolve(ROOT, '.gamedata-stages/SOURCE.txt')))('war-armor.mjs on the datamine', () => {
  it('decodes the Furiae Philosopher from its own PassiveSkillInitiate params through the controller\'s hashes', async () => {
    const data = await import(pathToFileURL(resolve(ROOT, 'tools/gamedata/stages/data.mjs')).href)
    const { decodeWarArmor } = await import(pathToFileURL(resolve(ROOT, 'tools/gamedata/stages/war-armor.mjs')).href)
    const d = data.loadData()
    const e = data.enemyStats(d, 4012020, { eliteGroup: 57, hardLevelGroup: 1, level: 85 })
    const out = decodeWarArmor({ e, skills: data.enemySkills(d, e.monster) }).map(({ source, ...x }: Record<string, unknown>) => x)
    expect(out).toEqual([{
      kind: 'war-armor', layers: 3, dmg_reduction: 0.1, energy_ratio: 0.06, energy_scaled: true, destroy_delay: 0.3, destroy_damage: 0.3,
      after_damage: 0.1, element: 'imaginary', refill_unless: ['Break', 'DisableAction', 'STAT_CTRL'],
    }])
  }, 60_000)
})
