/** Páginas falsas no mesmo formato das fontes reais (números fictícios). */
import { deflateRawSync } from 'node:zlib';
import { SOURCES } from '../server/market';
import { cvmUrl, detailUrl } from '../server/research';

const STOCK_HEAD = ['Papel', 'Cotação', 'P/L', 'P/VP', 'PSR', 'Div.Yield', 'P/Ativo', 'P/Cap.Giro', 'P/EBIT', 'P/Ativ Circ.Liq', 'EV/EBIT', 'EV/EBITDA', 'Mrg Bruta', 'Mrg Ebit', 'Mrg. Líq.', 'Liq. Corr.', 'ROIC', 'ROE', 'Liq.2meses', 'Patrim. Líq', 'Dív.Líq/ Patrim.', 'Cresc. Rec.5a'];
const FII_HEAD = ['Papel', 'Segmento', 'Cotação', 'FFO Yield', 'Dividend Yield', 'P/VP', 'Valor de Mercado', 'Liquidez', 'Qtd de imóveis', 'Preço do m2', 'Aluguel por m2', 'Cap Rate', 'Vacância Média', 'Endereço'];

const table = (head: string[], rows: string[][]) =>
  `<html><body><table><thead><tr>${head.map((h) => `<th><a href="#">${h}</a></th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr class="par"><td><span title="Empresa &amp; Cia"><a href="detalhes.php?papel=${r[0]}">${r[0]}</a></span></td>${r.slice(1).map((c) => `<td>${c}</td>`).join('')}</tr>`).join('\n')}</tbody></table></body></html>`;

const br = (v: number) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function stocksHtml() {
  const rows = [
    ['BOAA3', '20,00', '6,00', '1,20', '0,90', '8,00%', '0,5', '3', '4,00', '-2', '5,00', '4,00', '40,00%', '25,00%', '15,00%', '1,80', '18,00%', '20,00%', '80.000.000,00', '9.500.000.000,00', '0,30', '12,00%'],
    ['BOAA4', '19,00', '5,70', '1,14', '0,90', '8,00%', '0,5', '3', '4,00', '-2', '5,00', '4,00', '40,00%', '25,00%', '15,00%', '1,80', '18,00%', '20,00%', '10.000.000,00', '9.500.000.000,00', '0,30', '12,00%'],
    ['CARA3', '50,00', '45,00', '9,00', '6,00', '0,50%', '3', '9', '30,00', '-9', '32,00', '28,00', '30,00%', '12,00%', '8,00%', '1,20', '9,00%', '20,00%', '90.000.000,00', '2.500.000.000,00', '1,90', '2,00%'],
    ['PREJ3', '3,00', '-4,00', '0,40', '0,30', '0,00%', '0,1', '1', '-9', '-1', '-12,00', '-20,00', '10,00%', '-3,00%', '-8,00%', '0,90', '-2,00%', '-10,00%', '40.000.000,00', '800.000.000,00', '2,40', '-4,00%'],
    ['BANC4', '30,00', '7,00', '1,05', '0,00', '7,50%', '0', '0', '0,00', '0', '0,00', '0,00', '0,00%', '0,00%', '0,00%', '0,00', '0,00%', '15,00%', '300.000.000,00', '150.000.000.000,00', '0,00', '9,00%'],
    ['PARA3', '10,00', '5,00', '0,80', '1', '5,00%', '1', '1', '4,00', '1', '5,00', '4,00', '30,00%', '20,00%', '12,00%', '1,5', '14,00%', '16,00%', '0,00', '100.000.000,00', '0,20', '5,00%'],
  ];
  for (let i = 0; i < 120; i++) {
    const pl = 5 + (i % 20);
    const roe = 6 + ((i * 7) % 22);
    const code = String.fromCharCode(65 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26));
    rows.push([`EX${code}3`, br(8 + (i % 30)), br(pl), br((pl * roe) / 100), '1,00', `${br(i % 9)}%`, '1', '1', br(pl * 0.7), '1', br(pl * 0.8), br(pl * 0.6), '30,00%', `${br(5 + (i % 20))}%`, `${br(3 + (i % 12))}%`, '1,50', `${br(5 + (i % 16))}%`, `${br(roe)}%`, br(2e6 + i * 1e5), br(1e9), br((i % 25) / 10), `${br((i % 25) - 5)}%`]);
  }
  return table(STOCK_HEAD, rows);
}

