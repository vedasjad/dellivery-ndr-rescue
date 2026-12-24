import Database from 'better-sqlite3'

export type Db = Database.Database

export function openDb(path: string): Db {
  const db = new Database(path)
  useWal(db)
  db.pragma('synchronous = FULL')
  db.pragma('foreign_keys = ON')
  db.pragma('secure_delete = ON')
  db.transaction(() => migrate(db)).immediate()
  return db
}

function useWal(db: Db) {
  const until = Date.now() + 5_000
  for (;;) {
    try {
      db.pragma('journal_mode = WAL')
      return
    } catch (error) {
      if ((error as { code?: string }).code !== 'SQLITE_BUSY' || Date.now() > until) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
    }
  }
}

function migrate(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      api_key TEXT NOT NULL,
      kind TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS shipments (
      account_id TEXT NOT NULL REFERENCES accounts(id),
      awb TEXT NOT NULL,
      ndr TEXT NOT NULL,
      brand TEXT NOT NULL,
      reason_code TEXT NOT NULL,
      attempted_at TEXT NOT NULL,
      seen_at TEXT NOT NULL,
      PRIMARY KEY (account_id, awb)
    );
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      token TEXT NOT NULL UNIQUE,
      account_id TEXT NOT NULL,
      awb TEXT NOT NULL,
      source TEXT NOT NULL,
      simulated INTEGER NOT NULL DEFAULT 0,
      brand TEXT NOT NULL,
      reason_code TEXT NOT NULL,
      status TEXT NOT NULL,
      status_reason TEXT,
      outcome TEXT,
      language TEXT NOT NULL,
      state TEXT NOT NULL,
      handled_by TEXT NOT NULL DEFAULT 'agent',
      attempted_at TEXT NOT NULL,
      opened_at TEXT NOT NULL,
      first_reply_at TEXT,
      resolved_at TEXT,
      rescued_at TEXT,
      last_customer_at TEXT,
      last_agent_at TEXT,
      reminded_at TEXT,
      FOREIGN KEY (account_id, awb) REFERENCES shipments(account_id, awb)
    );
    CREATE INDEX IF NOT EXISTS conversations_by_awb ON conversations(account_id, awb);
    CREATE INDEX IF NOT EXISTS conversations_by_status ON conversations(status, last_agent_at);
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id TEXT NOT NULL REFERENCES conversations(id),
      author TEXT NOT NULL,
      text TEXT NOT NULL,
      at TEXT NOT NULL,
      gloss TEXT
    );
    CREATE INDEX IF NOT EXISTS messages_by_conversation ON messages(conversation_id, id);
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id TEXT NOT NULL,
      awb TEXT NOT NULL,
      conversation_id TEXT,
      at TEXT NOT NULL,
      type TEXT NOT NULL,
      actor TEXT NOT NULL,
      detail TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS events_by_awb ON events(account_id, awb, id);
    CREATE TABLE IF NOT EXISTS writes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      idempotency_key TEXT NOT NULL UNIQUE,
      account_id TEXT NOT NULL,
      awb TEXT NOT NULL,
      conversation_id TEXT NOT NULL,
      action TEXT NOT NULL,
      payload TEXT NOT NULL,
      actor TEXT NOT NULL,
      status TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      response TEXT,
      created_at TEXT NOT NULL,
      settled_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_pending_write ON writes(account_id, awb, action) WHERE status = 'pending';
    CREATE TABLE IF NOT EXISTS opt_outs (
      phone_hash TEXT PRIMARY KEY,
      at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pincodes (
      pincode TEXT PRIMARY KEY,
      serviceable INTEGER NOT NULL,
      checked_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS locks (
      key TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tms_calls (
      account_id TEXT NOT NULL,
      at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS tms_calls_by_account ON tms_calls(account_id, at);
    CREATE TABLE IF NOT EXISTS llm_calls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id TEXT,
      at TEXT NOT NULL,
      model TEXT NOT NULL,
      prompt TEXT NOT NULL,
      output TEXT,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      cost_inr REAL NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL,
      error TEXT
    );
  `)
  addColumn(db, 'messages', 'gloss')
  addColumn(db, 'accounts', 'last_sync_at')
  addColumn(db, 'messages', 'client_id')
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS messages_by_client_id ON messages(conversation_id, client_id)')
  addColumn(db, 'messages', 'tries', 'INTEGER')
  addColumn(db, 'messages', 'reply_id', 'INTEGER')
  if (addColumn(db, 'messages', 'handled_at')) db.exec(`UPDATE messages SET handled_at = at WHERE author = 'customer'`)
  db.exec(`CREATE INDEX IF NOT EXISTS unhandled_messages ON messages(conversation_id, id) WHERE author = 'customer' AND handled_at IS NULL`)
  addColumn(db, 'accounts', 'blocked_until', 'INTEGER')
  addColumn(db, 'writes', 'check_at')
  addColumn(db, 'messages', 'channel')
  addColumn(db, 'messages', 'spoken')
  addColumn(db, 'messages', 'saw', 'INTEGER')
}

function addColumn(db: Db, table: string, name: string, type = 'TEXT'): boolean {
  const columns = db.pragma(`table_info(${table})`) as { name: string }[]
  if (columns.some((column) => column.name === name)) return false
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`)
  return true
}
