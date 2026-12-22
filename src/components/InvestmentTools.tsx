import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useStore } from '../app/store';
import { compareOffer, type Product, type RateKind } from '../domain/valuation/offer';
import { RESERVE_MONTHS, financialPicture } from '../domain/valuation/personal';
import type { Macro, Ranked } from '../domain/valuation/types';
import { Field, Money, MoneyInput, Row, Section, Segmented, cx, inputCls } from '../ui/kit';
import { brl, dateBR } from '../ui/format';

const pct = (v: number) => `${v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

/** Quanto a pessoa pode investir e por onde começar, lido dos próprios lançamentos. */
export function MyMoney({ bonds, onOpen }: { bonds: Ranked[]; onOpen: (r: Ranked) => void }) {
  const { ledger } = useStore();
  const f = financialPicture(ledger, bonds);
  const step = {
    'sem-dados': 'Registre suas receitas e despesas para o app calcular quanto você pode investir.',
    'sem-folga': 'Antes de investir, organize as contas: o saldo previsto não deixa folga neste mês e nos dois próximos.',
    reserva: `Primeiro a reserva de emergência: faltam ${brl(f.reserveGapCents)} para ${RESERVE_MONTHS} meses de despesas. O lugar dela é o Tesouro Selic.`,
    livre: `Sua reserva de ${RESERVE_MONTHS} meses está coberta. O que passar dela pode ir para prazos maiores. Em ações e fundos, só o que você não vai precisar por 5 anos.`,
  }[f.step];
  return (
    <Section title="Para o seu bolso">
      <p className="border-b border-line px-4 py-3 text-[15px] font-medium">{step}</p>
      {f.leftoverCents !== null && (
        <Row title="Sobra por mês" subtitle={f.months.length ? `média de ${f.months.length === 1 ? 'um mês fechado' : `${f.months.length} meses fechados`}` : 'previsão deste mês'} value={<Money cents={f.leftoverCents} tone="auto" signed />} />
      )}
      {f.step !== 'sem-dados' && <Row title="Livre para investir hoje" subtitle="sem faltar para as contas de 3 meses" value={brl(f.freeCents)} />}
      <Row title="Já investido" value={brl(f.investedCents)} />
      {f.reserveTargetCents !== null && <Row title="Reserva ideal" subtitle={`${RESERVE_MONTHS} meses de despesas`} value={brl(f.reserveTargetCents)} />}
      {f.goals.map((g) => (
        <button key={g.id} disabled={!g.bond} className="flex w-full items-center gap-3 border-b border-line px-4 py-3 text-left last:border-b-0 active:bg-fill" onClick={() => g.bond && onOpen(g.bond)}>
          <div className="min-w-0 flex-1 text-[14px]">
            <div className="text-[15px]">{g.name}</div>
            <div className="text-ink2">Faltam {brl(g.remainingCents)} até {dateBR(g.deadline)}</div>
            {g.bond && <div className="mt-1"><span className="font-medium text-accent">{g.bond.title}</span>. {g.why}</div>}
          </div>
          {g.bond && <ChevronRight size={18} className="shrink-0 text-ink3" aria-hidden />}
        </button>
      ))}
      {f.step !== 'sem-dados' && f.investedCents > 0 && <p className="px-4 py-3 text-[13px] text-ink2">O app não sabe onde o valor investido está. Na reserva, conte só o que você consegue resgatar rápido.</p>}
    </Section>
  );
}

const RATE: Record<RateKind, { label: string; hint: string; example: string }> = {
  cdi: { label: '% do CDI', hint: 'Taxa (% do CDI)', example: 'Ex.: 110' },
  fixa: { label: 'Fixa', hint: 'Taxa (% ao ano)', example: 'Ex.: 13,5' },
  ipca: { label: 'IPCA +', hint: 'Taxa acima do IPCA (% ao ano)', example: 'Ex.: 7' },
};
const show = (kind: RateKind, v: number) => (kind === 'cdi' ? `${pct(v)} do CDI` : kind === 'ipca' ? `IPCA + ${pct(v)} ao ano` : `${pct(v)} ao ano`);

/** Aceita "110", "13,5" ou "13.5". Null se não for uma taxa possível. */
export function parseRate(text: string, kind: RateKind): number | null {
  const t = text.trim().replace(',', '.');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
  const v = Number(t);
  return v > 0 && v <= (kind === 'cdi' ? 300 : 40) ? v : null;
}

/** Não há fonte gratuita com taxas de bancos: a pessoa digita a oferta e o app compara. */
export function OfferCheck({ macro, bonds }: { macro: Macro; bonds: Ranked[] }) {
  const { ledger } = useStore();
  const [product, setProduct] = useState<Product>('cdb');
  const [kind, setKind] = useState<RateKind>('cdi');
  const [text, setText] = useState('');
  const [months, setMonths] = useState(12);
  const [amount, setAmount] = useState(0);
  const rate = parseRate(text, kind);
  const c = rate === null ? null : compareOffer({ product, kind, rate, months, amountCents: amount }, macro, bonds, ledger.today);
  return (
    <Section title="Comparar CDB, LCI ou LCA">
      <div className="space-y-3 px-4 py-3">
        <p className="text-[14px] text-ink2">Digite a oferta do seu banco e veja se ela ganha do Tesouro.</p>
        <Segmented label="Produto" value={product} onChange={setProduct} options={[{ value: 'cdb', label: 'CDB' }, { value: 'lci', label: 'LCI' }, { value: 'lca', label: 'LCA' }]} />
        <Segmented label="Tipo de taxa" value={kind} onChange={(k) => { setKind(k); setText(''); }} options={(['cdi', 'fixa', 'ipca'] as const).map((k) => ({ value: k, label: RATE[k].label }))} />
        <div className="grid grid-cols-2 items-end gap-3">
          <Field label={RATE[kind].hint}><input className={cx(inputCls, 'num text-[17px]')} inputMode="decimal" autoComplete="off" maxLength={6} placeholder={RATE[kind].example} value={text} onChange={(e) => setText(e.target.value)} /></Field>
          <Field label="Prazo">
            <select className={inputCls} value={months} onChange={(e) => setMonths(Number(e.target.value))}>
              {[3, 6, 12, 18, 24, 36, 48, 60].map((m) => <option key={m} value={m}>{m < 24 ? `${m} meses` : `${m / 12} anos`}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Valor (opcional)"><MoneyInput label="Valor da oferta" value={amount} onChange={setAmount} /></Field>
        {text !== '' && rate === null && <p role="alert" className="text-[14px] text-neg">Digite uma taxa válida, como {RATE[kind].example.slice(5)}.</p>}
      </div>
      {c && (
        <div aria-live="polite" className="border-t border-line">
          <p className={cx('border-b border-line px-4 py-3 text-[16px] font-medium', c.verdict === 'melhor' ? 'text-pos' : c.verdict === 'pior' ? 'text-neg' : 'text-ink')}>{c.headline}</p>
          <Row title={`${product.toUpperCase()} (líquido)`} value={`${pct(c.net)} ao ano`} />
          {c.rivals.map((r) => <Row key={r.name} title={`${r.name} (líquido)`} value={`${pct(r.net)} ao ano`} tone="muted" />)}
          {c.verdict !== 'melhor' && <Row title="Para valer a pena" value={show(kind, c.minimum)} />}
          <ul>{c.notes.map((t) => <li key={t} className="border-t border-line px-4 py-2.5 text-[13px] text-ink2">{t}</li>)}</ul>
        </div>
      )}
    </Section>
  );
}
