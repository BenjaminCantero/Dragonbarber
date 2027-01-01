// Explicit, isolated development setup; never starts a server or runs the stock seed.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { root, state, loadLocalConfig, assertLocalCluster, localPgEnv } from './local-config.mjs';

const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log('node scripts/setup-local.mjs [--migrate] [--seed]\nNo flags: initialize missing local files/cluster only.\n--migrate: apply existing migrations only (PostgreSQL must be running).\n--seed: create missing test fixtures only (explicit database writes).');
  process.exit(0);
}
if (args.some(arg => !['--migrate', '--seed'].includes(arg))) throw new Error('Unknown option; use --help');
const backend = resolve(root, 'backend');
mkdirSync(state, { recursive: true, mode: 0o700 });
chmodSync(state, 0o700);
const envPath = resolve(backend, '.env');
if (!existsSync(envPath)) {
  if (existsSync(resolve(state, 'postgres/PG_VERSION'))) throw new Error('Existing cluster but missing .env; recover the local config instead of generating a different password');
  const password = randomBytes(24).toString('hex');
  const values = {
    DATABASE_URL: `postgresql://dragonbarber_dev:${password}@127.0.0.1:55439/dragonbarber_dev`,
    DIRECT_URL: `postgresql://dragonbarber_dev:${password}@127.0.0.1:55439/dragonbarber_dev`,
    JWT_ACCESS_SECRET: randomBytes(48).toString('hex'), JWT_REFRESH_SECRET: randomBytes(48).toString('hex'),
    HOST: '127.0.0.1', PORT: '3000', NODE_ENV: 'development', FRONTEND_URL: 'http://127.0.0.1:5173',
    SHOP_NAME: 'Dragonbarber — pruebas locales', SHOP_TIMEZONE: 'America/Santiago',
    SHOP_EMAIL: 'shop@dragonbarber.test', SMTP_FROM: 'no-reply@dragonbarber.test',
    SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', BLOB_READ_WRITE_TOKEN: '',
  };
  writeFileSync(envPath, Object.entries(values).map(([k,v]) => `${k}=${JSON.stringify(v)}`).join('\n') + '\n', { mode: 0o600, flag: 'wx' });
}
const env = loadLocalConfig(); // Refuse external databases before initializing anything else.
if (!existsSync(resolve(state, 'accounts.json'))) {
  writeFileSync(resolve(state, 'accounts.json'), JSON.stringify(['ADMIN', 'BARBER', 'CLIENT'].map(role => ({
    role, email: `${role.toLowerCase()}@dragonbarber.test`, password: `Dev-${randomBytes(12).toString('hex')}!`,
  })), null, 2) + '\n', { mode: 0o600, flag: 'wx' });
}
if (!existsSync(resolve(state, 'postgres/PG_VERSION'))) {
  const passwordPath = resolve(state, 'postgres-password');
  if (!existsSync(passwordPath)) writeFileSync(passwordPath, decodeURIComponent(new URL(env.DIRECT_URL).password), { mode: 0o600, flag: 'wx' });
  execFileSync('initdb', ['-D', resolve(state, 'postgres'), '-U', 'dragonbarber_dev', '--auth=scram-sha-256', '--pwfile', passwordPath, '--encoding=UTF8', '--locale=C'], { stdio: 'inherit' });
  const socketDir = state.replaceAll("'", "''");
  writeFileSync(resolve(state, 'postgres/postgresql.auto.conf'), `listen_addresses = '127.0.0.1'\nport = 55439\nunix_socket_directories = '${socketDir}'\n`);
}
console.log('Local files ready; no server started. See LOCAL-DEVELOPMENT.md.');
if (args.length) {
  assertLocalCluster(env); // Check the running server’s actual data directory before any write.
  const childEnv = { ...localPgEnv(env), ...env };
  if (args.includes('--migrate')) {
    const exists = execFileSync('psql', ['-X', '-Atc', "SELECT 1 FROM pg_database WHERE datname='dragonbarber_dev'"], { env: localPgEnv(env), encoding: 'utf8' }).trim();
    if (!exists) execFileSync('createdb', ['dragonbarber_dev'], { env: localPgEnv(env), stdio: 'inherit' });
    execFileSync(resolve(backend, 'node_modules/.bin/prisma'), ['migrate', 'deploy'], { cwd: backend, env: childEnv, stdio: 'inherit' });
  }
  if (args.includes('--seed')) execFileSync(resolve(backend, 'node_modules/.bin/tsx'), ['prisma/seed-local.ts', '--seed'], { cwd: backend, env: childEnv, stdio: 'inherit' });
}
