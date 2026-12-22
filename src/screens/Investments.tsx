import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { loadScan, refreshScan } from '../app/investments';
import { useAuth } from '../app/auth';
import { useUI } from '../app/ui';
import type { AssetClass, InvestmentScan, Ranked, Ranking } from '../domain/valuation/types';
import { Button, Empty, Row, Screen, Section, Segmented, Sheet, cx } from '../ui/kit';
import { dateBR } from '../ui/format';

const PAGE = 10;
const TITLES: Record<AssetClass, string> = { acoes: 'Ações', fiis: 'Fundos imobiliários', 'renda-fixa': 'Tesouro Direto' };

const pct = (v: number, d = 1) => `${v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d })}%`;
const price = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', ' às');

export function Investments() {
  const { route, go } = useUI();
  const { session } = useAuth();
  const userId = session!.user.id;
  const tab: AssetClass = route[1] === 'fiis' || route[1] === 'renda-fixa' ? route[1] : 'acoes';
  const [scan, setScan] = useState<InvestmentScan | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Ranked | null>(null);
  const [help, setHelp] = useState(false);

  useEffect(() => {
    let alive = true;
    loadScan(userId).then((s) => { if (alive) { setScan(s); setLoaded(true); } }, () => alive && setLoaded(true));
    return () => { alive = false; };
  }, [userId]);

  async function refresh() {
    setBusy(true);
    setError(null);
    try {
      setScan(await refreshScan(userId, scan));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível buscar os dados agora.');
    } finally {
      setBusy(false);
    }
  }

  const ranking = scan?.rankings[tab];
  return (
    <Screen title="Investimentos" right={
      <Button small variant="secondary" disabled={busy || !loaded} onClick={refresh}>
        <RefreshCw size={16} className={cx(busy && 'animate-spin')} aria-hidden /> {busy ? 'Buscando…' : 'Atualizar'}
      </Button>
    }>
      <Segmented label="Tipo de investimento" value={tab} onChange={(t) => go(`investimentos/${t}`)}
        options={[{ value: 'acoes', label: 'Ações' }, { value: 'fiis', label: 'FIIs' }, { value: 'renda-fixa', label: 'Renda fixa' }]} />

      {error && <div role="alert" className="rounded-2xl bg-neg/10 px-4 py-3 text-[14px] text-neg">{error}</div>}
      {scan && scan.warnings.length > 0 && (
        <div className="rounded-2xl bg-warnbg px-4 py-3 text-[13px] text-warn">{scan.warnings.map((w) => <p key={w}>{w}</p>)}</div>
      )}

      {loaded && !scan && (
        <Section>
          <Empty>{busy ? 'Buscando dados de mercado. Pode levar até um minuto.' : 'Toque em “Atualizar” para buscar os dados de mercado e montar o ranking.'}</Empty>
        </Section>
      )}
      {scan && (
        <Section title="Referências">
          <div className="grid grid-cols-3 gap-2 px-4 py-3 text-[12px] text-ink2">
            <div>Selic<div className="num text-[15px] text-ink">{pct(scan.macro.selic, 2)}</div></div>
            <div>{scan.macro.inflationSource === 'focus' ? 'Inflação esperada' : 'Inflação 12 meses'}<div className="num text-[15px] text-ink">{pct(scan.macro.expectedInflation, 2)}</div></div>
            <div>{scan.macro.longRateSource === 'tesouro' ? 'Juro longo' : 'Juro (Selic)'}<div className="num text-[15px] text-ink">{pct(scan.macro.longNominalRate, 2)}</div></div>
          </div>
        </Section>
      )}
      {scan && !ranking && <Section title={TITLES[tab]}><Empty>Esta lista ainda não foi carregada. Tente atualizar de novo.</Empty></Section>}
      {ranking && <RankingList key={tab} title={TITLES[tab]} ranking={ranking} onOpen={setOpen} />}

      <div className="px-1 text-[13px] text-ink2">
        <p>Triagem automática para estudo, não é recomendação de compra. As notas comparam só ativos do mesmo tipo.</p>
        <button className="min-h-11 text-accent" onClick={() => setHelp(true)}>Como a nota é calculada</button>
      </div>

      {open && <Detail item={open} onClose={() => setOpen(null)} />}
      {help && <Help onClose={() => setHelp(false)} />}
    </Screen>
  );
}

function Score({ value }: { value: number }) {
  return (
    <span className={cx('num inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[15px] font-semibold', value >= 65 ? 'bg-pos/10 text-pos' : value >= 45 ? 'bg-accent/10 text-accent' : 'bg-fill text-ink2')} aria-label={`Nota ${value} de 100`}>
      {value}
    </span>
  );
}

