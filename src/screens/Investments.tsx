import { useEffect, useState } from 'react';
import { Check as CheckIcon, ChevronRight, RefreshCw, X } from 'lucide-react';
import { loadScan, refreshNews, refreshScan } from '../app/investments';
import { useAuth } from '../app/auth';
import { useUI } from '../app/ui';
import type { AssetClass, Fact, Highlight, InvestmentScan, NewsBatch, Outlook, Ranked, Ranking } from '../domain/valuation/types';
import { Button, Empty, Row, Screen, Section, Segmented, Sheet, cx } from '../ui/kit';
import { dateBR } from '../ui/format';
import { MyMoney, OfferCheck } from '../components/InvestmentTools';

const PAGE = 10;
const CLASSES: AssetClass[] = ['acoes', 'fiis', 'renda-fixa'];
const SINGULAR: Record<AssetClass, string> = { acoes: 'Ação', fiis: 'Fundo imobiliário', 'renda-fixa': 'Renda fixa' };
const OUTLOOK: Record<Outlook, { label: string; cls: string }> = {
  promissor: { label: 'Promissor', cls: 'bg-pos/10 text-pos' },
  estavel: { label: 'Estável', cls: 'bg-accent/10 text-accent' },
  atencao: { label: 'Atenção', cls: 'bg-neg/10 text-neg' },
};
const NONE: Record<AssetClass, string> = { acoes: 'Nenhuma ação passou com folga', fiis: 'Nenhum fundo passou com folga', 'renda-fixa': 'Nenhum título passou com folga' };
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
  const [newsState, setNewsState] = useState<'idle' | 'busy' | 'failed'>('idle');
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
      const next = await refreshScan(userId, scan);
      setScan(next);
      // As notícias vêm depois: a fonte é lenta e não pode segurar o ranking.
      setNewsState('busy');
      refreshNews(userId, next).then((s) => { setScan(s); setNewsState('idle'); }, () => setNewsState('failed'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível buscar os dados agora.');
    } finally {
      setBusy(false);
    }
  }

  const ranking = scan?.rankings[tab];
  return (
    <Screen title="Investimentos" right={
      <Button small variant="secondary" disabled={busy || newsState === 'busy' || !loaded} onClick={refresh}>
        <RefreshCw size={16} className={cx(busy && 'animate-spin')} aria-hidden /> {busy ? 'Buscando…' : 'Atualizar'}
      </Button>
    }>
      {error && <div role="alert" className="rounded-2xl bg-neg/10 px-4 py-3 text-[14px] text-neg">{error}</div>}
      {scan && scan.warnings.length > 0 && (
        <div className="rounded-2xl bg-warnbg px-4 py-3 text-[13px] text-warn">{scan.warnings.map((w) => <p key={w}>{w}</p>)}</div>
      )}

      {loaded && !scan && (
        <Section>
          <Empty>{busy ? 'Buscando dados de mercado. Pode levar até um minuto.' : 'Toque em “Atualizar” para buscar os dados de mercado e montar o ranking.'}</Empty>
        </Section>
      )}
      {scan && <Highlights scan={scan} onOpen={setOpen} />}
      {scan && <MyMoney bonds={scan.rankings['renda-fixa']?.items ?? []} onOpen={setOpen} />}
      {scan && (
        <Segmented label="Tipo de investimento" value={tab} onChange={(t) => go(`investimentos/${t}`)}
          options={[{ value: 'acoes', label: 'Ações' }, { value: 'fiis', label: 'FIIs' }, { value: 'renda-fixa', label: 'Renda fixa' }]} />
      )}
      {scan && !ranking && <Section title={TITLES[tab]}><Empty>Esta lista ainda não foi carregada. Tente atualizar de novo.</Empty></Section>}
      {scan && tab === 'renda-fixa' && <OfferCheck macro={scan.macro} bonds={scan.rankings['renda-fixa']?.items ?? []} />}
      {ranking && <RankingList key={tab} title={TITLES[tab]} ranking={ranking} onOpen={setOpen} />}

      {scan && (
        <Section title="Referências">
          <div className="grid grid-cols-3 gap-2 px-4 py-3 text-[12px] text-ink2">
            <div>Selic<div className="num text-[15px] text-ink">{pct(scan.macro.selic, 2)}</div></div>
            <div>{scan.macro.inflationSource === 'focus' ? 'Inflação esperada' : 'Inflação 12 meses'}<div className="num text-[15px] text-ink">{pct(scan.macro.expectedInflation, 2)}</div></div>
            <div>{scan.macro.longRateSource === 'tesouro' ? 'Juro longo' : 'Juro (Selic)'}<div className="num text-[15px] text-ink">{pct(scan.macro.longNominalRate, 2)}</div></div>
          </div>
        </Section>
      )}
      <div className="px-1 text-[13px] text-ink2">
        <p>As conclusões são opinião do app, por regras fixas sobre dados públicos. Não é consultoria de investimentos: a decisão é sua.</p>
        <button className="min-h-11 text-accent" onClick={() => setHelp(true)}>Como a nota é calculada</button>
      </div>

      {open && <Detail item={open} highlight={highlightOf(scan, open.id)} news={scan?.news} newsState={newsState} onOpen={(id) => setOpen(findItem(scan, id))} onClose={() => setOpen(null)} />}
      {help && <Help onClose={() => setHelp(false)} />}
    </Screen>
  );
}

