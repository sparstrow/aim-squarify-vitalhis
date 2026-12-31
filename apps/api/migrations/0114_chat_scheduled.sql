-- 0114_chat_scheduled: chat messages written now and sent later. Only their author sees one until it's
-- sent; then it's an ordinary message (message_id). Messages are PHI: deleting one is a soft delete.

CREATE TABLE chat_scheduled_messages (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id          uuid NOT NULL REFERENCES chats (id),
  author_user_id   uuid NOT NULL REFERENCES users (id),
  body             text NOT NULL DEFAULT '' CHECK (length(body) <= 4000),
  mention_user_ids uuid[] NOT NULL DEFAULT '{}',
  reply_to_id      uuid REFERENCES chat_messages (id),
  -- Made by the sender's screen, so scheduling again after a lost answer doesn't do it twice.
  client_key       uuid NOT NULL,
  send_at          timestamptz NOT NULL,
  sent_at          timestamptz,
  message_id       uuid UNIQUE REFERENCES chat_messages (id),
  -- When its time came, the author was no longer in the chat or couldn't use it any more.
  not_sent_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  UNIQUE (author_user_id, client_key),
  CHECK ((sent_at IS NULL) = (message_id IS NULL))
);
CREATE INDEX chat_scheduled_messages_due_idx ON chat_scheduled_messages (send_at) WHERE sent_at IS NULL AND not_sent_at IS NULL AND deleted_at IS NULL;
CREATE INDEX chat_scheduled_messages_chat_idx ON chat_scheduled_messages (chat_id, author_user_id);
CREATE INDEX chat_scheduled_messages_reply_idx ON chat_scheduled_messages (reply_to_id) WHERE reply_to_id IS NOT NULL;
CREATE TRIGGER chat_scheduled_messages_set_updated_at BEFORE UPDATE ON chat_scheduled_messages FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- The records it will share: ids only, as in chat_message_records.
CREATE TABLE chat_scheduled_records (
  scheduled_id uuid NOT NULL REFERENCES chat_scheduled_messages (id),
  position     smallint NOT NULL,
  entity_type  text NOT NULL CHECK (entity_type IN ('appointment', 'client', 'staff')),
  entity_id    uuid NOT NULL,
  PRIMARY KEY (scheduled_id, position)
);
CREATE INDEX chat_scheduled_records_entity_idx ON chat_scheduled_records (entity_type, entity_id);
