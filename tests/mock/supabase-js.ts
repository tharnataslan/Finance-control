/**
 * Supabase falso, em memória + localStorage, usado SOMENTE nos testes de
 * interface (vite.mock.config.ts). Não entra no build de produção.
 * Implementa o subconjunto da API usado pelo app.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

type Row = Record<string, any>;
type DB = Record<string, Row[]>;

const KEY = 'fc-mock-db';
const SESSION_KEY = 'fc-mock-session';
const USER_ID = '11111111-1111-1111-1111-111111111111';

function load(): DB {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '') as DB;
  } catch {
    return { households: [], household_members: [], categories: [], transactions: [], budgets: [], budget_categories: [], recurrences: [], accounts: [], account_snapshots: [] };
  }
}
function save(db: DB) {
  localStorage.setItem(KEY, JSON.stringify(db));
}
const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();

const PK: Record<string, string[]> = {
  budgets: ['household_id', 'month'],
  budget_categories: ['household_id', 'month', 'category_id'],
  household_members: ['household_id', 'user_id'],
};

function withDefaults(table: string, r: Row): Row {
  const base: Row = { ...r };
  if (!PK[table] && !base.id) base.id = uid();
  if (table === 'transactions') {
    base.created_at ??= now();
    base.updated_at = now();
    base.status ??= 'done';
    for (const k of ['payment_method', 'notes', 'from_account_id', 'to_account_id', 'recurrence_id', 'occurrence_date']) base[k] ??= null;
    base.created_by ??= USER_ID;
    if (!(base.amount_cents > 0)) throw { message: 'violates check constraint "transactions_amount_cents_check"' };
    if ((base.kind === 'transfer') !== (base.category_id == null)) throw { message: 'violates check constraint "transactions_check"' };
  }
  if (table === 'categories') {
    base.archived ??= false;
    base.icon ??= 'tag';
    base.color ??= '#257de0';
  }
  if (table === 'accounts') {
    base.archived ??= false;
    for (const k of ['institution', 'investment_type', 'invested_cents']) base[k] ??= null;
  }
  if (table === 'recurrences') {
    base.active ??= true;
    base.generated_until ??= null;
    base.end_date ??= null;
  }
  if (table === 'budgets') base.warn_pct ??= 80;
  return base;
}

function sameKey(table: string, a: Row, b: Row, onConflict?: string) {
  const keys = onConflict ? onConflict.split(',') : PK[table] ?? ['id'];
  return keys.every((k) => a[k] != null && a[k] === b[k]);
}

class Query implements PromiseLike<any> {
  private filters: ((r: Row) => boolean)[] = [];
  private orders: [string, boolean][] = [];
  private rng: [number, number] | null = null;
  private mode: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select';
  private payload: any;
  private opts: any = {};
  private single_: 'single' | 'maybe' | null = null;
  private returning = false;
  private cols = '*';
  private countHead = false;
  private lim: number | null = null;

  constructor(private table: string) {}

  select(cols = '*', opts?: { count?: string; head?: boolean }) {
    if (this.mode !== 'select') this.returning = true;
    this.cols = cols;
    if (opts?.head) this.countHead = true;
    return this;
  }
  insert(rows: any) {
    this.mode = 'insert';
    this.payload = rows;
    return this;
  }
  upsert(rows: any, opts: any = {}) {
    this.mode = 'upsert';
    this.payload = rows;
    this.opts = opts;
    return this;
  }
  update(patch: any) {
    this.mode = 'update';
    this.payload = patch;
    return this;
  }
  delete() {
    this.mode = 'delete';
    return this;
  }
  eq(k: string, v: any) {
    this.filters.push((r) => r[k] === v);
    return this;
  }
  in(k: string, vs: any[]) {
    this.filters.push((r) => vs.includes(r[k]));
    return this;
  }
  gte(k: string, v: any) {
    this.filters.push((r) => r[k] >= v);
    return this;
  }
  order(k: string, o: { ascending?: boolean } = {}) {
    this.orders.push([k, o.ascending !== false]);
    return this;
  }
  range(a: number, b: number) {
    this.rng = [a, b];
    return this;
  }
  limit(n: number) {
    this.lim = n;
    return this;
  }
  single() {
    this.single_ = 'single';
    return this;
  }
  maybeSingle() {
    this.single_ = 'maybe';
    return this;
  }

  private exec(): { data: any; error: any; count?: number } {
    const db = load();
    const t = (db[this.table] ??= []);
    const match = (r: Row) => this.filters.every((f) => f(r));
    let out: Row[] = [];
    try {
      if (this.mode === 'select') {
        out = t.filter(match);
        if (this.table === 'household_members' && this.cols.includes('households(')) {
          out = out.map((m) => ({ households: db.households.find((h) => h.id === m.household_id) }));
        }
        for (const [k, asc] of [...this.orders].reverse()) out.sort((a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0) * (asc ? 1 : -1));
        if (this.rng) out = out.slice(this.rng[0], this.rng[1] + 1);
        if (this.lim != null) out = out.slice(0, this.lim);
        if (this.countHead) return { data: null, error: null, count: out.length };
      } else if (this.mode === 'insert') {
        const rows = (Array.isArray(this.payload) ? this.payload : [this.payload]).map((r: Row) => withDefaults(this.table, r));
        for (const r of rows) {
          if (this.table === 'categories' && t.some((c) => c.household_id === r.household_id && c.kind === r.kind && c.name.toLowerCase() === r.name.toLowerCase()))
            throw { message: 'duplicate key value violates unique constraint "categories_unique_name"' };
          if (t.some((x) => sameKey(this.table, x, r))) throw { message: 'duplicate key value' };
          if (this.table === 'transactions' && r.recurrence_id && t.some((x) => x.recurrence_id === r.recurrence_id && x.occurrence_date === r.occurrence_date))
            throw { message: 'duplicate key value (recurrence_id, occurrence_date)' };
        }
        t.push(...rows);
        out = rows;
      } else if (this.mode === 'upsert') {
        const rows = (Array.isArray(this.payload) ? this.payload : [this.payload]).map((r: Row) => withDefaults(this.table, r));
        for (const r of rows) {
          const i = t.findIndex((x) => sameKey(this.table, x, r, this.opts.onConflict));
          if (i >= 0) {
            if (!this.opts.ignoreDuplicates) t[i] = { ...t[i], ...r, id: t[i].id ?? r.id };
          } else {
            t.push(r);
            out.push(r);
          }
        }
      } else if (this.mode === 'update') {
        for (const r of t) if (match(r)) {
          Object.assign(r, this.payload, this.table === 'transactions' ? { updated_at: now() } : {});
          out.push(r);
        }
      } else if (this.mode === 'delete') {
        const del = t.filter(match);
        if (this.table === 'categories') {
          for (const c of del)
            if (db.transactions.some((x) => x.category_id === c.id) || db.recurrences.some((x) => x.category_id === c.id))
              throw { message: 'update or delete on table "categories" violates foreign key constraint' };
          db.budget_categories = db.budget_categories.filter((b) => !del.some((c) => c.id === b.category_id));
        }
        if (this.table === 'accounts') {
          db.account_snapshots = db.account_snapshots.filter((s) => !del.some((a) => a.id === s.account_id));
          for (const x of db.transactions) {
            if (del.some((a) => a.id === x.from_account_id)) x.from_account_id = null;
            if (del.some((a) => a.id === x.to_account_id)) x.to_account_id = null;
          }
        }
        if (this.table === 'recurrences') for (const x of db.transactions) if (del.some((r) => r.id === x.recurrence_id)) x.recurrence_id = null;
        db[this.table] = t.filter((r) => !match(r));
        out = del;
      }
      save(db);
      notify(this.table);
    } catch (e) {
      return { data: null, error: e };
    }
    const data = this.single_ ? (out[0] ?? null) : this.mode === 'select' || this.returning ? JSON.parse(JSON.stringify(out)) : null;
    if (this.single_ === 'single' && !data) return { data: null, error: { message: 'no rows' } };
    return { data: data && this.single_ ? JSON.parse(JSON.stringify(data)) : data, error: null };
  }

  then<A, B>(ok?: (v: any) => A | PromiseLike<A>, err?: (e: any) => B | PromiseLike<B>): PromiseLike<A | B> {
    return new Promise((res) => setTimeout(() => res(this.exec()), 15)).then(ok, err);
  }
}

const channels = new Set<{ table: string; cb: () => void }[]>();
function notify(_table: string) {
  /* o app recarrega após cada escrita; tempo real não é simulado */
}

