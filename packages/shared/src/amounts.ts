/** Shown in place of a dollar value while amounts are hidden. */
export const HIDDEN_AMOUNT = '$•••';

const NUMBER = String.raw`\d[\d,]*(?:\.\d+)?`;
const CURRENCY = 'CAD|USD';
const MONEY = new RegExp(
  [
    // $1,554 · CA$20.00 · -$5 · $44.5k
    String.raw`-?(?:\b(?:CA|US|C))?\$\s?-?${NUMBER}(?:\s?(?:k|m|thousand|million)\b)?(?:\s?(?:${CURRENCY})\b)?`,
    // CAD 1,554
    String.raw`\b(?:${CURRENCY})\s?${NUMBER}`,
    // 1,554 CAD · 20 dollars · 65 dollars
    String.raw`(?<![\d.,])${NUMBER}\s?(?:(?:${CURRENCY})\b|dollars?\b)`,
  ].join('|'),
  'gi',
);

/** Free text (an AI answer) with its dollar values replaced. Hours, dates and counts stay. */
export function hideAmountsIn(text: string): string {
  return text.replace(MONEY, HIDDEN_AMOUNT);
}
