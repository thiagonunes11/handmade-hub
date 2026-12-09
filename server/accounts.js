import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { firebaseGoogleIdentity, firebaseIdentity } from './firebase.js';
import { credentialLock, firebaseCredentialVersion, mountPasswordReset, pendingFirebaseReset } from './password-reset.js';
import { countries } from '../src/catalog.js';

const deriveKey = promisify(scrypt);
const sessionAge = 7 * 24 * 60 * 60 * 1000;
const minute = 60_000;
const cookieName = 'handmade_seller'; // Preserve sessions created by previous versions.
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const tokenHash = token => createHash('sha256').update(token).digest('hex');
const accounts = 'SELECT s.id, s.email, s.salt, s.hash, p.firebase_uid, COALESCE(p.can_sell, 1) AS can_sell ' +
  'FROM handmade.sellers AS s LEFT JOIN handmade.account_profiles AS p ON p.account_id = s.id';

async function encryptPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = (await deriveKey(password, salt, 64)).toString('hex');
  return {salt, hash};
}

function sessionToken(request) {
  const pair = request.headers.cookie?.split(';').map(value => value.trim()).find(value => value.startsWith(cookieName + '='));
  const token = pair?.slice(cookieName.length + 1);
  return token && /^[a-f0-9]{64}$/.test(token) ? token : null;
}