const DEFAULT_CATS: [string, string, string, string][] = [
  ['expense', 'Moradia', 'home', '#257de0'], ['expense', 'Alimentação', 'utensils', '#f47230'], ['expense', 'Transporte', 'car', '#00b894'],
  ['expense', 'Saúde', 'heart-pulse', '#f2a600'], ['expense', 'Lazer', 'party-popper', '#ee7fac'], ['expense', 'Assinaturas', 'repeat', '#008a17'],
  ['expense', 'Educação', 'graduation-cap', '#6a4ce2'], ['expense', 'Compras pessoais', 'shopping-bag', '#ec4647'], ['expense', 'Financeiro', 'landmark', '#1b64be'],
  ['expense', 'Outros', 'ellipsis', '#808080'], ['income', 'Salário', 'briefcase', '#257de0'], ['income', 'Renda extra', 'sparkles', '#00b894'],
  ['income', 'Serviços', 'wrench', '#f47230'], ['income', 'Rendimentos', 'trending-up', '#008a17'], ['income', 'Reembolsos', 'undo-2', '#6a4ce2'], ['income', 'Outros', 'ellipsis', '#808080'],
];

type Listener = (e: string, s: any) => void;
const listeners = new Set<Listener>();
const session = () => (localStorage.getItem(SESSION_KEY) ? { user: { id: USER_ID, email: 'teste@exemplo.com' }, access_token: 'x' } : null);

