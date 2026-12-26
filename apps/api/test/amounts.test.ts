import { describe, expect, it } from 'vitest';
import { HIDDEN_AMOUNT as X, hideAmountsIn } from '@vitalhis/shared';

describe('hiding dollar values in text', () => {
  it.each([
    ['It comes to $1,554.00 this week.', `It comes to ${X} this week.`],
    ['It comes to CA$1,554 this week.', `It comes to ${X} this week.`],
    ['$44,464.25 CAD in all', `${X} in all`],
    ['CAD 1,554.50, or 1,554.50 CAD', `${X}, or ${X}`],
    ['65 dollars an hour, about $44.5k', `${X} an hour, about ${X}`],
    ['-$20 and $ 5', `${X} and ${X}`],
  ])('%s', (text, shown) => expect(hideAmountsIn(text)).toBe(shown));

  it('leaves hours, dates, times and counts alone', () => {
    const text = '3 sessions on Dec 14, 2026 at 9:00 AM: 818.5 hours, 613 billable, room 12, 50%.';
    expect(hideAmountsIn(text)).toBe(text);
  });
});
