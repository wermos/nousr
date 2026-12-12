import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Rule } from '../scenario/types'
import { isDeparted } from './allyAbilities'
import { EagleOfTwilightLine } from '../equipment/eagleOfTwilightLine'
import { lightConeWithoutBehaviour } from '../equipment/equipment'
import { DanHengPT } from './danHengPT'
import type { Kit } from './kit'
import {
  BIDE_MODIFIER,
  CALAMITY,
  E1_MODIFIER,
  FOUNDATION,
  khaslanaClockId,
  Phainon,
  phainonScalings,
  SPD_MODIFIER,
  TALENT_CD_MODIFIER,
  transformRatio,
} from './phainon'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const HP = 10_000
const HP_TRANSFORMED = 37_000
const CLOCK = khaslanaClockId('ph')
/**
 * Phainon's `BaseSpeed` property with Thus Burns the Dawn (the account's light cone): 94 (`AvatarPromotionConfig` SpeedBase) + 12
 * (`EquipmentSkillConfig` 23044 `AbilityProperty BaseSpeed`), the member's `stats.baseSpd` in `phSetup` (user decision 2026-12-08, PH-H).
 */
const BASE_SPEED = 106

/** Per 100% of the multiple: BASIC 1,000, SKILL 2,000, ULT 3,000, FUA 4,000 (the same in both forms). */
function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      // Others: a Basic ATK; Dan Heng PT's Ultimate and Souldragon Follow-Up too (the real-Souldragon Coreflame test).
      if (request.attacker.characterId !== '1408') return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], ULT: [{ damage: 1000, scaling: 1 }], FUA: [{ damage: 1000, scaling: 1 }], ...(request.extraHits && { EXTRA: request.extraHits.map((h) => ({ damage: 100 * h.multiple, scaling: h.multiple })) }) })
      const transformed = request.attacker.characterConditionals?.transformedState === true
      return fakeResult(
        {
          BASIC: [{ damage: 1000, scaling: 1 }],
          SKILL: [{ damage: 2000, scaling: 1 }],
          ULT: [{ damage: 3000, scaling: 1 }],
          FUA: [{ damage: 4000, scaling: 1 }],
          BREAK: [{ damage: 0 }],
        },
        { ATK: 0, DEF: 0, HP: transformed ? HP_TRANSFORMED : HP, SPD: 94, CR: 0, CD: 0, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: 0 },
      )
    },
  }
}

