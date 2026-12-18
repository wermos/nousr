import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import schema from '../../schema/enemy-profile.schema.json' with { type: 'json' }
import { repoPath } from '../paths'

export type AttackTarget = 'single' | 'blast' | 'aoe' | 'bounce' | 'none'

/** A Happiness Puppet's turn (src/battle/happiness.ts `PuppetTurn`): Outrage / Dominance chances, Punchline and the charm's DMG. */
export interface PuppetTurnRules {
  outrage: number
  crit: number
  punchline: number
  critPunchline: number
  charm: number
  charmCrit: number
  atkRatio: [number, number]
}

export interface EnemyAttack {
  id: string
  target: AttackTarget
  /** Multiple of the enemy's ATK. Blast: the main target. Bounce: each hit. */
  multiplier: number
  /** Blast only: multiple of ATK for the allies next to the main target. */
  adjacentMultiplier: number
  /** Number of hits. 1 except for bounce. */
  hits: number
  /** Energy an ally gains per hit received, before its Energy Regeneration Rate. */
  energy: number
  /**
   * Stages only (`target: 'none'` turns, src/stage/stage.ts): what the turn does instead of damage, as the stage file says ('summon',
   * 'charge', 'enhance', ...). An enemy profile file cannot give `none` or a kind (its schema has neither).
   */
  kind?: string
  /**
   * Stages only (local fork, 2026-12-05, src/stage/stage.ts; the stage generator writes them from decoded skill parameters). Left out:
   * none of it, so an enemy profile behaves exactly as before.
   * - `mainMultiplier` (AoE): one ally, chosen by aggro share like a single-target hit, takes this multiple instead of `multiplier`
   *   (the Judge of Oblivion's Hemotort Decapitation on the ally named by Name the Culprit).
   * - `randomTargets` (AoE): the attack hits this many random allies; each standing ally is hit with chance min(1, N / allies).
   * - `maxHpRatio` / `adjacentMaxHpRatio`: per hit, extra DMG of this share of the TARGET's Max HP (the game's
   *   `DamageValue = _MaxHP x ratio, FinalFormulaType ByBaseDamage`, "Atrophy DMG"), mitigated like the ATK part (IN-GAME CHECK).
   *   `maxHpRatioInState`: the same, only while the enemy is in its charge state (`ChargeState`, "Fragrance of Death").
   * - `dot`: every ally the attack hits gets this DoT (one per `key`, not stacking, unremovable): at the start of each of its turns
   *   it takes `multiplier` x the enemy's ATK x (1 + `hpScale` x its HP / Max HP), mitigated like a hit.
   * - `delayRatio` (MonsterSkillConfig DelayRatio, datamine audit B8): its next turn comes after this many full action gauges instead
   *   of one (1.5: 50% later); every action of the turn sets it in turn, so the turn's last action (an extra action too) decides
   *   (local fork 2026-12-18, recording rec-0023).
   */
  mainMultiplier?: number
  randomTargets?: number
  maxHpRatio?: number
  adjacentMaxHpRatio?: number
  maxHpRatioInState?: number
  /**
   * `layers` set (local fork 2026-12-14, the Juvenile Sting's Wind Shear): each hit adds `layers` (at most `maxLayers`), the DMG is
   * x layers, and it lasts `turns` of the ally's turns from the last hit (Stacking Replace: the layers stay, the time restarts).
   */
  dot?: { key: string, multiplier: number, hpScale: number, layers?: number, maxLayers?: number, turns?: number }
  delayRatio?: number
  /**
   * Stages only (2026-12-07): each ally it hits is delayed by this share of a full action gauge (the game's ModifyActionDelay
   * AddNormalizedValue on its targets: Hoolay's Barrenness of Earth Gouged), in expected value times the chance it was hit.
   */
  allyDelay?: number
  /**
   * Stages only (2026-12-10, framework ledger 162): each hit may Imprison the ally it lands on (the game's MCommon_Confine: its action
   * delayed by `delay` of a full gauge, no Ultimate, its next turn lost), at the chance min(1, `chance` x (1 + `effectHitRate`) x
   * (1 - the ally's Effect RES)) per roll, `rolls` rolls per hit (default 1). Drawn only in the Monte Carlo option with
   * `BattleSetup.random.allyCc`; the expected-value run leaves it out (DESIGN.md "Ally Imprisonment").
   */
  allyImprison?: { chance: number, effectHitRate: number, delay: number, rolls: number }
  /**
   * Stages only (local fork 2026-12-13, job pf-cc; DESIGN.md "Ally crowd control"): after the attack's damage, Reverberation
   * (the game's MCommon_Unstable, a debuff) on the allies it hit that hold neither Reverberation nor Strong Reverberation, each at
   * min(1, `chance` x (1 + `effectHitRate`) x (1 - Effect RES)), for `turns` of the ally's turns. The next attack that hits a
   * Reverberating ally turns it into Strong Reverberation (MCommon_Shake: crowd control, its action delayed by `delay` of a full
   * gauge at once, no Ultimate, its next turn lost). `pick`: instead of the allies hit, `random` allies drawn among those holding
   * neither when at least `minEligible` do, else `fallback` (the Spectral Envoy's AoE). `whileWarArmor`: only while the attacker
   * holds War Armor (the Furiae Warrior). Drawn only with `BattleSetup.random.allyCc`; the expected-value run leaves it out.
   */
  allyReverberation?: {
    chance: number, effectHitRate: number, delay: number, turns: number,
    pick?: { random: number, minEligible: number, fallback: number }, whileWarArmor?: boolean
  }
  /** Stages only (2026-12-13): after the attack, Strong Reverberation on the allies it hit is removed (Heaven's Fall); the delay stays. */
  dispelsStrongReverberation?: boolean
  /**
   * Stages only (local fork 2026-12-13, job pf-cc; DESIGN.md "Ally crowd control"): Freeze (the game's MCommon_CTRL_Frozen, crowd
   * control) on the ally it hits at min(1, `chance` x (1 + `effectHitRate`) x (1 - Effect RES)), for `turns` of the ally's turns. Each
   * frozen turn is lost: at its start the ally takes Ice Additional DMG of `multiplier` x the attacker's ATK (OnPhase1), and the
   * turn costs `delayCost` of a full gauge (ModifyCurrentSkillDelayCost Set); no Ultimate meanwhile. A new Freeze replaces the old one
   * (ReplaceByCaster). Drawn only with `BattleSetup.random.allyCc`; the expected-value run leaves it out (its target is not one ally).
   */
  allyFreeze?: { chance: number, effectHitRate: number, turns: number, multiplier: number, delayCost: number }
  /**
   * Stages only (local fork 2026-12-13, job pf-cc; src/battle/happiness.ts): Happiness on the characters it hits (Illwish Spray), and
   * the Puppet it turns into. Certain (no chance roll).
   */
  allyHappiness?: {
    stacks: number, max: number, puppetAt: number, turnGain: number, turns: number, puppetTurns: number,
    severanceCritDmg: number, severanceTurns: number, puppet: PuppetTurnRules
  }
  /** Stages only (job pf-cc): after the attack every character without Inverted Severance becomes a Puppet (Euphoric Embrace). */
  allyPuppet?: { turns: number, needsStack?: string, puppet: PuppetTurnRules }
  /** Stages only (job pf-cc): using it gives +1 of this stack to the enemies whose `allyPuppet` needs it (Wicked Grin). */
  bossStack?: string
  /** Stages only (job pf-cc): Siphon Woe: `maxHpRatio` of each afflicted ally's Max HP, the attacker heals `heal` x its Max HP each. */
  siphon?: { maxHpRatio: number, heal: number }
  /** Stages only (job pf-cc): hits only characters, not memosprites (the game's `AllLightTeam.RemoveServant`). */
  charactersOnly?: boolean
  /**
   * Stages only (local fork 2026-12-14; the Giver's Fury Falls, and All Bows to Strife: Skill03_Prepare sets the defender's DEF delta to
   * -DEF): its hits ignore the ally's DEF (RES, DMG reductions and DMG taken still apply).
   */
  ignoresDef?: boolean
  /**
   * Stages only (local fork 2026-12-18, framework job as-n2-calib): its Max-HP part (`maxHpRatio`, `maxHpRatioInState`,
   * `adjacentMaxHpRatio`) is fixed DMG: the game's "Atrophy DMG" (ExtraEffectConfig 401403002: "a fixed amount of DMG that cannot be
   * offset by Shields or distributed"; DamageByAttackProperty FinalFormulaType ByBaseDamage, DamageBehavior 2), so no DEF, DMG taken /
   * reduction or the enemy's DMG dealt changes it, shields do not absorb it and redirect rules do not move it. Its ATK part stays a hit.
   */
  fixedMaxHp?: boolean
  /**
   * Stages only (local fork 2026-12-14; the game's "Distribute": DamagePercentage = total / the number of alive ally units, memosprites
   * included, one hit each): `multiplier` is the TOTAL, and each of the N units it hits takes `multiplier` / N (an `allyDebuff`'s value
   * too: "the DMG and Vulnerability states are distributed evenly"), N counted when it hits.
   */
  splitEvenly?: boolean
  /**
   * Stages only (local fork 2026-12-13, framework job pf-dmg): each ally it hits gets this debuff (the game's MCommon_DefenceRatioDown:
   * `stat` 'def', DEF -`value`; MCommon_AllDamageTypeTakenRatio: 'dmg-taken', DMG taken +`value`) for `turns` of its own turns, at the
   * chance it was hit x min(1, `chance` x (1 + `effectHitRate`) x (1 - the ally's Effect RES)), in expected value (the value x that
   * chance); one per `modifier` and enemy (another hit from the same enemy replaces it). DESIGN.md "Enemy debuffs on allies". `certain`
   * (local fork 2026-12-14): a plain AddModifier with no Chance (the Praetor's Drowned in the Crimson Sea): it lands on every ally hit,
   * whatever its Effect RES.
   */
  allyDebuff?: { stat: 'def' | 'dmg-taken', value: number, turns: number, chance: number, effectHitRate: number, modifier: string, certain?: boolean }
  /**
   * Stages only (2026-12-06): the team gains this much Punchline when the enemy uses it ("grants the target team Punchline", the
   * game's Punchline-gain task in the skill's ability, decoded by tools/gamedata/stages/punchline.mjs).
   */
  punchline?: number
  /**
   * Stages only (2026-12-06): a turn of several actions (the game's OneMore chain, stage pattern id "a+b+c"): each is its own action,
   * in order; the turn's next one comes after the LAST action's `delayRatio` (IN-GAME CHECK).
   */
  chain?: EnemyAttack[]
  /**
   * Stages only (2026-12-07): a step of its order that is a decision of its AI with two branches (stage pattern id
   * "first?a:b" / "field<N?a:b", a `!` after the branch that keeps the step: src/stage/stage.ts). `when` 'first-action': `then`
   * when the action is the first of a turn that started holding OneMorePerTurn (the game's `OneMore`, held for that action only),
   * else `else`; 'field-below': `then` while fewer than `fieldBelow` enemies stand, else `else`. `repeat` names the branch that leaves
   * the step in place (the AI sets the same flag again); otherwise the step is used up. 'holds-state' (local fork 2026-12-08, stage id
   * "holds=<state>?a:b"): `then` while the enemy holds its shared state `state` (`EnemySpec.sharedStates`), else `else`.
   */
  branch?: {
    when: 'first-action' | 'field-below' | 'holds-state' | 'allies-afflicted', fieldBelow?: number, state?: string, then: EnemyAttack, else: EnemyAttack,
    repeat?: 'then' | 'else'
  }
  /**
   * Stages only (2026-12-06): the game's "sweep" ("Starting from the leftmost target, uses a sweeping attack on 3 consecutive
   * targets": TargetSortByFormation in the skill's ability), which the expected-value engine runs as its blast fallback. Read only by
   * src/battle/deathRisk.ts, which hits the `count` allies from that end of the line, each with the main hit. The text's left / right
   * are the enemy's: 'left' starts from the team's last slot (seen in game 2026-12-07: slots 2-4 of 4).
   */
  sweep?: { from: 'left' | 'right', count: number }
}

