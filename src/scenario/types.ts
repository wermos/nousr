import type { StageBuffChoice } from '../modes/stageBuffs'
/**
 * Two layers of types:
 * - `ScenarioFile` and friends are the JSON exactly as schema/scenario.schema.json defines it
 *   (snake_case, optional fields still optional).
 * - `Scenario` and friends are what the simulator consumes: defaults filled in, every member's
 *   eidolon, light cone and relics resolved against the account scan.
 */

import type { TargetStrategy } from '../battle/enemies'
import type { LevelsFile } from '../levels/resolve'
import type { Stage } from '../stage/stage'
import type { MemberLevels } from '../levels/levels'

export type Element = 'Physical' | 'Fire' | 'Ice' | 'Lightning' | 'Wind' | 'Quantum' | 'Imaginary'

// ---------------------------------------------------------------- HSR-Scanner v4 (the parts NouSR reads)

export interface ScanSubstat {
  key: string
  value: number
}

export interface ScanRelic {
  set_id: string
  name?: string
  slot: 'Head' | 'Hands' | 'Body' | 'Feet' | 'Planar Sphere' | 'Link Rope'
  rarity: number
  level: number
  mainstat: string
  substats: ScanSubstat[]
  /** Id of the character wearing it, or '' when unequipped. */
  location?: string
  _uid?: string
}

export interface ScanCharacter {
  id: string
  eidolon?: number
  ability_version?: number
  /** Ability levels as the game shows them (eidolon bonus included). Reliquary Archiver and HSR-Scanner v4 write it; older fixtures do not. */
  skills?: Partial<Record<string, number>>
  /** Memosprite ability levels (Remembrance characters only). */
  memosprite?: Partial<Record<string, number>>
  /** `ability_1..3` (major traces B1..B3) and `stat_1..10` (minor traces S1..S10): true = unlocked. */
  traces?: Partial<Record<string, boolean>>
}

export interface ScanLightCone {
  id: string
  superimposition?: number
  /** Id of the character holding it, or '' when unequipped. */
  location?: string
}

export interface AccountScan {
  source: string
  build?: string
  version: 4
  characters: ScanCharacter[]
  light_cones: ScanLightCone[]
  relics: ScanRelic[]
}

// ---------------------------------------------------------------- standard build overrides (K14c)

/** A slot whose main stat the scenario may change. The values are Fribbels' stat names. */
export type OverridableSlot = 'Body' | 'Feet' | 'Planar Sphere' | 'Link Rope'

/** `standard_build` as the file writes it. */
export interface StandardBuildOverrideFile {
  main_stats?: Partial<Record<OverridableSlot, string>>
  distributed?: { rolls: Record<string, number>, priority?: string[], notes?: string }
  notes?: string
}

/** What a member's `standard_build` asks for. Checked against the character's file in src/standard. */
export interface StandardBuildOverride {
  /** Slots to change; the others keep the file's value. */
  mainStats?: Partial<Record<OverridableSlot, string>>
  /** A whole split of the 24 distributed rolls, replacing the file's. */
  distributed?: Record<string, number>
}

// ---------------------------------------------------------------- the file as written

export interface ConditionFile {
  what: string
  min?: number
  max?: number
  is?: boolean
}

export interface RuleFile {
  unit: string
  use: string
  target?: string
  /** Stages: the primary target for this rule's action (a strategy, an enemy unit id or a stage enemy key). */
  enemy_target?: string
  when?: ConditionFile[]
  notes?: string
}

export interface MemberFile {
  /** Ability levels and traces (K15, K18). Left out: "scan" with an account, else "max". */
  levels?: LevelsFile
  key: string
  character: string
  ability_version?: number
  eidolon?: number
  affinitive_eidolon?: boolean
  light_cone?: { id: string, superimposition: number }
  relics?: 'equipped' | 'standard' | (string | ScanRelic)[]
  standard_build?: StandardBuildOverrideFile
  /** Checked against schema/kit-options/<character>.schema.json (src/scenario/kitOptions.ts). */
  kit_options?: Record<string, unknown>
  /** Whether this member uses their technique before the battle (K31). Left out: `battle.start.techniques`. */
  technique?: boolean
  notes?: string
}

export interface TeamFile {
  id: string
  name?: string
  notes?: string
  members: MemberFile[]
  policy: RuleFile[]
}

