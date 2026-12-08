import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Rule } from '../scenario/types'
import { DanHengPT, danHengPTScalings, makeDanHengPT, shieldAmount, SOULDRAGON_SPD, TOUGHNESS_FOLLOW_UP } from './danHengPT'
import { KITS, kitFor } from './index'
import { TheAshblazingGrandDuke } from '../equipment/ashblazingGrandDuke'
import { lightConeWithoutBehaviour } from '../equipment/equipment'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const DRAGON = 'dhpt.souldragon'
const ATK = 3000

/** A teammate with a Basic ATK of 100% and nothing else. */
const Ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () =>
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }),
          ),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

/** The Bondmate's price per 100% of his ATK for an extra Additional hit: not the 1,000 of the ordinary hits, so the two cannot be mixed up. */
const EXTRA_PRICE = 500

/** 1,000 damage per 100%; his stats carry ATK 3000. The Souldragon's Follow-Up and the Ultimate each have a shield hit after the damage. */
function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      if (request.attacker.characterId !== '1414') {
        return fakeResult({
          BASIC: [{ damage: 1000, scaling: 1 }],
          ...(request.extraHits && { EXTRA: request.extraHits.map((h) => ({ damage: EXTRA_PRICE * h.multiple, scaling: h.multiple })) }),
        })
      }
      const s = danHengPTScalings(request.attacker.eidolon)
      const hit = (scaling: number) => [{ damage: 1000 * scaling, scaling }, { damage: 0 }]
      // A teammate's injected ATK% raises his ATK (only the live-Empyreanity test injects one).
      const atkPct = (request.injectedBuffs ?? []).filter((b) => b.stat === 'ATK_PERCENT').reduce((sum, b) => sum + b.value, 0)
      return fakeResult(
        { BASIC: hit(s.basic).slice(0, 1), ULT: hit(s.ult), FUA: hit(s.followUp) },
        { ATK: ATK * (1 + atkPct), DEF: 0, HP: 0, SPD: 0, CR: 0, CD: 0, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: 0 },
      )
    },
  }
}

const dhpt = (eidolon = 0, baseSpd = 100): MemberSetup => ({
  key: 'dhpt',
  kit: DanHengPT,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd },
  kernel: { unit: { characterId: '1414', lightConeId: '24002', eidolon, superimposition: 5 }, build: noBuild },
})