/** A teammate whose actions give the named target a buff, a Shield, a heal or energy, and an Ultimate with no condition. */
const Helper: Kit = {
  characterId: 'helper',
  path: 'Harmony',
  element: 'Ice',
  maxEnergy: 100,
  create: (battle, self) => {
    const me = self.key
    const act = (name: string, body: (target: string) => void) => ({
      kind: 'skill' as const,
      canUse: () => true,
      use: (target?: string) => battle.performAction(me, name, 'skill', () => body(target ?? 'ph')),
    })
    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () => battle.performAction(me, 'basic', 'basic', () => battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
        },
        buff: act('buff', (t) => battle.timeline.modifiers.apply({ id: `${me}.buff`, target: t, source: me, duration: { turns: 2, tick: 'turnEnd' } })),
        shield: act('shield', (t) => battle.party.setShield(t, `${me}.shield.${Math.random()}`, 100, me)),
        heal: act('heal', (t) => battle.party.heal(t, 100, me)),
        energy: act('energy', (t) => battle.party.gainEnergy(t, 10, { fixed: true })),
        double: act('double', (t) => {
          battle.party.setShield(t, `${me}.shield.1`, 100, me)
          battle.party.setShield(t, `${me}.shield.2`, 200, me)
        }),
        curse: act('curse', (t) => battle.timeline.modifiers.apply({ id: `${me}.curse`, target: t, source: me, debuff: true })),
        // A buff from another member landing during this action (another kit reacting to it).
        proxy: act('proxy', (t) => battle.timeline.modifiers.apply({ id: `${me}.proxy`, target: t, source: me === 'a' ? 'b' : 'a' })),
        ultimate: { kind: 'ultimate', canUse: () => true, use: () => battle.performAction(me, 'ultimate', 'ultimate', () => {}) },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

const phSetup = (eidolon: number): MemberSetup => ({
  key: 'ph',
  kit: Phainon,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: HP, def: 1000, baseSpd: 106 },
  kernel: { unit: { characterId: '1408', lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
})
const helperSetup = (key: string, baseSpd: number): MemberSetup => ({
  key,
  kit: Helper,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 5000, def: 1000, baseSpd },
  // The game's target selection is read by character id (data/skill-targets.json, PH-SD): the helper takes Dan Heng PT's
  // (1414: Basic EnemySelect, Skill FriendSelect = the ally its action reaches, Ultimate AllEnemy = never an ally).
  kernel: { unit: { characterId: '1414', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

const HELD = [{ what: 'ph.transformed', is: false }]
/** Khaslana: Stardeath at 4 Scourge, else Bloodthorn Ferry; teammates attack and never use their Ultimate. */
const KHASLANA_POLICY: Rule[] = [
  { unit: 'ph', use: 'ultimate', when: [] },
  { unit: 'ph', use: 'stardeath_verdict', when: [{ what: 'ph.scourge', min: 4 }] },
  { unit: 'ph', use: 'bloodthorn_ferry', when: [] },
  { unit: 'ph', use: 'basic', when: [] },
  { unit: 'a', use: 'basic', when: HELD },
  { unit: 'b', use: 'basic', when: HELD },
]

interface Options { enemies?: number, cycles?: number, policy?: Rule[], techniques?: boolean, members?: MemberSetup[] }

function setup(eidolon = 1, options: Options = {}) {
  const requests: DamageRequest[] = []
  const members = options.members ?? [phSetup(eidolon), helperSetup('a', 90), helperSetup('b', 80)]
  const arg: BattleSetup = {
    members,
    policy: options.policy ?? [{ unit: 'ph', use: 'basic', when: [] }, { unit: 'a', use: 'basic', when: [] }, { unit: 'b', use: 'basic', when: [] }],
    profile,
    enemyCount: options.enemies ?? 3,
    weaknesses: 'all',
    cycles: options.cycles ?? 2,
    start: { energy: 0, skillPoints: 3, techniques: options.techniques ?? false },
    kernel: makeKernel(requests),
  }
  const battle = new Battle(arg)
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const ph = battle.member('ph').instance
  const q = (name: string) => ph.quantities![name]!()
  return { battle, requests, dealt, actions, ph, q }
}
type Setup = ReturnType<typeof setup>
const use = (t: Setup, who: string, action: string, target?: string) => t.battle.member(who).instance.actions[action]!.use(target)
const total = (t: Setup, ability: string) => t.dealt.filter((d) => d.ability === ability).reduce((s, d) => s + d.damage, 0)
const start = (t: Setup, techniques = false) => {
  for (const m of t.battle.members) m.instance.onBattleStart?.({ techniques })
}
/** Coreflame up to `n` with teammate buffs (1 each). */
const charge = (t: Setup, n: number) => {
  while ((t.q('coreflame') as number) < n) use(t, 'a', 'buff')
}
const lastPh = (t: Setup) => t.requests.filter((r) => r.attacker.characterId === '1408').at(-1)!
const ph = (t: Setup) => lastPh(t).attacker.characterConditionals!

describe('normal form', () => {
  it('Basic ATK: +1 Skill Point, 100% (110% at E3) to one enemy, no Coreflame', () => {
    for (const [e, mult] of [[0, 1.0], [3, 1.1]] as const) {
      const t = setup(e)
      const sp = t.battle.skillPoints
      use(t, 'ph', 'basic')
      expect(t.battle.skillPoints).toBe(sp + 1)
      expect(total(t, 'BASIC')).toBeCloseTo(1000 * mult, 9)
      expect(t.q('coreflame')).toBe(0)
      expect(ph(t).transformedState).toBe(false)
    }
  })

  it('Skill: -1 Skill Point, +2 Coreflame, 300% / 120% blast (330% / 132% at E5)', () => {
    for (const [e, main, adj] of [[0, 3, 1.2], [5, 3.3, 1.32]] as const) {
      const t = setup(e)
      const sp = t.battle.skillPoints
      use(t, 'ph', 'skill')
      expect(t.battle.skillPoints).toBe(sp - 1)
      expect(t.q('coreflame')).toBe(2)
      // Middle of 3 enemies: the target and both neighbours, 2,000 per 100%.
      expect(total(t, 'SKILL')).toBeCloseTo(2000 * (main + 2 * adj), 9)
    }
  })

  it('the Skill needs a Skill Point; Khaslana\'s abilities are not available', () => {
    const t = setup()
    use(t, 'ph', 'skill')
    use(t, 'ph', 'skill')
    use(t, 'ph', 'skill')
    expect(t.ph.actions.skill!.canUse()).toBe(false)
    for (const a of ['bloodthorn_ferry', 'soulscorch_edict', 'stardeath_verdict']) expect(t.ph.actions[a]!.canUse()).toBe(false)
  })
})

describe('Coreflame', () => {
  it('battle start gives 1 (A2), 7 at E6; the technique gives a Skill Point, 2 Scourge and 25 energy to each teammate', () => {
    const t = setup(1)
    const sp = t.battle.skillPoints
    start(t, true)
    expect(t.q('coreflame')).toBe(1)
    expect(t.q('scourge')).toBe(2)
    expect(t.battle.skillPoints).toBe(sp + 1)
    expect(t.battle.party.get('a').energy).toBeCloseTo(25, 9)
    // `SkillMaze_Phainon_Modifier_Charge`: ModifySPNew FixedAddValue = 25, not scaled by Energy Regeneration Rate (review PH-R10):
    // a teammate with 19.4% ERR still gets 25, not 29.85.
    const err = setup(1, { members: [phSetup(1), { ...helperSetup('a', 90), stats: { maxHp: 5000, def: 1000, baseSpd: 90, energyRegen: 0.194 } }, helperSetup('b', 80)] })
    start(err, true)
    expect(err.battle.party.get('a').energy).toBeCloseTo(25, 9)
    const t6 = setup(6)
    start(t6)
    expect(t6.q('coreflame')).toBe(7)
    expect(t6.q('scourge')).toBe(0)
  })

  it('a teammate ability on him: +1 and CRIT DMG +30% for 3 turns (the kernel\'s cdBuff); each kind counts once per action', () => {
    const t = setup()
    use(t, 'ph', 'basic')
    expect(ph(t).cdBuff).toBe(false)
    for (const action of ['buff', 'shield', 'heal']) use(t, 'a', action)
    expect(t.q('coreflame')).toBe(3)
    expect(t.battle.timeline.modifiers.get('ph', TALENT_CD_MODIFIER)!.turnsLeft).toBe(3)
    use(t, 'ph', 'basic')
    expect(ph(t).cdBuff).toBe(true)
    expect(phainonScalings(0).talentCd).toBe(0.3)
    expect(phainonScalings(5).talentCd).toBe(0.33)
  })

  it('a teammate ability aimed at someone else gives nothing', () => {
    const t = setup()
    use(t, 'a', 'buff', 'b')
    use(t, 'a', 'shield', 'b')
    expect(t.q('coreflame')).toBe(0)
    expect(t.battle.timeline.modifiers.has('ph', TALENT_CD_MODIFIER)).toBe(false)
  })

  // PH-SD (framework job recheck-fixes, 2026-12-13): the Talent counts an ability whose selected targets include him
  // (`Avatar_Phainon_00_PassiveSkill01` OnListenBeforeSkillUse, ByTargetListIntersects SkillTargetEntityList / SubTargetEntityList),
  // the selection being the character config's TargetInfo (data/skill-targets.json). Recording 2026.12.04 07.16.23.11 ~0:29-0:32:
  // Dan Heng PT's Ultimate (AllEnemy) Shields him and gives +0; Sparkle's Ultimate (AllTeamMember) gave +1 (0:44, ledger 14).
  it('the game\'s target selection decides: Caster / AllEnemy +0 even when they buff him, AllTeamMember +1, FriendSelect when picked', () => {
    const as = (id: string) => setup(1, { members: [phSetup(1), { ...helperSetup('a', 90), kernel: { ...helperSetup('a', 90).kernel, unit: { ...helperSetup('a', 90).kernel.unit, characterId: id } } }, helperSetup('b', 80)] })
    // Tribbie (1403): Skill Caster. Her Skill buffs the whole team, Phainon too, but targets only herself: +0, no CRIT DMG.
    const tribbie = as('1403')
    use(tribbie, 'a', 'buff')
    use(tribbie, 'a', 'shield')
    expect(tribbie.q('coreflame')).toBe(0)
    expect(tribbie.battle.timeline.modifiers.has('ph', TALENT_CD_MODIFIER)).toBe(false)
    // Dan Heng PT (1414): Ultimate AllEnemy: +0 even when it Shields him; Skill FriendSelect: +1 when he is the one picked.
    const dhpt = as('1414')
    dhpt.battle.performAction('a', 'ultimate', 'ultimate', () => dhpt.battle.party.setShield('ph', 'a.ult.shield', 100, 'a'))
    expect(dhpt.q('coreflame')).toBe(0)
    use(dhpt, 'a', 'shield')
    expect(dhpt.q('coreflame')).toBe(1)
    // Sparkle (1306): Ultimate AllTeamMember: +1 whatever it gives him (here nothing).
    const sparkle = as('1306')
    use(sparkle, 'a', 'ultimate')
    expect(sparkle.q('coreflame')).toBe(1)
    expect(sparkle.battle.timeline.modifiers.get('ph', TALENT_CD_MODIFIER)!.turnsLeft).toBe(3)
    // Energy from a teammate's ability is A4's own trigger (+1) and, as before, counts as targeting him (+1).
    const energy = as('1403')
    use(energy, 'a', 'energy')
    expect(energy.q('coreflame')).toBe(2)
    // A character the data does not have stops the run (fail loudly).
    expect(() => use(as('nobody'), 'a', 'buff')).toThrow(/skill-targets\.json: no character nobody/)
  })

  it("a summon's action that Shields him gives no Coreflame (in game 2026-12-04: Souldragon +0), a teammate's does", () => {
    const t = setup()
    t.battle.addSummon({ id: 'a.dragon', owner: 'a', baseSpd: 100, gauge: 1e9, takeTurn: () => {} })
    t.battle.performAction('a.dragon', 'souldragon', 'followUp', () => t.battle.party.setShield('ph', 'a.dragon.shield', 100, 'a.dragon'))
    expect(t.q('coreflame')).toBe(0)
    use(t, 'a', 'shield')
    expect(t.q('coreflame')).toBe(1)
  })

  it('a debuff from a teammate is not a targeting buff; a buff from someone else during a teammate\'s action is not that teammate\'s', () => {
    const t = setup()
    use(t, 'a', 'curse')
    use(t, 'a', 'proxy')
    expect(t.q('coreflame')).toBe(0)
  })

  it('energy from a teammate\'s ability: +1 for being targeted and +1 from A4; his energy stays 0', () => {
    const t = setup()
    use(t, 'a', 'energy')
    expect(t.q('coreflame')).toBe(2)
    expect(t.battle.party.get('ph').energy).toBe(0)
  })

  it('caps at 12 with 3 overflow points (no overflow cap at E6)', () => {
    const t = setup(1)
    for (let i = 0; i < 20; i++) use(t, 'a', 'buff')
    expect(t.q('coreflame')).toBe(12)
    expect(t.q('overflow')).toBe(3)
    const t6 = setup(6)
    for (let i = 0; i < 20; i++) use(t6, 'a', 'buff')
    expect(t6.q('overflow')).toBe(8)
  })

  it('an enemy attack on him gives min(1, its expected hits)', () => {
    const t = setup()
    t.battle.timeline.bus.emit('allyHit', { unit: 'ph', enemy: 'e', attack: 'strike', hits: 0.4, damage: 0 })
    expect(t.q('coreflame')).toBeCloseTo(0.4, 9)
    t.battle.timeline.bus.emit('allyHit', { unit: 'ph', enemy: 'e', attack: 'sweep', hits: 3, damage: 0 })
    expect(t.q('coreflame')).toBeCloseTo(1.4, 9)
    t.battle.timeline.bus.emit('allyHit', { unit: 'a', enemy: 'e', attack: 'sweep', hits: 1, damage: 0 })
    expect(t.q('coreflame')).toBeCloseTo(1.4, 9)
  })

  it('an enemy bounce gives the chance it targets him at all (allyHit.targeted), not min(1, expected hits) (review PH-R17)', () => {
    // Data: `PassiveSkill01` +1 per ability that has him among its targets. A 5-hit bounce at a 1/3 share: 1.67 expected hits, but
    // he is among its targets with chance 1 - (2/3)^5 = 0.868.
    const t = setup()
    const targeted = 1 - (2 / 3) ** 5
    t.battle.timeline.bus.emit('allyHit', { unit: 'ph', enemy: 'e', attack: 'volley', hits: 5 / 3, damage: 0, targeted })
    expect(t.q('coreflame')).toBeCloseTo(targeted, 9)
    t.battle.timeline.bus.emit('allyHit', { unit: 'ph', enemy: 'e', attack: 'volley', hits: 0.5, damage: 0, targeted: 0.4 })
    expect(t.q('coreflame')).toBeCloseTo(targeted + 0.4, 9)
  })
})

describe('Bide in Flames', () => {
  it('a teammate\'s Shield or heal: DMG +45% for 4 turns (injected, Fribbels\' sustainDmgBuff off), not his own heal, once per turn', () => {
    const t = setup()
    t.battle.party.heal('ph', 100, 'ph')
    expect(t.battle.timeline.modifiers.has('ph', BIDE_MODIFIER)).toBe(false)
    use(t, 'a', 'shield')
    expect(t.battle.timeline.modifiers.get('ph', BIDE_MODIFIER)!.turnsLeft).toBe(4)
    use(t, 'ph', 'basic')
    // Fribbels gives its 0.45 only with Hyacine or an Abundance / Preservation teammate (`teamHasSustain`), so the kit sends its switch
    // off and injects the trace's DMG +45% itself (review PH-R11): the same with any healer.
    expect(ph(t).sustainDmgBuff).toBe(false)
    expect(lastPh(t).injectedBuffs).toContainEqual(expect.objectContaining({ stat: 'DMG_PERCENT', value: 0.45, target: 'self' }))
    t.battle.timeline.modifiers.remove('ph', BIDE_MODIFIER)
    use(t, 'ph', 'basic')
    expect(ph(t).sustainDmgBuff).toBe(false)
    expect(lastPh(t).injectedBuffs ?? []).not.toContainEqual(expect.objectContaining({ value: 0.45 }))
  })

  it('at most once per turn: two Shields in one teammate turn apply it once', () => {
    const t = setup(1, { policy: [{ unit: 'ph', use: 'basic', when: [] }, { unit: 'a', use: 'double', target: 'ph', when: [] }, { unit: 'b', use: 'basic', when: [] }], cycles: 1 })
    const applied: number[] = []
    t.battle.timeline.bus.on('modifierApplied', ({ modifier }) => {
      if (modifier.id === BIDE_MODIFIER) applied.push(t.battle.timeline.activeTurn?.serial ?? -1)
    })
    t.battle.run()
    expect(applied.length).toBeGreaterThan(0)
    expect(new Set(applied).size).toBe(applied.length)
  })
})

describe('the Ultimate and the transformation (E1)', () => {
  function transformed(eidolon = 1, options: Options = {}) {
    const t = setup(eidolon, { policy: KHASLANA_POLICY, ...options })
    charge(t, 11)
    const result = t.battle.run()
    return { ...t, result }
  }

  it('needs 12 Coreflame and spends 12, keeping the overflow', () => {
    const t = setup()
    charge(t, 11)
    expect(t.ph.actions.ultimate!.canUse()).toBe(false)
    use(t, 'a', 'buff')
    use(t, 'a', 'buff')
    expect(t.q('overflow')).toBe(1)
    expect(t.ph.actions.ultimate!.canUse()).toBe(true)
    use(t, 'ph', 'ultimate')
    expect(t.q('transformed')).toBe(true)
    expect(t.q('coreflame')).toBe(0)
    expect(t.q('overflow')).toBe(1)
    expect(t.q('scourge')).toBe(4)
    expect(t.ph.actions.ultimate!.canUse()).toBe(false)
  })

  it('teammates depart (suspended, untargetable, departed) and Phainon is off the order; the countdown runs at 7 x 66% x his BaseSpeed (106 with Thus Burns the Dawn)', () => {
    const t = setup(1)
    charge(t, 12)
    use(t, 'ph', 'ultimate')
    const tl = t.battle.timeline
    for (const id of ['a', 'b', 'ph']) expect(tl.isSuspended(id)).toBe(true)
    for (const id of ['a', 'b']) {
      expect(t.battle.party.get(id).targetable).toBe(false)
      expect(isDeparted(t.battle, id)).toBe(true)
    }
    expect(t.battle.party.get('ph').targetable).toBe(true)
    // Eight battle events at once, event k (0..7) delayed by k / max(1, 8 - 1) of one gauge at 66% x BaseSpeed: a unit 7 times as fast that
    // acts at once (gauge 0) gives the same times (Avatar_Phainon_00_Skill03_BattleEvent, decoded 2026-12-06).
    expect(tl.spd(CLOCK)).toBeCloseTo(7 * 69.96, 9) // 0.66 x 106 = 69.96
    expect(tl.av(CLOCK)).toBe(0)
    expect(transformRatio(0)).toBe(0.6)
    // Max HP raised by what the kernel reports for the transformed state.
    expect(t.battle.party.get('ph').maxHp).toBeCloseTo(HP + (HP_TRANSFORMED - HP), 9)
    expect(tl.modifiers.get('ph', E1_MODIFIER)!.turnsLeft).toBe(3)
  })

  it('7 acting extra turns at 0/7, 1/7, ... 6/7 of the countdown (the first at once), then the final hit at 7/7 (142.9 AV at E1 with BaseSpeed 106)', () => {
    const t = transformed()
    // SetActionDelay NormalizedValue = BE_Index / max(1, BE_Count - 1) (the hash 696029444 in that expression is "max", the
    // function the 0x10 opcode calls), BE_Count 8 (Skill03[3]), base SPD 0.66 x Phainon_BaseSpeed (Skill03_Phase02) = 0.66 x 106 = 69.96.
    const step = 10_000 / (7 * 69.96)
    const mine = t.actions.filter((a) => a.actor === 'ph')
    const names = mine.map((a) => a.action)
    expect(names.slice(0, 9)).toEqual([
      'ultimate', 'stardeath_verdict', 'bloodthorn_ferry', 'bloodthorn_ferry', 'stardeath_verdict', 'bloodthorn_ferry', 'bloodthorn_ferry',
      'stardeath_verdict', 'final_hit',
    ])
    expect(mine[0]!.at).toBe(0)
    for (let k = 1; k <= 7; k++) expect(mine[k]!.at).toBeCloseTo((k - 1) * step, 6)
    expect(mine[8]!.at).toBeCloseTo(7 * step, 6)
    expect(7 * step).toBeCloseTo(142.94, 2)
    // No teammate acted inside the transformation.
    expect(t.actions.filter((a) => a.actor !== 'ph' && a.at > 0 && a.at < 7 * step - 1e-6)).toEqual([])
    expect(t.q('transformed')).toBe(false)
    expect(t.battle.timeline.has(CLOCK)).toBe(false)
  })

  it("the countdown follows the member's BaseSpeed property: 94 without Thus Burns the Dawn (161.2 AV at E1), 106 with it", () => {
    // Phainon_BaseSpeed = SetDynamicValueByProperty BaseSpeed (PassiveSkill01 OnStart): base SPD 94 plus any light cone's
    // AbilityProperty BaseSpeed, which the member's `stats.baseSpd` carries (Fribbels' baseSPD = character + light cone base).
    const bare = { ...phSetup(1), stats: { maxHp: HP, def: 1000, baseSpd: 94 } }
    const t = transformed(1, { members: [bare, helperSetup('a', 90), helperSetup('b', 80)] })
    const final = t.actions.find((a) => a.action === 'final_hit')!
    expect(final.at).toBeCloseTo(10_000 / (0.66 * 94), 6)
    expect(final.at).toBeCloseTo(161.19, 2)
  })

  it('E0: the countdown is one gauge at 60% x 106 (157.2 AV)', () => {
    const t = transformed(0)
    const final = t.actions.find((a) => a.action === 'final_hit')!
    expect(final.at).toBeCloseTo(10_000 / 63.6, 6) // 0.6 x 106 = 63.6
    expect(final.at).toBeCloseTo(157.23, 2)
  })

  it('the final hit is 960% split over all enemies, priced on ULT hit 0 (1056% at E3)', () => {
    for (const [e, mult] of [[1, 9.6], [3, 10.56]] as const) {
      const t = transformed(e, { enemies: 5 })
      const hit = t.dealt.filter((d) => d.ability === 'ULT')
      expect(hit).toHaveLength(5)
      for (const d of hit) expect(d.scaling).toBeCloseTo(mult / 5, 9)
      expect(total(t, 'ULT')).toBeCloseTo(3000 * mult, 6)
    }
  })

  it('no Coreflame while transformed: with no overflow at the Ult, the transformation ends at exactly 3 (in-game recording)', () => {
    const t = setup(1, { policy: KHASLANA_POLICY, cycles: 2 })
    charge(t, 11) // + battle start's 1 = 12, overflow 0
    expect(t.q('overflow')).toBe(0)
    let ended = false
    let after: number | undefined
    let hitsOnKhaslana = 0
    t.battle.timeline.bus.on('hpLost', (e) => { if (e.unit === 'ph' && t.q('transformed') === true) hitsOnKhaslana++ })
    t.battle.timeline.bus.on('actionUsed', (a) => { if (a.action === 'final_hit') ended = true })
    t.battle.timeline.bus.on('turnStart', () => { if (ended && after === undefined) after = t.q('coreflame') as number })
    t.battle.run()
    expect(hitsOnKhaslana).toBeGreaterThan(0)
    expect(after).toBe(3)
  })

  it('the end: allies SPD +15% for 1 turn, ATK stacks 2, overflow from before the Ult then +3, Max HP back', () => {
    const t = setup(1, { policy: KHASLANA_POLICY, cycles: 2 })
    charge(t, 12)
    use(t, 'a', 'buff')
    use(t, 'a', 'buff') // overflow 2; battle start's +1 makes 3
    let ended = false
    let after: { coreflame: number, overflow: number, maxHp: number, spd: number[] } | undefined
    t.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.action === 'final_hit') ended = true
    })
    t.battle.timeline.bus.on('turnStart', () => {
      if (!ended || after) return
      after = {
        coreflame: t.q('coreflame') as number,
        overflow: t.q('overflow') as number,
        maxHp: t.battle.party.get('ph').maxHp,
        spd: ['ph', 'a', 'b'].map((id) => t.battle.timeline.modifiers.get(id, SPD_MODIFIER)?.spdPct ?? 0),
      }
    })
    t.battle.run()
    // Enemies hit Khaslana during the transformation, but the overflow was full: 3 + A2's 3.
    expect(after).toEqual({ coreflame: 6, overflow: 0, maxHp: HP, spd: [0.15, 0.15, 0.15] })
    use(t, 'ph', 'basic')
    expect(ph(t).atkBuffStacks).toBe(2)
  })

  it('the overflow and A2\'s 3 at the end, worked: 0 Coreflame and 2 overflow before the end give 5', () => {
    const t = setup(1)
    start(t)
    charge(t, 12)
    use(t, 'a', 'buff')
    use(t, 'a', 'buff')
    use(t, 'ph', 'ultimate')
    expect(t.q('coreflame')).toBe(0)
    expect(t.q('overflow')).toBe(2)
    // Drive the countdown by hand: 8 of its turns.
    const clock = t.battle.timeline
    for (let k = 0; k < 8; k++) (t.battle as unknown as { summonMap: Map<string, { takeTurn: (turn: unknown) => void }> }).summonMap.get(CLOCK)?.takeTurn({ unit: CLOCK, serial: 1000 + k, index: k + 1, at: 0, cycle: 1 })
    expect(clock.has(CLOCK)).toBe(false)
    expect(t.q('transformed')).toBe(false)
    expect(t.q('coreflame')).toBe(5)
    expect(t.q('overflow')).toBe(0)
    expect(t.battle.timeline.isSuspended('a')).toBe(false)
    expect(t.battle.party.get('a').targetable).toBe(true)
    expect(isDeparted(t.battle, 'a')).toBe(false)
    use(t, 'ph', 'basic')
    expect(ph(t).atkBuffStacks).toBe(2)
    expect(ph(t).transformedState).toBe(false)
  })

  it('durations counted on his turns do not count down on Khaslana\'s extra turns', () => {
    const t = transformed()
    // E1's 3 turns, applied by the Ultimate at battle start (no turn), still 3 after the 7 extra turns.
    const e1 = t.actions.find((a) => a.action === 'final_hit')
    expect(e1).toBeDefined()
    const t2 = setup(1, { policy: KHASLANA_POLICY, cycles: 2 })
    charge(t2, 11)
    let left: number | undefined
    t2.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.action === 'final_hit') left = t2.battle.timeline.modifiers.get('ph', E1_MODIFIER)?.turnsLeft
    })
    t2.battle.run()
    expect(left).toBe(3)
  })

  it('a teammate acting during the transformation stops the run, naming the guard', () => {
    const t = setup(1, { policy: [...KHASLANA_POLICY.slice(0, 3), { unit: 'a', use: 'ultimate', when: [{ what: 'ph.transformed', is: true }] }, ...KHASLANA_POLICY.slice(3)] })
    charge(t, 11)
    expect(() => t.battle.run()).toThrow(/ph.transformed/)
  })

  it('the Ultimate waits until the turn\'s unit has acted; enemy turns and the battle start are open', () => {
    const t = setup(1, { policy: [{ unit: 'ph', use: 'basic', when: [] }, { unit: 'a', use: 'basic', when: [] }, { unit: 'b', use: 'basic', when: [] }] })
    charge(t, 12)
    expect(t.ph.actions.ultimate!.canUse()).toBe(true)
    const seen: string[] = []
    t.battle.timeline.bus.on('turnStart', (turn) => {
      if (seen.length < 6) seen.push(`${turn.unit}:start:${t.ph.actions.ultimate!.canUse()}`)
    })
    t.battle.timeline.bus.on('actionUsed', (a) => {
      if (seen.length < 6) seen.push(`${a.actor}:acted:${t.ph.actions.ultimate!.canUse()}`)
    })
    t.battle.run()
    // The enemies (SPD 158.4) come first, open; then ph (base SPD 106): closed until it has acted.
    expect(seen).toEqual(['enemy1:start:true', 'enemy2:start:true', 'enemy3:start:true', 'ph:start:false', 'ph:acted:true', 'a:start:false'])
  })

  it('an Ultimate in the window before the turn\'s action does not count as the turn\'s action', () => {
    const t = setup(1)
    charge(t, 12)
    let before: boolean | undefined
    let after: boolean | undefined
    t.battle.timeline.bus.on('turnStart', (turn) => {
      if (turn.unit !== 'a' || before !== undefined) return
      t.battle.member('a').instance.actions.ultimate!.use() // a's own Ultimate before its Basic ATK (as Dan Heng PT's at a Souldragon turn)
      before = t.ph.actions.ultimate!.canUse()
    })
    t.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'a' && a.kind === 'basic' && after === undefined) after = t.ph.actions.ultimate!.canUse()
    })
    t.battle.run()
    expect(before).toBe(false)
    expect(after).toBe(true)
  })

  it('cast in an ally character\'s turn, every buff on that character lasts 1 turn longer', () => {
    const t = setup(1, {
      policy: [
        { unit: 'ph', use: 'ultimate', when: [] },
        { unit: 'ph', use: 'bloodthorn_ferry', when: [] },
        { unit: 'ph', use: 'basic', when: [] },
        { unit: 'a', use: 'buff', target: 'ph', when: HELD },
        { unit: 'b', use: 'basic', when: HELD },
      ],
    })
    // Slow Phainon down so that a acts first; a's buff on ph gives the 12th point in a's turn.
    t.battle.timeline.delay('ph', 5)
    for (const id of t.battle.enemies.ids) t.battle.timeline.delay(id, 5)
    charge(t, 10)
    t.battle.timeline.modifiers.apply({ id: 'test.on_a', target: 'a', source: 'b', duration: { turns: 2, tick: 'turnEnd' } })
    let leftAtUlt: number | undefined
    let ultTurn: string | undefined
    t.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.action === 'ultimate' && a.actor === 'ph' && leftAtUlt === undefined) {
        leftAtUlt = t.battle.timeline.modifiers.get('a', 'test.on_a')?.turnsLeft
        ultTurn = t.battle.timeline.activeTurn?.unit
      }
    })
    t.battle.run()
    expect(ultTurn).toBe('a')
    expect(leftAtUlt).toBe(3)
  })

  it('kernel switches while transformed: transformedState, FOUNDATION, e1Buffs; e2ResPen only from E2', () => {
    const t = setup(1)
    charge(t, 12)
    use(t, 'ph', 'ultimate')
    use(t, 'ph', 'bloodthorn_ferry')
    expect(ph(t)).toMatchObject({ transformedState: true, enhancedSkillType: FOUNDATION, e1Buffs: true, e2ResPen: false, cyreneSpecialEffect: false })
    const t2 = setup(2)
    charge(t2, 12)
    use(t2, 'ph', 'ultimate')
    use(t2, 'ph', 'bloodthorn_ferry')
    expect(ph(t2).e2ResPen).toBe(true)
  })
})

