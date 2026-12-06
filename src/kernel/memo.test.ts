import { describe, expect, it } from 'vitest'
import { memoizeKernel } from './memo'
import { fakeResult, ZERO_STATS } from './testing'
import type { BasicStats, DamageRequest, KernelBuild, KernelUnit, ScenarioKernel } from './types'

const unit: KernelUnit = { characterId: '1306', eidolon: 0, lightConeId: '23033', superimposition: 1 }
const build = (atk: number): KernelBuild => ({ source: 'reliquary_archiver', relics: [{ set_id: '101', slot: 'Head', rarity: 5, level: 15, mainstat: 'HP', substats: [{ key: 'ATK', value: atk }] }] })
const request = (atk: number, count = 1): DamageRequest => ({ attacker: unit, teammates: [], build: build(atk), enemy: { count } })

/**
 * A fake kernel whose answer is a function of the request's content: damage = ATK substat x 10 + enemy count, so a memo that
 * answered one request with another's result would show a wrong number. Counts its calls.
 */
function counting() {
  const calls = { damage: 0, basic: 0 }
  const kernel: ScenarioKernel = {
    characterId: (id) => id,
    scanSource: () => ({ speedVerified: true }),
    actionDamage: (req) => {
      calls.damage += 1
      const atk = (req.build as { relics: Array<{ substats: Array<{ value: number }> }> }).relics[0]!.substats[0]!.value
      return fakeResult({ BASIC: [{ damage: atk * 10 + (req.enemy?.count ?? 0), scaling: 1 }] })
    },
    basicStats: (_u, b) => {
      calls.basic += 1
      const atk = (b as { relics: Array<{ substats: Array<{ value: number }> }> }).relics[0]!.substats[0]!.value
      return { ...ZERO_STATS, ATK: atk, baseSPD: 100 } as BasicStats
    },
  }
  return { kernel, calls }
}

describe('memoizeKernel', () => {
  it('answers a repeated request from the memo: one inner call, the same answer object (as the battle\'s own cache shares it)', () => {
    const { kernel, calls } = counting()
    const memo = memoizeKernel(kernel)
    const a = memo.actionDamage(request(5))
    // A fresh but equal request object (the next battle builds its own).
    const b = memo.actionDamage(request(5))
    expect(calls.damage).toBe(1)
    expect(b).toBe(a)
    // 5 x 10 + 1 enemy
    expect(a.damage.BASIC).toBe(51)
    expect(memo.memoStats().actionDamage).toEqual({ hits: 1, misses: 1, size: 1 })
  })

  it('keys by the whole request: a different relic substat or enemy count is a different request', () => {
    const { kernel, calls } = counting()
    const memo = memoizeKernel(kernel)
    expect(memo.actionDamage(request(5)).damage.BASIC).toBe(51)
    // Only the relic's ATK substat differs: 6 x 10 + 1.
    expect(memo.actionDamage(request(6)).damage.BASIC).toBe(61)
    // Only the enemy count differs: 5 x 10 + 3.
    expect(memo.actionDamage(request(5, 3)).damage.BASIC).toBe(53)
    expect(calls.damage).toBe(3)
    expect(memo.actionDamage(request(6)).damage.BASIC).toBe(61)
    expect(calls.damage).toBe(3)
  })

  it('memoizes basicStats by unit and build, and hands out a copy each time', () => {
    const { kernel, calls } = counting()
    const memo = memoizeKernel(kernel)
    const first = memo.basicStats(unit, build(7))
    first.ATK = 999 // a caller changing its copy must not reach the next caller
    const second = memo.basicStats(unit, build(7))
    expect(calls.basic).toBe(1)
    expect(second.ATK).toBe(7)
    // Another unit (eidolon 1) with the same build is another entry.
    expect(memo.basicStats({ ...unit, eidolon: 1 }, build(7)).ATK).toBe(7)
    expect(calls.basic).toBe(2)
    expect(memo.memoStats().basicStats).toEqual({ hits: 1, misses: 2, size: 2 })
  })

  it('stays within its bound: when full it drops the least recently used half, and a dropped request is computed again (same answer)', () => {
    const { kernel, calls } = counting()
    const memo = memoizeKernel(kernel, 4)
    for (const atk of [1, 2, 3, 4]) memo.actionDamage(request(atk))
    expect(memo.memoStats().actionDamage.size).toBe(4)
    // Use atk 1 again: now 2 and 3 are the least recently used.
    memo.actionDamage(request(1))
    expect(calls.damage).toBe(4)
    // The 5th entry drops 2 and 3, then is stored: 3 entries (4, 1, 5).
    memo.actionDamage(request(5))
    expect(memo.memoStats().actionDamage.size).toBe(3)
    expect(calls.damage).toBe(5)
    memo.actionDamage(request(1))
    memo.actionDamage(request(4))
    expect(calls.damage).toBe(5)
    // atk 2 was dropped and is recomputed: 2 x 10 + 1.
    expect(memo.actionDamage(request(2)).damage.BASIC).toBe(21)
    expect(calls.damage).toBe(6)
  })

  it('passes characterId and scanSource through, and refuses a bound that is not a positive whole number', () => {
    const { kernel } = counting()
    const memo = memoizeKernel(kernel)
    expect(memo.characterId('1306', undefined)).toBe('1306')
    expect(memo.scanSource('reliquary_archiver')).toEqual({ speedVerified: true })
    expect(() => memoizeKernel(kernel, 0)).toThrow(/positive whole number/)
    expect(() => memoizeKernel(kernel, 1.5)).toThrow(/positive whole number/)
  })
})