export function fiisHtml() {
  const rows = [
    ['TIJO11', 'Logística', '100,00', '10,50%', '10,00%', '0,88', '3.000.000.000', '8.000.000', '15', '3.500,00', '300,00', '9,00%', '2,00%', ''],
    ['PAPE11', 'Títulos e Val. Mob.', '9,80', '12,00%', '12,50%', '0,97', '2.000.000.000', '9.000.000', '0', '0,00', '0,00', '0,00%', '0,00%', ''],
    ['ARMA11', 'Multicategoria', '12,99', '30,87%', '27,39%', '0,14', '182.443.000', '398.101', '0', '0,00', '0,00', '0,00%', '0,00%', ''],
    ['VAZI11', 'Escritórios', '60,00', '6,00%', '7,50%', '0,60', '500.000.000', '900.000', '2', '5.000,00', '500,00', '7,00%', '30,00%', ''],
  ];
  for (let i = 0; i < 60; i++) rows.push([`FI${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}11`, i % 2 ? 'Shoppings' : 'Híbrido', br(50 + i), `${br(7 + (i % 6))}%`, `${br(7 + (i % 5))}%`, br(0.7 + (i % 40) / 100), '1.000.000.000', String(200000 + i * 50000), String(1 + (i % 14)), '1', '1', '8,00%', `${br(i % 18)}%`, '']);
  return table(FII_HEAD, rows);
}

export const treasuryCsv = () => [
  'Tipo Titulo;Data Vencimento;Data Base;Taxa Compra Manha;Taxa Venda Manha;PU Compra Manha;PU Venda Manha;PU Base Manha',
  'Tesouro Selic;01/03/2031;21/12/2026;0,05;0,06;18.500,10;18.490,00;18.480,00',
  'Tesouro Prefixado;01/01/2029;02/01/2020;6,50;6,62;600,00;598,00;597,00',
  'Tesouro Prefixado;01/01/2029;21/12/2026;13,10;13,22;780,00;778,00;777,00',
  'Tesouro Prefixado com Juros Semestrais;01/01/2037;21/12/2026;13,50;13,62;850,00;848,00;847,00',
  'Tesouro IPCA+;15/05/2035;21/12/2026;7,20;7,32;2.400,00;2.390,00;2.385,00',
  'Tesouro IPCA+ com Juros Semestrais;15/08/2060;21/12/2026;6,90;7,02;4.100,00;4.080,00;4.070,00',
  'Tesouro IPCA+;15/08/2028;21/12/2026;0,00;8,00;0,00;3.900,00;3.890,00',
  'Tesouro Renda+ Aposentadoria Extra 2040;15/12/2059;21/12/2026;6,95;7,07;900,00;890,00;880,00',
].join('\n');

/** Página de detalhe: cada linha é [rótulo, valor, rótulo, valor...]. */
export function detailHtml(rows: string[][]) {
  const cell = (cls: string, v: string) => `<td class="${cls} w15"><span class="help tips" title="Ajuda">${cls === 'label' ? '?' : ''}</span><span class="txt">${v}</span></td>`;
  return `<table class="w728">${rows.map((r) => `<tr>${r.map((v, i) => cell(i % 2 ? 'data' : 'label', v)).join('')}</tr>`).join('')}</table>`;
}

