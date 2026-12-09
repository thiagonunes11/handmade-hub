async function firebaseRequest(apiKey, operation, body, locale, timeout = 8_000) {
  const url = new URL('https://identitytoolkit.googleapis.com/v1/accounts:' + operation);
  url.searchParams.set('key', apiKey);
  const response = await fetch(url, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', ...(locale && {'X-Firebase-Locale': locale})},
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  return {response, data: await response.json()};
}

export function firebasePasswordReset(apiKey, operation, body, locale, timeout) {
  return firebaseRequest(apiKey, operation, body, locale, timeout);
}

export async function firebaseIdentity(apiKey, email, password, registering) {
  const operation = registering ? 'signUp' : 'signInWithPassword';
  const {response, data} = await firebaseRequest(apiKey, operation, {email, password, returnSecureToken: true});
  if (response.ok && typeof data.localId === 'string' && data.localId) return {id: data.localId};
  const code = data.error?.message?.split(' : ')[0];
  if (code === 'EMAIL_EXISTS') return {error: 'email_exists', status: 409};
  if (code === 'TOO_MANY_ATTEMPTS_TRY_LATER') return {error: 'try_later', status: 429};
  if (['INVALID_LOGIN_CREDENTIALS', 'INVALID_PASSWORD', 'EMAIL_NOT_FOUND', 'USER_DISABLED'].includes(code)) {
    return {error: 'invalid_login', status: 401};
  }
  if (['WEAK_PASSWORD', 'INVALID_EMAIL', 'PASSWORD_DOES_NOT_MEET_REQUIREMENTS'].includes(code)) {
    return {error: 'invalid_signup', status: 400};
  }
  return {error: 'auth_unavailable', status: 503};
}

export async function firebaseGoogleIdentity(apiKey, idToken) {
  const {response, data} = await firebaseRequest(apiKey, 'lookup', {idToken});
  if (response.status >= 500) return {error: 'auth_unavailable', status: 503};
  const [user] = Array.isArray(data.users) ? data.users : [];
  const email = typeof user?.email === 'string' ? user.email.toLowerCase() : '';
  const google = Array.isArray(user?.providerUserInfo) && user.providerUserInfo.some(provider =>
    provider?.providerId === 'google.com' && typeof provider.email === 'string' && provider.email.toLowerCase() === email,
  );
  if (!response.ok || typeof user?.localId !== 'string' || !user.localId || !email ||
      user.emailVerified !== true || user.disabled || !google) {
    return {error: 'invalid_google_login', status: 401};
  }
  return {id: user.localId, email};
}
