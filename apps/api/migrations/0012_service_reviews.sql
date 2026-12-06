-- 0012_service_reviews: where each service on a client or staff profile came from, how many sessions
-- use it, and notifications for services that sessions added but no session uses any more.

-- source: user = added (or kept) by someone in VitalHIS; sessions = added because Clockify sessions
-- used it (the report fill, or the sync). session_count / last_session_at are refreshed after every
-- sync and change (clockify/service-usage.ts). A sessions-added service with no sessions needs review.
ALTER TABLE client_services
  ADD COLUMN source text NOT NULL DEFAULT 'user' CHECK (source IN ('user', 'sessions')),
  ADD COLUMN session_count integer NOT NULL DEFAULT 0,
  ADD COLUMN last_session_at timestamptz;
ALTER TABLE staff_services
  ADD COLUMN source text NOT NULL DEFAULT 'user' CHECK (source IN ('user', 'sessions')),
  ADD COLUMN session_count integer NOT NULL DEFAULT 0,
  ADD COLUMN last_session_at timestamptz;

-- Rows the report fill added carry no user.
UPDATE client_services SET source = 'sessions' WHERE created_by IS NULL;
UPDATE staff_services SET source = 'sessions' WHERE created_by IS NULL;

-- Clinic-wide notifications. Today one kind: service_review (a sessions-added service no session
-- uses any more). Ties a client to a service, so PHI: reads are audited, rows are never deleted.
-- Closed for everyone when resolved (removed, kept, in use again, or the profile is gone); each user
-- can also dismiss it for themselves (notification_dismissals). Both are kept as history.
CREATE TABLE notifications (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES clockify_workspaces (id),
  kind         text NOT NULL CHECK (kind IN ('service_review')),
  subject_type text NOT NULL CHECK (subject_type IN ('client', 'staff')),
  subject_id   uuid NOT NULL,
  service_id   uuid NOT NULL REFERENCES services (id),
  resolved_at  timestamptz,
  resolution   text CHECK (resolution IN ('removed', 'kept', 'in_use_again', 'gone')),
  resolved_by  uuid REFERENCES users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz,
  CHECK ((resolved_at IS NULL) = (resolution IS NULL))
);
-- At most one open notification per profile and service.
CREATE UNIQUE INDEX notifications_open_key ON notifications (kind, subject_type, subject_id, service_id) WHERE resolved_at IS NULL;
CREATE INDEX notifications_created_idx ON notifications (created_at DESC);

CREATE TRIGGER notifications_set_updated_at
  BEFORE UPDATE ON notifications
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE notification_dismissals (
  notification_id uuid NOT NULL REFERENCES notifications (id),
  user_id         uuid NOT NULL REFERENCES users (id),
  dismissed_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notification_id, user_id)
);
