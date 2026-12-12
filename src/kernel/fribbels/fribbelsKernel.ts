/**
 * Damage kernel backed by Fribbels' hsr-optimizer (MIT, https://github.com/fribbels/hsr-optimizer),
 * read from the pinned submodule at vendor/hsr-optimizer. No Fribbels logic is copied here: this
 * file builds the same request Fribbels' own stat simulation takes and reads its result.
 *
 * This is the only directory that imports Fribbels. It is type-checked with tsconfig.fribbels.json,
 * which uses Fribbels' compiler options.
 */
import { BasicKey } from '../../../vendor/hsr-optimizer/src/lib/optimization/basicStatsArray'
import { DamageFunctionType, getDamageFunction } from '../../../vendor/hsr-optimizer/src/lib/optimization/engine/damage/damageCalculator'
import { OutputTag } from '../../../vendor/hsr-optimizer/src/lib/optimization/engine/config/tag'
import { generateContext } from '../../../vendor/hsr-optimizer/src/lib/optimization/context/calculateContext'
import type { ActionModifier } from '../../../vendor/hsr-optimizer/src/lib/optimization/context/calculateActions'
import { HitDefinitionBuilder } from '../../../vendor/hsr-optimizer/src/lib/conditionals/hitDefinitionBuilder'
import { characterOptionMapping } from '../../../vendor/hsr-optimizer/src/lib/conditionals/resolver/characterConditionalsResolver'
import { RelicSetKeyToIndex } from '../../../vendor/hsr-optimizer/src/lib/sets/setConfigRegistry'
import { SetKeys } from '../../../vendor/hsr-optimizer/src/lib/optimization/setMatching'
import { AToHKey, StatKey } from '../../../vendor/hsr-optimizer/src/lib/optimization/engine/config/keys'
import { Source } from '../../../vendor/hsr-optimizer/src/lib/optimization/buffSource'
import { DamageTag, ElementTag, TargetTag } from '../../../vendor/hsr-optimizer/src/lib/optimization/engine/config/tag'
import { AbilityKind } from '../../../vendor/hsr-optimizer/src/lib/optimization/rotation/turnAbilityConfig'
import { resetConditionalState } from '../../../vendor/hsr-optimizer/src/lib/optimization/conditionalStateUtils'
import { simulateBuild } from '../../../vendor/hsr-optimizer/src/lib/simulations/simulateBuild'
import { runStatSimulations } from '../../../vendor/hsr-optimizer/src/lib/simulations/statSimulation'
import { type Simulation, StatSimTypes } from '../../../vendor/hsr-optimizer/src/lib/simulations/statSimulationTypes'
import { generateFullDefaultForm, generateTeammateForm } from '../../../vendor/hsr-optimizer/src/lib/simulations/utils/benchmarkForm'
import { useScoringStore } from '../../../vendor/hsr-optimizer/src/lib/stores/scoring/scoringStore'
import { getGameMetadata } from '../../../vendor/hsr-optimizer/src/lib/state/gameMetadata'
import { Metadata } from '../../../vendor/hsr-optimizer/src/lib/state/metadataInitializer'
import type { CharacterId } from '../../../vendor/hsr-optimizer/src/types/character'
import type { AdditionalHit, CritHit, DotHit, ElationHit, HealTallyHit, Hit } from '../../../vendor/hsr-optimizer/src/types/hitConditionalTypes'
import type { Form, Teammate } from '../../../vendor/hsr-optimizer/src/types/form'
import type { LightConeId } from '../../../vendor/hsr-optimizer/src/types/lightCone'
import type { ContentItem } from '../../../vendor/hsr-optimizer/src/types/conditionals'
import type {
  BasicStats,
  CombatStats,
  ConditionalValues,
  DamageRequest,
  DamageResult,
  ExtraHit,
  HitResult,
  InjectedBuff,
  InjectedDamageType,
  InjectedStat,
  KernelBuild,
  BenchmarkBuild,
  KernelTeammate,
  KernelUnit,
  ScenarioKernel,
} from '../types'
import { EXTRA_ABILITY, isScannedBuild } from '../types'
import { scannedRelicsByPart, scanSourceInfo } from './scannedRelics'

let metadataReady = false

const TEAMMATE_SLOTS = ['teammate0', 'teammate1', 'teammate2'] as const

export class FribbelsKernel implements ScenarioKernel {
  constructor() {
    // Loads Fribbels' game data and character/light cone registries. Process-wide, so do it once.
    if (!metadataReady) {
      Metadata.initialize()
      metadataReady = true
    }
  }

  /**
   * Fribbels keeps a buffed (Nova Flare) character as a separate id, `${gameId}b${version}`, beside
   * the original (its HSR-Scanner importer reads ids the same way:
   * vendor/hsr-optimizer/src/lib/importer/kelzFormatParser.tsx).
   */
  characterId(gameId: string, abilityVersion: number | undefined): string {
    if (!/^[0-9]{4}$/.test(gameId)) throw new Error(`"${gameId}" is not a game character id (4 digits)`)
    const known = getGameMetadata().characters as Record<string, unknown>
    const buffed = Object.keys(known)
      .map((id) => new RegExp(`^${gameId}b([0-9]+)$`).exec(id))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => Number(m[1]))
      .sort((a, b) => a - b)
    const versions = [...(gameId in known ? [0] : []), ...buffed]
    if (versions.length === 0) throw new Error(`Fribbels has no character with game id ${gameId}`)

