-- 0107_discipline_goals: families agree a weekly amount per discipline (all of ABA), and split it over
-- its services (clinic, in-home, online) as it suits the week. So a goal is for a discipline, or for one
-- service when that service has no discipline.
--
-- Existing goals move to their service's discipline. Where a client had goals for several services of a
-- discipline at the same time, they become one goal per stretch of dates with the amounts added up; the
-- old rows stay, soft-deleted. Supervision is counted by the month from the hours recorded, never against
-- a weekly goal, so a goal for a supervision service is soft-deleted too.

ALTER TABLE client_goals
  ALTER COLUMN service_id DROP NOT NULL,
  ADD COLUMN discipline_id uuid REFERENCES disciplines (id);

CREATE TEMP TABLE goal_services ON COMMIT DROP AS
SELECT s.id, d.id AS discipline_id,
       EXISTS (SELECT 1
                 FROM clinic_settings c,
                      jsonb_array_elements_text(coalesce(c.name_rules -> 'supervisionServices', '["ABA Supervision"]')) p
                WHERE btrim(regexp_replace(lower(p), '[^[:alnum:]]+', ' ', 'g')) <> ''
                  AND btrim(regexp_replace(lower(s.name), '[^[:alnum:]]+', ' ', 'g')) LIKE btrim(regexp_replace(lower(p), '[^[:alnum:]]+', ' ', 'g')) || '%') AS supervision
  FROM services s
  LEFT JOIN disciplines d ON d.id = s.discipline_id AND d.deleted_at IS NULL;

UPDATE client_goals g SET deleted_at = now()
  FROM goal_services s WHERE s.id = g.service_id AND s.supervision AND g.deleted_at IS NULL;

-- `until` is the first day it no longer counts.
CREATE TEMP TABLE goal_moves ON COMMIT DROP AS
SELECT g.id, g.client_id, s.discipline_id, g.unit, g.amount, g.session_minutes, g.note, g.starts_on, coalesce(g.ends_on + 1, 'infinity'::date) AS until
  FROM client_goals g JOIN goal_services s ON s.id = g.service_id
 WHERE g.deleted_at IS NULL AND s.discipline_id IS NOT NULL;

CREATE TEMP TABLE goal_merges ON COMMIT DROP AS
SELECT DISTINCT a.client_id, a.discipline_id
  FROM goal_moves a
  JOIN goal_moves b ON b.client_id = a.client_id AND b.discipline_id = a.discipline_id AND b.id <> a.id AND b.starts_on < a.until AND a.starts_on < b.until;

UPDATE client_goals g SET discipline_id = m.discipline_id, service_id = NULL
  FROM goal_moves m
 WHERE m.id = g.id AND NOT EXISTS (SELECT 1 FROM goal_merges x WHERE x.client_id = m.client_id AND x.discipline_id = m.discipline_id);

INSERT INTO client_goals (client_id, discipline_id, unit, amount, session_minutes, starts_on, ends_on, note)
SELECT e.client_id, e.discipline_id,
       CASE WHEN bool_and(m.unit = 'sessions') THEN 'sessions' ELSE 'hours' END,
       least(80, CASE WHEN bool_and(m.unit = 'sessions') THEN sum(m.amount)
                      ELSE ceil(sum(CASE WHEN m.unit = 'hours' THEN m.amount ELSE m.amount * coalesce(m.session_minutes, 60) / 60.0 END) * 4) / 4 END),
       CASE WHEN count(DISTINCT coalesce(m.session_minutes, 0)) = 1 THEN min(m.session_minutes) END,
       e.day, CASE WHEN e.next = 'infinity' THEN NULL ELSE e.next - 1 END,
       nullif(btrim(left(string_agg(DISTINCT m.note, '; '), 200)), '')
  FROM (SELECT x.client_id, x.discipline_id, x.day, lead(x.day) OVER (PARTITION BY x.client_id, x.discipline_id ORDER BY x.day) AS next
          FROM (SELECT client_id, discipline_id, starts_on AS day FROM goal_moves UNION SELECT client_id, discipline_id, until FROM goal_moves) x
          JOIN goal_merges USING (client_id, discipline_id)) e
  JOIN goal_moves m ON m.client_id = e.client_id AND m.discipline_id = e.discipline_id AND m.starts_on <= e.day AND m.until >= e.next
 WHERE e.next IS NOT NULL
 GROUP BY e.client_id, e.discipline_id, e.day, e.next;

UPDATE client_goals g SET deleted_at = now()
  FROM goal_moves m JOIN goal_merges x ON x.client_id = m.client_id AND x.discipline_id = m.discipline_id
 WHERE m.id = g.id;

ALTER TABLE client_goals ADD CONSTRAINT client_goals_for_check CHECK (num_nonnulls(service_id, discipline_id) = 1);
CREATE INDEX client_goals_discipline_idx ON client_goals (client_id, discipline_id, starts_on) WHERE deleted_at IS NULL;
