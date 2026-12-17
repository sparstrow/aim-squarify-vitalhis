import type { AssistantCoverage, ClinicSettings } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';

/** The clinic's feature switches (one row, made by migration 0032). */
export async function loadClinicSettings(q: DbClient): Promise<ClinicSettings> {
  const { rows } = await q.query<{ where_they_work: boolean; notice_days: number; proposal_hold_days: number; assistant_coverage: AssistantCoverage; siblings_together: boolean; ai_chat: boolean }>(
    `SELECT where_they_work, notice_days, proposal_hold_days, assistant_coverage, siblings_together, ai_chat FROM clinic_settings WHERE id`,
  );
  return {
    whereTheyWork: rows[0]?.where_they_work ?? false,
    noticeDays: rows[0]?.notice_days ?? 14,
    proposalHoldDays: rows[0]?.proposal_hold_days ?? 14,
    assistantCoverage: rows[0]?.assistant_coverage ?? 'whole',
    siblingsTogether: rows[0]?.siblings_together ?? true,
    aiChat: rows[0]?.ai_chat ?? false,
  };
}

/**
 * SQL for a therapist's work settings as the checks see them: none while "Where they work" is
 * turned off on the Settings page, so nothing is flagged. Their saved settings are kept.
 */
export const workSettingsSql = (column: string) =>
  `(CASE WHEN (SELECT where_they_work FROM clinic_settings WHERE id) THEN ${column} ELSE '{}'::text[] END)`;
