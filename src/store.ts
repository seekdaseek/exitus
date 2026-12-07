/** SQLite (node:sqlite). Plans, one row per tick, one row per CoinGecko call. */
import { DatabaseSync } from 'node:sqlite'

export interface PlanRow {
  id: number
  mint: string
  symbol: string
  pool: string
  pool_name: string
  decimals: number
  token_program: string
  mode: 'shadow' | 'live'
  status: 'active' | 'finished' | 'cancelled'
  amount_raw: string
  remaining_raw: string
  floor_usd: number
  participation: number
  max_impact: number
  start_ms: number
  deadline_ms: number
  tick_ms: number
  min_slice_usd: number
  created_ms: number
  start_price_usd: number
  start_liquidity_usd: number
  oneshot_json: string
  final_json: string | null
  label: string
  wave: number
  /** sizing rule version the plan ran under; rule 1 over-sold on truncated windows and is invalid */
  rule: number
  invalid_reason: string | null
  /** sha256 of the cancel token of a plan made through the public form or MCP; null for wave runs (only the operator cancels those) */
  owner_hash: string | null
  /** set when the plan was started although a one-shot sale was already within the loss limit (F1): the stated reason */
  oneshot_override: string | null
}

export interface TickRow {
  id: number
  plan_id: number
  ts: number
  action: string
  reason: string
  size_raw: string
  size_usd: number
  quote_out_usd: number | null
  quote_impact: number | null
  price_usd: number | null
  inputs_json: string
  invalid: number
}

