import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { BattleSetup, MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import type { Kit } from '../../kits/kit'
import { E4_MODIFIER, Lynx, lynxScalings } from '../../kits/lynx'
import type { Rule } from '../../scenario/types'
import type { DamageRequest, InjectedBuff, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Lynx through the real kernel. What these pin:
 * - Her Basic ATK is Fribbels' own hit for the same state (K11), with her own Survival Response down and up, at E0, E3 and E6, on 1 and
 *   3 enemies.
 * - Her heals are Fribbels' `SKILL_HEAL`, `ULT_HEAL` and `TALENT_HEAL` hits, and each is the text's (ratio x Max HP + flat) x (1 + OHB)
 *   with her kernel Max HP and Outgoing Healing (X6); the continuous healing's Survival Response part has the same form.
 * - Survival Response reaches a teammate with its live value: the Max HP (+ % x S + flat, + 6% x S at E6), E4's ATK + 3% x S, E6's
 *   Effect RES +30%, priced as Fribbels prices `skillBuff` + `teammateHPValue` = S, S being her kernel Max HP without her own Survival
 *   Response; plus the converted part as UNCONVERTIBLE_HP. An Acheron (ATK scaler) and a Tribbie (HP scaler) are the teammates.
 * - A whole battle runs with enemy attacks and the policy of a sustain.
 * Her light cone here is Fine Fruit (20008, no stat effect in Fribbels): the kernel needs one (the account's Lynx wears none).
 */

const lynxBuild: KernelBuild = {
  relicSet1: Sets.PasserbyOfWanderingCloud,
  relicSet2: Sets.MessengerTraversingHackerspace,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.OHB,
  feet: Stats.SPD,
  planarSphere: Stats.HP_P,
  linkRope: Stats.HP_P,
  substatRolls: { [Stats.HP_P]: 10, [Stats.SPD]: 5, [Stats.RES]: 5 },
}
const acheronBuild: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.CD,
  feet: Stats.ATK_P,
  planarSphere: Stats.Lightning_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 10, [Stats.CD]: 10 },
}
const tribbieBuild: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.CD,
  feet: Stats.HP_P,
  planarSphere: Stats.Quantum_DMG,
  linkRope: Stats.HP_P,
  substatRolls: { [Stats.HP_P]: 10, [Stats.CR]: 10, [Stats.CD]: 10 },
}
const profile = loadEnemyProfile('generic-moc')
const FINE_FRUIT = '20008'

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

/** An ally that only Basic ATKs one enemy, carrying a real character's identity so the real kernel prices its hit 0 per 100%. */
const stub = (path: Kit['path'], element: Kit['element']): Kit => ({
  characterId: 'stub',
  path,
  element,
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
})

const lynxUnit = (eidolon: number): KernelUnit => ({ characterId: '1110', lightConeId: FINE_FRUIT, eidolon, superimposition: 1 })
const acheronUnit: KernelUnit = { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }
const tribbieUnit: KernelUnit = { characterId: '1403', lightConeId: '21018', eidolon: 0, superimposition: 1 }

const lynxMember = (eidolon: number): MemberSetup => ({
  key: 'lynx',
  kit: Lynx,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 110 },
  kernel: { unit: lynxUnit(eidolon), build: lynxBuild },
})
const acheronMember: MemberSetup = {
  key: 'acheron',
  kit: stub('Destruction', 'Lightning'),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 120 },
  kernel: { unit: acheronUnit, build: acheronBuild },
}
const tribbieMember: MemberSetup = {
  key: 'tribbie',
  kit: stub('Harmony', 'Quantum'),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: tribbieUnit, build: tribbieBuild },
}

const basicPolicy: Rule[] = [
  { unit: 'lynx', use: 'basic', when: [] },
  { unit: 'acheron', use: 'basic', when: [] },
  { unit: 'tribbie', use: 'basic', when: [] },
]