export interface EnemyProfile {
  id: string
  name?: string
  level: number
  atk: number
  spd: number
  /** Max HP. Optional: without it the battle stops with an error only if a kit asks for enemy HP. */
  hp?: number
  /**
   * Stages only (framework DP1, 2026-12-08): the share of its Max HP that its own death passives read (`death-blast` ByMaxHP, the
   * `death-punchline` rating's MaxHP). The game drops a dying unit's modifiers that lack the flag `KeepOnDeathrattle` before the
   * death passive runs, and with them the Max HP they added: Pure Fiction's wave ability (HPAddedRatio p, not kept: 1 / (1 + p),
   * src/modes/pureFiction.ts). Left out: 1.
   */
  deathHpRatio?: number
  /** Maximum toughness in internal units (3 x the in-game bar), the unit Fribbels' enemyMaxToughness uses. */
  toughness: number
  /** Damage RES to a non-weakness element. */
  res: number
  /** Control RES as a fraction, 0 when the file leaves it out (K29). Read by effects that need "no Control RES". */
  controlRes: number
  attacks: EnemyAttack[]
  /** The attacks in the order they are used, one per turn, repeating. */
  pattern: EnemyAttack[]
}

interface AttackFile {
  id: string
  name?: string
  target: AttackTarget
  multiplier: number
  adjacent_multiplier?: number
  hits?: number
  energy: number
}

