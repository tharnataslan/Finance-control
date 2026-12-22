/**
 * Escolha dos destaques. A nota do ranking olha 12 meses; aqui entra a situação recente de cada
 * finalista, que pode tirar o primeiro colocado do topo. Tudo por regra fixa, com fonte e data.
 */
import { headerKey, isoFromBR, parseNumberBR } from './parse.js';
import { ASSUMPTIONS, n, p } from './rules.js';
import { change, type Portfolio, type Statements, type Trio } from './statements.js';
import type { AssetClass, Fact, Highlight, Outlook, Ranked, Research } from './types.js';

const SOURCE = 'Fundamentus';
const bi = (v: number) => (Math.abs(v) >= 1e9 ? `R$ ${n(v / 1e9)} bi` : `R$ ${n(v / 1e6)} mi`);

/** Último trimestre em ritmo anual, comparado com os 12 meses. -20 = ritmo 20% menor. Null se não der para comparar. */
export function pace(last12m: number | null, last3m: number | null): number | null {
  if (last12m === null || last3m === null || last12m <= 0) return null;
  return ((last3m * 4) / last12m - 1) * 100;
}

/** Interpreta a página de detalhe de uma ação ou FII. */
export function readResearch(kind: 'acoes' | 'fiis', ticker: string, detail: Map<string, string[]>, url: string, today: string, official: { statements?: Statements; portfolio?: Portfolio } = {}): Research {
  const text = (label: string, i = 0) => detail.get(headerKey(label))?.[i] ?? '';
  const num = (label: string, i = 0) => parseNumberBR(text(label, i));
  const balance = isoFromBR(text(kind === 'acoes' ? 'Últ balanço processado' : 'Últ Info Trimestral'));
  const quoted = isoFromBR(text('Data últ cot')) ?? today;
  const facts: Fact[] = [];
  let points = 0;
  let red = false;
  /** Queda contra o trimestre anterior impede chamar de promissor, mesmo com o ano bom. */
  let slipping = false;

  const compare = (label: string, name: string, weight: number) => {
    const change = pace(num(label, 0), num(label, 1));
    const quarter = num(label, 1);
    if (change === null || quarter === null || !balance) return;
    const tone = change >= 5 ? 'good' : change <= -15 ? 'bad' : 'neutral';
    const verb = change >= 5 ? `ritmo ${p(change, 0)} acima` : change <= -5 ? `ritmo ${p(-change, 0)} abaixo` : 'em linha com';
    facts.push({ text: `${name} de ${bi(quarter)} no último trimestre, ${verb} ${change >= 5 || change <= -5 ? 'da média' : 'a média'} de 12 meses.${change >= 40 ? ' Alta tão forte pode incluir ganho que não se repete.' : ''}`, tone, source: SOURCE, date: balance, url });
    // Alta que pode ser ganho único aparece, mas não dá vantagem.
    points += (change >= 40 ? 0 : Math.max(-1, Math.min(0.5, change / 40))) * weight;
    if (change <= -40) red = true;
  };
  const compareQuarter = (t: Trio, name: string, weight: number, s: Statements) => {
    const previous = change(t.now, t.previous);
    const year = change(t.now, t.yearAgo);
    const loss = t.now < 0;
    const move = (v: number) => (Math.abs(v) < 0.5 ? 'ficou estável' : `${v > 0 ? 'subiu' : 'caiu'} ${p(Math.abs(v), 0)}`);
    const parts = [previous !== null && `${move(previous)} contra o trimestre anterior`, year !== null && `${move(year)} contra o mesmo trimestre do ano passado`].filter(Boolean);
    const worst = Math.min(previous ?? 0, year ?? 0);
    facts.push({
      text: `${name} de ${bi(t.now)} no trimestre${loss ? ', no vermelho' : parts.length ? `: ${parts.join(' e ')}` : ''}.`,
      tone: loss || worst <= -15 ? 'bad' : worst >= 0 && Math.max(previous ?? 0, year ?? 0) >= 5 ? 'good' : 'neutral', source: 'CVM', date: s.end, url: s.url,
    });
    // O mesmo trimestre do ano passado pesa mais: não sofre com a época do ano.
    points += Math.max(-1, Math.min(0.5, (year ?? 0) / 40)) * weight + Math.max(-1, Math.min(0.25, (previous ?? 0) / 40)) * weight * 0.6;
    if (loss || (year !== null && year <= -40)) red = true;
    if (previous !== null && previous <= -10) slipping = true;
  };
  const s = official.statements;
  if (s?.profit) {
    compareQuarter(s.profit, 'Lucro', 10, s);
    if (s.revenue) compareQuarter(s.revenue, 'Receita', 5, s);
  } else if (kind === 'acoes') {
    compare('Lucro Líquido', 'Lucro', 14);
    compare('Receita Líquida', 'Receita', 6);
  } else {
    compare('FFO', 'Caixa gerado (FFO)', 12);
    compare('Rend. Distribuído', 'Rendimento distribuído', 8);
  }

  const vacancy = official.portfolio?.vacancy ?? [];
  if (vacancy.length && official.portfolio!.propertyShare >= 0.5) {
    const [now, ...before] = vacancy;
    const other = before.map((v) => ({ v, d: Math.abs(v.value - now.value) })).sort((a, b) => b.d - a.d)[0];
    const jump = !!other && other.d >= 5;
    const br = (d: string) => d.split('-').reverse().join('/');
    facts.push({
      text: `Vacância informada pelo fundo: ${p(now.value)} da área em ${br(now.date)}${jump ? `, contra ${p(other.v.value)} em ${br(other.v.date)}. Mudança brusca: confira no relatório do fundo` : ''}.`,
      tone: now.value > 15 || jump ? 'bad' : 'neutral', source: 'CVM', date: now.date, url: 'https://dados.cvm.gov.br/dataset/fii-doc-inf_trimestral',
    });
    if (now.value > 15) points -= 4;
    if (jump) {
      points -= 3;
      slipping = true;
    }
  }

  const year = num('12 meses');
  if (year !== null) {
    const fell = year <= -30;
    facts.push({
      text: Math.abs(year) < 0.5 ? 'Preço estável em 12 meses.' : year >= 0 ? `Preço subiu ${p(year, 0)} em 12 meses.` : `Preço caiu ${p(-year, 0)} em 12 meses${fell ? ': o mercado vê um problema que o balanço pode ainda não mostrar' : ''}.`,
      tone: fell ? 'bad' : year >= 10 ? 'good' : 'neutral', source: SOURCE, date: quoted, url,
    });
    points += year <= -30 ? -10 : year <= -15 ? -4 : year >= 10 ? 3 : 0;
    if (year <= -45) red = true;
  }
  if (!balance || Date.parse(today) - Date.parse(balance) > 200 * 86_400_000) {
    facts.push({ text: 'Balanço com mais de 6 meses ou sem data: a análise pode estar defasada.', tone: 'bad', source: SOURCE, date: balance ?? quoted, url });
    points -= 8;
    red = true;
  }

  const adjustment = Math.round(Math.max(-30, Math.min(10, points)));
  const compared = facts.length > 1;
  const outlook: Outlook = red || adjustment <= -10 ? 'atencao' : adjustment >= 3 && compared && !slipping ? 'promissor' : 'estavel';
  const sector = kind === 'acoes' ? [text('Setor'), text('Subsetor')].filter(Boolean).join(' · ') : text('Segmento');
  return { name: text(kind === 'acoes' ? 'Empresa' : 'Nome') || ticker, sector, outlook, adjustment, facts, filings: [] };
}