    const version = abilityVersion ?? versions[versions.length - 1]!
    if (!versions.includes(version)) {
      throw new Error(
        `Fribbels has no ability_version ${version} of character ${gameId}` +
          `${version > 0 ? ` (no id "${gameId}b${version}")` : ''}. Versions it has: ${versions.join(', ')}`,
      )
    }
    return version === 0 ? gameId : `${gameId}b${version}`
  }

  /**
   * Fribbels' basic stats: the array its simulation fills before any action is evaluated
   * (vendor/hsr-optimizer/src/lib/simulations/simulateBuild.ts, calculateBasicSetEffects,
   * calculateRelicStats, calculateBaseStats). Teammates and conditionals do not reach it.
   */
  basicStats(unit: KernelUnit, build: KernelBuild): BasicStats {
    const form = unitForm(unit, false)
    const { x, context } = simulate(form, build, undefined, undefined, undefined, [unit])
    // x.c is a buffer Fribbels reuses on the next run, so copy the numbers out now.
    const c = x.c.a
    return {
      ATK: c[BasicKey.ATK]!,
      DEF: c[BasicKey.DEF]!,
      HP: c[BasicKey.HP]!,
      SPD: c[BasicKey.SPD]!,
      CR: c[BasicKey.CR]!,
      CD: c[BasicKey.CD]!,
      EHR: c[BasicKey.EHR]!,
      RES: c[BasicKey.RES]!,
      BE: c[BasicKey.BE]!,
      ERR: c[BasicKey.ERR]!,
      OHB: c[BasicKey.OHB]!,
      // Out-of-combat Elation, as the character screen shows it (only Elation-path characters have any).
      elation: c[BasicKey.ELATION] ?? 0,
      baseSPD: context.baseSPD,
    }
  }

  scanSource(source: string): { speedVerified: boolean } {
    return scanSourceInfo(source)
  }

  actionDamage(request: DamageRequest): DamageResult {
    if (request.teammates.length > TEAMMATE_SLOTS.length) {
      throw new Error(`A team has at most 3 teammates, got ${request.teammates.length}`)
    }

    const form = unitForm(request.attacker, false)
    // The battle reads only the default actions (one per ability kind): Fribbels' benchmark rotation is not built, nor the combo
    // drawer's displayed set lists, which only its UI reads (local Fribbels patches F2, F3: PATCHES.md).
    form.skipRotationActions = true
    form.skipDisplayState = true
    request.teammates.forEach((teammate, i) => {
      form[TEAMMATE_SLOTS[i]!] = teammateForm(teammate)
    })

    for (const [set, value] of Object.entries(request.setConditionals ?? {})) {
      const sets = form.setConditionals as Record<string, [undefined, number | boolean]>
      if (!(set in sets)) throw new Error(`Unknown set "${set}" in setConditionals`)
      sets[set] = [undefined, value]
    }

    const enemy = request.enemy ?? {}
    if (enemy.level !== undefined) form.enemyLevel = enemy.level
    if (enemy.count !== undefined) form.enemyCount = enemy.count
    if (enemy.resistance !== undefined) form.enemyResistance = enemy.resistance
    if (enemy.effectResistance !== undefined) form.enemyEffectResistance = enemy.effectResistance
    if (enemy.maxToughness !== undefined) form.enemyMaxToughness = enemy.maxToughness
    if (enemy.elementalWeak !== undefined) form.enemyElementalWeak = enemy.elementalWeak
    if (enemy.weaknessBroken !== undefined) form.enemyWeaknessBroken = enemy.weaknessBroken

    const elationProbe: ElationProbe = new Map()
    const critProbe: CritProbe = new Map()
    const breakProbe: BreakProbe = new Map()
    const dotProbe: DotProbe = new Map()
    const { x, actionDamage, context, extra } = withElationProbe(elationProbe, critProbe, breakProbe, dotProbe, () => simulate(
      form, request.build, request.injectedBuffs, request.extraHits, request.attacker.characterId, [request.attacker, ...request.teammates],
    ))

    // x is a buffer Fribbels reuses on the next run, so copy the numbers out now.
    const stats: CombatStats = {
      ATK: x.a[StatKey.ATK]!,
      DEF: x.a[StatKey.DEF]!,
      HP: x.a[StatKey.HP]!,
      SPD: x.a[StatKey.SPD]!,
      CR: x.a[StatKey.CR]!,
      CD: x.a[StatKey.CD]!,
      EHR: x.a[StatKey.EHR]!,
      RES: x.a[StatKey.RES]!,
      BE: x.a[StatKey.BE]!,
      ERR: x.a[StatKey.ERR]!,
      OHB: x.a[StatKey.OHB]!,
      // Weakness Break Efficiency as a fraction, which the runner multiplies an attack's toughness damage by (K7).
      breakEfficiency: x.a[StatKey.BREAK_EFFICIENCY_BOOST]!,
      // The Elation path's stats (fractions), for kits that compare them (Yao Guang's Great Boon) or show them.
      elation: x.a[StatKey.ELATION]!,
      merrymaking: x.a[StatKey.MERRYMAKING]!,
    }
    const damage: Record<string, number> = {}
    for (const [ability, value] of Object.entries(actionDamage ?? {})) {
      damage[ability] = value ?? 0
    }
    const extraHitObjects = new Set<Hit>(extra.hits)

    // Every hit of every default action. Fribbels evaluates each hit on its own and stores the number
    // in a register (simulateBuild.ts: x.setHitRegisterValue); read them here. Two default actions of
    // one kind (none today) would be joined in declaration order, as Fribbels sums their damage.
    const hits: Record<string, HitResult[]> = {}
    for (const action of context.defaultActions) {
      const list = (hits[action.actionType] ??= [])
      for (const hit of action.hits ?? []) {
        // An extra hit rides on a host action of Fribbels' (see `extraHitModifier`) and is reported as ability EXTRA below.
        if (extraHitObjects.has(hit)) continue
        const scaling = hitScaling(hit, elationProbe)
        const output = hitOutput(hit)
        const crit = output === undefined ? critProbe.get(hit) : undefined
        const breakEfficiency = breakProbe.get(hit)
        const dotLanding = dotProbe.get(hit)
        list.push({
          damage: x.getHitRegisterValue(hit.registerIndex),
          ...(output !== undefined && { output }),
          ...(scaling !== undefined && { scaling }),
          ...(isElationDamage(hit) && { elation: true as const }),
          ...(crit !== undefined && { crit }),
          ...(breakEfficiency !== undefined && { breakEfficiency }),
          ...(dotLanding !== undefined && { dotLanding }),
        })
      }
    }
    if (extra.hits.length > 0) {
      hits[EXTRA_ABILITY] = extra.hits.map((hit) => {
        const scaling = hitScaling(hit, elationProbe)
        const crit = hit.outputTag === OutputTag.DAMAGE ? critProbe.get(hit) : undefined
        const breakEfficiency = breakProbe.get(hit)
        return {
          damage: x.getHitRegisterValue(hit.registerIndex),
          ...(scaling !== undefined && { scaling }),
          ...(isElationDamage(hit) && { elation: true as const }),
          ...(crit !== undefined && { crit }),
          ...(breakEfficiency !== undefined && { breakEfficiency }),
        }
      })
      damage[EXTRA_ABILITY] = hits[EXTRA_ABILITY].reduce((sum, hit) => sum + hit.damage, 0)
    }
    return { damage, hits, stats }
  }
}

