/**
 * Teste de interface ponta a ponta com dois "celulares" (iPhone e Android emulados) usando a
 * MESMA conta, contra Postgres + PostgREST reais com supabase/schema.sql. Usa o build de
 * produção (modo e2e) com service worker, para testar também o funcionamento offline.
 * Gera capturas em ui-shots/. Uso: npm run test:ui
 */
import { spawn, execSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const ROOT = new URL('..', import.meta.url).pathname;
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SECRET = 'test-secret-test-secret-test-secret-123456';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const h = b64({ alg: 'HS256', typ: 'JWT' });
const p = b64({ sub: USER, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 7200 });
const TOKEN = `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`;
const PORT = 5199;
const APP = `http://localhost:${PORT}`;
const results = [];
const ok = (name, cond, extra = '') => {
  results.push({ name, ok: !!cond, extra });
  console.log(`${cond ? '✔' : '✘'} ${name}${extra ? ` — ${extra}` : ''}`);
};

mkdirSync(`${ROOT}ui-shots`, { recursive: true });
execSync(`bash ${ROOT}scripts/db-up.sh`, { stdio: 'inherit' });
const env = { ...process.env, VITE_E2E_REST: 'http://localhost:54330', VITE_E2E_TOKEN: TOKEN, VITE_E2E_USER: USER };
execSync('npx vite build --mode e2e --outDir dist-e2e', { cwd: ROOT, env, stdio: 'ignore' });
const server = spawn(`${ROOT}node_modules/.bin/vite`, ['preview', '--outDir', 'dist-e2e', '--port', String(PORT), '--strictPort'], { cwd: ROOT, env, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 2500));

// Resultado da busca de investimentos gerado pelo código real do servidor, com fontes falsas.
// Depois do build: criar o servidor do Vite muda NODE_ENV para development neste processo.
const { createServer } = await import('vite');
const loader = await createServer({ root: ROOT, server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'error' });
const { scan } = await loader.ssrLoadModule('/server/market.ts');
const { fakeMarket } = await loader.ssrLoadModule('/tests/marketFixtures.ts');
const SCAN = await scan(fakeMarket(), new Date('2026-12-22T15:00:00Z'));
await loader.close();

const browser = await chromium.launch();
let exitCode = 0;
try {
  const ctxA = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 2, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
  const ctxB = await browser.newContext({ ...devices['Pixel 7'], locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
  const A = await ctxA.newPage();
  const B = await ctxB.newPage();
  const errors = [];
  for (const pg of [A, B]) pg.on('pageerror', (e) => errors.push(e.message));

  const shot = (pg, name) => pg.screenshot({ path: `${ROOT}ui-shots/${name}.png`, fullPage: true });
  const noHScroll = async (pg) => pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  const syncIdle = (pg) => pg.waitForSelector('button[aria-label="Sincronização: Sincronizado"]', { timeout: 15000 });

  await A.goto(APP);
  await A.waitForSelector('text=Saldo atual');
  await syncIdle(A);
  ok('Abre direto na Home, indicadores zerados', (await A.locator('text=R$ 0,00').count()) >= 2);
  await shot(A, '01-inicio-vazio');
  await B.goto(APP);
  await syncIdle(B);

  // Lançamento rápido (Quick Entry): valor, categoria, data e pagamento; descrição opcional.
  const dlg = 'div[role="dialog"]';
  const t0 = Date.now();
  await A.click('button[aria-label="Novo lançamento"]');
  ok('Quick Entry: abre como "Nova despesa" com "À vista" e data "Hoje" visíveis',
    (await A.locator(`${dlg} h2:has-text("Nova despesa")`).isVisible())
    && (await A.getAttribute('button[role="radio"]:has-text("À vista")', 'aria-checked')) === 'true'
    && (await A.locator(`${dlg} >> text=Hoje`).isVisible()));
  ok('Quick Entry: campo de valor focado, sem seleção do texto', await A.evaluate(() => {
    const el = document.activeElement;
    return el instanceof HTMLInputElement && el.getAttribute('aria-label') === 'Valor' && el.selectionStart === el.value.length && el.selectionEnd === el.value.length;
  }));
  ok('Quick Entry: nenhuma categoria selecionada automaticamente', (await A.locator(`${dlg} div[aria-label="Categoria"] button[aria-checked="true"]`).count()) === 0);
  ok('Quick Entry: até 6 atalhos de categoria + "Todas as categorias"', (await A.locator(`${dlg} div[aria-label="Categoria"] button`).count()) === 6 && await A.locator('text=Todas as categorias').isVisible());
  await A.keyboard.type('4590');
  ok('Quick Entry: digitar sem apagar o valor inicial', (await A.inputValue('input[aria-label="Valor"]')).replace(/\s/g, ' ') === 'R$ 45,90');
  await A.click(`${dlg} button:has-text("Lançar despesa")`);
  ok('Quick Entry: sem categoria mostra aviso e mantém o valor', await A.locator('text=Escolha uma categoria.').isVisible() && (await A.inputValue('input[aria-label="Valor"]')).includes('45,90'));
  await A.click('button[role="radio"]:has-text("Alimentação")');
  await shot(A, '02-lancamento-rapido');
  await A.click(`${dlg} button:has-text("Lançar despesa")`);
  await A.waitForSelector('text=Despesa lançada');
  ok('Quick Entry: despesa lançada com valor + categoria (data e pagamento padrão)', true, `${Date.now() - t0} ms automatizado`);
  ok('Formulário fecha após salvar', (await A.locator(dlg).count()) === 0);
  ok('Saldo reduzido após despesa à vista paga', await A.waitForSelector('text=-R$ 45,90', { timeout: 5000 }).then(() => true, () => false));

  await syncIdle(A);
  await B.waitForTimeout(500);
  await B.evaluate(() => window.dispatchEvent(new Event('online')));
  await B.waitForSelector('text=-R$ 45,90', { timeout: 15000 });
  ok('Celular B recebe a despesa criada no celular A', true);

  // Descrição personalizada (em "Mais opções") e prevenção de duplicidade
  await A.click('button[aria-label="Novo lançamento"]');
  await A.keyboard.type('2000');
  await A.click('button[role="radio"]:has-text("Alimentação")');
  await A.click(`${dlg} button:has-text("Mais opções")`);
  await A.fill('input[aria-label="Descrição"]', 'Mercado');
  await A.evaluate(() => {
    const b = [...document.querySelectorAll('div[role="dialog"] button')].find((x) => x.textContent?.includes('Lançar despesa'));
    b.click(); b.click(); b.click();
  });
  await A.waitForSelector('text=Despesa lançada');
  await A.goto(`${APP}/#/movimentacoes`);
  await A.waitForSelector('button:has-text("Mercado")');
  await A.waitForTimeout(300);
  ok('Descrição personalizada preservada; 3 toques seguidos geram 1 lançamento', (await A.locator('button:has-text("Mercado")').count()) === 1);
  ok('Sem descrição: lançamento salvo com o nome da categoria', (await A.locator('main button:has-text("Alimentação"):not(:has-text("Mercado")):not(:has-text("Padaria"))').count()) >= 1);
  await A.goto(`${APP}/#/inicio`);

  // Data alterável por toque, sem abrir "Mais opções"
  await A.click('button[aria-label="Novo lançamento"]');
  const yest = await A.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  await A.fill(`${dlg} input[type="date"]`, yest);
  ok('Data alterada direto no formulário principal ("Ontem")', await A.locator(`${dlg} >> text=Ontem`).isVisible());
  await A.click('button[aria-label="Fechar"]');

  // Receita nova não nasce como recebida
  await A.click('button[aria-label="Novo lançamento"]');
  await A.click('button[role="radio"]:has-text("Receita")');
  const aReceber = await A.getAttribute('button[role="radio"]:has-text("A receber")', 'aria-checked');
  await shot(A, '19-receita-a-receber');
  ok('Receita nova começa como "A receber" (só entra no saldo após confirmação)', aReceber === 'true');
  await A.click('button[aria-label="Fechar"]');

  // Offline
  await ctxA.setOffline(true);
  await A.evaluate(() => { window.__offline = true; window.dispatchEvent(new Event('offline')); });
  await A.click('button[aria-label="Novo lançamento"]');
  await A.fill('input[aria-label="Valor"]', '1250');
  await A.click('button[role="radio"]:has-text("Alimentação")');
  await A.click(`${dlg} button:has-text("Mais opções")`);
  await A.fill('input[aria-label="Descrição"]', 'Padaria offline');
  await A.click(`${dlg} button:has-text("Lançar despesa")`);
  await A.waitForSelector('text=Padaria offline');
  await A.waitForSelector('text=/Offline · 1 a enviar/', { timeout: 10000 });
  ok('Registro offline salvo e indicado como pendente', true);
  await shot(A, '03-offline-pendente');
  await A.reload();
  await A.waitForSelector('text=Padaria offline', { timeout: 10000 });
  ok('Reabrir o app offline mantém dados e pendência (service worker + IndexedDB)', await A.locator('text=/1 a enviar/').isVisible());
  await ctxA.setOffline(false);
  await A.evaluate(() => { window.__offline = false; window.dispatchEvent(new Event('online')); });
  await syncIdle(A);
  await B.evaluate(() => window.dispatchEvent(new Event('online')));
  await B.waitForSelector('text=Padaria offline', { timeout: 15000 });
  ok('Ao voltar a internet sincroniza e o celular B recebe', true);

  // Cartão + compra parcelada
  await A.click('nav >> text=Movimentações');
  await A.click('button[role="radio"]:has-text("Cartões")');
  await A.click('text=Adicionar cartão');
  await A.fill('input[placeholder="Ex.: Nubank"]', 'Nubank');
  await A.fill('input[aria-label="Limite total"]', '500000');
  const selects = A.locator('div[role="dialog"] select');
  await selects.nth(0).selectOption('3');
  await selects.nth(1).selectOption('10');
  await A.click('div[role="dialog"] button:has-text("Salvar")');
  await A.waitForSelector('text=Cartão cadastrado');
  await A.click('button[aria-label="Novo lançamento"]');
  await A.fill('input[aria-label="Valor"]', '120000');
  await A.click('button[role="radio"]:has-text("Compras")');
  await A.click('button[role="radio"]:has-text("Crédito")');
  ok('Crédito: único cartão cadastrado já indicado', (await A.getAttribute('button[role="radio"]:has-text("Nubank")', 'aria-checked')) === 'true');
  await A.selectOption('select[aria-label="Parcelas"]', '6');
  ok('Mostra valor da parcela no formulário', await A.locator('text=6x de R$ 200,00').isVisible());
  await A.click(`${dlg} button:has-text("Mais opções")`);
  await A.fill('input[aria-label="Descrição"]', 'Geladeira');
  await shot(A, '20-credito-parcelado');
  await A.click(`${dlg} button:has-text("Lançar despesa")`);
  await A.waitForSelector('text=Despesa lançada');
  await A.click('text=Nubank');
  await A.waitForSelector('text=Compras parceladas');
  ok('Fatura mostra a parcela de R$ 200,00', (await A.locator('text=R$ 200,00').count()) > 0);
  ok('Limite disponível = 5.000 − 1.200', await A.locator('text=R$ 3.800,00').first().isVisible());
  await shot(A, '04-cartao');

  // Telas principais e ausência de rolagem horizontal (mobile)
  const routes = [['inicio', '05-inicio'], ['movimentacoes', '06-historico'], ['movimentacoes/recorrencias', '07-recorrentes'], ['planejamento', '08-orcamento'], ['planejamento/projecao', '09-projecao'], ['planejamento/metas', '10-metas'], ['mais', '11-mais'], ['mais/patrimonio', '12-patrimonio'], ['mais/relatorios', '13-relatorios'], ['mais/backup', '14-backup'], ['mais/categorias', '15-categorias']];
  let allFit = true;
  for (const [r, name] of routes) {
    await A.goto(`${APP}/#/${r}`);
    await A.waitForTimeout(400);
    if (!(await noHScroll(A))) { allFit = false; console.log('  rolagem horizontal em', r); }
    await shot(A, name);
  }
  ok('Sem rolagem horizontal em 11 telas (iPhone 13)', allFit);

  // Investimentos: buscar, detalhar, reabrir offline e falha da fonte sem perder a última lista
  await A.evaluate((body) => {
    const real = window.fetch;
    window.__marketDown = false;
    window.fetch = (input, init) => (String(input) === '/api/investimentos'
      ? Promise.resolve(window.__marketDown ? Response.json({ error: 'As fontes de dados não responderam.' }, { status: 502 }) : Response.json(body))
      : String(input).startsWith('/api/noticias?') ? Promise.resolve(Response.json({ fetchedAt: body.generatedAt, items: Object.fromEntries(new URL(String(input), location.href).searchParams.get('ativos').split('|').map((x) => x.split(':')[0]).map((id) => [id, [{ title: `Lucro de ${id} cai 12% no trimestre`, url: 'https://example.com/n', source: 'example.com', date: '2026-12-20', topic: 'resultado pior' }]])) }))
      : real(input, init));
  }, SCAN);
  await A.click('nav >> text=Investimentos');
  ok('Investimentos: abre vazio, sem buscar nada sozinho', await A.waitForSelector('text=/Toque em .Atualizar./').then(() => true, () => false));
  await A.click('button:has-text("Atualizar")');
  await A.waitForSelector('text=/Atualizado em/');
  ok('Investimentos: ranking de ações com data e fonte', await A.locator('text=/Fonte: Fundamentus/').isVisible() && (await A.locator('main [aria-label^="Nota "]').count()) === 10);
  await shot(A, '23-investimentos-acoes');
  ok('Investimentos: topo mostra o melhor de cada tipo', (await A.locator('section:has(h2:has-text("Melhores opções agora")) button').count()) === 3);
  await A.locator('section:has(h2:has-text("Melhores opções agora")) button').first().click();
  ok('Investimentos: destaque explica o porquê, os critérios, a situação recente e os outros', (await Promise.all([/Por que (é o destaque|chegou mais perto)/, 'Critérios de um bom investimento', 'Situação recente', 'Por que não os outros finalistas'].map((t) => A.locator(`${dlg} h2`).filter({ hasText: t }).count()))).every((c) => c === 1));
  ok('Investimentos: notícias com fonte, data, link e alerta', await A.locator(`${dlg} a[href="https://example.com/n"]`).filter({ hasText: 'Para ler: resultado pior' }).filter({ hasText: 'example.com, 20/12/2026' }).isVisible());
  ok('Investimentos: mostra a situação da pessoa para investir', (await Promise.all(['Sobra por mês', 'Livre para investir hoje', 'Já investido'].map((t) => A.locator(`section:has(h2:has-text("Para o seu bolso")) >> text=${t}`).count()))).every((c) => c === 1));
  const viewport = A.viewportSize();
  await A.setViewportSize({ width: viewport.width, height: 2600 });
  await A.waitForTimeout(400);
  await A.screenshot({ path: `${ROOT}ui-shots/24b-investimentos-destaque.png` });
  await A.setViewportSize(viewport);
  await A.click('button[aria-label="Fechar"]');
  await A.locator('main button:has([aria-label^="Nota "])').first().click();
  ok('Investimentos: detalhe mostra a composição da nota', (await A.locator(`${dlg} >> text=Valor estimado x preço`).count()) === 1);
  await A.waitForTimeout(300);
  await A.screenshot({ path: `${ROOT}ui-shots/24-investimentos-detalhe.png` });
  await A.click('button[aria-label="Fechar"]');
  let investFit = await noHScroll(A);
  for (const [t, name] of [['FIIs', '25-investimentos-fiis'], ['Renda fixa', '26-investimentos-renda-fixa']]) {
    await A.click(`button[role="radio"]:has-text("${t}")`);
    await A.waitForTimeout(200);
    investFit = (await noHScroll(A)) && investFit;
    await shot(A, name);
  }
  const offer = A.locator('section:has(h2:has-text("Comparar CDB, LCI ou LCA"))');
  await offer.locator('input[inputmode="decimal"]').fill('115');
  ok('Investimentos: compara a oferta do banco com o Tesouro', await offer.locator('text=/Vale a pena/').isVisible());
  await offer.locator('input[inputmode="decimal"]').fill('80');
  ok('Investimentos: oferta fraca mostra a taxa que valeria a pena', await offer.locator('text=Para valer a pena').isVisible());
  investFit = (await noHScroll(A)) && investFit;
  await shot(A, '27-investimentos-oferta');
  ok('Investimentos: sem rolagem horizontal nas 3 listas', investFit);
  await A.evaluate(() => { window.__marketDown = true; });
  await A.click('button:has-text("Atualizar")');
  ok('Investimentos: falha da fonte avisa e mantém a última lista', await A.waitForSelector('div[role="alert"]').then(() => true, () => false) && await A.locator('text=/Atualizado em/').isVisible());
  await ctxA.setOffline(true);
  await A.reload();
  ok('Investimentos: última lista abre offline', await A.waitForSelector('text=/Atualizado em/', { timeout: 10000 }).then(() => true, () => false));
  await ctxA.setOffline(false);
  await A.evaluate(() => window.dispatchEvent(new Event('online')));
  await syncIdle(A).catch(() => {});

  // Conflito: B offline edita o mesmo valor que A
  await B.goto(`${APP}/#/movimentacoes`);
  await B.waitForSelector('text=Mercado');
  await ctxB.setOffline(true);
  await B.evaluate(() => { window.__offline = true; });
  await B.click('text=Mercado');
  await B.click('div[role="dialog"] button:has-text("Editar")');
  await B.fill('div[role="dialog"] input[aria-label="Valor"]', '4700');
  await B.click('div[role="dialog"] button:has-text("Salvar")');
  await A.goto(`${APP}/#/movimentacoes`);
  await A.click('text=Mercado');
  await A.click('div[role="dialog"] button:has-text("Editar")');
  await A.fill('div[role="dialog"] input[aria-label="Valor"]', '4800');
  await A.click('div[role="dialog"] button:has-text("Salvar")');
  await syncIdle(A);
  await ctxB.setOffline(false);
  await B.evaluate(() => { window.__offline = false; window.dispatchEvent(new Event('online')); });
  // Quem enviar por último recebe o conflito (depende da ordem de chegada ao servidor).
  const who = await Promise.race([
    A.waitForSelector('text=/1 conflito/', { timeout: 20000 }).then(() => A),
    B.waitForSelector('text=/1 conflito/', { timeout: 20000 }).then(() => B),
  ]);
  ok('Edição simultânea do mesmo valor gera conflito visível (sem sobrescrever)', true, who === A ? 'no celular A' : 'no celular B');
  await who.click('text=/1 conflito/');
  await shot(who, '16-conflito');
  await who.click('text=Usar a do outro celular');
  await who.goto(`${APP}/#/inicio`);
  await syncIdle(who);
  const other = who === A ? B : A;
  await other.goto(`${APP}/#/inicio`);
  await other.evaluate(() => window.dispatchEvent(new Event('online')));
  await syncIdle(other);
  await A.goto(`${APP}/#/movimentacoes`);
  await B.goto(`${APP}/#/movimentacoes`);
  await A.waitForTimeout(800);
  const valA = await A.locator('button:has-text("Mercado")').innerText();
  const valB = await B.locator('button:has-text("Mercado")').innerText();
  ok('Após resolver, os dois celulares mostram o mesmo valor', valA.split('\n').pop() === valB.split('\n').pop() && /R\$\s4[78],00/.test(valA), `A ${valA.split('\n').pop()} · B ${valB.split('\n').pop()}`);

  // Telas pequenas: iPhone SE 2ª/3ª geração (375×667) e iPhone SE 1ª geração (320×568)
  const fitCheck = async (pg) => pg.evaluate(() => {
    const dlgEl = document.querySelector('div[role="dialog"]');
    const scroller = dlgEl.querySelector('.overflow-y-auto');
    const btn = [...dlgEl.querySelectorAll('button')].find((x) => x.textContent?.includes('Lançar despesa'));
    const r = btn.getBoundingClientRect();
    return { noScroll: scroller.scrollHeight <= scroller.clientHeight + 1, btnVisible: r.bottom <= window.innerHeight && r.top >= 0, h: scroller.scrollHeight, c: scroller.clientHeight };
  });
  for (const [label, opts, mustFit, name] of [
    ['iPhone SE 2ª/3ª geração (375×667)', { ...devices['iPhone 8'] }, true, '21-quick-entry-iphone-se-375'],
    ['iPhone SE 1ª geração (320×568)', { ...devices['iPhone SE'] }, false, '22-quick-entry-iphone-se-320'],
  ]) {
    const SE = await (await browser.newContext({ ...opts, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' })).newPage();
    SE.on('pageerror', (e) => errors.push(e.message));
    await SE.goto(APP);
    await syncIdle(SE);
    await SE.click('button[aria-label="Novo lançamento"]');
    await SE.waitForSelector('div[role="dialog"]');
    await SE.waitForTimeout(400);
    const fit = await fitCheck(SE);
    await SE.screenshot({ path: `${ROOT}ui-shots/${name}.png` });
    if (mustFit) ok(`${label}: despesa comum sem rolagem e botão visível`, fit.noScroll && fit.btnVisible, `conteúdo ${fit.h}px / área ${fit.c}px`);
    else ok(`${label}: botão "Lançar despesa" sempre visível`, fit.btnVisible, `conteúdo ${fit.h}px / área ${fit.c}px${fit.noScroll ? '' : ' (rolagem curta)'}`);
    ok(`${label}: sem rolagem horizontal no formulário`, await noHScroll(SE));
  }

  // Desktop
  const D = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'pt-BR' })).newPage();
  await D.goto(APP);
  await syncIdle(D);
  await shot(D, '17-desktop-inicio');
  ok('Desktop sem rolagem horizontal', await noHScroll(D));
  await D.goto(`${APP}/#/mais/relatorios`);
  await D.waitForTimeout(400);
  await shot(D, '18-desktop-relatorios');

  ok('Sem erros de JavaScript nas páginas', errors.length === 0, errors.slice(0, 3).join(' | '));
  // PWA
  const manifest = await (await fetch(`${APP}/manifest.webmanifest`)).json();
  ok('Manifesto válido (nome, ícones 192/512, standalone)', manifest.name && manifest.display === 'standalone' && manifest.icons.some((i) => i.sizes === '512x512'));
  const swActive = await A.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active);
  ok('Service worker ativo', swActive);
} catch (e) {
  console.error(e);
  for (const [i, pg] of browser.contexts().flatMap((c) => c.pages()).entries()) await pg.screenshot({ path: `${ROOT}ui-shots/erro-${i}.png` }).catch(() => {});
  exitCode = 1;
} finally {
  await browser.close();
  server.kill();
  execSync(`bash ${ROOT}scripts/db-down.sh`);
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} verificações de interface passaram`);
process.exit(exitCode || (failed ? 1 : 0));
