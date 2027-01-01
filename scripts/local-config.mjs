import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const state = resolve(root, '.local-dev');
const require = createRequire(new URL('../backend/package.json', import.meta.url));

export function assertLocalConfig(env) {
  for (const key of ['DATABASE_URL', 'DIRECT_URL']) {
    let u;
    try { u = new URL(env[key]); } catch { throw new Error(`Missing or invalid ${key}; local setup only`); }
    if (u.protocol !== 'postgresql:' || u.hostname !== '127.0.0.1' || u.port !== '55439' ||
        u.pathname !== '/dragonbarber_dev' || u.username !== 'dragonbarber_dev' || !u.password || u.search || u.hash) {
      throw new Error(`Refusing ${key} outside the isolated local database`);
    }
  }
  if (env.DATABASE_URL !== env.DIRECT_URL || env.NODE_ENV !== 'development' ||
      env.HOST !== '127.0.0.1' || env.PORT !== '3000' || env.FRONTEND_URL !== 'http://127.0.0.1:5173' ||
      env.SMTP_HOST || env.SMTP_USER || env.SMTP_PASS || env.BLOB_READ_WRITE_TOKEN || env.VERCEL) {
    throw new Error('Expected local development config with SMTP and external storage disabled');
  }
  return env;
}

export function loadLocalConfig() {
  return assertLocalConfig(require('dotenv').parse(readFileSync(resolve(root, 'backend/.env'))));
}

export function localPgEnv(env, inherited = process.env) {
  // libpq variables such as PGSERVICE/PGOPTIONS must not redirect this connection.
  const clean = Object.fromEntries(Object.entries(inherited).filter(([key]) => !key.startsWith('PG')));
  return { ...clean, PGHOST: '127.0.0.1', PGPORT: '55439', PGUSER: 'dragonbarber_dev',
    PGPASSWORD: decodeURIComponent(new URL(env.DIRECT_URL).password), PGDATABASE: 'postgres', PGCONNECT_TIMEOUT: '5' };
}

export function assertLocalCluster(env) {
  const dir = execFileSync('psql', ['-X', '-Atc', 'SHOW data_directory'], { env: localPgEnv(env), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  if (realpathSync(dir) !== realpathSync(resolve(state, 'postgres'))) {
    throw new Error('Refusing PostgreSQL outside this checkout’s isolated cluster');
  }
}
