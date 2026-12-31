import type { FastifyInstance } from 'fastify';
import { clinicSettingsUpdateSchema, groupAccountPreviewRequestSchema, type ClinicSettings, type GroupAccountImpact } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requireAuth, requirePermission, requireAllPermissions } from '../auth/plugin.ts';
import { loadClinicSettings } from '../lib/clinic-settings.ts';
import { HttpError } from '../lib/errors.ts';
import { genderPairs } from '../lib/gender-rule.ts';
import { groupAccountImpact } from '../lib/group-accounts.ts';

/**
 * Settings page: clinic-wide switches that turn features on or off. Everyone signed in can read
 * them (the app hides what's off); owners and admins (users.manage) change them. Not PHI; each
 * change is audited with the names of the switches changed.
 */
export async function clinicSettingsRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const manage = requireAllPermissions(db, ['users.manage', 'settings.access']);

  app.get('/api/settings', { preHandler: requireAuth }, async () => loadClinicSettings(db));

  const ws = config.clockify.workspaceIds;

  /** Before an account is taken off the group program list: its sessions ahead that are at the same time as another client's. */
  app.post('/api/settings/group-accounts/preview', { preHandler: manage }, async (req): Promise<GroupAccountImpact> => {
    const { staffId } = groupAccountPreviewRequestSchema.parse(req.body);
    const { rowCount } = await db.query(`SELECT 1 FROM staff WHERE id = $1 AND workspace_id = ANY($2::text[])`, [staffId, ws]);
    if (!rowCount) throw new HttpError(404, 'not_found', 'This account no longer exists. Reload the page.');
    const impact = await groupAccountImpact(db, config.timeZone, staffId);
    await writeAudit(db, {
      ...auditContext(req),
      action: 'settings.group_account_previewed',
      outcome: 'success',
      entityType: 'staff',
      entityId: staffId,
      metadata: { ...impact },
    });
    return impact;
  });

  app.put('/api/settings', { preHandler: manage }, async (req) => {
    const body = clinicSettingsUpdateSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      await tx.query(`SELECT 1 FROM clinic_settings WHERE id FOR UPDATE`);
      const cur = await loadClinicSettings(tx);
      const next: ClinicSettings = { ...cur, ...body };
      const changed = (Object.keys(next) as (keyof ClinicSettings)[]).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(cur[k]));
      if (changed.length === 0) return cur;
      const added = next.groupStaffIds.filter((id) => !cur.groupStaffIds.includes(id));
      if (added.length) {
        const { rowCount } = await tx.query(`SELECT 1 FROM staff WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`, [added, ws]);
        if (rowCount !== added.length) throw new HttpError(400, 'unknown_staff', 'Pick accounts from the staff list.');
      }
      await tx.query(
        `UPDATE clinic_settings SET where_they_work = $1, notice_days = $2, proposal_hold_days = $3, assistant_coverage = $4, siblings_together = $5, ai_chat = $6, name_rules = $8, status_billing = $9, auto_session_weeks = $10, travel_gap_minutes = $11, gender_rule = $12, check_hours = $13, check_work_location = $14, check_pending_time_off = $15, check_client_availability = $16, warning_weeks = $17, goal_tolerance_minutes = $18, proposal_check_weeks = $19, resume_reminder_days = $20, leaving_soon_days = $21, hours_end_soon_days = $22, regular_weeks = $23, mark_time_off_sessions = $24, group_staff_ids = $25::uuid[], idle_sign_out_minutes = $26, mark_client_away_sessions = $27, invoicing = $28, supervision_hours = $29, in_home_travel_minutes = $30, updated_at = now(), updated_by = $7 WHERE id`,
        [next.whereTheyWork, next.noticeDays, next.proposalHoldDays, next.assistantCoverage, next.siblingsTogether, next.aiChat, req.auth!.user.id, JSON.stringify(next.nameRules), JSON.stringify(next.statusBilling), next.autoSessionWeeks, next.travelGapMinutes, next.genderRule, next.checkHours, next.checkWorkLocation, next.checkPendingTimeOff, next.checkClientAvailability, next.warningWeeks, next.goalToleranceMinutes, next.proposalCheckWeeks, next.resumeReminderDays, next.leavingSoonDays, next.hoursEndSoonDays, next.regularWeeks, next.markTimeOffSessions, next.groupStaffIds, next.idleSignOutMinutes, next.markClientAwaySessions, JSON.stringify(next.invoicing), JSON.stringify(next.supervisionHours), next.inHomeTravelMinutes],
      );
      // Turning the gender rule on flags sessions already planned: counted again here, at the moment of saving.
      const flagged = changed.includes('genderRule') && next.genderRule ? (await genderPairs(tx, config.timeZone, config.clockify.workspaceIds, { kind: 'all' })).impact : null;
      // Accounts taken off the group program list: their sessions at the same time are checked again. Counted at the moment of saving.
      const removed = cur.groupStaffIds.filter((id) => !next.groupStaffIds.includes(id));
      const sameTime: GroupAccountImpact = { booked: 0, drafts: 0, standing: 0 };
      for (const id of removed) {
        const i = await groupAccountImpact(tx, config.timeZone, id);
        sameTime.booked += i.booked;
        sameTime.drafts += i.drafts;
        sameTime.standing += i.standing;
      }
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'settings.updated',
        outcome: 'success',
        entityType: 'clinic_settings',
        // Name rules and cancellation policy are service/status names (not PHI), but only the switch values are kept here.
        metadata: { changed, ...Object.fromEntries(changed.filter((k) => k !== 'nameRules' && k !== 'statusBilling' && k !== 'invoicing' && k !== 'supervisionHours').map((k) => [k, next[k]])), ...(flagged ? { flagged } : {}), ...(removed.length ? { sameTime } : {}) },
      });
      return next;
    });
  });
}
