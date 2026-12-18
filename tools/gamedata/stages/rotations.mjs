// Turn patterns read by hand from the monsters' AI files (Config/ConfigAI, see ai-outline.mjs / dump.mjs) and
// skill text. Keyed by MonsterID. Everything not listed here gets the automatic walk of its AI (ai-rotation.mjs),
// marked confidence "auto".
//
// confidence:
//   decoded   the AI file is a plain state machine and the pattern is read straight from it. The starting state
//             is assumed to be the first one (AIFlag 1), which the AI file does not set itself.
//   inferred  read from the AI file, but parts depend on modifiers set by ability files we did not decode (lock-ons,
//             extra actions, counters); those parts follow the skill text and are named in `notes`.
//   partial   the pattern below is a usable approximation; the real behaviour has state the sim cannot see yet.
//
// Attack ids are the skills' SkillTriggerKey in lower case (Skill01 -> skill01).
// `targets` overrides a skill's targeting where the skill tag does not say it (sweep, lock-on, distribute).
// `extra_actions` {skill: [skills]}: after using `skill` the enemy immediately acts again with these (same turn).
// `conditional` {skill: {else, when}}: the AI uses `else` instead of `skill` when the condition fails.
// `extra_turns` {skill: n}: after `skill` the enemy takes n more actions at once, each the next of its order (merged over what
//   extra-actions.mjs decodes from the ability files). `lock_on` {skill: {count, attack, last, spd_pct}}: using `skill` locks on;
//   its next `count` actions are `attack` (the last one `last`), SPD +`spd_pct` meanwhile; a break or phase change ends it.
// `shield_toughness` {skill: n}: that attack on a shielded ally costs the enemy n Toughness instead: its own reduction (layers cross
//   with carry-over, its own Break DMG per layer: `own_break`), not below 1 on the last layer (framework ledger 89, TL3).
// `shared_state` {key: {name, entered_by, ends_on_break, assist?: {attack, multiplier, max, energy_ratio}}}: a state its kind shares
//   (src/battle/enemies.ts `SharedState`), read by branch steps "holds=<key>?a:b".
// Pattern ids may be OneMore chains "a+b" and branch steps "first?a:b" / "field<N?a:b" (`!` after the branch that keeps the step:
//   ai-rotation.mjs, src/stage/stage.ts). `walk_check: true`: build-stages.mjs checks the pattern (and each phase's) against the AI walk
//   with branch steps, so a hand rotation that only writes out the walk cannot drift from the data.
// `one_more_per_turn` {extra, source}: a OneMorePerTurn holder whose passive extra-actions.mjs cannot read (outside the fetched files);
//   the decoded one wins. `per_turn`: an extra action every turn after its own. `chains: 'ai-one-more'` (local fork 2026-12-18, job
//   as-n3-calib): the "a+b" chains are the AI's own OneMore links (a decision that adds OneMore), not the holder's per-turn extra action,
//   so a decoded OneMorePerTurn is kept on top (by default a hand rotation with chains gets none: the Giver's chains ARE its per-turn
//   action); the engine merges a chain begun while holding the per-turn OneMore with it (src/battle/enemies.ts takeTurnActions).
//   Values here and in `attack_overrides` may be P(key, i): a skill parameter of
//   the monster, resolved by the generator (build-stages.mjs), so every number stays a data value.
// `ally_imprison` {chance, delay, effect_hit_rate: 'level', rolls?} in `attack_overrides`: each hit may Imprison the ally it lands on
//   (the game's AddModifier MCommon_Confine with a Chance; `rolls` chances per engine hit when the game splits one hit into several);
//   'level' is the monster's HardLevelGroup StatusProbability (build-stages.mjs). Drawn only in the Monte Carlo option (DESIGN.md).

const P = (key, i) => ({ param: [key, i] })

/** Joy Ascendant's family: Jubilation's 4 random hits (counted DamageByAttackProperty tasks) and Euphoric Spiral's AoE (decode-n3.md 1d). */
const JOY_ATTACKS = {
  skill02: { hits: 4, note: 'Jubilation: 4 hits of Skill02[0] x ATK on random allies (Skill02_Phase03: FirstHit, 2 x DamageWithRandomEffect, a last hit).' },
  skill04: { target: 'aoe', multiplier: P('Skill04', 0), kind: undefined, note: 'Euphoric Spiral: Skill04[0] x ATK on every ally (Skill04_Phase02).' },
}

