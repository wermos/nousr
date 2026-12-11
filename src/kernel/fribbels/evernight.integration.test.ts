import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents, TurnInfo } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { Evernight, evernightScalings, eveyId } from '../../kits/evernight'
import type { ConditionalValues, DamageRequest, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Evernight (1413) through the real kernel (K3), with Memory's Curtain Never Falls (24005) S1 and no set conditionals. What these pin
 * (Computed, the real Fribbels kernel at the pinned commit):
 * - The kernel's multiples equal the text's at E0 and E5: Basic ATK, Ultimate, the memosprite skill (50% + 10% per 4 Memoria) and the
 *   Dream (12% per Memoria at 16 or more).
 * - Her Basic ATK, Evey's memosprite skill, the Ultimate on a fresh Evey and the Dream through the kit equal the kernel's own price
 *   for a request written from the text's state (switches and injected buffs as the kit's header says).
 * - The A6 correction: a CRIT DMG buff limited to MEMO hits moves Evey's CRIT DMG like an unfiltered one when the Skill buff is off,
 *   and leaves her own CRIT DMG (the Skill's conversion) alone when it is on; on a teammate it reaches its memosprite's hit only.
 */

const build: KernelBuild = {
  relicSet1: Sets.WorldRemakingDeliverer,
  relicSet2: Sets.PrisonerInDeepConfinement,
  ornamentSet: Sets.BoneCollectionsSereneDemesne,
  body: Stats.CD,
  feet: Stats.SPD,
  planarSphere: Stats.HP_P,
  linkRope: Stats.HP_P,
  substatRolls: { [Stats.CD]: 10, [Stats.CR]: 8 },
}
const profile = loadEnemyProfile('generic-moc')
const ENEMY = { count: 3, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false }
const SETS = { [Sets.WorldRemakingDeliverer]: false, [Sets.PrisonerInDeepConfinement]: false, [Sets.BoneCollectionsSereneDemesne]: false }

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const unit = (eidolon: number) => ({ characterId: '1413', lightConeId: '24005', eidolon, superimposition: 1 })
const OFF: ConditionalValues = {
  memoTalentDmgBuff: false, traceCritBuffs: false, talentMemoCdBuff: false, skillMemoCdBuff: false, memoriaStacks: 0, enhancedState: false,
  cyreneSpecialEffect: false, e1FinalDmg: false, e2CdBuff: false, e4Buffs: false, e6ResPen: false,
}
const own = (eidolon: number, cc: ConditionalValues, injectedBuffs: InjectedBuff[] = []): DamageRequest => ({
  attacker: { ...unit(eidolon), characterConditionals: { ...OFF, ...cc } },
  teammates: [],
  build,
  setConditionals: SETS,
  enemy: ENEMY,
  ...(injectedBuffs.length > 0 && { injectedBuffs }),
})
const scalings = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]!.map((h) => h.scaling)
const perUnit = (r: DamageRequest, ability: string, i = 0) => {
  const h = kernel.actionDamage(r).hits[ability]![i]!
  return h.damage / h.scaling!
}
/** The A6 correction with one Remembrance character (her): Fribbels' always-on 5% removed while the Skill buff is down. */
const A6_OFF: InjectedBuff = { stat: 'CRIT_DMG', value: -0.05, target: 'selfAndMemosprite', damageType: 'MEMO', label: 'Evernight A6 (Skill buff state)' }

describe("the kernel's multiples are the text's", () => {
  it('E0 and E5', () => {
    for (const e of [0, 5]) {
      const s = evernightScalings(e)
      expect(scalings(own(e, {}), 'BASIC')).toEqual([e >= 3 ? 0.55 : 0.5])
      expect(scalings(own(e, {}), 'ULT')).toEqual([s.ult])
      expect(scalings(own(e, { memoriaStacks: 10 }), 'MEMO_SKILL')[0]).toBeCloseTo(s.memoBase + 2 * s.memoPer4, 12)
      expect(scalings(own(e, { memoriaStacks: 20 }), 'MEMO_SKILL')[0]).toBeCloseTo(20 * s.dreamPrimary, 12)
    }
  })
})

