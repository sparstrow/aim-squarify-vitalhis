-- 0091_chat: Team chat. One-to-one chats and groups between people who sign in to the app, with
-- replies, mentions, reactions and shared records (appointments, clients, staff). Messages are PHI:
-- they are soft-deleted, an edit keeps the earlier text, and nothing here is copied into a phone alert.

CREATE TABLE chats (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind            text NOT NULL CHECK (kind IN ('direct', 'group')),
  name            text CHECK (btrim(name) <> '' AND length(name) <= 80),
  -- The two people of a one-to-one chat, lowest id first, so there is only ever one between them.
  direct_key      text UNIQUE,
  created_by      uuid NOT NULL REFERENCES users (id),
  last_message_at timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz,
  CONSTRAINT chats_kind_fields CHECK ((kind = 'direct') = (direct_key IS NOT NULL) AND (kind = 'group') = (name IS NOT NULL))
);
CREATE INDEX chats_created_by_idx ON chats (created_by);
CREATE TRIGGER chats_set_updated_at BEFORE UPDATE ON chats FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- seq is the order of messages, and what "read up to here" points at.
CREATE TABLE chat_messages (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq            bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  chat_id        uuid NOT NULL REFERENCES chats (id),
  author_user_id uuid NOT NULL REFERENCES users (id),
  body           text NOT NULL DEFAULT '' CHECK (length(body) <= 4000),
  -- "Sam added Priya": what happened and to whom, as ids. Null for something a person wrote.
  event          jsonb,
  reply_to_id    uuid REFERENCES chat_messages (id),
  -- Made by the sender's screen, so sending again after a lost answer doesn't post twice.
  client_key     uuid,
  edited_at      timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  UNIQUE (author_user_id, client_key)
);
CREATE INDEX chat_messages_chat_seq_idx ON chat_messages (chat_id, seq DESC);
CREATE INDEX chat_messages_reply_idx ON chat_messages (reply_to_id) WHERE reply_to_id IS NOT NULL;
CREATE TRIGGER chat_messages_set_updated_at BEFORE UPDATE ON chat_messages FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- What a message said before each edit.
CREATE TABLE chat_message_edits (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  message_id uuid NOT NULL REFERENCES chat_messages (id),
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_message_edits_message_idx ON chat_message_edits (message_id);

-- Someone sees a chat's messages after visible_from_seq (when they joined); left_at ends their access.
CREATE TABLE chat_members (
  chat_id          uuid NOT NULL REFERENCES chats (id),
  user_id          uuid NOT NULL REFERENCES users (id),
  is_admin         boolean NOT NULL DEFAULT false,
  muted            boolean NOT NULL DEFAULT false,
  visible_from_seq bigint NOT NULL DEFAULT 0,
  last_read_seq    bigint NOT NULL DEFAULT 0,
  joined_at        timestamptz NOT NULL DEFAULT now(),
  left_at          timestamptz,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, user_id)
);
CREATE INDEX chat_members_user_idx ON chat_members (user_id) WHERE left_at IS NULL;
CREATE TRIGGER chat_members_set_updated_at BEFORE UPDATE ON chat_members FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Records shared in a message: ids only. What a reader sees of one is worked out for that reader.
-- An appointment is its clockify_time_entries row, as for notes, and follows a re-created session.
CREATE TABLE chat_message_records (
  message_id  uuid NOT NULL REFERENCES chat_messages (id),
  position    smallint NOT NULL,
  entity_type text NOT NULL CHECK (entity_type IN ('appointment', 'client', 'staff')),
  entity_id   uuid NOT NULL,
  PRIMARY KEY (message_id, position)
);
CREATE INDEX chat_message_records_entity_idx ON chat_message_records (entity_type, entity_id);

CREATE TABLE chat_mentions (
  message_id uuid NOT NULL REFERENCES chat_messages (id),
  user_id    uuid NOT NULL REFERENCES users (id),
  PRIMARY KEY (message_id, user_id)
);
CREATE INDEX chat_mentions_user_idx ON chat_mentions (user_id);

-- One reaction per person and message; choosing another replaces it.
CREATE TABLE chat_reactions (
  message_id uuid NOT NULL REFERENCES chat_messages (id),
  user_id    uuid NOT NULL REFERENCES users (id),
  emoji      text NOT NULL CHECK (length(emoji) BETWEEN 1 AND 16),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);
CREATE INDEX chat_reactions_user_idx ON chat_reactions (user_id);

-- Phones and browsers that asked for alerts. The keys only let the server send to that device.
CREATE TABLE push_subscriptions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id),
  endpoint   text NOT NULL UNIQUE CHECK (length(endpoint) <= 1000),
  p256dh     text NOT NULL,
  auth       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_subscriptions_user_idx ON push_subscriptions (user_id);
CREATE TRIGGER push_subscriptions_set_updated_at BEFORE UPDATE ON push_subscriptions FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Everyone who works here may chat and start groups (DEFAULT_GRANTS in packages/shared/src/rbac.ts).
-- Reading chats one isn't in (chat.read_all) is the owner's alone, who always holds everything.
INSERT INTO role_permissions (role, permission)
SELECT r.key, p.permission
  FROM roles r CROSS JOIN (VALUES ('chat.use'), ('chat.create_groups')) AS p (permission)
 WHERE r.key IN ('owner', 'admin', 'admin_no_billing', 'accountant', 'scheduler', 'staff')
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (role, permission) VALUES ('owner', 'chat.read_all') ON CONFLICT DO NOTHING;
