// Integration smoke check. Writes test users and cancelled bookings only in local dev.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { loadLocalConfig, assertLocalCluster, localPgEnv } from './local-config.mjs';
if (process.argv.length !== 3 || process.argv[2] !== '--write-test-data') {
  throw new Error('Explicit --write-test-data required; this check creates test users and cancelled bookings');
}
const config = loadLocalConfig();
assertLocalCluster(config);
const base = 'http://127.0.0.1:5173/api';
async function api(path, { method = 'GET', body, token, status = 200 } = {}) {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const data = await r.json();
  assert.equal(r.status, status, `${method} ${path}: unexpected HTTP status`);
  return { data, response: r };
}
const log = message => console.log(`PASS ${message}`);
assert.equal((await api('/health')).data.status, 'ok');
const services = (await api('/services')).data;
assert.ok(services.length >= 3);
const barber = (await api('/barbers')).data.find(b => b.user.name === 'Barbero de prueba');
assert.ok(barber?.id);
// Prove the API is serving this local fixture before any authentication or write.
const localBarberId = execFileSync('psql', ['-X', '-d', 'dragonbarber_dev', '-Atc', "SELECT b.id FROM barbers b JOIN users u ON u.id=b.user_id WHERE u.email='barber@dragonbarber.test'"], { env:localPgEnv(config), encoding:'utf8' }).trim();
assert.equal(barber.id, localBarberId, 'API and local database do not match');
const portfolio = (await api('/portfolio')).data;
assert.ok(portfolio.some(p => p.caption === 'Ejemplo local de prueba'));
const sample = portfolio.find(p => p.caption === 'Ejemplo local de prueba');
assert.equal((await fetch('http://127.0.0.1:5173' + sample.imageUrl)).headers.get('content-type'), 'image/webp');
log('health, database-backed services/barbers/portfolio and local image');
const sessions = {};
for (const { role, email, password } of JSON.parse(readFileSync(new URL('../.local-dev/accounts.json', import.meta.url), 'utf8'))) {
  const { data, response } = await api('/auth/login', { method:'POST', body:{ email, password } });
  assert.equal(data.user.role, role);
  assert.ok(response.headers.get('set-cookie')?.includes('HttpOnly'));
  sessions[role] = data.accessToken;
  assert.equal((await api('/auth/me', { token:data.accessToken })).data.role, role);
}
log('login and authenticated profile for ADMIN, BARBER, CLIENT; HttpOnly refresh cookies');
const registered = { name:'Registro de prueba', email:`register-${Date.now()}@dragonbarber.test`, password:`Dev-${randomBytes(16).toString('hex')}!` };
assert.equal((await api('/auth/register', { method:'POST', body:registered, status:201 })).data.user.role, 'CLIENT');
assert.equal((await api('/auth/login', { method:'POST', body:registered })).data.user.email, registered.email);
log('registration persisted and new account can log in');
await api('/admin/users', { status:401 });
await api('/admin/users', { token:sessions.CLIENT, status:403 });
await api('/admin/users', { token:sessions.BARBER, status:403 });
assert.ok((await api('/admin/users', { token:sessions.ADMIN })).data.users.length >= 4);
assert.equal((await api('/barbers/me', { token:sessions.BARBER })).data.id, barber.id);
await api('/barbers/me', { token:sessions.CLIENT, status:403 });
log('anonymous and wrong-role access denied; admin users and barber own profile work');
let slots;
let day;
for (let offset=2; offset<10; offset++) {
  day = new Date(Date.now()+offset*86400000).toISOString().slice(0,10);
  slots = (await api(`/barbers/${barber.id}/availability?date=${day}&serviceId=svc-corte`)).data;
  if (slots.length) break;
}
assert.ok(slots?.length);
const body = { barberId:barber.id, serviceId:'svc-corte', startAt:slots[0].startAt, notes:'Validación local reproducible' };
const appointment = (await api('/appointments', { method:'POST', token:sessions.CLIENT, body, status:201 })).data;
assert.equal(appointment.status, 'CONFIRMED');
await api('/appointments', { method:'POST', token:sessions.CLIENT, body, status:409 });
assert.ok(!(await api(`/barbers/${barber.id}/availability?date=${day}&serviceId=svc-corte`)).data.some(s => s.startAt === body.startAt));
await api(`/appointments/${appointment.id}/status`, { method:'PATCH', token:sessions.CLIENT, body:{ status:'COMPLETED' }, status:403 });
await api(`/appointments/${appointment.id}/status`, { method:'PATCH', token:sessions.BARBER, body:{ status:'COMPLETED' }, status:400 });
assert.ok((await api('/appointments/my', {token:sessions.BARBER})).data.some(a => a.id === appointment.id));
assert.equal((await api(`/appointments/${appointment.id}/status`, { method:'PATCH', token:sessions.BARBER, body:{status:'CANCELLED'} })).data.status, 'CANCELLED');
assert.equal((await api(`/appointments/${appointment.id}`, {token:sessions.CLIENT})).data.status, 'CANCELLED');
assert.ok((await api(`/barbers/${barber.id}/availability?date=${day}&serviceId=svc-corte`)).data.some(s => s.startAt === body.startAt));
log(`booking ${appointment.id}: CONFIRMED, overlap 409, wrong role 403, premature completion 400, barber cancellation persisted and slot released`);
const guest = (await api('/appointments/guest', { method:'POST', status:201, body:{...body,name:'Invitado de prueba',email:'guest@dragonbarber.test'} })).data;
assert.equal(guest.status,'CONFIRMED');
assert.equal((await api(`/appointments/${guest.id}/status`, { method:'PATCH', token:sessions.ADMIN, body:{status:'CANCELLED'} })).data.status,'CANCELLED');
log('guest booking and admin cancellation');
