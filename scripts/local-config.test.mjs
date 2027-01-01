import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { assertLocalConfig, localPgEnv, root } from './local-config.mjs';

const valid = () => ({ DATABASE_URL:'postgresql://dragonbarber_dev:fake-test-only@127.0.0.1:55439/dragonbarber_dev', DIRECT_URL:'postgresql://dragonbarber_dev:fake-test-only@127.0.0.1:55439/dragonbarber_dev', NODE_ENV:'development', HOST:'127.0.0.1', PORT:'3000', FRONTEND_URL:'http://127.0.0.1:5173' });
test('accepts the exact isolated development config', () => assert.doesNotThrow(() => assertLocalConfig(valid())));
for (const [description, url] of [
  ['remote host', 'postgresql://dragonbarber_dev:fake-test-only@example.test:55439/dragonbarber_dev'],
  ['another database', 'postgresql://dragonbarber_dev:fake-test-only@127.0.0.1:55439/postgres'],
  ['another port', 'postgresql://dragonbarber_dev:fake-test-only@127.0.0.1:5432/dragonbarber_dev'],
  ['query redirection', 'postgresql://dragonbarber_dev:fake-test-only@127.0.0.1:55439/dragonbarber_dev?host=example.test'],
  ['missing password', 'postgresql://dragonbarber_dev@127.0.0.1:55439/dragonbarber_dev'],
]) test(`refuses ${description} in either connection`, () => {
  for (const key of ['DATABASE_URL','DIRECT_URL']) assert.throws(() => assertLocalConfig({ ...valid(), [key]:url }));
});
test('refuses mismatched connection passwords', () => assert.throws(() => assertLocalConfig({ ...valid(), DIRECT_URL:valid().DIRECT_URL.replace('fake-test-only', 'another-fake-value') })));
test('refuses external integrations and production mode', () => {
  for (const override of [{ NODE_ENV:'production' },{ SMTP_HOST:'example.test' },{ SMTP_USER:'example' },{ BLOB_READ_WRITE_TOKEN:'fake-test-only' },{ VERCEL:'1' },{ HOST:'0.0.0.0' }]) assert.throws(() => assertLocalConfig({ ...valid(), ...override }));
});
test('libpq environment ignores inherited services, options and remote host', () => {
  const env = localPgEnv(valid(), { PATH:'/test', PGSERVICE:'external', PGSERVICEFILE:'/test', PGOPTIONS:'-c search_path=other', PGHOST:'example.test', PGDATABASE:'other' });
  assert.equal(env.PGSERVICE, undefined);
  assert.equal(env.PGSERVICEFILE, undefined);
  assert.equal(env.PGOPTIONS, undefined);
  assert.equal(env.PGHOST, '127.0.0.1');
  assert.equal(env.PGDATABASE, 'postgres');
});
test('CLI refuses misspelled actions before setup', () => {
  const result = spawnSync(process.execPath, ['scripts/setup-local.mjs', '--migrat'], { cwd:root, encoding:'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Unknown option/);
});
test('smoke check requires explicit write opt-in before reading config', () => {
  const result = spawnSync(process.execPath, ['scripts/check-local.mjs'], { cwd:root, encoding:'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Explicit --write-test-data required/);
});
