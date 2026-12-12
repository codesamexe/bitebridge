import { apiFetch, closeDialog, esc, openDialog, state, toast } from '../api.js';

export function openAuthModal(defaultTab = 'login', onSuccess = null) {
  const html = `
    <div class="row" style="margin-bottom:12px">
      <h3 id="dlg-title">${defaultTab === 'register' ? 'Create BiteBridge Account' : defaultTab === 'reset' ? 'Reset Password' : 'Sign In to BiteBridge'}</h3>
      <button type="button" class="btn sm" id="dlg-close-x">Close</button>
    </div>
    <div class="tabs" role="tablist">
      <button type="button" role="tab" id="tab-login" aria-selected="${defaultTab === 'login'}">Sign In</button>
      <button type="button" role="tab" id="tab-reg" aria-selected="${defaultTab === 'register'}">Register</button>
      <button type="button" role="tab" id="tab-reset" aria-selected="${defaultTab === 'reset'}">Forgot Password</button>
    </div>

    <form id="login-form" class="${defaultTab !== 'login' ? 'hidden' : ''}">
      <label for="l-email">Email</label>
      <input id="l-email" type="email" required autocomplete="email">
      <label for="l-pass">Password</label>
      <input id="l-pass" type="password" required autocomplete="current-password">
      <p id="l-err" class="alert-box bad hidden" role="alert"></p>
      <div class="btns"><button type="submit" class="btn p" id="l-sub">Sign In</button></div>

      <details style="margin-top:16px;border-top:1px solid var(--line);padding-top:10px">
        <summary class="meta" style="cursor:pointer;font-weight:600">Demonstration Quick-Login (Demo Accounts Only)</summary>
        <p class="meta" style="margin:6px 0">Use these seeded demo accounts if you want to explore all roles quickly:</p>
        <div class="btns" style="margin-top:8px">
          <button type="button" class="btn sm demo-fill" data-email="provider@bitebridge.demo" data-pass="DemoUser@2026">Provider Demo</button>
          <button type="button" class="btn sm demo-fill" data-email="consumer@bitebridge.demo" data-pass="DemoUser@2026">Consumer Demo</button>
          <button type="button" class="btn sm demo-fill" data-email="ngo@bitebridge.demo" data-pass="DemoUser@2026">NGO Demo</button>
          <button type="button" class="btn sm demo-fill" data-email="admin@bitebridge.demo" data-pass="DemoAdmin@2026">Admin Demo</button>
        </div>
      </details>
    </form>

    <form id="reg-form" class="${defaultTab !== 'register' ? 'hidden' : ''}">
      <div class="fr">
        <div>
          <label for="r-name">Full Name</label>
          <input id="r-name" required maxlength="80">
        </div>
        <div>
          <label for="r-role">Account Role</label>
          <select id="r-role">
            <option value="consumer">Consumer (Student / Resident)</option>
            <option value="provider">Food Provider (Mess / Kitchen / Event)</option>
            <option value="ngo">NGO (Food Redistribution Organization)</option>
          </select>
        </div>
        <div>
          <label for="r-email">Email</label>
          <input id="r-email" type="email" required>
        </div>
        <div>
          <label for="r-phone">Phone</label>
          <input id="r-phone" placeholder="+91 98765 43210">
        </div>
        <div class="w hidden" id="r-org-wrap">
          <label for="r-org">Organization / Mess / NGO Name</label>
          <input id="r-org" maxlength="120" placeholder="Required for Providers & NGOs">
        </div>
        <div class="w hidden" id="r-ngo-extra">
          <div class="fr">
            <div>
              <label for="r-ngo-reg">NGO Registration Number</label>
              <input id="r-ngo-reg" maxlength="80" placeholder="e.g., KA-NGO-2025-101">
            </div>
            <div>
              <label for="r-ngo-area">Service Area</label>
              <input id="r-ngo-area" maxlength="120" placeholder="City / neighborhoods served">
            </div>
          </div>
          <p class="meta">New NGO accounts require Administrator verification before claiming free donations.</p>
        </div>
        <div class="w">
          <label for="r-addr">Address / Locality</label>
          <input id="r-addr" maxlength="200" placeholder="Street, area, city">
        </div>
        <div>
          <label for="r-diet">Dietary Preference (optional)</label>
          <select id="r-diet">
            <option value="">No preference</option>
            <option value="Veg">Veg</option>
            <option value="Vegan">Vegan</option>
            <option value="Non-Veg">Non-Veg</option>
          </select>
        </div>
        <div>
          <label for="r-pass">Password (min 6 chars)</label>
          <input id="r-pass" type="password" required minlength="6">
        </div>
      </div>
      <p id="r-err" class="alert-box bad hidden" role="alert"></p>
      <div class="btns"><button type="submit" class="btn p" id="r-sub">Create Account</button></div>
    </form>

    <div id="reset-panel" class="${defaultTab !== 'reset' ? 'hidden' : ''}">
      <form id="forgot-form">
        <label for="fp-email">Account Email</label>
        <input id="fp-email" type="email" required placeholder="you@example.com">
        <div class="btns"><button type="submit" class="btn sm p" id="fp-sub">Request Reset Code</button></div>
      </form>
      <p id="fp-msg" class="alert-box ok hidden"></p>
      <form id="reset-form" style="margin-top:12px;border-top:1px solid var(--line);padding-top:12px">
        <label for="rp-code">6-Digit Reset Code</label>
        <input id="rp-code" required maxlength="12" placeholder="Enter 6-digit code">
        <label for="rp-pass">New Password (min 6 chars)</label>
        <input id="rp-pass" type="password" required minlength="6">
        <p id="rp-err" class="alert-box bad hidden"></p>
        <div class="btns"><button type="submit" class="btn p" id="rp-sub">Update Password</button></div>
      </form>
    </div>
  `;

  const box = openDialog(html);
  box.querySelector('#dlg-close-x').onclick = closeDialog;

  const tLogin = box.querySelector('#tab-login');
  const tReg = box.querySelector('#tab-reg');
  const tReset = box.querySelector('#tab-reset');
  const fLogin = box.querySelector('#login-form');
  const fReg = box.querySelector('#reg-form');
  const pReset = box.querySelector('#reset-panel');

  function setActiveTab(tab) {
    tLogin.setAttribute('aria-selected', String(tab === 'login'));
    tReg.setAttribute('aria-selected', String(tab === 'register'));
    tReset.setAttribute('aria-selected', String(tab === 'reset'));
    fLogin.classList.toggle('hidden', tab !== 'login');
    fReg.classList.toggle('hidden', tab !== 'register');
    pReset.classList.toggle('hidden', tab !== 'reset');
    box.querySelector('#dlg-title').textContent =
      tab === 'register' ? 'Create BiteBridge Account' : tab === 'reset' ? 'Reset Password' : 'Sign In to BiteBridge';
  }

  tLogin.onclick = () => setActiveTab('login');
  tReg.onclick = () => setActiveTab('register');
  tReset.onclick = () => setActiveTab('reset');

  const roleSel = box.querySelector('#r-role');
  const syncRoleFields = () => {
    const r = roleSel.value;
    box.querySelector('#r-org-wrap').classList.toggle('hidden', r === 'consumer');
    box.querySelector('#r-ngo-extra').classList.toggle('hidden', r !== 'ngo');
  };
  roleSel.onchange = syncRoleFields;
  syncRoleFields();

  box.querySelectorAll('.demo-fill').forEach((btn) => {
    btn.onclick = () => {
      box.querySelector('#l-email').value = btn.dataset.email;
      box.querySelector('#l-pass').value = btn.dataset.pass;
    };
  });

  fLogin.onsubmit = async (e) => {
    e.preventDefault();
    const errEl = box.querySelector('#l-err');
    errEl.classList.add('hidden');
    const btn = box.querySelector('#l-sub');
    btn.disabled = true;
    try {
      const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: {
          email: box.querySelector('#l-email').value.trim(),
          password: box.querySelector('#l-pass').value
        }
      });
      state.user = data.user;
      closeDialog();
      toast(`Welcome back, ${data.user.name}!`);
      if (onSuccess) onSuccess(data.user);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  };

  fReg.onsubmit = async (e) => {
    e.preventDefault();
    const errEl = box.querySelector('#r-err');
    errEl.classList.add('hidden');
    const btn = box.querySelector('#r-sub');
    btn.disabled = true;
    try {
      const diet = box.querySelector('#r-diet').value;
      const data = await apiFetch('/api/auth/register', {
        method: 'POST',
        body: {
          name: box.querySelector('#r-name').value.trim(),
          role: roleSel.value,
          email: box.querySelector('#r-email').value.trim(),
          phone: box.querySelector('#r-phone').value.trim(),
          organization_name: box.querySelector('#r-org').value.trim(),
          registration_number: box.querySelector('#r-ngo-reg').value.trim(),
          service_area: box.querySelector('#r-ngo-area').value.trim(),
          address: box.querySelector('#r-addr').value.trim(),
          dietary_preferences: diet ? [diet] : [],
          password: box.querySelector('#r-pass').value,
          ...(state.location ? state.location : {})
        }
      });
      state.user = data.user;
      closeDialog();
      toast(`Account created! Signed in as ${data.user.role}.`);
      if (onSuccess) onSuccess(data.user);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  };

  box.querySelector('#forgot-form').onsubmit = async (e) => {
    e.preventDefault();
    const msgEl = box.querySelector('#fp-msg');
    const errEl = box.querySelector('#rp-err');
    errEl.classList.add('hidden');
    const btn = box.querySelector('#fp-sub');
    btn.disabled = true;
    try {
      const res = await apiFetch('/api/auth/forgot-password', {
        method: 'POST',
        body: { email: box.querySelector('#fp-email').value.trim() }
      });
      msgEl.textContent = res.dev_reset_code
        ? `${res.message} (Dev preview code: ${res.dev_reset_code})`
        : res.message;
      msgEl.classList.remove('hidden');
      if (res.dev_reset_code) box.querySelector('#rp-code').value = res.dev_reset_code;
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  };

  box.querySelector('#reset-form').onsubmit = async (e) => {
    e.preventDefault();
    const errEl = box.querySelector('#rp-err');
    errEl.classList.add('hidden');
    const btn = box.querySelector('#rp-sub');
    btn.disabled = true;
    try {
      await apiFetch('/api/auth/reset-password', {
        method: 'POST',
        body: {
          email: box.querySelector('#fp-email').value.trim(),
          code: box.querySelector('#rp-code').value.trim(),
          new_password: box.querySelector('#rp-pass').value
        }
      });
      toast('Password updated! Please sign in with your new password.');
      setActiveTab('login');
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  };
}

export function openProfileModal(onUpdated) {
  if (!state.user) return openAuthModal('login', onUpdated);
  const u = state.user;
  const currentDiet = u.dietary_preferences?.[0] || '';
  const box = openDialog(`
    <div class="row" style="margin-bottom:10px">
      <h3 id="dlg-title">My Profile (${esc(u.role)})</h3>
      <button type="button" class="btn sm" id="pr-close">Close</button>
    </div>
    <form id="pr-form">
      <div class="fr">
        <div>
          <label for="pr-name">Full Name</label>
          <input id="pr-name" required value="${esc(u.name)}">
        </div>
        <div>
          <label for="pr-phone">Phone</label>
          <input id="pr-phone" value="${esc(u.phone || '')}">
        </div>
        ${u.role !== 'consumer' ? `
          <div class="w">
            <label for="pr-org">Organization Name</label>
            <input id="pr-org" value="${esc(u.organization_name || '')}">
          </div>
        ` : ''}
        <div class="w">
          <label for="pr-addr">Address / Locality</label>
          <input id="pr-addr" value="${esc(u.address || '')}">
        </div>
        ${u.role === 'consumer' ? `
          <div>
            <label for="pr-diet">Dietary Preference</label>
            <select id="pr-diet">
              <option value="" ${currentDiet === '' ? 'selected' : ''}>Any</option>
              <option value="Veg" ${currentDiet === 'Veg' ? 'selected' : ''}>Veg</option>
              <option value="Vegan" ${currentDiet === 'Vegan' ? 'selected' : ''}>Vegan</option>
              <option value="Non-Veg" ${currentDiet === 'Non-Veg' ? 'selected' : ''}>Non-Veg</option>
            </select>
          </div>
        ` : ''}
        ${u.role === 'ngo' ? `
          <div>
            <label for="pr-ngo-reg">Registration No.</label>
            <input id="pr-ngo-reg" value="${esc(u.ngo_profile?.registration_number || '')}">
          </div>
          <div>
            <label for="pr-ngo-area">Service Area</label>
            <input id="pr-ngo-area" value="${esc(u.ngo_profile?.service_area || '')}">
          </div>
        ` : ''}
      </div>
      <p id="pr-err" class="alert-box bad hidden"></p>
      <div class="btns"><button type="submit" class="btn p" id="pr-sub">Save Profile</button></div>
    </form>
  `);
  box.querySelector('#pr-close').onclick = closeDialog;
  box.querySelector('#pr-form').onsubmit = async (e) => {
    e.preventDefault();
    const errEl = box.querySelector('#pr-err');
    errEl.classList.add('hidden');
    const btn = box.querySelector('#pr-sub');
    btn.disabled = true;
    try {
      const dietEl = box.querySelector('#pr-diet');
      const payload = {
        name: box.querySelector('#pr-name').value.trim(),
        phone: box.querySelector('#pr-phone').value.trim(),
        address: box.querySelector('#pr-addr').value.trim(),
        ...(box.querySelector('#pr-org') ? { organization_name: box.querySelector('#pr-org').value.trim() } : {}),
        ...(dietEl ? { dietary_preferences: dietEl.value ? [dietEl.value] : [] } : {}),
        ...(box.querySelector('#pr-ngo-reg') ? { registration_number: box.querySelector('#pr-ngo-reg').value.trim() } : {}),
        ...(box.querySelector('#pr-ngo-area') ? { service_area: box.querySelector('#pr-ngo-area').value.trim() } : {})
      };
      const data = await apiFetch('/api/auth/profile', { method: 'PATCH', body: payload });
      state.user = data.user;
      closeDialog();
      toast('Profile updated.');
      if (onUpdated) onUpdated(data.user);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
      btn.disabled = false;
    }
  };
}

export async function openNotificationsModal(onUpdated) {
  const box = openDialog(`
    <div class="row" style="margin-bottom:12px">
      <h3 id="dlg-title">Notifications</h3>
      <div class="btns" style="margin-top:0">
        <button type="button" class="btn sm" id="n-read-all">Mark all read</button>
        <button type="button" class="btn sm" id="n-close">Close</button>
      </div>
    </div>
    <div id="n-list"><p class="meta">Loading notifications…</p></div>
  `);
  box.querySelector('#n-close').onclick = closeDialog;

  async function load() {
    const data = await apiFetch('/api/notifications');
    state.unreadNotifications = data.unread_count;
    if (onUpdated) onUpdated();
    const listEl = box.querySelector('#n-list');
    if (!data.notifications.length) {
      listEl.innerHTML = '<p class="meta">No notifications yet. Urgency alerts and order updates appear here.</p>';
      return;
    }
    listEl.innerHTML = data.notifications.map((n) => `
      <div class="card" style="margin-bottom:10px;padding:12px;border-left:4px solid ${n.is_read ? 'var(--line)' : 'var(--orange)'}">
        <div class="row">
          <strong>${esc(n.title)}</strong>
          <span class="meta">${new Date(n.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        </div>
        <p class="meta" style="margin-top:4px">${esc(n.message)}</p>
      </div>
    `).join('');
  }

  box.querySelector('#n-read-all').onclick = async () => {
    await apiFetch('/api/notifications/read', { method: 'POST' });
    await load();
    toast('All notifications marked read.');
  };

  await load();
}

export function openReportModal(prefill = {}) {
  if (!state.user) {
    openAuthModal('login');
    return;
  }
  const box = openDialog(`
    <div class="row" style="margin-bottom:12px">
      <h3 id="dlg-title">Report an Issue</h3>
      <button type="button" class="btn sm" id="rep-close">Close</button>
    </div>
    <p class="meta">Reports are reviewed directly by BiteBridge Administrators.</p>
    <form id="rep-form">
      <label for="rep-cat">Issue Category</label>
      <select id="rep-cat">
        <option value="Food Quality / Handling">Food Quality / Handling</option>
        <option value="Pickup / Timing Issue">Pickup / Timing Issue</option>
        <option value="Incorrect Listing Details">Incorrect Listing Details</option>
        <option value="Safety or Misconduct">Safety or Misconduct</option>
        <option value="Technical / Other">Technical / Other</option>
      </select>
      <label for="rep-desc">Description</label>
      <textarea id="rep-desc" rows="3" required minlength="8" placeholder="Describe what happened so admins can investigate"></textarea>
      <p id="rep-err" class="alert-box bad hidden"></p>
      <div class="btns"><button type="submit" class="btn p" id="rep-sub">Submit Report</button></div>
    </form>
  `);
  box.querySelector('#rep-close').onclick = closeDialog;
  box.querySelector('#rep-form').onsubmit = async (e) => {
    e.preventDefault();
    const errEl = box.querySelector('#rep-err');
    errEl.classList.add('hidden');
    const btn = box.querySelector('#rep-sub');
    btn.disabled = true;
    try {
      await apiFetch('/api/reports', {
        method: 'POST',
        body: {
          category: box.querySelector('#rep-cat').value,
          description: box.querySelector('#rep-desc').value.trim(),
          listing_id: prefill.listing_id || null,
          reservation_id: prefill.reservation_id || null
        }
      });
      closeDialog();
      toast('Issue reported. An administrator will review it.');
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  };
}
