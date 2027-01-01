import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { root, loadLocalConfig, assertLocalCluster, localPgEnv } from '../../scripts/local-config.mjs';

if (process.argv.length !== 3 || process.argv[2] !== '--write-test-data')
  throw new Error('Explicit --write-test-data required');
const config = loadLocalConfig();
assertLocalCluster(config);
const db = `dragonbarber_migration_${randomUUID().replaceAll('-', '')}`;
const env = { ...localPgEnv(config), PGDATABASE: db };
const run = (cmd, args) =>
  execFileSync(cmd, args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sql = (text) => run('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-Atc', text]).trim();
const file = (p) => run('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-f', p]);
const migrations = path.join(root, 'backend/prisma/migrations');
const current = '20270101020000_loyalty_guests_and_rewards';
let created = false;
try {
  run('createdb', [db]);
  created = true;
  for (const entry of readdirSync(migrations, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name < current)
    .sort((a, b) => a.name.localeCompare(b.name)))
    file(path.join(migrations, entry.name, 'migration.sql'));
  sql(`INSERT INTO users(id,name,email,password_hash,role,updated_at) VALUES
    ('migration-client','Legacy client','Legacy.Client@Example.Test','unusable','CLIENT',now()),
    ('migration-admin','Legacy admin','legacy-admin@example.test','unusable','ADMIN',now());
    INSERT INTO loyalty_rewards(id,user_id,updated_at) VALUES('migration-reward','migration-client',now());
    INSERT INTO loyalty_adjustments(id,user_id,admin_id,delta,reason) VALUES('migration-adjustment','migration-client','migration-admin',1,'Legacy adjustment');
    INSERT INTO loyalty_stamps(id,user_id,reward_id,adjustment_id) VALUES('migration-stamp','migration-client','migration-reward','migration-adjustment');`);
  const snapshot = () =>
    ['users', 'loyalty_stamps', 'loyalty_rewards', 'loyalty_adjustments', 'loyalty_settings'].map((table) =>
      sql(`SELECT row_to_json(x) FROM ${table} x ORDER BY id`),
    );
  const before = snapshot();
  file(path.join(migrations, current, 'migration.sql'));
  assert.equal(
    sql("SELECT email FROM loyalty_stamps WHERE id='migration-stamp'"),
    'legacy.client@example.test',
  );
  assert.equal(
    sql("SELECT email||'|'||description FROM loyalty_rewards WHERE id='migration-reward'"),
    'legacy.client@example.test|Corte gratis',
  );
  assert.equal(
    sql("SELECT email FROM loyalty_adjustments WHERE id='migration-adjustment'"),
    'legacy.client@example.test',
  );
  const rollback = path.join(root, 'backend/prisma/rollback', `${current}.sql`);
  sql("INSERT INTO loyalty_stamps(id,email) VALUES('migration-guest','guest@example.test')");
  assert.throws(() => file(rollback));
  assert.equal(sql("SELECT count(*) FROM loyalty_stamps WHERE id='migration-guest'"), '1');
  sql("DELETE FROM loyalty_stamps WHERE id='migration-guest'");
  file(rollback);
  assert.deepEqual(snapshot(), before);
  file(path.join(migrations, current, 'migration.sql'));
  assert.equal(
    sql("SELECT count(*) FROM loyalty_stamps WHERE id='migration-stamp' AND user_id='migration-client'"),
    '1',
  );
  console.log(
    'PASS migration backfill preserves legacy rows, rollback refuses guest loss, safe rollback preserves all original values, forward reapply succeeds',
  );
} finally {
  // Only this randomly named database, on the already verified checkout cluster.
  if (created) run('dropdb', [db]);
}