/**
 * What a hit produces when it is not damage: Fribbels' `OutputTag` of the hit, as `HitResult.output`. A heal hit's register
 * holds the healed amount (`HealDamageFunction`, damageCalculator.ts:597-620: base heal x (1 + Outgoing Healing Boost) x
 * (1 + heal boost)), which is what `Battle.healAmount` reads.
 */
function hitOutput(hit: Hit): HitResult['output'] {
  switch (hit.outputTag) {
    case OutputTag.HEAL:
      return 'HEAL'
    case OutputTag.SHIELD:
      return 'SHIELD'
    case OutputTag.BUFF:
      return 'BUFF'
    default:
      return undefined
  }
}

/**
 * The multiple of ATK, HP and DEF Fribbels multiplies this hit by (damageCalculator.ts,
 * calculateInitialDamage), with the tick coefficient Additional DMG hits carry. Only the Crit,
 * Additional and (local fork, 2026-12-11) Dot damage functions are priced this way. A hit that adds a Break Effect term to
 * its ATK multiple, or that is not damage, has no plain multiple: undefined.
 *
 * Elation (docs/elation.md):
 * - An Elation DMG hit (`ElationDamageFunction`: 7535.107 x elationScaling x (1 + Elation) x ...) is priced per 100% of its
 *   `elationScaling`: damage is linear in it, so a part's `scaling` is the Elation DMG multiple the text gives (50% is 0.5).
 * - A Crit hit with an Elation term in its ATK multiple (Sparxie's Ultimate: "(0.6 x Elation + 50%) of ATK") has the multiple
 *   `atkScaling + elationAtkScaling x Elation`, with the Elation stat Fribbels used for that very hit (recorded by
 *   `withElationProbe`). A part then states the text's ATK multiple with the same Elation in it.
 */
/** Whether Fribbels tags the hit as Elation DMG (`DamageTag.ELATION` in its damage type mask), for `HitResult.elation`. */
function isElationDamage(hit: Hit): boolean {
  return hit.outputTag === OutputTag.DAMAGE && ((hit.damageType ?? 0) & DamageTag.ELATION) !== 0
}

function hitScaling(hit: Hit, elationProbe?: ElationProbe): number | undefined {
  if (hit.outputTag !== OutputTag.DAMAGE) return undefined
  let tick = 1
  if (hit.damageFunctionType === DamageFunctionType.Elation) {
    const elationScaling = (hit as ElationHit).elationScaling
    return elationScaling > 0 ? elationScaling : undefined
  }
  if (hit.damageFunctionType === DamageFunctionType.Crit) {
    if (hit.beScaling != null) return undefined
    if (hit.elationAtkScaling != null) {
      const elation = elationProbe?.get(hit)
      if (elation === undefined) return undefined
      return ((hit.atkScaling ?? 0) + hit.elationAtkScaling * elation) * tick + (hit.hpScaling ?? 0) + (hit.defScaling ?? 0)
    }
  } else if (hit.damageFunctionType === DamageFunctionType.Additional) {
    tick = hit.tickCoefficient ?? 1
  } else if (hit.damageFunctionType === DamageFunctionType.Dot) {
    // Local fork, 2026-12-11 (Jiaoqiu's Ashen Roast, DESIGN.md "Damage over time on enemies"): Fribbels' `DotDamageFunction`
    // (damageCalculator.ts ~211-235) is the multipliers x `calculateInitialDamage` (ATK x atkScaling + HP x hpScaling + DEF x
    // defScaling) x its landing chance x the tick coefficient, so it is linear in the multiple too.
    tick = hit.tickCoefficient ?? 1
  } else if (hit.damageFunctionType === DamageFunctionType.HealTally) {
    // Damage = a referenced heal hit's value x healTallyScaling x the damage multipliers (Fribbels'
    // HealTallyDamageFunction, damageCalculator.ts ~725-745). Its multiple is healTallyScaling, so damage per
    // unit is the referenced heal value with this hit's multipliers (Hyacine's Little Ica, Rainclouds).
    return (hit as HealTallyHit).healTallyScaling
  } else {
    return undefined
  }
  return ((hit.atkScaling ?? 0) + (hit.hpScaling ?? 0) + (hit.defScaling ?? 0)) * tick
}

/** Per Crit hit with an Elation term in its ATK multiple, the Elation stat Fribbels priced it with. */
type ElationProbe = Map<Hit, number>

/**
 * Records, for every Crit hit with an Elation term in its ATK multiple (`elationAtkScaling`), the Elation stat Fribbels reads for it
 * (`calculateInitialDamage`, damageCalculator.ts ~1043: `x.getValue(StatKey.ELATION, hitIndex, scalingEntityIndex)`), so the hit's
 * multiple can be reported (`hitScaling`). Fribbels' stat container is overwritten action by action, so the value can only be read
 * while that hit is being priced: the Crit damage function's `apply` is wrapped for the duration of one synchronous simulation and
 * restored in `finally`, as `withExtraHits` and `withTraceOverrides` do. It only reads; no number changes.
 */
function withElationProbe<T>(probe: ElationProbe, crits: CritProbe, breaks: BreakProbe, dots: DotProbe, run: () => T): T {
  // The damage functions whose price has a crit multiplier (damageCalculator.ts: `getCritMultiplier` in Crit, HealTally and Elation,
  // `getAdditionalCritMultiplier` in Additional). The same wrap records each hit's CRIT Rate and CRIT DMG (`HitResult.crit`).
  const wrapped = [DamageFunctionType.Crit, DamageFunctionType.Additional, DamageFunctionType.HealTally, DamageFunctionType.Elation]
    .map((type) => ({ type, fn: getDamageFunction(type), original: getDamageFunction(type).apply }))
  for (const { type, fn, original } of wrapped) {
    fn.apply = (x, action, hitIndex, context) => {
      const hit = action.hits![hitIndex]!
      if (type === DamageFunctionType.Crit && (hit as CritHit).elationAtkScaling != null) {
        probe.set(hit, x.getValue(StatKey.ELATION, hitIndex, hit.scalingEntityIndex ?? hit.sourceEntityIndex ?? 0))
      }
      crits.set(hit, critOf(x, hit, hitIndex, type))
      // The hit's Weakness Break Efficiency: action plus hit level of its SOURCE entity, so a memosprite's hit reads the memosprite's
      // own (Fribbels' TargetTag.Memosprite buffs; framework review EV #26). Read here because the container is reused per action.
      breaks.set(hit, x.getValue(StatKey.BREAK_EFFICIENCY_BOOST, hitIndex, hit.sourceEntityIndex ?? 0))
      return original(x, action, hitIndex, context)
    }
  }
  // A DoT hit's landing factor (`HitResult.dotLanding`, framework review JQ #7): recorded only; a DoT has no crit and no toughness.
  const dotFn = getDamageFunction(DamageFunctionType.Dot)
  const dotOriginal = dotFn.apply
  dotFn.apply = (x, action, hitIndex, context) => {
    dots.set(action.hits![hitIndex]!, dotLandingOf(x, action.hits![hitIndex] as DotHit, hitIndex, context.enemyEffectResistance))
    return dotOriginal(x, action, hitIndex, context)
  }
  try {
    return run()
  } finally {
    for (const { fn, original } of wrapped) fn.apply = original
    dotFn.apply = dotOriginal
  }
}