describe('through the kit (E0, 3 enemies)', () => {
  function setup() {
    const ev: MemberSetup = {
      key: 'ev',
      kit: Evernight,
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1e9, def: 1000, baseSpd: 100, critDmg: 2 },
      kernel: { unit: unit(0), build },
    }
    const requests: DamageRequest[] = []
    const recording = Object.assign(Object.create(kernel) as FribbelsKernel, {
      actionDamage: (r: DamageRequest) => {
        requests.push(r)
        return kernel.actionDamage(r)
      },
    })
    const battle = new Battle({
      members: [ev], policy: [], profile, enemyCount: 3, weaknesses: 'all', cycles: 1,
      start: { energy: 0, skillPoints: 3, techniques: false }, kernel: recording,
    })
    const dealt: EngineEvents['damageDealt'][] = []
    battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
    return { battle, dealt, requests }
  }
  type Setup = ReturnType<typeof setup>
  const sum = (d: EngineEvents['damageDealt'][], ability: string, from = 0) => d.slice(from).filter((x) => x.ability === ability).reduce((a, x) => a + x.damage, 0)
  const act = (t: Setup, action: string) => t.battle.member('ev').instance.actions[action]!.use()
  const step = (battle: Battle) => battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
  /**
   * The battle's last request with the kit's state (switches and injected buffs) replaced by the one written from the text; the rest
   * (equipment, enemy) is the battle's own. Equal prices mean the kit sent exactly that state.
   */
  const like = (t: Setup, cc: ConditionalValues, injected: InjectedBuff[] = []): DamageRequest => {
    const real = t.requests.at(-1)!
    const { injectedBuffs: _ignored, ...rest } = real
    return {
      ...rest,
      attacker: { ...real.attacker, characterConditionals: { ...OFF, ...cc } },
      ...(injected.length > 0 && { injectedBuffs: injected }),
    }
  }

  it('Basic ATK: 50% of her Max HP with her Talent and A2 buffs, no Evey', () => {
    const t = setup()
    act(t, 'basic')
    const r = like(t, { talentMemoCdBuff: true, traceCritBuffs: true, memoriaStacks: 3 }, [A6_OFF])
    expect(sum(t.dealt, 'BASIC') / (0.5 * perUnit(r, 'BASIC'))).toBeCloseTo(1, 9)
  })

  it('Ultimate on a fresh Evey: 3 x 200% of its Max HP, Darkest Riddle on, Solitude on, no Talent / A2 CRIT DMG, A2 CRIT Rate injected', () => {
    const t = setup()
    t.battle.party.setEnergy('ev', 240)
    act(t, 'ultimate')
    const r = like(t, { enhancedState: true, memoTalentDmgBuff: true, memoriaStacks: 3 }, [
      { stat: 'CRIT_RATE', value: 0.35, target: 'selfAndMemosprite', label: 'Evernight A2 CRIT Rate' },
      A6_OFF,
    ])
    expect(sum(t.dealt, 'ULT') / (3 * 2 * perUnit(r, 'ULT'))).toBeCloseTo(1, 9)
  })

  it("Evey's memosprite skill after the Skill: 70% (10 Memoria), the Skill's CRIT DMG conversion and A6's 5% on", () => {
    const t = setup()
    act(t, 'skill')
    const from = t.dealt.length
    step(t.battle)
    const r = like(t, { memoTalentDmgBuff: true, talentMemoCdBuff: true, traceCritBuffs: true, skillMemoCdBuff: true, memoriaStacks: 10 })
    expect(sum(t.dealt, 'MEMO_SKILL', from) / (0.7 * perUnit(r, 'MEMO_SKILL'))).toBeCloseTo(1, 9)
  })

  it('the Dream with 20 Memoria: 12% x 20 on the primary, 6% x 20 on the other two', () => {
    const t = setup()
    act(t, 'skill')
    step(t.battle)
    act(t, 'basic')
    act(t, 'basic')
    const from = t.dealt.length
    step(t.battle)
    expect(t.battle.isMemosprite(eveyId('ev'))).toBe(false)
    const r = like(t, { memoTalentDmgBuff: true, talentMemoCdBuff: true, traceCritBuffs: true, skillMemoCdBuff: true, memoriaStacks: 20 })
    expect(sum(t.dealt, 'MEMO_SKILL', from) / ((2.4 + 1.2 + 1.2) * perUnit(r, 'MEMO_SKILL'))).toBeCloseTo(1, 9)
  })
})

describe("A6's correction (CRIT DMG on MEMO hits)", () => {
  const memo = (cc: ConditionalValues, injected: InjectedBuff[]) => perUnit(own(0, { memoTalentDmgBuff: true, memoriaStacks: 8, ...cc }, injected), 'MEMO_SKILL')
  const filtered: InjectedBuff = { stat: 'CRIT_DMG', value: -0.05, target: 'selfAndMemosprite', damageType: 'MEMO' }
  const plain: InjectedBuff = { stat: 'CRIT_DMG', value: -0.05, target: 'selfAndMemosprite' }

  it("Skill buff off: Evey's hit moves as with an unfiltered buff (the conversion is off)", () => {
    expect(memo({}, [filtered])).toBeLessThan(memo({}, []))
    expect(memo({}, [filtered]) / memo({}, [plain])).toBeCloseTo(1, 12)
  })

  it("Skill buff on: the filtered buff leaves her own CRIT DMG, so the conversion, alone; her Basic ATK is untouched", () => {
    expect(memo({ skillMemoCdBuff: true }, [filtered])).toBeGreaterThan(memo({ skillMemoCdBuff: true }, [plain]))
    expect(perUnit(own(0, {}, [filtered]), 'BASIC') / perUnit(own(0, {}), 'BASIC')).toBeCloseTo(1, 12)
  })

  it("as a teammate ('team'): it reaches the Trailblazer (Remembrance)'s Mem hit, not her own Basic ATK", () => {
    const rmc = (injectedBuffs: InjectedBuff[]): DamageRequest => ({
      attacker: { characterId: '8008', lightConeId: '22006', eidolon: 0, superimposition: 1, characterConditionals: { enhancedBasic: false, teamCdBuff: false } },
      teammates: [{ ...unit(0), characterConditionals: { enhancedState: false, skillMemoCdBuff: false, evernightCombatCD: 2, cyreneSpecialEffect: false } }],
      build,
      setConditionals: SETS,
      enemy: ENEMY,
      ...(injectedBuffs.length > 0 && { injectedBuffs }),
    })
    const fix: InjectedBuff = { stat: 'CRIT_DMG', value: -0.15, target: 'team', damageType: 'MEMO' }
    expect(perUnit(rmc([fix]), 'MEMO_SKILL')).toBeLessThan(perUnit(rmc([]), 'MEMO_SKILL'))
    expect(perUnit(rmc([fix]), 'BASIC') / perUnit(rmc([]), 'BASIC')).toBeCloseTo(1, 12)
  })
})
