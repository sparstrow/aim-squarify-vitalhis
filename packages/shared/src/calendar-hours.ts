/**
 * Which hours a calendar with a time grid opens on, so no session is below the screen while empty
 * hours fill the top. Full day brings the rest back.
 */

/** Full day, widened to fit any session outside it. */
export const FULL_DAY: readonly [number, number] = [7, 20];
/** Fewer hours than this would stretch a short day over the whole screen. */
export const MIN_FITTED_HOURS = 8;

/** A session's start and end, in minutes after midnight. */
export type MinuteSpan = readonly [from: number, to: number];

/** [first hour, hour it ends at) for Full day. */
export function fullDayHours(spans: readonly MinuteSpan[]): [number, number] {
  let [start, end] = FULL_DAY;
  for (const [from, to] of spans) {
    start = Math.min(start, Math.floor(from / 60));
    end = Math.max(end, Math.ceil(to / 60));
  }
  return [Math.max(0, start), Math.min(24, end)];
}

/**
 * The hours that hold sessions, with a free hour on both sides where there is `room` for it (how many
 * hours fit on screen at a readable height). With no sessions there is nothing to fit: the full day.
 */
export function fittedHours(spans: readonly MinuteSpan[], room = 24): [number, number] {
  if (!spans.length) return fullDayHours(spans);
  let start = Math.max(0, Math.floor(Math.min(...spans.map((s) => s[0])) / 60));
  let end = Math.min(24, Math.ceil(Math.max(...spans.map((s) => s[1])) / 60));
  if (end - start < room && start > 0) start--;
  if (end - start < room && end < 24) end++;
  const least = Math.min(MIN_FITTED_HOURS, room);
  while (end - start < least) {
    if (end < FULL_DAY[1]) end++;
    else if (start > 0) start--;
    else end++;
  }
  return [start, end];
}