const ally = (key: string, baseSpd = 100): MemberSetup => ({
  key,
  kit: Ally,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd },
  kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

const basicPolicy: Rule[] = [
  { unit: 'dhpt', use: 'basic', when: [] },
  { unit: 'dps', use: 'basic', when: [] },
  { unit: 'sup', use: 'basic', when: [] },
]

function setup(overrides: Partial<BattleSetup> & { eidolon?: number } = {}) {
  const { eidolon, ...rest } = overrides
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members: [dhpt(eidolon ?? 0), ally('dps'), ally('sup')],
    policy: basicPolicy,
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel: makeKernel(requests),
    ...rest,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const turns: EngineEvents['turnStart'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  battle.timeline.bus.on('turnStart', (t) => turns.push(t))
  const act = battle.member('dhpt').instance.actions
  const read = (name: string) => battle.member('dhpt').instance.quantities![name]!()
  return { battle, dealt, turns, requests, act, read }
}

describe('Dan Heng PT: ability numbers from the kit text', () => {
  it('multiples and shield formulas by eidolon', () => {
    const e0 = danHengPTScalings(0)
    expect([e0.basic, e0.ult, e0.followUp]).toEqual([1.0, 3.0, 0.8])
    expect(e0.skillShield).toEqual({ atkShare: 0.2, flat: 400 })
    expect(e0.talentShield).toEqual({ atkShare: 0.1, flat: 200 })
    // E3: Ultimate +2 (330%, 88%, Ultimate shield 21.2% + 445) and Basic ATK +1 (110%); the Skill and talent are still Lv10.
    const e3 = danHengPTScalings(3)
    expect([e3.basic, e3.ult, e3.followUp]).toEqual([1.1, 3.3, 0.88])
    expect(e3.ultShield).toEqual({ atkShare: 0.212, flat: 445 })
    expect(e3.skillShield).toEqual({ atkShare: 0.2, flat: 400 })
    expect(e3.talentShield).toEqual({ atkShare: 0.1, flat: 200 })
    // E5: Skill +2 and Talent +2.
    const e5 = danHengPTScalings(5)
    expect(e5.skillShield).toEqual({ atkShare: 0.212, flat: 445 })
    expect(e5.talentShield).toEqual({ atkShare: 0.106, flat: 222.5 })
    expect(shieldAmount(e0.skillShield, ATK)).toBe(1000)
  })

  it('Basic ATK: +20 energy, +1 SP, 30 toughness, hit 0 of BASIC', () => {
    const { battle, dealt, act } = setup({ start: { energy: 0, skillPoints: 2, techniques: false } })
    act.basic!.use()
    expect(battle.skillPoints).toBe(3)
    expect(battle.party.get('dhpt').energy).toBe(20)
    expect(dealt).toHaveLength(1)
    expect(dealt[0]).toMatchObject({ ability: 'BASIC', scaling: 1, damage: 1000 })
    expect(battle.enemies.toughness(battle.primary)).toBe(profile.toughness - 30)
  })

  it('Ultimate: costs 135, +5, 300% to all enemies, 60 toughness each', () => {
    const { battle, dealt, act } = setup({ enemyCount: 3 })
    expect(act.ultimate!.canUse()).toBe(false)
    battle.party.setEnergy('dhpt', 135)
    expect(act.ultimate!.canUse()).toBe(true)
    act.ultimate!.use()
    expect(battle.party.get('dhpt').energy).toBe(5)
    expect(dealt.filter((d) => d.ability === 'ULT').map((d) => d.scaling)).toEqual([3, 3, 3])
    for (const enemy of battle.enemies.ids) expect(battle.enemies.toughness(enemy)).toBe(profile.toughness - 60)
  })
})

describe('Dan Heng PT: the Skill and the Bondmate', () => {
  it('costs 1 SP, gives 30 energy and shields every ally for 20% ATK + 400', () => {
    const { battle, act, read } = setup()
    act.skill!.use('dps')
    expect(battle.skillPoints).toBe(4)
    expect(battle.party.get('dhpt').energy).toBe(30)
    for (const key of ['dhpt', 'dps', 'sup']) expect(battle.party.shield(key)).toBe(1000)
    expect(read('has_bondmate')).toBe(true)
  })

  it('needs an ally target, never himself', () => {
    const { act } = setup()
    expect(() => act.skill!.use()).toThrow(/needs a target/)
    expect(() => act.skill!.use('enemy1')).toThrow(/not an ally/)
    expect(() => act.skill!.use('dhpt')).toThrow(/not modelled/)
  })

  it('the policy rule\'s target is the Bondmate, and E4 cuts only the Bondmate\'s damage taken by 20%', () => {
    const { battle, act } = setup({
      eidolon: 4,
      policy: [{ unit: 'dhpt', use: 'skill', target: 'sup', when: [{ what: 'dhpt.has_bondmate', is: false }] }, ...basicPolicy],
    })
    battle.run()
    expect(battle.party.damageTakenMultiplier('sup')).toBeCloseTo(0.8, 12)
    expect(battle.party.damageTakenMultiplier('dps')).toBe(1)
    // Naming another ally moves it.
    act.skill!.use('dps')
    expect(battle.party.damageTakenMultiplier('sup')).toBe(1)
    expect(battle.party.damageTakenMultiplier('dps')).toBeCloseTo(0.8, 12)
  })

  it('stacks Shield on Shield up to 300% of the Skill\'s, the cap following his current ATK', () => {
    const { battle, act } = setup()
    const seen: number[] = []
    for (let i = 0; i < 4; i++) {
      act.skill!.use('dps')
      seen.push(battle.party.shield('dps'))
    }
    expect(seen).toEqual([1000, 2000, 3000, 3000])
  })

  it('Shield lasts 3 turns of the holder and then goes', () => {
    const { battle, act } = setup()
    act.skill!.use('dps')
    battle.removeSummon(DRAGON) // so that no Souldragon action renews it
    const holderTurns: number[] = []
    battle.timeline.bus.on('turnEnd', (t) => {
      if (t.unit === 'dps') holderTurns.push(battle.party.shield('dps'))
    })
    battle.run()
    // Up through the end of its 3rd turn's countdown, then gone at the 3rd end (the enemy hits only reduce it).
    expect(holderTurns.length).toBeGreaterThanOrEqual(3)
    expect(holderTurns[0]).toBeGreaterThan(0)
    expect(holderTurns[2]).toBe(0)
  })
})

describe('Dan Heng PT: Souldragon as a summon', () => {
  it('is a timeline unit with 165 SPD and a full gauge, not in the party, appearing with the first Bondmate', () => {
    const { battle, act, read } = setup()
    expect(battle.timeline.has(DRAGON)).toBe(false)
    expect(read('souldragon')).toBe(false)
    act.skill!.use('dps')
    expect(battle.isSummon(DRAGON)).toBe(true)
    expect(battle.party.has(DRAGON)).toBe(false)
    expect(battle.timeline.spd(DRAGON)).toBe(SOULDRAGON_SPD)
    expect(battle.timeline.gauge(DRAGON)).toBe(10_000)
    // A second Skill (same or new Bondmate) does not add a second one.
    act.skill!.use('sup')
    expect(battle.summonsOf('dhpt')).toEqual([DRAGON])
  })

  it("is the Bondmate's battle event (data: SpecifyCaster, ChangeBattleEventOwner): its holder follows the Bondmate, its owner stays him", () => {
    const { battle, act } = setup()
    act.skill!.use('dps')
    expect(battle.summonsHeldBy('dps')).toEqual([DRAGON])
    expect(battle.summonsHeldBy('dhpt')).toEqual([])
    const gauge = battle.timeline.gauge(DRAGON)
    act.skill!.use('sup')
    expect(battle.summonsHeldBy('sup')).toEqual([DRAGON])
    expect(battle.summonsHeldBy('dps')).toEqual([])
    // Moved, not recreated; credit and kit stay his.
    expect(battle.timeline.gauge(DRAGON)).toBe(gauge)
    expect(battle.ownerOf(DRAGON)).toBe('dhpt')
    expect(battle.summonsOf('dhpt')).toEqual([DRAGON])
    expect(() => battle.setSummonHolder(DRAGON, 'nobody')).toThrow(/no member "nobody"/)
  })

  it('an unenhanced action deals no damage and comes at AV 10000 / 165', () => {
    const { battle, act, dealt, turns } = setup()
    act.skill!.use('dps')
    battle.run()
    const first = turns.find((t) => t.unit === DRAGON)!
    expect(first.at).toBeCloseTo(10_000 / 165, 9)
    expect(dealt.filter((d) => d.ability === 'FUA')).toHaveLength(0)
  })

  it('shields from an action: the talent\'s to all and Sublimity\'s to the lowest', () => {
    const { battle, act } = setup()
    act.skill!.use('dps')
    const afterSkill = ['dhpt', 'dps', 'sup'].map((k) => battle.party.shield(k))
    expect(afterSkill).toEqual([1000, 1000, 1000])
    // Run just the Souldragon's turn: stop the battle at its first turnEnd.
    const seen: number[][] = []
    battle.timeline.bus.on('turnEnd', (t) => {
      if (t.unit === DRAGON && seen.length === 0) seen.push(['dhpt', 'dps', 'sup'].map((k) => battle.party.shield(k)))
    })
    battle.run()
    // 1000 + 500 each; the lowest before Sublimity is the first (all tied), +250.
    expect(seen[0]).toEqual([1750, 1500, 1500])
  })

  it('the Ultimate enhances it for 2 actions: the Follow-Up is 80% ATK to all enemies, 60 toughness, as a follow-up of his', () => {
    const { battle, act, dealt, read, turns } = setup()
    act.skill!.use('dps')
    battle.party.setEnergy('dhpt', 135)
    act.ultimate!.use()
    expect(read('enhanced_actions')).toBe(2)
    const result = battle.run()
    const fua = dealt.filter((d) => d.ability === 'FUA')
    expect(fua).toHaveLength(2)
    expect(fua.every((d) => d.attacker === 'dhpt' && Math.abs(d.scaling - 0.8) < 1e-12 && Math.abs(d.damage - 800) < 1e-9)).toBe(true)
    // Its later turns are shield-only (no action of his: re-review 2026-12-08 item 1); the two enhanced ones are his Follow-Ups.
    expect(turns.filter((t) => t.unit === DRAGON).length).toBeGreaterThan(2)
    const dragonActions = result.actions.filter((a) => a.action === 'souldragon')
    expect(dragonActions).toHaveLength(2)
    expect(dragonActions.every((a) => a.actor === 'dhpt' && a.kind === 'followUp' && a.enemiesHit.length === 1)).toBe(true)
    expect(read('enhanced_actions')).toBe(0)
  })

  it('E3 raises the Follow-Up to 88%; E2 gives 4 actions and advances it 100% after the Ultimate', () => {
    const e3 = setup({ eidolon: 3 })
    e3.act.skill!.use('dps')
    e3.battle.party.setEnergy('dhpt', 135)
    e3.act.ultimate!.use()
    e3.battle.run()
    expect(e3.dealt.filter((d) => d.ability === 'FUA').every((d) => d.scaling === 0.88)).toBe(true)

    const e2 = setup({ eidolon: 2 })
    e2.act.skill!.use('dps')
    e2.battle.party.setEnergy('dhpt', 135)
    e2.act.ultimate!.use()
    expect(e2.read('enhanced_actions')).toBe(4)
    expect(e2.battle.timeline.gauge(DRAGON)).toBe(0)
    e2.battle.run()
    expect(e2.dealt.filter((d) => d.ability === 'FUA')).toHaveLength(4)
  })

  it('E2 doubles the Shields of an enhanced action', () => {
    const { battle, act } = setup({ eidolon: 2 })
    act.skill!.use('dps')
    battle.party.setEnergy('dhpt', 135)
    act.ultimate!.use()
    // After the Skill and Ultimate (E2 has the Lv10 Ultimate shield, 1000): 2000. The enhanced action adds 2 x 500 = 1000.
    expect(battle.party.shield('sup')).toBe(2000)
    const after: number[] = []
    battle.timeline.bus.on('turnEnd', (t) => {
      if (t.unit === DRAGON && after.length === 0) after.push(battle.party.shield('sup'))
    })
    battle.run()
    expect(after[0]).toBe(3000)
  })

  it('disappears when the Bondmate is knocked down, and the Bondmate buffs end', () => {
    const { battle, act, read, requests } = setup()
    act.skill!.use('dps')
    expect(read('souldragon')).toBe(true)
    battle.party.takeDamage('dps', 1e12, 'enemy1')
    expect(battle.timeline.has(DRAGON)).toBe(false)
    expect(read('has_bondmate')).toBe(false)
    requests.length = 0
    battle.member('sup').instance.actions.basic!.use()
    expect(requests.find((r) => r.attacker.characterId === 'ally')!.teammates[0]!.characterConditionals).toMatchObject({ bondmate: false })
  })

  it('disappears with him', () => {
    const { battle, act } = setup()
    act.skill!.use('dps')
    battle.party.takeDamage('dhpt', 1e12, 'enemy1')
    expect(battle.timeline.has(DRAGON)).toBe(false)
  })

  it('can be summoned again after it was lost', () => {
    const { battle, act } = setup()
    act.skill!.use('dps')
    battle.party.takeDamage('dps', 1e12, 'enemy1')
    act.skill!.use('sup')
    expect(battle.timeline.has(DRAGON)).toBe(true)
  })
})

describe('Dan Heng PT: Sylvanity', () => {
  it('advances him 40% at the start of combat', () => {
    const { battle, turns } = setup()
    battle.run()
    // 100 SPD: 100 AV for a full gauge; 40% advanced it is 60. The Skill's rule is not in this policy, so he basics.
    expect(turns.find((t) => t.unit === 'dhpt')!.at).toBeCloseTo(60, 9)
  })

  it('when the Bondmate attacks he gets 6 energy and the Souldragon advances 15%; a teammate\'s attack does nothing', () => {
    const { battle, act } = setup()
    act.skill!.use('dps')
    expect(battle.party.get('dhpt').energy).toBe(30)
    battle.member('sup').instance.actions.basic!.use()
    expect(battle.party.get('dhpt').energy).toBe(30)
    expect(battle.timeline.gauge(DRAGON)).toBe(10_000)
    battle.member('dps').instance.actions.basic!.use()
    expect(battle.party.get('dhpt').energy).toBe(36)
    expect(battle.timeline.gauge(DRAGON)).toBe(8_500)
  })
})

describe('Dan Heng PT: what the kernel is told', () => {
  const lastTeammateOf = (requests: DamageRequest[], attacker: string) => {
    const mine = requests.filter((r) => r.attacker.characterId === 'ally')
    expect(mine.length).toBeGreaterThan(0)
    void attacker
    return mine[mine.length - 1]!
  }

  it('the Bondmate gets the switch on and his ATK when the Skill was used; the others get it off', () => {
    const { battle, act, requests } = setup()
    act.skill!.use('dps')
    battle.member('dps').instance.actions.basic!.use()
    expect(lastTeammateOf(requests, 'dps').teammates[0]!.characterConditionals).toEqual({
      bondmate: true,
      sourceAtk: ATK,
      cyreneSpecialEffect: false,
      e1ResPen: false,
      e4DmgReduction: true,
      e6Buffs: false,
    })
    battle.member('sup').instance.actions.basic!.use()
    expect(lastTeammateOf(requests, 'sup').teammates[0]!.characterConditionals).toEqual({
      bondmate: false,
      sourceAtk: 0,
      cyreneSpecialEffect: false,
      e1ResPen: false,
      e4DmgReduction: false,
      e6Buffs: false,
    })
  })

  it('before any Skill nobody is the Bondmate', () => {
    const { battle, requests } = setup()
    battle.member('dps').instance.actions.basic!.use()
    expect(lastTeammateOf(requests, 'dps').teammates[0]!.characterConditionals).toMatchObject({ bondmate: false })
  })

  it('E1: +1 SP with the Ultimate, and the RES PEN switch is on for the Bondmate for 3 of its turns', () => {
    const { battle, act, requests } = setup({ eidolon: 1, start: { energy: 0, skillPoints: 2, techniques: false } })
    act.skill!.use('dps')
    battle.party.setEnergy('dhpt', 135)
    act.ultimate!.use()
    expect(battle.skillPoints).toBe(2) // 2 - 1 + 1
    const ask = (key: string) => {
      battle.member(key).instance.actions.basic!.use()
      return lastTeammateOf(requests, key).teammates[0]!.characterConditionals!.e1ResPen
    }
    expect(ask('dps')).toBe(true)
    expect(ask('sup')).toBe(false)
    // Counted on the Bondmate's own turns: let three of them pass.
    battle.run()
    expect(battle.timeline.modifiers.has('dps', 'dhpt.e1_res_pen')).toBe(false)
  })

  it('E6: the Bondmate gets e6Buffs; every other attacker gets the Vulnerability injected and no DEF ignore; he gets it too', () => {
    const { battle, act, requests } = setup({ eidolon: 6 })
    act.skill!.use('dps')
    battle.member('dps').instance.actions.basic!.use()
    let r = lastTeammateOf(requests, 'dps')
    expect(r.teammates[0]!.characterConditionals).toMatchObject({ bondmate: true, e6Buffs: true })
    expect(r.injectedBuffs).toBeUndefined()

    battle.member('sup').instance.actions.basic!.use()
    r = lastTeammateOf(requests, 'sup')
    expect(r.teammates[0]!.characterConditionals).toMatchObject({ bondmate: false, e6Buffs: false })
    expect(r.injectedBuffs).toEqual([expect.objectContaining({ stat: 'VULNERABILITY', value: 0.2, target: 'team' })])

    act.basic!.use()
    // His own request (the kernel may already have it cached from the live Empyreanity read, so take the last one he made).
    const own = requests.filter((q) => q.attacker.characterId === '1414').at(-1)!
    expect(own.injectedBuffs).toEqual([expect.objectContaining({ stat: 'VULNERABILITY', value: 0.2, target: 'self' })])
  })

  it('E6 buffs need a Bondmate on the field; below E6 nothing is injected', () => {
    const own = (requests: DamageRequest[]) => requests.filter((r) => r.attacker.characterId === '1414')
    const noE6 = setup({ eidolon: 5 })
    noE6.act.skill!.use('dps')
    noE6.act.basic!.use()
    expect(own(noE6.requests)).not.toHaveLength(0)
    expect(own(noE6.requests).every((r) => r.injectedBuffs === undefined)).toBe(true)

    const e6 = setup({ eidolon: 6 })
    e6.act.basic!.use()
    expect(own(e6.requests)).not.toHaveLength(0)
    expect(own(e6.requests).every((r) => r.injectedBuffs === undefined)).toBe(true)
  })
})

describe('Dan Heng PT: his shields are his own key (Party.shieldOf)', () => {
  it('stacks on his own shield only, up to 300% of the Skill\'s, and leaves another source\'s shield untouched', () => {
    const { battle, act } = setup()
    // A foreign shield of 2000 (Texture of Memories, say) and his own 1000 from a first Skill.
    act.skill!.use('dps')
    battle.party.setShield('dps', 'foreign', 2000)
    expect(battle.party.shieldOf('dps', 'dhpt.shield')).toBe(1000)
    // The second Skill: his own 1000 + 1000. If the foreign 2000 were counted it would be 3000 (the cap), then 3000 + 1000 capped.
    act.skill!.use('dps')
    expect(battle.party.shieldOf('dps', 'dhpt.shield')).toBe(2000)
    expect(battle.party.shieldOf('dps', 'foreign')).toBe(2000)
    act.skill!.use('dps')
    act.skill!.use('dps')
    expect(battle.party.shieldOf('dps', 'dhpt.shield')).toBe(3000) // the cap is 300% of the Skill's 1000, his own only
    expect(battle.party.shieldOf('dps', 'foreign')).toBe(2000)
    // What absorbs is still the largest of the two.
    expect(battle.party.shield('dps')).toBe(3000)
  })
})

describe('Dan Heng PT: ATK comes from Battle.combatStats', () => {
  it('sizes his shields from the kernel\'s ATK for him, the number the runner prices with', () => {
    const { battle, act, requests } = setup()
    expect(battle.combatStats('dhpt').ATK).toBe(ATK)
    act.skill!.use('dps')
    expect(battle.party.shield('dps')).toBe(shieldAmount(danHengPTScalings(0).skillShield, ATK))
    expect(requests.some((r) => r.attacker.characterId === '1414')).toBe(true)
  })

  it('Empyreanity follows his live ATK (review DH-4): a teammate\'s ATK buff on him after the Skill reaches the Bondmate\'s sourceAtk', () => {
    const buff = { on: false }
    /** A teammate that gives every other attacker +50% ATK while `buff.on`. */
    const Buffer: Kit = { ...Ally, create: (battle, self) => ({ ...Ally.create(battle, self), teammateState: () => (buff.on ? { injectedBuffs: [{ stat: 'ATK_PERCENT' as const, value: 0.5, target: 'team' as const, label: 'test' }] } : {}) }) }
    const requests: DamageRequest[] = []
    const { battle, act } = setup({ members: [dhpt(), ally('dps'), { ...ally('sup'), kit: Buffer }], kernel: makeKernel(requests) })
    act.skill!.use('dps')
    const bondmateSourceAtk = () => {
      battle.member('dps').instance.actions.basic!.use()
      const mine = requests.filter((r) => r.attacker.characterId === 'ally' && r.teammates.some((t) => t.characterId === '1414' && t.characterConditionals?.bondmate === true))
      return mine.at(-1)!.teammates.find((t) => t.characterId === '1414')!.characterConditionals!.sourceAtk
    }
    expect(bondmateSourceAtk()).toBe(ATK)
    buff.on = true
    // Re-read after the next action (the Bondmate's own Basic ATK above is one), so the following attack sees 4,500.
    battle.member('sup').instance.actions.basic!.use()
    expect(bondmateSourceAtk()).toBeCloseTo(ATK * 1.5, 9)
  })
})

describe('Dan Heng PT: the enhanced-action count adds up (review DH-3)', () => {
  it('two Ultimates before the Souldragon acts give 4 enhanced actions, not 2', () => {
    const { battle, act, read } = setup()
    act.skill!.use('dps')
    battle.party.setEnergy('dhpt', 135)
    act.ultimate!.use()
    battle.party.setEnergy('dhpt', 135)
    act.ultimate!.use()
    expect(read('enhanced_actions')).toBe(4)
  })

  it('an enhanced action gives its shields before its Follow-Up hits (data order, review DH-8)', () => {
    const { battle, act, dealt } = setup()
    act.skill!.use('dps')
    battle.party.setEnergy('dhpt', 135)
    act.ultimate!.use()
    // Skill 1000 + Ultimate 1000 on every ally before the Souldragon acts.
    expect(battle.party.shield('dps')).toBe(2000)
    let atHit: number | undefined
    battle.timeline.bus.on('damageDealt', (d) => { if (d.ability === 'FUA' && atHit === undefined) atHit = battle.party.shield('dps') })
    battle.run()
    expect(dealt.some((d) => d.ability === 'FUA')).toBe(true)
    // The talent's 500 is already on when the hit lands.
    expect(atHit).toBe(2500)
  })

  it('an Ultimate before any Skill (no Souldragon yet) keeps its 2 enhanced actions for the Souldragon the next Skill summons', () => {
    const { battle, act, read, dealt } = setup()
    battle.party.setEnergy('dhpt', 135)
    act.ultimate!.use()
    expect(read('souldragon')).toBe(false)
    expect(read('enhanced_actions')).toBe(2)
    act.skill!.use('dps')
    battle.run()
    expect(dealt.filter((d) => d.ability === 'FUA')).toHaveLength(2)
  })
})

describe('Dan Heng PT: the Bondmate\'s Additional DMG (K23)', () => {
  const additional = (dealt: EngineEvents['damageDealt'][]) => dealt.filter((d) => d.ability === 'EXTRA')
  /** Skill on the Bondmate, then the Ultimate: the Souldragon is enhanced. */
  const enhance = (s: ReturnType<typeof setup>, bondmate = 'dps') => {
    s.act.skill!.use(bondmate)
    s.battle.party.setEnergy('dhpt', 135)
    s.act.ultimate!.use()
  }

  it('gives the Bondmate one extra Additional hit at 1.0 x ATK, and nobody else', () => {
    const { battle, act, requests } = setup()
    act.skill!.use('dps')
    battle.member('dps').instance.actions.basic!.use()
    battle.member('sup').instance.actions.basic!.use()
    const mine = requests.filter((r) => r.attacker.characterId === 'ally')
    expect(mine.at(-2)!.extraHits).toEqual([{ id: 'dhpt.bondmate_additional', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 }])
    expect(mine.at(-1)!.extraHits).toBeUndefined()
  })

  it('the enhanced Souldragon: 80% of the Bondmate\'s ATK to every enemy, credited to the Bondmate, twice for the 2 actions', () => {
    const s = setup({ enemyCount: 3 })
    enhance(s)
    s.battle.run()
    const extra = additional(s.dealt).filter((d) => d.scaling !== 0.4)
    expect(extra.every((d) => d.attacker === 'dps')).toBe(true)
    // 2 actions x 3 enemies at 0.8 x 500, plus E6's none (E0): the Souldragon's own parts.
    expect(extra.filter((d) => d.scaling === 0.8)).toHaveLength(6)
    expect(extra.filter((d) => d.scaling === 0.8).every((d) => d.damage === 0.8 * EXTRA_PRICE)).toBe(true)
  })

  it('E3: 88%; E2: doubled on top of its 4 actions (E3 has E2 too)', () => {
    // Eidolons add up: at E3 the Follow-Up is 88% and E2's doubling applies, 1.76 of the Bondmate's ATK, in 4 actions.
    const e3 = setup({ eidolon: 3 })
    enhance(e3)
    e3.battle.run()
    const e3Hits = additional(e3.dealt).filter((d) => d.scaling === 1.76)
    expect(e3Hits).toHaveLength(4)
    expect(e3Hits.every((d) => d.damage === 1.76 * EXTRA_PRICE)).toBe(true)

    const e2 = setup({ eidolon: 2 })
    enhance(e2)
    e2.battle.run()
    const doubled = additional(e2.dealt).filter((d) => d.scaling === 1.6)
    expect(doubled).toHaveLength(4)
    expect(doubled.every((d) => d.damage === 1.6 * EXTRA_PRICE)).toBe(true)
  })

  it('Sublimity: 40% of the Bondmate\'s ATK on the one enemy with the highest HP, doubled by E2', () => {
    const s = setup({ enemyCount: 3 })
    enhance(s)
    // The other two have already lost HP: the third has the most.
    const [first, second, third] = s.battle.enemies.ids
    s.battle.enemies.takeDamage(first!, 50_000)
    s.battle.enemies.takeDamage(second!, 80_000)
    s.battle.run()
    const sublimity = additional(s.dealt).filter((d) => d.scaling === 0.4)
    expect(sublimity).toHaveLength(2)
    expect(sublimity.every((d) => d.enemy === third && d.attacker === 'dps' && d.damage === 0.4 * EXTRA_PRICE)).toBe(true)

    const e2 = setup({ eidolon: 2, enemyCount: 3 })
    enhance(e2)
    e2.battle.run()
    const doubled = additional(e2.dealt).filter((d) => d.scaling === 0.8 && d.damage === 0.8 * EXTRA_PRICE)
    // 0.8 is also the Follow-Up's own multiple at E0 but at E2 that one is 1.6: every 0.8 here is Sublimity's, one enemy per action.
    expect(doubled).toHaveLength(4)
  })

  it('E6: 330% of the Bondmate\'s ATK to all enemies when he uses the Ultimate, not doubled by E2', () => {
    const e6 = setup({ eidolon: 6, enemyCount: 3 })
    e6.act.skill!.use('dps')
    e6.battle.party.setEnergy('dhpt', 135)
    e6.dealt.length = 0
    e6.act.ultimate!.use()
    const now = additional(e6.dealt)
    expect(now).toHaveLength(3)
    expect(now.every((d) => d.attacker === 'dps' && d.scaling === 3.3 && d.damage === 3.3 * EXTRA_PRICE)).toBe(true)

    const e5 = setup({ eidolon: 5, enemyCount: 3 })
    e5.act.skill!.use('dps')
    e5.battle.party.setEnergy('dhpt', 135)
    e5.act.ultimate!.use()
    expect(additional(e5.dealt)).toHaveLength(0)
  })

  it('goes to whoever is the Bondmate at the time, and nobody when there is none', () => {
    const s = setup({ enemyCount: 1 })
    enhance(s, 'dps')
    s.act.skill!.use('sup') // the Bondmate moves; the enhancement stays
    s.battle.run()
    const extra = additional(s.dealt)
    expect(extra.length).toBeGreaterThan(0)
    expect(extra.every((d) => d.attacker === 'sup')).toBe(true)

    // No Bondmate: the Souldragon never appears, so there is no enhanced action and no Additional DMG.
    const none = setup()
    none.battle.party.setEnergy('dhpt', 135)
    none.act.ultimate!.use()
    none.battle.run()
    expect(additional(none.dealt)).toHaveLength(0)
  })

  it('is not an attack of the Bondmate: no Sylvanity energy or advance, no action of his in the log', () => {
    const s = setup()
    enhance(s)
    const energyBefore = s.battle.party.get('dhpt').energy
    s.battle.removeSummon(DRAGON) // so the run does not move the gauge by itself
    s.battle.addSummon({
      id: DRAGON,
      owner: 'dhpt',
      baseSpd: 1,
      takeTurn: () => {},
    })
    const gaugeBefore = s.battle.timeline.gauge(DRAGON)
    const listener: string[] = []
    s.battle.timeline.bus.on('actionUsed', (a) => listener.push(a.actor))
    s.battle.attack({ attacker: 'dps', ability: 'EXTRA', parts: [{ shape: 'aoe', scaling: 0.8, hit: s.battle.extraHitIndex('dps', 'dhpt.bondmate_additional'), additional: true }] })
    expect(s.battle.party.get('dhpt').energy).toBe(energyBefore)
    expect(s.battle.timeline.gauge(DRAGON)).toBe(gaugeBefore)
    expect(listener).toEqual([])
  })
})

describe('Dan Heng PT: the Souldragon\'s Follow-Up toughness', () => {
  // IN-GAME CHECK: the text puts 60 on the Talent's line; Fribbels has toughnessDmg(10) on the Follow-Up, which is 30 here.
  it('is 60 per enemy as the text says (Fribbels\' own number would be 30)', () => {
    expect(TOUGHNESS_FOLLOW_UP).toBe(60)
    const s = setup({ enemyCount: 3 })
    s.act.skill!.use('dps')
    s.battle.party.setEnergy('dhpt', 135)
    s.act.ultimate!.use()
    const toughness = () => s.battle.enemies.ids.map((id) => s.battle.enemies.toughness(id))
    let before: number[] = []
    const after: number[][] = []
    s.battle.timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === DRAGON && before.length === 0) before = toughness()
    })
    s.battle.timeline.bus.on('turnEnd', (turn) => {
      if (turn.unit === DRAGON && after.length === 0) after.push(toughness())
    })
    s.battle.run()
    // The first enhanced action takes 60 from every enemy.
    expect(after).toHaveLength(1)
    expect(before.map((v, i) => v - after[0]![i]!)).toEqual([60, 60, 60])
  })
})

