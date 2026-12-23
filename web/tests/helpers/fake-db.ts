// ---------------------------------------------------------------------------
// A small in-memory stand-in for the Supabase query builder, for the Phase 2 sales tests.
// It supports the calls the sales routes make: select / insert / update / delete / upsert with
// eq, neq, in, gte, gt, lte, lt, ilike, or (ilike clauses), is, not('x','is',null), order, limit, range, maybeSingle and single.
// Unique columns (per table) refuse a second row with code 23505, like Postgres.
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;
type Filter = (r: Row) => boolean;

export interface FakeDb {
  tables: Record<string, Row[]>;
  unique: Record<string, string[][]>;
  from: (table: string) => Builder;
}

let seq = 0;
const newId = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

class Builder implements PromiseLike<{ data: unknown; error: unknown }> {
  private filters: Filter[] = [];
  private op: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select';
  private payload: Row[] = [];
  private change: Row = {};
  private orderBy: { col: string; asc: boolean }[] = [];
  private max = Infinity;
  private skip = 0;
  private mode: 'many' | 'single' | 'maybe' = 'many';
  private onConflict: string[] = [];

  constructor(private db: FakeDb, private table: string) {}

  private rows() {
    return (this.db.tables[this.table] ??= []);
  }
  private head = false;
  select(_cols?: string, opts?: { count?: string; head?: boolean }) {
    if (opts?.head) this.head = true;
    return this;
  }
  insert(rows: Row | Row[]) {
    this.op = 'insert';
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }
  upsert(rows: Row | Row[], opts?: { onConflict?: string }) {
    this.op = 'upsert';
    this.payload = Array.isArray(rows) ? rows : [rows];
    this.onConflict = opts?.onConflict ? opts.onConflict.split(',') : [];
    return this;
  }
  update(change: Row) {
    this.op = 'update';
    this.change = change;
    return this;
  }
  delete() {
    this.op = 'delete';
    return this;
  }
  eq(col: string, v: unknown) {
    this.filters.push((r) => r[col] === v);
    return this;
  }
  neq(col: string, v: unknown) {
    this.filters.push((r) => r[col] !== v);
    return this;
  }
  in(col: string, vs: unknown[]) {
    this.filters.push((r) => vs.includes(r[col]));
    return this;
  }
  gte(col: string, v: string | number) {
    this.filters.push((r) => (r[col] as string | number) >= v);
    return this;
  }
  gt(col: string, v: string | number) {
    this.filters.push((r) => (r[col] as string | number) > v);
    return this;
  }
  lte(col: string, v: string | number) {
    this.filters.push((r) => (r[col] as string | number) <= v);
    return this;
  }
  lt(col: string, v: string | number) {
    this.filters.push((r) => (r[col] as string | number) < v);
    return this;
  }
  /** Case-insensitive LIKE: % and _ are wildcards unless escaped with a backslash. */
  ilike(col: string, pattern: string) {
    let re = '';
    for (let i = 0; i < pattern.length; i++) {
      const c = pattern[i];
      if (c === '\\' && i + 1 < pattern.length) re += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      else if (c === '%') re += '.*';
      else if (c === '_') re += '.';
      else re += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    const rx = new RegExp(`^${re}$`, 'i');
    this.filters.push((r) => typeof r[col] === 'string' && rx.test(r[col] as string));
    return this;
  }
  /** PostgREST or(): only `col.ilike."pattern"` clauses, as the prospect search sends them. */
  or(expr: string) {
    const parts = expr.split(',').map((c) => {
      const m = /^(\w+)\.ilike\."?(.*?)"?$/.exec(c);
      if (!m) throw new Error(`fake-db or(): unsupported clause ${c}`);
      const probe = new Builder(this.db, this.table);
      probe.ilike(m[1], m[2]);
      return (r: Row) => probe.filters.every((fn) => fn(r));
    });
    this.filters.push((r) => parts.some((fn) => fn(r)));
    return this;
  }
  is(col: string, v: null) {
    this.filters.push((r) => (r[col] ?? null) === v);
    return this;
  }
  not(col: string, op: string, v: unknown) {
    if (op === 'is' && v === null) this.filters.push((r) => r[col] != null);
    return this;
  }
  order(col: string, opts?: { ascending?: boolean }) {
    this.orderBy.push({ col, asc: opts?.ascending !== false });
    return this;
  }
  limit(n: number) {
    this.max = n;
    return this;
  }
  range(from: number, to: number) {
    this.skip = from;
    this.max = to - from + 1;
    return this;
  }
  maybeSingle() {
    this.mode = 'maybe';
    return this;
  }
  single() {
    this.mode = 'single';
    return this;
  }

  private clash(row: Row, ignore?: Row): boolean {
    return (this.db.unique[this.table] ?? []).some((cols) =>
      this.rows().some((r) => r !== ignore && cols.every((c) => row[c] != null && r[c] === row[c]))
    );
  }

  private run(): { data: unknown; error: unknown } {
    const match = (r: Row) => this.filters.every((f) => f(r));
    let out: Row[] = [];
    if (this.op === 'select') {
      out = this.rows().filter(match);
    } else if (this.op === 'insert' || this.op === 'upsert') {
      for (const p of this.payload) {
        const row: Row = { id: newId(), created_at: new Date().toISOString(), ...p };
        if (this.op === 'upsert' && this.onConflict.length) {
          const existing = this.rows().find((r) => this.onConflict.every((c) => r[c] === row[c]));
          if (existing) {
            Object.assign(existing, p);
            out.push(existing);
            continue;
          }
        }
        if (this.clash(row)) return { data: null, error: { code: '23505', message: 'duplicate key value' } };
        this.rows().push(row);
        out.push(row);
      }
    } else if (this.op === 'update') {
      out = this.rows().filter(match);
      for (const r of out) if (this.clash({ ...r, ...this.change }, r)) return { data: null, error: { code: '23505', message: 'duplicate key value' } };
      for (const r of out) Object.assign(r, this.change);
    } else {
      out = this.rows().filter(match);
      this.db.tables[this.table] = this.rows().filter((r) => !match(r));
    }
    for (const { col, asc } of [...this.orderBy].reverse()) {
      out = [...out].sort((a, b) => ((a[col] as string) < (b[col] as string) ? -1 : (a[col] as string) > (b[col] as string) ? 1 : 0) * (asc ? 1 : -1));
    }
    out = out.slice(this.skip, this.skip + this.max);
    if (this.head) return { data: null, count: out.length, error: null } as { data: unknown; error: unknown };
    if (this.mode === 'single') return out.length === 1 ? { data: out[0], error: null } : { data: null, error: { code: 'PGRST116', message: 'not one row' } };
    if (this.mode === 'maybe') return { data: out[0] ?? null, error: null };
    // Like the real API: a select returns at most 1,000 rows, whatever limit() or range() asks for
    return { data: this.op === 'select' ? out.slice(0, 1000) : out, error: null };
  }

  then<A = { data: unknown; error: unknown }, B = never>(
    ok?: ((v: { data: unknown; error: unknown }) => A | PromiseLike<A>) | null,
    fail?: ((e: unknown) => B | PromiseLike<B>) | null
  ): PromiseLike<A | B> {
    return Promise.resolve(this.run()).then(ok, fail);
  }
}

export function fakeDb(tables: Record<string, Row[]> = {}, unique: Record<string, string[][]> = {}): FakeDb {
  const db: FakeDb = { tables, unique, from: (table: string) => new Builder(db, table) };
  return db;
}
