// OPT-IN (npm run test:sqlite): versão original em SQLite isolado, fora do gate padrão (que roda só no Supabase local).
// Cópia congelada de test/password-reset.test.js antes da migração para o Supabase; não acompanha as novas funcionalidades.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import express from 'express';
import { createApi } from '../server/api.js';

async function startApi(t, env = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'handmade-reset-'));
  const file = join(directory, 'test.sqlite');
  const mail = [];
  const api = await createApi({
    HANDMADE_BACKEND: 'sqlite',
    HANDMADE_DB_PATH: file,
    HANDMADE_PUBLIC_URL: 'https://handmade.example.test/',
    ...env,
  }, {deliverPasswordReset: async message => mail.push(message)});
  const server = express().use('/api', api.app).listen(0, '127.0.0.1');
  t.after(async () => {
    try {
      await server[Symbol.asyncDispose]();
    } finally {
      await api.close();
      await rm(directory, {recursive: true, force: true});
    }
  });
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function request(path, body, cookie, headers) {
    const response = await fetch(origin + '/api/account/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {'Content-Type': 'application/json', ...(cookie && {Cookie: cookie}), ...headers},
      body: JSON.stringify(body),
    });
    return {status: response.status, cookie: response.headers.getSetCookie()[0]?.split(';')[0], data: await response.json()};
  }
  return {request, file, mail, origin};
}

function resetToken(message) {
  return new URLSearchParams(new URL(message.url).hash.slice(1)).get('reset-password');
}

test('local recovery stores a digest, rotates the link, and atomically changes the password and revokes sessions', async t => {
  const {request, file, mail} = await startApi(t);
  const credentials = {email: 'artisan@example.test', password: 'first-password'};
  const registered = await request('register', credentials);
  const signedIn = await request('login', credentials);
  const other = await request('register', {email: 'other@example.test', password: 'different-password'});
  assert.equal(registered.status, 200);
  assert.equal(signedIn.status, 200);
  assert.equal(other.status, 200);

  const unknown = await request('password-reset/request', {email: 'missing@example.test'});
  const known = await request('password-reset/request', {email: '  ARTISAN@EXAMPLE.TEST ', locale: 'es'}, undefined,
    {'X-Forwarded-Host': 'redirect.example.test'});
  assert.equal(known.status, 202);
  assert.deepEqual(unknown, known);
  assert.deepEqual(mail.map(({email, locale, url}) => [email, locale, new URL(url).origin]), [
    [credentials.email, 'es', 'https://handmade.example.test'],
  ]);
  const first = resetToken(mail[0]);
  assert.match(first, /^[a-f0-9]{64}$/);
  const db = new DatabaseSync(file);
  try {
    assert.equal(db.prepare('SELECT token FROM password_resets').get().token, createHash('sha256').update(first).digest('hex'));
    await request('password-reset/request', {email: credentials.email});
    db.prepare('UPDATE password_resets SET expires = ?').run(Date.now() - 1);
  } finally {
    db.close();
  }
  const expired = resetToken(mail[1]);
  for (const token of [first, expired]) {
    assert.equal((await request('password-reset/complete', {token, password: 'new-password'})).data.error, 'invalid_reset_token');
  }

  await request('password-reset/request', {email: credentials.email});
  const token = resetToken(mail[2]);
  const passwords = ['new-password', 'another-password'];
  const completion = await Promise.all(passwords.map(password => request('password-reset/complete', {token, password}, registered.cookie)));
  assert.deepEqual(completion.map(result => result.status).sort(), [200, 400]);
  assert.equal(completion.find(result => result.status === 200).cookie, 'handmade_seller=');
  assert.equal((await request('password-reset/complete', {token, password: 'new-password'})).data.error, 'invalid_reset_token');
  assert.equal((await request('session', undefined, registered.cookie)).data.user, null);
  assert.equal((await request('session', undefined, signedIn.cookie)).data.user, null);
  assert.equal((await request('session', undefined, other.cookie)).data.user.email, 'other@example.test');
  assert.equal((await request('login', credentials)).status, 401);
  const winner = passwords[completion.findIndex(result => result.status === 200)];
  assert.equal((await request('login', {...credentials, password: winner})).status, 200);
});

test('recovery throttles repeat email and IP requests without revealing account presence', async t => {
  const {request, mail} = await startApi(t);
  const email = 'artisan@example.test';
  await request('register', {email, password: 'first-password'});
  for (let attempt = 0; attempt < 8; attempt += 1) {
    assert.equal((await request('password-reset/request', {email})).status, 202);
  }
  assert.equal(mail.length, 3);
  assert.equal((await request('password-reset/request', {email: 'missing@example.test'})).status, 429);
});

