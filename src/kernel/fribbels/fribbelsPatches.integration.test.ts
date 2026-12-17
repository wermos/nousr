/**
 * Our local patches to Fribbels' hsr-optimizer (PATCHES.md F1-F7) change no number: each test compares the patched path with
 * the path it replaces, both still present in the patched code (or with a fresh computation of what a memo returns).
 */
import { describe, expect, it } from 'vitest'
import { StatKey } from '../../../vendor/hsr-optimizer/src/lib/optimization/engine/config/keys'
import { TargetTag } from '../../../vendor/hsr-optimizer/src/lib/optimization/engine/config/tag'
import {
  buildActionBuffIndexCache,
  buildEntityTargetCaches,
  type OptimizerEntity,
  targetCaches,
} from '../../../vendor/hsr-optimizer/src/lib/optimization/engine/container/computedStatsContainer'
import { generateContext } from '../../../vendor/hsr-optimizer/src/lib/optimization/context/calculateContext'
import { getDefaultForm } from '../../../vendor/hsr-optimizer/src/lib/optimization/defaultForm'
import { initializeComboState } from '../../../vendor/hsr-optimizer/src/lib/optimization/combo/comboInitializers'
import { Sets } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { simulateBuild } from '../../../vendor/hsr-optimizer/src/lib/simulations/simulateBuild'
import { CharacterConditionalsResolver } from '../../../vendor/hsr-optimizer/src/lib/conditionals/resolver/characterConditionalsResolver'
import { LightConeConditionalsResolver } from '../../../vendor/hsr-optimizer/src/lib/conditionals/resolver/lightConeConditionalsResolver'
import { cachedCharacterController, setControllerCacheEnabled } from '../../../vendor/hsr-optimizer/src/lib/conditionals/resolver/controllerCache'
import { characterOptionMapping } from '../../../vendor/hsr-optimizer/src/lib/conditionals/resolver/characterConditionalsResolver'
import type { SimulationRelicByPart } from '../../../vendor/hsr-optimizer/src/lib/simulations/statSimulationTypes'
import { generateFullDefaultForm, generateTeammateForm } from '../../../vendor/hsr-optimizer/src/lib/simulations/utils/benchmarkForm'
import { getGameMetadata } from '../../../vendor/hsr-optimizer/src/lib/state/gameMetadata'
import { getScoringMetadata, getScoringMetadataReadOnly, useScoringStore } from '../../../vendor/hsr-optimizer/src/lib/stores/scoring/scoringStore'
import type { CharacterId } from '../../../vendor/hsr-optimizer/src/types/character'
import type { Form } from '../../../vendor/hsr-optimizer/src/types/form'
import type { LightConeId } from '../../../vendor/hsr-optimizer/src/types/lightCone'
import { KITS } from '../../kits/index'
import { repoPath } from '../../paths'
import { runScenario } from '../../run/run'
import { loadScenarioFile } from '../../scenario/load'
import { FribbelsKernel } from './fribbelsKernel'

const kernel = new FribbelsKernel() // also loads Fribbels' metadata

// Every character NouSR has a kit for, at the ability version the kernel picks by default (Sparkle buffed, ...).
const metadata = getGameMetadata()
const characters = [...KITS.keys()].map((id) => kernel.characterId(id, undefined)) as CharacterId[]
const lightCones = metadata.lightCones as Record<string, { path?: string }>
const chars = metadata.characters as Record<string, { path?: string }>
/** A light cone of the character's own Path, and one of another Path. */
const conesFor = (id: CharacterId): [LightConeId, LightConeId] => {
  const own = Object.keys(lightCones).find((lc) => lightCones[lc]!.path === chars[id]!.path)!
  const other = Object.keys(lightCones).find((lc) => lightCones[lc]!.path !== chars[id]!.path)!
  return [own as LightConeId, other as LightConeId]
}

