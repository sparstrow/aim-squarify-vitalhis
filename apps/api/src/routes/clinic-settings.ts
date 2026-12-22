import type { FastifyInstance } from 'fastify';
import { clinicSettingsUpdateSchema, type ClinicSettings } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requireAuth, requirePermission, requireAllPermissions } from '../auth/plugin.ts';
import { loadClinicSettings } from '../lib/clinic-settings.ts';
import { genderPairs } from '../lib/gender-rule.ts';

/**
 * Settings page: clinic-wide switches that turn features on or off. Everyone signed in can read
 * them (the app hides what's off); owners and admins (users.manage) change them. Not PHI; each
 * change is audited with the names of the switches changed.
 */
export async function clinicSettingsRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const manage = requireAllPermissions(db, ['users.manage', 'settings.access']);

  app.get('/api/settings', { preHandler: requireAuth }, async () => loadClinicSettings(db));

  app.put('/api/settings', { preHandler: manage }, async (req) => {
    const body = clinicSettingsUpdateSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      await tx.query(`SELECT 1 FROM clinic_settings WHERE id FOR UPDATE`);
      const cur = await loadClinicSettings(tx);
      const next: ClinicSettings = { ...cur, ...body };
      const changed = (Object.keys(next) as (keyof ClinicSettings)[]).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(cur[k]));
      if (changed.length === 0) return cur;
      await tx.query(
        `UPDATE clinic_settings SET where_they_work = $1, notice_days = $2, proposal_hold_days = $3, assistant_coverage = $4, siblings_together = $5, ai_chat = $6, name_rules = $8, status_billing = $9, auto_session_weeks = $10, travel_gap_minutes = $11, gender_rule = $12, check_hours = $13, check_work_location = $14, check_pending_time_off = $15, check_client_availability = $16, warning_weeks = $17, goal_tolerance_minutes = $18, proposal_check_weeks = $19, resume_reminder_days = $20, leaving_soon_days = $21, hours_end_soon_days = $22, regular_weeks = $23, mark_time_off_sessions = $24, updated_at = now(), updated_by = $7 WHERE id`,
        [next.whereTheyWork, next.noticeDays, next.proposalHoldDays, next.assistantCoverage, next.siblingsTogether, next.aiChat, req.auth!.user.id, JSON.stringify(next.nameRules), JSON.stringify(next.statusBilling), next.autoSessionWeeks, next.travelGapMinutes, next.genderRule, next.checkHours, next.checkWorkLocation, next.checkPendingTimeOff, next.checkClientAvailability, next.warningWeeks, next.goalToleranceMinutes, next.proposalCheckWeeks, next.resumeReminderDays, next.leavingSoonDays, next.hoursEndSoonDays, next.regularWeeks, next.markTimeOffSessions],
      );
      // Turning the gender rule on flags sessions already planned: counted again here, at the moment of saving.
      const flagged = changed.includes('genderRule') && next.genderRule ? (await genderPairs(tx, config.timeZone, config.clockify.workspaceIds, { kind: 'all' })).impact : null;
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'settings.updated',
        outcome: 'success',
        entityType: 'clinic_settings',
        // Name rules and cancellation policy are service/status names (not PHI), but only the switch values are kept here.
        metadata: { changed, ...Object.fromEntries(changed.filter((k) => k !== 'nameRules' && k !== 'statusBilling').map((k) => [k, next[k]])), ...(flagged ? { flagged } : {}) },
      });
      return next;
    });
  });
}
