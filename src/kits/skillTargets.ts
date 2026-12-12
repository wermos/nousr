import { readFileSync } from 'node:fs'
import { repoPath } from '../paths'

/**
 * The game's target selection of a character's Basic ATK, Skill and Ultimate (local fork 2026-12-13, framework job recheck-fixes,
 * PH-SD): the character config's SkillList `TargetInfo` (Skill01 / Skill02 / Skill03), generated into data/skill-targets.json by
 * tools/gamedata/skill-targets.mjs. An effect that fires when a unit is among an ability's targets (Phainon's Talent: the
 * skill's `SkillTargetEntityList` / `SubTargetEntityList`) reads it: an ability whose selection is `AllEnemy`, `EnemySelect` or
 * `Caster` targets no other ally even when it buffs or shields them (Dan Heng PT's Ultimate, `AllEnemy`: +0 Coreflame in the user's
 * recording 2026.12.04 07.16.23.11, ~0:29-0:32); `AllTeamMember` targets every ally; `FriendSelect` the ally picked.
 */
export interface SkillSelection {
  /** The game's TargetType: EnemySelect, FriendSelect, AllEnemy, AllTeamMember, Caster. */
  target: string
  /** Its SubTargetType when set (TargetAdjoinEntity, TargetServantOrSummoner). */
  sub?: string
}

type Table = Record<string, Partial<Record<'basic' | 'skill' | 'ultimate', SkillSelection>>>

let table: Table | undefined
const load = (): Table => {
  table ??= (JSON.parse(readFileSync(repoPath('data/skill-targets.json'), 'utf8')) as { characters: Table }).characters
  return table
}

/**
 * The selection of `kind` for a character: the kernel id first (a buffed version, `1006b1`), else the kit's id. Throws for a
 * character or action the data does not have (fail loudly, D2).
 */
export function skillSelection(ids: readonly string[], kind: 'basic' | 'skill' | 'ultimate'): SkillSelection {
  const t = load()
  for (const id of ids) {
    const row = t[id]
    if (row === undefined) continue
    const s = row[kind]
    if (s === undefined) throw new Error(`data/skill-targets.json: character ${id} has no ${kind} selection (regenerate: tools/gamedata/skill-targets.mjs)`)
    return s
  }
  throw new Error(`data/skill-targets.json: no character ${ids.join(' / ')} (regenerate: tools/gamedata/skill-targets.mjs)`)
}

/** Whether a selection can have another ally among its targets: `AllTeamMember` (all) or `FriendSelect` (the one picked). */
export function selectsAllies(s: SkillSelection): 'all' | 'picked' | 'none' {
  if (s.target === 'AllTeamMember') return 'all'
  if (s.target === 'FriendSelect') return 'picked'
  if (s.target === 'AllEnemy' || s.target === 'EnemySelect' || s.target === 'Caster') return 'none'
  throw new Error(`skill target selection "${s.target}" is not decoded (src/kits/skillTargets.ts)`)
}
