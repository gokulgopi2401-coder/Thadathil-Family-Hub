/* Firebase web configuration. Replace every value with your Firebase project's Web App config.
   This config is public by design; protect data with Firebase Security Rules, not API-key secrecy. */
const localHost = ['localhost', '127.0.0.1'].includes(window.location.hostname);
window.USE_FIREBASE_EMULATORS = localHost;
window.FIREBASE_CONFIG = localHost ? {
  // Local-only demo settings. Firebase emulators do not use production credentials.
  apiKey: 'demo-api-key',
  authDomain: 'localhost',
  projectId: 'demo-thadathil-family-hub',
  storageBucket: 'demo-thadathil-family-hub.appspot.com',
  messagingSenderId: '000000000000',
  appId: '1:000000000000:web:0000000000000000000000'
} : {
  apiKey: "REPLACE_WITH_FIREBASE_API_KEY",
  authDomain: "REPLACE_WITH_PROJECT_ID.firebaseapp.com",
  projectId: "REPLACE_WITH_PROJECT_ID",
  storageBucket: "REPLACE_WITH_PROJECT_ID.firebasestorage.app",
  messagingSenderId: "REPLACE_WITH_MESSAGING_SENDER_ID",
  appId: "REPLACE_WITH_APP_ID"
};
