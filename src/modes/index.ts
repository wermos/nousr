import type { StageMode } from '../stage/stage'
import { ApocalypticShadow } from './apocalypticShadow'
import type { ModeModule } from './mode'
import { PureFiction } from './pureFiction'

export * from './mode'
export * from './stageBuffs'
export * from './stageEffects'
export { PureFiction } from './pureFiction'
export { ApocalypticShadow } from './apocalypticShadow'

/** Mode modules by the stage file's `mode` (Memory of Chaos has none: a plain stage). */
export const MODES: ReadonlyMap<StageMode, ModeModule> = new Map<StageMode, ModeModule>([
  [PureFiction.mode, PureFiction],
  [ApocalypticShadow.mode, ApocalypticShadow],
])

/** Period ids a mode module implements (a stage with one of these has its rules, not "a period with no module"). */
export const MODE_PERIODS: ReadonlySet<string> = new Set([...MODES.values()].flatMap((m) => m.periods))
