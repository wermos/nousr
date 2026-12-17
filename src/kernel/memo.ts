/**
 * A memo of kernel answers that outlives one battle (local fork, 2026-12-06; framework/optimizer/perf-2026-12.md).
 *
 * Why: the kernel is ~83% of a battle's time (profile of a Starward PF run: `FribbelsKernel.actionDamage`, mostly Fribbels'
 * `generateContext`). The battle already caches answers by request within one battle (`Battle.askKernel`); a process that runs
 * many battles (the optimizer's sim workers: the same team at five enemy-HP scales, the same build with one relic changed) asks
 * many of the same requests again in the next battle. This memo answers those from the first battle's result.
 *
 * Exact by construction: a request is keyed by its JSON text, as `Battle.askKernel` keys it (with the build's text swapped for an
 * id one-to-one, `memoizeKernel`), and a kernel answer depends on
 * the request only (DamageKernel's contract; FribbelsKernel builds a fresh Fribbels context per call and restores every global it
 * touches in `finally`; the conditional controllers Fribbels keeps across calls are pure functions of their arguments, PATCHES.md F7). The answer object is shared, as it already is within a battle (the battle copies before it changes
 * anything: `scaleDamage`, `withoutImmune`, `mixResults`, `combatStats`). `basicStats` is memoized the same way (unit + build).
 * Results are bit-for-bit those of the bare kernel: checked by memo.test.ts (fake kernel), the real-kernel integration test,
 * `run.cjs --check` and the optimizer's before/after runs (perf-2026-12.md).
 *
 * Bounded: at most `maxEntries` answers per kind; when full, the least recently used half is dropped, so memory stays flat in a
 * long run. A dropped entry is only recomputed, never wrong.
 */
import type { BasicStats, DamageRequest, DamageResult, KernelBuild, KernelUnit, ScenarioKernel } from './types'

export interface MemoStats {
  actionDamage: { hits: number, misses: number, size: number }
  basicStats: { hits: number, misses: number, size: number }
}

/** A key -> value map that keeps at most `max` entries, dropping the least recently used half when full. */
class BoundedMemo<V> {
  private readonly map = new Map<string, V>()
  hits = 0
  misses = 0
  constructor(private readonly max: number) {
    if (!(Number.isInteger(max) && max > 0)) throw new Error(`memo size must be a positive whole number, got ${max}`)
  }

  get size(): number {
    return this.map.size
  }

  getOrCompute(key: string, compute: () => V): V {
    const known = this.map.get(key)
    if (known !== undefined) {
      this.hits += 1
      // Most recently used last (a Map iterates in insertion order), so the drop below takes the least recently used.
      this.map.delete(key)
      this.map.set(key, known)
      return known
    }
    this.misses += 1
    const value = compute()
    if (this.map.size >= this.max) {
      let drop = Math.ceil(this.max / 2)
      for (const k of this.map.keys()) {
        if (drop-- <= 0) break
        this.map.delete(k)
      }
    }
    this.map.set(key, value)
    return value
  }
}

/** Default bound per kind: ~5 KB per answer with its key at the optimizer's request sizes, so ~60 MB per process (perf-2026-12.md). */
export const DEFAULT_MEMO_ENTRIES = 12000

/**
 * `inner` with its `actionDamage` and `basicStats` answers memoized across calls (and so across battles). `characterId` and
 * `scanSource` pass through. `memoStats()` reports hits and misses.
 *
 * The key is the request's JSON with the build (six relics, about half of the text) replaced by a short id: one id per distinct
 * build JSON, so two keys are equal exactly when the requests' JSON texts are. The id is remembered per build object, so a build
 * must not be changed after it was sent: the rule FribbelsKernel already relies on (`scannedRelicsByPart` parses a build object once).
 */
export function memoizeKernel<K extends ScenarioKernel>(inner: K, maxEntries = DEFAULT_MEMO_ENTRIES): ScenarioKernel & { memoStats(): MemoStats } {
  const damage = new BoundedMemo<DamageResult>(maxEntries)
  const basic = new BoundedMemo<BasicStats>(maxEntries)
  // Build JSON -> id, and build object -> id (a battle passes the same build object in every request of its member).
  const buildIds = new Map<string, number>()
  const byObject = new WeakMap<KernelBuild, number>()
  const buildId = (build: KernelBuild): number => {
    let id = byObject.get(build)
    if (id === undefined) {
      const text = JSON.stringify(build)
      id = buildIds.get(text)
      if (id === undefined) {
        id = buildIds.size
        buildIds.set(text, id)
      }
      byObject.set(build, id)
    }
    return id
  }
  return {
    characterId: (gameId: string, abilityVersion: number | undefined) => inner.characterId(gameId, abilityVersion),
    scanSource: (source: string) => inner.scanSource(source),
    actionDamage: (request: DamageRequest) =>
      damage.getOrCompute(JSON.stringify({ ...request, build: buildId(request.build) }), () => inner.actionDamage(request)),
    // A copy out: callers may keep and change the stats object (run.ts reads it into a member's setup).
    basicStats: (unit: KernelUnit, build: KernelBuild) =>
      ({ ...basic.getOrCompute(JSON.stringify([unit, buildId(build)]), () => inner.basicStats(unit, build)) }),
    memoStats: () => ({
      actionDamage: { hits: damage.hits, misses: damage.misses, size: damage.size },
      basicStats: { hits: basic.hits, misses: basic.misses, size: basic.size },
    }),
  }
}