function setup(eidolon: number, options: { enemies?: number, policy?: Rule[], cycles?: number } = {}) {
  const members = [lynxMember(eidolon), acheronMember, tribbieMember]
  const setupOptions: BattleSetup = {
    members,
    policy: options.policy ?? basicPolicy,
    profile,
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: options.cycles ?? 3,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel,
  }
  const battle = new Battle(setupOptions)
  const dealt: EngineEvents['damageDealt'][] = []
  const healed: EngineEvents['healed'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  battle.timeline.bus.on('healed', (e) => healed.push(e))
  const asked = (unit: string) => healed.filter((h) => h.source === 'lynx' && h.unit === unit).map((h) => h.amount + h.overheal)
  return { battle, members, dealt, asked, act: battle.member('lynx').instance.actions }
}

/** What Fribbels is told about Lynx: whether the priced unit holds her Survival Response, and the S it was cast with. */
interface LynxState {
  /** Who holds Survival Response ('lynx', a teammate's key, or none). */
  holder?: string
  s?: number
}

/** The request the runner sends for `attacker` against one enemy, written from the in-game text and the data, not from the kit. */
function requestFor(members: MemberSetup[], attacker: string, state: LynxState, enemies = 1): DamageRequest {
  const me = members.find((m) => m.key === attacker)!
  const eidolon = members.find((m) => m.key === 'lynx')!.eidolon
  const holds = state.holder === attacker
  const injected: InjectedBuff[] = []
  // The converted part (% x S) of a teammate's Survival Response is HPConvert in the data: unconvertible for other conversions.
  const share = lynxScalings(eidolon).srPct + (eidolon >= 6 ? 0.06 : 0)
  if (holds && attacker !== 'lynx') injected.push({ stat: 'UNCONVERTIBLE_HP', value: share * state.s!, target: 'team', label: 'Lynx Survival Response Max HP (HPConvert)' })
  return {
    attacker: { ...me.kernel.unit, ...(attacker === 'lynx' && { characterConditionals: { skillBuff: holds } }) },
    teammates: members
      .filter((m) => m.key !== attacker)
      .map((m) => ({
        ...m.kernel.unit,
        ...(m.key === 'lynx' && { characterConditionals: { skillBuff: holds, teammateHPValue: holds ? state.s! : 0 } }),
      })),
    build: me.kernel.build,
    ...(injected.length > 0 && { injectedBuffs: injected }),
    enemy: { count: enemies, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
  }
}

const sum = (dealt: EngineEvents['damageDealt'][], ability: string, attacker: string) =>
  dealt.filter((d) => d.ability === ability && d.attacker === attacker).reduce((total, d) => total + d.damage, 0)

/** Her Max HP and Outgoing Healing from the kernel, with or without her own Survival Response on her. */
const lynxStats = (members: MemberSetup[], own: boolean) => kernel.actionDamage(requestFor(members, 'lynx', own ? { holder: 'lynx' } : {})).stats

describe('her own hits, priced as Fribbels prices them', () => {
  it('Basic ATK equals the kernel number for the same state, her Survival Response down and up, at E0, E3 and E6, on 1 and 3 enemies', () => {
    for (const eidolon of [0, 3, 6]) {
      for (const enemies of [1, 3]) {
        const { members, dealt, act } = setup(eidolon, { enemies })
        const tag = `E${eidolon} x${enemies}`
        act.basic!.use()
        const down = kernel.actionDamage(requestFor(members, 'lynx', {}, enemies))
        expect(sum(dealt, 'BASIC', 'lynx'), `down ${tag}`).toBeCloseTo(down.damage.BASIC!, 6)
        expect(down.hits.BASIC![0]!.scaling).toBeCloseTo(lynxScalings(eidolon).basic, 12)

        act.skill!.use('lynx')
        dealt.length = 0
        act.basic!.use()
        const up = kernel.actionDamage(requestFor(members, 'lynx', { holder: 'lynx' }, enemies))
        expect(sum(dealt, 'BASIC', 'lynx'), `up ${tag}`).toBeCloseTo(up.damage.BASIC!, 6)
        expect(up.damage.BASIC!).toBeGreaterThan(down.damage.BASIC!)
      }
    }
  })

  it("her own Survival Response in Fribbels: HP + (7.5% (+6% at E6)) of her convertible HP + 200 (222.5 at E3)", () => {
    for (const eidolon of [0, 3, 6]) {
      const { members } = setup(eidolon)
      const s = lynxScalings(eidolon)
      const off = lynxStats(members, false)
      const on = lynxStats(members, true)
      // Her convertible HP is her whole HP here (no other conversion on her), so the % part is of `off.HP`.
      expect(on.HP - off.HP, `E${eidolon}`).toBeCloseTo((s.srPct + (eidolon >= 6 ? 0.06 : 0)) * off.HP + s.srFlat, 6)
    }
  })
})

describe('her heals: Fribbels\' hits, and the text\'s (ratio x Max HP + flat) x (1 + Outgoing Healing) (X6)', () => {
  it('Skill on a teammate: 12% x HP + 320 at E0, 12.8% x HP + 356 at E3, with HP and OHB from the kernel; the continuous healing 3.6% x HP + 96, + 4.5% x HP + 120 with Survival Response', () => {
    for (const eidolon of [0, 3, 5]) {
      const { battle, members, act, asked } = setup(eidolon)
      const s = lynxScalings(eidolon)
      act.skill!.use('acheron')
      const stats = lynxStats(members, false)
      expect(stats.OHB).toBeGreaterThan(0.3)
      const hits = kernel.actionDamage(requestFor(members, 'lynx', {})).hits
      const skillHeal = (s.skillHealPct * stats.HP + s.skillHealFlat) * (1 + stats.OHB)
      expect(asked('acheron'), `E${eidolon}`).toHaveLength(1)
      expect(asked('acheron')[0]!).toBeCloseTo(skillHeal, 6)
      expect(hits.SKILL_HEAL![0]!.damage).toBeCloseTo(skillHeal, 6)

      // Acheron's next turn start: the continuous healing, both parts, as he holds Survival Response.
      battle.timeline.bus.emit('turnStart', { unit: 'acheron', serial: 9999, index: 1, at: 0, cycle: 1 })
      const talent = (s.hotPct * stats.HP + s.hotFlat) * (1 + stats.OHB)
      expect(hits.TALENT_HEAL![0]!.damage).toBeCloseTo(talent, 6)
      expect(asked('acheron')[1]!, `E${eidolon} tick`).toBeCloseTo(talent + (s.hotSrPct * stats.HP + s.hotSrFlat) * (1 + stats.OHB), 6)
    }
  })

  it('Skill on herself: the heal reads her Max HP with her own Survival Response (HealByHealerMaxHP after it)', () => {
    const { members, act, asked } = setup(0)
    act.skill!.use('lynx')
    const on = lynxStats(members, true)
    expect(asked('lynx')[0]!).toBeCloseTo((0.12 * on.HP + 320) * (1 + on.OHB), 6)
    expect(asked('lynx')[0]!).toBeCloseTo(kernel.actionDamage(requestFor(members, 'lynx', { holder: 'lynx' })).hits.SKILL_HEAL![0]!.damage, 6)
  })

  it('Ultimate: 13.5% x HP + 360 (14.4% + 400.5 at E5) x (1 + OHB) to every ally', () => {
    for (const eidolon of [0, 5]) {
      const { battle, members, act, asked } = setup(eidolon)
      const s = lynxScalings(eidolon)
      battle.party.setEnergy('lynx', 100)
      act.ultimate!.use()
      const stats = lynxStats(members, false)
      const expected = (s.ultHealPct * stats.HP + s.ultHealFlat) * (1 + stats.OHB)
      expect(kernel.actionDamage(requestFor(members, 'lynx', {})).hits.ULT_HEAL![0]!.damage).toBeCloseTo(expected, 6)
      for (const id of ['lynx', 'acheron', 'tribbie']) expect(asked(id)[0]!, `E${eidolon} ${id}`).toBeCloseTo(expected, 6)
    }
  })

  it('E1 on an ally at 50% HP or less: (12% x HP + 320) x (1 + OHB + 20%)', () => {
    const { battle, members, act, asked } = setup(1)
    battle.party.takeDamage('acheron', 600_000, 'enemy1')
    act.skill!.use('acheron')
    const stats = lynxStats(members, false)
    expect(asked('acheron')[0]!).toBeCloseTo((0.12 * stats.HP + 320) * (1 + stats.OHB + 0.2), 6)
  })
})

describe('Survival Response reaches a teammate with its live value', () => {
  it("an attack-scaling teammate (Acheron): Max HP + % x S + flat, ATK + 3% x S from E4, Effect RES +30% at E6; his price is Fribbels' for the same state", () => {
    for (const eidolon of [0, 4, 6]) {
      for (const enemies of [1, 3]) {
        const { battle, members, dealt, act } = setup(eidolon, { enemies })
        const tag = `E${eidolon} x${enemies}`
        const sc = lynxScalings(eidolon)
        battle.member('acheron').instance.actions.basic!.use()
        const down = kernel.actionDamage(requestFor(members, 'acheron', {}, enemies))
        expect(sum(dealt, 'BASIC', 'acheron'), `down ${tag}`).toBeCloseTo(down.damage.BASIC!, 6)
        const statsDown = battle.combatStats('acheron')

        act.skill!.use('acheron')
        const s = lynxStats(members, false).HP
        dealt.length = 0
        battle.member('acheron').instance.actions.basic!.use()
        const up = kernel.actionDamage(requestFor(members, 'acheron', { holder: 'acheron', s }, enemies))
        expect(sum(dealt, 'BASIC', 'acheron'), `up ${tag}`).toBeCloseTo(up.damage.BASIC!, 6)

        const statsUp = battle.combatStats('acheron')
        const share = sc.srPct + (eidolon >= 6 ? 0.06 : 0)
        expect(statsUp.HP - statsDown.HP, `HP ${tag}`).toBeCloseTo(share * s + sc.srFlat, 6)
        expect(statsUp.ATK - statsDown.ATK, `ATK ${tag}`).toBeCloseTo(eidolon >= 4 ? 0.03 * s : 0, 6)
        expect(statsUp.RES - statsDown.RES, `RES ${tag}`).toBeCloseTo(eidolon >= 6 ? 0.3 : 0, 9)
        // The party's Max HP of the holder is raised by the same amount.
        expect(battle.party.get('acheron').maxHp - 1_000_000).toBeCloseTo(share * s + sc.srFlat, 6)
        if (eidolon >= 4) expect(up.damage.BASIC!).toBeGreaterThan(down.damage.BASIC!)
      }
    }
  })

  it('E4 lasts 1 turn: once it ends with Survival Response still on, the ATK is back, the Max HP stays', () => {
    const { battle, act } = setup(4)
    const before = battle.combatStats('acheron')
    act.skill!.use('acheron')
    battle.timeline.modifiers.remove('acheron', E4_MODIFIER)
    const after = battle.combatStats('acheron')
    expect(after.ATK - before.ATK).toBeCloseTo(0, 6)
    expect(after.HP - before.HP).toBeGreaterThan(500)
  })

  it('an HP-scaling teammate (Tribbie) is priced with S, her real Max HP, not Fribbels\' default of 6000', () => {
    const { battle, members, dealt, act } = setup(6)
    act.skill!.use('tribbie')
    battle.member('tribbie').instance.actions.basic!.use()
    const s = lynxStats(members, false).HP
    expect(s).not.toBeCloseTo(6000, 0)
    const live = kernel.actionDamage(requestFor(members, 'tribbie', { holder: 'tribbie', s }))
    const fallback = kernel.actionDamage(requestFor(members, 'tribbie', { holder: 'tribbie', s: 6000 }))
    const per100 = (r: typeof live) => r.hits.BASIC![0]!.damage / r.hits.BASIC![0]!.scaling!
    expect(sum(dealt, 'BASIC', 'tribbie')).toBeCloseTo(per100(live), 6)
    expect(per100(live)).not.toBeCloseTo(per100(fallback), 3)
  })
})

describe('a whole battle (X8)', () => {
  it('5 cycles with enemy attacks on 1, 3 and 5 enemies: Skill on Acheron while his Survival Response is off, the Ultimate when ready; he deals more than without it (E4)', () => {
    const sustain: Rule[] = [
      { unit: 'lynx', use: 'ultimate', when: [] },
      { unit: 'lynx', use: 'skill', target: 'acheron', when: [{ what: 'lynx.sr_turns.acheron', max: 0 }] },
      ...basicPolicy,
    ]
    for (const enemies of [1, 3, 5]) {
      const run = (policy: Rule[]) => {
        const { battle } = setup(4, { enemies, cycles: 5, policy })
        const used: string[] = []
        let healedHp = 0
        battle.timeline.bus.on('actionUsed', (a) => { if (a.actor === 'lynx') used.push(a.action) })
        battle.timeline.bus.on('healed', (h) => { if (h.source === 'lynx') healedHp += h.amount + h.overheal })
        const result = battle.run()
        return { result, used, healedHp }
      }
      const withSr = run(sustain)
      const without = run(basicPolicy)
      expect(withSr.used, `x${enemies}`).toContain('skill')
      expect(withSr.used, `x${enemies}`).toContain('ultimate')
      expect(withSr.healedHp).toBeGreaterThan(0)
      expect(withSr.result.downed).toEqual([])
      expect(withSr.result.damageByMember.acheron!, `x${enemies}`).toBeGreaterThan(without.result.damageByMember.acheron!)
    }
  })
})