/** Per hit that can crit, the CRIT Rate and CRIT DMG Fribbels priced it with (`HitResult.crit`). */
type CritProbe = Map<Hit, { rate: number, dmg: number }>

/** Per hit priced by a probed damage function, the Weakness Break Efficiency of its source entity (`HitResult.breakEfficiency`). */
type BreakProbe = Map<Hit, number>

/** Per DoT hit, the landing factor Fribbels multiplied its price by (`HitResult.dotLanding`). */
type DotProbe = Map<Hit, number>

/**
 * A DoT hit's landing factor exactly as Fribbels computes it (damageCalculator.ts `calculateEhrMultiFromHit`, not exported, so
 * restated here): min(1, base chance x (1 + EHR) x (1 - enemy Effect RES + Effect RES PEN)), with its `dotSplit` / `dotStacks` form.
 */
function dotLandingOf(x: Parameters<ReturnType<typeof getDamageFunction>['apply']>[0], hit: DotHit, hitIndex: number, enemyEffectRes: number): number {
  const ehr = x.getValue(StatKey.EHR, hitIndex)
  const effResPen = x.getValue(StatKey.EFFECT_RES_PEN, hitIndex)
  const chance = Math.min(1, hit.dotBaseChance * (1 + ehr) * (1 - enemyEffectRes + effResPen))
  const split = hit.dotSplit ?? 0
  const stacks = hit.dotStacks ?? 1
  return split ? (1 + split * chance * (stacks - 1)) / (1 + split * (stacks - 1)) : chance
}

/**
 * A hit's CRIT Rate (capped at 1) and CRIT DMG exactly as Fribbels reads them while pricing it (damageCalculator.ts
 * `getCritMultiplier` / `getAdditionalCritMultiplier`: the attacker's CR + CR_BOOST and CD + CD_BOOST at this hit, or an Additional
 * hit's own `crOverride` / `cdOverride`).
 */
function critOf(x: Parameters<ReturnType<typeof getDamageFunction>['apply']>[0], hit: Hit, hitIndex: number, type: DamageFunctionType): { rate: number, dmg: number } {
  const add = type === DamageFunctionType.Additional ? hit as AdditionalHit : undefined
  const rate = add?.crOverride != null ? add.crOverride : Math.min(1, x.getValue(StatKey.CR, hitIndex) + x.getValue(StatKey.CR_BOOST, hitIndex))
  const dmg = add?.cdOverride != null ? add.cdOverride : x.getValue(StatKey.CD, hitIndex) + x.getValue(StatKey.CD_BOOST, hitIndex)
  return { rate, dmg }
}

/**
 * One run of Fribbels' simulation. A benchmark build goes through its stat simulation, the same call
 * its own tests make. Scanned relics go through `simulateBuild` directly with the relics the importer
 * read, the call its character preview and optimizer make for a character's real relics. Both end in
 * the same function, so the two paths differ only in where the relic stats come from.
 */
function simulate(
  form: Form,
  build: KernelBuild,
  injectedBuffs?: readonly InjectedBuff[],
  extraHits?: readonly ExtraHit[],
  characterId?: string,
  units: readonly KernelUnit[] = [],
) {
  const extra: ExtraHitSlot = { hits: [] }
  const context = withTraceOverrides(units, () => withUnboundedCounts(form, () => withoutAshblazingFinalizer(characterId, () =>
    extraHits !== undefined && extraHits.length > 0
      ? withExtraHits(characterId!, extraHits, extra, () => generateContext(form))
      : generateContext(form))))
  injectBuffs(context, injectedBuffs ?? [])
  if (isScannedBuild(build)) {
    for (const action of context.allActions) resetConditionalState(action)
    const { x, actionDamage } = simulateBuild(scannedRelicsByPart(build), context, null)
    return { x, actionDamage, context, extra }
  }
  return { ...simulateBenchmark(form, build, context), context, extra }
}

/**
 * Switches the units' locked minor traces off for the duration of `run` (K15). Fribbels reads them in `generateContext`
 * (`calculateCustomTraces`, calculateContext.ts:127) from the scoring store's per-character override
 * `traces.deactivated`, which is process-global rather than part of the form, so the previous overrides are put back in `finally`
 * (NouSR is single-threaded and `generateContext` is synchronous). Units with no locked trace leave the store alone.
 */
function withTraceOverrides<T>(units: readonly KernelUnit[], run: () => T): T {
  const wanted = units.filter((u) => u.deactivatedTraces !== undefined && u.deactivatedTraces.length > 0)
  if (wanted.length === 0) return run()
  const store = useScoringStore.getState()
  const previous = store.scoringMetadataOverrides
  const next = { ...previous } as Record<string, (typeof previous)[keyof typeof previous]>
  for (const unit of wanted) {
    next[unit.characterId] = { ...next[unit.characterId], traces: { deactivated: [...unit.deactivatedTraces!] } }
  }
  store.setScoringMetadataOverrides(next as typeof previous)
  try {
    return run()
  } finally {
    useScoringStore.getState().setScoringMetadataOverrides(previous)
  }
}

