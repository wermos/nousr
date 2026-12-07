// Shared helpers for reading the game's data tables (DimbreathBot/TurnBasedGameData).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

/** Where fetch.mjs puts the tables. Git-ignored. */
export const DEFAULT_DIR = resolve(import.meta.dirname, '../../.gamedata')

/** The whole datamine at one commit (fetch.mjs --full: Config/, ExcelOutput/, Stages/, Story/, TextMap/TextMapEN*). Git-ignored. */
export const FULL_DIR = resolve(import.meta.dirname, '../../.gamedata-full')

const shas = new Map()
/** The commit a folder's SOURCE.txt names (its first word, when that is a full sha), cached. */
function shaOf(dir) {
  if (!shas.has(dir)) {
    const f = `${dir}/SOURCE.txt`
    const word = existsSync(f) ? readFileSync(f, 'utf8').split(/\s/)[0] : ''
    shas.set(dir, /^[0-9a-f]{40}$/.test(word) ? word : undefined)
  }
  return shas.get(dir)
}

/**
 * The file to read for one datamine file: `file` in its usual folder (.gamedata/, .gamedata-merged/, .gamedata-stages/ or a
 * folder given on the command line) when it is there, else `path` (its datamine path, e.g. 'ExcelOutput/MazeBuff.json') in
 * .gamedata-full/. The usual folders keep priority, so nothing read from them changes (.gamedata-merged's collab rows keep
 * winning). The fallback needs a complete checkout (its SOURCE.txt, written last by fetch.mjs) at the reading folder's commit
 * (`dir`'s SOURCE.txt, else .gamedata/SOURCE.txt): at another commit it is an error, so two commits never mix. When neither
 * file exists it returns `file`, so the caller's own "not fetched" error names the usual place.
 */
export function datamineFile(file, path, dir = DEFAULT_DIR) {
  if (existsSync(file)) return file
  const full = resolve(FULL_DIR, path)
  const have = shaOf(FULL_DIR)
  if (!have || !existsSync(full)) return file
  const want = shaOf(dir) ?? shaOf(DEFAULT_DIR)
  if (want && want !== have)
    throw new Error(`${path} is not in ${dir}; .gamedata-full/ has it but at ${have.slice(0, 7)}, not ${want.slice(0, 7)}: run node tools/gamedata/fetch.mjs ${want.slice(0, 7)} --full`)
  return full
}

/** The datamine every gamedata script reads. */
export const REPO = 'DimbreathBot/TurnBasedGameData'

/**
 * One file of the datamine at a commit (or branch), e.g. download('ExcelOutput/MazeBuff.json', '957e082...').
 * Plain HTTPS from raw.githubusercontent.com: no GitHub CLI or sign-in needed. The only download path of the
 * gamedata tools (fetch.mjs, lc-text.mjs).
 */
export async function download(path, ref) {
  const url = `https://raw.githubusercontent.com/${REPO}/${ref}/${path.split('/').map(encodeURIComponent).join('/')}`
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${path} @ ${ref}: HTTP ${res.status} (${url})`)
  return Buffer.from(await res.arrayBuffer())
}

/** "<full sha> <first line of the commit message>" for a ref (GitHub's API without sign-in: 60 requests an hour). */
export async function describeCommit(ref) {
  const res = await fetch(`https://api.github.com/repos/${REPO}/commits/${ref}`, { headers: { Accept: 'application/vnd.github+json' } })
  if (!res.ok) throw new Error(`commit ${ref}: HTTP ${res.status}`)
  const c = await res.json()
  return `${c.sha} ${c.commit.message.split('\n')[0]}`
}

/** Writes beside the target and renames over it, so a script reading the tables never sees half a file. */
export function writeAtomic(file, bytes) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(`${file}.part`, bytes)
  renameSync(`${file}.part`, file)
}

