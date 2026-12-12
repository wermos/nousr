import { readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { UnitId } from '../../engine'
import { KITS } from '../../kits'
import { stageBuffChoices } from '../../modes/stageBuffs'
import { repoPath } from '../../paths'
import { planTeam, runScenario, type RunOptions } from '../../run/run'
import { parseScenario } from '../../scenario/load'
import type { MemberFile, RuleFile, ScenarioFile } from '../../scenario/types'
import type { BenchmarkBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * The sweep (framework standards S11): every registered kit, in a few teams, against every stage file and the generic profile at 2
 * and 4 enemies, a short capped run each, asserting what the engine promises for EVERY battle rather than one kit's numbers:
 *
 *  1. No NaN or infinity anywhere: every attack part's scaling and toughness (`attackResolved`: Battle.attack drops a part whose
 *     scaling is not above 0, so a NaN multiplier would otherwise vanish as "no damage"), every damage, HP, energy, shield, heal,
 *     Skill Point and Punchline amount the bus reports, every unit's HP / energy / toughness / gauge between actions, and the whole
 *     result (a JSON round trip is lossless: NaN and Infinity would turn into null).
 *  2. Amounts are non-negative: damage dealt (`damageDealt`), HP lost, healing, energy gained (party.ts: "energy actually added").
 *  3. Allies stay in range: 0 <= energy <= max energy (party.ts `gainEnergy` / `setEnergy` cap and floor it), HP <= Max HP, and
 *     HP >= 0 unless the stage allows negative HP (DESIGN.md "Stages", the `negative-hp` interaction: down to -floor x Max HP, the
 *     floor the stage set through `Party.allowNegativeHp`; Apocalyptic Shadow node 2's HP Overload is the one that does today).
 *     Skill Points stay within 0 and the current cap (`Battle.skillPointCap`); Punchline never goes below 0.
 *  4. Enemies on the field have finite HP and Max HP > 0, and toughness within [0, max toughness].
 *  5. Time only moves forward: each turn starts at an action value no earlier than the previous one (a MoC wave change restarts
 *     the CYCLE, not the clock: DESIGN.md "Stages", Death).
 *  6. The log adds up (K35, BattleResult docs): the actions' damage plus `unattributedDamage` is `totalDamage`; `damageByMember`
 *     sums to it; each member's `damageByAbility` sums to its `damageByMember`. A stage's overkill is within [0, totalDamage] and
 *     every reported enemy has 0 <= HP <= Max HP.
 *  7. Determinism (AGENTS.md X9): the same scenario run again through `runScenario` gives the same result, byte for byte as JSON.
 *
 * The class this is for: the Ashblazing Grand Duke's NaN at 2 / 4 enemies (framework ledger 58, DESIGN.md "Herta (1013) and the
 * HP-threshold hook"), a bug no kit test saw because no test ran a Follow-Up wearer at those counts. Herta and Jing Yuan wear 4
 * pieces of it here.
 *
 * Budget: the matrix is sampled by a FIXED rotation (no randomness): team i runs, for each of the four stage groups (MoC 1036,
 * MoC 1037, PF, AS; files sorted by name), the node (i + group) mod 3, so each team meets every mode and each stage file gets
 * six teams; plus the generic profile at 2 and 4 enemies: 18 teams, 108 battles, each run twice. Every run is capped at
 * CYCLES cycles, which reaches (measured 2026-12-08) wave changes in most stage runs, a stage clear, downed allies (all four on
 * some MoC / AS nodes), the AS node 2 negative HP, and an Ultimate from every one of the 28 kits then (Gallagher's, Aventurine's,
 * Cerydra's, Lynx's, Jiaoqiu's, Evernight's, Pela's, Saber's, Aeon Aha's and Gilgamesh's teams added 2026-12-10 / 11 / 13, Luocha in Hyacine's slot 2026-12-11: not
 * measured). One kernel serves every battle: its memo
 * (DESIGN.md "Kernel memo across battles") makes the determinism rerun cheap, and an engine that is not deterministic still gives
 * a different result file (a random tie-break or state kept across battles fails here). About 40 s on one worker, plus Fribbels'
 * import.
 *
 * Builds: no account file in this repo, so every member gets the benchmark build below through `RunOptions.standardBuild` (sets and
 * main stats from the standard-build files where one exists, else the set the kit's own integration test uses). Policies are the
 * framework's team scenarios' and the examples'. The numbers themselves are not asserted: other tests pin them.
 */

const CYCLES = 3
const FULL_RUN = { timeout: 120_000 }
/** Float slack for range checks: amounts are expected values and sums of many of them. */
const EPS = 1e-6

const build = (
  set: string, ornament: string, body: string, feet: string, sphere: string, rope: string, rolls: Record<string, number>,
): BenchmarkBuild => ({ relicSet1: set, relicSet2: set, ornamentSet: ornament, body, feet, planarSphere: sphere, linkRope: rope, substatRolls: rolls })

const S = Stats
/** Per character id. */
const BUILDS: Record<string, BenchmarkBuild> = {
  // From data/standard-builds.
  1004: build(Sets.PioneerDiverOfDeadWaters, Sets.RutilantArena, S.CR, S.SPD, S.Imaginary_DMG, S.ATK_P, { [S.EHR]: 12, [S.CD]: 9, [S.CR]: 3 }),
  1006: build(Sets.PioneerDiverOfDeadWaters, Sets.IzumoGenseiAndTakamaDivineRealm, S.CR, S.SPD, S.Quantum_DMG, S.ATK_P, { [S.EHR]: 4, [S.CD]: 12, [S.CR]: 8 }),
  1204: build(Sets.TheAshblazingGrandDuke, Sets.TheWondrousBananAmusementPark, S.CR, S.SPD, S.Lightning_DMG, S.ATK_P, { [S.SPD]: 3, [S.CD]: 11, [S.CR]: 10 }),
  1208: build(Sets.WarriorGoddessOfSunAndThunder, Sets.BrokenKeel, S.HP_P, S.SPD, S.HP_P, S.HP_P, { [S.HP_P]: 6, [S.HP]: 6, [S.DEF_P]: 10, [S.RES]: 2 }),
  1308: build(Sets.PioneerDiverOfDeadWaters, Sets.IzumoGenseiAndTakamaDivineRealm, S.CR, S.SPD, S.Lightning_DMG, S.ATK_P, { [S.SPD]: 2, [S.CD]: 12, [S.CR]: 10 }),
  1313: build(Sets.SacerdosRelivedOrdeal, Sets.BrokenKeel, S.CD, S.SPD, S.HP_P, S.ERR, { [S.CD]: 10, [S.SPD]: 1, [S.HP_P]: 6, [S.DEF_P]: 7 }),
  1401: build(Sets.ScholarLostInErudition, Sets.IzumoGenseiAndTakamaDivineRealm, S.CR, S.SPD, S.Ice_DMG, S.ATK_P, { [S.CD]: 12, [S.CR]: 9, [S.ATK_P]: 3 }),
  1403: build(Sets.GeniusOfBrilliantStars, Sets.BoneCollectionsSereneDemesne, S.CR, S.SPD, S.Quantum_DMG, S.HP_P, { [S.CD]: 12, [S.CR]: 10, [S.HP_P]: 2 }),
  1405: build(Sets.ScholarLostInErudition, Sets.RutilantArena, S.CD, S.SPD, S.Wind_DMG, S.ATK_P, { [S.SPD]: 3, [S.CD]: 5, [S.CR]: 12, [S.ATK_P]: 4 }),
  1407: build(Sets.PoetOfMourningCollapse, Sets.BoneCollectionsSereneDemesne, S.CD, S.HP_P, S.Quantum_DMG, S.HP_P, { [S.CD]: 10, [S.CR]: 12, [S.HP_P]: 2 }),
  1409: build(Sets.WarriorGoddessOfSunAndThunder, Sets.GiantTreeOfRaptBrooding, S.OHB, S.SPD, S.HP_P, S.HP_P, { [S.SPD]: 15, [S.HP_P]: 8, [S.HP]: 1 }),
  1414: build(Sets.SelfEnshroudedRecluse, Sets.LushakaTheSunkenSeas, S.ATK_P, S.SPD, S.ATK_P, S.ATK_P, { [S.ATK_P]: 6, [S.ATK]: 10, [S.SPD]: 1, [S.HP_P]: 4, [S.DEF_P]: 3 }),
  1415: build(Sets.WorldRemakingDeliverer, Sets.BoneCollectionsSereneDemesne, S.CR, S.SPD, S.Ice_DMG, S.HP_P, { [S.SPD]: 18, [S.CD]: 3, [S.CR]: 3 }),
  1512: build(Sets.WorldRemakingDeliverer, Sets.AmphoreusTheEternalLand, S.CD, S.SPD, S.Wind_DMG, S.HP_P, { [S.CD]: 10, [S.CR]: 12, [S.HP_P]: 2 }),
  // No standard-build file: the sets the kit's own integration test uses.
  // Saber: the account's sets (Wavestrider Captain 4, Inert Salsotto 2), no standard-build file.
  1014: build(Sets.WavestriderCaptain, Sets.InertSalsotto, S.CR, S.ATK_P, S.Wind_DMG, S.ERR, { [S.CR]: 10, [S.CD]: 12, [S.ATK_P]: 2 }),
  // Gilgamesh (kit-gilgamesh, 2026-12-13): the sets of his kit's integration test, no standard-build file.
  1509: build(Sets.MusketeerOfWildWheat, Sets.SpaceSealingStation, S.CD, S.ATK_P, S.Lightning_DMG, S.ATK_P, { [S.ATK_P]: 8, [S.CR]: 12, [S.CD]: 10 }),
  1013: build(Sets.TheAshblazingGrandDuke, Sets.SigoniaTheUnclaimedDesolation, S.CR, S.ATK_P, S.ATK_P, S.ATK_P, { [S.ATK_P]: 8, [S.CR]: 10, [S.CD]: 10 }),
  1218: build(Sets.EagleOfTwilightLine, Sets.SprightlyVonwacq, S.EHR, S.SPD, S.Fire_DMG, S.ERR, { [S.EHR]: 10, [S.SPD]: 10, [S.ATK_P]: 4 }),
  1015: build(Sets.GeniusOfBrilliantStars, Sets.TengokuLivestream, S.CR, S.SPD, S.Quantum_DMG, S.ATK_P, { [S.CR]: 10, [S.CD]: 12, [S.ATK_P]: 2 }),
  1304: build(Sets.KnightOfPurityPalace, Sets.InertSalsotto, S.DEF_P, S.SPD, S.DEF_P, S.DEF_P, { [S.DEF_P]: 10, [S.DEF]: 4, [S.SPD]: 6, [S.CD]: 4 }),
  1110: build(Sets.WarriorGoddessOfSunAndThunder, Sets.BrokenKeel, S.OHB, S.SPD, S.HP_P, S.HP_P, { [S.SPD]: 12, [S.HP_P]: 10, [S.RES]: 2 }),
  1101: build(Sets.SacerdosRelivedOrdeal, Sets.LushakaTheSunkenSeas, S.CD, S.SPD, S.HP_P, S.ERR, { [S.CD]: 12, [S.SPD]: 10, [S.HP_P]: 2 }),
  1301: build(Sets.ThiefOfShootingMeteor, Sets.BrokenKeel, S.OHB, S.SPD, S.HP_P, S.BE, { [S.BE]: 12, [S.SPD]: 10, [S.RES]: 2 }),
  1303: build(Sets.ThiefOfShootingMeteor, Sets.SprightlyVonwacq, S.HP_P, S.SPD, S.HP_P, S.BE, { [S.BE]: 12, [S.SPD]: 12 }),
  1306: build(Sets.SacerdosRelivedOrdeal, Sets.LushakaTheSunkenSeas, S.CD, S.SPD, S.HP_P, S.ERR, { [S.CD]: 12, [S.SPD]: 8, [S.RES]: 4 }),
  1413: build(Sets.WorldRemakingDeliverer, Sets.BoneCollectionsSereneDemesne, S.CD, S.SPD, S.HP_P, S.HP_P, { [S.CD]: 10, [S.CR]: 10, [S.HP_P]: 4 }),
  1309: build(Sets.MusketeerOfWildWheat, Sets.SprightlyVonwacq, S.ATK_P, S.ATK_P, S.ATK_P, S.ERR, { [S.ATK_P]: 12, [S.SPD]: 8, [S.ATK]: 4 }),
  1408: build(Sets.WavestriderCaptain, Sets.ArcadiaOfWovenDreams, S.CR, S.ATK_P, S.Physical_DMG, S.ATK_P, { [S.CR]: 10, [S.CD]: 12, [S.ATK_P]: 2 }),
  1501: build(Sets.EverGloriousMagicalGirl, Sets.TengokuLivestream, S.CR, S.SPD, S.ATK_P, S.ATK_P, { [S.CR]: 10, [S.CD]: 12, [S.SPD]: 2 }),
  1502: build(Sets.DivinerOfDistantReach, Sets.SprightlyVonwacq, S.CD, S.SPD, S.HP_P, S.ERR, { [S.CD]: 10, [S.SPD]: 12, [S.HP_P]: 2 }),
  1503: build(Sets.DreamlitActor, Sets.BrokenKeel, S.CD, S.SPD, S.HP_P, S.ERR, { [S.CD]: 10, [S.SPD]: 12, [S.HP_P]: 2 }),
  1506: build(Sets.EverGloriousMagicalGirl, Sets.PunklordeStageZero, S.CR, S.SPD, S.ATK_P, S.ATK_P, { [S.CR]: 10, [S.CD]: 12, [S.SPD]: 2 }),
  1511: build(Sets.DreamlitActor, Sets.GodsMomentOfJoy, S.CD, S.SPD, S.Quantum_DMG, S.ERR, { [S.SPD]: 12, [S.CR]: 6, [S.CD]: 6 }),
  1508: build(Sets.GeniusOfBrilliantStars, Sets.TengokuLivestream, S.CD, S.SPD, S.ATK_P, S.ATK_P, { [S.CD]: 10, [S.CR]: 10, [S.SPD]: 4 }),
  8008: build(Sets.HeroOfTriumphantSong, Sets.BrokenKeel, S.CD, S.SPD, S.ATK_P, S.ERR, { [S.CD]: 12, [S.SPD]: 10, [S.CR]: 2 }),
  // Cerydra (local fork, 2026-12-10): no standard build file; a support build of her usual sets.
  1412: build(Sets.SacerdosRelivedOrdeal, Sets.LushakaTheSunkenSeas, S.ATK_P, S.SPD, S.ATK_P, S.ERR, { [S.ATK_P]: 10, [S.SPD]: 12, [S.CR]: 2 }),
  8010: build(Sets.DivinerOfDistantReach, Sets.LushakaTheSunkenSeas, S.CD, S.SPD, S.HP_P, S.ERR, { [S.CD]: 10, [S.SPD]: 12, [S.HP_P]: 2 }),
  // Luocha: his integration test's Passerby of Wandering Cloud (here 4 pieces, one set per build) and Broken Keel.
  1203: build(Sets.PasserbyOfWanderingCloud, Sets.BrokenKeel, S.OHB, S.SPD, S.ATK_P, S.ERR, { [S.ATK_P]: 8, [S.SPD]: 10, [S.RES]: 4 }),
  // Pela (local fork, 2026-12-11): the account's gear (Musketeer 2 / Messenger 2, Belobog of the Architects), its main stats guessed.
  1106: { ...build(Sets.MusketeerOfWildWheat, Sets.BelobogOfTheArchitects, S.EHR, S.SPD, S.ATK_P, S.ERR, { [S.SPD]: 12, [S.EHR]: 8, [S.ATK_P]: 4 }), relicSet2: Sets.MessengerTraversingHackerspace },
}

interface TeamDef {
  id: string
  members: MemberFile[]
  policy: RuleFile[]
}

const m = (key: string, character: string, lc: string, s: number, more: Partial<MemberFile> = {}): MemberFile =>
  ({ key, character, eidolon: 0, light_cone: { id: lc, superimposition: s }, relics: 'standard', levels: 'max', ...more })
const ult = (unit: string, extra: Partial<RuleFile> = {}): RuleFile => ({ unit, use: 'ultimate', ...extra })
const basic = (unit: string): RuleFile => ({ unit, use: 'basic' })
const sp = (min: number) => ({ what: 'team.skill_points', min })

// Eidolons: the account's where CLAUDE.md states them (Archer E1, Phainon E1, The Herta E2), else 0 (Acheron E1 with her
// Affinitive Eidolon, as in examples/acheron-welt-vs-tribbie).
const TEAMS: TeamDef[] = [
  {
    // examples/acheron-welt-vs-tribbie.scenario.json. Silver Wolf (1006) runs the stage files too since her Skill's Weakness implant is
    // per enemy (silverWolf.ts, WEAKNESS IMPLANT; until 2026-12-10 Tribbie took her slot on stages).
    id: 'acheron_sw_welt_dhpt',
    members: [
      m('acheron', '1308', '23024', 1, { eidolon: 1, affinitive_eidolon: true }),
      m('silver_wolf', '1006', '21001', 5, { ability_version: 1 }),
      m('welt', '1004', '23004', 1, { ability_version: 1 }),
      m('dan_heng', '1414', '24002', 5),
    ],
    policy: [
      ult('acheron'), ult('silver_wolf'), ult('welt'), ult('dan_heng'),
      { unit: 'acheron', use: 'skill', when: [sp(1)] }, basic('acheron'),
      { unit: 'silver_wolf', use: 'skill', when: [sp(2), { what: 'acheron.slashed_dream', max: 8 }] }, basic('silver_wolf'),
      { unit: 'welt', use: 'skill', when: [sp(2)] }, basic('welt'),
      { unit: 'dan_heng', use: 'skill', target: 'acheron', when: [{ what: 'dan_heng.has_bondmate', is: false }] }, basic('dan_heng'),
    ],
  },
  {
    id: 'jingyuan_robin_bronya_fuxuan', // Robin, Bronya and Fu Xuan rules: framework archer_robin / archer_bronya / archer_fuxuan
    members: [
      m('jingyuan', '1204', '21034', 4),
      m('robin', '1309', '23026', 1),
      m('bronya', '1101', '23003', 1),
      m('fuxuan', '1208', '21016', 1),
    ],
    policy: [
      ult('jingyuan'), ult('robin'), ult('bronya'), ult('fuxuan'),
      { unit: 'jingyuan', use: 'skill', when: [sp(1)] }, basic('jingyuan'),
      { unit: 'robin', use: 'skill', when: [{ what: 'robin.skill_turns', max: 0 }, sp(3)] }, basic('robin'),
      { unit: 'bronya', use: 'skill', target: 'jingyuan', when: [sp(3)] }, basic('bronya'),
      { unit: 'fuxuan', use: 'skill', when: [{ what: 'fuxuan.matrix_turns_left', max: 2 }] }, basic('fuxuan'),
    ],
  },
  {
    id: 'castorice_cyrene_robin_s_hyacine', // examples/castorice-premium.scenario.json
    members: [
      m('castorice', '1407', '23040', 1, { kit_options: { netherwing_finish_turn: 1 } }),
      m('cyrene', '1415', '23052', 1, { kit_options: { demiurge_order: ['castorice', 'robin', 'hyacine'], after_order: 'attack' } }),
      m('robin', '1512', '24005', 1),
      m('hyacine', '1409', '21054', 1),
    ],
    policy: [
      ult('cyrene'), ult('robin', { target: 'castorice' }), ult('hyacine'), ult('castorice'),
      { unit: 'castorice', use: 'skill' },
      { unit: 'hyacine', use: 'skill', when: [sp(1)] }, basic('hyacine'),
      { unit: 'cyrene', use: 'skill', when: [sp(1)] }, basic('cyrene'),
      { unit: 'robin', use: 'skill', when: [sp(1), { what: 'robin.songbirds', max: 0 }] },
      { unit: 'robin', use: 'skill', when: [sp(3)] }, basic('robin'),
    ],
  },
  {
    id: 'archer_rin_ruanmei_rmc', // framework archer_ruanmei / archer_rmc
    members: [
      m('archer', '1015', '23056', 1, { eidolon: 1 }),
      m('rin', '1508', '24004', 1),
      m('ruanmei', '1303', '21025', 5),
      m('rmc', '8008', '22006', 5, { kit_options: { support_target: 'archer' } }),
    ],
    policy: [
      ult('archer'), ult('rin'), ult('ruanmei'), ult('rmc'),
      { unit: 'archer', use: 'skill' }, basic('archer'),
      { unit: 'rin', use: 'skill' }, basic('rin'),
      { unit: 'ruanmei', use: 'skill', when: [{ what: 'ruanmei.overtone_turns', max: 0 }] }, basic('ruanmei'),
      { unit: 'rmc', use: 'skill', when: [{ what: 'rmc.mem', is: false }] }, basic('rmc'),
    ],
  },
  {
    // framework herta_herta; Herta wears The Ashblazing Grand Duke (ledger 58). Luocha in Hyacine's slot (2026-12-11: Hyacine is
    // fielded by the Castorice team), wearing Quid Pro Quo S5 as on the second account.
    id: 'the_herta_herta_tribbie_luocha',
    members: [
      m('the_herta', '1401', '21034', 4, { eidolon: 2 }),
      m('herta', '1013', '21006', 5),
      m('tribbie', '1403', '21018', 1),
      m('luocha', '1203', '21021', 5),
    ],
    policy: [
      ult('tribbie'), ult('luocha'), ult('the_herta'), ult('herta'),
      { unit: 'the_herta', use: 'skill', when: [sp(1)] }, basic('the_herta'),
      { unit: 'herta', use: 'skill', when: [sp(2)] }, basic('herta'),
      { unit: 'tribbie', use: 'skill', when: [sp(2)] }, basic('tribbie'),
      { unit: 'luocha', use: 'skill', when: [{ what: 'luocha.lowest_hp_ratio', max: 0.6 }, { what: 'luocha.auto_skill_ready', is: false }] },
      { unit: 'luocha', use: 'skill', when: [{ what: 'luocha.zone', is: false }, { what: 'luocha.abyss_flower', min: 1 }, sp(3)] }, basic('luocha'),
    ],
  },
  {
    id: 'the_herta_anaxa_tribbie_dhpt', // framework herta_dhpt
    members: [
      m('the_herta', '1401', '21034', 4, { eidolon: 2, kit_options: { aim: 'most-stacks' } }),
      m('anaxa', '1405', '22004', 5),
      m('tribbie', '1403', '21018', 1),
      m('dhpt', '1414', '24002', 5, { kit_options: { technique_bondmate: 'the_herta' } }),
    ],
    policy: [
      ult('tribbie'), ult('dhpt'), ult('anaxa'), ult('the_herta'),
      { unit: 'the_herta', use: 'skill', when: [sp(1)] }, basic('the_herta'),
      { unit: 'anaxa', use: 'skill', when: [sp(1)] }, basic('anaxa'),
      { unit: 'tribbie', use: 'skill', when: [sp(2)] }, basic('tribbie'),
      { unit: 'dhpt', use: 'skill', target: 'the_herta', when: [{ what: 'dhpt.has_bondmate', is: false }, sp(1)] }, basic('dhpt'),
    ],
  },
  {
    id: 'elation_sparxie', // framework elation
    members: [
      m('pearl', '1503', '21064', 5),
      m('sw', '1506', '23057', 1),
      m('yaoguang', '1502', '23054', 1),
      m('sparxie', '1501', '21064', 5),
    ],
    policy: [
      ult('yaoguang'), ult('sw'), ult('sparxie'), ult('pearl', { target: 'sparxie' }),
      { unit: 'sparxie', use: 'engagement', when: [{ what: 'sparxie.thrill', min: 1 }] },
      { unit: 'sparxie', use: 'engagement', when: [sp(2)] },
      { unit: 'sparxie', use: 'basic', when: [{ what: 'sparxie.livestream', is: true }] },
      { unit: 'sparxie', use: 'skill' }, basic('sparxie'),
      { unit: 'sw', use: 'basic', when: [{ what: 'sw.godmode', is: true }] },
      { unit: 'sw', use: 'skill', when: [sp(2)] }, basic('sw'),
      { unit: 'yaoguang', use: 'skill', when: [{ what: 'yaoguang.zone_active', is: false }] }, basic('yaoguang'),
      { unit: 'pearl', use: 'basic', when: [{ what: 'pearl.deep_learning', is: true }] },
      { unit: 'pearl', use: 'skill', when: [{ what: 'pearl.certified_banger', max: 20 }, sp(4)] }, basic('pearl'),
    ],
  },
  {
    id: 'elation_emc', // framework elation_emc
    members: [
      m('emc', '8010', '24006', 5),
      m('yaoguang', '1502', '23054', 1),
      m('pearl', '1503', '21064', 5, { kit_options: { technique_target: 'sw' } }),
      m('sw', '1506', '23057', 1),
    ],
    policy: [
      ult('yaoguang'), ult('sw'), ult('emc', { target: 'sw' }), ult('pearl', { target: 'sw' }),
      { unit: 'sw', use: 'basic', when: [{ what: 'sw.godmode', is: true }] },
      { unit: 'sw', use: 'skill', when: [sp(2)] }, basic('sw'),
      { unit: 'yaoguang', use: 'skill', when: [{ what: 'yaoguang.zone_active', is: false }] }, basic('yaoguang'),
      { unit: 'pearl', use: 'basic', when: [{ what: 'pearl.deep_learning', is: true }] },
      { unit: 'pearl', use: 'skill', when: [{ what: 'pearl.certified_banger', max: 20 }, sp(4)] }, basic('pearl'),
      { unit: 'emc', use: 'skill', when: [sp(2)] }, basic('emc'),
    ],
  },
  {
    id: 'phainon_dhpt_sunday_sparkle', // framework phainon_dhpt_sunday_sparkle
    members: [
      m('phainon', '1408', '23044', 1, { eidolon: 1 }),
      m('dhpt', '1414', '24002', 5),
      m('sunday', '1313', '21025', 5),
      m('sparkle', '1306', '21018', 5, { ability_version: 1 }),
    ],
    policy: [
      ult('phainon'),
      ult('sunday', { target: 'phainon', when: [{ what: 'phainon.transformed', is: false }] }),
      ult('sparkle', { when: [{ what: 'phainon.transformed', is: false }] }),
      ult('dhpt', { when: [{ what: 'phainon.transformed', is: false }] }),
      { unit: 'phainon', use: 'stardeath_verdict', when: [{ what: 'phainon.scourge', min: 4 }] },
      { unit: 'phainon', use: 'stardeath_verdict', when: [{ what: 'phainon.khaslana_turns_left', max: 0 }, { what: 'phainon.scourge', min: 1 }] },
      { unit: 'phainon', use: 'soulscorch_edict', when: [{ what: 'phainon.enemy_count', min: 3 }] },
      { unit: 'phainon', use: 'bloodthorn_ferry' },
      { unit: 'phainon', use: 'skill', when: [sp(1)] }, basic('phainon'),
      { unit: 'dhpt', use: 'skill', target: 'phainon', when: [{ what: 'dhpt.has_bondmate', is: false }, sp(1)] }, basic('dhpt'),
      { unit: 'sunday', use: 'skill', target: 'phainon', when: [sp(1)] }, basic('sunday'),
      { unit: 'sparkle', use: 'skill', target: 'phainon', when: [{ what: 'sparkle.free_skill', is: true }] },
      { unit: 'sparkle', use: 'skill', target: 'phainon', when: [sp(3)] }, basic('sparkle'),
    ],
  },
  {
    // Gallagher (local fork 2026-12-10, E6 with What Is Real? as on the account) with Break Effect and follow-up teammates.
    id: 'herta_ruanmei_bronya_gallagher',
    members: [
      m('herta', '1013', '21006', 5),
      m('ruanmei', '1303', '21025', 5),
      m('bronya', '1101', '23003', 1),
      m('gallagher', '1301', '21035', 1, { eidolon: 6 }),
    ],
    policy: [
      ult('ruanmei'), ult('bronya'), ult('herta'), ult('gallagher'),
      { unit: 'herta', use: 'skill', when: [sp(2)] }, basic('herta'),
      { unit: 'ruanmei', use: 'skill', when: [{ what: 'ruanmei.overtone_turns', max: 0 }] }, basic('ruanmei'),
      { unit: 'bronya', use: 'skill', target: 'herta', when: [sp(3)] }, basic('bronya'),
      { unit: 'gallagher', use: 'basic', when: [{ what: 'gallagher.nectar_blitz', is: true }] },
      { unit: 'gallagher', use: 'skill', when: [{ what: 'gallagher.lowest_ally_hp_share', max: 0.5 }, sp(1)] }, basic('gallagher'),
    ],
  },
  {
    id: 'archer_sparkle_robin_aventurine', // Aventurine (1304) in Fu Xuan's slot of the framework's archer teams
    members: [
      m('archer', '1015', '23056', 1, { eidolon: 1 }),
      m('sparkle', '1306', '21018', 5, { ability_version: 1 }),
      m('robin', '1309', '23026', 1),
      m('aventurine', '1304', '24002', 5, { kit_options: { technique_def: 'def_60' } }),
    ],
    policy: [
      ult('archer'), ult('sparkle'), ult('robin'), ult('aventurine'),
      { unit: 'archer', use: 'skill' }, basic('archer'),
      { unit: 'sparkle', use: 'skill', target: 'archer', when: [sp(3)] }, basic('sparkle'),
      { unit: 'robin', use: 'skill', when: [{ what: 'robin.skill_turns', max: 0 }, sp(3)] }, basic('robin'),
      { unit: 'aventurine', use: 'skill', when: [{ what: 'aventurine.fw_missing', min: 1 }, sp(1)] }, basic('aventurine'),
    ],
  },
  {
    id: 'phainon_cerydra_sunday_dhpt', // Cerydra (local fork, 2026-12-10) in Sparkle's slot; Phainon first: her Ultimate's Merit goes to him
    members: [
      m('phainon', '1408', '23044', 1, { eidolon: 1 }),
      m('cerydra', '1412', '22005', 5),
      m('sunday', '1313', '21025', 5),
      m('dhpt', '1414', '24002', 5),
    ],
    policy: [
      ult('phainon'),
      ult('cerydra', { when: [{ what: 'phainon.transformed', is: false }] }),
      ult('sunday', { target: 'phainon', when: [{ what: 'phainon.transformed', is: false }] }),
      ult('dhpt', { when: [{ what: 'phainon.transformed', is: false }] }),
      { unit: 'phainon', use: 'stardeath_verdict', when: [{ what: 'phainon.scourge', min: 4 }] },
      { unit: 'phainon', use: 'stardeath_verdict', when: [{ what: 'phainon.khaslana_turns_left', max: 0 }, { what: 'phainon.scourge', min: 1 }] },
      { unit: 'phainon', use: 'soulscorch_edict', when: [{ what: 'phainon.enemy_count', min: 3 }] },
      { unit: 'phainon', use: 'bloodthorn_ferry' },
      { unit: 'phainon', use: 'skill', when: [sp(1)] }, basic('phainon'),
      { unit: 'cerydra', use: 'skill', target: 'phainon', when: [{ what: 'cerydra.merit_phainon', is: false }, sp(1)] },
      { unit: 'cerydra', use: 'skill', target: 'phainon', when: [sp(3)] }, basic('cerydra'),
      { unit: 'sunday', use: 'skill', target: 'phainon', when: [sp(1)] }, basic('sunday'),
      { unit: 'dhpt', use: 'skill', target: 'phainon', when: [{ what: 'dhpt.has_bondmate', is: false }, sp(1)] }, basic('dhpt'),
    ],
  },
  {
    // Lynx (E6) as the sustain of the Archer core. A member needs a light cone with a module: The Story's Next Page (for a wearer
    // without a memosprite only its Max HP +16%).
    id: 'archer_rin_sparkle_lynx',
    members: [
      m('archer', '1015', '23056', 1, { eidolon: 1 }),
      m('rin', '1508', '24004', 1),
      m('sparkle', '1306', '21018', 5, { ability_version: 1 }),
      m('lynx', '1110', '21054', 1, { eidolon: 6 }),
    ],
    policy: [
      ult('sparkle'), ult('rin'), ult('archer'), ult('lynx'),
      { unit: 'archer', use: 'skill' }, basic('archer'),
      { unit: 'rin', use: 'skill' }, basic('rin'),
      { unit: 'sparkle', use: 'skill', target: 'archer', when: [sp(3)] }, basic('sparkle'),
      { unit: 'lynx', use: 'skill', target: 'archer', when: [{ what: 'lynx.sr_turns.archer', max: 0 }, sp(2)] }, basic('lynx'),
    ],
  },
  {
    id: 'acheron_jiaoqiu_welt_fuxuan', // Jiaoqiu (local fork, 2026-12-11) with Solitary Healing; Welt in Pela's slot (no Pela kit)
    members: [
      m('acheron', '1308', '23024', 1, { eidolon: 1, affinitive_eidolon: true }),
      m('jiaoqiu', '1218', '24003', 1),
      m('welt', '1004', '23004', 1, { ability_version: 1 }),
      m('fuxuan', '1208', '21016', 1),
    ],
    policy: [
      ult('jiaoqiu', { when: [{ what: 'jiaoqiu.zone_active', is: false }] }), ult('acheron'), ult('welt'), ult('fuxuan'),
      { unit: 'acheron', use: 'skill', when: [sp(1)] }, basic('acheron'),
      { unit: 'jiaoqiu', use: 'skill', when: [sp(2)] }, basic('jiaoqiu'),
      { unit: 'welt', use: 'skill', when: [sp(3)] }, basic('welt'),
      { unit: 'fuxuan', use: 'skill', when: [{ what: 'fuxuan.matrix_turns_left', max: 2 }] }, basic('fuxuan'),
    ],
  },
  {
    id: 'evernight_rmc_tribbie_hyacine', // the kit's suggested policy (src/kits/evernight.ts; local fork, 2026-12-11)
    members: [
      m('evernight', '1413', '24005', 1),
      m('rmc', '8008', '22006', 5, { kit_options: { support_target: 'evernight' } }),
      m('tribbie', '1403', '21018', 1),
      m('hyacine', '1409', '21054', 1),
    ],
    policy: [
      ult('evernight'), ult('rmc'), ult('tribbie'), ult('hyacine'),
      { unit: 'evernight', use: 'skill', when: [{ what: 'evernight.evey', is: false }] },
      { unit: 'evernight', use: 'skill', when: [{ what: 'evernight.darkest_riddle', is: true }] },
      { unit: 'evernight', use: 'skill', when: [{ what: 'evernight.skill_buff', is: false }] }, basic('evernight'),
      { unit: 'rmc', use: 'skill', when: [{ what: 'rmc.mem', is: false }, sp(1)] }, basic('rmc'),
      { unit: 'tribbie', use: 'skill', when: [{ what: 'tribbie.numinosity', is: false }, sp(1)] }, basic('tribbie'),
      { unit: 'hyacine', use: 'skill', when: [sp(2)] }, basic('hyacine'),
    ],
  },
  {
    id: 'acheron_pela_welt_fuxuan', // local fork, 2026-12-11 (kit-pela): Pela E6 as on the account; her Skill only with SP to spare
    members: [
      m('acheron', '1308', '23024', 1, { eidolon: 1, affinitive_eidolon: true }),
      m('pela', '1106', '21015', 5, { eidolon: 6 }),
      m('welt', '1004', '23004', 1, { ability_version: 1 }),
      m('fuxuan', '1208', '21016', 1),
    ],
    policy: [
      ult('pela'), ult('acheron'), ult('welt'), ult('fuxuan'),
      { unit: 'acheron', use: 'skill', when: [sp(1)] }, basic('acheron'),
      { unit: 'pela', use: 'skill', when: [sp(3)] }, basic('pela'),
      { unit: 'welt', use: 'skill', when: [sp(2)] }, basic('welt'),
      { unit: 'fuxuan', use: 'skill', when: [{ what: 'fuxuan.matrix_turns_left', max: 2 }] }, basic('fuxuan'),
    ],
  },
  {
    id: 'saber_sparkle_robin_hyacine', // Saber (local fork, 2026-12-11): her Skill is refused while the Enhanced Basic ATK is due
    members: [
      m('saber', '1014', '23045', 1),
      m('sparkle', '1306', '21018', 5, { ability_version: 1 }),
      m('robin', '1309', '23026', 1),
      m('hyacine', '1409', '21054', 1),
    ],
    policy: [
      ult('robin'), ult('sparkle'), ult('hyacine'), ult('saber'),
      { unit: 'saber', use: 'skill', when: [sp(1)] }, basic('saber'),
      { unit: 'sparkle', use: 'skill', target: 'saber', when: [sp(3)] }, basic('sparkle'),
      { unit: 'robin', use: 'skill', when: [{ what: 'robin.skill_turns', max: 0 }, sp(3)] }, basic('robin'),
      { unit: 'hyacine', use: 'skill', when: [sp(2)] }, basic('hyacine'),
    ],
  },
  {
    id: 'gilgamesh_saber_robin_hyacine', // Gilgamesh (kit-gilgamesh, 2026-12-13): the Joint ATK with Saber; Skill only in Interest Piqued
    members: [
      m('gil', '1509', '23062', 1),
      m('saber', '1014', '23045', 1),
      m('robin', '1309', '23026', 1),
      m('hyacine', '1409', '21054', 1),
    ],
    policy: [
      ult('robin'), ult('hyacine'), ult('saber'), ult('gil'),
      { unit: 'gil', use: 'skill', when: [] }, basic('gil'),
      { unit: 'saber', use: 'skill', when: [sp(1)] }, basic('saber'),
      { unit: 'robin', use: 'skill', when: [{ what: 'robin.skill_turns', max: 0 }, sp(3)] }, basic('robin'),
      { unit: 'hyacine', use: 'skill', when: [sp(2)] }, basic('hyacine'),
    ],
  },
  {
    id: 'aha_emc_yaoguang_sw', // Aeon Aha (kit-aha) in Pearl's slot of elation_emc; her Emanator is Silver Wolf LV.999
    members: [
      m('aha', '1511', '23065', 1),
      m('emc', '8010', '24006', 5),
      m('yaoguang', '1502', '23054', 1),
      m('sw', '1506', '23057', 1),
    ],
    policy: [
      ult('aha'), ult('yaoguang'), ult('sw'), ult('emc', { target: 'sw' }),
      { unit: 'sw', use: 'basic', when: [{ what: 'sw.godmode', is: true }] },
      { unit: 'sw', use: 'skill', when: [sp(2)] }, basic('sw'),
      { unit: 'yaoguang', use: 'skill', when: [{ what: 'yaoguang.zone_active', is: false }] }, basic('yaoguang'),
      { unit: 'aha', use: 'skill', target: 'sw', when: [{ what: 'aha.has_emanator', is: false }, sp(1)] }, basic('aha'),
      { unit: 'emc', use: 'skill', when: [sp(2)] }, basic('emc'),
    ],
  },
]

// ---------------------------------------------------------------- the matrix

const STAGES = readdirSync(repoPath('data/stages')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort()
/** Stage files by period, in name order: [as-3023-4-node1..3], [moc-1036-12-...], ... */
const STAGE_GROUPS = Object.values(Object.groupBy(STAGES, (id) => id.replace(/-node\d+$/, ''))).map((g) => g!)

interface Case {
  team: TeamDef
  /** A stage id, or undefined for the generic profile. */
  stage?: string
  enemies?: number
  /** Index into the stage's Cacophony / Finality's Axiom choices, by rotation; past the end = none. */
  buffRotation: number
}

const CASES: Case[] = TEAMS.flatMap((team, i) => [
  ...STAGE_GROUPS.map((group, g): Case => ({ team, stage: group[(i + g) % group.length]!, buffRotation: i + g })),
  { team, enemies: 2, buffRotation: 0 },
  { team, enemies: 4, buffRotation: 0 },
])

function scenarioFile(c: Case): ScenarioFile {
  return {
    format: 'nousr-scenario',
    version: 1,
    game_version: '4.7',
    name: `sweep ${c.team.id}`,
    battle: { mode: 'moc', cycles: CYCLES, ...(c.stage === undefined && { period: null }), start: { energy: 0.5, skill_points: 3, techniques: true } },
    enemies: c.stage !== undefined ? { stage: c.stage } : { profile: 'generic-moc', counts: [c.enemies!], weaknesses: 'all' },
    teams: [{ id: c.team.id, members: c.team.members, policy: c.team.policy }],
  }
}

/** The scenario for a case, with the rotation's Cacophony / Finality's Axiom on a PF / AS stage (none for the last slot). */
function scenarioFor(c: Case) {
  const file = scenarioFile(c)
  const plain = parseScenario(file)
  const stage = plain.enemies.stage?.stage
  if (stage === undefined || stage.mode === 'moc') return plain
  const choices = stageBuffChoices(stage)
  const pick = choices[c.buffRotation % (choices.length + 1)]
  return pick === undefined ? plain : parseScenario({ ...file, enemies: { ...file.enemies, stage_buff: pick.id } })
}

// ---------------------------------------------------------------- the invariant monitor

/** Watches one battle through its bus and its public state; collects every broken invariant (the first few are reported). */
class Monitor {
  readonly problems: string[] = []
  private readonly allies = new Set<UnitId>()
  private lastTurnAt = -Infinity

  constructor(private readonly battle: Battle) {
    const bus = battle.timeline.bus
    for (const member of battle.members) this.allies.add(member.key)
    bus.on('memospriteAdded', ({ unit }) => this.allies.add(unit))
    // Battle.attack skips a part whose scaling is not above 0 (`!(scaling > 0)`), which a NaN also fails: read the parts as given.
    bus.on('attackResolved', (e) => {
      for (const part of e.parts) {
        const what = `${e.attacker} ${e.ability} ${part.shape} part`
        this.amount(`${what} scaling`, part.scaling)
        if (part.shape === 'blast') this.amount(`${what} adjacent`, part.adjacent)
        if (part.shape === 'bounce') this.amount(`${what} hits`, part.hits)
        if (part.toughness !== undefined) this.amount(`${what} toughness`, part.toughness)
        if (part.adjacentToughness !== undefined) this.amount(`${what} adjacent toughness`, part.adjacentToughness)
      }
    })
    bus.on('damageDealt', (e) => this.amount(`damageDealt ${e.attacker}->${e.enemy} ${e.ability}`, e.damage))
    bus.on('hpLost', (e) => this.amount(`hpLost ${e.unit}`, e.amount))
    bus.on('healed', (e) => {
      this.amount(`healed ${e.unit}`, e.amount)
      this.amount(`healed ${e.unit} overheal`, e.overheal)
    })
    bus.on('energyGained', (e) => this.amount(`energyGained ${e.unit}`, e.amount))
    bus.on('shieldGranted', (e) => this.amount(`shieldGranted ${e.unit}`, e.amount))
    bus.on('shieldChanged', (e) => this.amount(`shieldChanged ${e.unit}`, e.amount))
    bus.on('enemyHpChanged', (e) => {
      this.finite(`enemyHpChanged ${e.enemy} before`, e.before)
      this.finite(`enemyHpChanged ${e.enemy} after`, e.after)
      if (!(e.maxHp > 0)) this.fail(`enemyHpChanged ${e.enemy}: Max HP ${e.maxHp}`)
    })
    bus.on('skillPointsChanged', (e) => {
      if (!(e.after >= -EPS && e.after <= battle.skillPointCap + EPS)) this.fail(`Skill Points ${e.after} outside [0, ${battle.skillPointCap}]`)
    })
    bus.on('punchlineChanged', (e) => {
      this.finite('punchline', e.after)
      if (e.after < -EPS) this.fail(`Punchline ${e.after} below 0`)
    })
    bus.on('turnStart', (turn) => {
      this.finite(`turn of ${turn.unit} at`, turn.at)
      if (turn.at < this.lastTurnAt - EPS) this.fail(`turn of ${turn.unit} at ${turn.at} before the previous turn at ${this.lastTurnAt}`)
      this.lastTurnAt = turn.at
      this.state(`turn start of ${turn.unit}`)
    })
    bus.on('turnEnd', (turn) => this.state(`turn end of ${turn.unit}`))
    bus.on('actionUsed', (a) => this.state(`after ${a.actor} ${a.action}`))
  }

  private fail(message: string): void {
    if (this.problems.length < 20) this.problems.push(`AV ${this.battle.timeline.now.toFixed(2)}: ${message}`)
  }

  private finite(what: string, value: number): void {
    if (!Number.isFinite(value)) this.fail(`${what} is ${value}`)
  }

  private amount(what: string, value: number): void {
    if (!Number.isFinite(value)) this.fail(`${what} is ${value}`)
    else if (value < 0) this.fail(`${what} is negative: ${value}`)
  }

  /** Every ally's and every standing enemy's state, and every timeline unit's gauge. */
  private state(when: string): void {
    const party = this.battle.party
    const floor = party.negativeHpAllowed()
    for (const id of this.allies) {
      if (!party.has(id)) continue
      const c = party.get(id)
      for (const [what, v] of [['HP', c.hp], ['Max HP', c.maxHp], ['energy', c.energy], ['max energy', c.maxEnergy]] as const) {
        this.finite(`${when}: ${id} ${what}`, v)
      }
      if (!(c.maxHp > 0)) this.fail(`${when}: ${id} Max HP ${c.maxHp}`)
      if (c.energy < -EPS || c.energy > c.maxEnergy + EPS) this.fail(`${when}: ${id} energy ${c.energy} outside [0, ${c.maxEnergy}]`)
      if (c.hp > c.maxHp * (1 + EPS)) this.fail(`${when}: ${id} HP ${c.hp} above Max HP ${c.maxHp}`)
      const lowest = floor === undefined ? 0 : -floor * c.maxHp
      if (c.hp < lowest - EPS * c.maxHp) this.fail(`${when}: ${id} HP ${c.hp} below ${lowest}`)
      this.amount(`${when}: ${id} shield`, party.shield(id))
    }
    const enemies = this.battle.enemies
    for (const id of enemies.ids) {
      const hp = enemies.hp(id)
      const max = enemies.maxHp(id)
      this.finite(`${when}: ${id} HP`, hp)
      if (!(max > 0) || !Number.isFinite(max)) this.fail(`${when}: ${id} Max HP ${max}`)
      const toughness = enemies.toughness(id)
      const maxToughness = enemies.maxToughness(id)
      if (!(toughness >= -EPS && toughness <= maxToughness + EPS)) this.fail(`${when}: ${id} toughness ${toughness} outside [0, ${maxToughness}]`)
    }
    for (const unit of this.battle.timeline.units()) {
      if (Number.isNaN(this.battle.timeline.gauge(unit))) this.fail(`${when}: gauge of ${unit} is NaN`)
    }
  }
}

// ---------------------------------------------------------------- the sweep

const kernel = new FribbelsKernel()
const options: RunOptions = {
  kernel,
  standardBuild: ({ member }) => {
    const found = BUILDS[member.character]
    if (!found) throw new Error(`the sweep has no build for character ${member.character}`)
    return found
  },
}

describe('the sweep covers what it claims', () => {
  it('every registered kit is in a team, every team member has a build, and every stage file is in the rotation', () => {
    const fielded = new Set(TEAMS.flatMap((t) => t.members.map((x) => x.character)))
    expect([...KITS.keys()].filter((id) => !fielded.has(id))).toEqual([])
    expect([...fielded].filter((id) => BUILDS[id] === undefined)).toEqual([])
    const swept = new Set(CASES.map((c) => c.stage).filter((s) => s !== undefined))
    expect(STAGES.filter((s) => !swept.has(s))).toEqual([])
    expect(STAGES.length).toBeGreaterThanOrEqual(12)
  })
})

describe('sweep: every kit x every stage, invariants hold (S11)', FULL_RUN, () => {
  it.each(CASES.map((c) => [`${c.team.id} vs ${c.stage ?? `generic-moc x${c.enemies}`}`, c] as const))('%s', (_name, c) => {
    const scenario = scenarioFor(c)
    const team = scenario.teams[0]!
    const count = scenario.enemies.counts[0]!
    const battle = new Battle(planTeam(scenario, team, count, options).setup)
    const monitor = new Monitor(battle)
    const result = battle.run()
    expect(monitor.problems).toEqual([])

    // 1. Nothing in the result is NaN or infinite: JSON keeps finite numbers exactly and writes null for the others.
    expect(JSON.parse(JSON.stringify(result))).toStrictEqual(result)
    expect(result.actions.length).toBeGreaterThan(0)
    expect(result.totalDamage).toBeGreaterThan(0)

    // 6. The log adds up (K35).
    const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(b)))
    for (const a of result.actions) expect(a.damage, `${a.actor} ${a.action} at ${a.at}`).toBeGreaterThanOrEqual(0)
    close(result.actions.reduce((s, a) => s + a.damage, 0) + result.unattributedDamage, result.totalDamage)
    close(Object.values(result.damageByMember).reduce((s, x) => s + x, 0), result.totalDamage)
    for (const [member, byAbility] of Object.entries(result.damageByAbility)) {
      close(Object.values(byAbility).reduce((s, x) => s + x, 0), result.damageByMember[member]!)
    }
    if (result.stage !== undefined) {
      expect(result.stage.overkill).toBeGreaterThanOrEqual(0)
      expect(result.stage.overkill).toBeLessThanOrEqual(result.totalDamage * (1 + 1e-9))
      for (const e of result.stage.enemies) {
        expect(e.hp, e.id).toBeGreaterThanOrEqual(0)
        expect(e.hp, e.id).toBeLessThanOrEqual(e.maxHp * (1 + 1e-9))
      }
    }

    // 7. Determinism: the public runner on the same scenario gives the same result file.
    const again = runScenario(scenario, options)
    expect(again).toHaveLength(1)
    expect(JSON.stringify(again[0]!.result)).toBe(JSON.stringify(result))
  })
})