describe('Khaslana\'s abilities', () => {
  function khaslana(eidolon = 1, enemies = 3) {
    const t = setup(eidolon, { enemies })
    charge(t, 12)
    use(t, 'ph', 'ultimate')
    t.dealt.length = 0
    return t
  }

  it('Bloodthorn Ferry: +2 Scourge, 250% / 75% blast on BASIC hit 0 (275% / 82.5% at E3), restores 20% Max HP', () => {
    for (const [e, main, adj] of [[1, 2.5, 0.75], [3, 2.75, 0.825]] as const) {
      const t = khaslana(e)
      // Not a killing blow (10,000 HP now): that would end the transformation after the next action (review PH-R16).
      t.battle.party.takeDamage('ph', 5_000, 'x')
      const hp = t.battle.party.get('ph').hp
      const sp = t.battle.skillPoints
      use(t, 'ph', 'bloodthorn_ferry')
      expect(t.q('scourge')).toBe(6)
      expect(t.battle.skillPoints).toBe(sp)
      expect(total(t, 'BASIC')).toBeCloseTo(1000 * (main + 2 * adj), 9)
      expect(t.battle.party.get('ph').hp).toBeCloseTo(hp + 0.2 * HP_TRANSFORMED, 6)
    }
  })

  it('Stardeath Verdict with 4 Scourge: 16 x 45% bounces + 450% split on SKILL hit 0 (1170% in all)', () => {
    const t = khaslana(1, 3)
    use(t, 'ph', 'stardeath_verdict')
    expect(t.q('scourge')).toBe(0)
    expect(total(t, 'SKILL')).toBeCloseTo(2000 * (16 * 0.45 + 4.5), 6)
    // Spread evenly: each of the 3 enemies gets 11.7 / 3.
    for (const d of t.dealt) expect(d.scaling).toBeCloseTo(11.7 / 3, 9)
    expect(t.ph.actions.stardeath_verdict!.canUse()).toBe(false)
  })

  it('Stardeath Verdict with 2 Scourge: 8 bounces, no split part; E5 numbers 49.5% / 495%', () => {
    const t = khaslana(1, 3)
    use(t, 'ph', 'stardeath_verdict')
    use(t, 'ph', 'bloodthorn_ferry')
    t.dealt.length = 0
    use(t, 'ph', 'stardeath_verdict')
    expect(total(t, 'SKILL')).toBeCloseTo(2000 * 8 * 0.45, 6)
    const s5 = phainonScalings(5)
    expect([s5.verdictHit, s5.verdictSplit]).toEqual([0.495, 4.95])
  })

  it('E2: a Stardeath Verdict that consumes 4 Scourge gives an extra turn; with fewer, none', () => {
    const t = khaslana(2)
    use(t, 'ph', 'stardeath_verdict')
    expect(t.battle.timeline.pendingExtraTurns()).toEqual(['ph'])
    const t1 = khaslana(1)
    use(t1, 'ph', 'stardeath_verdict')
    expect(t1.battle.timeline.pendingExtraTurns()).toEqual([])
  })

  it('Soulscorch Edict: +Scourge per enemy, 75% less DMG taken, every enemy advanced to act now', () => {
    const t = khaslana(1, 5)
    use(t, 'ph', 'soulscorch_edict')
    expect(t.q('scourge')).toBe(7) // 4 from transforming + 5 enemies, capped at 7 ("upper limit of 7")
    expect(t.q('soulscorch')).toBe(1)
    expect(t.battle.party.damageTakenMultiplier('ph')).toBeCloseTo(0.25, 9)
    for (const id of t.battle.enemies.ids) expect(t.battle.timeline.gauge(id)).toBe(0)
    use(t, 'ph', 'bloodthorn_ferry')
    expect(ph(t).enhancedSkillType).toBe(CALAMITY)
  })

  it('the Counter after the forced enemy turns: (40% AoE + 4 x 30% bounce) x (1 + 20% x stacks) on FUA hit 0', () => {
    const t = setup(1, {
      enemies: 3,
      policy: [
        { unit: 'ph', use: 'ultimate', when: [] },
        { unit: 'ph', use: 'soulscorch_edict', when: [{ what: 'ph.khaslana_turn', max: 1 }] },
        { unit: 'ph', use: 'bloodthorn_ferry', when: [] },
        { unit: 'ph', use: 'basic', when: [] },
        { unit: 'a', use: 'basic', when: HELD },
        { unit: 'b', use: 'basic', when: HELD },
      ],
    })
    charge(t, 11)
    t.battle.run()
    const names = t.actions.filter((a) => a.actor === 'ph').map((a) => a.action)
    expect(names.slice(0, 4)).toEqual(['ultimate', 'soulscorch_edict', 'counter', 'bloodthorn_ferry'])
    // 1 stack from the Edict + 3 enemy turns = 4: x 1.8. Per enemy 0.4 x 1.8 + (4 x 0.3 x 1.8) / 3.
    const fua = t.dealt.filter((d) => d.ability === 'FUA')
    expect(fua).toHaveLength(3)
    for (const d of fua) expect(d.scaling).toBeCloseTo(0.4 * 1.8 + (4 * 0.3 * 1.8) / 3, 9)
    expect(t.q('soulscorch')).toBe(0)
    // Counter comes after all three enemies acted, before the next countdown turn.
    const edict = t.actions.find((a) => a.action === 'soulscorch_edict')!
    const counter = t.actions.find((a) => a.action === 'counter')!
    expect(counter.at).toBeCloseTo(edict.at, 9)
  })

  it("toughness per enemy (review PH-F): final hit and Stardeath's split part 60 / n (HitSplitRatio 1 / ADF_TargetCount), Counter bounces 30 each", () => {
    // Data (Avatar_Phainon_00_Ability.json, datamine 957e082): StanceValue Stance_All = ShowStanceList[1], Stance_One = [0].
    // Final hit (Skill31_Phase2): Stance_All of the Ultimate [0, 60, 0] = 60, HitSplitRatio 1 / ADF_TargetCount: 60 / n per enemy.
    // Stardeath (Skill22_v2_Phase02, [10, 60, 0]): 4 x Scourge bounces of Stance_One 10, and the split part Stance_All 60 x 1 / n.
    // Counter (Skill21_Insert_Phase02, [30, 15, 0]): Stance_All 15 to every enemy, then 4 bounces of Stance_One 30 with no split.
    // Bloodthorn Ferry's two hits of Stance_One 90 at HitSplitRatio 0.3 / 0.7 (= the shown 90) are why the ratio splits toughness.
    const lost = (t: Setup, act: () => void) => {
      const before = t.battle.enemies.ids.map((id) => t.battle.enemies.toughness(id))
      act()
      return t.battle.enemies.ids.map((id, i) => before[i]! - t.battle.enemies.toughness(id))
    }
    const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
    for (const n of [1, 3, 5]) {
      const verdict = khaslana(1, n)
      // 16 bounces of 10, spread evenly, + 60 / n each: n = 1: 220, n = 3: 73.3, n = 5: 44.
      for (const x of lost(verdict, () => use(verdict, 'ph', 'stardeath_verdict'))) expect(x).toBeCloseTo(160 / n + 60 / n, 9)

      const counter = khaslana(1, n)
      use(counter, 'ph', 'soulscorch_edict')
      // Soulscorch still up at the start of an extra turn: the Counter with the Edict's 1 stack. 15 each + 4 x 30 spread: n = 1: 135.
      const c = lost(counter, () => counter.battle.timeline.bus.emit('turnStart', { unit: 'ph', serial: 9_999, index: 1, at: 0, cycle: 1, extra: true }))
      for (const x of c) expect(x).toBeCloseTo(15 + 120 / n, 9)
      expect(sum(c)).toBeCloseTo(15 * n + 120, 9)

      const final = khaslana(1, n)
      // The countdown's 8th turn launches the final hit (driven by hand; the battle's summon list is private).
      const clock = (final.battle as unknown as { summonMap: Map<string, { takeTurn: (turn: unknown) => void }> }).summonMap.get(CLOCK)!
      for (let k = 1; k <= 7; k++) clock.takeTurn({ unit: CLOCK, serial: 10_000 + k, index: k, at: 0, cycle: 1 })
      const f = lost(final, () => clock.takeTurn({ unit: CLOCK, serial: 10_008, index: 8, at: 0, cycle: 1 }))
      for (const x of f) expect(x).toBeCloseTo(60 / n, 9)
      expect(sum(f)).toBeCloseTo(60, 9)
    }
  })

  it('Soulscorch: +1 stack per enemy action (each of a multi-action turn, one inserted outside a turn), none for a skipped turn (review PH-R14)', () => {
    // Data (`MAvatar_Phainon_00_Guard`): +1 per enemy attack on him (`OnAfterBeingAttacked`), +1 per enemy action that did not
    // attack him (`_haveNotGainCountFromEnemyAction` at `OnListenAfterAction`). One engine action = one attack or none.
    const t = khaslana(1, 3)
    use(t, 'ph', 'soulscorch_edict')
    const bus = t.battle.timeline.bus
    const turn = (unit: string, serial: number) => ({ unit, serial, index: serial, at: 0, cycle: 1 })
    bus.emit('turnStart', turn('enemy1', 5_001))
    bus.emit('enemyAction', { enemy: 'enemy1', attack: 'strike' })
    bus.emit('enemyAction', { enemy: 'enemy1', attack: 'strike' })
    bus.emit('turnEnd', turn('enemy1', 5_001))
    expect(t.q('soulscorch')).toBe(3)
    // A skill an enemy inserts outside its turn (a counter, a phase change's action).
    bus.emit('enemyAction', { enemy: 'enemy2', attack: 'strike' })
    expect(t.q('soulscorch')).toBe(4)
    // A frozen turn: no action, no stack.
    bus.emit('turnStart', turn('enemy3', 5_002))
    bus.emit('enemyTurnSkipped', { enemy: 'enemy3', reason: 'frozen' })
    bus.emit('turnEnd', turn('enemy3', 5_002))
    expect(t.q('soulscorch')).toBe(4)
  })

  it('E4: the Edict starts with 5 stacks', () => {
    const t = khaslana(4)
    use(t, 'ph', 'soulscorch_edict')
    expect(t.q('soulscorch')).toBe(5)
  })

  it('quantities: khaslana_turn and khaslana_turns_left on the acting extra turns', () => {
    const t = setup(1, { policy: KHASLANA_POLICY })
    charge(t, 11)
    const seen: Array<[number, number]> = []
    t.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'ph' && a.action !== 'ultimate' && a.action !== 'final_hit' && t.q('transformed')) {
        seen.push([t.q('khaslana_turn') as number, t.q('khaslana_turns_left') as number])
      }
    })
    t.battle.run()
    expect(seen.slice(0, 7)).toEqual([[1, 6], [2, 5], [3, 4], [4, 3], [5, 2], [6, 1], [7, 0]])
    expect(t.q('enemy_count')).toBe(3)
  })
})

