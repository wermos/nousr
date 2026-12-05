// Enemy-side mechanics that change how fast the player clears (2026-12-05), as the generic primitives of src/stage/interactions.ts.
// Hand-read STRUCTURE (like rotations.mjs: which primitive a monster's ability files implement, with the task-by-task reasoning in
// `why`), DATA numbers: every value is a reference ['SkillKey', index] to the monster's own MonsterSkillConfig parameters (after
// MonsterConfig.OverrideSkillParams), or a table value, resolved here per stage; so a harder or easier variant of the same template
// gets its own numbers. Dynamic-value names were matched to the configs' hashes with the game's 32-bit string hash
// (framework/endgame/data-report.md, "Enemy mechanics"). Keyed by MonsterTemplateID.
//
// An entry with `modelled: false` is decoded (or partly) but not run by the engine: it becomes a run warning with its text.
import { readFileSync } from 'node:fs'
import { EXTRA_DIR, readConfig } from './data.mjs'

const P = (key, index) => ({ param: [key, index] })

/** The game's 32-bit string hash (framework/endgame/data-report.md "Enemy mechanics"): names behind DynamicHashes. */
export function gameHash(s) {
  let h1 = 5381
  let h2 = 5381
  for (let i = 0; i < s.length; i += 2) {
    h1 = (Math.imul(h1, 33) ^ s.charCodeAt(i)) | 0
    if (i + 1 < s.length) h2 = (Math.imul(h2, 33) ^ s.charCodeAt(i + 1)) | 0
  }
  return (h1 + Math.imul(h2, 1566083941)) | 0
}

/** Every task object (with a `$type`) inside `node`, depth first. */
function* tasks(node) {
  if (Array.isArray(node)) { for (const x of node) yield* tasks(x); return }
  if (node === null || typeof node !== 'object') return
  if (typeof node.$type === 'string') yield node
  for (const v of Object.values(node)) yield* tasks(v)
}

/** An ability (AbilityList, by Name) or a global modifier (by name) of an ability file. */
function abilityPart(file, name) {
  const j = readConfig(file)
  if (j === undefined) throw new Error(`${file} is not fetched (.gamedata-stages)`)
  return j.AbilityList?.find((a) => a.Name === name) ?? j.GlobalModifiers?.[name]
}

/** The WeakList of the StackWeakness a modifier's callback (`event`) runs, lower case; undefined when there is none. */
function weakListOf(file, modifier, event) {
  const cb = abilityPart(file, modifier)?._CallbackList?.find((c) => c.Event === event)
  const stack = [...tasks(cb)].find((t) => t.$type.endsWith('.StackWeakness'))
  return Array.isArray(stack?.WeakList) ? stack.WeakList.map((w) => w.toLowerCase()) : undefined
}

/** BattleEventConfig rows by id (ExcelOutput, .gamedata-stages). */
let events
function battleEvent(id) {
  events ??= new Map(JSON.parse(readFileSync(`${EXTRA_DIR}/ExcelOutput/BattleEventConfig.json`, 'utf8').replace(/^﻿/, '')).map((e) => [e.BattleEventID, e]))
  return events.get(id)
}

/** The first task of type `kind` in an ability (by Name) of an ability file, depth first. */
function firstTask(file, ability, kind, test = () => true) {
  return [...tasks(abilityPart(file, ability))].find((t) => t.$type.endsWith(`.${kind}`) && test(t))
}

const fixedNum = (x) => (x && typeof x === 'object' && x.IsDynamic === false ? (typeof x.FixedValue === 'number' ? x.FixedValue : x.FixedValue?.Value) : undefined)
const GAME_ELEMENT = { Physical: 'physical', Fire: 'fire', Ice: 'ice', Thunder: 'lightning', Wind: 'wind', Quantum: 'quantum', Imaginary: 'imaginary' }

const FALLEN = 'Config/ConfigAbility/Monster/Monster_W5_Fallen_00_Ability.json'
const PAM_IF = 'Config/ConfigAbility/Monster/Monster_W5_Pam_00_Ability_IF.json'
const RANGER_IF = 'Config/ConfigAbility/Monster/Monster_W5_Ranger_00_Ability_IF.json'
const WITCH = 'Config/ConfigAbility/Monster/Monster_W5_Witch_00_Ability.json'
const SERPENT01 = 'Config/ConfigAbility/Monster/Monster_W4_Serpent_01_Ability.json'
const POLLUX_IF = 'Config/ConfigAbility/Monster/Monster_W4_Pollux_00_Ability_IF.json'
const POLLUXPART = 'Config/ConfigAbility/Monster/Monster_W4_PolluxPart_00_Ability.json'