/**
 * The Ashblazing Grand Duke (4 pieces) is priced from the stack count the request sends (`setConditionals`, NouSR's set module
 * `src/equipment/ashblazingGrandDuke.ts`) and nothing else (local fork, 2026-12-06; framework review-herta-1013.md item 1).
 *
 * Fribbels' set effect adds ATK% = 6% x that count to every hit, and then about 55 characters' own `finalizeCalculations`
 * (`boostAshblazingAtkContainer`, `boostUltAshblazingAtk`) add `(hitMulti - 0.06 x count) x base ATK` to their Follow-Up DMG: they
 * REPLACE the count with Fribbels' own model of one fresh Follow-Up (its stacks building over the character's standard hits, from
 * enemy-count tables, some of which only have 1, 3 and 5 enemies and give NaN for 2 or 4). With that in place a kit that splits one
 * Follow-Up into several attacks (Herta's Talent loop, Jing Yuan's Lightning-Lord) priced every attack as the first hits of a new
 * Follow-Up, and the module's count did nothing on Follow-Up DMG. Of the roster kits, these finalizers belong to Herta, Jing Yuan,
 * Acheron, Dan Heng PT, Rin Tohsaka (Follow-Up DMG) and Archer, Silver Wolf (buffed), Anaxa, The Herta, Sparxie (Follow-Up DMG of their
 * Ultimate action). The finalizer still runs, but with the 4-piece match hidden from it for the call, so its Ashblazing branch is
 * skipped (`relic4p` reads `x.c.setMatches.relic4pSet`; no finalizer reads another 4-piece set, and none can match while Ashblazing is
 * the 4-piece set). Attackers without 4 pieces of the set are untouched.
 */
const ASHBLAZING_4P = RelicSetKeyToIndex[SetKeys.TheAshblazingGrandDuke]

function withoutAshblazingFinalizer<T>(characterId: string | undefined, run: () => T): T {
  if (characterId === undefined) return run()
  const original = characterOptionMapping[characterId as CharacterId]
  if (original === undefined) return run()
  characterOptionMapping[characterId as CharacterId] = (eidolon, withContent, ex) => {
    const controller = original(eidolon, withContent, ex)
    const finalize = controller.finalizeCalculations
    if (finalize === undefined) return controller
    return {
      ...controller,
      finalizeCalculations: (x, action, context) => {
        // Typed read-only in Fribbels; a plain object that this call restores in `finally`.
        const matches = x.c.setMatches as { relic4pSet: number }
        if (matches.relic4pSet !== ASHBLAZING_4P) return finalize(x, action, context)
        matches.relic4pSet = -1
        try {
          return finalize(x, action, context)
        } finally {
          matches.relic4pSet = ASHBLAZING_4P
        }
      },
    }
  }
  try {
    return run()
  } finally {
    characterOptionMapping[characterId as CharacterId] = original
  }
}

/**
 * Slider ids whose value is a game count with no upper bound: the Punchline taken into account and Certified Banger points
 * (framework ledger 160). Fribbels' sliders cap them for its UI (`punchlineStacks` 100; `certifiedBangerStacks` 200 for Silver
 * Wolf LV.999, Yao Guang, Sparxie and the Elation Trailblazer, 75 for Pearl; `teammateCertifiedBangerStacks` 200), and
 * `generateComboConditionals` (combo/comboInitializers.ts) clamps the request's value to the slider before any hit reads it, so a
 * kit that sent 155 Punchline was priced at 100. The game has no such bound: Certified Banger is the stacked property
 * `ElationEchoPoint` (StageAbility_Elation.json `MBattleEvent_Elation_ElationEchoPointBuff`, `StackProperty`; the global template
 * `AddElationEchoPoint` adds without a limit), the Punchline listener's range is 0-9999 (`OnElationPointChange`), and the only cap in
 * any text is Pearl's ("has a max limit of" 50), which her conditional applies itself (Pearl.ts `Math.min(r.certifiedBangerStacks,
 * 50 | 75)`) and her kit too. Every text-capped effect that reads these counts applies its own `Math.min` (Sparxie's CRIT DMG, E1 and
 * E6; Evanescia's E6), so lifting the slider's maximum changes only the uncapped readings. Upstream raised two of these sliders
 * (Silver Wolf LV.999 1000, Yao Guang 400) and keeps Punchline at 100.
 */
const UNBOUNDED_COUNT_IDS: ReadonlySet<string> = new Set(['punchlineStacks', 'certifiedBangerStacks', 'teammateCertifiedBangerStacks'])

function withoutCountMaxima(items: ContentItem[]): ContentItem[] {
  return items.map((item) => (item.formItem === 'slider' && UNBOUNDED_COUNT_IDS.has(item.id) ? { ...item, max: Number.POSITIVE_INFINITY } : item))
}

/**
 * Lifts the slider maximum of the unbounded counts (`UNBOUNDED_COUNT_IDS`) for every character of the form, as its own content and
 * as a teammate's, for the duration of `run`. Restores the registry in `finally` (NouSR is single-threaded; see `withExtraHits`).
 */
function withUnboundedCounts<T>(form: Form, run: () => T): T {
  const ids = new Set<string>()
  if (form.characterId) ids.add(String(form.characterId))
  for (const slot of TEAMMATE_SLOTS) {
    const id = form[slot]?.characterId
    if (id) ids.add(String(id))
  }
  const originals = new Map<CharacterId, (typeof characterOptionMapping)[CharacterId]>()
  for (const id of ids) {
    const original = characterOptionMapping[id as CharacterId]
    if (original === undefined) continue
    originals.set(id as CharacterId, original)
    characterOptionMapping[id as CharacterId] = (eidolon, withContent, ex) => {
      const controller = original(eidolon, withContent, ex)
      const content = controller.content
      const teammateContent = controller.teammateContent
      return {
        ...controller,
        content: () => withoutCountMaxima(content()),
        ...(teammateContent !== undefined ? { teammateContent: () => withoutCountMaxima(teammateContent()) } : {}),
      }
    }
  }
  try {
    return run()
  } finally {
    for (const [id, original] of originals) characterOptionMapping[id] = original
  }
}

/** The extra hits as Fribbels hit objects, in the request's order, once `generateContext` has built them. */
interface ExtraHitSlot {
  hits: Hit[]
}

const EXTRA_HIT_ELEMENTS: Record<string, ElementTag> = {
  Physical: ElementTag.Physical,
  Fire: ElementTag.Fire,
  Ice: ElementTag.Ice,
  Lightning: ElementTag.Lightning,
  Wind: ElementTag.Wind,
  Quantum: ElementTag.Quantum,
  Imaginary: ElementTag.Imaginary,
}

