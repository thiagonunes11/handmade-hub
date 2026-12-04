export async function firebaseIdentity(apiKey, email, password, registering) {
  const operation = registering ? 'signUp' : 'signInWithPassword';
  const url = new URL('https://identitytoolkit.googleapis.com/v1/accounts:' + operation);
  url.searchParams.set('key', apiKey);
  const response = await fetch(url, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email, password, returnSecureToken: true}),
    signal: AbortSignal.timeout(8_000),
  });
  const data = await response.json();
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
