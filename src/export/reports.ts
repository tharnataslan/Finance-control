import type { DataState } from '../data/store';
import { KIND_LABELS, PAYMENT_LABELS, STATUS_LABELS } from '../data/types';
import { annualSummary, expensesByCategory, inRange } from '../finance/calc';
import { formatDate, monthLabel } from '../lib/dates';
import { formatBRL, formatPercent } from '../lib/money';

/** Entrega um arquivo ao usuário: no iPhone abre a folha de compartilhamento; no computador, baixa. */
export async function deliverFile(blob: Blob, filename: string) {
  const file = new File([blob], filename, { type: blob.type });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  const isTouch = matchMedia('(pointer: coarse)').matches;
  if (isTouch && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: filename });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      // cai no download comum
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Valor em reais com vírgula decimal, sem símbolo (para planilhas pt-BR). */
const plain = (cents: number) => `${cents < 0 ? '-' : ''}${Math.trunc(Math.abs(cents) / 100)},${String(Math.abs(cents) % 100).padStart(2, '0')}`;

function txRows(data: DataState, year: number) {
  const cat = new Map(data.categories.map((c) => [c.id, c.name]));
  const acc = new Map(data.accounts.map((a) => [a.id, a.name]));
  return inRange(data.transactions, `${year}-01-01`, `${year}-12-31`)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((t) => ({
      date: t.date,
      kind: KIND_LABELS[t.kind],
      description: t.description,
      category: t.category_id ? (cat.get(t.category_id) ?? '') : '',
      amount: t.amount_cents,
      signed: t.kind === 'expense' ? -t.amount_cents : t.kind === 'transfer' ? 0 : t.amount_cents,
      status: STATUS_LABELS[t.kind][t.status],
      payment: t.payment_method ? PAYMENT_LABELS[t.payment_method] : '',
      accounts: t.kind === 'transfer' ? [acc.get(t.from_account_id ?? '') ?? '', acc.get(t.to_account_id ?? '') ?? ''].filter(Boolean).join(' → ') : '',
      notes: t.notes ?? '',
    }));
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

export function exportCSV(data: DataState, year: number) {
  const esc = (v: string) => (/[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const header = ['Data', 'Tipo', 'Descrição', 'Categoria', 'Valor (R$)', 'Situação', 'Forma de pagamento', 'Contas', 'Observações'];
  const lines = txRows(data, year).map((r) =>
    [formatDate(r.date), r.kind, r.description, r.category, plain(r.amount), r.status, r.payment, r.accounts, r.notes].map(esc).join(';'),
  );
  // BOM + ponto e vírgula: abre corretamente no Excel em português.
  const blob = new Blob(['﻿' + [header.join(';'), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
  return deliverFile(blob, `lancamentos-${year}.csv`);
}

// ---------------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------------

export async function exportXLSX(data: DataState, year: number) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Finance Control';
  const s = annualSummary(data.transactions, year);
  const money = '"R$" #,##0.00;[Red]-"R$" #,##0.00';

  const ws = wb.addWorksheet('Resumo');
  ws.columns = [{ width: 18 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 16 }];
  ws.addRow([`Relatório anual ${year}`]).font = { bold: true, size: 14 };
  ws.addRow([]);
  const kv: [string, number | string | null][] = [
    ['Receita total', s.income / 100],
    ['Despesa total', s.expense / 100],
    ['Saldo do ano', s.balance / 100],
    ['Taxa de economia', s.savingsRate === null ? '—' : s.savingsRate / 100],
    ['Média mensal de receitas', s.avgIncome === null ? '—' : s.avgIncome / 100],
    ['Média mensal de despesas', s.avgExpense === null ? '—' : s.avgExpense / 100],
    ['Meses com movimentação', s.activeMonths],
  ];
  for (const [k, v] of kv) {
    const row = ws.addRow([k, v]);
    if (typeof v === 'number') row.getCell(2).numFmt = k.startsWith('Taxa') ? '0.0%' : k.startsWith('Meses') ? '0' : money;
  }
  ws.addRow([]);
  const head = ws.addRow(['Mês', 'Receitas', 'Despesas', 'Saldo', 'Economia %']);
  head.font = { bold: true };
  for (const m of s.months) {
    const row = ws.addRow([monthLabel(m.month), m.income / 100, m.expense / 100, m.balance / 100, m.savingsRate === null ? '—' : m.savingsRate / 100]);
    [2, 3, 4].forEach((i) => (row.getCell(i).numFmt = money));
    row.getCell(5).numFmt = '0.0%';
  }

  const wc = wb.addWorksheet('Categorias');
  wc.columns = [{ header: 'Categoria', width: 24 }, { header: 'Despesa', width: 18 }, { header: '% do total', width: 12 }];
  wc.getRow(1).font = { bold: true };
  for (const c of expensesByCategory(inRange(data.transactions, `${year}-01-01`, `${year}-12-31`), data.categories)) {
    const row = wc.addRow([c.name, c.value / 100, c.share === null ? 0 : c.share / 100]);
    row.getCell(2).numFmt = money;
    row.getCell(3).numFmt = '0.0%';
  }

  const wt = wb.addWorksheet('Lançamentos');
  wt.columns = [
    { header: 'Data', width: 12 },
    { header: 'Tipo', width: 14 },
    { header: 'Descrição', width: 32 },
    { header: 'Categoria', width: 20 },
    { header: 'Valor', width: 16 },
    { header: 'Situação', width: 12 },
    { header: 'Pagamento', width: 20 },
    { header: 'Contas', width: 24 },
    { header: 'Observações', width: 30 },
  ];
  wt.getRow(1).font = { bold: true };
  for (const r of txRows(data, year)) {
    const [y, mo, d] = r.date.split('-').map(Number);
    const row = wt.addRow([new Date(Date.UTC(y, mo - 1, d)), r.kind, r.description, r.category, r.amount / 100, r.status, r.payment, r.accounts, r.notes]);
    row.getCell(1).numFmt = 'dd/mm/yyyy';
    row.getCell(5).numFmt = money;
  }
  wt.autoFilter = { from: 'A1', to: 'I1' };

  const buf = await wb.xlsx.writeBuffer();
  return deliverFile(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `relatorio-${year}.xlsx`);
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

export async function exportPDF(data: DataState, year: number) {
  const { jsPDF } = await import('jspdf');
  const autoTable = (await import('jspdf-autotable')).default;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const s = annualSummary(data.transactions, year);
  const brl = (c: number) => formatBRL(c).replace(/ /g, ' ');
  const left = 40;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(`Relatório financeiro ${year}`, left, 50);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(110);
  doc.text(`${data.household.name} · gerado em ${formatDate(new Date().toISOString().slice(0, 10))} · valores realizados`, left, 66);
  doc.setTextColor(20);

  autoTable(doc, {
    startY: 84,
    theme: 'plain',
    styles: { fontSize: 10, cellPadding: 4 },
    columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } },
    body: [
      ['Receita total', brl(s.income)],
      ['Despesa total', brl(s.expense)],
      ['Saldo do ano (economia acumulada)', brl(s.balance)],
      ['Taxa de economia', formatPercent(s.savingsRate)],
      [`Média mensal de receitas (${s.activeMonths} meses com movimentação)`, s.avgIncome === null ? '—' : brl(s.avgIncome)],
      [`Média mensal de despesas (${s.activeMonths} meses com movimentação)`, s.avgExpense === null ? '—' : brl(s.avgExpense)],
      ['Melhor mês', s.best ? `${monthLabel(s.best.month)} (${brl(s.best.balance)})` : '—'],
      ['Pior mês', s.worst ? `${monthLabel(s.worst.month)} (${brl(s.worst.balance)})` : '—'],
    ],
  });

  const y1 = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 18;
  autoTable(doc, {
    startY: y1,
    head: [['Mês', 'Receitas', 'Despesas', 'Saldo', 'Economia']],
    body: s.months.map((m) => [monthLabel(m.month), brl(m.income), brl(m.expense), brl(m.balance), formatPercent(m.savingsRate)]),
    foot: [['Total', brl(s.income), brl(s.expense), brl(s.balance), formatPercent(s.savingsRate)]],
    styles: { fontSize: 9 },
    headStyles: { fillColor: [37, 125, 224] },
    footStyles: { fillColor: [241, 243, 246], textColor: 20 },
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } },
  });

  const cats = expensesByCategory(inRange(data.transactions, `${year}-01-01`, `${year}-12-31`), data.categories);
  if (cats.length) {
    const y2 = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 18;
    autoTable(doc, {
      startY: y2,
      head: [['Categoria', 'Despesa', '% do total']],
      body: cats.map((c) => [c.name, brl(c.value), formatPercent(c.share)]),
      styles: { fontSize: 9 },
      headStyles: { fillColor: [244, 114, 48] },
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' } },
    });
  }

  const rows = txRows(data, year);
  if (rows.length) {
    doc.addPage();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text(`Lançamentos de ${year}`, left, 50);
    autoTable(doc, {
      startY: 62,
      head: [['Data', 'Tipo', 'Descrição', 'Categoria', 'Valor', 'Situação']],
      body: rows.map((r) => [formatDate(r.date), r.kind, r.description, r.category, brl(r.amount), r.status]),
      styles: { fontSize: 8 },
      headStyles: { fillColor: [60, 64, 72] },
      columnStyles: { 4: { halign: 'right' } },
    });
  }

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(140);
    doc.text(`Finance Control · página ${i} de ${pages}`, left, doc.internal.pageSize.getHeight() - 20);
  }
  return deliverFile(doc.output('blob'), `relatorio-${year}.pdf`);
}