/**
 * Adds the request's extra hits (K23) to the attacker's actions, through the extension point Fribbels' own light cones use for
 * the same thing (Hidden Shadow pushes a `HitDefinitionBuilder.standardAdditional()` hit onto an action: an `actionModifiers`
 * entry). `generateContext` builds the action list, the hit registers and the stat containers in one pass, and collects the
 * character's modifiers inside it, so a hit cannot be appended afterwards; instead the attacker's controller factory is wrapped
 * for the duration of that one synchronous call and restored in `finally`.
 *
 * An 'ADDITIONAL' extra hit is a standard Additional DMG hit (`standardAdditional()`), so it is priced with the attacker's own
 * ATK/HP/DEF, CRIT, element and buffs, including the hit-level buffs aimed at Additional DMG; with `source: 'memosprite'` (local fork,
 * 2026-12-11) its `sourceEntity` is the attacker's memosprite entity (that entity's buffs and CRIT) and its `scalingEntity` the attacker's
 * primary entity (the stat it scales on). An 'ELATION' extra hit is an Elation
 * DMG hit built as Fribbels' Pearl builds her Elation Skill procs (`HitDefinitionBuilder.elation()`, damage type ELATION, its
 * `elationScaling` and `punchlineStacks`, no toughness), priced by Fribbels' Elation damage function with the attacker's Elation,
 * Merrymake, CRIT and the hit-level buffs aimed at Elation DMG. It is put on the default action of ability
 * kind BREAK (the last default action when there is none): of Fribbels' actions that is the one least likely to carry buffs
 * the damage should not get (its action-level buffs are Break's). The hit is `recorded(false)`, so the host action's own
 * total in `damage` does not change, and the adapter takes it out of the host's hit list and reports it as ability EXTRA.
 */
function withExtraHits<T>(characterId: string, extraHits: readonly ExtraHit[], slot: ExtraHitSlot, run: () => T): T {
  const ids = new Set<string>()
  for (const hit of extraHits) {
    const name = `Extra hit "${hit.id}"`
    if (ids.has(hit.id)) throw new Error(`${name}: the id is used twice in one request`)
    ids.add(hit.id)
    if (hit.damageType === 'ADDITIONAL') {
      if (hit.scalingStat !== 'ATK' && hit.scalingStat !== 'HP' && hit.scalingStat !== 'DEF') {
        throw new Error(`${name}: scaling stat must be 'ATK', 'HP' or 'DEF', got ${String(hit.scalingStat)}`)
      }
      if (hit.source !== undefined && hit.source !== 'memosprite') {
        throw new Error(`${name}: source must be 'memosprite' or left out, got ${String(hit.source)}`)
      }
    } else if (hit.damageType === 'ELATION') {
      if (typeof hit.punchline !== 'number' || !Number.isFinite(hit.punchline) || hit.punchline < 0) {
        throw new Error(`${name}: punchline must be a number of 0 or more, got ${String(hit.punchline)}`)
      }
    } else {
      throw new Error(`${name}: damage type must be 'ADDITIONAL' or 'ELATION', got ${String((hit as { damageType?: unknown }).damageType)}`)
    }
    if (typeof hit.multiple !== 'number' || !Number.isFinite(hit.multiple) || hit.multiple <= 0) {
      throw new Error(`${name}: multiple must be a positive number, got ${String(hit.multiple)}`)
    }
    if (hit.element !== undefined && !Object.hasOwn(EXTRA_HIT_ELEMENTS, hit.element)) {
      throw new Error(`${name}: unknown element "${String(hit.element)}". Known: ${Object.keys(EXTRA_HIT_ELEMENTS).join(', ')}`)
    }
  }

  const original = characterOptionMapping[characterId as CharacterId]
  if (original === undefined) throw new Error(`Unknown character id "${characterId}"`)
  /**
   * For a hit with `source: 'memosprite'` (local fork, 2026-12-11): the names of the attacker's memosprite entity (the hit's
   * `sourceEntity`, whose buffs it takes) and of its primary entity (the `scalingEntity`, whose stat it scales on), from the
   * character's own `entityDefinition`.
   */
  const memospriteEntities = (controller: ReturnType<typeof original>, action: Parameters<ActionModifier['modify']>[0], context: Parameters<ActionModifier['modify']>[1]) => {
    const definitions = Object.entries(controller.entityDefinition(action, context))
    const memosprites = definitions.filter(([, d]) => d.memosprite === true).map(([n]) => n)
    const primary = definitions.filter(([, d]) => d.primary === true).map(([n]) => n)
    if (memosprites.length !== 1 || primary.length !== 1) {
      throw new Error(
        `Extra hit with source 'memosprite': character ${characterId} declares ${memosprites.length} memosprite and ${primary.length} primary entities in Fribbels (needs exactly one of each)`,
      )
    }
    return { source: memosprites[0]!, scaling: primary[0]! }
  }
  const modifier = (controller: ReturnType<typeof original>): ActionModifier => ({
    modify: (action, context, self) => {
      // The attacker's own actions only (a teammate of the same character gets none), and only the default ones.
      if (self.isTeammate || !action.actionIdentifier.startsWith('Default')) return
      const declared = context.actionDeclarations as string[]
      const breakIndex = declared.indexOf(AbilityKind.BREAK)
      const hostIndex = breakIndex >= 0 ? breakIndex : declared.length - 1
      if (action.actionIndex !== hostIndex) return
      const element = ElementTag[context.element as keyof typeof ElementTag]
      for (const extraHit of extraHits) {
        const hitElement = extraHit.element !== undefined ? EXTRA_HIT_ELEMENTS[extraHit.element]! : element
        let hit: Hit
        if (extraHit.damageType === 'ELATION') {
          // The builder Fribbels' own Elation kits use for an extra Elation DMG hit (Pearl.ts: her Elation Skill proc and the one
          // her actionModifiers push onto an ally's Elation Skill), with no toughness.
          hit = HitDefinitionBuilder.elation()
            .damageType(DamageTag.ELATION)
            .damageElement(hitElement)
            .elationScaling(extraHit.multiple)
            .punchlineStacks(extraHit.punchline)
            .toughnessDmg(0)
            .recorded(false)
            .build() as Hit
        } else {
          const builder = HitDefinitionBuilder.standardAdditional().damageElement(hitElement).recorded(false)
          if (extraHit.source === 'memosprite') {
            const entities = memospriteEntities(controller, action, context)
            builder.sourceEntity(entities.source).scalingEntity(entities.scaling)
          }
          if (extraHit.scalingStat === 'ATK') builder.atkScaling(extraHit.multiple)
          else if (extraHit.scalingStat === 'HP') builder.hpScaling(extraHit.multiple)
          else builder.defScaling(extraHit.multiple)
          hit = builder.build() as Hit
        }
        action.hits!.push(hit)
        slot.hits.push(hit)
      }
    },
  })
  characterOptionMapping[characterId as CharacterId] = (eidolon, withContent, ex) => {
    const controller = original(eidolon, withContent, ex)
    const base = controller.actionModifiers
    return { ...controller, actionModifiers: () => [...base(), modifier(controller)] }
  }
  try {
    const result = run()
    if (slot.hits.length !== extraHits.length) {
      throw new Error(`Extra hits were not added to the attacker's default actions (added ${slot.hits.length} of ${extraHits.length})`)
    }
    return result
  } finally {
    characterOptionMapping[characterId as CharacterId] = original
  }
}