const stockDetail = (ticker: string) => {
  const bad = ticker === 'BOAA3';
  return detailHtml([
    ['Papel', ticker, 'Cotação', '20,00'], ['Tipo', 'ON NM', 'Data últ cot', '21/12/2026'], ['Empresa', `${ticker} PARTICIPAÇÕES ON NM`, 'Min 52 sem', '10,00'],
    ['Setor', 'Construção Civil', 'Vol $ méd (2m)', '1'], ['Subsetor', 'Incorporações', 'Últ balanço processado', '30/09/2026'],
    ['12 meses', bad ? '-69,01%' : '12,00%', 'P/L', '3'], ['Receita Líquida', '4.000.000.000', 'Receita Líquida', bad ? '800.000.000' : '1.100.000.000'],
    ['Lucro Líquido', '400.000.000', 'Lucro Líquido', bad ? '50.000.000' : '120.000.000'],
  ]);
};
const fiiDetail = (ticker: string) => detailHtml([
  ['FII', ticker, 'Cotação', '100,00'], ['Nome', `FUNDO ${ticker}`, 'Data últ cot', '21/12/2026'], ['Segmento', 'Logística', 'Últ Info Trimestral', '30/09/2026'],
  ['12 meses', '4,00%', 'P/VP', '0,9'], ['FFO', '200.000.000', 'FFO', '50.000.000'], ['Rend. Distribuído', '190.000.000', 'Rend. Distribuído', '48.000.000'],
]);

/** ZIP de um arquivo só, no mesmo formato dos da CVM. */
export function zip(name: string, content: string): Buffer {
  const data = deflateRawSync(Buffer.from(content, 'latin1'));
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(30 + name.length + data.length, 16);
  return Buffer.concat([local, Buffer.from(name), data, central, Buffer.from(name), end]);
}

const fcaCsv = () => ['CNPJ_Companhia;Data_Referencia;Codigo_Negociacao', '11.111.111/0001-11;2026-01-01;BOAA3', '22.222.222/0001-22;2026-01-01;BANC4', ...Array.from({ length: 120 }, (_, i) => `${i}-X;2026-01-01;EX${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}3`)].join('\r\n');
const ipeCsv = () => ['CNPJ_Companhia;Nome_Companhia;Categoria;Tipo;Assunto;Data_Entrega;Link_Download',
  '11.111.111/0001-11;BOAA;Fato Relevante;;Revisão das projeções;2026-12-01;https://www.rad.cvm.gov.br/ENET/x?1',
  '11.111.111/0001-11;BOAA;Fato Relevante;;Antigo;2026-01-01;https://www.rad.cvm.gov.br/ENET/x?2',
  '11.111.111/0001-11;BOAA;Assembleia;;Edital;2026-12-02;https://www.rad.cvm.gov.br/ENET/x?3',
  ...Array.from({ length: 120 }, (_, i) => `${i}-X;EX;Comunicado ao Mercado;;Aquisição de participação relevante;2026-11-10;http://www.rad.cvm.gov.br/ENET/y?${i}`)].join('\r\n');

/** `fetch` falso: devolve as páginas acima; as fontes em `down` respondem 503. */
export function fakeMarket(down: (keyof typeof SOURCES | 'detail' | 'cvm')[] = []): typeof fetch {
  const latin1 = (s: string) => new Response(Buffer.from(s, 'latin1'));
  return (async (input: string | URL | Request) => {
    const url = String(input);
    const ticker = /papel=(\w+)$/.exec(url)?.[1];
    if (ticker && url === detailUrl(ticker)) return down.includes('detail') ? new Response('', { status: 503 }) : latin1(ticker.endsWith('11') ? fiiDetail(ticker) : stockDetail(ticker));
    if (url === cvmUrl('FCA', 2026)) return down.includes('cvm') ? new Response('', { status: 503 }) : new Response(new Uint8Array(zip('fca_cia_aberta_valor_mobiliario_2026.csv', fcaCsv())));
    if (url === cvmUrl('IPE', 2026)) return down.includes('cvm') ? new Response('', { status: 503 }) : new Response(new Uint8Array(zip('ipe_cia_aberta_2026.csv', ipeCsv())));
    const key = (Object.keys(SOURCES) as (keyof typeof SOURCES)[]).find((k) => SOURCES[k] === String(input));
    if (!key || down.includes(key)) return new Response('fora do ar', { status: 503 });
    switch (key) {
      case 'stocks': return latin1(stocksHtml());
      case 'fiis': return latin1(fiisHtml());
      case 'selic': return Response.json([{ data: '21/12/2026', valor: '14.00' }]);
      case 'ipca12m': return Response.json([{ data: '01/11/2026', valor: '4.40' }]);
      case 'focus': return Response.json({ value: [{ Data: '2026-12-18', Mediana: 4.1 }] });
      case 'treasury': return latin1(treasuryCsv());
    }
  }) as typeof fetch;
}
