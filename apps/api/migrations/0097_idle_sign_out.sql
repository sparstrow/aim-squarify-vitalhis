-- 0097_idle_sign_out: minutes without activity before someone is signed out (clinic setting idleSignOutMinutes).
-- 0 = off: no time limit at all, so the longest sign-in (SESSION_MAX_HOURS) doesn't apply either.
ALTER TABLE clinic_settings ADD COLUMN idle_sign_out_minutes integer NOT NULL DEFAULT 15
  CHECK (idle_sign_out_minutes = 0 OR idle_sign_out_minutes BETWEEN 15 AND 720);
