import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { Element } from '../scenario/types'
import type { StackShield, WarArmor } from '../stage/interactions'
import { loadStage } from '../stage/stage'
import { Battle } from './battle'
import type { MemberSetup } from './battle'
import type { EnemySpec } from './enemies'
import type { EnemyMechanics } from './enemyMechanics'

// Stack shields (local fork 2026-12-14, framework job moc1037-gaps): the Savage God's Calamity Eternal (MoC 1037 Node 2). Expected values
// from the game data (Monster_W4_Nikadory_00_Ability.json, Monster_W4_Nikadory_00_Config.json; decode-n2-other.md): Skill05 [0.8, 12, 0.3,
// 0.15] = ATK multiple, Titanic Corpus layers, its DMG reduction, the Energy for every character at 0; PassiveSkill01 [7, 0.1, 0.1, ...] =
// War Armor layers, the delay and the Max HP share of the break; PassiveSkill02 [0.3, 2, 0.1, 0.2, 0.6, 0.3] = Glory's DMG per stack,
// its max, its ERR per stack, the Charge's DMG, the Imprisonment chance and delay.

const HAVE = existsSync(resolve(import.meta.dirname, '../../data/stages/moc-1037-12-node2.json'))
const SG = 'savage-god-mad-king-incarnation-of-strife-4014012'

const attackOf = (id: string): EnemyAttack => ({ id, target: 'aoe', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0 })
const SKILL05 = attackOf('skill05')
const SKILL06 = attackOf('skill06')
const STRIKE = attackOf('strike')

const ARMOR: WarArmor = {
  kind: 'war-armor', layers: 7, dmgReduction: 0.1, energyRatio: 0.15, energyScaled: true, destroyDelay: 0.1, destroyDamage: 0.1,
  afterDamage: 0.01, element: 'Imaginary', refillUnless: ['Break', 'DisableAction', 'STAT_CTRL'],
}
const SHIELD: StackShield = {
  kind: 'stack-shield', skill: 'skill05', layers: 12, dmgReduction: 0.3,
  buff: { name: 'Glory', start: 1, max: 2, dmgPerStack: 0.3, errPerStack: 0.1, gainOnSkill: true, gainOnUltimate: true, removedBy: 'skill06' },
  breakDelay: 0.1, energyRatio: 0.15, selfDamage: 0.1, element: 'Imaginary',
  charge: { attack: 'skill06', dmgDealt: 0.2, imprison: { chance: 0.6, effectHitRate: 0.36, delay: 0.3 } },
}

function profile(): EnemyProfile {
  return { id: 'G', level: 95, atk: 100, spd: 1, hp: 10_000_000, toughness: 600, res: 0, controlRes: 0, attacks: [SKILL05, SKILL06, STRIKE], pattern: [STRIKE] }
}
const god = (): EnemySpec => ({ profile: profile(), name: 'G', weaknesses: ['Fire', 'Imaginary'], rank: 'elite', interactions: [ARMOR, SHIELD] })

/** A Fire character: Basic / Skill / Ultimate are one single-target hit of 1,000 each (the fake kernel); the policy never acts. */
const striker = (key: string): Kit => {
  const hit = (battle: Battle, self: string, kind: 'basic' | 'skill' | 'ultimate') => () =>
    battle.performAction(self, kind, kind, () => { battle.attack({ attacker: self, ability: kind === 'basic' ? 'BASIC' : kind === 'skill' ? 'SKILL' : 'ULT', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 0 }] }) })
  return {
    characterId: `striker-${key}`,
    path: 'Hunt',
    element: 'Fire' as Element,
    maxEnergy: 100,
    create: (battle, self) => ({
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: hit(battle, self.key, 'basic') },
        skill: { kind: 'skill', canUse: () => false, use: hit(battle, self.key, 'skill') },
        ultimate: { kind: 'ultimate', canUse: () => false, use: hit(battle, self.key, 'ultimate') },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }),
  }
}

const kernel: DamageKernel = {
  actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], SKILL: [{ damage: 1000, scaling: 1 }], ULT: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 0 }] }),
}