export function mountAccounts(app, db, env, sellerDetails, photos, studios, deliverPasswordReset) {
  const photoPattern = /^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
  // `photo` in a request: omitted keeps the current one, '' removes it, a data URL replaces it.
  const invalidPhoto = image => image !== undefined && image !== '' &&
    (typeof image !== 'string' || image.length > 400_000 || !photoPattern.test(image));
  // Uploads a replacement photo; returns '' when the request keeps or removes the current one.
  async function uploadPhoto(image) {
    if (!image) return '';
    try {
      return await photos.write(image);
    } catch (error) {
      const status = {image_too_large: 413, invalid_listing: 400, photo_upload_failed: 503}[error.message];
      if (status) throw Object.assign(new Error(error.message === 'invalid_listing' ? 'invalid_photo' : error.message), {status});
      throw error;
    }
  }

  const firebaseKey = env.FIREBASE_API_KEY?.trim();
  const config = {
    apiKey: firebaseKey,
    authDomain: env.FIREBASE_AUTH_DOMAIN?.trim(),
    projectId: env.FIREBASE_PROJECT_ID?.trim(),
    appId: env.FIREBASE_APP_ID?.trim(),
  };
  const googleConfig = Object.values(config).every(Boolean) ? config : null;
  const attempts = new Map();
  const cookieOptions = request => ({httpOnly: true, sameSite: 'strict', path: '/api', secure: request.secure});

  async function session(account) {
    let user = null;
    if (account) {
      const details = await db.one('SELECT first_name, last_name, phone, address, photo FROM handmade.account_details WHERE account_id = $1', [account.id]);
      user = {id: account.id, email: account.email, profile: details ? {
        firstName: details.first_name, lastName: details.last_name, phone: details.phone, address: details.address,
        photo: photos.url(details.photo),
      } : null};
    }
    if (!account?.can_sell) return {user, seller: null, items: [], orders: []};
    const {shop, ...details} = await sellerDetails(account);
    return {user, seller: {email: account.email, shop}, ...details};
  }

  app.use(async (request, response, next) => {
    const token = sessionToken(request);
    if (token) {
      request.account = await db.one(
        accounts + ' JOIN handmade.sessions AS t ON t.seller_id = s.id WHERE t.token = $1 AND t.expires > $2',
        [tokenHash(token), Date.now()],
      );
      if (request.account?.can_sell) request.seller = request.account;
    }
    next();
  });

  // A form saved after another tab switched accounts still names the account it was opened for.
  // Refuse it instead of writing to the account in the cookie.
  app.use((request, response, next) => {
    const expected = request.get('X-Account-Id');
    if (request.method !== 'GET' && expected !== undefined && expected !== String(request.account?.id ?? '')) {
      return response.status(409).json({error: 'account_changed'});
    }
    next();
  });

  function limitAuthentication(request, response, next) {
    const now = Date.now();
    for (const [address, previous] of attempts) {
      if (previous.until <= now) attempts.delete(address);
    }
    const window = attempts.get(request.ip) ?? {count: 0, until: now + minute};
    if (window.count >= 12) return response.status(429).json({error: 'try_later'});
    window.count += 1;
    attempts.set(request.ip, window);
    next();
  }

  async function signIn(request, response, account, verify) {
    const previous = sessionToken(request);
    const now = Date.now();
    const token = randomBytes(32).toString('hex');
    const error = await db.transaction(async tx => {
      if (verify || account.firebase_uid) {
        await tx.lock([credentialLock(account.id)]);
        const error = await verify?.(tx);
        if (error) return error;
        if (account.firebase_uid && await pendingFirebaseReset(tx, account.id)) {
          return {error: 'try_later', status: 429};
        }
      }
      if (previous) await tx.run('DELETE FROM handmade.sessions WHERE token = $1', [tokenHash(previous)]);
      await tx.run('DELETE FROM handmade.sessions WHERE expires <= $1', [now]);
      await tx.run('INSERT INTO handmade.sessions (token, seller_id, expires) VALUES ($1, $2, $3)', [tokenHash(token), account.id, now + sessionAge]);
    });
    if (error) return response.status(error.status).json({error: error.error});
    response.cookie(cookieName, token, {...cookieOptions(request), maxAge: sessionAge});
    response.json(await session(account));
  }

  async function createAccount(email, salt, hash, firebaseUid) {
    const account = {id: randomUUID(), email, can_sell: 0, firebase_uid: firebaseUid};
    return db.transaction(async tx => {
      if (firebaseUid) {
        await tx.lock(['firebase-account:' + firebaseUid]);
        if (await tx.one('SELECT account_id FROM handmade.account_profiles WHERE firebase_uid = $1', [firebaseUid])) return null;
      }
      const added = await tx.run(
        'INSERT INTO handmade.sellers (id, email, salt, hash) VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING',
        [account.id, email, salt, hash],
      );
      if (!added) return null;
      await tx.run('INSERT INTO handmade.account_profiles (account_id, firebase_uid, can_sell) VALUES ($1, $2, $3)',
        [account.id, firebaseUid, account.can_sell]);
      return account;
    });
  }

  app.get('/account/config', (request, response) => response.json({google: googleConfig}));

  app.get(['/account/session', '/seller/session'], async (request, response) => response.json(await session(request.account)));

  mountPasswordReset(app, db, env, {
    deliverPasswordReset,
    encryptPassword,
    findAccount: email => db.one(accounts + ' WHERE s.email = $1', [email]),
    endSession: async (request, response, accountId) => {
      const resetCurrent = request.account?.id === accountId;
      if (resetCurrent) response.clearCookie(cookieName, cookieOptions(request));
      response.json(await session(resetCurrent ? null : request.account));
    },
  });

  async function authenticate(request, response) {
    const registering = /\/register\/?$/i.test(request.path);
    const email = typeof request.body?.email === 'string' ? request.body.email.trim().toLowerCase() : '';
    const password = request.body?.password;
    if (!email || email.length > 254 || typeof password !== 'string' || password.length > 128 ||
        (registering && (!emailPattern.test(email) || password.length < 8))) {
      return response.status(registering ? 400 : 401).json({error: registering ? 'invalid_signup' : 'invalid_login'});
    }

    let account = await db.one(accounts + ' WHERE s.email = $1', [email]);
    if (registering && account) return response.status(409).json({error: 'email_exists'});

    if (firebaseKey && (account?.firebase_uid || !account)) {
      const version = account ? await firebaseCredentialVersion(db, account.id) : null;
      if (account && await pendingFirebaseReset(db, account.id)) {
        return response.status(429).json({error: 'try_later'});
      }
      const identity = await firebaseIdentity(firebaseKey, email, password, registering)
        .catch(() => ({error: 'auth_unavailable', status: 503}));
      if (identity.error) return response.status(identity.status).json({error: identity.error});
      if (account && account.firebase_uid !== identity.id) {
        return response.status(401).json({error: 'invalid_login'});
      }
      if (!account) {
        account = await createAccount(email, '', '', identity.id) ??
          await db.one(accounts + ' WHERE s.email = $1 AND p.firebase_uid = $2', [email, identity.id]);
      }
      if (!account) return response.status(409).json({error: 'email_exists'});
      // A reset may complete while Firebase verifies the password. Check the version under
      // the same lock the reset uses before issuing a session.
      return signIn(request, response, account, async tx => {
        if (await firebaseCredentialVersion(tx, account.id) !== version) {
          return {error: 'invalid_login', status: 401};
        }
      });
    }

    if (registering) {
      const {salt, hash} = await encryptPassword(password);
      account = await createAccount(email, salt, hash, null);
    } else {
      if (account?.firebase_uid) return response.status(503).json({error: 'auth_unavailable'});
      const hash = await deriveKey(password, account?.salt ?? 'handmade-invalid-email', 64);
      if (!account || !timingSafeEqual(hash, Buffer.from(account.hash, 'hex'))) {
        return response.status(401).json({error: 'invalid_login'});
      }
      // A reset that won the lock invalidates a sign-in that checked the previous hash.
      return signIn(request, response, account, async tx => {
        const current = await tx.one('SELECT hash FROM handmade.sellers WHERE id = $1', [account.id]);
        if (current?.hash !== account.hash) return {error: 'invalid_login', status: 401};
      });
    }
    if (!account) return response.status(409).json({error: 'email_exists'});
    await signIn(request, response, account);
  }

  app.post(['/account/register', '/seller/register', '/account/login', '/seller/login'], limitAuthentication, authenticate);

  app.post('/account/google', limitAuthentication, async (request, response) => {
    if (!googleConfig) return response.status(503).json({error: 'auth_unavailable'});
    const {idToken} = request.body ?? {};
    if (typeof idToken !== 'string' || !idToken || idToken.length > 8192) {
      return response.status(401).json({error: 'invalid_google_login'});
    }

    const identity = await firebaseGoogleIdentity(firebaseKey, idToken)
      .catch(() => ({error: 'auth_unavailable', status: 503}));
    if (identity.error) return response.status(identity.status).json({error: identity.error});
    let account = await db.one(accounts + ' WHERE p.firebase_uid = $1', [identity.id]);
    if (!account) {
      account = await createAccount(identity.email, '', '', identity.id);
      if (!account) account = await db.one(accounts + ' WHERE p.firebase_uid = $1', [identity.id]);
    }
    if (!account) return response.status(409).json({error: 'google_account_conflict'});
    await signIn(request, response, account);
  });

  app.post(['/account/logout', '/seller/logout'], async (request, response) => {
    const token = sessionToken(request);
    if (token) await db.run('DELETE FROM handmade.sessions WHERE token = $1', [tokenHash(token)]);
    response.clearCookie(cookieName, cookieOptions(request)).json(await session(null));
  });

  app.put('/account/profile', async (request, response) => {
    if (!request.account) return response.status(401).json({error: 'account_login_required'});
    const clean = value => typeof value === 'string' ? value.normalize('NFC').trim().replace(/\s+/g, ' ') : null;
    const {firstName, lastName, phone, address} = Object.fromEntries(
      ['firstName', 'lastName', 'phone', 'address'].map(field => [field, clean(request.body?.[field] ?? '')]));
    const validName = name => name && name.length <= 40 && /\p{L}/u.test(name);
    if (!validName(firstName) || !validName(lastName) || phone === null || address === null ||
        phone.length > 30 || !/^[+\d\s().-]*$/.test(phone) || address.length > 200) {
      return response.status(400).json({error: 'invalid_profile'});
    }
    const {photo: image} = request.body;
    if (invalidPhoto(image)) return response.status(400).json({error: 'invalid_profile'});
    const {id} = request.account;
    let uploaded;
    try {
      uploaded = await uploadPhoto(image);
    } catch (error) {
      if (!error.status) throw error;
      return response.status(error.status).json({error: error.message === 'invalid_photo' ? 'invalid_profile' : error.message});
    }
    // The current photo is read under the account lock, so a concurrent save can't be undone or orphaned.
    const previous = await db.transaction(async tx => {
      await tx.lock(['account:details:' + id]);
      const saved = await tx.one('SELECT first_name, last_name, photo FROM handmade.account_details WHERE account_id = $1', [id]);
      const current = saved?.photo ?? '';
      await tx.run('INSERT INTO handmade.account_details (account_id, first_name, last_name, phone, address, photo) VALUES ($1, $2, $3, $4, $5, $6) ' +
        'ON CONFLICT (account_id) DO UPDATE SET first_name = excluded.first_name, last_name = excluded.last_name, ' +
        'phone = excluded.phone, address = excluded.address, photo = excluded.photo',
        [id, firstName, lastName, phone, address, image === undefined ? current : uploaded]);
      // Reviews that follow the profile take the new name; older nicknames keep theirs, even if they match it.
      if (saved) await tx.run('UPDATE handmade.studio_reviews SET author = $1 WHERE account_id = $2 AND follows_profile = 1',
        [firstName + ' ' + lastName, id]);
      return current;
    }).catch(async error => {
      // A photo uploaded for a save that fails is removed again, so Storage keeps no orphan.
      if (uploaded) await photos.remove(uploaded);
      throw error;
    });
    if (image !== undefined) await photos.remove(previous);
    response.json(await session(request.account));
  });

  app.post('/account/sell', async (request, response) => {
    if (!request.account) return response.status(401).json({error: 'account_login_required'});
    const {name: rawName, country, city, story: rawStory, handmade, photo: image} = request.body ?? {};
    const name = typeof rawName === 'string' ? rawName.normalize('NFC').trim().replace(/\s+/g, ' ') : '';
    const story = typeof rawStory === 'string' ? rawStory.trim() : '';
    if (name.length < 3 || name.length > 55 || !/[\p{L}\p{N}]/u.test(name) || story.length > 480 ||
        typeof country !== 'string' || !Object.hasOwn(countries, country) || !countries[country].cities.includes(city) ||
        invalidPhoto(image)) {
      return response.status(400).json({error: 'invalid_shop'});
    }
    await studios.ensure(request.account.id);
    let photo;
    try {
      photo = await uploadPhoto(image);
    } catch (error) {
      if (!error.status) throw error;
      return response.status(error.status).json({error: error.message === 'invalid_photo' ? 'invalid_shop' : error.message});
    }

    const nameKey = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
    const {id} = request.account;
    let previous = '';
    const error = await db.transaction(async tx => {
      await tx.lock(['shop:account:' + id, 'shop:name:' + nameKey]);
      // Read under the account lock, so only the photo this save actually replaces is removed afterwards.
      previous = (await tx.one('SELECT photo FROM handmade.studio_profiles WHERE account_id = $1', [id]))?.photo ?? '';
      const existing = await tx.one('SELECT accepted FROM handmade.shops WHERE account_id = $1', [id]);
      if (!existing && handmade !== true) return 'seller_terms_required';
      const nameTaken = await tx.one('SELECT account_id FROM handmade.shops WHERE name_key = $1 AND account_id <> $2', [nameKey, id]);
      if (nameTaken) return 'shop_name_taken';

      await tx.run(
        'INSERT INTO handmade.shops (account_id, name_key, name, country, city, story, accepted) VALUES ($1, $2, $3, $4, $5, $6, $7) ' +
        'ON CONFLICT (account_id) DO UPDATE SET name_key = excluded.name_key, name = excluded.name, country = excluded.country, city = excluded.city, story = excluded.story',
        [id, nameKey, name, country, city, story, existing?.accepted ?? Date.now()],
      );
      await tx.run('UPDATE handmade.account_profiles SET can_sell = 1 WHERE account_id = $1', [id]);
      if (image !== undefined) await tx.run('UPDATE handmade.studio_profiles SET photo = $1 WHERE account_id = $2', [photo, id]);
      return null;
    }).catch(async failure => {
      if (photo) await photos.remove(photo);
      throw failure;
    });
    if (error) {
      if (photo) await photos.remove(photo);
      return response.status(error === 'shop_name_taken' ? 409 : 400).json({error});
    }
    if (image !== undefined) await photos.remove(previous);
    response.json(await session({...request.account, can_sell: 1}));
  });
}
