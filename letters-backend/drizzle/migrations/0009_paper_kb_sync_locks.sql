-- Migration: PgBouncer transaction-mode safe lease lock table for paper KB sync

CREATE TABLE IF NOT EXISTS paper_kb_sync_locks (
  paper_id INTEGER PRIMARY KEY REFERENCES papers(id) ON DELETE CASCADE,
  lock_token VARCHAR(64) NOT NULL,
  locked_until TIMESTAMP NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
