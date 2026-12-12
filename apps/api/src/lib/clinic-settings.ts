import type { ClinicSettings } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';

/** The clinic's feature switches (one row, made by migration 0032). */
export async function loadClinicSettings(q: DbClient): Promise<ClinicSettings> {
  const { rows } = await q.query<{ where_they_work: boolean; notice_days: number; proposal_hold_days: number }>(
    `SELECT where_they_work, notice_days, proposal_hold_days FROM clinic_settings WHERE id`,
  );
  return { whereTheyWork: rows[0]?.where_they_work ?? false, noticeDays: rows[0]?.notice_days ?? 14, proposalHoldDays: rows[0]?.proposal_hold_days ?? 14 };
}

/**
 * SQL for a therapist's work settings as the checks see them: none while "Where they work" is
 * turned off on the Settings page, so nothing is flagged. Their saved settings are kept.
 */
export const workSettingsSql = (column: string) =>
  `(CASE WHEN (SELECT where_they_work FROM clinic_settings WHERE id) THEN ${column} ELSE '{}'::text[] END)`;