describe('the killing blow (Divine Vessel; review PH-R16: an inserted action, as soon as the action that dealt it is over)', () => {
  function khaslana(enemies = 3) {
    const t = setup(1, { enemies })
    charge(t, 12)
    use(t, 'ph', 'ultimate')
    // The countdown's first turn (event 0, at once): 7 events left, the final hit after a blow at 1 - 0.125 x 7 = 0.125.
    const clock = (t.battle as unknown as { summonMap: Map<string, { takeTurn: (turn: unknown) => void }> }).summonMap.get(CLOCK)!
    clock.takeTurn({ unit: CLOCK, serial: 10_001, index: 1, at: 0, cycle: 1 })
    t.dealt.length = 0
    return t
  }
  const blow = (t: Setup) => t.battle.party.takeDamage('ph', 1e9, 'enemy1')
  const names = (t: Setup) => t.actions.filter((a) => a.actor === 'ph').map((a) => a.action)

  it('right after the enemy attack that dealt it, not at the end of the enemy turn (a second action of that turn meets the team)', () => {
    const t = khaslana()
    blow(t)
    expect(t.battle.party.get('ph').hp).toBeCloseTo(0.25 * t.battle.party.get('ph').maxHp, 6)
    expect(t.q('transformed')).toBe(true)
    t.battle.timeline.bus.emit('enemyAttackDone', { enemy: 'enemy1', attack: 'strike' })
    expect(names(t).at(-1)).toBe('final_hit')
    expect(t.q('transformed')).toBe(false)
    expect(total(t, 'ULT')).toBeCloseTo(3000 * 9.6 * 0.125, 6)
  })

  it('inside an ally action (an enemy counter to his attack): after that action ends', () => {
    const t = khaslana()
    t.battle.performAction('ph', 'probe', 'basic', () => {
      blow(t)
      t.battle.timeline.bus.emit('enemyAttackDone', { enemy: 'enemy1', attack: 'counter' })
      expect(t.q('transformed')).toBe(true)
    })
    // Serials: the final hit is a new action once the probe is over (the log's listener order puts it first in `t.actions`).
    const serial = (name: string) => t.actions.find((a) => a.action === name)!.serial
    expect(serial('final_hit')).toBeGreaterThan(serial('probe'))
    expect(t.q('transformed')).toBe(false)
  })

  it('outside any attack or action (HP lost in a turn): at the end of that turn, whoever owns it', () => {
    const t = khaslana()
    blow(t)
    t.battle.timeline.bus.emit('turnEnd', { unit: CLOCK, serial: 10_002, index: 2, at: 0, cycle: 1 })
    expect(names(t).at(-1)).toBe('final_hit')
    expect(t.q('transformed')).toBe(false)
  })

  it("no Counter after it, even with Soulscorch up (the limbo's LimboMark blocks the insert)", () => {
    const t = khaslana()
    use(t, 'ph', 'soulscorch_edict')
    blow(t)
    t.battle.timeline.bus.emit('enemyAttackDone', { enemy: 'enemy1', attack: 'strike' })
    expect(names(t).slice(-2)).toEqual(['soulscorch_edict', 'final_hit'])
    expect(t.dealt.filter((d) => d.ability === 'FUA')).toHaveLength(0)
    expect(t.q('soulscorch')).toBe(0)
    expect(t.battle.party.damageTakenMultiplier('ph')).toBe(1)
  })
})