const passed = (r: Ranked) => r.checks.filter((c) => c.ok).length;
/** Nota do ranking corrigida pela situação recente e pelos critérios básicos cumpridos. */
export const finalScore = (r: Ranked) => r.score + (r.research?.adjustment ?? 0) + (passed(r) / r.checks.length - 0.7) * 30;

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

function whyBehind(r: Ranked, winner: Ranked): string {
  if (r.unverified) return r.unverified;
  const bad = r.research?.facts.filter((f) => f.tone === 'bad') ?? [];
  if (bad.length) return bad.map((f) => f.text).join(' ');
  const tie = Math.abs(finalScore(winner) - finalScore(r)) < 2 ? 'Quase empatado com o destaque. ' : '';
  const adj = (x: Ranked) => x.research?.adjustment ?? 0;
  const result = r.research?.facts[0];
  if (r.score >= winner.score && adj(r) < adj(winner) && result) return `${tie}A nota é igual ou maior, mas a situação recente melhorou menos. ${result.text}`;
  const failed = r.checks.find((c) => !c.ok && winner.checks.find((w) => w.label === c.label)?.ok);
  if (failed) return `${tie}Não cumpre “${lower(failed.label)}”: ${failed.actual} (o ideal é ${failed.target}).`;
  const gap = r.parts.map((x) => ({ x, d: (winner.parts.find((w) => w.label === x.label)?.score ?? 0) - x.score })).sort((a, b) => b.d - a.d)[0];
  return gap && gap.d > 0 ? `${tie}Fica atrás em “${lower(gap.x.label)}”: ${gap.x.score} contra ${gap.x.score + gap.d}.` : 'Praticamente empatado com o destaque.';
}

/** O principal ponto fraco do próprio destaque, para a conclusão não parecer melhor do que é. */
function weakness(r: Ranked): string {
  const bad = r.research?.facts.find((f) => f.tone === 'bad');
  const failed = r.checks.filter((c) => !c.ok).slice(0, bad ? 1 : 2).map((c) => `não cumpre “${lower(c.label)}” (${c.actual})`);
  const all = [...(bad ? [lower(bad.text).replace(/\.$/, '')] : []), ...failed];
  if (all.length) return `${all.join('; ')}.`;
  return r.cautions[0] ? lower(r.cautions[0]) : 'nenhum critério falhou, mas o app não avalia gestão, contratos nem notícias.';
}

