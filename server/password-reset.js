import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { firebasePasswordReset } from './firebase.js';

const minute = 60_000;
const tokenAge = 30 * minute;
const deliveryTimeout = 3_000;
const digest = value => createHash('sha256').update(value).digest('hex');
const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const locales = new Set(['pt', 'pt-BR', 'en', 'es']);

export const credentialLock = accountId => 'account:credentials:' + accountId;

export async function firebaseCredentialVersion(client, accountId) {
  const row = await client.one('SELECT version FROM handmade.firebase_credential_versions WHERE account_id = $1', [accountId]);
  return row?.version ?? null;
}

export function pendingFirebaseReset(client, accountId) {
  return client.one('SELECT 1 FROM handmade.firebase_reset_operations WHERE account_id = $1 AND expires > $2', [accountId, Date.now()]);
}

function publicUrl(env) {
  const url = URL.parse(env.HANDMADE_PUBLIC_URL?.trim() ?? '');
  if (!url || url.username || url.password || url.search || url.hash) return null;
  if (url.protocol === 'https:') return url;
  if (url.protocol === 'http:' && env.NODE_ENV !== 'production' && !env.VERCEL &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return url;
  return null;
}

const messages = {
  pt: ['Redefina sua senha do Handmade Hub', 'Abra o link para escolher uma nova senha. O link expira em 30 minutos. Se você não solicitou a redefinição, ignore esta mensagem.'],
  en: ['Reset your Handmade Hub password', 'Open the link to choose a new password. The link expires in 30 minutes. If you did not request a reset, you can ignore this message.'],
  es: ['Restablece tu contraseña de Handmade Hub', 'Abre el enlace para elegir una nueva contraseña. El enlace vence en 30 minutos. Si no solicitaste el cambio, puedes ignorar este mensaje.'],
};

function resendDelivery(env) {
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.HANDMADE_RESET_FROM?.trim();
  if (!apiKey || !from) return null;
  return async ({email, url, locale}) => {
    const [subject, instruction] = messages[locale] ?? messages.pt;
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json'},
      body: JSON.stringify({from, to: [email], subject, text: instruction + '\n\n' + url}),
      signal: AbortSignal.timeout(deliveryTimeout),
    });
    if (!response.ok) throw new Error('password_reset_delivery_failed');
  };
}

