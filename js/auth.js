/* Firebase Authentication + approval gate. Requires Firebase compat SDK and firebase-config.js. */
(() => {
  const $ = (s) => document.querySelector(s);
  const config = window.FIREBASE_CONFIG || {};
  const configured = window.USE_FIREBASE_EMULATORS || (config.apiKey && !String(config.apiKey).startsWith('REPLACE_') && config.projectId && !String(config.projectId).startsWith('REPLACE_'));
  let auth, db, currentUser = null, currentProfile = null, creatingAccount = false;
  let authGeneration = 0, signedOutNotice = null;
  window.HUB_ROLE = 'guest';
  window.HUB_AUTH_READY = false;

  const status = (message, error = false) => {
    const el = $('#auth-message');
    if (el) { el.textContent = message; el.classList.toggle('error', error); el.hidden = !message; }
  };
  const showGate = (show) => {
    document.body.classList.toggle('auth-locked', show);
    $('#auth-gate')?.toggleAttribute('hidden', !show);
  };
  const applyRole = (role) => {
    window.HUB_ROLE = role;
    window.dispatchEvent(new CustomEvent('hub:role', { detail: { role } }));
    const finance = $('#nav [data-p="fin"]');
    if (finance) finance.hidden = !['admin', 'committee'].includes(role);
    const label = $('#admin-access');
    if (role !== 'admin') { const panel = $('#approval-panel'); if (panel) { panel.hidden = true; panel.replaceChildren(); } }
    if (label) label.textContent = role === 'admin' ? 'Admin · Logout' : role === 'committee' ? 'Committee · Logout' : role === 'member' ? 'Member · Logout' : 'Sign in';
  };

  async function onAuth(user) {
    if (creatingAccount) return;
    const generation = ++authGeneration;
    currentUser = user;
    if (!user) {
      window.clearHubData?.();
      currentProfile = null; applyRole('guest'); showGate(true);
      const notice = signedOutNotice;
      signedOutNotice = null;
      status(notice?.message || 'Sign in with your approved family account.', !!notice?.error);
      window.HUB_AUTH_READY = true; return;
    }
    try {
      const snap = await db.collection('hubUsers').doc(user.uid).get();
      if (generation !== authGeneration) return;
      if (!snap.exists) throw new Error('Your account profile is missing. Contact the administrator.');
      currentProfile = snap.data();
      if (currentProfile.status !== 'approved') {
        const profileStatus = currentProfile.status;
        signedOutNotice = {
          message: profileStatus === 'rejected' ? 'Your registration was not approved. Contact the administrator.' : 'Your registration is awaiting administrator approval.',
          error: true
        };
        await auth.signOut();
        return;
      }
      const role = ['admin','committee','member'].includes(currentProfile.role) ? currentProfile.role : 'member';
      applyRole(role);
      if (typeof window.loadHubData !== 'function') throw new Error('Family data service did not start. Reload the page and try again.');
      const loaded = await window.loadHubData(() => generation === authGeneration && auth.currentUser?.uid === user.uid);
      if (!loaded || generation !== authGeneration || auth.currentUser?.uid !== user.uid) return;
      showGate(false);
      status(`Welcome, ${currentProfile.name || user.email}. Access: ${currentProfile.role || 'member'}.`);
      if (window.HUB_ROLE === 'admin') {
        await loadPendingUsers();
        window.go?.('admin');
      }
    } catch (err) {
      if (generation !== authGeneration) return;
      const message = err.message || 'Unable to verify your membership.';
      signedOutNotice = {message, error: true};
      await auth.signOut().catch(() => {});
      if (generation === authGeneration) { showGate(true); status(message, true); }
    }
    window.HUB_AUTH_READY = true;
  }

  async function loadPendingUsers() {
    const panel = $('#approval-panel'); if (!panel || window.HUB_ROLE !== 'admin') return;
    const userId = currentUser?.uid;
    try {
      const [snap, users] = await Promise.all([
        db.collection('hubUsers').where('status', '==', 'pending').get(),
        db.collection('hubUsers').get()
      ]);
      if (window.HUB_ROLE !== 'admin' || currentUser?.uid !== userId) return;
      panel.hidden = false;
      const requests = snap.empty ? '<p>No pending requests.</p>' : snap.docs.map(d => {
        const u = d.data();
        return `<div class="approval-row"><span><b>${safe(u.name)}</b><small>${safe(u.email)} · ${safe(u.phone || 'No phone')}</small></span><select aria-label="Role for ${safe(u.name)}" data-role="${d.id}"><option value="member">Member</option><option value="committee">Committee</option><option value="admin">Admin</option></select><button class="btn s" data-approve="${d.id}">Approve</button><button class="btn g s" data-reject="${d.id}">Reject</button></div>`;
      }).join('');
      const managed = users.docs.filter(d => d.id !== currentUser.uid && d.data().status === 'approved');
      const userRows = managed.map(d => {
        const u = d.data();
        return `<div class="approval-row"><span><b>${safe(u.name)}</b><small>${safe(u.email)} · Approved</small></span><select aria-label="Role for ${safe(u.name)}" data-user-role="${d.id}"><option value="member" ${u.role === 'member' ? 'selected' : ''}>Member</option><option value="committee" ${u.role === 'committee' ? 'selected' : ''}>Committee</option><option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin</option></select><select aria-label="Status for ${safe(u.name)}" data-user-status="${d.id}"><option value="approved">Approved</option><option value="rejected">Revoke access</option></select><button class="btn g s" data-user-save="${d.id}">Save</button></div>`;
      }).join('');
      let legacyAvailable = false;
      try { legacyAvailable = !!localStorage.getItem('thadathil_hub_v2') && window.canImportLegacyHubData?.(); } catch (e) {}
      const migration = legacyAvailable ? '<section class="legacy-import"><h3>Browser data found</h3><p>Import this browser’s older family records if this Firestore hub is still empty. Public Drive-only gallery links are skipped.</p><button class="btn g s" data-import-legacy>Import legacy data</button></section>' : '';
      panel.innerHTML = `<h3>Membership requests (${snap.size})</h3>${requests}<h3 style="margin-top:24px">Manage approved users (${managed.length})</h3>${userRows || '<p>No other approved users to manage.</p>'}${migration}`;
    } catch (e) { panel.hidden = false; panel.textContent = 'Unable to load membership requests. Check admin permissions and Firestore rules.'; }
  }
  const safe = (s) => String(s || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  $('#auth-login-form')?.addEventListener('submit', async e => {
    e.preventDefault(); const f = new FormData(e.currentTarget); status('Signing in…');
    try { await auth.signInWithEmailAndPassword(String(f.get('email')).trim(), String(f.get('password'))); }
    catch (err) { status(authError(err), true); }
  });
  $('#auth-register-form')?.addEventListener('submit', async e => {
    e.preventDefault(); const f = new FormData(e.currentTarget); status('Submitting registration…');
    try {
      const name = String(f.get('name')).trim(), email = String(f.get('email')).trim(), phone = String(f.get('phone')).trim();
      creatingAccount = true;
      const cred = await auth.createUserWithEmailAndPassword(email, String(f.get('password')));
      try {
        await db.collection('hubUsers').doc(cred.user.uid).set({ name, email: cred.user.email || email, phone, role: 'member', status: 'pending', createdAt: firebase.firestore.FieldValue.serverTimestamp() });
      } catch (error) {
        let cleanupFailed = false;
        await cred.user.delete().catch(() => { cleanupFailed = true; });
        await auth.signOut().catch(() => {});
        if (cleanupFailed) throw new Error(`The membership profile could not be saved (${error.code || 'Firestore error'}), and the sign-up account could not be removed. Please contact the administrator before trying again.`);
        throw new Error(`We could not save your membership request (${error.code || 'Firestore error'}). Please contact the administrator if this keeps happening.`);
      }
      await auth.signOut(); creatingAccount = false; status('Registration submitted. You can sign in after administrator approval.');
      $('#auth-login-tab')?.click();
    } catch (err) { creatingAccount = false; status(authError(err), true); }
  });
  $('#auth-login-tab')?.addEventListener('click', () => { $('#auth-login-form').hidden = false; $('#auth-register-form').hidden = true; $('#auth-login-tab').classList.add('active'); $('#auth-register-tab').classList.remove('active'); });
  $('#auth-register-tab')?.addEventListener('click', () => { $('#auth-login-form').hidden = true; $('#auth-register-form').hidden = false; $('#auth-register-tab').classList.add('active'); $('#auth-login-tab').classList.remove('active'); });
  $('#admin-access')?.addEventListener('click', async e => { e.preventDefault(); if (currentUser) { showGate(true); window.clearHubData?.(); await auth.signOut(); } else showGate(true); });
  $('#approval-panel')?.addEventListener('click', async e => {
    if (e.target.closest('[data-import-legacy]')) {
      if (!confirm('Import records and photos from this browser into the empty Firestore family hub?')) return;
      try { await window.importLegacyHubData(); loadPendingUsers(); alert('Family data imported.'); }
      catch (err) { alert('Could not import browser data: ' + err.message); }
      return;
    }
    const saveUser = e.target.closest('[data-user-save]');
    if (saveUser && window.HUB_ROLE === 'admin') {
      const id = saveUser.dataset.userSave;
      try {
        await db.collection('hubUsers').doc(id).update({
          role: $(`[data-user-role="${id}"]`).value,
          status: $(`[data-user-status="${id}"]`).value,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedBy: currentUser.uid
        });
        loadPendingUsers();
      } catch (err) { alert('Could not update user: ' + authError(err)); }
      return;
    }
    const approve = e.target.closest('[data-approve]'), reject = e.target.closest('[data-reject]');
    const id = approve?.dataset.approve || reject?.dataset.reject; if (!id || window.HUB_ROLE !== 'admin') return;
    try {
      if (approve) {
        const role = $(`[data-role="${id}"]`).value;
        await db.collection('hubUsers').doc(id).update({ status: 'approved', role, approvedAt: firebase.firestore.FieldValue.serverTimestamp(), approvedBy: currentUser.uid });
      } else await db.collection('hubUsers').doc(id).update({ status: 'rejected', rejectedAt: firebase.firestore.FieldValue.serverTimestamp(), rejectedBy: currentUser.uid });
      loadPendingUsers();
    } catch (err) { alert('Could not update request: ' + authError(err)); }
  });
  $('#auth-reset')?.addEventListener('click', async () => {
    const email = $('#auth-email').value.trim(); if (!email) return status('Enter your email address first.', true);
    try { await auth.sendPasswordResetEmail(email); status('Password reset email sent.'); } catch (e) { status(authError(e), true); }
  });
  function authError(e) {
    if (e.code === 'auth/network-request-failed' && window.USE_FIREBASE_EMULATORS) return 'Local Firebase Auth is not running. Install Java, then start the Auth and Firestore emulators.';
    if (e.code === 'auth/user-not-found' && window.USE_FIREBASE_EMULATORS) return 'No local account exists for this email yet. Select Register to create one in the emulator.';
    return ({'auth/invalid-credential':'Email or password is incorrect.','auth/user-not-found':'Email or password is incorrect.','auth/email-already-in-use':'An account already exists for this email.','auth/weak-password':'Use a password with at least 6 characters.','auth/invalid-email':'Enter a valid email address.'})[e.code] || e.message || 'Authentication failed.';
  }

  if (!configured || !window.firebase) {
    showGate(true); status('Firebase is not configured yet. Add your Firebase Web App settings to firebase-config.js, then reload.', true);
    document.querySelectorAll('#auth-login-form button[type="submit"], #auth-register-form button[type="submit"]').forEach(button => { button.disabled = true; });
    window.HUB_AUTH_READY = true; return;
  }
  firebase.initializeApp(config); auth = firebase.auth(); db = firebase.firestore();
  if (window.USE_FIREBASE_EMULATORS) {
    auth.useEmulator('http://127.0.0.1:9099', {disableWarnings: true});
    db.useEmulator('127.0.0.1', 8080);
    firebase.storage().useEmulator('127.0.0.1', 9199);
  }
  if (!window.FIREBASE_STORAGE_ENABLED) document.querySelectorAll('input[type="file"]').forEach(input => { input.disabled = true; });
  window.HUB_DB = db;
  auth.onAuthStateChanged(onAuth);
})();
