// Opt-in integration proof against this checkout's isolated PostgreSQL only.
import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

async function main() {
  if (!process.argv.includes('--write-test-data')) throw new Error('Explicit --write-test-data required');
  const { loadLocalConfig, assertLocalCluster, state } = await import('../../scripts/local-config.mjs');
  const env = loadLocalConfig();
  assertLocalCluster(env);
  Object.assign(process.env, env, { NODE_ENV: 'test', EMAIL_TRANSPORT: 'capture', VERCEL: '1' });
  const { prisma: p } = await import('../src/lib/prisma');
  const loyalty = await import('../src/services/loyalty.service');
  const { updateAppointmentStatus } = await import('../src/services/appointment.service');
  const { verifyEmail } = await import('../src/services/auth.service');
  const { hashToken } = await import('../src/lib/token');
  const { signAccessToken } = await import('../src/lib/jwt');
  const { default: app } = await import('../src/index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}/api`;
  const run = randomUUID();
  const prefix = `loyalty-${run}`;
  const saved = await loyalty.getSettings();
  const userIds: string[] = [];
  const appointmentIds: string[] = [];
  const emails: string[] = [];
  let barberId = '';
  let serviceId = '';
  const test = (message: string) => console.log(`PASS ${message}`);
  const createUser = async (role: 'CLIENT' | 'BARBER' | 'ADMIN', suffix: string, verified = true) => {
    const email = `${prefix}-${suffix}@dragonbarber.test`;
    emails.push(email);
    const u = await p.user.create({
      data: {
        name: `Prueba ${suffix}`,
        email,
        passwordHash: 'integration-fixture-unusable-password',
        role,
        emailVerified: verified,
      },
    });
    userIds.push(u.id);
    return u;
  };
  async function http(url: string, method = 'GET', body?: unknown, token?: string, status = 200) {
    const r = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.equal(r.status, status, `${method} ${url}: expected ${status}, got ${r.status}`);
    return r.json();
  }
  try {
    const admin = await createUser('ADMIN', 'admin');
    const staff = await createUser('BARBER', 'barber');
    const client = await createUser('CLIENT', 'client');
    const barber = await p.barber.create({ data: { userId: staff.id } });
    barberId = barber.id;
    const service = await p.service.create({
      data: { name: 'Servicio integración', durationMin: 30, price: 15000, countsForLoyalty: true },
    });
    serviceId = service.id;
    await p.barberService.create({ data: { barberId, serviceId } });
    await p.schedule.createMany({
      data: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        barberId,
        dayOfWeek,
        startTime: '09:00',
        endTime: '19:00',
      })),
    });
    const token = (u: typeof admin) => signAccessToken({ userId: u.id, role: u.role });
    const aToken = token(admin),
      bToken = token(staff),
      cToken = token(client);
    const appointment = async (who: { id: string } | string) => {
      const guest = typeof who === 'string';
      const email = guest ? who : null;
      if (email && !emails.includes(email)) emails.push(email);
      const row = await p.appointment.create({
        data: {
          barberId,
          serviceId,
          clientId: guest ? null : who.id,
          guestEmail: email,
          guestName: guest ? 'Invitado integración' : null,
          startAt: new Date(Date.now() - 7200000),
          endAt: new Date(Date.now() - 5400000),
          pricePaid: 15000,
          status: 'CONFIRMED',
        },
      });
      appointmentIds.push(row.id);
      return row;
    };
    await loyalty.updateSettings({
      stampsRequired: 2,
      rewardDescription: 'Premio <seguro> & especial',
      isActive: true,
      rewardValidityDays: null,
    });
    const one = await appointment(client);
    const duplicate = await Promise.allSettled([
      updateAppointmentStatus(one.id, staff.id, 'BARBER', 'COMPLETED'),
      updateAppointmentStatus(one.id, staff.id, 'BARBER', 'COMPLETED'),
    ]);
    assert.equal(duplicate.filter((x) => x.status === 'fulfilled').length, 1);
    assert.equal(await p.loyaltyStamp.count({ where: { appointmentId: one.id } }), 1);
    const two = await appointment(client);
    await updateAppointmentStatus(two.id, staff.id, 'BARBER', 'COMPLETED');
    let card = await loyalty.getCard(client.id);
    assert.equal(card.freeStamps, 0);
    assert.equal(card.rewards.length, 1);
    assert.equal(
      await p.loyaltyStamp.count({ where: { userId: client.id, rewardId: card.rewards[0].id } }),
      2,
    );
    const cancelled = await appointment(client);
    await updateAppointmentStatus(cancelled.id, staff.id, 'BARBER', 'CANCELLED');
    assert.equal(await p.loyaltyStamp.count({ where: { appointmentId: cancelled.id } }), 0);
    test('COMPLETED race awards once; threshold consumes exactly N; cancellation awards nothing');
    await http('/admin/loyalty/settings', 'GET', undefined, undefined, 401);
    await http('/admin/loyalty/settings', 'PATCH', { stampsRequired: 3 }, cToken, 403);
    await http('/admin/loyalty/stamps', 'POST', { search: client.id, reason: 'Prueba' }, bToken, 403);
    await http('/admin/loyalty/stamps', 'POST', { search: client.id, reason: '' }, aToken, 400);
    await http('/admin/loyalty/cards?search=invalid', 'GET', undefined, aToken, 400);
    const mine = await http('/users/me/loyalty', 'GET', undefined, cToken);
    assert.equal(mine.rewards.length, 1);
    const hints = await http('/appointments/my', 'GET', undefined, bToken);
    assert.ok(
      hints.some((a: { id: string; hasAvailableReward: boolean }) => a.id === one.id && a.hasAvailableReward),
    );
    const redeemed = await Promise.allSettled([
      loyalty.redeemByAdmin(admin.id, card.rewards[0].id),
      loyalty.redeemByAdmin(admin.id, card.rewards[0].id),
    ]);
    assert.equal(redeemed.filter((x) => x.status === 'fulfilled').length, 1);
    await http(`/admin/loyalty/rewards/${card.rewards[0].id}/redeem`, 'POST', undefined, cToken, 403);
    const used = await p.loyaltyReward.findUniqueOrThrow({ where: { id: card.rewards[0].id } });
    assert.equal(used.redeemedById, admin.id);
    assert.ok(used.redeemedAt);
    const expired = await p.loyaltyReward.create({
      data: {
        userId: client.id,
        email: client.email,
        description: 'Premio vencido',
        expiresAt: new Date(Date.now() - 1000),
      },
    });
    await http(`/admin/loyalty/rewards/${expired.id}/redeem`, 'POST', undefined, aToken, 409);
    assert.equal(
      (await loyalty.getCard(client.id)).rewards.find((r) => r.id === expired.id)?.status,
      'EXPIRED',
    );
    test('HTTP permissions/validation, private client card, staff reward hint and single audited redemption');
    const guestEmail = `${prefix}-guest@dragonbarber.test`;
    const guest1 = await appointment(` ${guestEmail.toUpperCase()} `),
      guest2 = await appointment(guestEmail);
    await Promise.all([
      updateAppointmentStatus(guest1.id, staff.id, 'BARBER', 'COMPLETED'),
      updateAppointmentStatus(guest2.id, staff.id, 'BARBER', 'COMPLETED'),
    ]);
    const guestCard = await loyalty.getAdminCard(guestEmail);
    assert.equal(guestCard.userId, null);
    assert.equal(guestCard.rewards.length, 1);
    const unverified = await p.user.create({
      data: { name: 'Sin verificar', email: guestEmail, passwordHash: 'unusable', emailVerified: false },
    });
    userIds.push(unverified.id);
    assert.equal((await loyalty.getAdminCard(guestEmail)).unverifiedAccountId, unverified.id);
    assert.equal((await loyalty.getCard(unverified.id)).rewards.length, 0);
    const wrong = await createUser('CLIENT', 'wrong');
    const wrongVerify = randomUUID();
    await p.verificationToken.create({
      data: {
        userId: wrong.id,
        tokenHash: hashToken(wrongVerify),
        type: 'EMAIL_VERIFICATION',
        expiresAt: new Date(Date.now() + 60000),
      },
    });
    await verifyEmail(wrongVerify);
    assert.equal((await loyalty.getCard(wrong.id)).rewards.length, 0);
    const secret = randomUUID();
    await p.verificationToken.create({
      data: {
        userId: unverified.id,
        tokenHash: hashToken(secret),
        type: 'EMAIL_VERIFICATION',
        expiresAt: new Date(Date.now() + 60000),
      },
    });
    const claims = await Promise.allSettled([verifyEmail(secret), verifyEmail(secret)]);
    assert.equal(claims.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal((await loyalty.getCard(unverified.id)).rewards.length, 1);
    assert.equal(await p.loyaltyStamp.count({ where: { userId: unverified.id } }), 2);
    assert.equal(await p.loyaltyReward.count({ where: { userId: null, email: guestEmail } }), 0);
    test(
      'normalized guest email accrues; registration cannot claim; only verified matching email claims once',
    );
    await loyalty.updateSettings({ stampsRequired: 5 });
    const changing = await createUser('CLIENT', 'changing');
    const past = await Promise.all([appointment(changing), appointment(changing), appointment(changing)]);
    for (const row of past) await updateAppointmentStatus(row.id, staff.id, 'BARBER', 'COMPLETED');
    assert.equal((await loyalty.getCard(changing.id)).rewards.length, 0);
    const fourth = await appointment(changing);
    await Promise.all([
      loyalty.updateSettings({ stampsRequired: 2 }),
      updateAppointmentStatus(fourth.id, staff.id, 'BARBER', 'COMPLETED'),
    ]);
    const after = await loyalty.getCard(changing.id);
    assert.equal(after.rewards.length, 2);
    assert.equal(after.freeStamps, 0);
    await loyalty.updateSettings({ stampsRequired: 10, rewardDescription: 'Premio nuevo' });
    assert.equal((await loyalty.getCard(changing.id)).rewards.length, 2);
    assert.equal(after.rewards[0].description, 'Premio <seguro> & especial');
    const manualGuest = `${prefix}-manual@dragonbarber.test`;
    emails.push(manualGuest);
    await http(
      '/admin/loyalty/stamps',
      'POST',
      { search: manualGuest, reason: 'Cortesía registrada' },
      aToken,
    );
    assert.equal((await loyalty.getAdminCard(manualGuest)).freeStamps, 1);
    await loyalty.updateSettings({ stampsRequired: 2, rewardDescription: 'Corte gratis' });
    const manualClient = await createUser('CLIENT', 'manual-client');
    await Promise.all([
      http(
        '/admin/loyalty/stamps',
        'POST',
        { search: manualClient.id, reason: 'Ajuste concurrente uno' },
        aToken,
      ),
      http(
        '/admin/loyalty/stamps',
        'POST',
        { search: manualClient.id, reason: 'Ajuste concurrente dos' },
        aToken,
      ),
    ]);
    const manualCard = await loyalty.getCard(manualClient.id);
    assert.equal(manualCard.rewards.length, 1);
    assert.equal(manualCard.freeStamps, 0);
    assert.equal(manualCard.adjustments.length, 2);
    const { getAvailableSlots } = await import('../src/services/availability.service');
    const date = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    const slots = await getAvailableSlots(barberId, date, serviceId);
    assert.ok(slots.length);
    const payload = {
      barberId,
      serviceId,
      startAt: slots[0].startAt,
      useLoyaltyRewardId: manualCard.rewards[0].id,
    };
    const booked = await http('/appointments', 'POST', payload, token(manualClient), 201);
    appointmentIds.push(booked.id);
    assert.equal(Number(booked.pricePaid), 0);
    await http('/appointments', 'POST', { ...payload, startAt: slots[2].startAt }, cToken, 404);
    await http(
      '/appointments/guest',
      'POST',
      { ...payload, name: 'Invitado', email: manualGuest },
      undefined,
      400,
    );
    await http(`/admin/loyalty/rewards/${manualCard.rewards[0].id}/redeem`, 'POST', undefined, aToken, 409);
    // Corrupt legacy state must not silently complete/cancel a free booking or erase its link.
    await p.loyaltyReward.update({ where: { id: manualCard.rewards[0].id }, data: { status: 'AVAILABLE' } });
    await p.appointment.update({
      where: { id: booked.id },
      data: { startAt: new Date(Date.now() - 7200000), endAt: new Date(Date.now() - 5400000) },
    });
    await http(`/appointments/${booked.id}/status`, 'PATCH', { status: 'COMPLETED' }, bToken, 409);
    await http(`/appointments/${booked.id}/status`, 'PATCH', { status: 'CANCELLED' }, bToken, 409);
    const unchanged = await p.appointment.findUniqueOrThrow({ where: { id: booked.id } });
    assert.equal(unchanged.status, 'CONFIRMED');
    assert.equal(unchanged.loyaltyRewardId, manualCard.rewards[0].id);
    assert.equal(
      (await p.loyaltyReward.findUniqueOrThrow({ where: { id: manualCard.rewards[0].id } })).redeemedById,
      null,
    );
    await p.loyaltyReward.update({ where: { id: manualCard.rewards[0].id }, data: { status: 'RESERVED' } });
    await http(`/appointments/${booked.id}/status`, 'PATCH', { status: 'CANCELLED' }, bToken);
    assert.equal(
      (await p.loyaltyReward.findUniqueOrThrow({ where: { id: manualCard.rewards[0].id } })).status,
      'AVAILABLE',
    );
    const rebooked = await http('/appointments', 'POST', payload, token(manualClient), 201);
    appointmentIds.push(rebooked.id);
    await p.appointment.update({
      where: { id: rebooked.id },
      data: { startAt: new Date(Date.now() - 7200000), endAt: new Date(Date.now() - 5400000) },
    });
    await http(`/appointments/${rebooked.id}/status`, 'PATCH', { status: 'COMPLETED' }, bToken);
    assert.equal(
      (await p.loyaltyReward.findUniqueOrThrow({ where: { id: manualCard.rewards[0].id } })).status,
      'REDEEMED',
    );
    assert.equal(
      (await p.loyaltyReward.findUniqueOrThrow({ where: { id: manualCard.rewards[0].id } })).redeemedById,
      staff.id,
    );
    assert.equal(await p.loyaltyStamp.count({ where: { userId: manualClient.id } }), 2);
    assert.ok((await http('/admin/reports', 'GET', undefined, aToken)).freeCutsRedeemed >= 1);
    test('concurrent manual stamps; HTTP reward reservation, cancel/reuse, completion and free-cut report');
    test(
      'invalid reward state rolls back completion/cancellation and preserves the link; barber redemption is audited',
    );
    const adminAuditClient = await createUser('CLIENT', 'admin-audit');
    await loyalty.adjustStamps(admin.id, adminAuditClient.id, 1, 'Premio de prueba auditoría');
    await loyalty.adjustStamps(admin.id, adminAuditClient.id, 1, 'Segundo sello de prueba auditoría');
    const adminAuditCard = await loyalty.getCard(adminAuditClient.id);
    const adminBooking = await http(
      '/appointments',
      'POST',
      { ...payload, useLoyaltyRewardId: adminAuditCard.rewards[0].id },
      token(adminAuditClient),
      201,
    );
    appointmentIds.push(adminBooking.id);
    await p.appointment.update({
      where: { id: adminBooking.id },
      data: { startAt: new Date(Date.now() - 7200000), endAt: new Date(Date.now() - 5400000) },
    });
    await http(
      `/appointments/${adminBooking.id}/status`,
      'PATCH',
      { status: 'COMPLETED' },
      token(adminAuditClient),
      403,
    );
    await http(`/appointments/${adminBooking.id}/status`, 'PATCH', { status: 'COMPLETED' }, aToken);
    assert.equal(
      (await p.loyaltyReward.findUniqueOrThrow({ where: { id: adminAuditCard.rewards[0].id } })).redeemedById,
      admin.id,
    );
    test('client cannot complete a free booking; admin completion records the authenticated admin');
    const raceClient = await createUser('CLIENT', 'expiry-race');
    const expiring = await p.loyaltyReward.create({
      data: {
        userId: raceClient.id,
        email: raceClient.email,
        description: 'Corte gratis',
        expiresAt: new Date(Date.now() + 60000),
      },
    });
    await assert.rejects(
      p.$transaction(async (tx) => {
        // An independent real writer expires the reward after the preflight read.
        const intercepted = new Proxy(tx, {
          get(target, key) {
            if (key === 'loyaltyReward')
              return new Proxy(target.loyaltyReward, {
                get(delegate, method) {
                  if (method === 'findUnique')
                    return async (args: Parameters<typeof delegate.findUnique>[0]) => {
                      const snapshot = await delegate.findUnique(args);
                      await p.loyaltyReward.update({
                        where: { id: expiring.id },
                        data: { expiresAt: new Date(Date.now() - 1000) },
                      });
                      return snapshot;
                    };
                  return Reflect.get(delegate, method);
                },
              });
            return Reflect.get(target, key);
          },
        });
        await loyalty.reserveReward(intercepted, raceClient.id, expiring.id, { countsForLoyalty: true });
      }),
      { statusCode: 409 },
    );
    assert.equal(
      (await p.loyaltyReward.findUniqueOrThrow({ where: { id: expiring.id } })).status,
      'AVAILABLE',
    );
    test('independent expiry between preflight and atomic reservation is rejected');
    const staffGuest = await appointment(` ${staff.email.toUpperCase()} `);
    await http(`/appointments/${staffGuest.id}/status`, 'PATCH', { status: 'COMPLETED' }, bToken);
    assert.equal(await p.loyaltyStamp.count({ where: { appointmentId: staffGuest.id } }), 0);
    await http(
      `/admin/loyalty/cards?search=${encodeURIComponent(staff.email)}`,
      'GET',
      undefined,
      aToken,
      400,
    );
    await http(
      '/admin/loyalty/stamps',
      'POST',
      { search: staff.email, reason: 'Intento staff' },
      aToken,
      400,
    );
    const legacyStaffReward = await p.loyaltyReward.create({
      data: { email: staff.email, description: 'Corte gratis' },
    });
    await http(`/admin/loyalty/rewards/${legacyStaffReward.id}/redeem`, 'POST', undefined, aToken, 400);
    const staffAgenda = await http('/appointments/my', 'GET', undefined, bToken);
    assert.equal(staffAgenda.find((a: { id: string }) => a.id === staffGuest.id).hasAvailableReward, false);
    assert.equal(
      (await p.loyaltyReward.findUniqueOrThrow({ where: { id: legacyStaffReward.id } })).status,
      'AVAILABLE',
    );
    test(
      'staff emails cannot open/redeem a parallel guest card; legitimate bookings still complete without loyalty',
    );
    await loyalty.updateSettings({ isActive: false });
    const paused = await appointment(client);
    await updateAppointmentStatus(paused.id, staff.id, 'BARBER', 'COMPLETED');
    assert.equal(await p.loyaltyStamp.count({ where: { appointmentId: paused.id } }), 0);
    test(
      'lowered goal reconciles immediately against concurrent completion; raising preserves rewards; manual audit and pause',
    );
    const messages = existsSync(path.join(state, 'mail.ndjson'))
      ? readFileSync(path.join(state, 'mail.ndjson'), 'utf8')
          .trim()
          .split('\n')
          .map((line: string) => JSON.parse(line))
      : [];
    const earned = messages.find(
      (m: { subject: string; to: Array<{ address: string }>; html: string }) =>
        m.subject.includes('Ganaste un premio') && JSON.stringify(m.to).includes(guestEmail),
    );
    assert.ok(earned);
    assert.ok(earned.html.includes('Premio &lt;seguro&gt; &amp; especial'));
    assert.ok(earned.text.includes('premio'));
    test(
      'reward email captured by Nodemailer JSON transport, guest recipient and escaped snapshot description',
    );
    // Exercise real registration/login and captured verification without printing tokens.
    const signup = `${prefix}-signup@dragonbarber.test`;
    emails.push(signup);
    const registered = await http(
      '/auth/register',
      'POST',
      { name: 'Registro integración', email: signup, password: 'Integration1234!' },
      undefined,
      201,
    );
    userIds.push(registered.user.id);
    const login = await http('/auth/login', 'POST', {
      email: signup.toUpperCase(),
      password: 'Integration1234!',
    });
    assert.equal(login.user.id, registered.user.id);
    assert.equal((await loyalty.getAdminCard(`${prefix}-sign%@dragonbarber.test`)).userId, null);
    const patternEmail = `${prefix}-sign_p@dragonbarber.test`;
    assert.equal((await loyalty.getAdminCard(patternEmail)).userId, null);
    emails.push(patternEmail);
    const literal = await http(
      '/auth/register',
      'POST',
      { name: 'Email literal', email: patternEmail, password: 'Integration1234!' },
      undefined,
      201,
    );
    userIds.push(literal.user.id);
    test('email lookup treats percent and underscore literally, never as identity wildcards');
    await http(
      '/auth/register',
      'POST',
      { name: 'Duplicado', email: signup.toUpperCase(), password: 'Integration1234!' },
      undefined,
      409,
    );
    let verification: string | undefined;
    for (let tries = 0; tries < 20 && !verification; tries++) {
      const captures = readFileSync(path.join(state, 'mail.ndjson'), 'utf8')
        .trim()
        .split('\n')
        .map((line: string) => JSON.parse(line));
      const message = captures.find(
        (m: { to: unknown; html: string }) =>
          JSON.stringify(m.to).includes(signup) && m.html.includes('verify-email?token='),
      );
      verification = message?.html.match(/verify-email\?token=([a-zA-Z0-9]+)/)?.[1];
      if (!verification) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(verification);
    await http('/auth/verify-email', 'POST', { token: verification });
    assert.equal((await p.user.findUniqueOrThrow({ where: { id: registered.user.id } })).emailVerified, true);
    test(
      'HTTP registration, case-normalized login, duplicate rejection and captured email verification link',
    );
  } finally {
    // Preserve the owner's records: delete only UUID/email fixtures created above.
    await p.loyaltyStamp.deleteMany({
      where: {
        OR: [{ userId: { in: userIds } }, { email: { in: emails.map((e) => e.trim().toLowerCase()) } }],
      },
    });
    await p.appointment.deleteMany({ where: { id: { in: appointmentIds } } });
    await p.loyaltyReward.deleteMany({
      where: {
        OR: [{ userId: { in: userIds } }, { email: { in: emails.map((e) => e.trim().toLowerCase()) } }],
      },
    });
    await p.loyaltyAdjustment.deleteMany({ where: { adminId: { in: userIds } } });
    if (barberId) await p.barber.deleteMany({ where: { id: barberId } });
    if (serviceId) await p.service.deleteMany({ where: { id: serviceId } });
    await p.user.deleteMany({ where: { id: { in: userIds } } });
    await p.loyaltySettings.update({
      where: { id: 1 },
      data: {
        isActive: saved.isActive,
        stampsRequired: saved.stampsRequired,
        rewardValidityDays: saved.rewardValidityDays,
        rewardDescription: saved.rewardDescription,
      },
    });
    server.close();
    await p.$disconnect();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