export function createClient() {
  return {
    from: (t: string) => new Query(t),
    rpc: async (fn: string, args: any) => {
      const db = load();
      try {
        if (fn === 'create_household') {
          const hid = uid();
          db.households.push({ id: hid, name: args.p_name, invite_code: 'AB12CD34', last_backup_at: null });
          db.household_members.push({ household_id: hid, user_id: USER_ID });
          DEFAULT_CATS.forEach(([kind, name, icon, color], i) => db.categories.push({ id: uid(), household_id: hid, kind, name, icon, color, archived: false, sort: i + 1 }));
          save(db);
          return { data: hid, error: null };
        }
        if (fn === 'join_household') {
          const h = db.households.find((x) => x.invite_code === String(args.p_code).trim().toUpperCase());
          if (!h) throw { message: 'invalid invite code' };
          return { data: h.id, error: null };
        }
        if (fn === 'rotate_invite_code') {
          const code = Math.random().toString(16).slice(2, 10).toUpperCase();
          db.households.find((h) => h.id === args.p_household)!.invite_code = code;
          save(db);
          return { data: code, error: null };
        }
        if (fn === 'restore_household') {
          const hid = args.p_household;
          const p = args.p_data;
          const map: Record<string, string> = { categories: 'categories', transactions: 'transactions', budgets: 'budgets', budget_categories: 'budget_categories', recurrences: 'recurrences', accounts: 'accounts', account_snapshots: 'account_snapshots' };
          for (const t of Object.keys(map)) db[t] = db[t].filter((r) => r.household_id !== hid).concat((p[t] ?? []).map((r: Row) => ({ ...r, household_id: hid })));
          save(db);
          return { data: null, error: null };
        }
        throw { message: `rpc ${fn} não simulada` };
      } catch (e) {
        return { data: null, error: e };
      }
    },
    channel: () => {
      const ch: any = { on: () => ch, subscribe: () => ch };
      channels.add([]);
      return ch;
    },
    removeChannel: () => {},
    auth: {
      getSession: async () => ({ data: { session: session() } }),
      getUser: async () => ({ data: { user: session()?.user ?? null } }),
      onAuthStateChange: (cb: Listener) => {
        listeners.add(cb);
        return { data: { subscription: { unsubscribe: () => listeners.delete(cb) } } };
      },
      signInWithPassword: async ({ password }: { email: string; password: string }) => {
        if (password !== 'senha123') return { data: {}, error: { message: 'Invalid login credentials' } };
        localStorage.setItem(SESSION_KEY, '1');
        listeners.forEach((l) => l('SIGNED_IN', session()));
        return { data: { session: session() }, error: null };
      },
      signUp: async () => {
        localStorage.setItem(SESSION_KEY, '1');
        listeners.forEach((l) => l('SIGNED_IN', session()));
        return { data: { session: session() }, error: null };
      },
      signOut: async () => {
        localStorage.removeItem(SESSION_KEY);
        listeners.forEach((l) => l('SIGNED_OUT', null));
        return { error: null };
      },
      resetPasswordForEmail: async () => ({ error: null }),
    },
  };
}

export type SupabaseClient = ReturnType<typeof createClient>;
export type Session = { user: { id: string; email: string } };
