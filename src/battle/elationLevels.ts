/**
 * The Elation DMG base by the attacker's level: ExcelOutput/ElationBasicLevelDamage.json (DimbreathBot/TurnBasedGameData @ 957e082,
 * game 4.7.0), every row as it stands (levels 1-100 and 120). Fribbels' `ELATION_BASE_DMG` 7535.107 is the level-80 row. Used for an
 * Elation DMG hit whose attacker is not a character (Aha's "Let There Be Laughter", `src/battle/elation.ts`), whose level is the stage's.
 */
export const ELATION_BASIC_LEVEL_DAMAGE: Readonly<Record<number, number>> = {
  1: 108, 2: 116, 3: 124, 4: 135.05276, 5: 141.0188, 6: 147.04564, 7: 153.1321, 8: 159.27693,
  9: 165.47893, 10: 171.73688, 11: 182.98882, 12: 194.13596, 13: 205.17833, 14: 216.11589, 15: 226.94867, 16: 237.67665,
  17: 248.29984, 18: 258.81824, 19: 269.23184, 20: 279.54068, 21: 298.66458, 22: 317.60223, 23: 336.35364, 24: 354.9188,
  25: 373.2977, 26: 391.49036, 27: 409.49677, 28: 427.31693, 29: 444.9508, 30: 462.39847, 31: 492.85513, 32: 522.36194,
  33: 550.94666, 34: 578.6358, 35: 605.45496, 36: 631.4288, 37: 656.58093, 38: 680.93427, 39: 704.51074, 40: 727.3316,
  41: 816.248, 42: 903.5766, 43: 989.35956, 44: 1073.6376, 45: 1156.4498, 46: 1237.8344, 47: 1317.8276, 48: 1396.4651,
  49: 1473.781, 50: 1549.8082, 51: 1742.1199, 52: 1929.7411, 53: 2112.8413, 54: 2291.582, 55: 2466.117, 56: 2636.593,
  57: 2803.1501, 58: 2965.9216, 59: 3125.0356, 60: 3280.6135, 61: 3504.643, 62: 3723.8022, 63: 3938.2483, 64: 4148.132,
  65: 4353.5967, 66: 4554.781, 67: 4751.817, 68: 4944.832, 69: 5133.9478, 70: 5319.2812, 71: 5560.609, 72: 5797.2046,
  73: 6029.206, 74: 6256.746, 75: 6479.9517, 76: 6698.9463, 77: 6913.847, 78: 7124.7686, 79: 7331.82, 80: 7535.107,
  81: 7630.2607, 82: 7728.936, 83: 7831.2617, 84: 7937.374, 85: 8047.412, 86: 8161.5215, 87: 8279.854, 88: 8402.563,
  89: 8529.813, 90: 8661.771, 91: 8798.612, 92: 8940.517, 93: 9087.671, 94: 9240.2705, 95: 9398.516, 96: 9562.616,
  97: 9732.788, 98: 9909.257, 99: 10092.255, 100: 10282.023, 120: 10282.023,
}

/** The Elation DMG Punchline factor (1 + 5P / (P + 240)), docs/elation.md. */
export function punchlineFactor(p: number): number {
  return 1 + (5 * p) / (p + 240)
}

/** The table's value for `level`. An unknown level is an error (no interpolation). */
export function elationBasicLevelDamage(level: number): number {
  const v = ELATION_BASIC_LEVEL_DAMAGE[level]
  if (v === undefined) throw new Error(`ElationBasicLevelDamage has no level ${level}`)
  return v
}