describe('F1: target caches shared between configs with equal entities', () => {
  const entity = (flags: Partial<OptimizerEntity>): OptimizerEntity =>
    ({ name: 'e', primary: false, pet: false, memosprite: false, summon: false, targetMask: 0, baseAtk: 0, baseDef: 0, baseHp: 0, baseSpd: 0, ...flags }) as OptimizerEntity
  const self = entity({ name: 'self', primary: true, targetMask: TargetTag.Self })
  // Entity sets that differ in exactly one flag that entityMatchesTargetTag reads.
  const sets: Record<string, OptimizerEntity[]> = {
    alone: [self],
    withMemo: [self, entity({ memosprite: true, targetMask: TargetTag.Memosprite })],
    withPet: [self, entity({ pet: true, targetMask: TargetTag.Pet })],
    withSummon: [self, entity({ summon: true, targetMask: TargetTag.Summon })],
    withMemoPriority: [{ ...self, memoBuffPriority: true } as OptimizerEntity, entity({ memosprite: true, targetMask: TargetTag.Memosprite })],
    withPrimaryPet: [self, entity({ primary: true, pet: true, targetMask: TargetTag.Self | TargetTag.Pet })],
    // Pairs that differ in one field only (not reachable through computeTargetMask, but entityMatchesTargetTag reads each field
    // on its own, so the key must hold each one).
    memoPriorityMemo: [{ ...self, memoBuffPriority: true } as OptimizerEntity, entity({ memosprite: true, targetMask: TargetTag.Pet })],
    memoPriorityNoMemo: [{ ...self, memoBuffPriority: true } as OptimizerEntity, entity({ memosprite: false, targetMask: TargetTag.Pet })],
    petFlag: [self, entity({ pet: true, targetMask: TargetTag.Summon })],
    noPetFlag: [self, entity({ pet: false, targetMask: TargetTag.Summon })],
    primaryFlag: [self, entity({ primary: true, targetMask: TargetTag.Summon })],
    maskOnly: [self, entity({ targetMask: TargetTag.Memosprite })],
    otherMaskOnly: [self, entity({ targetMask: TargetTag.Summon })],
  }
  const ACTION = 120, HIT = 20

  it('returns exactly what a fresh build returns, for every entity set and hit count', () => {
    for (const [name, entities] of Object.entries(sets)) {
      for (const hits of [1, 3]) {
        const stride = ACTION + hits * HIT
        const got = targetCaches(entities, ACTION, HIT, hits, stride)
        const fresh = buildEntityTargetCaches(entities, stride)
        expect(got.actionBuffIndices, `${name}, ${hits} hits`).toEqual(buildActionBuffIndexCache(entities, ACTION, HIT, hits))
        expect(got.indices, `${name}, ${hits} hits`).toEqual(fresh.indices)
        expect(got.offsets, `${name}, ${hits} hits`).toEqual(fresh.offsets)
      }
    }
  })

  it('shares one result for equal inputs (new objects) and keeps different inputs apart', () => {
    const a = targetCaches(sets.withMemo!.map((e) => ({ ...e })), ACTION, HIT, 2, ACTION + 2 * HIT)
    const b = targetCaches(sets.withMemo!.map((e) => ({ ...e })), ACTION, HIT, 2, ACTION + 2 * HIT)
    expect(b).toBe(a)
    for (const other of ['withPet', 'withSummon', 'withMemoPriority', 'withPrimaryPet']) {
      expect(targetCaches(sets[other]!, ACTION, HIT, 2, ACTION + 2 * HIT), other).not.toBe(a)
    }
    expect(targetCaches(sets.withMemo!, ACTION, HIT, 3, ACTION + 3 * HIT)).not.toBe(a)
  })
})

/** What the NouSR adapter reads from one simulation: the default actions' totals, every hit register, and the stats. */
function readout(form: Form) {
  const context = generateContext(form)
  const { x, actionDamage } = simulateBuild({} as SimulationRelicByPart, context, null)
  const stats = [StatKey.ATK, StatKey.DEF, StatKey.HP, StatKey.SPD, StatKey.CR, StatKey.CD, StatKey.BE, StatKey.ERR, StatKey.OHB, StatKey.ELATION]
  return {
    rotationActions: context.rotationActions.length,
    actionDamage,
    hits: context.defaultActions.map((a) => [a.actionType, (a.hits ?? []).map((h) => x.getHitRegisterValue(h.registerIndex))]),
    stats: stats.map((k) => x.a[k]),
  }
}

/** The attacker's full form with three roster teammates in full teammate forms, as the adapter built it before F6. */
function teamForm(attacker: CharacterId, mates: CharacterId[], flags: Partial<Form> = {}): Form {
  const form = { ...generateFullDefaultForm(attacker, conesFor(attacker)[0], 0, 1), ...flags } as Form
  mates.forEach((m, i) => { (form as unknown as Record<string, unknown>)[`teammate${i}`] = generateFullDefaultForm(m, conesFor(m)[0], 0, 1, true) })
  return form
}