describe('advance and delay on Phainon while transformed (review PH-R8: RedirectActionDelayChange to the next countdown event)', () => {
  const step = 10_000 / (7 * 0.66 * BASE_SPEED)
  /** One transformation; `at3` runs at Khaslana's 3rd action (2/7 of the countdown), `atUlt` right after the Ultimate. */
  function run(hooks: { atUlt?: (t: Setup) => void, at3?: (t: Setup) => void }) {
    const t = setup(1, { policy: KHASLANA_POLICY })
    charge(t, 11)
    const gauge: { ult?: number, final?: number } = {}
    let n = 0
    t.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor !== 'ph') return
      if (a.action === 'ultimate') {
        gauge.ult = t.battle.timeline.gauge('ph')
        hooks.atUlt?.(t)
      } else if (a.action === 'final_hit') gauge.final = t.battle.timeline.gauge('ph')
      else if (++n === 3) hooks.at3?.(t)
    })
    t.battle.run()
    const at = t.actions.filter((a) => a.actor === 'ph' && a.action !== 'ultimate').slice(0, 8).map((a) => a.at)
    return { t, at, gauge }
  }

  it("an advance right after the Ultimate (Eagle of Twilight Line's 25%) is lost: event 0 is already at 0, his own gauge is kept", () => {
    // Skill03_Phase02: RedirectActionDelayChange From=Caster To=Phainon_UltraBE.SortByActionOrder.Select1, the event that acts next.
    const { at, gauge } = run({ atUlt: (t) => t.battle.timeline.advance('ph', 0.25) })
    expect(gauge.final).toBe(gauge.ult)
    expect(gauge.ult).toBe(10_000)
    for (let k = 0; k <= 7; k++) expect(at[k]).toBeCloseTo(k * step, 6)
  })

  it('with Eagle of Twilight Line (4 pieces): only the 25% after the final hit reaches his gauge (none is left to redirect to)', () => {
    const eagle = { ...phSetup(1), equipment: { lightCone: lightConeWithoutBehaviour({ id: 'x', name: 'x', reason: 'test' }), sets: [{ module: EagleOfTwilightLine, pieces: 4 as const }] } }
    const t = setup(1, { policy: KHASLANA_POLICY, members: [eagle, helperSetup('a', 90), helperSetup('b', 80)] })
    charge(t, 11)
    const resumed: number[] = []
    t.battle.timeline.bus.on('unitResumed', (e) => { if (e.unit === 'ph') resumed.push(e.gauge) })
    t.battle.run()
    // The Ultimate's 25% is lost (event 0 at 0); the final hit's 25% (an Ultimate action here: IN-GAME CHECK) applies: 7,500.
    expect(resumed[0]).toBe(7500)
  })

  it("an advance in the middle moves only the next countdown event, by its own gauge (1/7 of the clock's speed); later ones stay", () => {
    // 10% of an event's gauge at 0.66 x 106 = 69.96 SPD: 1,000 / 69.96 = 14.29 AV sooner, for event 3 only.
    const { at, gauge } = run({ at3: (t) => t.battle.timeline.advance('ph', 0.1) })
    for (let k = 0; k <= 2; k++) expect(at[k]).toBeCloseTo(k * step, 6)
    expect(at[3]).toBeCloseTo(3 * step - 1000 / 69.96, 6)
    for (let k = 4; k <= 7; k++) expect(at[k]).toBeCloseTo(k * step, 6)
    expect(gauge.final).toBe(gauge.ult)
    // 50% would be 71.5 AV: event 3 acts at once (it cannot go below 0), the rest unmoved.
    const big = run({ at3: (t) => t.battle.timeline.advance('ph', 0.5) })
    expect(big.at[3]).toBeCloseTo(2 * step, 6)
    for (let k = 4; k <= 7; k++) expect(big.at[k]).toBeCloseTo(k * step, 6)
  })

  it('a delay on him while transformed is lost (the events lock all but redirected decreases); after the transformation both apply again', () => {
    const { at, gauge, t } = run({ at3: (tt) => tt.battle.timeline.delay('ph', 0.3) })
    for (let k = 0; k <= 7; k++) expect(at[k]).toBeCloseTo(k * step, 6)
    expect(gauge.final).toBe(gauge.ult)
    expect(t.q('transformed')).toBe(false)
    const before = t.battle.timeline.gauge('ph')
    t.battle.timeline.delay('ph', 0.1)
    expect(t.battle.timeline.gauge('ph')).toBeCloseTo(before + 1000, 9)
  })
})