/**
 * One table, `${dir}/${name}.json`, else ExcelOutput/${name}.json of .gamedata-full/ (`datamineFile`). Text hashes are 64-bit,
 * beyond what a JS number holds, so they stay strings.
 */
export const readTable = (dir, name) =>
  JSON.parse(
    readFileSync(datamineFile(`${dir}/${name}.json`, `ExcelOutput/${name}.json`, dir), 'utf8')
      .replace(/^\uFEFF/, '')
      .replace(/"Hash":\s*(\d+)/g, '"Hash":"$1"'),
  )

export function open(dir = DEFAULT_DIR) {
  const load = (name) => readTable(dir, name)
  const text = JSON.parse(readFileSync(datamineFile(`${dir}/TextMapEN.json`, 'TextMap/TextMapEN.json', dir), 'utf8'))
  /** Text for a `{ Hash }` field, or for a string key such as "AvatarRankDesc_130801". */
  const t = (ref) => {
    if (!ref) return ''
    return (typeof ref === 'object' ? text[ref.Hash] : text[xxh64(String(ref))]) ?? ''
  }
  return { load, t }
}

/** Unwraps the tables' `{ Value: n }` numbers. */
export const v = (x) => (x && typeof x === 'object' && 'Value' in x ? x.Value : x)

/** Fills a description's #1[i]% style placeholders from its parameter list and strips markup. */
export function fill(desc, params) {
  return (desc || '(text not found)')
    .replace(/<[^>]+>/g, '')
    .replace(/\\n/g, ' / ')
    .replace(/#(\d+)\[(?:i|f\d)\](%?)/g, (_, i, pct) => {
      const p = params[Number(i) - 1]
      if (p === undefined) return '?'
      return pct ? `${+(p * 100).toFixed(4)}%` : `${+p.toFixed(4)}`
    })
}

// xxHash64 with seed 0 over the UTF-8 bytes. The text table keys string names by this hash.
const M = (1n << 64n) - 1n
const P1 = 11400714785074694791n
const P2 = 14029467366897019727n
const P3 = 1609587929392839161n
const P4 = 9650029242287828579n
const P5 = 2870177450012600261n
const rotl = (x, r) => ((x << r) | (x >> (64n - r))) & M
const round = (acc, input) => (rotl((acc + input * P2) & M, 31n) * P1) & M
const merge = (h, val) => ((h ^ round(0n, val)) * P1 + P4) & M

export function xxh64(str) {
  const b = Buffer.from(str, 'utf8')
  const len = b.length
  let i = 0
  let h
  if (len >= 32) {
    let v1 = (P1 + P2) & M
    let v2 = P2
    let v3 = 0n
    let v4 = (0n - P1) & M
    for (; i <= len - 32; i += 32) {
      v1 = round(v1, b.readBigUInt64LE(i))
      v2 = round(v2, b.readBigUInt64LE(i + 8))
      v3 = round(v3, b.readBigUInt64LE(i + 16))
      v4 = round(v4, b.readBigUInt64LE(i + 24))
    }
    h = (rotl(v1, 1n) + rotl(v2, 7n) + rotl(v3, 12n) + rotl(v4, 18n)) & M
    h = merge(merge(merge(merge(h, v1), v2), v3), v4)
  } else {
    h = P5
  }
  h = (h + BigInt(len)) & M
  for (; i + 8 <= len; i += 8) h = (rotl(h ^ round(0n, b.readBigUInt64LE(i)), 27n) * P1 + P4) & M
  if (i + 4 <= len) {
    h = (rotl(h ^ ((BigInt(b.readUInt32LE(i)) * P1) & M), 23n) * P2 + P3) & M
    i += 4
  }
  for (; i < len; i++) h = (rotl(h ^ ((BigInt(b[i]) * P5) & M), 11n) * P1) & M
  h ^= h >> 33n
  h = (h * P2) & M
  h ^= h >> 29n
  h = (h * P3) & M
  h ^= h >> 32n
  return h.toString()
}