test('Firebase recovery validates the code and keeps sessions revoked if cleanup fails', async t => {
  const firebaseCode = 'firebase-provider-code_oneTime';
  const credentials = {email: 'firebase@example.test', password: 'first-password'};
  let currentPassword = credentials.password;
  let sent = false;
  let used = false;
  let delayedLogin;
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const target = new URL(url);
    if (target.hostname !== 'identitytoolkit.googleapis.com') return originalFetch(url, options);
    const body = JSON.parse(options.body);
    assert.equal(target.searchParams.get('key'), 'firebase-test-key');
    if (target.pathname.endsWith(':signUp')) return Response.json({localId: 'test-firebase-uid'});
    if (target.pathname.endsWith(':signInWithPassword')) {
      if (body.password === currentPassword) {
        if (delayedLogin) {
          delayedLogin.started.resolve();
          await delayedLogin.release.promise;
        }
        return Response.json({localId: 'test-firebase-uid'});
      }
      return Response.json({error: {message: 'INVALID_LOGIN_CREDENTIALS'}}, {status: 400});
    }
    if (target.pathname.endsWith(':sendOobCode')) {
      assert.deepEqual(body, {requestType: 'PASSWORD_RESET', email: credentials.email});
      assert.equal(options.headers['X-Firebase-Locale'], 'es');
      sent = true;
      return Response.json({email: credentials.email});
    }
    assert.ok(target.pathname.endsWith(':resetPassword'));
    if (!sent || used || body.oobCode !== firebaseCode) {
      return Response.json({error: {message: 'INVALID_OOB_CODE'}}, {status: 400});
    }
    if (body.newPassword) {
      currentPassword = body.newPassword;
      used = true;
    }
    return Response.json({requestType: 'PASSWORD_RESET', email: credentials.email});
  });
  const {request, mail, origin, file} = await startApi(t, {FIREBASE_API_KEY: 'firebase-test-key'});
  const registered = await request('register', credentials);
  const signedIn = await request('login', credentials);
  assert.equal(registered.status, 200);
  assert.equal(signedIn.status, 200);
  const forgot = await request('password-reset/request', {email: credentials.email, locale: 'es'});
  assert.equal(forgot.status, 202);
  assert.equal(sent, true);
  assert.equal(mail.length, 0);
  const draft = {password: 'new-password', provider: 'firebase'};
  assert.equal((await request('password-reset/complete', {...draft, token: 'different-invalid-code'})).status, 400);
  assert.equal((await request('session', undefined, registered.cookie)).data.user.email, credentials.email);
  delayedLogin = {started: Promise.withResolvers(), release: Promise.withResolvers()};
  const pendingLogin = request('login', credentials);
  try {
    await delayedLogin.started.promise;
    const catalog = await fetch(origin + '/api/listings', {signal: AbortSignal.timeout(2000)});
    assert.equal(catalog.status, 200);
    assert.ok(Array.isArray(await catalog.json()));
    assert.equal((await request('password-reset/complete', {...draft, token: firebaseCode})).status, 200);
  } finally {
    delayedLogin.release.resolve();
  }
  const oldLogin = await pendingLogin;
  delayedLogin = null;
  assert.equal(oldLogin.status, 401);
  assert.equal(oldLogin.cookie, undefined);
  assert.equal((await request('password-reset/complete', {...draft, token: firebaseCode})).status, 400);
  assert.equal((await request('session', undefined, registered.cookie)).data.user, null);
  assert.equal((await request('session', undefined, signedIn.cookie)).data.user, null);
  assert.equal((await request('login', credentials)).status, 401);
  const newSession = await request('login', {...credentials, password: draft.password});
  assert.equal(newSession.status, 200);

  // A newly issued link changes the provider password even if the database cannot
  // clear the operation afterward. The existing session must stay revoked.
  used = false;
  await request('password-reset/request', {email: credentials.email, locale: 'es'});
  const db = new DatabaseSync(file);
  try {
    db.exec(`CREATE TRIGGER fail_reset_cleanup BEFORE DELETE ON firebase_reset_operations
      BEGIN SELECT RAISE(ABORT, 'simulated cleanup failure'); END;`);
    const nextPassword = 'next-password';
    assert.equal((await request('password-reset/complete', {...draft, password: nextPassword, token: firebaseCode})).status, 503);
    assert.equal(used, true);
    assert.equal(currentPassword, nextPassword);
    assert.equal((await request('session', undefined, newSession.cookie)).data.user, null);
    assert.equal((await request('login', {...credentials, password: nextPassword})).status, 429);
    db.prepare('UPDATE firebase_reset_operations SET expires = ?').run(Date.now() - 1);
    assert.equal((await request('login', {...credentials, password: nextPassword})).status, 200);
    assert.equal((await request('session', undefined, newSession.cookie)).data.user, null);
  } finally {
    db.close();
  }
});
