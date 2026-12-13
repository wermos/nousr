import { describe, expect, it } from 'vitest'
import type { BenchmarkBuild, KernelUnit, ScannedBuild, ScannedRelic } from '../kernel/types'
import { CosmicLifeSciencesInstitute } from './cosmicLifeSciencesInstitute'
import { EquipmentError, resolveEquipment } from './equipment'
import { EQUIPMENT } from './index'

// Text: docs/kit-text/set-328.txt (2 pieces: DMG +0.2% per Max Energy above 200, at most 32%, from entering combat).

/** Fribbels' set name (`FRIBBELS_NAME`; the integration test checks it is this string). */
const FRIBBELS_NAME = 'Cosmic Life Sciences Institute'
const unit: KernelUnit = { characterId: '1509', lightConeId: '23062', eidolon: 0, superimposition: 1 }
const planar = (slot: 'Planar Sphere' | 'Link Rope', setId: string): ScannedRelic => ({
  set_id: setId,
  slot,
  rarity: 5,
  level: 15,
  mainstat: slot === 'Planar Sphere' ? 'Lightning DMG Boost' : 'ATK',
  substats: [],
})
const scanned = (...relics: ScannedRelic[]): ScannedBuild => ({ source: 'reliquary_archiver', relics })

describe('Cosmic Life Sciences Institute (328)', () => {
  it('is an ornament with no behaviour, registered under the game id and the Fribbels name', () => {
    expect(CosmicLifeSciencesInstitute).toMatchObject({ kind: 'set', type: 'ornament', name: 'Cosmic Life Sciences Institute', setId: '328' })
    expect(EQUIPMENT.setsById.get('328')).toBe(CosmicLifeSciencesInstitute)
    expect(EQUIPMENT.setsByName.get(FRIBBELS_NAME)).toBe(CosmicLifeSciencesInstitute)
  })

  it('a scanned Sphere and Rope of the set resolve to its 2-piece module; one piece needs none', () => {
    const two = resolveEquipment(unit, scanned(planar('Planar Sphere', '328'), planar('Link Rope', '328')), EQUIPMENT)
    expect(two.sets).toEqual([{ module: CosmicLifeSciencesInstitute, pieces: 2 }])
    const one = resolveEquipment(unit, scanned(planar('Planar Sphere', '328')), EQUIPMENT)
    expect(one.sets).toEqual([])
  })

  it('a benchmark build names it by the Fribbels set name', () => {
    const build: BenchmarkBuild = {
      relicSet1: 'Musketeer of Wild Wheat',
      relicSet2: 'Musketeer of Wild Wheat',
      ornamentSet: FRIBBELS_NAME,
      body: '',
      feet: '',
      planarSphere: '',
      linkRope: '',
      substatRolls: {},
    }
    expect(resolveEquipment(unit, build, EQUIPMENT).sets.map((s) => s.module)).toContain(CosmicLifeSciencesInstitute)
  })

  it('supplies nothing to the kernel: no conditionals, no team form, no battle behaviour', () => {
    expect(Object.keys(CosmicLifeSciencesInstitute).sort()).toEqual(['create', 'kind', 'name', 'setId', 'type'])
    expect(CosmicLifeSciencesInstitute.create({} as never, {} as never, 2)).toEqual({})
  })

  it('an unregistered set still refuses (the registry is what admits 328)', () => {
    expect(() => resolveEquipment(unit, scanned(planar('Planar Sphere', '999'), planar('Link Rope', '999')), EQUIPMENT)).toThrow(EquipmentError)
  })
})