interface ProfileFile {
  id: string
  name?: string
  level: number
  atk: number
  spd: number
  hp?: number
  toughness: number
  res: number
  control_res?: number
  attacks: AttackFile[]
  pattern: string[]
}

export class EnemyProfileError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid enemy profile:\n${problems.map((p) => `  - ${p}`).join('\n')}`)
    this.name = 'EnemyProfileError'
  }
}

/** Where the profiles that ship with NouSR live. */
export const ENEMY_PROFILE_DIR = repoPath('data/enemies')

const validate = new Ajv2020({ allErrors: true }).compile(schema)

/** Loads a profile by id from a directory of `<id>.json` files. */
export function loadEnemyProfile(id: string, dir: string = ENEMY_PROFILE_DIR): EnemyProfile {
  if (!/^[a-z][a-z0-9-]*$/.test(id)) throw new EnemyProfileError([`"${id}" is not a valid profile id`])
  const path = resolve(dir, `${id}.json`)
  let json: unknown
  try {
    json = JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, ''))
  } catch (cause) {
    throw new EnemyProfileError([`cannot read enemy profile "${id}" at ${path}: ${(cause as Error).message}`])
  }
  const profile = parseEnemyProfile(json)
  if (profile.id !== id) {
    throw new EnemyProfileError([`${path} declares id "${profile.id}", expected "${id}"`])
  }
  return profile
}

/** Checks already-parsed JSON against the schema and the rules the schema cannot express. */
export function parseEnemyProfile(input: unknown): EnemyProfile {
  if (!validate(input)) {
    const lines = (validate.errors ?? []).map((e) => {
      const where = e.instancePath === '' ? '(top level)' : e.instancePath
      const extra = e.keyword === 'additionalProperties' ? ` ("${String(e.params.additionalProperty)}")` : ''
      return `${where}: ${e.message ?? e.keyword}${extra}`
    })
    throw new EnemyProfileError([...new Set(lines)])
  }
  const file = input as unknown as ProfileFile
  const problems: string[] = []

  const byId = new Map<string, EnemyAttack>()
  for (const a of file.attacks) {
    if (byId.has(a.id)) problems.push(`attack id "${a.id}" is used more than once`)
    if (a.target === 'blast' && a.adjacent_multiplier === undefined) {
      problems.push(`attack "${a.id}": a blast needs adjacent_multiplier`)
    }
    if (a.target !== 'blast' && a.adjacent_multiplier !== undefined) {
      problems.push(`attack "${a.id}": adjacent_multiplier only applies to a blast`)
    }
    if (a.target === 'bounce' && a.hits === undefined) problems.push(`attack "${a.id}": a bounce needs hits`)
    if (a.target !== 'bounce' && a.hits !== undefined) problems.push(`attack "${a.id}": hits only applies to a bounce`)
    byId.set(a.id, {
      id: a.id,
      target: a.target,
      multiplier: a.multiplier,
      adjacentMultiplier: a.adjacent_multiplier ?? 0,
      hits: a.hits ?? 1,
      energy: a.energy,
    })
  }

  const pattern: EnemyAttack[] = []
  file.pattern.forEach((attackId, i) => {
    const attack = byId.get(attackId)
    if (attack) pattern.push(attack)
    else problems.push(`pattern[${i}]: "${attackId}" is not one of this profile's attacks`)
  })

  if (problems.length > 0) throw new EnemyProfileError(problems)

  return {
    id: file.id,
    ...(file.name !== undefined && { name: file.name }),
    level: file.level,
    atk: file.atk,
    spd: file.spd,
    ...(file.hp !== undefined && { hp: file.hp }),
    toughness: file.toughness,
    controlRes: file.control_res ?? 0,
    res: file.res,
    attacks: [...byId.values()],
    pattern,
  }
}
