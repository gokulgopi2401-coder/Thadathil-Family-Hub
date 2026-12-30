/* Firebase web configuration. Replace every value with your Firebase project's Web App config.
   This config is public by design; protect data with Firebase Security Rules, not API-key secrecy. */
const localHost = ['localhost', '127.0.0.1'].includes(window.location.hostname);
window.USE_FIREBASE_EMULATORS = localHost;
// Production Storage stays off until the project owner enables billing and creates its bucket.
window.FIREBASE_STORAGE_ENABLED = localHost;
window.FIREBASE_CONFIG = localHost ? {
  // Local-only demo settings. Firebase emulators do not use production credentials.
  apiKey: 'demo-api-key',
  authDomain: 'localhost',
  projectId: 'demo-thadathil-family-hub',
  storageBucket: 'demo-thadathil-family-hub.appspot.com',
  messagingSenderId: '000000000000',
  appId: '1:000000000000:web:0000000000000000000000'
} : {
  apiKey: "AIzaSyAzNwkI6uB8jLURxaNLSmm7TtdO-nUU69w",
  authDomain: "thadathil-family-hub.firebaseapp.com",
  projectId: "thadathil-family-hub",
  storageBucket: "thadathil-family-hub.firebasestorage.app",
  messagingSenderId: "956351612096",
  appId: "1:956351612096:web:8fe3e4e0f0d06e97af9925"
};
