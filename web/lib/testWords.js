import { tenDigits } from './twilio.js';

// Reading the owner's list of test phones (lib/testNumbers.js). No database here, so it can be tested alone.

export const MAX_TEST_PHONES = 5;

/** "(801) 555-0100, 602-555-0101" -> ['8015550100', '6025550101'], without doubles. */
export const readTestPhones = (text) => [
  ...new Set(
    String(text || '')
      .split(/[,;\n]+/)
      .map(tenDigits)
      .filter(Boolean),
  ),
];
