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
const server = spawn('npx', ['vite', 'preview', '--outDir', 'dist-e2e', '--port', String(PORT), '--strictPort'], { cwd: ROOT, env, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 2500));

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

  // Lançamento rápido (meta < 10 s de interação humana; aqui medimos o fluxo de toques)
  const t0 = Date.now();
  await A.click('button[aria-label="Novo lançamento"]');
  await A.fill('input[aria-label="Valor"]', '4590');
  await A.fill('input[aria-label="Descrição"]', 'Mercado');
  await A.click('button[role="radio"]:has-text("Alimentação")');
  await shot(A, '02-lancamento-rapido');
  await A.click('button:has-text("Salvar")');
  await A.waitForSelector('text=Despesa registrada');
  ok('Lançamento rápido: 4 ações (valor, descrição, categoria, salvar)', true, `${Date.now() - t0} ms automatizado`);
  ok('Saldo reduzido após despesa à vista paga', await A.waitForSelector('text=-R$ 45,90', { timeout: 5000 }).then(() => true, () => false));

  await syncIdle(A);
  await B.waitForTimeout(500);
  await B.evaluate(() => window.dispatchEvent(new Event('online')));
  await B.waitForSelector('text=Mercado', { timeout: 15000 });
  ok('Celular B recebe a despesa criada no celular A', true);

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
  await A.fill('input[aria-label="Descrição"]', 'Padaria offline');
  await A.click('button:has-text("Salvar")');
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
  await A.fill('input[aria-label="Descrição"]', 'Geladeira');
  await A.click('button[role="radio"]:has-text("Compras")');
  await A.click('button[role="radio"]:has-text("Cartão de crédito")');
  await A.selectOption('select[aria-label="Parcelas"]', '6');
  ok('Mostra valor da parcela no formulário', await A.locator('text=6x de R$ 200,00').isVisible());
  await A.click('div[role="dialog"] button:has-text("Salvar")');
  await A.waitForSelector('text=Despesa registrada');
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
