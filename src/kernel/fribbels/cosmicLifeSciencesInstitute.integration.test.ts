import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { getGameMetadata } from '../../../vendor/hsr-optimizer/src/lib/state/gameMetadata'
import { loadEnemyProfile } from '../../enemy/profile'
import type { DamageRequest, HitResult, InjectedBuff, KernelBuild, KernelUnit, ScannedBuild, ScannedRelic } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Cosmic Life Sciences Institute (328) through the real kernel. The text (docs/kit-text/set-328.txt) and the game's ability
 * (`Ability53281`, parameters [200, 0.002, 0.32]) give the wearer DMG +0.2% per Max Energy point above 200, at most 32%, for the whole
 * battle. What this pins: Fribbels prices exactly that by itself, from the character's Max Energy, with no conditional value: the set's
 * damage equals a set with no damage effect (Belobog of the Architects: DEF only, and these attackers scale on ATK) plus that DMG% as an
 * injected buff, for 360 Max Energy (Gilgamesh, Saber: 32%, the cap), 350 (Aglaea: 30%), 220 (Archer: 4%) and under 200 (Jing Yuan: 0), with benchmark and with
 * scanned relics.
 */

const profile = loadEnemyProfile('generic-moc')
const enemy = { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false }
const unit = (characterId: string): KernelUnit => ({ characterId, lightConeId: '21018', eidolon: 0, superimposition: 1 })

const benchmark = (ornament: string): KernelBuild => ({
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: ornament,
  body: Stats.CD,
  feet: Stats.ATK_P,
  planarSphere: Stats.Lightning_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.CR]: 10, [Stats.CD]: 10 },
})
const planar = (slot: 'Planar Sphere' | 'Link Rope', setId: string): ScannedRelic => ({
  set_id: setId,
  slot,
  rarity: 5,
  level: 15,
  mainstat: slot === 'Planar Sphere' ? 'Lightning DMG Boost' : 'ATK',
  substats: [{ key: 'CRIT Rate_', value: 3.2, count: 1, step: 2 }],
})
const scanned = (setId: string): ScannedBuild => ({ source: 'reliquary_archiver', relics: [planar('Planar Sphere', setId), planar('Link Rope', setId)] })
/** Belobog of the Architects (304): DEF +15%, and DEF +15% more at 50% Effect Hit Rate. Nothing for an ATK-scaled hit. */
const NO_DMG_SET = { name: Sets.BelobogOfTheArchitects, id: '304' }

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const perUnit = (hits: HitResult[] | undefined) => {
  const hit = hits?.[0]
  if (!hit) throw new Error('the kernel has no Basic ATK hit')
  return hit.damage / hit.scaling!
}
const basic = (characterId: string, build: KernelBuild, injectedBuffs?: InjectedBuff[]) => {
  const request: DamageRequest = { attacker: unit(characterId), teammates: [], build, enemy, ...(injectedBuffs && { injectedBuffs }) }
  return perUnit(kernel.actionDamage(request).hits.BASIC)
}
const dmg = (value: number): InjectedBuff[] => [{ stat: 'DMG_PERCENT', value, target: 'self' }]
const maxEnergy = (id: string) => (getGameMetadata().characters as unknown as Record<string, { max_sp: number }>)[id]!.max_sp

describe('Cosmic Life Sciences Institute (328) against Fribbels', () => {
  it('Fribbels has the set under the name the module registers, and the Max Energy of the attackers', () => {
    expect(Sets.CosmicLifeSciencesInstitute).toBe('Cosmic Life Sciences Institute')
    expect(['1509', '1014', '1402', '1015', '1204'].map(maxEnergy)).toEqual([360, 360, 350, 220, 130])
  })

  // Expected DMG%: min(32%, 0.2% x (Max Energy - 200)), 0 under 200.
  it.each([
    ['1509', 'Gilgamesh, 360 Max Energy: 32% (the cap, exactly)', 0.32],
    ['1014', 'Saber, 360 Max Energy: 32%', 0.32],
    ['1402', 'Aglaea, 350 Max Energy: 30%', 0.3],
    ['1015', 'Archer, 220 Max Energy: 4%', 0.04],
    ['1204', 'Jing Yuan, 130 Max Energy: nothing', 0],
  ])('%s %s (benchmark relics)', (id, _label, expected) => {
    expect(expected).toBeCloseTo(Math.min(0.32, Math.max(0, maxEnergy(id) - 200) * 0.002), 12)
    const withSet = basic(id, benchmark(Sets.CosmicLifeSciencesInstitute))
    const without = basic(id, benchmark(NO_DMG_SET.name))
    expect(withSet / basic(id, benchmark(NO_DMG_SET.name), dmg(expected))).toBeCloseTo(1, 10)
    if (expected > 0) expect(withSet / without).toBeGreaterThan(1 + expected / 3)
    else expect(withSet / without).toBeCloseTo(1, 10)
  })

  it('a scanned Sphere and Rope of set 328 give the same 32% for Gilgamesh as the benchmark form', () => {
    const withSet = basic('1509', scanned('328'))
    expect(withSet / basic('1509', scanned(NO_DMG_SET.id), dmg(0.32))).toBeCloseTo(1, 10)
    expect(withSet / basic('1509', scanned(NO_DMG_SET.id))).toBeGreaterThan(1.1)
  })

  it('reads no conditional: a set conditional value given for it changes nothing', () => {
    const plain = basic('1509', benchmark(Sets.CosmicLifeSciencesInstitute))
    const request: DamageRequest = {
      attacker: unit('1509'),
      teammates: [],
      build: benchmark(Sets.CosmicLifeSciencesInstitute),
      enemy,
      setConditionals: { [Sets.CosmicLifeSciencesInstitute]: false },
    }
    expect(perUnit(kernel.actionDamage(request).hits.BASIC) / plain).toBeCloseTo(1, 12)
  })
})