// Re-review 2026-12-08 (review-dhpt-1414-2026-12-08.md) items 1 and 2.
// Item 1 (DH-R1): an unenhanced Souldragon turn is `Avatar_DanHengPT_00_BE_InsertShield` (dispel + shields, no DamageByAttackProperty,
// priority AvatarBuffSelf): not an attack, so not a Follow-Up ATK of his. Only the enhanced turn (`BE_InsertAttack`, AttackType Insert) is.
// Item 2 (DH-R2): `BE_InsertAttack_Phase02` deals four DamageByAttackProperty hits on AllEnemy, HitSplitRatio 0.25 each (P2 80% in all).
describe('Dan Heng PT: which Souldragon turns are Follow-Up ATKs, and how many hits (re-review 2026-12-08)', () => {
  const ASH = 'The Ashblazing Grand Duke'
  const withAshblazing = (eidolon = 0): MemberSetup => ({
    ...dhpt(eidolon),
    equipment: {
      lightCone: lightConeWithoutBehaviour({ id: 'x', name: 'x', reason: 'test' }),
      sets: [{ module: TheAshblazingGrandDuke, pieces: 4 as const }],
    },
  })

  it('a shield-only turn is no Follow-Up: no followUp action, shields still given; the enhanced turns are', () => {
    const { battle, act, turns } = setup()
    act.skill!.use('dps')
    battle.party.setEnergy('dhpt', 135)
    act.ultimate!.use()
    const shieldBefore: number[] = []
    const shieldAfter: number[] = []
    battle.timeline.bus.on('turnStart', (t) => { if (t.unit === DRAGON) shieldBefore.push(battle.party.shield('sup')) })
    battle.timeline.bus.on('turnEnd', (t) => { if (t.unit === DRAGON) shieldAfter.push(battle.party.shield('sup')) })
    const result = battle.run()
    const dragonTurns = turns.filter((t) => t.unit === DRAGON).length
    expect(dragonTurns).toBeGreaterThan(2)
    const followUps = result.actions.filter((a) => a.actor === 'dhpt' && a.kind === 'followUp')
    // Exactly the 2 enhanced actions of the Ultimate, each hitting the enemy.
    expect(followUps).toHaveLength(2)
    expect(followUps.every((a) => a.action === 'souldragon' && a.enemiesHit.length === 1)).toBe(true)
    // A later shield-only turn still adds the talent shield + Sublimity (500 + 250 on the first tied ally) on top, up to the cap of 3000.
    const k = 2
    expect(shieldAfter[k]!).toBeGreaterThan(shieldBefore[k]! - 1e-9)
    expect(shieldAfter[k]! - shieldBefore[k]!).toBe(Math.min(500, 3000 - shieldBefore[k]!))
  })

  it('4-pc Ashblazing: a shield-only turn keeps the stacks of the last Follow-Up', () => {
    const { battle, act } = setup({ members: [withAshblazing(), ally('dps'), ally('sup')] })
    act.skill!.use('dps')
    battle.party.setEnergy('dhpt', 135)
    act.ultimate!.use()
    const atTurnEnd: Array<number | undefined> = []
    battle.timeline.bus.on('turnEnd', (t) => {
      if (t.unit === DRAGON) atTurnEnd.push(battle.timeline.modifiers.get('dhpt', 'set.115.stacks')?.stacks)
    })
    battle.run()
    // 1 enemy: each enhanced Follow-Up deals 4 hits, so 4 stacks; the third (shield-only) turn changes nothing.
    expect(atTurnEnd[0]).toBe(4)
    expect(atTurnEnd[1]).toBe(4)
    expect(atTurnEnd[2]).toBe(4)
  })

  it('the enhanced Follow-Up is 4 hits of 20% on every enemy (60 toughness in all): Ashblazing prices it at its 4n hits', () => {
    for (const [enemyCount, mean, left] of [[1, 2.5, 4], [3, 68 / 12, 8], [5, (36 + 12 * 8) / 20, 8]] as const) {
      const requests: DamageRequest[] = []
      const { battle, act, dealt } = setup({ enemyCount, members: [withAshblazing(), ally('dps'), ally('sup')], kernel: makeKernel(requests) })
      act.skill!.use('dps')
      battle.party.setEnergy('dhpt', 135)
      act.ultimate!.use()
      let toughBefore: number[] = []
      let toughAfter: number[] = []
      battle.timeline.bus.on('turnStart', (t) => {
        if (t.unit === DRAGON && toughBefore.length === 0) toughBefore = battle.enemies.ids.map((id) => battle.enemies.toughness(id))
      })
      let stacks: number | undefined
      battle.timeline.bus.on('turnEnd', (t) => {
        if (t.unit === DRAGON && toughAfter.length === 0) {
          toughAfter = battle.enemies.ids.map((id) => battle.enemies.toughness(id))
          stacks = battle.timeline.modifiers.get('dhpt', 'set.115.stacks')?.stacks
        }
      })
      requests.length = 0
      battle.run()
      // Fribbels' model (getHitMultiByTargetsAndHits): every hit on every enemy adds a stack, a hit priced at its own count, so the
      // attack's mean over i = 1..4n of min(8, i): 1 enemy (1+2+3+4)/4 = 2.5; 3 enemies (1+...+8 + 4 x 8)/12 = 5.67; 5: (36 + 12 x 8)/20 = 6.6.
      // (Requests are cached per state, so look for the value among his requests; his other actions see 0 or the stacks left.)
      const seen = requests.filter((r) => r.attacker.characterId === '1414').map((r) => r.setConditionals?.[ASH] as number)
      expect(seen.some((v) => Math.abs(v - mean) < 1e-9), `seen ${JSON.stringify(seen)}`).toBe(true)
      expect(stacks).toBe(left)
      // Damage unchanged: 4 x 20% = 80% of his ATK per enemy (fake kernel: 1,000 per 100%).
      const first = dealt.filter((d) => d.ability === 'FUA').slice(0, enemyCount)
      for (const d of first) expect(d.damage).toBeCloseTo(800, 9)
      expect(toughBefore.map((v, i) => v - toughAfter[i]!)).toEqual(Array(enemyCount).fill(60))
    }
  })
})

