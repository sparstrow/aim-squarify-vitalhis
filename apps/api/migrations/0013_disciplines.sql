-- 0013_disciplines: disciplines (ABA, Speech, OT, ...) as categories for services. Ours only, clinic-wide,
-- not in Clockify. Not PHI. Removing one sets deleted_at and clears it from its services.
CREATE TABLE disciplines (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL CHECK (btrim(name) <> ''),
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE UNIQUE INDEX disciplines_name_key ON disciplines (lower(name)) WHERE deleted_at IS NULL;

CREATE TRIGGER disciplines_set_updated_at
  BEFORE UPDATE ON disciplines
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE services ADD COLUMN discipline_id uuid REFERENCES disciplines (id);
CREATE INDEX services_discipline_idx ON services (discipline_id);

INSERT INTO disciplines (name) VALUES ('ABA'), ('Speech'), ('OT');

-- Start existing client services off by name. A name that mentions two disciplines (such as
-- "Cancellation Fee - OT/SLP") is left unset, as is anything without a clear marker.
UPDATE services s SET discipline_id = d.id
  FROM disciplines d
 WHERE s.kind = 'client'
   AND d.name = CASE
         WHEN s.name ~* '\mABA\M' AND s.name !~* '\m(OT|SLP)\M|speech|occupational' THEN 'ABA'
         WHEN s.name ~* 'speech|\mSLP\M' AND s.name !~* '\m(OT|ABA)\M|occupational' THEN 'Speech'
         WHEN s.name ~* 'occupational|\mOT\M' AND s.name !~* '\m(SLP|ABA)\M|speech' THEN 'OT'
       END;