describe('F2, F3: skipping the benchmark rotation and the UI-only set lists changes no default-action number', () => {
  it('same totals, hit registers and stats with and without the flags, for every roster attacker', () => {
    let rotations = 0
    characters.forEach((attacker, n) => {
      const mates = [1, 2, 3].map((k) => characters[(n + k) % characters.length]!)
      const full = readout(teamForm(attacker, mates))
      const skipped = readout(teamForm(attacker, mates, { skipRotationActions: true, skipDisplayState: true }))
      rotations += full.rotationActions
      expect(skipped.rotationActions).toBe(0)
      expect({ ...skipped, rotationActions: 0 }, attacker).toEqual({ ...full, rotationActions: 0 })
    })
    // The comparison means something: the unflagged contexts did build rotation actions.
    expect(rotations).toBeGreaterThan(0)
  })
})

describe('F3: skipDisplayState skips only the displayed set lists', () => {
  it('lists a changed set without the flag and nothing with it', () => {
    const attacker = characters[0]!
    const form = teamForm(attacker, [])
    const sets = form.setConditionals as unknown as Record<string, [undefined, boolean | number]>
    // Genius of Brilliant Stars: a 4-piece relic set with an on/off conditional; flip it from its default.
    sets[Sets.GeniusOfBrilliantStars] = [undefined, !sets[Sets.GeniusOfBrilliantStars]![1]]
    expect(initializeComboState(form, false).comboCharacter.displayedRelicSets).toContain(Sets.GeniusOfBrilliantStars)
    expect(initializeComboState({ ...form, skipDisplayState: true }, false).comboCharacter.displayedRelicSets).toEqual([])
  })
})

describe('F4: getDefaultForm parses a per-character template', () => {
  it('gives a fresh, equal form on every call, per character', () => {
    const [a, b] = characters
    const first = getDefaultForm({ id: a! })
    const second = getDefaultForm({ id: a! })
    expect(second).toEqual(first)
    expect(second).not.toBe(first)
    first.setConditionals = {} as Form['setConditionals']
    first.weights.minWeightedRolls = 99
    expect(getDefaultForm({ id: a! })).toEqual(second)
    expect(getDefaultForm({ id: b! }).characterId).toBe(b)
    expect(getDefaultForm({ id: b! }).weights).toEqual(getDefaultForm({ id: b! }).weights)
  })
})

describe('F5: getScoringMetadataReadOnly', () => {
  it('equals getScoringMetadata, with and without an override, and follows a replaced override', () => {
    const id = characters[0]!
    expect(getScoringMetadataReadOnly(id)).toEqual(getScoringMetadata(id))
    const store = useScoringStore.getState()
    const before = store.scoringMetadataOverrides
    try {
      const trace = (metadata.characters as Record<string, { traceTree: Array<{ id: string }> }>)[id]!.traceTree[0]!.id
      store.setScoringMetadataOverrides({ ...before, [id]: { traces: { deactivated: [trace] } } })
      expect(getScoringMetadataReadOnly(id)).toEqual(getScoringMetadata(id))
      expect(getScoringMetadataReadOnly(id).traces?.deactivated).toEqual([trace])
      store.setScoringMetadataOverrides({ ...before, [id]: { traces: { deactivated: [] } } })
      expect(getScoringMetadataReadOnly(id).traces?.deactivated).toEqual([])
    } finally {
      useScoringStore.getState().setScoringMetadataOverrides(before)
    }
    expect(getScoringMetadataReadOnly(id)).toEqual(getScoringMetadata(id))
  })
})

describe('F6: generateTeammateForm', () => {
  it('has the Teammate fields of generateFullDefaultForm(..., teammate = true), own-Path and other-Path light cones, E0 and E6', () => {
    for (const id of characters) {
      for (const lc of conesFor(id)) {
        for (const [e, s, ex] of [[0, 1, 0], [6, 5, 1]] as const) {
          const full = generateFullDefaultForm(id, lc, e, s, true, ex)
          const fields = ['characterId', 'characterEidolon', 'characterEx', 'lightCone', 'lightConeSuperimposition', 'characterConditionals', 'lightConeConditionals'] as const
          expect(generateTeammateForm(id, lc, e, s, ex), `${id} ${lc} E${e}`).toEqual(Object.fromEntries(fields.map((f) => [f, full[f]])))
        }
      }
    }
  })
})