function RankingList({ title, ranking, onOpen }: { title: string; ranking: Ranking; onOpen: (r: Ranked) => void }) {
  const [limit, setLimit] = useState(PAGE);
  const stale = Date.now() - Date.parse(ranking.fetchedAt) > 86_400_000;
  return (
    <div>
      <Section title={title}>
        {ranking.items.length === 0 && <Empty>Nenhum ativo passou pelos filtros mínimos.</Empty>}
        {ranking.items.slice(0, limit).map((r) => (
          <Row key={r.id} icon={<Score value={r.score} />} title={r.title} subtitle={r.subtitle}
            value={r.fairValue !== null && r.price !== null ? price(r.price) : undefined}
            onClick={() => onOpen(r)} chevron />
        ))}
        {ranking.items.length > limit && (
          <button className="min-h-12 w-full text-[15px] text-accent active:bg-fill" onClick={() => setLimit(limit + 20)}>Ver mais</button>
        )}
      </Section>
      <p className={cx('mt-2 px-1 text-[12px]', stale ? 'text-warn' : 'text-ink2')}>
        Atualizado em {when(ranking.fetchedAt)}{ranking.referenceDate ? `, com taxas de ${dateBR(ranking.referenceDate)}` : ''}. Fonte: {ranking.source}. {ranking.items.length} de {ranking.considered} passaram nos filtros.
      </p>
    </div>
  );
}

function Detail({ item, onClose }: { item: Ranked; onClose: () => void }) {
  return (
    <Sheet open onClose={onClose} title={item.title}>
      <div className="space-y-5">
        {item.fairValue !== null && item.price !== null && (
          <div className="grid grid-cols-3 gap-2 rounded-2xl bg-surface p-4 text-[12px] text-ink2">
            <div>Preço<div className="num text-[16px] text-ink">{price(item.price)}</div></div>
            <div>Estimado<div className="num text-[16px] text-ink">{price(item.fairValue)}</div></div>
            <div className="text-right">Diferença<div className={cx('num text-[16px]', item.upside! >= 0 ? 'text-pos' : 'text-neg')}>{item.upside! > 0 ? '+' : ''}{pct(item.upside!, 0)}</div></div>
          </div>
        )}
        <Section title={`Nota ${item.score} de 100`}>
          <div className="space-y-3 px-4 py-3">
            {item.parts.map((x) => (
              <div key={x.label}>
                <div className="mb-1 flex justify-between gap-2 text-[14px]"><span>{x.label} <span className="text-ink2">(peso {x.weight}%)</span></span><span className="num">{x.score}</span></div>
                <div className="h-1.5 overflow-hidden rounded-full bg-fill"><div className="h-full rounded-full bg-accent" style={{ width: `${x.score}%` }} /></div>
              </div>
            ))}
          </div>
        </Section>
        {item.reasons.length > 0 && <Notes title="A favor" items={item.reasons} />}
        {item.cautions.length > 0 && <Notes title="Atenção" items={item.cautions} />}
        <Section title="Indicadores">
          {item.metrics.map((m) => <Row key={m.label} title={m.label} value={m.value} tone="muted" />)}
        </Section>
      </div>
    </Sheet>
  );
}

function Notes({ title, items }: { title: string; items: string[] }) {
  return (
    <Section title={title}>
      <ul>{items.map((t) => <li key={t} className="border-b border-line px-4 py-2.5 text-[14px] last:border-b-0">{t}</li>)}</ul>
    </Section>
  );
}

const HELP: { title: string; items: string[] }[] = [
  { title: 'Ações', items: [
    'Valor estimado x preço (35%): fluxo de caixa descontado em dois estágios. O lucro cresce conforme o ROE e a parcela reinvestida, e é trazido a hoje pelo juro longo mais um prêmio de risco.',
    'Preço relativo (30%): P/L, EV/EBITDA e P/VP comparados com as outras empresas. O P/VP é ajustado pelo ROE.',
    'Qualidade (25%): ROE contra o custo de capital, ROIC, dívida, margem e crescimento da receita.',
    'Dividendos (10%): o que foi pago em 12 meses.',
    'Ficam de fora empresas com prejuízo ou que negociam menos de R$ 1 milhão por dia.',
  ] },
  { title: 'Fundos imobiliários', items: [
    'Renda x juro longo (40%): o rendimento sustentável contra o Tesouro IPCA+ (imóveis) ou Prefixado (papéis), mais um prêmio.',
    'Preço x patrimônio (25%), qualidade da carteira (25%) e facilidade de negociar (10%).',
    'Ficam de fora fundos que negociam menos de R$ 300 mil por dia.',
  ] },
  { title: 'Renda fixa', items: [
    'Só Tesouro Direto: não há fonte pública gratuita com taxas de CDB, LCI e LCA.',
    'Retorno líquido contra a Selic (45%), ganho acima da inflação (30%) e estabilidade de preço (25%).',
    'O arquivo do Tesouro pode incluir títulos que só estão disponíveis para resgate. Confira no site do Tesouro Direto.',
  ] },
  { title: 'Limites', items: [
    'O modelo usa o lucro dos últimos 12 meses e as mesmas premissas para todas as empresas. Ele não conhece notícias, governança nem mudanças no setor.',
    'As cotações têm atraso e podem ser do pregão anterior.',
  ] },
];

function Help({ onClose }: { onClose: () => void }) {
  return (
    <Sheet open onClose={onClose} title="Como a nota é calculada">
      <div className="space-y-5">
        <p className="px-1 text-[14px] text-ink2">As contas seguem ideias do livro “Investment Valuation”, de Aswath Damodaran. Toda nota sai de dados públicos e regras fixas, sem IA.</p>
        {HELP.map((h) => <Notes key={h.title} title={h.title} items={h.items} />)}
      </div>
    </Sheet>
  );
}
