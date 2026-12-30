/* Firebase Authentication + approval gate. Requires Firebase compat SDK and firebase-config.js. */
(() => {
  const $ = (s) => document.querySelector(s);
  const config = window.FIREBASE_CONFIG || {};
  const configured = window.USE_FIREBASE_EMULATORS || (config.apiKey && !String(config.apiKey).startsWith('REPLACE_') && config.projectId && !String(config.projectId).startsWith('REPLACE_'));
  let auth, db, currentUser = null, currentProfile = null, creatingAccount = false;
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
    if (label) label.textContent = role === 'admin' ? 'Admin · Logout' : role === 'committee' ? 'Committee · Logout' : 'Sign in';
  };

  async function onAuth(user) {
    if (creatingAccount) return;
    currentUser = user;
    if (!user) {
      window.clearHubData?.();
      currentProfile = null; applyRole('guest'); showGate(true);
      status('Sign in with your approved family account.');
      window.HUB_AUTH_READY = true; return;
    }
    try {
      const snap = await db.collection('hubUsers').doc(user.uid).get();
      if (!snap.exists) throw new Error('Your account profile is missing. Contact the administrator.');
      currentProfile = snap.data();
      if (currentProfile.status !== 'approved') {
        await auth.signOut();
        showGate(true);
        status(currentProfile.status === 'rejected' ? 'Your registration was not approved. Contact the administrator.' : 'Your registration is awaiting administrator approval.', true);
        window.HUB_AUTH_READY = true; return;
      }
      const token = await user.getIdTokenResult();
      const profileRole = ['admin','committee','member'].includes(currentProfile.role) ? currentProfile.role : 'member';
      const role = profileRole === 'admin' && token.claims.admin !== true ? 'member' : profileRole;
      applyRole(role);
      if (typeof window.loadHubData !== 'function') throw new Error('Family data service did not start. Reload the page and try again.');
      await window.loadHubData();
      showGate(false);
      status(`Welcome, ${currentProfile.name || user.email}. Access: ${currentProfile.role || 'member'}.`);
      if (window.HUB_ROLE === 'admin') loadPendingUsers();
    } catch (err) {
      await auth.signOut().catch(() => {}); showGate(true); status(err.message || 'Unable to verify your membership.', true);
    }
    window.HUB_AUTH_READY = true;
  }

  async function loadPendingUsers() {
    const panel = $('#approval-panel'); if (!panel || window.HUB_ROLE !== 'admin') return;
    try {
      const [snap, users] = await Promise.all([
        db.collection('hubUsers').where('status', '==', 'pending').get(),
        db.collection('hubUsers').get()
      ]);
      panel.hidden = false;
      const requests = snap.empty ? '<p>No pending requests.</p>' : snap.docs.map(d => {
        const u = d.data();
        return `<div class="approval-row"><span><b>${safe(u.name)}</b><small>${safe(u.email)} · ${safe(u.phone || 'No phone')}</small></span><select aria-label="Role for ${safe(u.name)}" data-role="${d.id}"><option value="member">Member</option><option value="committee">Committee</option></select><button class="btn s" data-approve="${d.id}">Approve</button><button class="btn g s" data-reject="${d.id}">Reject</button></div>`;
      }).join('');
      const managed = users.docs.filter(d => d.id !== currentUser.uid && d.data().status === 'approved' && d.data().role !== 'admin');
      const userRows = managed.map(d => {
        const u = d.data();
        return `<div class="approval-row"><span><b>${safe(u.name)}</b><small>${safe(u.email)} · Approved</small></span><select aria-label="Role for ${safe(u.name)}" data-user-role="${d.id}"><option value="member" ${u.role === 'member' ? 'selected' : ''}>Member</option><option value="committee" ${u.role === 'committee' ? 'selected' : ''}>Committee</option></select><select aria-label="Status for ${safe(u.name)}" data-user-status="${d.id}"><option value="approved">Approved</option><option value="rejected">Revoke access</option></select><button class="btn g s" data-user-save="${d.id}">Save</button></div>`;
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
        await cred.user.delete().catch(() => {});
        await auth.signOut().catch(() => {});
        throw new Error('We could not save your membership request. Please try again or contact the administrator.');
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
    return ({'auth/invalid-credential':'Email or password is incorrect.','auth/email-already-in-use':'An account already exists for this email.','auth/weak-password':'Use a password with at least 6 characters.','auth/invalid-email':'Enter a valid email address.'})[e.code] || e.message || 'Authentication failed.';
  }

  if (!configured || !window.firebase) {
    showGate(true); status('Firebase is not configured yet. Add your Firebase Web App settings to firebase-config.js, then reload.', true);
    $('#auth-submit')?.setAttribute('disabled', 'disabled'); window.HUB_AUTH_READY = true; return;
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