export const ROTATIONS = {
  // ---------------- MoC 1036 floor 12, node 3 (Starward) ----------------
  4063010: {
    // Ichor Memosprite: Winged Serpent
    confidence: 'decoded',
    // The two Charging steps are branch steps (walk_check: the same as ai-rotation.mjs walks with branchSteps).
    pattern: ['skill02', 'first?skill01!:skill03', 'skill04', 'skill01', 'first?skill02!:skill03', 'skill04'],
    walk_check: true,
    notes:
      'Monster_W4_Serpent_00_AI: AIFlag 1 Skill02 (Spew) -> 2 Skill03 (Menacing Warning, Charging + Whirl) -> 3 Skill04 (Vortex) -> 4 Skill01 (Whip) -> 5 Skill03 -> 6 Skill04 -> 1. In the two Charging steps, if it holds "OneMore" (the first action of its turn) it uses Skill01 / Skill02 instead and stays on that step (branch steps "first?a!:b"); as the extra action of a turn it charges. Counter (modelled since 2026-12-07: interactions.mjs stack-counter): Corkscrew Charge (talent) - while Whirl > 0, each enemy attack that hits it triggers Torque Counter (skill05, AoE 150% + Corrosion) and removes 1 Whirl, at most once per acting unit\'s turn; Whirl 0 dispels the Charging, so Vortex does not happen. Menacing Warning\'s param 5 is read as the Whirl stacks (inferred). Vortex params [3.5, 0.5, 0.2, 0.5, 2]: 350% base; the per-Whirl bonus and Corrosion conversion constants are not decoded.',
    mechanics: ['counter:skill05-while-whirl', 'charge-cancel:whirl-stacks-5', 'corrosion-hp-conversion'],
  },
  2013020: {
    // Aurumaton Spectral Envoy
    confidence: 'decoded',
    pattern: ['skill01', 'skill02', 'skill02', 'skill03'],
    notes:
      'Monster_W2_Valkyrie02_00_AI: counter 1 Skill01 (Adjudicate) -> 2 Skill02 (Subdue) -> 3 Skill02 -> 4 Skill03 (Revert Yin and Yang, AoE) -> 1. Priority override: when an ally has Strong Reverberation (Subdue/Revert inflict Reverberation; the next hit on that ally turns it into Strong Reverberation = cannot act), its next action is Heaven\'s Fall (skill04, 400% +extra) on that ally, or skill06 if the ally lost the state. Reverberation params: Subdue [3.6, 0.7, 2], Revert [3, 0.35, 2] (base chance 70% / 35%, 2 turns: decoded 2026-12-13, attack_overrides). Strong Reverberation and the lock (Soul Warrant, SkillP01 passive: strong_reverberation_lock) are modelled in the Monte Carlo option (--random-draw ally-cc).',
    // Reverberation / Strong Reverberation (job pf-cc, 2026-12-13; MCommon_Unstable / MCommon_Shake in Monster_W2_Valkyrie01_00_Ability.json):
    // Skill02_Phase02 / Skill03_Phase02 after the damage AddModifier MCommon_Unstable (Chance Skill0N[1], LifeTime Skill0N[2],
    // MDF_Shake_ActionDelayRatio 0.7 written in the ability) on a target holding neither; Skill03 picks 2 random allies holding
    // neither when >= 3 do, else 1 (Retarget ByRandom). Skill04_Phase02: 4 x 25% of Skill04[0] + Skill04[1], then RemoveModifier
    // MCommon_Shake on it. Soul Warrant lock (MMonster_W2_Valkyrie02_00_RemoveOneMore, its AI's UseSkill04): Skill04 on the locked
    // ally if it still holds Strong Reverberation, else Skill06.
    attack_overrides: {
      skill02: { ally_reverberation: { chance: P('Skill02', 1), turns: P('Skill02', 2), delay: 0.7, effect_hit_rate: 'level' } },
      skill03: { ally_reverberation: { chance: P('Skill03', 1), turns: P('Skill03', 2), delay: 0.7, effect_hit_rate: 'level', pick: { random: 2, min_eligible: 3, fallback: 1 } } },
      skill04: { multiplier: { sum: [P('Skill04', 0), P('Skill04', 1)] }, dispels_strong_reverberation: true, note: 'Heaven\'s Fall on a Strongly Reverberating ally: 4 x 25% of Skill04[0] plus the extra hit Skill04[1]; then its Strong Reverberation is dispelled (the delay stays)' },
    },
    strong_reverberation_lock: { held: 'skill04', else: 'skill06' },
  },
  201302012: {
    // Aurumaton Spectral Envoy, Pure Fiction variant: Monster_Common_SequenceThree_AI uses only its AISkillSequence (Skill01), so it never
    // inflicts Reverberation and never uses Heaven's Fall. Its passive still adds MMonster_W2_Valkyrie02_00_RemoveOneMore: when an ally gets
    // Strong Reverberation (from the Furiae Warrior) it locks on (Skill04_Insert removes OneMorePerTurn; OnPhase2 removes it again while the
    // lock lasts) and only a Weakness Break ends the lock (job pf-cc, read from the data; IN-GAME CHECK RV-PF).
    extend: true,
    notes: 'Soul Warrant (SkillP01 passive): Strong Reverberation lock without Heaven\'s Fall (sequence AI): while locked, no extra action per turn; a Weakness Break ends it.',
    strong_reverberation_lock: {},
  },
  4012010: {
    // Furiae Warrior (job pf-cc): Skill01_Phase02 after the damage, while it holds War Armor (MMonster_Heaven_StoneShield Layer >= 1):
    // AddModifier MCommon_Unstable on the target holding neither Reverberation nor Strong Reverberation, Chance Skill01[1], LifeTime
    // Skill01[2], MDF_Shake_ActionDelayRatio Skill01[3] (Monster_W4_Strongman_00_Config.json). At 0 layers it puts
    // MCommon_Unstable_Monster on itself instead (no Chance): the self-reverberation interaction (interactions.mjs 4012010).
    extend: true,
    notes: 'Collision of the Third Orbit inflicts Reverberation while War Armor holds; at 0 War Armor it Reverberates itself (self-reverberation interaction).',
    attack_overrides: { skill01: { ally_reverberation: { chance: P('Skill01', 1), turns: P('Skill01', 2), delay: P('Skill01', 3), effect_hit_rate: 'level', while_war_armor: true } } },
    mechanics: ['self-reverberation:at-0-war-armor'],
  },
  5024014: {
    // Paramount Bliss Inverted Illwish Archlotus (PF 2028 node 3, job pf-cc; framework `.work/runs-out/pf-cc-archlotus-decode.md`),
    // Monster_W5_Ripper_00_Ability.json, the FantasticStory branches (MonsterConfig CustomValueTags FantasticStory):
    // - Illwish Spray (Skill04_Phase02): 4 distinct characters (TauntOrRandomEnemyWithoutServant + 3 more from AllLightTeam.RemoveServant:
    //   every character of a 4-character team), Skill04[0] each; Happiness (Monster_W5_Ripper_00_Parasitism_FantasticStory, no Chance)
    //   +Skill04[9], MaxLayer Skill04[1] + Skill04[3], LifeTime Skill04[2]; OnPhase1 +Skill04[3]; OnAfterAttack / a kill -1; at 0
    //   Monster_W5_Ripper_00_Bonus (CriticalDamageBase Skill04[7], LifeTime Skill04[8]); OnPhase2 >= Skill04[1] -> Flesh LifeTime Skill06[2].
    // - Euphoric Embrace (Skill06_Phase02): with Monster_W5_RipperPart_00_Buff (Wicked Grin) on the caster, Flesh LifeTime Skill06[1] on
    //   every character without the Bonus. The Puppet's turn (Flesh -> FleshEffect -> MindControl): PassiveSkill02[0] Outrage, else charm
    //   PassiveSkill02[1] (x PassiveSkill02[4] on the Skill06[4] roll) x clamp(ATK / mean ATK, PassiveSkill02[3], PassiveSkill02[2]);
    //   Punchline Skill06[3], Skill06[5] on the roll (Outrage: only on a Minion).
    // - Siphon Woe (Skill03_Phase02): 7 hits of Skill03[0] x the target's Max HP / 7 on every holder of Happiness or Flesh; heals
    //   Skill03[1] of its Max HP per holder. AIFlag 1 / 3: Siphon Woe if an ally is afflicted, else Rift Pistil.
    // Not modelled: Outrage's DMG on enemies, the break's AIFlag 6, Charging's Protected weaknesses, Wicked Grin's DMG (unsettled).
    extend: true,
    notes: 'Happiness / Happiness Puppet / Inverted Severance decoded 2026-12-13 (job pf-cc): Illwish Spray hits every character and gives Happiness; Euphoric Embrace makes Puppets while it holds Wicked Grin; Siphon Woe while an ally is afflicted.',
    pattern: ['afflicted?skill03:skill01', 'skill04', 'afflicted?skill03:skill01', 'first?skill01!:skill05', 'skill06'],
    targets: { skill03: 'none', skill04: 'aoe' },
    attack_overrides: (() => {
      const puppet = {
        outrage: P('PassiveSkill02', 0), crit: P('Skill06', 4), punchline: P('Skill06', 3), crit_punchline: P('Skill06', 5),
        charm: P('PassiveSkill02', 1), charm_crit: P('PassiveSkill02', 4), atk_ratio: [P('PassiveSkill02', 3), P('PassiveSkill02', 2)],
      }
      return {
        skill03: { siphon: { max_hp_ratio: P('Skill03', 0), heal: P('Skill03', 1) }, note: 'dealt by src/battle/happiness.ts (siphon): afflicted allies only' },
        skill04: {
          characters_only: true,
          ally_happiness: {
            stacks: P('Skill04', 9), max: { sum: [P('Skill04', 1), P('Skill04', 3)] }, puppet_at: P('Skill04', 1), turn_gain: P('Skill04', 3),
            turns: P('Skill04', 2), puppet_turns: P('Skill06', 2), severance_crit_dmg: P('Skill04', 7), severance_turns: P('Skill04', 8), puppet,
          },
        },
        skill06: { ally_puppet: { turns: P('Skill06', 1), needs_stack: 'wicked-grin', puppet } },
      }
    })(),
  },
  5022010: {
    // Illwish Lotus (job pf-cc): First Bloom (Monster_W5_RipperPart_00_Skill01_Phase02) adds Monster_W5_RipperPart_00_Buff (Wicked Grin,
    // +1 layer) to the Archlotus (FriendSelect: the holder of Monster_W5_Ripper_00_Passive). Its DMG dealt part is not modelled.
    extend: true,
    notes: 'First Bloom gives the Archlotus a Wicked Grin stack (decoded 2026-12-13, job pf-cc).',
    attack_overrides: { skill01: { boss_stack: 'wicked-grin' } },
  },
  100401012: {
    // Cocolia (PF 2028 node 2, job pf-cc): Boss_Cocolia_P1_Skill04_Phase02 (Monster_W1_CocoliaP1_00_Ability.json) on its projectile hit:
    // AddModifier MCommon_CTRL_Frozen on the target, Chance 1, LifeTime Skill04[1], Modifier_Frozen_DamagePercentage Skill04[2], then
    // Ice DMG Skill04[0] (hashes -> params: the config's DynamicValues). MCommon_CTRL_Frozen (GlobalModifier_Common_Specific.json):
    // OnPhase1 Ice DMG (that percentage of the caster's ATK) and ModifyCurrentSkillDelayCost Set `DelayCost`, which Cocolia does not
    // pass: read as 0.5, the thaw NouSR's break Freeze uses (THAW_ADVANCE; IN-GAME CHECK FZ1). Its tag "Impair" made the attack a
    // no-op (target none, its 150% not dealt): a single target here.
    extend: true,
    notes: 'Hoarfrost of Eternal Isolation decoded 2026-12-13 (job pf-cc): a single-target hit that Freezes the target (base chance 100%) for 2 turns, Ice DMG at each frozen turn.',
    targets: { skill04: 'single' },
    attack_overrides: { skill04: { ally_freeze: { chance: 1, effect_hit_rate: 'level', turns: P('Skill04', 1), multiplier: P('Skill04', 2), delay_cost: 0.5 } } },
  },
  4064010: {
    // Ichor Memosprite: Judge of Oblivion (2 phases)
    confidence: 'inferred',
    pattern: ['skill03', 'field<5?skill02:skill05', 'field<5?skill02:skill05', 'skill05'],
    // The phase patterns are the AI walk with branch steps (walk_check): "field<5?skill02:skill05" = the AIFlag 2/3 (phase 1) and 6/7
    // (phase 2) decisions "fewer than 5 units: Execution in Place, else Clamps"; phase 2's AIFlag 2 summons without a check (Skill02
    // itself summons only below 5); "first?skill06:skill05!" = AIFlag 3/8: Name the Culprit only as the first action of a turn (holds
    // OneMore), else Clamps and the step stays (recording 01.44.18.52, 10:18: Execution in Place then Clamps; framework ledger 76).
    walk_check: true,
    // Hemotort Glower (Skill03_Phase02) adds MMonster_W4_Serpent_01_Charge01 with MaxLayer = Count = Skill03[2] (3) and SpeedAddedRatio
    // Skill03[0]; Charge01 OnListenTurnBegin sets AttackFlag 1 (Teethgrind) while Count > 1 and 2 (Saw) at Count 1; each Teethgrind
    // re-adds Charge01 (LayerAddWhenStack -1); Saw removes it; Charge01 OnBeingBreak RemoveSelfModifier. The AttackFlag decisions
    // (score 1) beat the AIFlag ones (0.5). Game banner at 3:41 of recording 06.42.19.30: "Khaslana will receive 3 instance(s) of Single
    // Target attacks. Having a Shield will reduce the attacker's Toughness."
    lock_on: { skill03: { count: P('Skill03', 2), attack: 'skill01', last: 'skill04', spd_pct: P('Skill03', 0) } },
    // Skill01_Phase01 / Skill04_Phase01: target with BehaviorFlag Shield -> _Phase03: the DMG still lands, then
    // MMonster_W4_Serpent_01_Passive_StanceDamage MDF_StanceDamage = Skill01[1] / Skill04[1] -> DamageStance on itself (text: not below 1).
    shield_toughness: { skill01: P('Skill01', 1), skill04: P('Skill04', 1) },
    // Name the Culprit -> Hemotort Decapitation at once: recording 06.42.19.30 6:12-6:21 and 9:31-9:34 (the player's choice, then
    // Decapitation, no ally action between). Not found in the data (Skill06: TurnInsertAction of the player's choice, delay cost
    // Skill06[0] = 1): a footage reading, IN-GAME CHECK.
    extra_turns: { skill06: 1 },
    attack_overrides: {
      skill07: {
        multiplier: P('Skill07', 1),
        main_target_multiplier: P('Skill07', 0),
        note: 'Hemotort Decapitation params [14, 4.5, 0.5]: Skill07[0] to the ally chosen by Name the Culprit (the player\'s choice; read as by aggro share like a single-target hit), Skill07[1] to every other ally (mapping from the skill text, inferred). Hemotort Corruption from the DMG taken is not modelled.',
      },
    },
    phases: [
      {
        phase: 1,
        pattern: ['skill03', 'field<5?skill02:skill05', 'field<5?skill02:skill05', 'skill05'],
        note: 'AIFlag 1 Skill03 (Hemotort Glower: lock on, SPD up Skill03[0], OneMoreCount 2: extra-actions.mjs) -> extra action 1: the lock-on\'s Teethgrind -> extra action 2: AIFlag 2 Skill02 (summon 2 Pheasants) if its side has < 5 units, else Skill05 (Clamps AoE) -> next turns: Teethgrind, Saw (the lock-on) -> AIFlag 3 summon-or-Clamps -> 4 Skill05 -> 1. Recording 06.42.19.30 3:41-3:46: Glower, Teethgrind, Execution in Place in one turn, the Judge at the top of the bar throughout.',
      },
      {
        phase: 2,
        opening: ['skill05', 'skill02', 'first?skill06:skill05!'],
        pattern: ['skill07', 'skill03', 'field<5?skill02:skill05', 'field<5?skill02:skill05', 'first?skill06:skill05!'],
        note: 'Phase 2 (Phase_Flag 2; Monster_W4_Serpent_01_ChangePhase1 sets AIFlag 1): 1 Skill05 (Clamps) -> 2 Skill02 (summon) -> 3 Skill06 Name the Culprit (the first action of its turn holds OneMore: OneMorePerTurn; extra-actions.mjs) -> 4 Skill07 Hemotort Decapitation -> 5 Skill03 Glower (+2 extra actions: Teethgrind, AIFlag 6 summon-or-Clamps; then Teethgrind, Saw) -> 7 summon-or-Clamps -> 8 Name the Culprit -> 4 ... Recording 06.42.19.30: Name the Culprit 6:12, Decapitation 6:21, Glower + Teethgrind + Execution in Place 7:01-7:05, Name the Culprit 9:31, Decapitation 9:34, Glower + Teethgrind + Execution in Place 9:53-9:56. Not modelled: a break while Name the Culprit charges resets AIFlag to 1 (Charge02 OnBeingBreak); with Decapitation at once no ally acts between.',
      },
    ],
    notes:
      'Monster_W4_Serpent_01_AI. Summons "Ichor Memosprite: Pheasant" (4062010) with Execution in Place (Skill02_Phase02: two SummonMonster tasks = 2 Pheasants per use); each Pheasant eliminated reduces the Judge\'s Toughness. Teethgrind / Saw on a Shielded target reduce the Judge\'s own Toughness instead (not below 1). Talent Expedite Verdict [0.5, 2, 0.5, 0.2]: takes less DMG while not Broken, Break delays it further and deals Imaginary DMG to it, more DMG taken while Broken.',
    mechanics: ['summon:ichor-memosprite-pheasant-4062010', 'boss-phases:2', 'dmg-reduction-unbroken', 'corrosion-hp-conversion'],
  },
  4062010: {
    // Ichor Memosprite: Pheasant (summon)
    confidence: 'decoded',
    // Monster_W4_Turkey_00_AI: UseSkill02 when the caster lacks MMonster_W4_Turkey_00_Skill02_Power, UseSkill01 when it holds it (both
    // score 0.5, exclusive predicates). Monster_W4_Turkey_00_Ability.json: Skill02_Phase02 adds the Power modifier (Hemotort Resonance)
    // to every Pheasant (MonsterUniqueID 406201, AllDarkTeam) that lacks it; the modifier has no LifeTime and its only end is
    // OnBeingBreak RemoveSelfModifier. Skill01_Phase02 (Graze): every OTHER Pheasant holding Power and not STAT_CTRL / DisableAction /
    // Break assists (Assist_01 x up to 4, IndexStrict 0..3), each assist one more hit of the caster on the same target: Skill01[1]
    // (120%), SPHitRatio 0.4 (Assist_00 checks Skill01_AssistCount 1..4).
    pattern: ['holds=resonance?skill01:skill02'],
    shared_state: {
      resonance: {
        name: 'Hemotort Resonance',
        entered_by: 'skill02',
        ends_on_break: true,
        assist: { attack: 'skill01', multiplier: P('Skill01', 1), max: 4, energy_ratio: 0.4 },
      },
    },
    notes:
      'Monster_W4_Turkey_00_AI: Hemotort Resonance (Skill02) when it lacks the Resonance modifier, else Hemotort Graze (Skill01, 280%). Resonance puts every Pheasant on the field that lacks it into the state; it lasts until that Pheasant is Weakness Broken (Monster_W4_Turkey_00_Ability.json Skill02_Phase02, MMonster_W4_Turkey_00_Skill02_Power OnBeingBreak). A Graze is joined by every other Pheasant in Resonance that can act (at most 4): each adds a hit of Skill01[1] (120%) on the same target, SPHitRatio 0.4 (Skill01_Phase02 / Assist_00 / Assist_01). Recording 06.42.19.30: 5:48 and 7:10 both new Pheasants show "Hemotort Resonance" at once; then Grazes (6:10, 7:16, 7:23).',
  },

  // ---------------- MoC 1036 floor 12, node 1 ----------------
  5013010: {
    // Rocking Rebel
    confidence: 'decoded',
    pattern: ['skill01', 'skill03', 'skill04', 'skill02', 'skill05'],
    targets: { skill01: 'sweep', skill02: 'sweep' },
    notes:
      'Monster_W4_Claymore_02_AI: AIFlag 1 Sweep the Left (Skill01; Skill02 if the left slots are empty) -> 3 Performance Rehearsal (Skill03, Charging; if it holds OneMore it sweeps instead) -> 4 Time to Rock! (Skill04, AoE 500%) -> 2 Sweep the Right -> 5 Get Hyped! (Skill05: SPD up to other enemies; in Frenzied Rendition it instead damages them and gives the player Punchline) -> 1. Charging is cancelled when an Aha Instant triggers (gives Punchline, it takes more DMG): with the current period\'s cycle-start Aha turn, Time to Rock! is often cancelled.',
    mechanics: ['charge-cancel:aha-instant', 'buff-allies:spd'],
  },
  800304016: {
    // Decaying Shadow
    confidence: 'decoded',
    opening: ['skill01'],
    pattern: ['skill02', 'skill03', 'skill05', 'skill04', 'skill03'],
    // Fleeting Veil's Imprisonment (Monster_XP_Elite02_01_Ability.json): Skill02_Phase02 (1 hit), Skill03_Phase02 (2 hits) and each
    // Skill04 projectile hit AddModifier MCommon_Confine on the target it hits unless it already holds one from this caster, Chance
    // PassiveSkill01[1], LifeTime 1, MDF_ActionDelayRatio PassiveSkill01[2] (framework ledger 162, NouSR in-game check FV2).
    attack_overrides: {
      skill02: { ally_imprison: { chance: P('PassiveSkill01', 1), delay: P('PassiveSkill01', 2), effect_hit_rate: 'level' } },
      skill03: { ally_imprison: { chance: P('PassiveSkill01', 1), delay: P('PassiveSkill01', 2), effect_hit_rate: 'level', rolls: 2 } },
      skill04: {
        hits: 9,
        note: 'hits = Gauge Recollection stacks left: 9 minus the times it was attacked while Charging (9 is the upper bound)',
        ally_imprison: { chance: P('PassiveSkill01', 1), delay: P('PassiveSkill01', 2), effect_hit_rate: 'level' },
      },
    },
    notes:
      'Monster_XP_Elite02_01_AI: flag 0 Skill01 (Enhance, opening only) -> 1 Skill02 (300%) -> 3 Skill03 (500%) -> 4 Skill05 (Binding: Charging, 9 Gauge Recollection) -> 5 Skill04 (Liberation, bounce 225% per stack left; Skill06 = fails if 0 stacks) -> 6 Skill03 -> 1. Talent Fleeting Veil: takes slightly less Basic/Skill/Ult/FuA DMG (params [0.1, 0.2, 0.5]) and may Imprison.',
    mechanics: ['charge:gauge-recollection-9', 'dmg-reduction:basic-skill-ult-fua'],
  },
  2034010: {
    // Borisin Warhead: Hoolay
    confidence: 'inferred',
    pattern: ['skill01', 'skill02', 'skill01', 'skill03'],
    // Barrenness of Earth Gouged (Skill04_Phase02): DamageByAttackProperty AllEnemy Skill04[2] (50%) and ModifyActionDelay AllLightTeam +Skill04[0] (20%).
    attack_overrides: { skill04: { target: 'aoe', multiplier: P('Skill04', 2), ally_delay: P('Skill04', 0), damage_type: 'lightning', kind: undefined } },
    phases: [
      { phase: 1, pattern: ['skill01', 'skill02', 'skill01', 'skill03'], note: 'AIFlag 1-4.' },
      { phase: 2, pattern: ['skill01', 'skill02', 'skill01', 'skill03'], note: 'Phase 2 restarts the same AIFlag 1-4 loop: Monster_W2_LycanKing_00_PassiveSkill_Insert (the phase change) sets AIFlag 1 (decoded 2026-12-05). The AIFlag 5-10 loop (skill04 Barrenness of Earth Gouged, skill02, skill01, skill02, skill01, skill03) is the phase-2 Moon Rage loop, not phase 2 itself: RageStatusPhase2 OnStack sets AIFlag 5; the phase-1 RageStatus OnStack sets 5 only with the tag MonsterType_W2_LycanKing_RLBoss, else 1 (its own loop again; 2026-12-13, recording 2026.12.10 01.38.28.12); both OnDestroy set 1 (Moon Rage: interactions.mjs rage-state).' },
    ],
    notes:
      'Monster_W2_LycanKing_00_AI. Lupine Chase Calls Bloody Gleam (skill05, 500% + Terror Grip) fires when Irate stacks reach the threshold in Moon Rage (talent Moonhowl Lupus, params [8, 3, 180, 4, 0.25]); Irate drops by 1 per attack from the player. "Summon the Pack" is a separate Action Order unit that summons Sableclaw / Eclipse Wolftroopers on its turns (talent To My Howls the Pack Obeys).',
    mechanics: ['summon:sableclaw-wolftrooper-203201003', 'summon:eclipse-wolftrooper-203202004', 'summon-timer:summon-the-pack', 'moon-rage', 'boss-phases:2'],
    // The AIFlag 5-10 loop is the phase-2 Moon Rage loop; a phase-1 rage restarts AIFlag 1 (interactions.mjs rage-state).
  },
  203201003: { confidence: 'decoded', pattern: ['skill01'], notes: 'AISkillSequence [203201001]: Massacre (blast) every turn.' },
  203202004: { confidence: 'decoded', pattern: ['skill01'], notes: 'AISkillSequence [203202001]: Gnaw every turn.' },

  // ---------------- MoC 1036 floor 12, node 2 ----------------
  402302001: {
    // Moonlit Pegasus
    confidence: 'decoded',
    pattern: ['skill01', 'skill03', 'skill04', 'skill01', 'skill02'],
    targets: { skill02: 'sweep', skill04: 'multi:2' },
    notes:
      'Monster_W4_Unicorn_00_AI: 1 Skill01 -> 2 Skill03 (Double Waxing Moon: lock on 2 targets, Charging) -> 3 Skill04 (Sixfold Plenilune 450% to the 2 locked targets) -> 4 Skill01 -> 5 Skill02 (Triple Waning Moon, sweep 3 from the right) -> 1. Oronyx\'s Mark: passive effects (params [40, 1.5, 0.25] and [1.2, 1, 0.4, 1, 1.5]) have no text in TextMapEN.',
    mechanics: ['mark:oronyx'],
  },
  402301001: {
    // Noontide Gryphon
    confidence: 'decoded',
    pattern: ['skill01', 'skill02', 'skill01', 'skill03', 'skill04'],
    targets: { skill02: 'sweep' },
    notes:
      'Monster_W4_Griffin_00_AI: 1 Skill01 -> 2 Skill02 (Heralding the Dawn: sweep 3 from the left + summons a Meteoric Eagle) -> 3 Skill01 -> 4 Skill03 (lock on 1 target, Charging) -> 5 Skill04 (Praise Aquila, blast 400%/300% on the locked target) -> 1.',
    mechanics: ['summon:meteoric-eagle-402201001', 'mark:aquila'],
  },
  402201001: {
    // Meteoric Eagle
    confidence: 'inferred',
    pattern: ['skill01'],
    notes:
      'Monster_W4_Harpy_00_AI: uses Skill02 (Stormride: an ally enemy acts immediately at the end of its turn) when the usage limit (12 action-delay) and a listen flag allow and some ally lacks the fast-action state; otherwise Skill01 (200%). Modelled as Skill01 every turn.',
    mechanics: ['support:stormride-extra-action'],
  },
  5034010: {
    // Blood of the Fallen God: Yabuli
    confidence: 'partial',
    pattern: ['skill01', 'skill02', 'skill03'],
    phases: [
      { phase: 1, pattern: [], note: 'Phase 1 ("ceremony"): its only decision uses Skill05, which is not in its SkillList: read as no attack; the Seed Germs act.' },
      { phase: 2, pattern: ['skill01', 'skill02', 'skill03'], note: 'AIFlag 1 Skill01 (Skill02 if every ally is transformed) -> 2 Skill02 (AoE 180%) -> 3 Skill03 (devour a Seed Germ, if any; otherwise Skill02 on an extra action or Skill01) -> 1. Skill04 All Are Within Me (AoE 500%) fires when Eye of Voracity (+1 per action) reaches its threshold (talent param 40?).' },
    ],
    notes:
      'Monster_W5_Fallen_00_AI. Lysisgenesis (an Action Order unit) summons Frenzied Beast\'s Seed Germs; defeating a Germ lowers Yabuli\'s HP. Blood-Brain Barrier: at an HP threshold, Toughness locked and DMG taken greatly reduced; Elation DMG removes it faster. Phase change decoded (phases.mjs): at 0 HP in phase 1 it enters phase 2 at 2x Max HP and uses All Are Within Me at once. The Blood-Brain Barrier thresholds (70% insert, HP lock 30%) and the Germ HP loss are in its ability file, not modelled.',
    mechanics: ['summon:frenzied-beasts-seed-germ-503201002', 'summon-timer:lysisgenesis', 'boss-phases:2', 'barrier:blood-brain'],
  },
  // ---------------- Apocalyptic Shadow 3023, difficulty 4 + Starward ----------------
  501402404: {
    // The Long-Suffering Conductor (node 1 boss)
    extend: true,
    notes:
      'Monster_W5_Pam_00_AI (AIStepper groups per phase). Phase 1: Skill01 -> Skill03 (High-Temp Sterilization: Steam Wash, DMG up + Lasting Antibac stacks that reduce DMG taken; removing every stack ends it and deals massive DMG to it) -> then Skill01, Skill02 (AoE 300%) alternating. Phase 2: Skill04 (Potent Foam Soap) -> Skill02 -> Skill02 -> Skill05 (Duty Prep: Charging + Weakness Protected) -> Skill06 (Saturation Cleaning! AoE 500%) -> Skill01 -> Skill04 -> Skill02 -> back to the 2nd Skill02. On an extra action ("OneMore") it uses Skill01/Skill02 and stays. Talent Scrubber\'s Mutiny: at each phase start the Venue Protocol Enforcer summons reinforcements for both sides (Daybreak Squadron for it; an "Alloy Pommy" for the player that charges 1 per Punchline and, at 80, uses an Enhanced Basic ATK removing 1 Lasting Antibac). Talent Innovative Bleach: while a Daybreak Squadron member is in Daybreak Forcefield the Conductor is immune to that member\'s Type and Weakness Protected.',
    mechanics: ['boss-phases:2', 'steadfast-safeguard', 'state:steam-wash-lasting-antibac', 'ally-summon:alloy-pommy', 'immunity:daybreak-forcefield'],
  },
  5013052: { extend: true, notes: 'Daybreak Squadron (summoned by the Conductor, Monster_W5_Ranger_00_AI_IF, CustomValues AIFlag 3): Skill02 (Flywheel, blast) -> Skill03 (Daybreak Will: Forcefield on the squad; immune to own Type, no Toughness damage, CC immune) -> Skill04 (Shadow Dance 800%) every turn while in Forcefield; Skill05 (Daybreak Dispersal) ends it - the trigger is in its ability file (not decoded).', mechanics: ['state:daybreak-forcefield'] },
  5013072: { extend: true, notes: 'As Blazeweaver (Daybreak Squadron).', mechanics: ['state:daybreak-forcefield'] },
  5013042: { extend: true, notes: 'As Blazeweaver (Daybreak Squadron).', mechanics: ['state:daybreak-forcefield'] },
  5013062: { extend: true, notes: 'As Blazeweaver (Daybreak Squadron). Not in the stage\'s Voracity list.', mechanics: ['state:daybreak-forcefield'] },
  401403604: {
    // Guide of Withering and Decay (node 2 boss)
    extend: true,
    targets: { skill02: 'distribute', skill03: 'aoe', skill05: 'aoe', skill06: 'aoe' },
    // Its AI: "holds OneMore -> Skill01" and "no OneMore -> Skill03 / Skill02" (OneMorePerTurn from SkillP01). Recording 06.23.45.29
    // 0:35-0:37: To Stay the Fallen (Skill01) then To Mourn the Departing (Skill03) in one turn. Read: Skill01 as an extra action
    // every turn (in Fragrance of Death, Skill04 restoring a broken Arm instead is not modelled). IN-GAME CHECK.
    per_turn: 'skill01',
    // Atrophy DMG = the target's Max HP x a skill parameter (DamageValue {_MaxHP x SkillNN[i]}, FinalFormulaType ByBaseDamage,
    // DamageBehavior {EnumIndex 1, Value 2}: every Atrophy task of the file, no ATK hit has either). Fixed DMG (local fork 2026-12-18, job
    // as-n2-calib; `fixed_max_hp`): ExtraEffectConfig 401403002 "Atrophy DMG": "Deals a fixed amount of DMG that cannot be offset by
    // Shields or distributed"; recording rec-0041 (2026-12-18): entering Fragrance of Death took ~1.2 x each ally's Max HP, and To Mourn
    // the Departing moved the gauge +18% (3 x 30% x SkillP02[2] 0.2), as unmitigated (framework assumption EP2 settled).
    // ThirstBlood (MMonster_W4_Pollux_00_IF_ThirstBlood, added by Skill01/02/03/05/06 to targets without it): DamagePercentage
    // SkillP02[1] x (1 + HP% x SkillP02[0]) at the start of each of the target's turns (OnPhase1), unremovable, one at a time.
    attack_overrides: {
      skill01: { max_hp_ratio_in_state: P('Skill01', 1), fixed_max_hp: true, dot: { key: 'thirstblood', multiplier: P('SkillP02', 1), hp_scale: P('SkillP02', 0) } },
      skill02: { max_hp_ratio_in_state: P('Skill02', 1), fixed_max_hp: true, dot: { key: 'thirstblood', multiplier: P('SkillP02', 1), hp_scale: P('SkillP02', 0) } },
      // Skill03_Phase02: 3 random allies (Retarget AllLightTeam ByRandom MaxNumber 3), each 5 x 15% + 25% of Skill03[0] x Max HP.
      skill03: { multiplier: 0, random_targets: 3, max_hp_ratio: P('Skill03', 0), fixed_max_hp: true, dot: { key: 'thirstblood', multiplier: P('SkillP02', 1), hp_scale: P('SkillP02', 0) } },
      // Skill05_Phase02 (entering Fragrance of Death, charge-state enter_attack): 8 x 12.5% of Skill05[1] x Max HP to every ally.
      skill05: { multiplier: 0, max_hp_ratio: P('Skill05', 1), fixed_max_hp: true, dot: { key: 'thirstblood', multiplier: P('SkillP02', 1), hp_scale: P('SkillP02', 0) } },
      // Skill06_Phase02: 4 x 25% of Skill06[0] x Max HP to every ally (and fatal DMG to those in Death Rattle: not modelled).
      skill06: { multiplier: 0, max_hp_ratio: P('Skill06', 0), fixed_max_hp: true, dot: { key: 'thirstblood', multiplier: P('SkillP02', 1), hp_scale: P('SkillP02', 0) } },
    },
    notes:
      'Monster_W4_Pollux_00_IF_AI: in both phases it alternates Skill03 (To Mourn the Departing: Atrophy DMG to 3 random targets) and Skill02 (To Bury the Slumbered: 1200% distributed evenly over all allies); on an extra action ("OneMore", source not decoded) it uses Skill01 (400%), or Skill04 (restore a Broken Long Arm) if one is Broken. Phase 2 "Strengthen" group (after its Fragrance of Death state): AIFlag 3 adds Skill06 (Death Wishes For More Death: Atrophy AoE, kills targets in Death Rattle). Skill05 (To Die in Aromatic Pain) enters Fragrance of Death when "Desperate Bubble" (fed by allies losing HP) is full. Has no Weakness itself: Breaking a Long Arm of Sorrow adds that arm\'s Weakness to the other enemies until it recovers.',
    mechanics: ['boss-phases:2', 'steadfast-safeguard', 'state:fragrance-of-death', 'dot:unremovable-atrophy', 'weakness-from-summons'],
  },
  302401304: {
    // Silver Knight of Virtuous Gallantry (node 3 boss), framework ledger row 56. Read from Config/ConfigAI/Monster_W2_Argenti_00_AI_IF.json
    // (two nested AIStepper groups per phase: SAIFlag = stance, AIFlag = step; CustomValues AIFlag 1, SAIFlag 1). A decision that adds the
    // global modifier OneMore (LifeTime 1) makes that skill an extra action: the next decision runs in the same turn, written "a+b" (one
    // turn, EnemyAttack.chain). "5 alive ? Skill14 : Skill11" (ByCompareTargetCount AllDarkTeam AliveOnly >= 5: the boss and 4 Speartips)
    // is `skill11` with the conditional below (fewer than 5 units: Skill11, else Skill14).
    confidence: 'decoded',
    // Its chains are the AI's OneMore decisions (AddModifier OneMore before USE); Monster_W2_Argenti_00_IF_Passive01 OnStart also adds
    // OneMorePerTurn (one extra action every turn, extra-actions.mjs). Recording rec-0023 (framework job as-n3-calib, 2026-12-18): every
    // Knight turn that starts on a plain step shows "Extra Action" with the next step ([Skill11 + Skill14] at 15 AV, [Skill11 + Skill01]
    // at 203, [Skill02 + Skill05] at 319), and a turn that starts on a chain is that chain alone ([Skill16 + Skill12 + Skill15] at 241,
    // [Skill10 + Skill12 + Skill15] at 626): OneMore is Stacking Merge, LifeTime 1 (GlobalModifier_Common_Specific.json), so the
    // chain's own OneMore and the per-turn one are one extra action.
    chains: 'ai-one-more',
    // Monster_W2_Argenti_00_IF_Passive01 OnStart SetActionDelay SkillP02[0]: its first turn after 0.2 of a gauge (not InitialDelayRatio).
    initial_delay: P('SkillP02', 0),
    // Monster_W2_Argenti_00_Skill14_IF_Phase02 (Sweeping Lance): 4 loops, each hitting every ally once (Retarget ByRandom without the
    // mark, _TargetNum times) for DamagePercentage Skill14[0] / 16 (OpCodes AQAAAAUR: dyn / fixed 16): 4 x 62.5% = 250% per ally.
    attack_overrides: { skill14: { multiplier: { param: ['Skill14', 0], times: 4 / 16 } } },
    opening: ['skill11', 'skill14'],
    pattern: ['skill11', 'skill01', 'skill11', 'skill01', 'skill16+skill12+skill15', 'skill02', 'skill05', 'skill02', 'skill05', 'skill16+skill11+skill14'],
    conditional: { skill11: { else: 'skill14', when: 'fewer than 5 units (the AI: AllDarkTeam alive >= 5 -> Skill14 Sweeping Lance, else Skill11 Lance\'s Summon)' } },
    phases: [
      {
        phase: 1,
        opening: ['skill11', 'skill14'],
        pattern: ['skill11', 'skill01', 'skill11', 'skill01', 'skill16+skill12+skill15', 'skill02', 'skill05', 'skill02', 'skill05', 'skill16+skill11+skill14'],
        note: 'SAIFlag 1 (Lance): AIFlag 1 Skill11 -> 2 Skill14 -> 11 (5 alive ? Skill14 : Skill11) -> 12 Skill01 -> 21 (5 alive ? Skill14 : Skill11) -> 22 Skill01 -> 31 [OneMore] Skill16, SAIFlag 2, AIFlag 1. SAIFlag 2 (Shield): 1 [OneMore] Skill12 -> 2 Skill15 -> 11 Skill02 -> 12 Skill05 -> 21 Skill02 -> 22 Skill05 -> 31 [OneMore] Skill16, SAIFlag 1, AIFlag 9 -> [OneMore] Skill11 -> 2 Skill14 -> back to Lance AIFlag 11.',
      },
      {
        phase: 2,
        opening: ['skill13+skill01'],
        pattern: ['skill09', 'skill10+skill16+skill12+skill15', 'skill02', 'skill05', 'skill02', 'skill05', 'skill16+skill11+skill14', 'skill11', 'skill01', 'skill11', 'skill01', 'skill16+skill13+skill01'],
        note: 'Phase 2 (Monster_W2_Argenti_00_IF_Passive02 OnLimboWaitHeal: AIFlag 1, SAIFlag 3; acts at once): Honored (SAIFlag >= 3): 1 [OneMore] Skill13 -> 2 Skill01 while it still holds OneMore (else Skill09; read: it holds it, IN-GAME CHECK) -> Skill09 (Strength of Honor) -> 3 [OneMore] Skill10 (Undeniable Fate) -> 31 [OneMore] Skill16 -> Shield -> Lance -> Honored, repeating.',
      },
    ],
    notes:
      'Monster_W2_Argenti_00_AI_IF (read by hand, ledger row 56): stances keyed by SAIFlag, steps by AIFlag; OneMore chains are one turn. Statues come with Skill11 / 12 / 13 (interactions: skill-summons); Skill16 Soul Regained collects the Soulfreed marks and the statues leave. Not run: a Weakness Break resets AIFlag to 1 and flips the stance (Lance <-> Shield); the Lance turn-start Collect_Power insert when a statue is Soulfreed.',
    mechanics: ['boss-phases:2', 'steadfast-safeguard', 'stances:lance-shield', 'summon-statues'],
  },
  // The Arms' Skill02 (used while they hold _PolluxPart_00_IF_Shield, in the Guide's Fragrance of Death: interactions.mjs state_ai):
  // Monster_W4_PolluxPart_00_IF_Skill02_Phase02 hits the target with Skill02[0] ATK and DamageValue _MaxHP x Skill02[2] (Atrophy,
  // ByBaseDamage), each adjacent target with Skill02[1] and _MaxHP x Skill02[3] (Monster_W4_PolluxPart_0{0,1}_Config_IF DynamicValues).
  // The Atrophy part is fixed DMG (`fixed_max_hp`, as the Guide's; DamageBehavior 2).
  401207604: {
    extend: true,
    attack_overrides: { skill02: { max_hp_ratio: P('Skill02', 2), adjacent_max_hp_ratio: P('Skill02', 3), fixed_max_hp: true } },
    notes: 'The Long Arms of Sorrow: Skill01 (300%) every turn; enhanced to Skill02 (blast + Atrophy) while the Guide is in Fragrance of Death. Breaking it lowers the Guide\'s Toughness.',
  },
  401207704: {
    extend: true,
    attack_overrides: { skill02: { max_hp_ratio: P('Skill02', 2), adjacent_max_hp_ratio: P('Skill02', 3), fixed_max_hp: true } },
    notes: 'As the other Long Arms of Sorrow (other Weakness pair).',
  },

  // ---------------- MoC 1037 "Echo of Darkness" floor 12 (2026-12-14, framework job reset-moc-1037) ----------------
  4033030: {
    // Icon of Evernight summons 2 Archers (LoopExecuteTaskListWithInterval MaxLoopCount 2: decode-n1.md 1a).
    attack_overrides: { skill02: { summon_count: 2, note: 'Skill02: 2 Archers of the Dark Sun (Skill02_Phase02 loops its SummonMonster twice; decoded).' } },
    // Dark Sun Gryphon (node 1, wave 1)
    confidence: 'inferred',
    // Monster_W4_Griffin_01_AI (CurrentPhase Phase01; it holds OneMorePerTurn: extra-actions.mjs): AIFlag 1 Skill01 -> 2: holds OneMore
    // -> Skill01, the flag stays; else AIFlag 3 and ByCompareCharacterNumber AllTeammate (every enemy but itself) >= 4 -> Skill01, else
    // Skill02 (Icon of Evernight: summon) = "field<5" counting itself -> 3 Skill01 -> 4: holds OneMore -> Skill01, stays; else remove
    // OneMore, AIFlag 5, Skill03 (Prophecy of the Eclipse, Charging) -> 5 Skill04 (Carol of Heat Death) -> 1. The nested branch of step 2
    // is "first?skill01!:field<5?skill02:skill01" (a branch in the else position: src/stage/stage.ts).
    pattern: ['skill01', 'first?skill01!:field<5?skill02:skill01', 'skill01', 'first?skill01!:skill03', 'skill04'],
    notes:
      'Monster_W4_Griffin_01_AI read by hand (dump.mjs 30127121). Icon of Evernight (Skill02_Phase02) loops its SummonMonster twice: 2 Archers of the Dark Sun per use (summon_count 2); an Archer\'s defeat costs it Skill02[2] (12%) of its Max HP (summon-defeated). The Archers take no turns of their own and attack after its Skill01 / Skill04 (interactions.mjs owner-attack-insert); Corrosion and Carol of Heat Death\'s Corrosion DMG: interactions.mjs ally-corrosion.',
    mechanics: ['summons-attack-after-owner', 'corrosion-hp-conversion'],
  },
  8022012: {
    // Juvenile Sting (node 1, wave 2; the Harbinger's summon): AISkillSequence [802201201] = Skill01 (Wingflap) only.
    confidence: 'decoded',
    pattern: ['skill01'],
    // Wingflap (Monster_SW_Minion01_00_Skill01_Phase02): Wind Skill01[0], then Monster_SW_Boss_00_DOT_Poison (Wind Shear) Chance 1,
    // +Skill01[1] layer(s), MaxLayer Skill01[4], LifeTime Skill01[3], Stacking Replace; at the holder's turn start (OnPhase1) Wind DoT
    // Skill01[2] x layers x the Sting's ATK (UseSnapshotEntity). decode-n1.md 2h.
    attack_overrides: {
      skill01: { dot: { key: 'wind-shear', multiplier: P('Skill01', 2), hp_scale: 0, layers: P('Skill01', 1), max_layers: P('Skill01', 4), turns: P('Skill01', 3) }, note: 'Wingflap: Wind Shear, Skill01[2] x ATK a layer, +Skill01[1] layer a hit (at most Skill01[4]), Skill01[3] turns (decoded).' },
    },
    notes: 'AISkillSequence [802201201] (Monster_Common_SequenceThree_AI): Wingflap (Skill01) only; Skill03 (Pursued) is never used. Wingflap\'s Wind Shear stacks (attack_overrides dot layers). Meiotic Division is a passive insert, not in the sequence (interactions.mjs note: not run, unresolved).',
  },
  3024030: {
    // Harbinger of Death: Swarm Nightmare (node 1 boss)
    extend: true,
    // Skill01Pre (its opening single hit) reads Skill01[0] (config Monster_W3_Sam_01 DynamicValues #-1126825319 = Skill01[0]); its own
    // MonsterSkillConfig row has no ParamList, so the generic reading gave 0.
    attack_overrides: { skill01pre: { multiplier: P('Skill01', 0) } },
    notes:
      'Skill01Pre reads Skill01[0] (2.4) by hand. Gene Duplication (4 Juvenile Stings, Nemesis, Mortal Instinct, extra hits per Sting, Primal Hunger, its end, Whirling Carapace): interactions.mjs skill-summons / swarm-state (framework job moc1037-gaps). Not modelled: no CRIT on the Stings from attackers other than the Nemesis holder (only matters inside the holder\'s actions), the Skill05 turn\'s missing extra action (RemoveModifier OneMorePerTurn until Skill05 re-adds it).',
  },
  4013010: {
    // Furiae Praetor (node 2, wave 1)
    confidence: 'decoded',
    // Monster_W4_Claymore_00_AI (OneMorePerTurn holder): AIFlag 1 Skill01 (Skill02 if the left slots are empty) -> 5 Skill05 (summon)
    // -> 2 Skill02 -> 3: holds OneMore and lacks MMonster_W4_Claymore_00_314070 (a HardLevel marker this stage never gives) -> Skill01 /
    // Skill02 sweep and the flag stays; else remove OneMorePerTurn and OneMore, AIFlag 4, Skill03 (Charging) -> 4 Skill04 -> 1.
    pattern: ['skill01', 'skill05', 'skill02', 'first?skill01!:skill03', 'skill04'],
    targets: { skill01: 'sweep', skill02: 'sweep' },
    // Drowned in the Crimson Sea's Vulnerability: MModifier_Monster_W4_Claymore_00_Skill04_DamageTakenUp (AllDamageTypeTakenRatio Skill04[1] /
    // TargetCount, LifeTime Skill04[3]) by a plain AddModifier (no Chance: it lands whatever the Effect RES); split like the DMG (splitEvenly).
    // Rise from the Grave (Skill05_Phase02): ByCompareCharacterNumber AllTeamMember <= 3 -> 2 Furiae Warriors (BeforeCaster, AfterCaster), else
    // <= 4 -> 1, else none. On this stage its side is at most 2 units when it summons (the Praetor and the Offspring; its Warriors are
    // absorbed by Skill04 before the next Skill05): 2 (decoded).
    attack_overrides: {
      skill04: { ally_debuff: { stat: 'dmg-taken', value: P('Skill04', 1), turns: P('Skill04', 3), chance: 1, effect_hit_rate: 0, certain: true, modifier: 'MModifier_Monster_W4_Claymore_00_Skill04_DamageTakenUp' } },
      skill05: { summon_count: 2 },
    },
    notes: 'Monster_W4_Claymore_00_AI read by hand (dump.mjs 30127122): the Charging step sweeps instead as the first action of a turn (it holds OneMore then) and stays. Drowned in the Crimson Sea: (Skill04[0] + Skill04[2] x Furiae Warriors absorbed, at most 2) / N per ally unit and Vulnerability Skill04[1] / N for Skill04[3] turns (interactions.mjs absorb-summons; Monster_W4_Claymore_00_Skill04_Phase02). A Weakness Break while Charging (Skill03) cancels Skill04 and starts its turns over with OneMorePerTurn back (interactions.mjs break-rotation; MModifier_Monster_W4_Claymore_00_Skill03_Aim OnBeingBreak: AIFlag 1).',
  },
  4014020: {
    // The Giver, Master of Legions, Lance of Fury (node 2, wave 2): Monster_W4_Hearse_00_AI phase 1 AIFlag 1 Skill01 (stays 1); phase 2
    // 1 Skill01 -> 2 Skill02 -> 3 Skill04 -> 4 Skill03 -> 1. One action per turn in phase 1 (Passive01 adds OneMorePerTurn only for template
    // 4014023); from the phase-2 insert (Monster_W4_Hearse_00_PassiveSkill_Insert: OneMore, LifeStep ActionPhaseEnd) two: [Skill01 +
    // Skill02], [Skill04 + Skill03]. Its turns come after the Savage God's (interactions.mjs turn-link).
    confidence: 'decoded',
    pattern: ['skill01'],
    phases: [
      { phase: 1, pattern: ['skill01'], note: 'AIFlag 1: Skill01 (one action per turn).' },
      { phase: 2, pattern: ['skill01+skill02', 'skill04+skill03'], note: 'AIFlag 1 Skill01 -> 2 Skill02 -> 3 Skill04 -> 4 Skill03, two actions per turn (the phase-2 insert\'s OneMore).' },
    ],
    // Fury Falls, and All Bows to Strife (Skill03_Phase02): 0.1 / 0.1 / 0.1 / 0.7 x target MaxHP x Skill03Damage on AllLightTeam.RemoveServant
    // (DamageValue, no ATK part), DEF ignored (Skill03_Prepare: Defender DEF delta -DEF). The file's max_hp_ratio is Skill03[0], the formula's
    // base; at the hit the engine uses the value for the Conquers absorbed (interactions.mjs absorb-summons max_hp_by_count). Then
    // MCommon_Confine Chance Skill03[1] (150%), MDF_ActionDelayRatio Skill03[2] on the Strife-Granted Fear holders (paired-summons mark).
    attack_overrides: {
      skill03: {
        multiplier: 0, max_hp_ratio: P('Skill03', 0), ignores_def: true, characters_only: true,
        ally_imprison: { chance: P('Skill03', 1), effect_hit_rate: 0, delay: P('Skill03', 2) },
        note: 'Skill03Damage x target Max HP, DEF ignored; the ratio by the Conquers absorbed at Skill04 (absorb-summons max_hp_by_count). Imprisonment only on the Strife-Granted Fear holders.',
      },
    },
    notes: 'Monster_W4_Hearse_00_AI read by hand (decode-giver.md section 3). Conquered (Max Restorable HP -50% x its Conquer\'s HP ratio, DirtyHPRatio) runs as paired-summons unrestorable. Not modelled: Monster_W4_Hearse_00_LeaveTeam re-adding it to the formation around the phase-change insert (no effect while it is unselectable).',
  },
  4014012: {
    // Savage God, Mad King, Incarnation of Strife (node 2, wave 2; summoned by The Giver)
    confidence: 'inferred',
    pattern: ['skill12', 'skill13', 'skill14', 'first?skill12!:skill05', 'skill06', 'skill11'],
    phases: [
      { phase: 1, pattern: ['skill12', 'skill13', 'skill14', 'first?skill12!:skill05', 'skill06', 'skill11'], note: 'With The Giver (modifier Monster_W4_Nikadory_00_WithHearse): AIFlag 1 Skill12 -> 2 Skill13 -> 3 Skill14 -> 4 holds OneMore ? Skill12 (stays) : Skill05 -> 5 Skill06 -> 6 Skill11 -> 1.' },
      { phase: 2, pattern: ['skill14', 'first?skill12!:skill05', 'skill06', 'first?skill13!:skill11', 'skill12', 'first?skill11!:skill13'], note: 'With The Giver: AIFlag 1 Skill14 -> 2 holds OneMore ? Skill12 (stays) : Skill05 -> 3 holds Monster_W4_Nikadory_00_UltraPrepare (Calamity Eternal, the step before, gives it) ? Skill06 : Skill13 -> 4 holds OneMore ? Skill13 (stays) : Skill11 -> 5 Skill12 -> 6 holds OneMore ? Skill11 (stays) : Skill13 -> 1. Read: step 3 is Skill06 (UltraPrepare from the Skill05 just used; inferred).' },
    ],
    // Skill13 (Pyre of High Graves, no ParamList of its own): Skill13_Phase02 deals 5 hits of DamagePercentage Skill03[1] x HitSplitRatio 0.2
    // to every ally (1.8 in all). #-89997346 is Skill03[3] of Monster_W4_Nikadory_00_Config_FT (another mode), read only behind
    // MMonster_W4_Nikadory_00_FT_SpecialAction, which nothing on this stage adds (decoded).
    // Skill14 (Ruination of Night and Light): Skill04Damage = Skill04[0] per hit, 1 hit on TauntOrRandomEnemy then Skill04[2] - 1 more random
    // ones: Skill04[2] (10) hits (decoded). Skill04 (Sky-Piercing Lance, not used here: empty PhaseList) is Skill04[1] (5) hits.
    // Skill05 (Calamity Eternal): DamageByAttackProperty on every ally, Skill05[0] (decoded); then Titanic Corpus / Glory / Charge (interactions.mjs stack-shield).
    attack_overrides: {
      skill13: { multiplier: P('Skill03', 1), note: 'Skill13: 5 hits of 0.2 x Skill03[1] (1.8 in all) on every ally (decoded).' },
      skill14: { multiplier: P('Skill04', 0), hits: P('Skill04', 2), note: 'Skill14: Skill04[0] per hit, Skill04[2] hits (decoded).' },
      skill04: { hits: P('Skill04', 1) },
      skill05: { target: 'aoe', multiplier: P('Skill05', 0), kind: undefined, note: 'Skill05: Skill05[0] x ATK on every ally (decoded); its Titanic Corpus, Glory and Charge: interactions.mjs stack-shield.' },
    },
    notes:
      'Monster_W4_Nikadory_00_AI with Monster_W4_Nikadory_00_Config_WithHearse, read by hand (dump.mjs 30127122). Summoned by The Giver with one shared HP pool; its phase follows The Giver\'s (interactions.mjs, The Giver 4014020). Titanic Corpus, Glory and Charge run as interactions.mjs stack-shield (framework job moc1037-gaps).',
  },
  4012060: {
    // Conquer or Be Conquered (node 2, wave 2; summoned by The Giver's Skill01, one per character). Its AISkillSequence holds only
    // Skill01, a passive: no active skill, so it never takes a turn (the generator writes acts: false).
    confidence: 'decoded',
    pattern: ['skill01'],
    notes: 'Skill01: Tyrant of the Vanquished, "will not take action": no turns. Its params are read by The Giver (interactions.mjs 4014020: Skill01[0] DMG taken from its paired character, Skill01[2] The Giver\'s HP loss when it is defeated, Skill01[4] its HP x1.2 in phase 2). PassiveSkill01: Bearing All Wounds (more DMG from its paired character and their memosprite; a killing blow takes The Giver\'s HP): built as The Giver\'s paired-summons pair_dmg_taken and summon-defeated hp_loss.',
  },
  // Joy Ascendant's family (node 3, wave 1; local fork 2026-12-14, framework job moc1037-gaps, decode-n3.md section 1d). Skill02 Jubilation
  // (Skill02_Phase03): FirstHit + 2 x DamageWithRandomEffect + a last hit = 4 hits on random allies, each Skill02[0] x ATK (the generic
  // reading had 1). Skill04 Euphoric Spiral (Skill04_Phase02): DamageByAttackProperty Skill04[0] on every ally (its tag Impair hid it).
  5023010: { extend: true, attack_overrides: JOY_ATTACKS, notes: 'Joy Ascendant: Skill02 is 4 random hits, Skill04 an AoE (read by hand, Monster_XP_Elite02_03_Ability.json).' },
  // The children start at AIFlag 7 (Monster_XP_Elite02_03_InitHP_LV1 / LV2: SetDynamicValue AIFlag 7): [Skill02 + Skill03], then
  // [Skill04 + Skill01], [Skill02 + Skill03], ... (Monster_XP_Elite02_03_AI: 7 Skill02 -> 8 holds OneMore ? Skill02 (stays) : Skill03 ->
  // 5 Skill04 -> 6 Skill01 (holds OneMore: Skill02, sets 8) -> 7).
  ...Object.fromEntries([5023011, 5023012].map((id) => [id, {
    confidence: 'decoded',
    opening: ['skill02', 'first?skill02!:skill03'],
    pattern: ['skill04', 'skill01', 'skill02', 'first?skill02!:skill03'],
    attack_overrides: JOY_ATTACKS,
    notes: 'Monster_XP_Elite02_03_AI walked by hand from AIFlag 7 (its InitHP modifier sets it at the split): AIFlag 7 Skill02 -> 8 holds OneMore ? Skill02 (stays) : Skill03 (Budding) -> 5 Skill04 -> 6 Skill01 -> 7. Skill02 is 4 random hits, Skill04 an AoE (as Joy Ascendant).',
  }])),
  5023020: {
    // God-Devourer Offspring (node 2, wave 1): Monster_W5_Eater_00_AI AIFlag 1 Skill01 -> 2; AIFlag 2 holding
    // MMonster_W5_Eater_00_Skill02_Eater (devouring) ? Skill04 : Skill02 (a character not devoured left) -> 1. The devour interaction
    // swaps Skill02 for Skill04 while it devours (interactions.mjs 5023020). OneMorePerTurn from the automatic walk.
    extend: true,
    confidence: 'decoded',
    pattern: ['skill01', 'skill02'],
    notes: 'Monster_W5_Eater_00_AI read by hand: Skill01, then Skill02 (Devour) or, while devouring, Skill04 (the devour interaction swaps it). Not run: under Taunt its pool is the taunting characters.',
  },
  3003050: {
    // Present Inebriated in Revelry (node 3, wave 1)
    confidence: 'inferred',
    // Monster_W3_Figure_01_AI_Solo (OneMorePerTurn from its MonsterConfig AbilityNameList Monster_W3_Figure_Solo_PassiveSkill_Initiate:
    // extra-actions.mjs reads the monster's own ability list too): AIFlag 1 Skill02 -> 2 holds OneMore ? Skill02 (stays) : an ally with
    // a DoT (STAT_DOT) ? Skill04 (Charging) : Skill01 (back to 1) -> 3 Skill05 -> 4 Skill01 -> 1. Read: an ally holds a DoT at step 2
    // (Skill02 just inflicted Carousal on every ally with a high chance), so Skill04.
    pattern: ['skill02', 'first?skill02!:skill04', 'skill05', 'skill01'],
    // Its OneMorePerTurn: MonsterConfig 3003050 AbilityNameList Monster_W3_Figure_Solo_PassiveSkill_Initiate (defined in
    // Config/ConfigAbility/Monster/Monster_W3_FigureBoss_00_Ability.json, outside the files fetched for the stages: read by hand).
    one_more_per_turn: { extra: 1, source: 'MonsterConfig 3003050 AbilityNameList: Monster_W3_Figure_Solo_PassiveSkill_Initiate (Monster_W3_FigureBoss_00_Ability.json) adds OneMorePerTurn; read by hand (rotations.mjs), its AI file branches on OneMore' },
    // Skill05 "Wash Away All Sins For You" has no DamageByAttackProperty (decode-n3.md 2a): no hits of its own; its detonation is the
    // `ally-dots` interaction (interactions.mjs 3003050).
    attack_overrides: {
      skill01: { note: 'no damage of its own (no DamageByAttackProperty): a Carousal on one ally (ally-dots interaction)' },
      skill02: { note: 'no damage of its own (no DamageByAttackProperty): a Carousal on every ally (ally-dots interaction)' },
      skill04: { note: 'no damage of its own (no DamageByAttackProperty): both Carousals on every ally (ally-dots interaction)' },
      skill05: { target: 'none', multiplier: 0, kind: 'dot-detonate', note: 'no damage of its own (no DamageByAttackProperty): each Carousal on each ally deals Skill05[0] x one tick, then every ally DoT is dispelled (ally-dots interaction)' },
    },
    notes:
      'Monster_W3_Figure_01_AI_Solo read by hand (dump.mjs 30127123). The Carousals (Skill01 / 02 / 04) and Wash Away All Sins (Skill05) run as the ally-dots interaction; a Weakness Break (AIFlag 7) runs Skill02, Skill01 and the pattern from its start (break-rotation). Not run: the "no ally holds a DoT" branch at step 2 (Skill01, back to step 1): after Skill02 every ally holds a Carousal unless its Effect RES is above 26.5%; and the skip of Skill05 when the allies cleanse every DoT during the charge (AIFlag 7 by the DotMarkListener).',
  },

  503201002: {
    // Frenzied Beast's Seed Germ
    confidence: 'inferred',
    pattern: ['skill02', 'skill01'],
    notes: 'Monster_W5_Witch_00_AI: alternates Skill02 (heal + DMG up for Yabuli) and Skill01 (200% + Decay); in phase 2 the return to Skill02 is random (50% / 70%). [skill02, skill01] is the expected alternation.',
  },
}