export class Store {
  db: DatabaseSync
  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS plans (
        id INTEGER PRIMARY KEY AUTOINCREMENT, mint TEXT NOT NULL, symbol TEXT NOT NULL, pool TEXT NOT NULL, pool_name TEXT NOT NULL,
        decimals INTEGER NOT NULL, token_program TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL,
        amount_raw TEXT NOT NULL, remaining_raw TEXT NOT NULL, floor_usd REAL NOT NULL, participation REAL NOT NULL, max_impact REAL NOT NULL,
        start_ms INTEGER NOT NULL, deadline_ms INTEGER NOT NULL, tick_ms INTEGER NOT NULL, min_slice_usd REAL NOT NULL, created_ms INTEGER NOT NULL,
        start_price_usd REAL NOT NULL, start_liquidity_usd REAL NOT NULL, oneshot_json TEXT NOT NULL, final_json TEXT, label TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS ticks (
        id INTEGER PRIMARY KEY AUTOINCREMENT, plan_id INTEGER NOT NULL, ts INTEGER NOT NULL, action TEXT NOT NULL, reason TEXT NOT NULL,
        size_raw TEXT NOT NULL, size_usd REAL NOT NULL, quote_out_usd REAL, quote_impact REAL, price_usd REAL, inputs_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ticks_plan ON ticks(plan_id, ts);
      CREATE TABLE IF NOT EXISTS schedule (id INTEGER PRIMARY KEY AUTOINCREMENT, wave INTEGER NOT NULL, at_ms INTEGER NOT NULL, hours REAL NOT NULL, done_ms INTEGER, error TEXT);
      CREATE TABLE IF NOT EXISTS calls (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, endpoint TEXT NOT NULL, status INTEGER NOT NULL, ms INTEGER NOT NULL);
    `)
    this.migrate()
  }

  private migrate() {
    const cols = this.db.prepare('PRAGMA table_info(plans)').all() as Array<{ name: string }>
    if (!cols.some((c) => c.name === 'wave')) this.db.exec('ALTER TABLE plans ADD COLUMN wave INTEGER NOT NULL DEFAULT 1')
    // plans that exist before this column ran under rule 1
    if (!cols.some((c) => c.name === 'rule')) this.db.exec('ALTER TABLE plans ADD COLUMN rule INTEGER NOT NULL DEFAULT 1')
    if (!cols.some((c) => c.name === 'oneshot_override')) this.db.exec('ALTER TABLE plans ADD COLUMN oneshot_override TEXT')
    if (!cols.some((c) => c.name === 'owner_hash')) this.db.exec('ALTER TABLE plans ADD COLUMN owner_hash TEXT')
    if (!cols.some((c) => c.name === 'invalid_reason')) this.db.exec('ALTER TABLE plans ADD COLUMN invalid_reason TEXT')
    const tcols = this.db.prepare('PRAGMA table_info(ticks)').all() as Array<{ name: string }>
    if (!tcols.some((c) => c.name === 'invalid')) this.db.exec('ALTER TABLE ticks ADD COLUMN invalid INTEGER NOT NULL DEFAULT 0')
  }
  /**
   * Plans that ran under an older sizing rule: cancel the active ones, mark every tick of every one invalid, keep all rows.
   * Idempotent. Returns the plan ids it touched this call.
   */
  invalidateOldRules(currentRule: number, reason: string, nowMs: number, finalOf: (id: number) => unknown): number[] {
    const old = this.db.prepare('SELECT id FROM plans WHERE rule < ? AND (invalid_reason IS NULL OR status = ?)').all(currentRule, 'active') as Array<{ id: number }>
    const stamp = `${reason} (${new Date(nowMs).toISOString()})`
    for (const { id } of old) {
      // what the retired rule did is kept as the plan's final record (computed before its ticks are flagged), labelled invalid
      this.db.prepare('UPDATE plans SET final_json = ? WHERE id = ? AND final_json IS NULL').run(JSON.stringify({ invalid: true, reason, retiredRuleReport: finalOf(id) }), id)
      this.db.prepare('UPDATE ticks SET invalid = 1 WHERE plan_id = ?').run(id)
      this.db.prepare("UPDATE plans SET invalid_reason = COALESCE(invalid_reason, ?), status = CASE WHEN status = 'active' THEN 'cancelled' ELSE status END WHERE id = ?").run(stamp, id)
    }
    return old.map((o) => o.id)
  }
  addSchedule(wave: number, atMs: number, hours: number) {
    this.db.prepare('INSERT INTO schedule(wave,at_ms,hours) VALUES (?,?,?)').run(wave, atMs, hours)
  }
  schedules() {
    return this.db.prepare('SELECT * FROM schedule ORDER BY at_ms').all() as unknown as Array<{ id: number; wave: number; at_ms: number; hours: number; done_ms: number | null; error: string | null }>
  }
  dueSchedules(nowMs: number) {
    return this.schedules().filter((s) => s.done_ms === null && s.error === null && s.at_ms <= nowMs)
  }
  /** atomic claim: true for exactly one caller */
  claimSchedule(id: number, nowMs: number): boolean {
    const r = this.db.prepare('UPDATE schedule SET done_ms = ? WHERE id = ? AND done_ms IS NULL AND error IS NULL').run(nowMs, id)
    return Number(r.changes) === 1
  }
  markSchedule(id: number, doneMs: number | null, error: string | null) {
    this.db.prepare('UPDATE schedule SET done_ms = ?, error = ? WHERE id = ?').run(doneMs, error, id)
  }

  logCall = (e: { ts: number; endpoint: string; status: number; ms: number }) => {
    this.db.prepare('INSERT INTO calls(ts,endpoint,status,ms) VALUES (?,?,?,?)').run(e.ts, e.endpoint, e.status, e.ms)
  }

  insertPlan(p: Omit<PlanRow, 'id'>): number {
    const cols = Object.keys(p) as Array<keyof typeof p>
    const r = this.db.prepare(`INSERT INTO plans(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => p[c] as never))
    return Number(r.lastInsertRowid)
  }
  plan(id: number): PlanRow | undefined {
    return this.db.prepare('SELECT * FROM plans WHERE id = ?').get(id) as PlanRow | undefined
  }
  plans(): PlanRow[] {
    return this.db.prepare('SELECT * FROM plans ORDER BY id').all() as unknown as PlanRow[]
  }
  /** user plans (wave 0) still running */
  activeUserPlans(): number {
    return Number((this.db.prepare("SELECT COUNT(*) AS n FROM plans WHERE wave = 0 AND status = 'active'").get() as { n: number }).n)
  }
  activePlans(): PlanRow[] {
    return this.db.prepare("SELECT * FROM plans WHERE status = 'active' ORDER BY id").all() as unknown as PlanRow[]
  }
  setRemaining(id: number, remaining: bigint) {
    this.db.prepare('UPDATE plans SET remaining_raw = ? WHERE id = ?').run(remaining.toString(), id)
  }
  finish(id: number, status: 'finished' | 'cancelled', final: unknown) {
    this.db.prepare('UPDATE plans SET status = ?, final_json = ? WHERE id = ?').run(status, JSON.stringify(final), id)
  }
  insertTick(t: Omit<TickRow, 'id' | 'invalid'>) {
    this.db.prepare('INSERT INTO ticks(plan_id,ts,action,reason,size_raw,size_usd,quote_out_usd,quote_impact,price_usd,inputs_json) VALUES (?,?,?,?,?,?,?,?,?,?)').run(
      t.plan_id, t.ts, t.action, t.reason, t.size_raw, t.size_usd, t.quote_out_usd, t.quote_impact, t.price_usd, t.inputs_json,
    )
  }
  ticks(planId: number, limit = 200, offset = 0): TickRow[] {
    return this.db.prepare('SELECT * FROM ticks WHERE plan_id = ? ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?').all(planId, limit, offset) as unknown as TickRow[]
  }
  allTicks(planId: number): TickRow[] {
    return this.db.prepare('SELECT * FROM ticks WHERE plan_id = ? ORDER BY ts, id').all(planId) as unknown as TickRow[]
  }
  lastTickTs(planId: number): number | null {
    const r = this.db.prepare('SELECT MAX(ts) AS m FROM ticks WHERE plan_id = ?').get(planId) as { m: number | null }
    return r.m
  }
  soldSince(planId: number, sinceMs: number): number {
    const r = this.db.prepare("SELECT COALESCE(SUM(size_usd),0) AS s FROM ticks WHERE plan_id = ? AND action = 'sell' AND ts > ?").get(planId, sinceMs) as { s: number }
    return r.s
  }
  callStats(sinceMs: number) {
    return this.db.prepare('SELECT endpoint, COUNT(*) AS n, SUM(status NOT BETWEEN 200 AND 299) AS errors FROM calls WHERE ts > ? GROUP BY endpoint').all(sinceMs)
  }
}