describe('E1: kills during the transformation (decoded 2026-12-07, framework ledger 90)', () => {
  const step = 10_000 / (7 * 0.66 * BASE_SPEED)
  /** Runs one transformation; at Khaslana's 4th extra turn (3/7 of the countdown) `kill` emits the defeats. */
  function run(eidolon: number, kill: (t: Setup, at: number) => void) {
    const t = setup(eidolon, { policy: KHASLANA_POLICY })
    charge(t, 11)
    let n = 0
    t.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'ph' && a.action !== 'ultimate' && ++n === 4) kill(t, a.at)
    })
    t.battle.run()
    return t.actions.filter((a) => a.actor === 'ph' && a.action !== 'ultimate').slice(0, 8).map((a) => a.at)
  }
  const defeat = (t: Setup, at: number, killer: boolean) =>
    t.battle.timeline.bus.emit('enemyDefeated', { enemy: 'enemy1', wave: 1, at, cycle: 1, ...(killer ? { killer: { unit: 'ph', memosprite: false } } : { forced: true as const }) })

  it('a kill speeds up the running countdown at once: every later Khaslana turn and the final hit come sooner (ratio 66% -> 67.5%)', () => {
    // M_Phainon_00_Rank01 (OnListenCharacterDie): CDF_SpeedConvertRatio = 0.66 + kills x 0.015, written into every live countdown event's
    // BaseSpeed modifier; the gauges keep their distance.
    const at = run(1, (t, now) => defeat(t, now, true))
    const later = 10_000 / (7 * 0.675 * BASE_SPEED)
    for (let k = 0; k <= 3; k++) expect(at[k]).toBeCloseTo(k * step, 6)
    for (let k = 4; k <= 7; k++) expect(at[k]).toBeCloseTo(3 * step + (k - 3) * later, 6)
    // The final hit 1.8 AV sooner than with no kill (7 x step = 142.94): 4 x (20.42 - 19.97).
    expect(7 * step - at[7]!).toBeCloseTo(4 * (step - later), 6)
    expect(7 * step - at[7]!).toBeCloseTo(1.815, 3)
  })

  it('a defeat with no killer (an enemy leaving with its summoner) does not count; at E0 kills change nothing', () => {
    const forced = run(1, (t, now) => defeat(t, now, false))
    for (let k = 0; k <= 7; k++) expect(forced[k]).toBeCloseTo(k * step, 6)
    const e0 = run(0, (t, now) => defeat(t, now, true))
    expect(e0[7]).toBeCloseTo(10_000 / (0.6 * BASE_SPEED), 6)
  })

  it('the ratio is 66% + 1.5% per kill, capped at 84% (the text; IN-GAME CHECK PH-C: the config has no cap)', () => {
    expect(transformRatio(1, 0)).toBe(0.66)
    expect(transformRatio(1, 2)).toBeCloseTo(0.69, 12)
    expect(transformRatio(1, 12)).toBeCloseTo(0.84, 12)
    expect(transformRatio(1, 20)).toBe(0.84)
    expect(transformRatio(0, 20)).toBe(0.6)
  })
})