/** Per MonsterTemplateID: the interactions, each with its source and reading. */
export const INTERACTIONS = {
  // Blood of the Fallen God: Yabuli (MoC 1036 node 2).
  5034010: [
    {
      kind: 'summon-timer',
      spd: { battleEventSpeed: 20041 },
      count: 2,
      acts_on_phase_change: true,
      covers: ['summon-timer:lysisgenesis'],
      source: `${FALLEN}: PassiveSkillInitiate CreateBattleEvent 20041 ("Lysisgenesis", BattleEventConfig BaseSpeed, HardLevel scaled); BattleEventAbility_Monster_W5_Fallen_00_Summon OnAdd SetActionDelay 0; _SummonMonster: 2 x SummonMonster (phase 1 and 2) while AllDarkTeam < 6; PassiveSkill_Insert SetActionDelay Monster_W5_Fallen_00_Summon_Self 0`,
      why: 'A battle event of its own acts at once and summons 2 Seed Germs per turn; it acts at once again on the phase change.',
    },
    {
      kind: 'summon-defeated',
      summons: 'all',
      hp_loss: P('PassiveSkill03', 3),
      source: `${WITCH}: Monster_W5_Witch_00_SpecialPassive OnBeforeDying -> LoseHPByRatio Monster_W5_Fallen_00_Self MaxHP x MDF_LoseHPRatio, ConsumeShield; MDF_LoseHPRatio = PassiveSkill03[3] (${FALLEN} _SummonMonster AddModifier)`,
      why: 'Game text: "When Frenzied Beast\'s Seed Germ is defeated, the HP of Blood of the Fallen God will decrease."',
    },
    ...[1, 2].map((phase) => {
      const k = phase === 1 ? 'PassiveSkill01' : 'PassiveSkill02'
      const idx = phase === 1
        ? { threshold: 1, floor: 6, shield: 2, reduction: 3, loss: 4, delay: undefined, spd: 9, base: 8, per: 7 }
        : { threshold: 0, floor: 6, shield: 1, reduction: 2, loss: 3, delay: 4, spd: 9, base: 8, per: 7 }
      return {
        kind: 'barrier',
        phase,
        threshold: P(k, idx.threshold),
        hp_floor: P(k, idx.floor),
        shield: P(k, idx.shield),
        reduction: P(k, idx.reduction),
        exempt: 'elation',
        covers: ['barrier:blood-brain'],
        break_hp_loss: P(k, idx.loss),
        break_delay: idx.delay === undefined ? 0 : P(k, idx.delay),
        timer: { spd: P(k, idx.spd), initial_gauge: { battleEventParam: [20062, 0] }, base: P(k, idx.base), per_charge: P(k, idx.per) },
        source: `${FALLEN}: ${phase === 1 ? 'Monster_W5_Fallen_00_Heal' : 'Monster_W5_Fallen_00_Phase2'} -> Monster_W5_Fallen_00_LockHP (MDF_LockHPValue = ${k}[${idx.threshold}]: OnHPChange at or below it inserts ${phase === 1 ? 'Skill05' : 'Skill07'} after the action; HardLockHP LockHP at ${k}[${idx.floor}]) -> Monster_W5_FallenPart_00_SpecialShield (SingleBlock = ${k}[${idx.shield}] x MaxHP; OnBeforeBeingHitAll not ElationDamage: Defender_AllDamageReduce ${k}[${idx.reduction}]; Monster_Common_WeakControl; OnDestroy LoseHPByRatio ${k}[${idx.loss}] x (1 - ChargeRatioSum) Floor 1${phase === 2 ? `, ModifyActionDelay ${k}[4]` : ''}); BattleEvent 20062 "Homeostatic Imbalance" (BaseSpeed + ${k}[9], first turn after ParamList[0] of a gauge; BrokenEffect removes ${k}[8] + ${k}[7] x (1 + an undecoded value, read as 0) x ChargeValue of the barrier, ChargeValue +1 per Seed Germ defeated)`,
        why: 'Game text "Blood-Brain Barrier": HP drops to a certain value -> barrier, Toughness cannot be reduced, DMG greatly reduced, Elation DMG far better at dispelling it; Homeostatic Imbalance deals DMG to it by Charge; when dispelled the unit takes a massive amount of DMG. Recording 21.56.14.24: the bar has a mark at 70%, the barrier came at 68% (phase 1) and 38% (phase 2, one action from 74%), and its end took phase 2 from 38% to 3% (35%).',
      }
    }),
    { kind: 'note', modelled: false, text: 'during the ceremony each attack on it advances every Seed Germ by PassiveSkill01[0] (8%); SPD +PassiveSkill02[5] while the second barrier stands (enemy turns only); the Seed Germs\' Corrosion / Phantom Illusion on allies', source: `${FALLEN}: Monster_W5_Fallen_00_Heal OnAfterBeingAttacked ModifyActionDelay -PassiveSkill01[0]; Skill07 SpeedUp` },
  ],
  // Ichor Memosprite: Judge of Oblivion (MoC 1036 node 3).
  4064010: [
    {
      kind: 'super-armor',
      dmg_reduction: P('PassiveSkillInitiate', 0),
      break_delay: P('PassiveSkillInitiate', 1),
      broken_dmg_taken: P('PassiveSkillInitiate', 2),
      break_self_damage: P('PassiveSkillInitiate', 3),
      covers: ['dmg-reduction-unbroken'],
      source: `${SERPENT01}: MMonster_W4_Serpent_01_Passive (MDF_AllDamageReduce / MDF_ActionDelay / MDF_AllDamageTypeTakenRatio / MDF_DamagePercentage = PassiveSkillInitiate[0..3]): _Sub StackProperty AllDamageReduce while not broken; OnBeingBreak ModifyActionDelay +MDF_ActionDelay, _Sub2 StackProperty AllDamageTypeTakenRatio and DamageByAttackProperty ByMaxHP x MDF_DamagePercentage on itself`,
      why: 'Game text "Expedite Verdict": reduces DMG received when not Weakness Broken; when broken its action is further delayed and it deals massive Imaginary DMG to itself; while broken it receives increased DMG.',
    },
    {
      kind: 'summon-defeated',
      summons: 'all',
      toughness: P('Skill02', 2),
      unless_broken: true,
      source: `${SERPENT01}: Skill02 adds MMonster_W4_Serpent_01_Summon_Deathrattle to its Pheasants; OnDeathrattle (summoner not Break) inserts Monster_W4_Serpent_01_SummonDeathrattle: DamageStance on itself Skill02[2] x the Pheasants defeated, TriggerCountDown; the phase change removes the modifier first`,
      why: 'Game text "Execution in Place": for every summon eliminated, reduces this unit\'s Toughness.',
    },
  ],
  // Guide of Withering and Decay (AS 3023 node 2), framework ledger rows 46-47. Its SkillP01 OnStart summons both Long Arms of Sorrow
  // (SummonID0 BeforeCaster, SummonID1 AfterCaster: MonsterConfig CustomValues), DefineHPSharedGroup MainTarget Caster SubTargets
  // CasterSummonedMinions, MCommon_Monster_AllDamageReduce = SkillP03[4], Monster_Common_WeakControl (Toughness Protection), BloodPool.
  4014036: [
    {
      kind: 'linked-summons',
      summons: { summonPlaces: [POLLUX_IF, 'Monster_W4_Pollux_00_IF_SkillP01'] },
      shared_hp: { hasTask: [POLLUX_IF, 'Monster_W4_Pollux_00_IF_SkillP01', 'DefineHPSharedGroup'] },
      covers: ['summon:the-long-arms-of-sorrow-401207604', 'summon:the-long-arms-of-sorrow-401207704'],
      source: `${POLLUX_IF}: Monster_W4_Pollux_00_IF_SkillP01 OnStart SummonMonster {SummonID0} BeforeCaster, SummonMonster {SummonID1} AfterCaster, DefineHPSharedGroup MainTarget=Caster SubTargets=CasterSummonedMinions; MMonster_W4_PolluxPart_00_IF_Status OnCreate LockHP (the Arms never die)`,
      why: 'Game text (SkillP05 "Brilliance-Devouring Abyss", the Arms\' "Death Blooms") and recording 2026.12.05 06.23.45.29: both Long Arms stand from the start and never die; hits on them take the Guide\'s HP (HP shared group).',
    },
    {
      kind: 'weakness-from-summons',
      own: { weakList: [POLLUX_IF, 'MMonster_W4_Pollux_00_IF_SkillP01_WeaknessControl', 'OnStack'] },
      lent: { SummonID0: [POLLUX_IF, 'MMonster_W4_Pollux_00_IF_SkillP01_Part01_Weakness'], SummonID1: [POLLUX_IF, 'MMonster_W4_Pollux_00_IF_SkillP01_Part02_Weakness'] },
      covers: ['weakness-from-summons'],
      source: `${POLLUX_IF}: MMonster_W4_Pollux_00_IF_SkillP01_WeaknessControl OnStack StackWeakness [] (no Weakness); OnListenBreak of the L / R Arm -> _Part01 / _Part02_Weakness (StackWeakness Attach) on the Guide and the other Arm; OnListenEndBreak removes it`,
      why: 'Game text SkillP05: "has no Weakness. When The Long Arms of Sorrow is in the Weakness Broken state, its initial Weakness will be added to all other enemy targets until it recovers from the Weakness Broken state."',
    },
    {
      kind: 'charge-state',
      dmg_reduction: P('SkillP03', 4),
      toughness_protection: { addsModifier: [POLLUX_IF, 'Monster_W4_Pollux_00_IF_SkillP01', 'Monster_Common_WeakControl'] },
      fill: P('SkillP02', 2),
      counter: P('SkillP03', 0),
      empty_hp_loss: P('SkillP03', 3),
      action_delay: P('Skill05', 2),
      enter_attack: 'skill05',
      covers: ['state:fragrance-of-death'],
      source: `${POLLUX_IF}: SkillP01 (AllDamageReduce SkillP03[4], WeakControl, BloodPool); MMonster_W4_Pollux_00_IF_Status OnListenHPChange (TeamLight, HP change < 0, not Strengthen / BreakMark / broken): _EnergyValue += HP lost / Max HP x SkillP02[2] (max 1) -> at 1, after the turn / skill: Skill05 (Fragrance of Death; SetActionDelay Skill05[2]); MMonster_W4_Pollux_00_IF_Strengthen OnCreate removes AllDamageReduce + WeakControl, _Strengthen_Shield = SkillP03[0] x MaxHP lowered by the DMG of every hit on the Guide or its summons; at 0 or on a break: _Strengthen_BreakMark (DamageStance = current Toughness, TriggerCountDown, at the attack's end) + Stun_Insert LoseHPByRatio SkillP03[3]; Status OnBeingBreak while BloodPool removes both protections; _Strengthen_Break OnDestroy (break ends): BloodPool again (gauge from 0); PassiveSkill_Insert (phase change) adds AllDamageReduce + WeakControl again`,
      why: 'Game text SkillP02 "Inky Fog of a Near-Death Dream": decreases DMG received and Toughness Protection; allies losing HP fill "Desperate Bubble"; full: "Fragrance of Death" removes both; when it is dispelled the unit takes DMG and is Weakness Broken. Recording 06.23.45.29: gauge full ~97 AV, FoD to 320 AV, HP 51 -> 34% at once, Weakness Broken.',
    },
    {
      kind: 'retaliation',
      on: 'linked-summons',
      while: 'charging',
      damage: P('SkillP04', 0),
      source: `${POLLUX_IF}: MMonster_W4_PolluxPart_00_IF_Reflex (MDF_ReflexDamageValue = SkillP04[0]) on CasterSummonedMinions: OnAfterBeingAttacked DamageByAttackProperty DamageValue {MDF_ReflexDamageValue} ByBaseDamage on the attacker; added by PassiveSkill_Insert / SkillP01_Insert01 / _Strengthen_Break OnDestroy (charging), removed by Skill05 (Fragrance of Death)`,
      why: 'Game text SkillP04 "Flesh-Corroding Retaliation": the Long Arms of Sorrow gain "Corrosive Retaliation".',
    },
    {
      kind: 'negative-hp',
      turns: P('SkillP01', 0),
      dmg_down: P('SkillP01', 1),
      break_down: P('SkillP01', 2),
      source: `${POLLUX_IF}: MMonster_W4_Pollux_00_IF_SkillP01_NegativeBlood_Controller (MDF_NegativeBlood_Target_DeathCountDown / _FatigueRatio / _StanceBreakDownRatio = SkillP01[0..2]) -> _NegativeBlood_Target on AllLightTeam: _LockHP EnableNegativeHP; _Display while NegativeHP != 0 (STAT_Fatigue): OnPhase1 countdown 0 -> DamageValue {NegativeHP} (fatal), else countdown -1`,
      why: 'Game text SkillP01 "Dying Struggle": all targets are "Overloadable"; targets in "Death Rattle" deal greatly reduced DMG and have greatly reduced Weakness Break Efficiency; after a certain number of turns in it they receive fatal damage. Recording 06.23.45.29 shows the "HP Overload" banner.',
    },
    { kind: 'note', modelled: false, text: 'not run: Skill06 being fatal to allies in it, the heal of allies while the FoD counter drops (share x SkillP03[1]) and on an Arm break in FoD (SkillP01 of the Arm), Skill04 (restore a broken Arm) as its extra action in FoD, Skill02 of the Arms (blast + 8% Max HP Atrophy) in FoD, the Skill06 step of its second life in FoD (AIFlag 3), +SPD in FoD (Skill05[0] per turn)', source: `${POLLUX_IF}: _SkillP01_NegativeBlood_*, _Strengthen_Shield HealHP, Monster_W4_Pollux_00_Strengthen_SpeedAdded, Monster_W4_Pollux_00_IF_AI Phase2_Strengthen` },
  ],
  // The Long Arms of Sorrow (L: template 4012076, R: 4012077), summoned by the Guide. Their configs' DynamicValues name the values the
  // Guide's ability file reads from them (Config/ConfigCharacter/Monster/Monster_W4_PolluxPart_0{0,1}_Config_IF.json, fetched 2026-12-05):
  // #-451571518 = SkillP01[0], #175956013 = SkillP01[1], #-1443370927 = SkillEX01[0], #1832842276 = SkillEX01[1].
  ...Object.fromEntries([4012076, 4012077].map((t) => [t, [
    {
      kind: 'part-broken',
      toughness: P('SkillP01', 0),
      hp_loss: P('SkillP01', 1),
      source: `${POLLUX_IF}: MMonster_W4_PolluxPart_00_IF_Reflex / _Link OnBeingBreak (not while MinionsSuperArmorBreak) -> TurnInsertAbility Monster_W4_PolluxPart_00_IF_SkillP01_Insert01 / 02_Phase02: WeakControl lifted, DamageStance on CasterSummoner #-451571518 (SkillP01[0]), LoseHPByRatio #175956013 (SkillP01[1]) Floor 1 (Monster_W4_PolluxPart_0${t === 4012076 ? 0 : 1}_Config_IF DynamicValues)`,
      why: 'Game text "Death Blooms": "When Breaking The Long Arms of Sorrow, reduces Guide of Withering and Decay\'s Toughness and HP."',
    },
    {
      kind: 'super-armor',
      dmg_reduction: P('SkillEX01', 0),
      break_delay: 0,
      broken_dmg_taken: P('SkillEX01', 1),
      break_self_damage: 0,
      follows_summoner: true,
      source: `${POLLUX_IF}: Monster_W4_PolluxPart_00_IF(_L)_PassiveSkill_Initiate MMonster_W4_PolluxPart_00_IF_MinionsSuperArmorController (MDF_MinionsSuperArmor_AllDamageReduce #-1443370927 = SkillEX01[0], _AllDamageTypeTakenRatio #1832842276 = SkillEX01[1]): MinionsSuperArmor StackProperty AllDamageReduce; OnListenBreak of the Guide (NegativeBlood_Controller): MinionsSuperArmorBreak (DamageStance current Toughness, AllDamageTypeTakenRatio) until the Guide's OnListenEndBreak (ExitBreakState)`,
      why: 'In-game boss trait (recording 06.23.45.29, 0:01): "Boss Mirage and its summons take 50% less DMG. After its Weakness is broken ... the DMG it receives increases by 100%."',
    },
  ]])),
  // The Long-Suffering Conductor (AS 3022/3023 node 1), framework ledger row 49. Its summons are its SummonIDList in order: the battle
  // event's _SummonID01.._04 (Blazeweaver CurrentRanger 1, Cinderborne 3, Azurewing 0, Dawnlance 2).
  5014024: [
    {
      kind: 'phase-summons',
      phases: [
        { phase: 1, summons: [{ key: { summon: 0 }, delay: P('PassiveSkill03', 2) }, { key: { summon: 1 }, delay: P('PassiveSkill03', 4) }] },
        {
          phase: 2,
          summons: [
            { key: { summon: 0 }, delay: P('PassiveSkill03', 2) }, { key: { summon: 1 }, delay: P('PassiveSkill03', 3) },
            { key: { summon: 2 }, delay: P('PassiveSkill03', 4) }, { key: { summon: 3 }, delay: P('PassiveSkill03', 5) },
          ],
        },
      ],
      replace: true,
      enter_state: true,
      covers: ['summon:daybreak-squadron-blazeweaver-5013052', 'summon:daybreak-squadron-cinderborne-5013072', 'summon:daybreak-squadron-azurewing-5013042', 'summon:daybreak-squadron-dawnlance-5013062'],
      source: `${PAM_IF}: Monster_W5_Pam_00_PassiveSkill02_Phase01_IF OnStart CreateBattleEvent 20057 (_SummonID01..04, PassiveSkill03_P3..P6_DelayRatio = PassiveSkill03[2..5]) + Modifier_BattleEventAbility_SummonMonster_IF (OnStack: TurnInsertAbility at once) -> BattleEventAbility_W5_Pam_SummonMonster_IF: SummonMonster _SummonID01 (DelayRatio P3) and _SummonID02 (P5) while AllDarkTeam < 4, then TurnInsertAbility Monster_W5_Ranger_00_Skill03_Insert_Phase01_IF on the CurrentRanger 1 member (Daybreak Will on the whole squad, ${RANGER_IF} Skill03_Insert_Phase03_IF); Monster_W5_Pam_PassiveSkill_PhaseChange_Insert_IF: ForceKill + SetDieImmediately of every W5_Ranger_IF, then CreateBattleEvent 20057 + Modifier_BattleEventAbility_SummonMonster_Phase02_IF -> BattleEventAbility_W5_Pam_SummonMonster_Phase02_IF: _SummonID01 (P3), _02 (P4), _03 (P5), _04 (P6), the same insert`,
      why: 'Talent "Scrubber\'s Mutiny": "At the start of each phase, the Venue Protocol Enforcer summons reinforcements"; trait "Peak Friendship": "When Daybreak Squadron is summoned, it immediately uses Daybreak Will to enter the Daybreak Forcefield state."',
    },
    {
      kind: 'immunity-from-summons',
      toughness_protection: true,
      covers: ['immunity:daybreak-forcefield'],
      source: `${RANGER_IF}: Skill03_Phase02_IF / Skill03_Insert_Phase03_IF add MMonster_W5_Ranger_00_Resistance_<Type>_IF_ForPam to the Pam_MainBoss (by CurrentRanger: 0 Quantum, 1 Fire, 2 Imaginary, 3 Physical): OnBeforeBeingHitAll of that Type ModifyDamageData ConstFinalDamage 0; OnStack (not broken) MMonster_W5_Ranger_00_Protect_Weakness_IF_ForPam (MuteBreak, StackWeakness Protected all Types; off while broken, back OnEndBreak); removed by the member's MMonster_W5_Ranger_00_Shield_IF OnDestroy, its DeathRattle, or its death (RemoveWhenCasterDead)`,
      why: 'Trait "Peak Friendship" / talent "Innovative Bleach": "While Daybreak Squadron is in the Daybreak Forcefield state, the Boss Mirage gains a Damage Immunity effect of the same Type as that Daybreak Squadron member, and gains the Weakness Protected effect."',
    },
    { kind: 'note', modelled: false, covers: ['ally-summon:alloy-pommy'], text: 'Alloy Pommy (an ally battle event, 20058, created with each squadron summon): 1 Charge per Punchline an ally gains, at PassiveSkill01[0] (80) it uses an Enhanced Basic ATK that removes 1 Lasting Antibac stack and reduces the Conductor\'s Toughness through Weakness Protected; it gets an extra turn when an ally defeats a Daybreak Squadron member', source: `${PAM_IF}: BattleEventAbility_W5_Pam_SummonMonster_IF CreateBattleEvent 20058 (ModifyActionDelay PassiveSkill03_P5); Config/ConfigAbility/Monster/Monster_W5_PamPart_00_Ability.json; ${RANGER_IF} MMonster_W5_Ranger_00_DeathRattle_IF (killer TeamLight -> MAvatar_W5_PamPart_ExtraAction_Mark)` },
    { kind: 'note', modelled: false, covers: ['state:steam-wash-lasting-antibac'], text: 'Steam Wash (Skill03, used again when its second HP bar starts): DMG dealt +Skill03[0] (30%), "Lasting Antibac" Modifier_Monster_W5_Pam_00_DefenceUp of Skill03[1] (2) layers x Skill03[2] (44%) on its first HP bar, Skill03[4] (4) x Skill03[5] (22%) on its second; only the Alloy Pommy removes layers; at 0 it ends and the Conductor takes massive DMG', source: `${PAM_IF}: Monster_W5_Pam_00_Skill03_Phase02_IF (Modifier_Monster_W5_Pam_00_Rage MDF_PropertyValue Skill03[0], _DefenceUp MaxLayer / MDF_PropertyValue per HP bar); Monster_W5_Pam_00_Ability.json Modifier_Monster_W5_Pam_00_DefenceUp` },
  ],
  // Daybreak Squadron: Blazeweaver 5013052, Cinderborne 5013072, Azurewing 5013042, Dawnlance 5013062 (summoned by the Conductor).
  ...Object.fromEntries([5013052, 5013072, 5013042, 5013062].map((t) => [t, [
    {
      kind: 'tally-state',
      immune: { switchCaseDamageType: [RANGER_IF, 'MMonster_W5_Ranger_00_Shield_IF', 'OnBeforeBeingHitAll', 'CurrentRanger'] },
      toughness_protection: { protectsAll: [RANGER_IF, 'MMonster_W5_Ranger_00_Shield_IF', 'OnStack'] },
      dmg_reduction: { if: { trait: 'MMonster_W5_Pam_00_IF_SkillEX04' }, then: { summonerParam: ['SkillEX04', 0] }, else: 0 },
      count: { if: { trait: 'MMonster_W5_Pam_00_IF_SkillEX03' }, then: P('Skill03', 3), else: P('Skill03', 0) },
      per_attack: P('Skill03', 1),
      per_elation_attack: P('Skill03', 2),
      entered_by: 'skill03',
      enter_scope: { if: { customValue: ['CurrentRanger', 1] }, then: 'all', else: 'self' },
      exit_hp_loss: P('Skill05', 3),
      exit_action_gauge: { setActionDelay: [RANGER_IF, 'Monster_W5_Ranger_00_Skill05_Insert_Phase02_IF'] },
      debuff_turns: P('Skill05', 2),
      debuff_dmg_taken: P('Skill05', 0),
      debuff_res_down: P('Skill05', 1),
      state_pattern: { aiWalkFrom: { setsDynamic: [RANGER_IF, 'Monster_W5_Ranger_00_Skill03_Insert_Phase03_IF', 'AIFlag'] } },
      exit_rotation: { aiWalkFrom: { setsDynamic: [RANGER_IF, 'Monster_W5_Ranger_00_Skill05_Insert_Phase02_IF', 'AIFlag'] }, until: 'skill03' },
      covers: ['state:daybreak-forcefield'],
      source: `${RANGER_IF}: MMonster_W5_Ranger_00_Shield_IF (Daybreak Forcefield; flags MuteBreak, Endurance, MechanicShield): OnStack StackWeakness Protected AllType; OnBeforeBeingHitAll SwitchCaseByDynamicValue CurrentRanger -> own Type ConstFinalDamage 0, else AllDamageReduce while MMonster_W5_Ranger_00_AllDamageReduce_IF (Indestructible); OnBeforeBeingHit marks "attacked", OnAfterBeingAttackedEnd: CurrentChargeValue += MDF_HitCharge (Skill03[1]) or MDF_HitCharge_ElationDamage (Skill03[2]) when the attack had ElationDamage; at MaxChargeValue (Skill03[3] with MMonster_W5_Pam_00_IF_SkillEX03_Mark, else Skill03[0]) TurnInsertAbility Skill05_Insert_Phase01_IF (MonsterChangeState). Skill05_Insert_Phase02_IF (Daybreak Dispersal): RemoveModifier Shield, MMonster_W5_Ranger_00_Debuff_<Type>_IF LifeTime Skill05[2] (AllDamageTypeTakenRatio Skill05[0], <Type>ResistanceDelta -Skill05[1]; removed when the Shield comes back), LoseHPByRatio MaxHP x Skill05[3] Floor 1, SetActionDelay 1, AIFlag 1. Skill03_Phase01_IF: CurrentRanger 1 with teammates -> Skill03_Phase01_IF_CoopTrigger + Phase03 (Forcefield on every squad member not in it, not broken or controlled), else Phase02 (itself); Config/ConfigAI/Monster_W5_Ranger_00_AI_IF.json (AIFlag 5: Skill04 every turn; 1 -> Skill01, Skill02, Skill02, Skill03)`,
      why: 'Skill03 "Daybreak Will": "immune to DMG of its own Type ... its Toughness cannot be reduced ... uses Daybreak Dispersal after being attacked a certain number of times. If an attack deals Elation DMG, that attack instead increases the tally by 2."; Skill05 "Daybreak Dispersal"; traits "Mountainous Poise" (more attacks needed) and "Indestructible" (DMG taken greatly reduced in the Forcefield).',
    },
  ]])),
}

