import { useMemo, useState } from 'react';
import { Archive, Landmark, Pencil, Plus, Trash2 } from 'lucide-react';
import { useStore } from '../data/store';
import { useActions, type AccountInput } from '../data/actions';
import type { Account, AccountKind } from '../data/types';
import { ACCOUNT_KIND_LABELS } from '../data/types';
import { netWorth, netWorthHistory } from '../finance/calc';
import { currentMonth, formatDate, isValidISODate, lastMonths, todayISO } from '../lib/dates';
import { centsToInput, formatBRL, formatPercent, parseBRL, percent } from '../lib/money';
import { PageHeader } from '../components/Layout';
import { Button, Card, EmptyState, Field, IconButton, Modal, cx, inputCls, useFeedback } from '../components/ui';
import { ValueLine } from '../components/charts';

const GROUPS: { kind: AccountKind; title: string }[] = [
  { kind: 'checking', title: 'Saldo em contas' },
  { kind: 'emergency', title: 'Reserva de emergência' },
  { kind: 'investment', title: 'Investimentos' },
  { kind: 'other_asset', title: 'Outros ativos' },
  { kind: 'debt', title: 'Dívidas' },
];

export default function Wealth() {
  const { data } = useStore();
  const actions = useActions();
  const { confirm, toast } = useFeedback();
  const [editing, setEditing] = useState<{ account?: Account; kind?: AccountKind } | null>(null);

  const live = data.accounts.filter((a) => !a.archived);
  const nw = netWorth(data.accounts);
  const history = useMemo(() => netWorthHistory(data.accounts, data.snapshots, lastMonths(currentMonth(), 12)), [data.accounts, data.snapshots]);
  const firstWithData = history.findIndex((h) => h.assets !== 0 || h.liabilities !== 0);
  const points = (firstWithData < 0 ? [] : history.slice(firstWithData)).map((h) => ({ month: h.month, value: h.netWorth }));

  const remove = async (a: Account) => {
    const linked = data.transactions.filter((t) => t.from_account_id === a.id || t.to_account_id === a.id).length;
    const choice = await confirm({
      title: `Remover “${a.name}”?`,
      message: (
        <>
          <p>Arquivar mantém o histórico de valores na evolução do patrimônio e zera o valor a partir de hoje. Excluir apaga também o histórico.</p>
          {linked > 0 && <p className="mt-2">{linked} transferência(s) ficarão sem esta conta vinculada.</p>}
        </>
      ),
      confirmLabel: 'Arquivar',
    });
    if (!choice) return;
    try {
      await actions.archiveAccount(a.id);
      toast('Item arquivado.');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  const hardDelete = async (a: Account) => {
    if (!(await confirm({ title: `Excluir “${a.name}” definitivamente?`, message: 'O histórico de valores deste item será apagado.', confirmLabel: 'Excluir', danger: true }))) return;
    try {
      await actions.deleteAccount(a.id);
      toast('Item excluído.');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Patrimônio"
        subtitle="Ativos, investimentos e dívidas"
        actions={
          <Button onClick={() => setEditing({})}>
            <Plus size={16} /> Adicionar
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="col-span-2 rounded-2xl border border-line bg-surface p-4 lg:col-span-1 lg:row-span-1">
          <p className="text-xs font-medium text-ink-2">Patrimônio líquido</p>
          <p className={cx('truncate text-2xl font-semibold tracking-tight num', nw.netWorth < 0 && 'text-over')}>{formatBRL(nw.netWorth)}</p>
          <p className="mt-0.5 text-xs text-ink-3 num">
            Ativos {formatBRL(nw.assets)} − Passivos {formatBRL(nw.liabilities)}
          </p>
        </div>
        <Stat label="Saldo em contas" value={nw.accounts} />
        <Stat label="Reserva de emergência" value={nw.emergency} />
        <Stat
          label="Investimentos"
          value={nw.investments}
          hint={nw.investedPrincipal > 0 ? `${nw.investmentGain >= 0 ? '+' : '−'}${formatBRL(Math.abs(nw.investmentGain))} (${formatPercent(percent(nw.investmentGain, nw.investedPrincipal))})` : undefined}
        />
        <Stat label="Dívidas" value={nw.liabilities} tone="text-over" />
      </div>

      <Card title="Evolução do patrimônio líquido · 12 meses">
        {points.length >= 2 ? (
          <ValueLine points={points} area name="Patrimônio líquido" />
        ) : (
          <p className="text-sm text-ink-2">O gráfico aparece quando houver valores registrados em pelo menos dois meses. Atualize os valores periodicamente (por exemplo, todo início de mês).</p>
        )}
      </Card>

      {live.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Landmark size={36} />}
            title="Nenhum item cadastrado"
            text="Cadastre contas, reserva de emergência, investimentos e dívidas para acompanhar seu patrimônio."
            action={<Button onClick={() => setEditing({})}>Adicionar item</Button>}
          />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {GROUPS.map((g) => {
            const items = live.filter((a) => a.kind === g.kind);
            return (
              <Card
                key={g.kind}
                title={g.title}
                action={
                  <IconButton label={`Adicionar em ${g.title}`} onClick={() => setEditing({ kind: g.kind })}>
                    <Plus size={18} />
                  </IconButton>
                }
              >
                {items.length === 0 ? (
                  <p className="text-sm text-ink-3">Nenhum item.</p>
                ) : (
                  <div className="divide-y divide-line">
                    {items.map((a) => {
                      const gain = a.kind === 'investment' && a.invested_cents != null ? a.current_cents - a.invested_cents : null;
                      return (
                        <div key={a.id} className="flex items-center gap-2 py-2.5">
                          <button className="min-w-0 flex-1 text-left" onClick={() => setEditing({ account: a })}>
                            <p className="truncate text-sm font-medium">{a.name}</p>
                            <p className="truncate text-xs text-ink-3">
                              {[a.institution, a.investment_type, `atualizado em ${formatDate(a.updated_on)}`].filter(Boolean).join(' · ')}
                            </p>
                          </button>
                          <div className="text-right">
                            <p className={cx('text-sm font-semibold num', a.kind === 'debt' && 'text-over')}>{formatBRL(a.current_cents)}</p>
                            {gain !== null && (
                              <>
                                <p className={cx('text-[11px] num', gain >= 0 ? 'text-income' : 'text-over')}>
                                  {gain >= 0 ? '+' : '−'}
                                  {formatBRL(Math.abs(gain))}
                                </p>
                                <p className="text-[11px] text-ink-3 num">aplicado {formatBRL(a.invested_cents!)}</p>
                              </>
                            )}
                          </div>
                          <IconButton label="Editar" onClick={() => setEditing({ account: a })}>
                            <Pencil size={16} />
                          </IconButton>
                          <IconButton label="Arquivar" onClick={() => remove(a)}>
                            <Archive size={16} />
                          </IconButton>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {data.accounts.some((a) => a.archived) && (
        <Card title="Arquivados">
          <div className="divide-y divide-line">
            {data.accounts
              .filter((a) => a.archived)
              .map((a) => (
                <div key={a.id} className="flex items-center justify-between py-2 text-sm text-ink-2">
                  <span>
                    {a.name} <span className="text-xs text-ink-3">· {ACCOUNT_KIND_LABELS[a.kind]}</span>
                  </span>
                  <IconButton label="Excluir definitivamente" onClick={() => hardDelete(a)}>
                    <Trash2 size={16} />
                  </IconButton>
                </div>
              ))}
          </div>
        </Card>
      )}

      <p className="text-xs text-ink-3">
        Os valores aqui são atualizados manualmente e não afetam receitas e despesas. Para registrar uma aplicação ou movimentação entre contas, use um lançamento do tipo “Transferência”: ela não conta como gasto.
      </p>

      {editing && <AccountEditor account={editing.account} kind={editing.kind} onClose={() => setEditing(null)} />}
    </div>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: number; hint?: string; tone?: string }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-4">
      <p className="text-xs font-medium text-ink-2">{label}</p>
      <p className={cx('truncate text-lg font-semibold num', tone)}>{formatBRL(value)}</p>
      {hint && <p className="truncate text-[11px] text-ink-3 num">{hint}</p>}
    </div>
  );
}

function AccountEditor({ account, kind: initialKind, onClose }: { account?: Account; kind?: AccountKind; onClose: () => void }) {
  const actions = useActions();
  const { toast } = useFeedback();
  const [kind, setKind] = useState<AccountKind>(account?.kind ?? initialKind ?? 'checking');
  const [name, setName] = useState(account?.name ?? '');
  const [institution, setInstitution] = useState(account?.institution ?? '');
  const [invType, setInvType] = useState(account?.investment_type ?? '');
  const [invested, setInvested] = useState(account?.invested_cents != null ? centsToInput(account.invested_cents) : '');
  const [current, setCurrent] = useState(account ? centsToInput(account.current_cents) : '');
  const [date, setDate] = useState(todayISO());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const e: Record<string, string> = {};
    if (!name.trim()) e.name = 'Informe um nome.';
    const cur = parseBRL(current);
    if (!cur.ok) e.current = cur.error;
    else if (cur.cents < 0) e.current = kind === 'debt' ? 'Informe o saldo devedor como valor positivo.' : 'Use um valor positivo.';
    let inv: number | null = null;
    if (kind === 'investment' && invested.trim()) {
      const r = parseBRL(invested);
      if (!r.ok) e.invested = r.error;
      else if (r.cents < 0) e.invested = 'Use um valor positivo.';
      else inv = r.cents;
    }
    if (!isValidISODate(date)) e.date = 'Data inválida.';
    else if (date > todayISO()) e.date = 'A data não pode ser futura.';
    setErrors(e);
    if (Object.keys(e).length || !cur.ok) return;
    const input: AccountInput = {
      kind,
      name: name.trim(),
      institution: institution.trim() || null,
      investment_type: kind === 'investment' ? invType.trim() || null : null,
      invested_cents: kind === 'investment' ? inv : null,
      current_cents: cur.cents,
      updated_on: date,
    };
    setSaving(true);
    try {
      if (account) await actions.updateAccount(account.id, input);
      else await actions.createAccount(input);
      toast('Patrimônio atualizado.');
      onClose();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const money = (v: string, set: (s: string) => void, placeholder = '0,00') => (
    <input className={cx(inputCls, 'num')} inputMode="decimal" placeholder={placeholder} value={v} onChange={(e) => set(e.target.value.replace(/[^\d.,]/g, ''))} />
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={account ? 'Atualizar item' : 'Novo item de patrimônio'}
      footer={
        <>
          <Button variant="secondary" className="flex-1" onClick={onClose}>
            Cancelar
          </Button>
          <Button className="flex-1" onClick={save} loading={saving}>
            Salvar
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Tipo">
          <select className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as AccountKind)} disabled={!!account}>
            {Object.entries(ACCOUNT_KIND_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Nome" error={errors.name}>
          <input className={inputCls} value={name} maxLength={80} placeholder={kind === 'debt' ? 'Ex.: Financiamento do carro' : kind === 'investment' ? 'Ex.: Tesouro Selic 2029' : 'Ex.: Conta corrente'} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={kind === 'investment' ? 'Instituição / corretora' : 'Instituição'}>
            <input className={inputCls} value={institution} maxLength={80} onChange={(e) => setInstitution(e.target.value)} />
          </Field>
          {kind === 'investment' ? (
            <Field label="Tipo de investimento">
              <input className={inputCls} list="inv-types" value={invType} maxLength={60} onChange={(e) => setInvType(e.target.value)} />
              <datalist id="inv-types">
                {['Tesouro Direto', 'CDB', 'LCI/LCA', 'Fundo', 'Ações', 'FII', 'Previdência', 'Poupança', 'Cripto'].map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </Field>
          ) : (
            <div />
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          {kind === 'investment' && (
            <Field label="Valor aplicado (R$)" error={errors.invested}>
              {money(invested, setInvested)}
            </Field>
          )}
          <Field label={kind === 'debt' ? 'Saldo devedor (R$)' : kind === 'investment' ? 'Valor atual (R$)' : 'Valor (R$)'} error={errors.current}>
            {money(current, setCurrent)}
          </Field>
          <Field label="Data da atualização" error={errors.date}>
            <input type="date" className={inputCls} value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        {account && <p className="text-xs text-ink-3">Cada atualização fica registrada no histórico para o gráfico de evolução.</p>}
      </div>
    </Modal>
  );
}
