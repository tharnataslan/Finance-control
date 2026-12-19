/**
 * Verificação de credenciais expostas: procura chaves secretas, tokens e senhas nos arquivos
 * versionados e no build. A chave "anon/publishable" do Supabase é pública por natureza, mas
 * mesmo ela não deve estar no repositório (fica em variáveis de ambiente).
 */
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const patterns = [
  [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/, 'token JWT (possível chave Supabase)'],
  [/sb_secret_[A-Za-z0-9_-]{10,}/, 'chave secreta do Supabase'],
  [/sb_publishable_[A-Za-z0-9_-]{10,}/, 'chave publishable no código (use variável de ambiente)'],
  [/service_role["'\s:=]+[A-Za-z0-9._-]{20,}/i, 'chave service_role'],
  [/https:\/\/[a-z0-9]{20}\.supabase\.co/, 'URL real de projeto Supabase'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'chave privada'],
  [/(ghp|gho|github_pat)_[A-Za-z0-9_]{20,}/, 'token do GitHub'],
  [/postgres(ql)?:\/\/[^:\s]+:[^@\s]{6,}@(?!localhost)/, 'senha de banco em URL'],
];
const files = execSync('git ls-files --cached --others --exclude-standard', { cwd: ROOT }).toString().split('\n').filter(Boolean);
const walk = (dir) => (existsSync(dir) ? readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)])) : []);
const targets = [...files.map((f) => join(ROOT, f)), ...walk(join(ROOT, 'dist'))].filter((f) => !/\.(png|jpg|ico|woff2?)$/.test(f) && !f.endsWith('check-secrets.mjs') && existsSync(f));
const findings = [];
for (const f of targets) {
  const text = readFileSync(f, 'utf8');
  for (const [re, what] of patterns) if (re.test(text)) findings.push(`${f.replace(ROOT, '')}: ${what}`);
}
if (files.some((f) => /(^|\/)\.env(\.local|\.production)?$/.test(f))) findings.push('arquivo .env versionado');
if (findings.length) {
  console.error('Possíveis credenciais expostas:\n' + findings.join('\n'));
  process.exit(1);
}
console.log(`Nenhuma credencial encontrada (${targets.length} arquivos verificados, incluindo o build).`);
