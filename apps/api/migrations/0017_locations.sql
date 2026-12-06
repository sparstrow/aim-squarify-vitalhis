-- 0017_locations: the clinic's locations, units and rooms, with opening hours and holidays.
-- Ours only, not PHI. Sessions link to them through Clockify's "Location" and "Room no." fields:
-- locations.clockify_value and rooms.clockify_value hold what is typed there (matched ignoring case).
-- Changes are audited in application code.

CREATE TABLE locations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 80),
  clockify_value text NOT NULL CHECK (btrim(clockify_value) <> '' AND length(clockify_value) <= 120),
  address        text CHECK (address IS NULL OR length(address) <= 200),
  created_by     uuid REFERENCES users (id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz
);
CREATE UNIQUE INDEX locations_name_key ON locations (lower(name)) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX locations_clockify_value_key ON locations (lower(clockify_value)) WHERE deleted_at IS NULL;
CREATE TRIGGER locations_set_updated_at BEFORE UPDATE ON locations FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- A building or suite within a location (e.g. "Unit 212"). Optional: rooms may sit right under a location.
CREATE TABLE location_units (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id uuid NOT NULL REFERENCES locations (id),
  name        text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 80),
  created_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE UNIQUE INDEX location_units_name_key ON location_units (location_id, lower(name)) WHERE deleted_at IS NULL;
CREATE TRIGGER location_units_set_updated_at BEFORE UPDATE ON location_units FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- capacity: concurrent sessions (a child and their therapist; an assistant, supervisor or dyad is still one).
-- discipline_ids: what the room is for; empty means any. Checked against disciplines in application code.
CREATE TABLE rooms (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id    uuid NOT NULL REFERENCES locations (id),
  unit_id        uuid REFERENCES location_units (id),
  name           text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 80),
  clockify_value text NOT NULL CHECK (btrim(clockify_value) <> '' AND length(clockify_value) <= 120),
  capacity       smallint NOT NULL CHECK (capacity BETWEEN 1 AND 20),
  discipline_ids uuid[] NOT NULL DEFAULT '{}',
  created_by     uuid REFERENCES users (id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz
);
CREATE INDEX rooms_location_idx ON rooms (location_id) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX rooms_clockify_value_key ON rooms (location_id, lower(clockify_value)) WHERE deleted_at IS NULL;
CREATE TRIGGER rooms_set_updated_at BEFORE UPDATE ON rooms FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Weekly opening hours (one span per open day) and holidays. Replaced as a whole by
-- PUT /api/locations/:id/hours; they are settings, not PHI, so replaced rows are deleted.
CREATE TABLE location_hours (
  location_id uuid NOT NULL REFERENCES locations (id),
  weekday     smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  opens       time NOT NULL,
  closes      time NOT NULL,
  PRIMARY KEY (location_id, weekday),
  CHECK (opens < closes)
);

CREATE TABLE location_holidays (
  location_id    uuid NOT NULL REFERENCES locations (id),
  on_date        date NOT NULL,
  name           text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 80),
  repeats_yearly boolean NOT NULL DEFAULT false,
  PRIMARY KEY (location_id, on_date)
);

-- Who can see and change them.
INSERT INTO role_permissions (role, permission) VALUES
  ('owner', 'locations.read'), ('owner', 'locations.edit'),
  ('admin', 'locations.read'), ('admin', 'locations.edit'),
  ('accountant', 'locations.read'),
  ('scheduler', 'locations.read');

-- The clinic as it is today (Clockify values are what to type in "Location" and "Room no.").
WITH l AS (
  INSERT INTO locations (name, clockify_value) VALUES ('Mississauga', 'Mississauga'), ('Brampton', 'Brampton')
  RETURNING id, name
), u AS (
  INSERT INTO location_units (location_id, name)
  SELECT l.id, x.name FROM l, (VALUES ('Unit 212'), ('Unit 215')) AS x (name) WHERE l.name = 'Brampton'
  RETURNING id, name
), d AS (
  SELECT array_agg(id) FILTER (WHERE name IN ('ABA', 'Speech')) AS aba_speech,
         array_agg(id) FILTER (WHERE name = 'ABA') AS aba,
         array_agg(id) FILTER (WHERE name = 'Speech') AS speech,
         array_agg(id) FILTER (WHERE name = 'OT') AS ot
    FROM disciplines WHERE deleted_at IS NULL
)
INSERT INTO rooms (location_id, unit_id, name, clockify_value, capacity, discipline_ids)
SELECT l.id, u.id, r.name, r.value, r.capacity,
       coalesce(CASE r.kind WHEN 'aba_speech' THEN d.aba_speech WHEN 'aba' THEN d.aba WHEN 'speech' THEN d.speech WHEN 'ot' THEN d.ot END, '{}')
  FROM (VALUES
    ('Mississauga', NULL, 'Little Learners Room', 'Little Learners', 3, 'aba_speech'),
    ('Mississauga', NULL, 'Advanced Learners Room', 'Advanced Learners', 4, 'aba_speech'),
    ('Mississauga', NULL, 'Sensory Motor Room', 'Sensory Motor', 2, 'ot'),
    ('Brampton', 'Unit 212', 'Speech Therapy Room', '212 Speech', 2, 'speech'),
    ('Brampton', 'Unit 212', 'Room 1', '212 Room 1', 2, 'aba'),
    ('Brampton', 'Unit 212', 'Room 2', '212 Room 2', 2, 'aba_speech'),
    ('Brampton', 'Unit 212', 'OT space', '212 OT', 2, 'ot'),
    ('Brampton', 'Unit 215', 'Room 1', '215 Room 1', 2, 'aba_speech'),
    ('Brampton', 'Unit 215', 'Room 2', '215 Room 2', 2, 'aba_speech'),
    ('Brampton', 'Unit 215', 'Room 3', '215 Room 3', 2, 'aba_speech'),
    ('Brampton', 'Unit 215', 'Room 4', '215 Room 4', 2, 'aba_speech'),
    ('Brampton', 'Unit 215', 'Room 5', '215 Room 5', 2, 'aba_speech'),
    ('Brampton', 'Unit 215', 'Room 6', '215 Room 6', 2, 'aba_speech'),
    ('Brampton', 'Unit 215', 'Room 7', '215 Room 7', 2, 'aba_speech')
  ) AS r (location, unit, name, value, capacity, kind)
  JOIN l ON l.name = r.location
  LEFT JOIN u ON u.name = r.unit
 CROSS JOIN d;
