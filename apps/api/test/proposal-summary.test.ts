import { describe, expect, it } from 'vitest';
import { proposalSummaryHtml, proposalSummaryRows, proposalSummaryText } from '@vitalhis/shared';

const session = (over: object = {}) => ({ weekday: 2, everyWeeks: 1 as const, start: '18:00', end: '19:00', serviceName: 'Speech Therapy', staffName: 'Ann Smith', ...over });

describe('summary to send', () => {
  it('has a row per session in week order, with first names and the month’s sessions and hours', () => {
    expect(
      proposalSummaryRows([
        session({ weekday: 4, start: '11:30', end: '13:00', staffName: null }),
        session({ weekday: 2, everyWeeks: 2 }),
        session({ weekday: 2, start: '09:00', end: '09:45', serviceName: 'OT' }),
      ]),
    ).toEqual([
      ['Tuesday 9 AM–9:45 AM', 'OT', 'Ann', '4 (3 h)'],
      ['Tuesday 6 PM–7 PM, every 2 weeks', 'Speech Therapy', 'Ann', '2 (2 h)'],
      ['Thursday 11:30 AM–1 PM', 'Speech Therapy', 'To be confirmed', '4 (6 h)'],
    ]);
  });

  it('is a table for an email, with names made safe, and lines where only text fits', () => {
    const html = proposalSummaryHtml([session({ serviceName: 'Play <b> & Talk' })]);
    expect(html.match(/<tr>/g)).toHaveLength(2);
    expect(html).toContain('Play &lt;b&gt; &amp; Talk');
    expect(html).not.toContain('Smith');
    expect(proposalSummaryText([session()])).toContain('Tuesday 6 PM–7 PM: Speech Therapy, Ann, 4 (4 h) a month');
  });
});
