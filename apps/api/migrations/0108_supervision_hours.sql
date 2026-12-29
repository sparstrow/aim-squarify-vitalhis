-- 0108_supervision_hours: hours of supervision a client should get a month, by the weekly hours agreed for
-- the discipline (clinic setting; packages/shared/src/supervision.ts). Counted from the hours recorded.
ALTER TABLE clinic_settings
  ADD COLUMN supervision_hours jsonb NOT NULL DEFAULT '{
    "bands": [
      {"limit": "under", "weekHours": 3, "monthHours": 2},
      {"limit": "up_to", "weekHours": 6, "monthHours": 3},
      {"limit": "up_to", "weekHours": 9, "monthHours": 4},
      {"limit": "under", "weekHours": 15, "monthHours": 6}
    ],
    "above": 8
  }' CHECK (jsonb_typeof(supervision_hours) = 'object');