// Re-review 2026-12-08 test gaps (mutations M3, M4, M5 survived there).
describe('Dan Heng PT: re-review test gaps (2026-12-08)', () => {
  it('M4: a new Bondmate moves the Souldragon with its partly-run gauge (not recreated with a full one)', () => {
    const { battle, act } = setup()
    act.skill!.use('dps')
    // The Bondmate attacks: Sylvanity advances the Souldragon 15% (gauge 8,500).
    battle.member('dps').instance.actions.basic!.use()
    expect(battle.timeline.gauge(DRAGON)).toBe(8_500)
    act.skill!.use('sup')
    expect(battle.summonsHeldBy('sup')).toEqual([DRAGON])
    expect(battle.timeline.gauge(DRAGON)).toBe(8_500)
  })

  it('M5: a Bondmate action that hits no enemy gives no Sylvanity energy or advance', () => {
    const Buffer: Kit = {
      characterId: 'ally',
      path: 'Harmony',
      element: 'Ice',
      maxEnergy: 0,
      create: (b, self) => ({
        actions: { basic: { kind: 'basic', canUse: () => true, use: () => b.performAction(self.key, 'basic', 'basic', () => b.gainSkillPoints(1)) } },
        attackerState: () => ({}),
        teammateState: () => ({}),
      }),
    }
    const { battle, act } = setup({ members: [dhpt(), { ...ally('dps'), kit: Buffer }, ally('sup')] })
    act.skill!.use('dps')
    expect(battle.party.get('dhpt').energy).toBe(30)
    battle.member('dps').instance.actions.basic!.use()
    expect(battle.party.get('dhpt').energy).toBe(30)
    expect(battle.timeline.gauge(DRAGON)).toBe(10_000)
  })

  it('M3: at E2 a shield-only (unenhanced) turn gives the plain shields, not doubled', () => {
    const { battle, act } = setup({ eidolon: 2 })
    act.skill!.use('dps')
    // Skill shield 1,000 each (E2 has the Lv10 Skill). The first Souldragon turn is unenhanced: talent 10% x 3000 + 200 = 500 on
    // everyone, Sublimity 5% x 3000 + 100 = 250 on the first-tied lowest (dhpt). Doubled would be 1,000 / 500.
    const after: number[][] = []
    battle.timeline.bus.on('turnEnd', (t) => {
      if (t.unit === DRAGON && after.length === 0) after.push(['dhpt', 'dps', 'sup'].map((k) => battle.party.shield(k)))
    })
    battle.run()
    expect(after[0]).toEqual([1750, 1500, 1500])
  })
})