const member = (key: string): MemberSetup => ({
  key, kit: striker(key), eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 100_000, def: 0, baseSpd: 100 },
  kernel: { unit: { characterId: `striker-${key}`, lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} } },
})

function battle(): Battle {
  const wave = [god()]
  return new Battle({
    members: ['a', 'b'].map(member),
    policy: ['a', 'b'].map((unit) => ({ unit, use: 'basic' as const, when: [] })),
    profile: wave[0]!.profile,
    enemyCount: 1,
    weaknesses: ['Fire'],
    cycles: 1,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel,
    stage: { id: 'stack-shield', waves: [wave], targeting: 'highest-hp' },
  })
}

const mechanics = (b: Battle) => (b as unknown as { enemyMechanics: EnemyMechanics }).enemyMechanics
const act = (b: Battle, unit: string, kind: 'basic' | 'skill' | 'ultimate') => {
  b.performAction(unit, kind, kind, () => { b.attack({ attacker: unit, ability: kind === 'basic' ? 'BASIC' : kind === 'skill' ? 'SKILL' : 'ULT', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 0 }] }) })
  b.enemies.settle()
}

describe('stack-shield', () => {
  it('Calamity Eternal raises 12 layers, turns War Armor off, gives every character 1 Glory (+30% DMG, +10% ERR), and charges', () => {
    const b = battle()
    const g = b.enemies.ids[0]!
    const m = mechanics(b)
    expect(m.warArmorOf(g)).toBe(7)
    b.enemies.useAttack(g, 'skill05')
    const s = m.stackShields
    expect(s.layersOf(g)).toBe(12)
    expect(m.warArmorOf(g)).toBe(0)
    expect(s.stacksOf(g, 'a')).toBe(1)
    expect(s.isCharged(g)).toBe(true)
    expect(m.attackerInjectedBuffs('a')).toContainEqual(expect.objectContaining({ stat: 'DMG_PERCENT', value: 0.3 }))
    expect(b.party.energyRegenOf('a')).toBeCloseTo(0.1, 12)
    // Corpus's flat 30% (FINAL_DMG_MULTIPLY, like every AllDamageReduce); War Armor's 10% is gone with its layers.
    const reductions = m.injectedBuffs(g).filter((x) => x.stat === 'FINAL_DMG_MULTIPLY').map((x) => x.value)
    expect(reductions).toEqual([-0.3])
  })

  it('Glory +1 before a Skill (max 2), which already counts for Corpus; a Basic adds none and removes its stacks', () => {
    const b = battle()
    const g = b.enemies.ids[0]!
    const s = mechanics(b).stackShields
    b.enemies.useAttack(g, 'skill05')
    act(b, 'a', 'skill')
    expect(s.stacksOf(g, 'a')).toBe(2)
    expect(s.layersOf(g)).toBe(10)
    // A memosprite's own Skill adds none to its owner's stacks (IN-GAME CHECK G37-13).
    b.timeline.bus.emit('actionStarted', { actor: 'b-memo', owner: 'b', action: 'skill', kind: 'skill', serial: 999, at: b.timeline.now })
    expect(s.stacksOf(g, 'b')).toBe(1)
    act(b, 'a', 'skill')
    expect(s.stacksOf(g, 'a')).toBe(2)
    expect(s.layersOf(g)).toBe(8)
    act(b, 'b', 'basic')
    expect(s.stacksOf(g, 'b')).toBe(1)
    expect(s.layersOf(g)).toBe(7)
    expect(b.party.energyRegenOf('a')).toBeCloseTo(0.2, 12)
    // No War Armor layer loss or after-damage while Corpus stands.
    expect(mechanics(b).warArmorOf(g)).toBe(0)
    expect(b.enemies.hp(g)).toBe(10_000_000 - 3 * 1000 * 0.7)
  })

  it('at 0 layers: its action delayed 10%, every character +15% Max Energy (x (1 + ERR)), 10% Max HP Imaginary DMG on itself, charge gone', () => {
    const b = battle()
    const g = b.enemies.ids[0]!
    const m = mechanics(b)
    const s = m.stackShields
    b.enemies.useAttack(g, 'skill05')
    for (let i = 0; i < 5; i++) act(b, 'a', 'skill')
    expect(s.layersOf(g)).toBe(2)
    const av = b.timeline.av(g)
    const hp = b.enemies.hp(g)
    const energy = b.party.get('b').energy
    act(b, 'a', 'skill')
    expect(s.layersOf(g)).toBeUndefined()
    expect(s.breaks).toEqual([expect.objectContaining({ enemy: g, by: 'a' })])
    expect(s.isCharged(g)).toBe(false)
    expect(b.timeline.av(g) - av).toBeCloseTo(0.1 * 10_000 / b.timeline.spd(g), 6)
    // b holds 1 Glory: +10% ERR -> 15 x 1.1.
    expect(b.party.get('b').energy - energy).toBeCloseTo(15 * 1.1, 9)
    // The breaking attack (1,000 x 0.7) then the self-hit: 10% Max HP x DEF 0.5 x RES 1 x 0.9 (unbroken), no Corpus reduction left.
    expect(hp - b.enemies.hp(g)).toBeCloseTo(700 + 1_000_000 * 0.5 * 0.9, 3)
    // War Armor back at 0 layers: the next attack deals its after-damage (1% Max HP, fixed DMG: ledger 221).
    const before = b.enemies.hp(g)
    act(b, 'b', 'basic')
    expect(m.warArmorOf(g)).toBe(0)
    expect(before - b.enemies.hp(g)).toBeCloseTo(1000 + 100_000, 3)
  })

  it('Skill06 with the charge: +20% DMG dealt and the Imprisonment (drawn runs only); it removes Glory and ends Corpus', () => {
    const b = battle()
    const g = b.enemies.ids[0]!
    const m = mechanics(b)
    const s = m.stackShields
    b.enemies.useAttack(g, 'skill05')
    expect(s.dmgDealt(g)).toBeCloseTo(0.2, 12)
    const imprisons: unknown[] = []
    b.timeline.bus.on('enemyAttackPlanned', ({ attack }) => { if (attack.allyImprison !== undefined) imprisons.push(attack.allyImprison) })
    b.enemies.useAttack(g, 'skill06')
    expect(imprisons).toEqual([{ chance: 0.6, effectHitRate: 0.36, delay: 0.3, rolls: 1 }])
    expect(s.stacksOf(g, 'a')).toBe(0)
    expect(b.party.energyRegenOf('a')).toBe(0)
    expect(s.holds(g)).toBe(false)
    expect(s.dmgDealt(g)).toBe(0)
    // Corpus ended without a break: War Armor back at full.
    expect(m.warArmorOf(g)).toBe(7)
  })

  it('a broken Corpus cancels the charge: Skill06 carries no Imprisonment and no DMG up', () => {
    const b = battle()
    const g = b.enemies.ids[0]!
    const s = mechanics(b).stackShields
    b.enemies.useAttack(g, 'skill05')
    for (let i = 0; i < 6; i++) act(b, 'a', 'skill')
    const imprisons: unknown[] = []
    b.timeline.bus.on('enemyAttackPlanned', ({ attack }) => { if (attack.allyImprison !== undefined) imprisons.push(attack.allyImprison) })
    b.enemies.useAttack(g, 'skill06')
    expect(imprisons).toEqual([])
    expect(s.dmgDealt(g)).toBe(0)
  })
})

describe.skipIf(!HAVE)('MoC 1037 Node 2: the generated Savage God stack shield', () => {
  it('reads Titanic Corpus / Glory / Charge from the game data, with no unmodelled line left for them', () => {
    const s = loadStage('moc-1037-12-node2')
    const x = s.enemies[SG]!.interactions!.find((i): i is StackShield => i.kind === 'stack-shield')
    expect(x).toMatchObject({ ...SHIELD, source: expect.any(String) })
    expect(s.unmodelled.some((u) => /Titanic Corpus|EnhanceShield|Valorous Death/.test(u))).toBe(false)
  })
})
