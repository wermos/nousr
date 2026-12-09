# Local patches to Fribbels' hsr-optimizer (local fork, 2026-12-06)

`vendor/hsr-optimizer` is pinned to our branch `hsr-framework-perf` of Fribbels' repository: upstream commit `31644d9`
(2026-11-10) plus the commits below. They are speed-ups only. Every number the kernel returns is bit-identical to `31644d9`
(evidence per patch below; summary in framework/optimizer/perf-2026-12.md).

**Publishing:** the branch is published on the fork `wermos/hsr-optimizer` (branch `hsr-framework-perf`), and `.gitmodules`
points `vendor/hsr-optimizer` at that fork (2026-12-10), so a clone of NouSR fetches the pinned commit from there. Push the
branch to the fork before (or with) any NouSR push that moves the pin: `git -C vendor/hsr-optimizer push fork hsr-framework-perf`
(the submodule's remote `fork`; `origin` stays Fribbels' repository for updates). An existing checkout picks up the new url with
`git submodule sync`.

**Updating Fribbels** (a user decision, AGENTS.md B5/D7): rebase or re-apply each patch below on the new upstream commit,
in order, then rerun `src/kernel/fribbels/fribbelsPatches.integration.test.ts`, the suite, and `run.cjs --check`. Each patch is
one commit whose subject starts with `perf(NouSR Fn)`, so `git log --grep "NouSR F"` lists them.

| Id | Fribbels file(s) | What and why | Exactness argument | Gain (CPU, 10,459 recorded requests) |
|---|---|---|---|---|
| F1 | `optimization/engine/container/computedStatsContainer.ts` | `ComputedStatsContainerConfig` rebuilt two target caches (~10 target tags x every action stat) for every action of every context; now one shared result per distinct (entity targeting flags, array layout). The builders are exported for the test. | The caches are a pure function of exactly the fields `entityMatchesTargetTag` reads plus the layout, and are only read after construction. | 57.8 s -> 34.2 s (the largest single cost: 25% of kernel time) |
| F2 | `optimization/rotation/actionTransform.ts`, `types/form.ts` | Optional `form.skipRotationActions`: build only the default actions, not the benchmark rotation's (`comboTurnAbilities`). NouSR sets it. | Rotation actions only feed `COMBO_DMG` / `rotationDamage`, which NouSR does not read; default actions are registered first, so their registers are unchanged; the combo preprocessors still run on the full rotation. | 34.2 s -> 28.4 s |
| F3 | `optimization/combo/comboInitializers.ts`, `types/form.ts` | Optional `form.skipDisplayState`: skip `displayModifiedSets` (builds a whole default form to list the combo drawer's displayed sets). NouSR sets it. | Its only outputs are `displayedRelicSets` / `displayedOrnamentSets`, read by the UI alone. | with F4, F5: 28.4 s -> 25.4 s |
| F4 | `optimization/defaultForm.ts` | `getDefaultForm` deep-cloned (JSON round trip) an object built from static metadata on every call; the JSON text is now kept per character and parsed per call. | `JSON.parse(text)` is exactly what `clone()` returned; the inputs are static game metadata and constants. | (in F3's figure) |
| F5 | `stores/scoring/scoringStore.ts`, `optimization/calculateTraces.ts` | `calculateCustomTraces` (every context) used `getScoringMetadata`, which deep-clones; it now uses `getScoringMetadataReadOnly`, kept per (override object, character). | Same function of the same inputs; the store replaces override objects instead of changing them; the caller only reads. | (in F3's figure) |
| F6 | `simulations/utils/benchmarkForm.ts` | `generateTeammateForm`: a teammate slot with just the `Teammate` fields. NouSR's adapter used a whole default form per teammate (3 per request). | Same values for every `Teammate` field as `generateFullDefaultForm(..., teammate = true)`; Fribbels reads a slot through the `Teammate` type. | 25.4 s -> 23.2 s |

Evidence: `src/kernel/fribbels/fribbelsPatches.integration.test.ts` (each patch against the path it replaces, or the memo against a
fresh computation; mutations caught: see the NouSR commit); a replay of 10,459 distinct kernel requests recorded from real
battles (3 teams x 5 enemy-HP scales x 4 builds) gives the same SHA-256 for every answer before and after; `run.cjs --check` shows
no moved result; Fribbels' own suite fails the same 5 tests before and after (localStorage and one benchmark-store timing test,
an environment issue of `vitest.fribbels.config.ts`, unrelated).