describe('Dan Heng PT: E1 and a Bondmate who changes after the Ultimate', () => {
  it('the RES PEN switch is on only for the Bondmate that holds the buff', () => {
    const { battle, act } = setup({ eidolon: 1 })
    // What the kernel is told about him when `key` attacks (the request itself is cached, so ask the state the battle asks).
    const switchFor = (key: string) => battle.member('dhpt').instance.teammateState(battle.member(key), battle.primary).characterConditionals!
    act.skill!.use('dps')
    battle.party.setEnergy('dhpt', 135)
    act.ultimate!.use() // E1: the buff lands on the Bondmate, dps
    expect(battle.timeline.modifiers.has('dps', 'dhpt.e1_res_pen')).toBe(true)
    expect(switchFor('dps')).toMatchObject({ bondmate: true, e1ResPen: true })
    expect(switchFor('sup')).toMatchObject({ bondmate: false, e1ResPen: false })

    // The Bondmate changes to sup within the 3 turns: sup did not get the buff, and dps is no longer the Bondmate.
    act.skill!.use('sup')
    expect(battle.timeline.modifiers.has('sup', 'dhpt.e1_res_pen')).toBe(false)
    expect(switchFor('sup')).toMatchObject({ bondmate: true, e1ResPen: false })
    expect(switchFor('dps')).toMatchObject({ bondmate: false, e1ResPen: false })

    // Back to the holder while the buff lasts: it reaches him again.
    act.skill!.use('dps')
    expect(switchFor('dps')).toMatchObject({ bondmate: true, e1ResPen: true })
    expect(switchFor('sup')).toMatchObject({ bondmate: false, e1ResPen: false })
  })
})

