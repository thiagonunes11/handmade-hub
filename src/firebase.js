import { initializeApp } from '@firebase/app';
import { browserPopupRedirectResolver, GoogleAuthProvider, initializeAuth, inMemoryPersistence, signInWithPopup, signOut } from '@firebase/auth';

let auth;

export function prepareGoogleSignIn(config) {
  auth ??= initializeAuth(initializeApp(config, 'handmade-hub'), {
    persistence: inMemoryPersistence,
    popupRedirectResolver: browserPopupRedirectResolver,
  });

  return async () => {
    const {user} = await signInWithPopup(auth, new GoogleAuthProvider());
    try {
      return await user.getIdToken();
    } finally {
      await signOut(auth);
    }
  };
}