const findItem = (scan: InvestmentScan | null, id: string) => CLASSES.flatMap((c) => scan?.rankings[c]?.items ?? []).find((r) => r.id === id) ?? null;
const highlightOf = (scan: InvestmentScan | null, id: string) => CLASSES.map((c) => scan?.rankings[c]?.highlight).find((h) => h?.id === id) ?? null;

function OutlookTag({ value }: { value: Outlook }) {
  return <span className={cx('shrink-0 rounded-md px-1.5 py-0.5 text-[12px] font-medium', OUTLOOK[value].cls)}>{OUTLOOK[value].label}</span>;
}

/** As melhores opções de cada tipo, com a conclusão em uma frase. */
function Highlights({ scan, onOpen }: { scan: InvestmentScan; onOpen: (r: Ranked) => void }) {
  return (
    <Section title="Melhores opções agora">
      {CLASSES.map((c) => {
        const h = scan.rankings[c]?.highlight;
        const item = h && findItem(scan, h.id);
        if (!h || !item) {
          return <div key={c} className="border-b border-line px-4 py-3 text-[14px] text-ink2 last:border-b-0">{SINGULAR[c]}: sem destaque nesta atualização, porque faltaram dados recentes.</div>;
        }
        return (
          <button key={c} className="flex w-full items-center gap-3 border-b border-line px-4 py-3 text-left last:border-b-0 active:bg-fill" onClick={() => onOpen(item)}>
            <div className="min-w-0 flex-1">
              <div className="text-[12px] text-ink2">{SINGULAR[c]}</div>
              {!h.solid && <p className="text-[15px] font-medium">{NONE[c]}</p>}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className={h.solid ? 'text-[17px] font-semibold' : 'text-[15px]'}>{h.solid ? item.title : `Mais perto: ${item.title}`}</span>
                {item.research && <OutlookTag value={item.research.outlook} />}
              </div>
              {item.research && <div className="truncate text-[13px] text-ink2">{item.research.name}</div>}
              {h.solid ? <p className="mt-1 text-[14px]">{h.headline}</p> : <p className="mt-1 text-[13px] text-ink2"><span className="font-medium">O que falta:</span> {h.missing[0]}</p>}
              {newsAlert(scan.news, item.id) && <p className="mt-1 text-[13px] text-warn"><span className="font-medium">Notícia para ler:</span> {newsAlert(scan.news, item.id)}</p>}
              {h.solid && h.risk && <p className="mt-1 text-[13px] text-ink2"><span className="font-medium">Ponto fraco:</span> {h.risk}</p>}
            </div>
            <ChevronRight size={18} className="shrink-0 text-ink3" aria-hidden />
          </button>
        );
      })}
    </Section>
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
          <Row key={r.id} icon={<Score value={r.score} />} title={r.title} subtitle={r.research?.outlook === 'atencao' ? `Atenção · ${r.subtitle}` : r.subtitle}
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

function Detail({ item, highlight, news, newsState, onOpen, onClose }: { item: Ranked; highlight: Highlight | null; news?: NewsBatch; newsState: 'idle' | 'busy' | 'failed'; onOpen: (id: string) => void; onClose: () => void }) {
  const met = item.checks.filter((c) => c.ok).length;
  return (
    <Sheet key={item.id} open onClose={onClose} title={item.title}>
      <div className="space-y-5">
        {item.research && (
          <div className="flex items-start justify-between gap-3 px-1">
            <div className="min-w-0 text-[14px]">{item.research.name}<div className="text-[13px] text-ink2">{item.research.sector}</div></div>
            <OutlookTag value={item.research.outlook} />
          </div>
        )}
        {highlight && (
          <Section title={highlight.solid ? 'Por que é o destaque' : 'Por que chegou mais perto'}>
            <p className="border-b border-line px-4 py-3 text-[16px] font-medium">{highlight.headline}</p>
            {!highlight.solid && highlight.missing.map((t) => <p key={t} className="border-b border-line px-4 py-2.5 text-[14px]"><span className="font-medium text-neg">Falta:</span> {t}</p>)}
            {highlight.solid && highlight.risk && <p className="border-b border-line px-4 py-2.5 text-[14px]"><span className="font-medium text-neg">Ponto fraco:</span> {highlight.risk}</p>}
            <ul>{highlight.why.map((t) => <li key={t} className="border-b border-line px-4 py-2.5 text-[14px] last:border-b-0">{t}</li>)}</ul>
          </Section>
        )}
        {item.fairValue !== null && item.price !== null && (
          <div className="grid grid-cols-3 gap-2 rounded-2xl bg-surface p-4 text-[12px] text-ink2">
            <div>Preço<div className="num text-[16px] text-ink">{price(item.price)}</div></div>
            <div>Estimado<div className="num text-[16px] text-ink">{price(item.fairValue)}</div></div>
            <div className="text-right">Diferença<div className={cx('num text-[16px]', item.upside! >= 0 ? 'text-pos' : 'text-neg')}>{item.upside! > 0 ? '+' : ''}{pct(item.upside!, 0)}</div></div>
          </div>
        )}
        <Section title={`Critérios de um bom investimento: ${met} de ${item.checks.length}`}>
          {item.checks.map((c) => (
            <div key={c.label} className="flex gap-3 border-b border-line px-4 py-3 last:border-b-0">
              <span className={cx('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full', c.ok ? 'bg-pos/10 text-pos' : 'bg-neg/10 text-neg')} role="img" aria-label={c.ok ? 'Cumpre' : 'Não cumpre'}>
                {c.ok ? <CheckIcon size={13} strokeWidth={3} /> : <X size={13} strokeWidth={3} />}
              </span>
              <div className="min-w-0 text-[14px]">
                <div className="font-medium">{c.label}</div>
                <div className="tabular-nums">{c.actual} <span className="text-ink2">(ideal: {c.target})</span></div>
                <div className="mt-0.5 text-[13px] text-ink2">{c.why}</div>
              </div>
            </div>
          ))}
        </Section>
        {item.research && <Facts title="Situação recente" facts={item.research.facts} />}
        {item.research && <News batch={news} id={item.id} state={newsState} />}
        {item.research && item.research.filings.length > 0 && <Facts title="Comunicados oficiais (90 dias)" facts={item.research.filings} />}
        {highlight && highlight.others.length > 0 && (
          <Section title={item.research ? 'Por que não os outros finalistas' : 'Se o seu objetivo for outro'}>
            {highlight.others.map((o) => (
              <button key={o.id} className="block w-full border-b border-line px-4 py-2.5 text-left text-[14px] last:border-b-0 active:bg-fill" onClick={() => onOpen(o.id)}>
                <span className="font-medium text-accent">{o.title}</span>
                <span className="block">{o.text}</span>
              </button>
            ))}
          </Section>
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
        {!highlight && item.reasons.length > 0 && <Notes title="A favor" items={item.reasons} />}
        {item.cautions.length > 0 && <Notes title="Atenção" items={item.cautions} />}
        <Section title="Indicadores">
          {item.metrics.map((m) => <Row key={m.label} title={m.label} value={m.value} tone="muted" />)}
        </Section>
      </div>
    </Sheet>
  );
}

function Facts({ title, facts }: { title: string; facts: Fact[] }) {
  return (
    <Section title={title}>
      {facts.map((f) => (
        <a key={f.url + f.text} href={f.url} target="_blank" rel="noreferrer" className="block border-b border-line px-4 py-2.5 text-[14px] last:border-b-0 active:bg-fill">
          <span className={cx('break-words', f.tone === 'bad' && 'text-neg', f.tone === 'good' && 'text-pos')}>{f.text}</span>
          <span className="block text-[12px] text-ink2">{f.source}, {dateBR(f.date)} <span className="text-accent">Abrir fonte</span></span>
        </a>
      ))}
    </Section>
  );
}

/** Temas de risco citados nas notícias do ativo, sem repetir. */
const newsAlert = (batch: NewsBatch | undefined, id: string) => [...new Set((batch?.items[id] ?? []).flatMap((n) => n.topic ?? []))].join(', ');

function News({ batch, id, state }: { batch?: NewsBatch; id: string; state: 'idle' | 'busy' | 'failed' }) {
  const items = batch?.items[id] ?? [];
  return (
    <div>
      <Section title="Notícias (30 dias)">
        {!items.length && <Empty>{state === 'busy' ? 'Buscando notícias…' : batch?.items[id] ? 'Nenhuma notícia recente com este nome no título.' : 'A fonte de notícias não respondeu. Tente atualizar mais tarde.'}</Empty>}
        {items.map((n) => (
          <a key={n.url} href={n.url} target="_blank" rel="noreferrer" className="block border-b border-line px-4 py-2.5 text-[14px] last:border-b-0 active:bg-fill">
            <span className="break-words">{n.title}</span>
            {n.topic && <span className="block text-[13px] font-medium text-warn">Para ler: {n.topic}</span>}
            <span className="block text-[12px] text-ink2">{n.source}, {dateBR(n.date)} <span className="text-accent">Abrir notícia</span></span>
          </a>
        ))}
      </Section>
      {batch && <p className="mt-2 px-1 text-[12px] text-ink2">Buscadas em {when(batch.fetchedAt)}{state === 'failed' ? ' (a busca de agora falhou)' : ''} no <a className="text-accent" href="https://www.gdeltproject.org/" target="_blank" rel="noreferrer">GDELT Project</a>. O alerta vem de palavras do título e não muda a nota.</p>}
    </div>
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
  { title: 'Destaques', items: [
    'O app pesquisa as 10 ações e os 8 fundos com maior nota: balanço oficial na CVM, preço em 12 meses e comunicados.',
    'Só vira destaque quem cumpre todos os critérios essenciais, sem sinal recente ruim, e ainda vale a pena com lucro ou renda menor. Se ninguém passa, o app diz isso e mostra quem chegou mais perto.',
    'O último trimestre é comparado com o anterior e com o mesmo trimestre do ano passado. Quem piorou perde pontos.',
    'Se o lucro de 12 meses está acima da média de 5 anos, a conta do valor usa a média, para não confiar em um pico.',
    'Fundos são avaliados pela carteira que informam à CVM: imóveis, papéis de crédito ou uma mistura.',
  ] },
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
    'A lista só tem Tesouro Direto: não há fonte pública gratuita com taxas de CDB, LCI e LCA. Para esses, digite a oferta e o app compara.',
    'Na comparação, a oferta do banco precisa render 0,5 ponto a mais que o Tesouro, já sem imposto, para compensar o risco e o dinheiro preso.',
    'Retorno líquido contra a Selic (45%), ganho acima da inflação (30%) e estabilidade de preço (25%).',
    'O arquivo do Tesouro pode incluir títulos que só estão disponíveis para resgate. Confira no site do Tesouro Direto.',
  ] },
  { title: 'Limites', items: [
    'O modelo usa o lucro dos últimos 12 meses e as mesmas premissas para todas as empresas. Ele não avalia governança nem mudanças no setor.',
    'As notícias aparecem com título, site e data. O app só avisa quando o título cita um tema de risco, e isso não muda a nota: leia a notícia antes de decidir.',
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