/** `run` with Fribbels' controller cache (F7) off, as upstream builds controllers; the cache is back on afterwards. */
function uncached<T>(run: () => T): T {
  setControllerCacheEnabled(false)
  try {
    return run()
  } finally {
    setControllerCacheEnabled(true)
  }
}

describe('F7: one conditional controller per factory and arguments', () => {
  it('same contexts with the cache as without, for every roster attacker, E0 / E6 and S1 / S5, warm and in reverse order', () => {
    const forms = characters.flatMap((attacker, n) => {
      const mates = [1, 2, 3].map((k) => characters[(n + k) % characters.length]!)
      return [0, 6].map((eidolon) => {
        const form = teamForm(attacker, mates, { skipRotationActions: true, skipDisplayState: true })
        form.characterEidolon = eidolon
        form.lightConeSuperimposition = eidolon === 0 ? 1 : 5
        return form
      })
    })
    const fresh = uncached(() => forms.map((f) => JSON.stringify(readout(structuredClone(f)))))
    const cold = forms.map((f) => JSON.stringify(readout(structuredClone(f))))
    // Again with every controller already made, last form first: a controller that kept state from an earlier context would differ.
    const warm = [...forms].reverse().map((f) => JSON.stringify(readout(structuredClone(f)))).reverse()
    expect(cold).toEqual(fresh)
    expect(warm).toEqual(fresh)
  })

  it('hands back one controller for equal arguments, another for other arguments or another factory', () => {
    const id = characters[0]!
    const req = { characterId: id, characterEidolon: 0, characterEx: 0 }
    const a = CharacterConditionalsResolver.get(req)
    expect(CharacterConditionalsResolver.get({ ...req })).toBe(a)
    expect(CharacterConditionalsResolver.get({ ...req, characterEidolon: 6 })).not.toBe(a)
    // The content flag gets its own slot (a fake factory: real content needs Fribbels' translations, which NouSR never loads).
    let made = 0
    const fake = () => ({ n: ++made }) as unknown as ReturnType<typeof CharacterConditionalsResolver.get>
    const plain = cachedCharacterController(fake, 0, false, 0, fake)
    expect(cachedCharacterController(fake, 0, true, 0, fake)).not.toBe(plain)
    expect(cachedCharacterController(fake, 0, false, 0, fake)).toBe(plain)
    expect(cachedCharacterController(fake, 0, false, 1, fake)).not.toBe(plain)
    expect(made).toBe(3)
    expect(uncached(() => CharacterConditionalsResolver.get(req))).not.toBe(a)
    const original = characterOptionMapping[id]
    characterOptionMapping[id] = (e, w, ex) => original(e, w, ex)
    try {
      expect(CharacterConditionalsResolver.get(req)).not.toBe(a)
    } finally {
      characterOptionMapping[id] = original
    }
    expect(CharacterConditionalsResolver.get(req)).toBe(a)
    const lc = conesFor(id)[0]
    const lcReq = { lightCone: lc, lightConeSuperimposition: 1, lightConePath: lightCones[lc]!.path, path: chars[id]!.path, element: 'Fire', characterId: id } as Parameters<typeof LightConeConditionalsResolver.get>[0]
    const l = LightConeConditionalsResolver.get(lcReq)
    expect(LightConeConditionalsResolver.get({ ...lcReq })).toBe(l)
    expect(LightConeConditionalsResolver.get({ ...lcReq, lightConeSuperimposition: 5 })).not.toBe(l)
    expect(LightConeConditionalsResolver.get({ ...lcReq, element: 'Ice' } as typeof lcReq)).not.toBe(l)
  })

  it('NouSR battles (with the adapter\'s request-independent wraps) give the same results with the cache as without', { timeout: 180_000 }, () => {
    const scenario = loadScenarioFile(repoPath('examples/acheron-welt-vs-tribbie.scenario.json'))
    const fresh = uncached(() => JSON.stringify(runScenario(scenario, { kernel: new FribbelsKernel() })))
    expect(JSON.stringify(runScenario(scenario, { kernel: new FribbelsKernel() }))).toBe(fresh)
    expect(JSON.stringify(runScenario(scenario, { kernel: new FribbelsKernel() }))).toBe(fresh)
  })
})
