-- 0058_ai_chat: Ask VitalHIS, the read-only AI chat. The clinic switch starts off: questions and the
-- records needed to answer them go to an outside AI provider, so an owner turns it on once the clinic
-- has an agreement with that provider. No table: conversations aren't stored.

ALTER TABLE clinic_settings ADD COLUMN ai_chat boolean NOT NULL DEFAULT false;

-- Everyone may ask by default (DEFAULT_GRANTS in packages/shared/src/rbac.ts): answers only ever use
-- what the person can already see. Can be taken away on the Roles & access page.
INSERT INTO role_permissions (role, permission)
VALUES ('owner', 'ai_chat.use'), ('admin', 'ai_chat.use'), ('accountant', 'ai_chat.use'), ('scheduler', 'ai_chat.use'), ('staff', 'ai_chat.use')
ON CONFLICT DO NOTHING;