describe('Dan Heng PT: the Technique (Earthrend), a free Skill on the overworld leader at battle start', () => {
  /** The state when the first turn of the battle starts (after every battle-start effect). */
  const atFirstTurn = (s: ReturnType<typeof setup>) => {
    let seen: { sp: number, energy: number, bondmate: boolean, dragon: boolean, shields: number[], bondmateOf: Record<string, unknown> } | undefined
    const switchFor = (key: string) => s.battle.member('dhpt').instance.teammateState(s.battle.member(key), s.battle.primary).characterConditionals!
    s.battle.timeline.bus.on('turnStart', () => {
      seen ??= {
        sp: s.battle.skillPoints,
        energy: s.battle.party.get('dhpt').energy,
        bondmate: s.read('has_bondmate') as boolean,
        dragon: s.read('souldragon') as boolean,
        shields: ['dhpt', 'dps', 'sup'].map((k) => s.battle.party.shield(k)),
        bondmateOf: Object.fromEntries(['dps', 'sup'].map((k) => [k, switchFor(k)])),
      }
    })
    const result = s.battle.run()
    return { seen: seen!, result }
  }
  const on = { energy: 0, skillPoints: 5, techniques: true }

  it('with techniques on: the Skill on the first other member, no Skill Point, 30 energy, Shields, Souldragon at AV 10000 / 165', () => {
    const s = setup({ start: on })
    const { seen, result } = atFirstTurn(s)
    expect(seen.sp).toBe(5)
    expect(seen.energy).toBe(30)
    expect(seen.bondmate).toBe(true)
    expect(seen.dragon).toBe(true)
    expect(seen.shields).toEqual([1000, 1000, 1000])
    expect(seen.bondmateOf.dps).toMatchObject({ bondmate: true, sourceAtk: ATK })
    expect(seen.bondmateOf.sup).toMatchObject({ bondmate: false, sourceAtk: 0 })
    // One action of his, his Skill at AV 0, before any turn, with no Skill Point spent.
    expect(result.actions[0]).toMatchObject({ actor: 'dhpt', action: 'skill', kind: 'skill', at: 0, skillPointsBefore: 5, skillPointsAfter: 5 })
    expect(result.actions.filter((a) => a.at === 0 && a.actor === 'dhpt')).toHaveLength(1)
    // An inserted action does not use his turn: Sylvanity's 40% still puts it at 60 AV (100 SPD).
    expect(s.turns.find((t) => t.unit === 'dhpt')!.at).toBeCloseTo(60, 9)
    expect(s.turns.find((t) => t.unit === DRAGON)!.at).toBeCloseTo(10_000 / SOULDRAGON_SPD, 9)
  })

  it('is inserted after every member\'s battle-start effects (K37), even a teammate after him in party order', () => {
    const seenAtStart: boolean[] = []
    let probeBattle: Battle | undefined
    const Probe: Kit = {
      ...Ally,
      create: (battle, self) => {
        probeBattle = battle
        return { ...Ally.create(battle, self), onBattleStart: () => void seenAtStart.push(battle.member('dhpt').instance.quantities!.has_bondmate!() as boolean) }
      },
    }
    const s = setup({ start: on, members: [dhpt(), { ...ally('dps'), kit: Probe }, ally('sup')] })
    const { seen } = atFirstTurn(s)
    expect(seenAtStart).toEqual([false])
    expect(seen.bondmate).toBe(true)
    expect(() => probeBattle!.insertAtBattleStart(() => {})).toThrow(/already started/)
  })

  it('the default is the first other member in party order, wherever he stands', () => {
    const s = setup({ start: on, eidolon: 4, members: [ally('sup'), dhpt(4), ally('dps')] })
    s.battle.run()
    expect(s.battle.party.damageTakenMultiplier('sup')).toBeCloseTo(0.8, 12)
    expect(s.battle.party.damageTakenMultiplier('dps')).toBe(1)
  })

  it('technique_bondmate picks the member', () => {
    const named = (key: string): MemberSetup => ({ ...dhpt(4), kit: makeDanHengPT({ techniqueBondmate: key }) })
    const s = setup({ start: on, members: [named('sup'), ally('dps'), ally('sup')] })
    const { seen } = atFirstTurn(s)
    expect(seen.bondmateOf.sup).toMatchObject({ bondmate: true, sourceAtk: ATK })
    expect(seen.bondmateOf.dps).toMatchObject({ bondmate: false })
    expect(s.battle.party.damageTakenMultiplier('sup')).toBeCloseTo(0.8, 12)
    expect(() => setup({ start: on, members: [named('dhpt'), ally('dps'), ally('sup')] }).battle.run()).toThrow(/cannot be himself/)
    expect(() => setup({ start: on, members: [named('evernight'), ally('dps'), ally('sup')] }).battle.run()).toThrow(/not a member/)
  })

  it('through the registry: the scenario option configures the kit', () => {
    const kit = kitFor('1414', KITS, { technique_bondmate: 'sup' })
    const s = setup({ start: on, members: [{ ...dhpt(), kit }, ally('dps'), ally('sup')] })
    expect(atFirstTurn(s).seen.bondmateOf.sup).toMatchObject({ bondmate: true })
  })

  it('with techniques off (the scenario\'s, or his own): no Skill, no Bondmate, no Souldragon, as before', () => {
    for (const s of [
      setup({ start: { ...on, techniques: false } }),
      setup({ start: on, members: [{ ...dhpt(), technique: false }, ally('dps'), ally('sup')] }),
    ]) {
      const { seen, result } = atFirstTurn(s)
      expect(seen).toMatchObject({ sp: 5, energy: 0, bondmate: false, dragon: false, shields: [0, 0, 0] })
      expect(result.actions.filter((a) => a.actor === 'dhpt' && a.kind === 'skill')).toHaveLength(0)
      expect(s.turns.find((t) => t.unit === 'dhpt')!.at).toBeCloseTo(60, 9)
    }
  })
})
