-- 0061_name_rules: how the app reads Clockify service and tag names, as a clinic setting instead of
-- fixed in code: the therapist assistant's service, which services and tags mean a cancelled session,
-- other fee services, and the words and tags that say a session's setting (Clinic, In-home…).
-- Validated by nameRulesSchema (packages/shared/src/name-rules.ts). The default is what the code
-- read before, so nothing changes until the clinic edits them. Service and tag names only; not PHI.

ALTER TABLE clinic_settings
  ADD COLUMN name_rules jsonb NOT NULL DEFAULT '{
    "assistantService": "Therapy Assistance",
    "cancellationServices": ["Cancellation fee"],
    "cancellationTags": ["Cancel"],
    "feeServices": ["Late pick-up", "Late pickup"],
    "settingWords": {"clinic": ["Clinic"], "in_home": ["In-home", "Inhome"], "online": ["Online"], "community": [], "school": []},
    "settingTags": {"clinic": [], "in_home": [], "online": [], "community": ["Community"], "school": ["School"]}
  }'::jsonb
  CHECK (jsonb_typeof(name_rules) = 'object');