export interface ScenarioFile {
  $schema?: string
  format: 'nousr-scenario'
  version: 1
  game_version: string
  name?: string
  notes?: string
  account?: string | AccountScan
  battle: {
    mode: 'moc'
    cycles: number
    period?: string | null
    start?: { energy?: number, skill_points?: number, techniques?: boolean }
    /**
     * Characters' account-wide passives forced on (true) or off (false), by character id (local fork, 2026-12-10; DESIGN.md "Global
     * passives"). Left out: on for a character the account owns or the team has.
     */
    global_passives?: Record<string, boolean>
    notes?: string
  }
  enemies: {
    profile?: string
    counts?: number[]
    weaknesses?: 'all' | Element[]
    /** A real stage (data/stages/<id>.json) instead of profile/counts/weaknesses (local fork). */
    stage?: string
    targeting?: TargetStrategy
    big_help?: boolean
    /**
     * Pure Fiction / Apocalyptic Shadow stages only (local fork, 2026-12-05): the player-chosen buff of the node, Cacophony or
     * Finality's Axiom, by MazeBuff id or name (src/modes/stageBuffs.ts). Left out: none.
     */
    stage_buff?: string | number
    notes?: string
  }
  teams: TeamFile[]
}

// ---------------------------------------------------------------- resolved, for the simulator

/** A scenario's stage, loaded and with the scenario's choices. */
export interface ScenarioStage {
  stage: Stage
  targeting: TargetStrategy
  /** Aha's Big Help Lv.3 for every ally. */
  bigHelp: boolean
  /** The node's chosen Cacophony / Finality's Axiom (`enemies.stage_buff`), resolved. */
  stageBuff?: StageBuffChoice
}

export interface Condition {
  what: string
  min?: number
  max?: number
  is?: boolean
}

export interface Rule {
  unit: string
  use: string
  target?: string
  /** Stages: the primary target for this rule's action (`Enemies.resolveTarget`). */
  enemyTarget?: string
  /** All must hold. Empty = always. */
  when: Condition[]
}

export interface Member {
  key: string
  /** Game character id, e.g. '1308'. */
  character: string
  /** 0 = original kit, 1 = buffed kit, undefined = the newest version the kernel knows. */
  abilityVersion: number | undefined
  eidolon: number
  affinitiveEidolon: boolean
  lightCone: { id: string, superimposition: number }
  /** 'standard' = Fribbels' benchmark build; otherwise the actual relics, at most one per slot. */
  relics: 'standard' | ScanRelic[]
  /** Only with `relics: 'standard'` (K14c). */
  standardBuild?: StandardBuildOverride
  /**
   * The member's kit options with the schema's defaults filled in (K25, K26), keys as in the scenario file. Absent for a character
   * whose kit takes no options. Given even when the scenario left `kit_options` out, so the run can echo what was used.
   */
  kitOptions?: Record<string, unknown>
  /** The option names the scenario itself gave (the rest came from defaults). */
  kitOptionsGiven?: string[]
  /**
   * Ability levels and trace flags (K15). Absent for a character with no level table (nothing is modelled for it) and in hand-built
   * members; a kit then reads everything as maximum.
   */
  levels?: MemberLevels
  /**
   * For a character with no level table whose levels come from the scan: what the scan shows below the maximum, in words
   * (`scanBelowTreeMax`, local fork 2026-12-11). The run warns with it (`levels-not-modelled`); absent when there is nothing below.
   */
  levelsUnread?: string[]
  /** Whether this member uses their technique before the battle: the member's own `technique`, else `battle.start.techniques` (K31). */
  technique: boolean
  /** True when the scenario gave this member's `technique` itself; false when `battle.start.techniques` decided. */
  techniqueGiven: boolean
}

export interface Team {
  id: string
  name?: string
  /** In party order, left to right. */
  members: Member[]
  policy: Rule[]
}

export interface Scenario {
  name?: string
  gameVersion: string
  battle: {
    mode: 'moc'
    cycles: number
    /** Period module id, or null for none. */
    period: string | null
    start: { energy: number, skillPoints: number, techniques: boolean }
    /** `battle.global_passives` as given (character id -> on / off); absent when left out. */
    globalPassives?: Record<string, boolean>
  }
  enemies: {
    /** The enemy profile id; for a stage, the stage's id (for display only). */
    profile: string
    /** One run per value. For a stage: one value, the number of enemies the stage lists. */
    counts: number[]
    /** For a stage: the elements every enemy of the stage is weak to (each enemy has its own list in the stage). */
    weaknesses: 'all' | Element[]
    /** A real stage (local fork): its waves replace the profile copies. */
    stage?: ScenarioStage
  }
  teams: Team[]
  /** The account scan's `source` ('HSR-Scanner', 'reliquary_archiver'), when the scenario has an account. */
  scanSource?: string
  /** The character ids the account scan has (owned), when the scenario has an account: which global passives are on (DESIGN.md "Global passives"). */
  ownedCharacters?: string[]
  /**
   * The light cone each owned character wears in the account scan (by character id; superimposition 1 when the scan leaves it out, as
   * for a member), when the scenario has an account: an active global passive whose character is not in the team reads its owner's own
   * build from it (Aeon Aha's BaseSpeed, DESIGN.md "Global passives").
   */
  ownedLightCones?: Record<string, { id: string, superimposition: number }>
}