/**
 * NouSR stat to Fribbels' stat key (config/statsConfig.ts, `newStatsConfig`; keys.ts: `StatKey`).
 * Percent stats of ATK, HP, DEF and SPD are separate keys from the flat ones.
 */
const INJECTED_STAT_KEYS: Record<InjectedStat, number> = {
  DMG_PERCENT: StatKey.BOOST,
  CRIT_RATE: StatKey.CR,
  CRIT_DMG: StatKey.CD,
  RES_PEN: StatKey.RES_PEN,
  DEF_PEN: StatKey.DEF_PEN,
  VULNERABILITY: StatKey.VULNERABILITY,
  TRUE_DMG: StatKey.TRUE_DMG_MODIFIER,
  FINAL_DMG: StatKey.FINAL_DMG_BOOST,
  /** Never sent to the kernel: the battle applies it after (the check in `injectBuffs`). */
  FINAL_DMG_MULTIPLY: StatKey.FINAL_DMG_BOOST,
  BREAK_EFFECT: StatKey.BE,
  EFFECT_HIT_RATE: StatKey.EHR,
  ATK_PERCENT: StatKey.ATK_P,
  HP_PERCENT: StatKey.HP_P,
  DEF_PERCENT: StatKey.DEF_P,
  SPD_PERCENT: StatKey.SPD_P,
  ATK: StatKey.ATK,
  HP: StatKey.HP,
  DEF: StatKey.DEF,
  SPD: StatKey.SPD,
  UNCONVERTIBLE_ATK: StatKey.UNCONVERTIBLE_ATK_BUFF,
  UNCONVERTIBLE_HP: StatKey.UNCONVERTIBLE_HP_BUFF,
  UNCONVERTIBLE_DEF: StatKey.UNCONVERTIBLE_DEF_BUFF,
  UNCONVERTIBLE_SPD: StatKey.UNCONVERTIBLE_SPD_BUFF,
  UNCONVERTIBLE_CRIT_RATE: StatKey.UNCONVERTIBLE_CR_BUFF,
  UNCONVERTIBLE_CRIT_DMG: StatKey.UNCONVERTIBLE_CD_BUFF,
  UNCONVERTIBLE_BREAK_EFFECT: StatKey.UNCONVERTIBLE_BE_BUFF,
  UNCONVERTIBLE_EFFECT_HIT_RATE: StatKey.UNCONVERTIBLE_EHR_BUFF,
  UNCONVERTIBLE_ELATION: StatKey.UNCONVERTIBLE_ELATION_BUFF,
  // Local fork (2026-12-05): the stage buffs of src/modes (Finality's Axiom). Fribbels' own characters buff these keys the same way
  // (AeonAha: x.buff(StatKey.ELATION / MERRYMAKING, ...)); BREAK_EFFICIENCY_BOOST is what `stats.breakEfficiency` reports (K7).
  ELATION: StatKey.ELATION,
  MERRYMAKING: StatKey.MERRYMAKING,
  BREAK_EFFICIENCY: StatKey.BREAK_EFFICIENCY_BOOST,
}

/** NouSR damage type to Fribbels' `DamageTag` (config/tag.ts). */
const INJECTED_DAMAGE_TAGS: Record<InjectedDamageType, DamageTag> = {
  BASIC: DamageTag.BASIC,
  SKILL: DamageTag.SKILL,
  ULT: DamageTag.ULT,
  FUA: DamageTag.FUA,
  DOT: DamageTag.DOT,
  BREAK: DamageTag.BREAK,
  SUPER_BREAK: DamageTag.SUPER_BREAK,
  MEMO: DamageTag.MEMO,
  ADDITIONAL: DamageTag.ADDITIONAL,
  ELATION: DamageTag.ELATION,
  ASSIST: DamageTag.ASSIST,
}

/**
 * Adds the request's injected buffs to every action's precomputed stats, after `generateContext` and
 * before the simulation reads them (`simulateBuild` copies `action.precomputedStats` in with
 * `setPrecompute`, simulateBuild.ts:160 and :221, on both the benchmark and the scanned-relic path).
 * This is the same call Fribbels' own characters make: `x.buff(stat, value, x.targets(..).source(..))`.
 *
 * A stat Fribbels keeps only per action (the percent stats, the UNCONVERTIBLE_* companions) cannot
 * take a damage type filter: `internalBuff` throws for it (computedStatsContainer.ts:511-519), so that
 * is checked here and named. An ability kind filter works on every stat (computedStatsContainer.ts:490).
 */