/** Cumpre todos os critérios essenciais e tem nota boa: merece ser pesquisado mesmo fora do topo. */
export const passesEssentials = (r: Ranked) => !r.unverified && r.score >= ASSUMPTIONS.solidScore && r.checks.every((c) => c.ok || !c.core);

/** O que impede um finalista de passar com folga: critério essencial, sinal recente ruim ou nota baixa. */
export function blockers(r: Ranked): string[] {
  const out = r.checks.filter((c) => c.core && !c.ok).map((c) => `Não cumpre “${lower(c.label)}”: ${c.actual} (o ideal é ${c.target}).`);
  out.push(...(r.research?.facts.filter((f) => f.tone === 'bad').map((f) => f.text) ?? []));
  if (r.research?.outlook === 'atencao' && !out.length) out.push('A situação recente pede atenção.');
  if (r.score < ASSUMPTIONS.solidScore) out.push(`Nota ${r.score}, abaixo do mínimo de ${ASSUMPTIONS.solidScore}.`);
  return out;
}

/** Destaque de ações ou FIIs entre os finalistas pesquisados. Sem pesquisa nenhuma, não há destaque. */
export function pickHighlight(items: Ranked[]): Highlight | null {
  const finalists = items.filter((r) => r.research).sort((a, b) => finalScore(b) - finalScore(a) || a.id.localeCompare(b.id));
  const able = finalists.filter((r) => !r.unverified);
  const calm = able.filter((r) => r.research!.outlook !== 'atencao');
  // Quem passa em tudo vence. Se ninguém passa, aparece o que chegou mais perto, dito com clareza.
  const near = [...(calm.length ? calm : able)].sort((a, b) => blockers(a).length - blockers(b).length);
  const winner = near[0];
  if (!winner) return null;
  const missing = blockers(winner);
  const solid = missing.length === 0;
  const { outlook } = winner.research!;
  const why: string[] = [];
  const first = items[0];
  if (first.id !== winner.id) why.push(`${first.title} tem nota maior no ranking (${first.score} contra ${winner.score}), mas ficou atrás na escolha. ${whyBehind(first, winner)}`);
  why.push(`Cumpre ${passed(winner)} de ${winner.checks.length} critérios de um bom investimento do tipo.`);
  why.push(...winner.reasons.slice(0, 3));
  why.push(...winner.research!.facts.filter((f) => f.tone === 'good').map((f) => f.text));
  const cheap = (winner.upside ?? 0) > 0;
  const headline = !solid && outlook !== 'atencao' ? 'Chegou mais perto, mas não passou com folga. Vale esperar ou investir pouco.' : {
    promissor: cheap ? 'Barato para o que entrega, e o resultado recente melhorou.' : 'O resultado recente melhorou, mas o preço já está acima do valor estimado.',
    estavel: `Melhor combinação de preço, qualidade e resultado entre os finalistas${cheap ? '' : ', mas o preço já está acima do valor estimado'}.`,
    atencao: 'É o melhor dos finalistas, mas todos têm sinais recentes ruins. Vale esperar.',
  }[outlook];
  return { id: winner.id, solid, missing, headline, risk: weakness(winner), why, others: finalists.filter((r) => r !== winner).slice(0, 4).map((r) => ({ id: r.id, title: r.title, text: whyBehind(r, winner) })) };
}

/** Na renda fixa o melhor título depende do objetivo: o destaque traz também a melhor opção dos outros. */
export function pickBond(items: Ranked[]): Highlight | null {
  const winner = items[0];
  if (!winner) return null;
  const kind = (r: Ranked) => r.id.split('-')[0];
  const goals: Record<string, string> = {
    selic: 'Para reserva de emergência ou dinheiro que você pode precisar a qualquer momento.',
    prefixado: 'Para travar a taxa de hoje, se você acha que os juros vão cair e pode esperar o vencimento.',
    ipca: 'Para objetivos longos, como aposentadoria: garante ganho acima da inflação até o vencimento.',
  };
  const others = ['selic', 'prefixado', 'ipca'].filter((k) => k !== kind(winner)).map((k) => items.find((r) => kind(r) === k)).filter((r): r is Ranked => !!r);
  return {
    id: winner.id,
    solid: true,
    missing: [],
    headline: goals[kind(winner)],
    risk: weakness(winner),
    why: [`Cumpre ${passed(winner)} de ${winner.checks.length} critérios de um bom título.`, ...winner.reasons],
    others: others.map((r) => ({ id: r.id, title: r.title, text: goals[kind(r)] })),
  };
}

export const FINALISTS: Record<Exclude<AssetClass, 'renda-fixa'>, number> = { acoes: 10, fiis: 8 };