describe("the transformation and Dan Heng PT's Souldragon (data: the teammates' battle events depart, not Phainon's own)", () => {
  const dhptSetup: MemberSetup = {
    key: 'dhpt',
    kit: DanHengPT,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 5000, def: 1000, baseSpd: 70 },
    kernel: { unit: { characterId: '1414', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
  }
  const DRAGON = 'dhpt.souldragon'
  const policy: Rule[] = [...KHASLANA_POLICY.slice(0, 4), { unit: 'dhpt', use: 'basic', when: HELD }, { unit: 'a', use: 'basic', when: HELD }]

  function run(bondmate: string) {
    const t = setup(1, { policy, members: [phSetup(1), dhptSetup, helperSetup('a', 90)] })
    use(t, 'dhpt', 'skill', bondmate)
    charge(t, 11)
    const tl = t.battle.timeline
    let atUlt: { suspended: boolean, gauge: number } | undefined
    let atFinal: { suspended: boolean, gauge: number } | undefined
    // The Souldragon's turns (an unenhanced one is shield-only, no action in the log: DHPT re-review 2026-12-08 item 1).
    const dragonTurns: number[] = []
    tl.bus.on('turnStart', (turn) => { if (turn.unit === DRAGON) dragonTurns.push(turn.at) })
    tl.bus.on('actionUsed', (a) => {
      if (a.actor === 'ph' && a.action === 'ultimate') atUlt = { suspended: tl.isSuspended(DRAGON), gauge: tl.gauge(DRAGON) }
    })
    tl.bus.on('turnStart', (turn) => {
      if (turn.unit === CLOCK && !turn.extra && atFinal === undefined && t.actions.filter((a) => a.actor === 'ph').length === 8) {
        atFinal = { suspended: tl.isSuspended(DRAGON), gauge: tl.gauge(DRAGON) }
      }
    })
    t.battle.run()
    const ult = t.actions.find((a) => a.actor === 'ph' && a.action === 'ultimate')!
    const final = t.actions.find((a) => a.action === 'final_hit')!
    const inside = t.actions.filter((a) => a.at > ult.at && a.at < final.at - 1e-9 && a.actor !== 'ph')
    const dragonInside = dragonTurns.filter((at) => at > ult.at && at < final.at - 1e-9)
    return { t, ult, final, inside, dragonInside, dragonTurns, atUlt: atUlt!, atFinal: atFinal! }
  }

  // DHPT re-review 2026-12-08 item 1: a shield-only Souldragon turn is no action of his. The window after it must still open (a turn
  // with no action is over once its body has run: Battle emits turnActionsDone), as it did when every Souldragon turn was an action.
  it("the Ultimate window: closed at a shield-only Souldragon turn's start, open after its body (no action in it)", () => {
    const t = setup(1, { policy: [{ unit: 'ph', use: 'basic', when: [] }, { unit: 'dhpt', use: 'basic', when: [] }, { unit: 'a', use: 'basic', when: [] }], members: [phSetup(1), dhptSetup, helperSetup('a', 90)] })
    use(t, 'dhpt', 'skill', 'a')
    charge(t, 12)
    const seen: boolean[] = []
    const tl = t.battle.timeline
    // Probe the two Ultimate windows of the first Souldragon turn (before and after its body) from inside Battle.ultimateWindow.
    const battle = t.battle as unknown as { ultimateWindow: () => void }
    const window = battle.ultimateWindow.bind(t.battle)
    battle.ultimateWindow = () => {
      if (tl.activeTurn?.unit === DRAGON && seen.length < 2) seen.push(t.ph.actions.ultimate!.canUse())
      window()
    }
    let actions = 0
    tl.bus.on('actionUsed', (a) => { if (a.action === 'souldragon') actions += 1 })
    t.battle.run()
    expect(seen).toEqual([false, true])
    expect(actions).toBe(0)
  })

  // Ledger 14 (in game 2026-12-04: the Souldragon's all-ally Shield gave +0 Coreflame) with the real kit: its turns are logged as Dan
  // Heng PT's actions (actor 'dhpt'), so `allyAbilities` must see them as the summon's, enhanced or not (DHPT re-review 2026-12-08).
  it('the real Souldragon gives no Coreflame, on an enhanced turn (his Follow-Up, logged as his) or a shield-only one', () => {
    for (const enhanced of [true, false]) {
      const t = setup(1, { policy: [{ unit: 'ph', use: 'basic', when: [] }, { unit: 'dhpt', use: 'basic', when: [] }, { unit: 'a', use: 'basic', when: [] }], members: [phSetup(1), dhptSetup, helperSetup('a', 90)] })
      // The Bondmate is 'a': the Souldragon's Shields still reach every ally, Phainon included.
      use(t, 'dhpt', 'skill', 'a')
      if (enhanced) {
        t.battle.party.setEnergy('dhpt', 135)
        use(t, 'dhpt', 'ultimate')
      }
      const tl = t.battle.timeline
      const at: number[] = []
      tl.bus.on('turnStart', (turn) => { if (turn.unit === DRAGON && at.length === 0) at.push(t.q('coreflame') as number) })
      tl.bus.on('turnEnd', (turn) => { if (turn.unit === DRAGON && at.length === 1) at.push(t.q('coreflame') as number) }, { priority: 2000 })
      let followUps = 0
      tl.bus.on('actionUsed', (a) => { if (a.action === 'souldragon' && a.at < 70) followUps += 1 })
      t.battle.run()
      expect(followUps).toBe(enhanced ? 1 : 0)
      expect(at).toHaveLength(2)
      expect(at[1]).toBe(at[0])
    }
  })

  // Dan Heng PT's own Ultimate, used in the Ultimate window of the Souldragon's turn: its Shield reaches Phainon, but it selects
  // AllEnemy (data/skill-targets.json), so +0 (PH-SD, recording 2026.12.04 07.16.23.11 ~0:29-0:32; before 2026-12-13 this test
  // expected +1 from the Shield); the enhanced Souldragon action that follows in that turn gives none either. The summon-turn rule
  // (an owner's Ultimate in a summon's window is the owner's) is checked by the next test with another teammate.
  it("Dan Heng PT's Ultimate in the Souldragon's turn window: +0 Coreflame (selects AllEnemy), the Souldragon's Follow-Up after it +0", () => {
    const t = setup(1, { policy: [{ unit: 'dhpt', use: 'ultimate', when: [] }, { unit: 'ph', use: 'basic', when: [] }, { unit: 'dhpt', use: 'basic', when: [] }, { unit: 'a', use: 'basic', when: [] }], members: [phSetup(1), dhptSetup, helperSetup('a', 90)] })
    use(t, 'dhpt', 'skill', 'a')
    const tl = t.battle.timeline
    const at: number[] = []
    const kinds: string[] = []
    // At the Souldragon's first turn start: full energy, so the window before its body plays Dan Heng PT's Ultimate.
    tl.bus.on('turnStart', (turn) => {
      if (turn.unit !== DRAGON || at.length > 0) return
      at.push(t.q('coreflame') as number)
      t.battle.party.setEnergy('dhpt', 135)
    })
    tl.bus.on('actionUsed', (a) => { if (at.length === 1) kinds.push(`${a.actor}:${a.action}`) })
    tl.bus.on('turnEnd', (turn) => { if (turn.unit === DRAGON && at.length === 1) at.push(t.q('coreflame') as number) }, { priority: 2000 })
    t.battle.run()
    expect(kinds).toEqual(['dhpt:ultimate', 'dhpt:souldragon'])
    expect(at).toHaveLength(2)
    expect(at[1]).toBe(at[0])
  })

  // And only the summon's owner: another teammate's Follow-Up taken during the Souldragon's turn (here one that buffs Phainon) is
  // that teammate's ability, +1.
  it("another teammate's Follow-Up in the Souldragon's turn is that teammate's ability: +1 Coreflame", () => {
    const t = setup(1, { policy: [{ unit: 'ph', use: 'basic', when: [] }, { unit: 'dhpt', use: 'basic', when: [] }, { unit: 'a', use: 'basic', when: [] }], members: [phSetup(1), dhptSetup, helperSetup('a', 90)] })
    use(t, 'dhpt', 'skill', 'a')
    const tl = t.battle.timeline
    const at: number[] = []
    tl.bus.on('turnStart', (turn) => {
      if (turn.unit !== DRAGON || at.length > 0) return
      at.push(t.q('coreflame') as number)
      t.battle.performAction('a', 'assist', 'followUp', () => {
        tl.modifiers.apply({ id: 'test-assist-buff', target: 'ph', source: 'a', duration: { turns: 1, tick: 'turnEnd' } })
      })
    })
    tl.bus.on('turnEnd', (turn) => { if (turn.unit === DRAGON && at.length === 1) at.push(t.q('coreflame') as number) }, { priority: 2000 })
    t.battle.run()
    expect(at).toHaveLength(2)
    expect(at[1]).toBe(at[0]! + 1)
  })

  it('Phainon as the Bondmate: the Souldragon (his battle event) stays and keeps acting through the transformation, its gauge running', () => {
    const { inside, dragonInside, atUlt, atFinal, final } = run('ph')
    expect(atUlt.suspended).toBe(false)
    expect(atFinal.suspended).toBe(false)
    expect(dragonInside.length).toBeGreaterThanOrEqual(2)
    // Nobody else acts inside; its shield-only turns are no action of his (an enhanced one would be his 'souldragon' Follow-Up).
    expect(inside.every((a) => a.actor === 'dhpt' && a.action === 'souldragon')).toBe(true)
    // Its turns 60.6 AV apart at most (165 SPD), sooner with Sylvanity's 15% per Khaslana attack.
    expect(dragonInside[0]!).toBeLessThan(10_000 / 165 + 1e-9)
    expect(final.at).toBeCloseTo(10_000 / (0.66 * BASE_SPEED), 6)
  })

  it('another Bondmate: the Souldragon departs with that teammate (suspended, gauge kept) and comes back after the final hit', () => {
    const { inside, dragonInside, dragonTurns, final, atUlt, atFinal, t } = run('a')
    expect(atUlt.suspended).toBe(true)
    expect(atFinal.suspended).toBe(true)
    expect(atFinal.gauge).toBe(atUlt.gauge)
    expect(inside).toEqual([])
    expect(dragonInside).toEqual([])
    expect(t.battle.timeline.isSuspended(DRAGON)).toBe(false)
    expect(dragonTurns.some((at) => at > final.at)).toBe(true)
  })
})
