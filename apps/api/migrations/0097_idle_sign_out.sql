-- 0097_idle_sign_out: minutes without activity before someone is signed out (clinic setting idleSignOutMinutes).
-- 0 = never for inactivity; the cap on how long one sign-in lasts (SESSION_MAX_HOURS) still applies.
ALTER TABLE clinic_settings ADD COLUMN idle_sign_out_minutes integer NOT NULL DEFAULT 15
  CHECK (idle_sign_out_minutes = 0 OR idle_sign_out_minutes BETWEEN 5 AND 720);
