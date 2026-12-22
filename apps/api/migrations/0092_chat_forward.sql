-- 0092_chat_forward: a chat message passed on from another chat says "Forwarded". Where it came from is
-- only in the audit log (ids), so passing one on doesn't tell the new chat about the old one.

ALTER TABLE chat_messages ADD COLUMN forwarded boolean NOT NULL DEFAULT false;
