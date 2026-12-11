import { readFileSync } from 'node:fs'
import { repoPath } from '../paths'

/**
 * Character aliases (local fork, 2026-12-10): Caelus, the male Trailblazer, runs as Stelle of the same Path.
 *
 * The user's rule (2026-12-10): "Caelus needs no code of his own; treat him as Stelle internally, and name him as the account has
 * him". The game keeps one id per Trailblazer and Path (Caelus 8001 / 8003 / 8005 / 8007 / 8009, Stelle 8002 / ... / 8010), and
 * `tools/gamedata/character-aliases.mjs` checks from the datamine that a pair is the same in every number the engine reads (base
 * stats, skill parameters per level, traces, eidolons, memosprite, the character config and every ability it loads); it writes
 * `data/character-aliases.json`. Only a pair with `same: true` is an alias. At datamine 957e082 that is 8007 -> 8008
 * (Remembrance; one animation-time difference, not read) and 8009 -> 8010 (Elation); 8001 / 8003 / 8005 differ in their ability
 * configs and are not aliases (no kits either).
 *
 * What an alias changes (each lookup below asks `kitCharacter`): the kit (`kitFor`), the kit-options schema and the standard build
 * are the Stelle id's. What it does not change:
 * - The member's own id stays everywhere else: the account scan entry (eidolon, ability and trace levels, light cone, relics are
 *   the ones the account holds on the Caelus id), the kernel unit (Fribbels has both ids with the same conditionals, and its
 *   minor-trace ids are the character's own: 8007201.. for 8007), equipment that names wearers (Fly Into a Pink Tomorrow, Cyrene's
 *   Chrysos heirs and the memosprite lists already list both ids), and the result's `character`.
 * - Level tables are not aliased: a table carries the character's own skill and trace point ids (`lockedMinorPoints` sends them to
 *   Fribbels as the unit's deactivated traces), so a Caelus member needs its own generated table (`level-tables.mjs <id>`; 8007 to
 *   8010 all have one); the alias test checks that an aliased pair has tables for both ids or for neither, and the level-table test
 *   that a pair's tables are the same apart from the ids.
 * A team may not field both ids of a pair (the game has one Trailblazer; the loader refuses it).
 */

interface AliasPair {
  character: string
  as: string
  same: boolean
}

interface AliasFile {
  format: string
  version: number
  pairs: AliasPair[]
}

export const CHARACTER_ALIAS_FILE = repoPath('data/character-aliases.json')

/** The aliases a file lists (`same: true` pairs only), Caelus id -> Stelle id. Throws on a file that is not the generator's format. */
export function loadCharacterAliases(file: string = CHARACTER_ALIAS_FILE): ReadonlyMap<string, string> {
  const json = JSON.parse(readFileSync(file, 'utf8')) as Partial<AliasFile>
  if (json.format !== 'nousr-character-aliases' || json.version !== 1 || !Array.isArray(json.pairs)) {
    throw new Error(`${file}: not a character-alias file (format "nousr-character-aliases", version 1, a "pairs" list); regenerate it with tools/gamedata/character-aliases.mjs`)
  }
  const aliases = new Map<string, string>()
  for (const [i, pair] of json.pairs.entries()) {
    if (!/^\d{4}$/.test(String(pair?.character)) || !/^\d{4}$/.test(String(pair?.as)) || typeof pair?.same !== 'boolean') {
      throw new Error(`${file}: pairs[${i}] needs a 4-digit "character", a 4-digit "as" and a boolean "same"`)
    }
    if (pair.character === pair.as) throw new Error(`${file}: pairs[${i}] aliases ${pair.character} to itself`)
    if (aliases.has(pair.character)) throw new Error(`${file}: character ${pair.character} is listed more than once`)
    if (pair.same) aliases.set(pair.character, pair.as)
  }
  for (const [from, to] of aliases) {
    if (aliases.has(to)) throw new Error(`${file}: ${from} is an alias of ${to}, which is itself an alias (chains are not allowed)`)
  }
  return aliases
}

/** Every alias the engine uses, from `data/character-aliases.json`. */
export const CHARACTER_ALIASES: ReadonlyMap<string, string> = loadCharacterAliases()

/** The character whose kit, kit options and standard build `characterId` runs: the alias target, or the character itself. */
export function kitCharacter(characterId: string, aliases: ReadonlyMap<string, string> = CHARACTER_ALIASES): string {
  return aliases.get(characterId) ?? characterId
}