export function mountPasswordReset(app, db, env, {findAccount, encryptPassword, endSession, deliverPasswordReset}) {
  const baseUrl = publicUrl(env);
  const deliver = deliverPasswordReset ?? resendDelivery(env);
  const firebaseKey = env.FIREBASE_API_KEY?.trim();

  // Store short-lived limits in the database so they also apply across serverless instances.
  async function withinLimit(scope, value, maximum, duration) {
    const key = scope + ':' + digest(value);
    return db.transaction(async tx => {
      await tx.lock(['password-reset-limit:' + key]);
      const now = Date.now();
      const current = await tx.one('SELECT count, expires FROM handmade.password_reset_limits WHERE key = $1', [key]);
      if (current && current.expires > now) {
        if (current.count >= maximum) return false;
        await tx.run('UPDATE handmade.password_reset_limits SET count = count + 1 WHERE key = $1', [key]);
      } else {
        await tx.run('INSERT INTO handmade.password_reset_limits (key, count, expires) VALUES ($1, 1, $2) ' +
          'ON CONFLICT (key) DO UPDATE SET count = 1, expires = excluded.expires', [key, now + duration]);
      }
      return true;
    });
  }

  app.post('/account/password-reset/request', async (request, response) => {
    response.set('Cache-Control', 'no-store');
    if ((!deliver || !baseUrl) && !firebaseKey) return response.status(503).json({error: 'auth_unavailable'});
    if (!await withinLimit('request-ip', request.ip ?? '', 8, 10 * minute)) {
      return response.status(429).json({error: 'try_later'});
    }
    const accepted = () => response.status(202).json({accepted: true});
    const email = typeof request.body?.email === 'string' ? request.body.email.trim().toLowerCase() : '';
    if (email.length > 254 || !validEmail.test(email)) return accepted();
    const requestedLocale = request.body?.locale;
    const locale = locales.has(requestedLocale) ? requestedLocale : 'pt';
    // Delivery stays in the request lifecycle on serverless hosts. Bound the wait and give
    // valid submissions the same response time whether or not they trigger an outbound call.
    const minimumWait = deliverPasswordReset ? Promise.resolve() : delay(deliveryTimeout);
    try {
      if (await withinLimit('request-email', email, 3, 60 * minute)) {
        const now = Date.now();
        await db.run('DELETE FROM handmade.password_reset_limits WHERE expires <= $1', [now]);
        await db.run('DELETE FROM handmade.password_resets WHERE expires <= $1', [now]);
        const account = await findAccount(email);
        if (account?.firebase_uid && firebaseKey) {
          const result = await firebasePasswordReset(firebaseKey, 'sendOobCode', {requestType: 'PASSWORD_RESET', email}, locale, deliveryTimeout);
          if (!result.response.ok) throw new Error('firebase_password_reset_delivery_failed');
        } else if (account?.hash && deliver && baseUrl) {
          const token = randomBytes(32).toString('hex');
          const stored = digest(token);
          await db.transaction(async tx => {
            await tx.lock([credentialLock(account.id)]);
            await tx.run('INSERT INTO handmade.password_resets (token, account_id, expires) VALUES ($1, $2, $3) ' +
              'ON CONFLICT (account_id) DO UPDATE SET token = excluded.token, expires = excluded.expires',
              [stored, account.id, Date.now() + tokenAge]);
          });
          const url = new URL(baseUrl);
          url.hash = new URLSearchParams({'reset-password': token}).toString();
          try {
            await deliver({email, url: url.href, locale});
          } catch (error) {
            await db.run('DELETE FROM handmade.password_resets WHERE token = $1', [stored]);
            throw error;
          }
        }
      }
    } catch {
      console.error('Handmade Hub: falha ao enviar a redefinição de senha.');
    }
    await minimumWait;
    return accepted();
  });

  app.post('/account/password-reset/complete', async (request, response) => {
    response.set('Cache-Control', 'no-store');
    const invalid = () => response.status(400).json({error: 'invalid_reset_token'});
    if (!await withinLimit('complete-ip', request.ip ?? '', 12, minute)) {
      return response.status(429).json({error: 'try_later'});
    }
    const {token, password, provider} = request.body ?? {};
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      return response.status(400).json({error: 'invalid_signup'});
    }

    if (provider === 'firebase') {
      if (!firebaseKey || typeof token !== 'string' || !/^[\w-]{16,2048}$/.test(token)) return invalid();
      const proof = await firebasePasswordReset(firebaseKey, 'resetPassword', {oobCode: token});
      if (!proof.response.ok || proof.data.requestType !== 'PASSWORD_RESET' || typeof proof.data.email !== 'string') return invalid();
      const account = await findAccount(proof.data.email.toLowerCase());
      if (!account?.firebase_uid) return invalid();
      const version = randomBytes(16).toString('hex');
      // Commit revocation before Firebase can consume the code. If cleanup fails after
      // confirmation, the temporary sign-in block expires without restoring any session.
      const started = await db.transaction(async tx => {
        await tx.lock([credentialLock(account.id)]);
        if (await pendingFirebaseReset(tx, account.id)) return false;
        await tx.run('INSERT INTO handmade.firebase_reset_operations (account_id, version, expires) VALUES ($1, $2, $3) ' +
          'ON CONFLICT (account_id) DO UPDATE SET version = excluded.version, expires = excluded.expires',
        [account.id, version, Date.now() + minute]);
        await tx.run('INSERT INTO handmade.firebase_credential_versions (account_id, version) VALUES ($1, $2) ' +
          'ON CONFLICT (account_id) DO UPDATE SET version = excluded.version', [account.id, version]);
        await tx.run('DELETE FROM handmade.sessions WHERE seller_id = $1', [account.id]);
        return true;
      });
      if (!started) return response.status(429).json({error: 'try_later'});
      let result;
      try {
        result = await db.transaction(async tx => {
          await tx.lock([credentialLock(account.id)]);
          const operation = await tx.one('SELECT expires FROM handmade.firebase_reset_operations WHERE account_id = $1 AND version = $2',
            [account.id, version]);
          if (!operation || Number(operation.expires) <= Date.now() + deliveryTimeout) return 'expired';
          const confirmed = await firebasePasswordReset(firebaseKey, 'resetPassword', {oobCode: token, newPassword: password}, undefined, deliveryTimeout);
          await tx.run('DELETE FROM handmade.firebase_reset_operations WHERE account_id = $1 AND version = $2', [account.id, version]);
          return confirmed.response.ok ? 'ok' : confirmed.data.error?.message?.split(' : ')[0];
        });
      } catch {
        console.error('Handmade Hub: falha na confirmação da redefinição no Firebase.');
        return response.status(503).json({error: 'auth_unavailable'});
      }
      if (result === 'WEAK_PASSWORD' || result === 'PASSWORD_DOES_NOT_MEET_REQUIREMENTS') {
        return response.status(400).json({error: 'invalid_signup'});
      }
      if (result !== 'ok') return invalid();
      return endSession(request, response, account.id);
    }

    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return invalid();
    const stored = digest(token);
    const reset = await db.one('SELECT account_id FROM handmade.password_resets WHERE token = $1 AND expires > $2', [stored, Date.now()]);
    if (!reset) return invalid();
    const {salt, hash} = await encryptPassword(password);
    const updated = await db.transaction(async tx => {
      await tx.lock([credentialLock(reset.account_id)]);
      const consumed = await tx.run('DELETE FROM handmade.password_resets WHERE token = $1 AND expires > $2', [stored, Date.now()]);
      if (!consumed) return false;
      await tx.run('UPDATE handmade.sellers SET salt = $1, hash = $2 WHERE id = $3', [salt, hash, reset.account_id]);
      await tx.run('DELETE FROM handmade.sessions WHERE seller_id = $1', [reset.account_id]);
      return true;
    });
    if (!updated) return invalid();
    return endSession(request, response, reset.account_id);
  });
}
