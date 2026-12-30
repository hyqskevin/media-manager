-- Transactional delivery buffer; producers insert within their own transaction.
BEGIN;
CREATE TABLE event_outbox (
    event_id UUID PRIMARY KEY,
    channel TEXT NOT NULL,
    source TEXT NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL,
    payload JSONB NOT NULL,
    published_at TIMESTAMPTZ,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_event_outbox_pending ON event_outbox (created_at) WHERE published_at IS NULL;
COMMIT;