/**
 * The interactions of one stage enemy, resolved: `skills` (enemySkills), `summons` (its summons' stage keys), `ratios` (the stage's
 * scaling, for a HardLevel battle event's SPD). Returns { interactions, covers } or undefined.
 */
export function resolveInteractions({
  templateId, skills, summons, summonIds, customValues, weaknessesOf, ratios, traits, summonerSkills, configCustomValues, aiWalk, damageTypes,
}) {
  const table = INTERACTIONS[templateId]
  if (!table) return undefined
  const problems = []
  /** A condition of an `{ if, then, else }` value: an active HardLevel trait marker (its own or its summoner's), or a custom value. */
  const holds = (c, what) => {
    if (c?.trait !== undefined) return traits?.has(c.trait) === true
    if (Array.isArray(c?.customValue)) {
      const [k, want] = c.customValue
      return (customValues?.[k] ?? configCustomValues?.[k] ?? 0) === want
    }
    problems.push(`${what}: unknown condition ${JSON.stringify(c)}`)
    return false
  }
  const value = (x, what) => {
    if (typeof x === 'number' || typeof x === 'string' || typeof x === 'boolean') return x
    if (x?.if !== undefined) return value(holds(x.if, what) ? x.then : x.else, what)
    if (x?.summon !== undefined) {
      const key = summons?.[x.summon]
      if (key === undefined) problems.push(`${what}: it has no summon #${x.summon}`)
      return key
    }
    if (x?.summonerParam) {
      const [key, i] = x.summonerParam
      const val = summonerSkills?.find((k) => !k.missing && k.key === key)?.params?.[i]
      if (typeof val !== 'number') problems.push(`${what}: summoner's ${key}[${i}] not found`)
      return val
    }
    if (x?.switchCaseDamageType) {
      // The Type a SwitchCaseByDynamicValue on a custom value picks for this monster (its MonsterConfig value, else its config's).
      const [file, modifier, event, key] = x.switchCaseDamageType
      const cb = abilityPart(file, modifier)?._CallbackList?.find((c) => c.Event === event)
      const sw = [...tasks(cb)].find((t) => t.$type.endsWith('.SwitchCaseByDynamicValue'))
      const mine = customValues?.[key] ?? configCustomValues?.[key] ?? 0
      const hit = sw?.CaseTaskList?.find((c) => fixedNum(c.Case) === mine)
      const type = [...tasks(hit?.TaskList ?? [])].find((t) => t.$type.endsWith('.ByIsDamageType'))?.DamageTypeList?.[0]
      const el = GAME_ELEMENT[type]
      if (el === undefined) problems.push(`${what}: no damage Type for ${key} = ${mine} in ${modifier} ${event}`)
      else if (damageTypes !== undefined && !damageTypes.includes(el)) problems.push(`${what}: ${key} = ${mine} picks ${el}, but its attacks deal ${damageTypes.join(' / ')}`)
      return el === undefined ? [] : [el]
    }
    if (x?.protectsAll) {
      const [file, modifier, event] = x.protectsAll
      const cb = abilityPart(file, modifier)?._CallbackList?.find((c) => c.Event === event)
      const st = [...tasks(cb)].find((t) => t.$type.endsWith('.StackWeakness') && t.OPType === 'Protected')
      const list = st?.WeakList ?? []
      return list.includes('AllType') || Object.keys(GAME_ELEMENT).every((e) => list.includes(e))
    }
    if (x?.setActionDelay) {
      const [file, ability] = x.setActionDelay
      const t = firstTask(file, ability, 'SetActionDelay', (s) => s.TargetType?.Alias === 'Caster' || s.TargetType === undefined)
      const n = fixedNum(t?.NormalizedValue)
      if (typeof n !== 'number') problems.push(`${what}: no fixed SetActionDelay in ${ability}`)
      return n
    }
    if (x?.setsDynamic) {
      const [file, ability, key] = x.setsDynamic
      const t = firstTask(file, ability, 'SetDynamicValue', (s) => (s.DynamicKey?.Value ?? s.DynamicKey) === key)
      const n = fixedNum(t?.Value)
      if (typeof n !== 'number') problems.push(`${what}: ${ability} sets no fixed ${key}`)
      return n
    }
    if (x?.aiWalkFrom !== undefined) {
      // Its AI walked from a flag value: the turns up to and including `until` (once), or its repeating pattern.
      const start = value(x.aiWalkFrom, what)
      const w = aiWalk?.(start)
      if (w === undefined) {
        problems.push(`${what}: its AI cannot be walked from ${start}`)
        return []
      }
      const all = [...w.opening, ...w.pattern]
      if (x.until === undefined) return w.pattern
      const i = all.indexOf(x.until)
      if (i < 0) problems.push(`${what}: the AI walk from ${start} never uses ${x.until}`)
      return all.slice(0, i + 1)
    }
    if (x?.param) {
      const [key, i] = x.param
      const s = skills.find((k) => !k.missing && k.key === key)
      const val = s?.params?.[i]
      if (typeof val !== 'number') problems.push(`${what}: ${key}[${i}] not found`)
      return val
    }
    if (x?.battleEventSpeed !== undefined) {
      const ev = battleEvent(x.battleEventSpeed)
      const base = ev?.OverrideProperty?.find((p) => p.PropertyType === 'BaseSpeed')?.Value?.Value
      if (typeof base !== 'number') problems.push(`${what}: BattleEventConfig ${x.battleEventSpeed} BaseSpeed not found`)
      return ev?.HardLevel === true ? base * (ratios?.hardLevel?.spd ?? 1) : base
    }
    if (x?.battleEventParam) {
      const [id, i] = x.battleEventParam
      const p = battleEvent(id)?.ParamList?.[i]?.Value
      if (typeof p !== 'number') problems.push(`${what}: BattleEventConfig ${id} ParamList[${i}] not found`)
      return p
    }
    if (x?.summonPlaces) {
      // SummonMonster tasks of the ability, in order: MonsterID = a dynamic hash of a CustomValues name (SummonID0, ...), LocationType.
      const [file, ability] = x.summonPlaces
      const named = new Map(Object.keys(customValues ?? {}).map((k) => [gameHash(k), k]))
      const out = []
      for (const t of tasks(abilityPart(file, ability))) {
        if (!t.$type.endsWith('.SummonMonster')) continue
        for (const m of t.SummonMonsterDataList ?? []) {
          const name = named.get(m.MonsterID?.PostfixExpr?.DynamicHashes?.[0])
          const monsterId = name === undefined ? m.MonsterID?.Value : customValues[name]
          const i = (summonIds ?? []).indexOf(monsterId)
          const place = m.LocationType === 'BeforeCaster' ? 'before' : m.LocationType === 'AfterCaster' ? 'after' : undefined
          if (i < 0 || place === undefined) problems.push(`${what}: summon ${name ?? monsterId} (${m.LocationType}) is not one of its summons placed before / after it`)
          else out.push({ key: summons[i], place })
        }
      }
      if (out.length === 0) problems.push(`${what}: no SummonMonster in ${ability}`)
      return out
    }
    if (x?.hasTask) {
      const [file, ability, type] = x.hasTask
      return [...tasks(abilityPart(file, ability))].some((t) => t.$type.endsWith(`.${type}`))
    }
    if (x?.addsModifier) {
      const [file, ability, modifier] = x.addsModifier
      return [...tasks(abilityPart(file, ability))].some((t) => t.$type.endsWith('.AddModifier') && t.ModifierName?.Value === modifier)
    }
    if (x?.weakList) {
      const [file, modifier, event] = x.weakList
      const list = weakListOf(file, modifier, event)
      if (list === undefined) problems.push(`${what}: no StackWeakness in ${modifier} ${event}`)
      return list ?? []
    }
    if (Array.isArray(x)) return x.map((y, i) => value(y, `${what}[${i}]`))
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, value(v, `${what}.${k}`)]))
    return x
  }
  const out = []
  const covers = []
  for (const entry of table) {
    const { why, covers: c, ...rest } = entry
    covers.push(...(c ?? []))
    const { lent, ...kept } = rest
    const resolved = value(kept, entry.kind)
    if (resolved.summons === 'all') resolved.summons = summons ?? []
    // Check: the Weakness each summon lends (its modifier's WeakList) is that summon's own listed Weakness (what the engine lends).
    for (const [name, [file, modifier]] of Object.entries(lent ?? {})) {
      const listed = (weaknessesOf?.(customValues?.[name]) ?? []).slice().sort()
      const lends = (weakListOf(file, modifier, 'OnStack') ?? []).slice().sort()
      if (lends.join() !== listed.join()) problems.push(`${entry.kind}: ${name} lends [${lends}] (${modifier}) but its listed Weakness is [${listed}]`)
    }
    if (resolved.kind === 'note') { out.push(resolved); continue }
    if (why) resolved.text = why
    out.push(resolved)
  }
  if (problems.length) throw new Error(`interactions of template ${templateId}: ${problems.join('; ')}`)
  return { interactions: out, covers }
}
