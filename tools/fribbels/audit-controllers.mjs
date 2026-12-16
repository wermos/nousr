// Local fork, 2026-12-15 (PATCHES.md F7). Audits Fribbels' character and light cone conditional files for state a controller could
// keep between calls, which would make F7 (one controller per factory and arguments) change a number. Rerun it after every update of
// vendor/hsr-optimizer and read every hit:
//   node tools/fribbels/audit-controllers.mjs [vendor/hsr-optimizer/src/lib/conditionals]
// Flags:
//   A  a module-level `let`                      (state shared by every controller of the file)
//   B  a factory-scope `let`                     (fine only when it is set while the factory runs, never in a method)
//   C  a method writes into a factory-scope name (`defaults.x = `, `content.y.max = `, `list.push(`, `n += `)
//   D  a factory reads global mutable state      (stores, globalThis, window, Date, Math.random, process.env)
//   E  a write through `this`
// Template-literal text (WGSL shader code) is blanked out first, and a declaration inside a method (shadowing) is not a write.
// What it cannot see: a caller that changes an object a controller hands out. F7's audit of the callers is in PATCHES.md.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const root = process.argv[2] ?? 'vendor/hsr-optimizer/src/lib/conditionals'
const walk = (dir) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f)
  return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') && !p.endsWith('.test.ts') ? [p] : []
})
const files = ['character', 'lightcone'].flatMap((d) => walk(join(root, d))).sort()

/** The file's lines with template-literal text outside `${...}` blanked, so shader code is not read as TypeScript. */
function codeLines(text) {
  const out = []
  let cur = ''
  const depth = []
  let inTpl = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '\n') { out.push(cur); cur = ''; continue }
    if (inTpl) {
      if (c === '`') { inTpl = false; cur += c } else if (c === '$' && text[i + 1] === '{') { depth.push('tpl'); inTpl = false; cur += '${'; i++ } else cur += ' '
    } else if (c === '`') { inTpl = true; cur += c } else if (c === '{') { depth.push('{'); cur += c } else if (c === '}') {
      if (depth.pop() === 'tpl') inTpl = true
      cur += c
    } else cur += c
  }
  out.push(cur)
  return out
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const GLOBAL = /getState\(|use\w+Store|globalThis|window\.|localStorage|Date\.|Math\.random|process\.env/
const hits = { A: [], B: [], C: [], D: [], E: [] }
for (const file of files) {
  const lines = codeLines(readFileSync(file, 'utf8'))
  const names = new Set()
  lines.forEach((l, i) => {
    const at = [relative(root, file), i + 1, l.trim()]
    if (/^let\s/.test(l)) hits.A.push(at)
    const m = /^ {2}(?:const|let)\s+(\w+)/.exec(l)
    if (m) names.add(m[1])
    if (/^ {2}let\s/.test(l)) hits.B.push(at)
    if (GLOBAL.test(l)) hits.D.push(at)
    if (/this\.\w+(\.\w+)*\s*(=|\+=|-=)[^=]/.test(l)) hits.E.push(at)
  })
  const writes = [...names].map((n) => new RegExp(`(?<![\\w.])${esc(n)}((\\.\\w+|\\[[^\\]]*\\])+\\s*(=|\\+=|-=|\\*=|/=|\\|\\|=|&&=|\\?\\?=)(?!=)|\\.(push|pop|splice|shift|unshift|sort|reverse|set|delete|clear|fill|add)\\(|\\s*(\\+\\+|--|[-+*/]?=(?!=|>)))`))
  lines.forEach((l, i) => {
    if (!/^\s{4,}\S/.test(l) || /^\s*(const|let|var)\s/.test(l)) return
    if (writes.some((r) => r.test(l))) hits.C.push([relative(root, file), i + 1, l.trim()])
  })
}
console.log(`${files.length} files`)
for (const [k, v] of Object.entries(hits)) {
  console.log(`${k}: ${v.length}`)
  for (const [f, i, l] of v) console.log(`  ${f}:${i}: ${l.slice(0, 150)}`)
}