function injectBuffs(context: ReturnType<typeof generateContext>, buffs: readonly InjectedBuff[]): void {
  const abilityKinds = new Set<string>(Object.values(AbilityKind))
  const resolved = buffs.map((buff) => {
    const name = describeBuff(buff)
    const key = Object.hasOwn(INJECTED_STAT_KEYS, buff.stat) ? INJECTED_STAT_KEYS[buff.stat] : undefined
    if (buff.stat === 'FINAL_DMG_MULTIPLY') {
      throw new Error(`Injected buff ${name}: FINAL_DMG_MULTIPLY is applied by the battle after the kernel (Battle.priceWorld), not sent to it`)
    }
    if (key === undefined) {
      throw new Error(`Injected buff ${name}: unknown stat "${String(buff.stat)}". Known: ${Object.keys(INJECTED_STAT_KEYS).join(', ')}`)
    }
    if (typeof buff.value !== 'number' || !Number.isFinite(buff.value)) {
      throw new Error(`Injected buff ${name}: value must be a finite number, got ${String(buff.value)}`)
    }
    if (buff.target !== 'self' && buff.target !== 'team' && buff.target !== 'selfAndMemosprite') {
      throw new Error(`Injected buff ${name}: target must be 'self', 'team' or 'selfAndMemosprite', got ${String(buff.target)}`)
    }
    if (buff.abilityKind !== undefined && !abilityKinds.has(buff.abilityKind)) {
      throw new Error(`Injected buff ${name}: unknown ability kind "${buff.abilityKind}". Known: ${[...abilityKinds].join(', ')}`)
    }
    let damageTag: DamageTag | undefined
    if (buff.damageType !== undefined) {
      damageTag = Object.hasOwn(INJECTED_DAMAGE_TAGS, buff.damageType) ? INJECTED_DAMAGE_TAGS[buff.damageType] : undefined
      if (damageTag === undefined) {
        throw new Error(`Injected buff ${name}: unknown damage type "${String(buff.damageType)}". Known: ${Object.keys(INJECTED_DAMAGE_TAGS).join(', ')}`)
      }
      if (AToHKey[key as keyof typeof AToHKey] === undefined) {
        throw new Error(
          `Injected buff ${name}: Fribbels keeps ${buff.stat} per action, not per hit, so it cannot be limited to a damage type. ` +
            'Limit it by abilityKind instead, or drop the filter.',
        )
      }
    }
    return { buff, key, damageTag }
  })

  for (const { buff, key, damageTag } of resolved) {
    if (buff.value === 0) continue
    const target = buff.target === 'team' ? TargetTag.FullTeam : buff.target === 'selfAndMemosprite' ? TargetTag.SelfAndMemosprite : TargetTag.SelfAndPet
    for (const action of context.allActions) {
      const x = action.precomputedStats
      // The builder is one shared object that `x.targets` resets, so each filter is chained fresh.
      let config = x.targets(target) as any
      if (buff.abilityKind !== undefined) config = config.actionKind(buff.abilityKind)
      if (damageTag !== undefined) config = config.damageType(damageTag)
      x.buff(key as any, buff.value, config.source(Source.NONE))
    }
  }
}

function describeBuff(buff: InjectedBuff): string {
  const { label, ...rest } = buff
  return `${label !== undefined ? `"${label}" ` : ''}${JSON.stringify(rest)}`
}

function simulateBenchmark(form: Form, build: BenchmarkBuild, context: ReturnType<typeof generateContext>) {
  const simulation = {
    simType: StatSimTypes.SubstatRolls,
    request: {
      simRelicSet1: build.relicSet1,
      simRelicSet2: build.relicSet2,
      simOrnamentSet: build.ornamentSet,
      simBody: build.body,
      simFeet: build.feet,
      simPlanarSphere: build.planarSphere,
      simLinkRope: build.linkRope,
      stats: build.substatRolls,
    },
  } as Simulation

  // K14d: roll values go in only when the build sets them; Fribbels' own defaults (1, 2.6) stay otherwise.
  // (Spreading an undefined would overwrite its default.)
  const params = {
    ...(build.rollQuality !== undefined && { quality: build.rollQuality }),
    ...(build.speedRollValue !== undefined && { speedRollValue: build.speedRollValue }),
  }
  const result = runStatSimulations([simulation], form, context, params)[0]!
  return { x: result.x, actionDamage: result.actionDamage }
}

function unitForm(unit: KernelUnit, asTeammate: boolean): Form {
  const metadata = getGameMetadata()
  if (!(unit.characterId in metadata.characters)) throw new Error(`Unknown character id "${unit.characterId}"`)
  if (!(unit.lightConeId in metadata.lightCones)) throw new Error(`Unknown light cone id "${unit.lightConeId}"`)

  // A teammate slot is a `Teammate` (ids, levels, conditionals), not a whole form: Fribbels' generateTeammateForm gives those fields
  // the values generateFullDefaultForm(..., teammate = true) gives them (local Fribbels patch F6: PATCHES.md).
  const form = asTeammate
    ? generateTeammateForm(unit.characterId as CharacterId, unit.lightConeId as LightConeId, unit.eidolon, unit.superimposition, unit.ex ?? 0) as Form
    : generateFullDefaultForm(
      unit.characterId as CharacterId,
      unit.lightConeId as LightConeId,
      unit.eidolon,
      unit.superimposition,
      asTeammate,
      unit.ex ?? 0,
    )
  const role = asTeammate ? 'teammate' : 'attacker'
  overlay(form.characterConditionals, unit.characterConditionals, `character ${unit.characterId} as ${role}`)
  // A light cone's passive works only for a wearer of its Path, and Fribbels' form then has no light cone conditionals at all. The
  // wearer's module cannot know that (it sees the kit, not the game's Path), so its switches are dropped here rather than refused
  // (Dan Heng PT, Preservation, wearing In the Name of the World, Nihility, on the 2026-12-04 account). They are still checked
  // against the keys the cone has for a wearer of its own Path, so a typo is refused either way.
  const characters = metadata.characters as Record<string, { path?: string }>
  const lightConePath = (metadata.lightCones as Record<string, { path?: string }>)[unit.lightConeId]?.path
  const characterPath = characters[unit.characterId]?.path
  const samePath = lightConePath === undefined || characterPath === undefined || lightConePath === characterPath
  if (samePath || Object.keys(form.lightConeConditionals).length > 0) {
    overlay(form.lightConeConditionals, unit.lightConeConditionals, `light cone ${unit.lightConeId} as ${role}`)
  } else {
    const wearerOfPath = Object.keys(characters).find((id) => characters[id]?.path === lightConePath)
    const own = wearerOfPath === undefined
      ? {}
      : generateFullDefaultForm(wearerOfPath as CharacterId, unit.lightConeId as LightConeId, 0, unit.superimposition, asTeammate, 0).lightConeConditionals
    overlay({ ...own }, unit.lightConeConditionals, `light cone ${unit.lightConeId} as ${role} (on a wearer of another Path: no effect)`)
  }
  return form
}

function teammateForm(teammate: KernelTeammate): Teammate {
  // Fribbels' own tests pass a full default form in the teammate slot; do the same.
  const form = unitForm(teammate, true) as Form & Teammate
  if (teammate.teamRelicSet !== undefined) form.teamRelicSet = teammate.teamRelicSet
  if (teammate.teamOrnamentSet !== undefined) form.teamOrnamentSet = teammate.teamOrnamentSet
  return form
}

/** Fribbels ignores a conditional it does not know, which would hide a typo as wrong damage. */
function overlay(defaults: ConditionalValues, overrides: ConditionalValues | undefined, owner: string): void {
  for (const [key, value] of Object.entries(overrides ?? {})) {
    if (!(key in defaults)) {
      throw new Error(`Unknown conditional "${key}" for ${owner}. Known: ${Object.keys(defaults).join(', ') || '(none)'}`)
    }
    defaults[key] = value
  }
}
