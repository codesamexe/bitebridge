import { apiFetch, closeDialog, esc, openDialog, state, toast } from '../api.js';
import { openAuthModal, openNotificationsModal, openProfileModal, openReportModal } from './authModal.js';

const ICONS = {
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
  utensils: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/></svg>',
  heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>',
  compass: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>',
  help: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>',
  dashboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/></svg>',
  bag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>',
  history: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/></svg>',
  bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>',
  settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>',
  logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/></svg>',
  login: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" x2="3" y1="12" y2="12"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" x2="19" y1="8" y2="14"/><line x1="22" x2="16" y1="11" y2="11"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="width:15px;height:15px;opacity:0.55"><path d="m9 18 6-6-6-6"/></svg>'
};

function getInitials(name) {
  const parts = String(name || 'U').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return parts[0].slice(0, 2).toUpperCase();
}

function formatRoleLabel(user) {
  if (!user) return 'Guest';
  if (user.role === 'consumer') return 'Food Consumer';
  if (user.role === 'provider') return 'Food Provider';
  if (user.role === 'ngo') return user.is_verified ? 'Verified NGO' : 'NGO (Pending Verification)';
  if (user.role === 'admin') return 'Administrator';
  return user.role;
}

function openHelpDialog() {
  const box = openDialog(`
    <div class="row" style="margin-bottom:10px">
      <h3 id="dlg-title">Contact &amp; Help</h3>
      <button type="button" class="btn sm" id="hlp-close">Close</button>
    </div>
    <p class="meta">Need help with an order, NGO verification, or a food listing on BiteBridge?</p>
    <div class="card" style="margin-top:12px;padding:14px">
      <strong>Support Channels</strong>
      <p class="meta" style="margin-top:6px">
        • Signed-in users can submit an issue directly to BiteBridge Administrators.<br>
        • Food safety &amp; pickup questions: contact the listing provider listed on your order card.<br>
        • NGO verification: register with your NGO registration number and an Admin will verify your organization.
      </p>
    </div>
    <div class="btns" style="margin-top:14px">
      ${state.user ? '<button type="button" class="btn p sm" id="hlp-report">Submit Issue Report</button>' : '<button type="button" class="btn p sm" id="hlp-login">Sign In to Report an Issue</button>'}
    </div>
  `);
  box.querySelector('#hlp-close').onclick = closeDialog;
  const repBtn = box.querySelector('#hlp-report');
  if (repBtn) repBtn.onclick = () => openReportModal();
  const logBtn = box.querySelector('#hlp-login');
  if (logBtn) logBtn.onclick = () => openAuthModal('login');
}

function openSettingsDialog(onAuthChanged) {
  const currentTheme = document.documentElement.getAttribute('data-theme') || 'auto';
  const box = openDialog(`
    <div class="row" style="margin-bottom:10px">
      <h3 id="dlg-title">Account Settings</h3>
      <button type="button" class="btn sm" id="set-close">Close</button>
    </div>
    <label for="set-theme">Color Theme</label>
    <select id="set-theme">
      <option value="auto" ${currentTheme === 'auto' ? 'selected' : ''}>System Default</option>
      <option value="light" ${currentTheme === 'light' ? 'selected' : ''}>Light Mode</option>
      <option value="dark" ${currentTheme === 'dark' ? 'selected' : ''}>Dark Mode</option>
    </select>
    <div class="btns" style="margin-top:16px">
      <button type="button" class="btn p sm" id="set-profile">Edit Profile &amp; Address</button>
      <button type="button" class="btn sm" id="set-reset">Reset Password</button>
    </div>
  `);
  box.querySelector('#set-close').onclick = closeDialog;
  box.querySelector('#set-theme').onchange = (e) => {
    const val = e.target.value;
    if (val === 'auto') {
      document.documentElement.removeAttribute('data-theme');
      localStorage.removeItem('bb_theme');
    } else {
      document.documentElement.setAttribute('data-theme', val);
      localStorage.setItem('bb_theme', val);
    }
    toast('Theme preference updated.');
  };
  box.querySelector('#set-profile').onclick = () => openProfileModal(onAuthChanged);
  box.querySelector('#set-reset').onclick = () => openAuthModal('reset', onAuthChanged);
}

export function initAccountDrawer({ navigateTo, onAuthChanged, onRefreshNotifications }) {
  const toggleBtn = document.getElementById('menu-toggle');
  const drawer = document.getElementById('account-drawer');
  const backdrop = document.getElementById('account-backdrop');
  const content = document.getElementById('account-drawer-content');
  if (!toggleBtn || !drawer || !backdrop || !content) return { render: () => {}, close: () => {} };

  let isOpen = false;

  async function selectProviderTab(tabName) {
    await navigateTo('dashboard');
    setTimeout(() => {
      const tabBtn = document.querySelector(`[data-ptab="${tabName}"]`);
      if (tabBtn) tabBtn.click();
    }, 60);
  }

  async function scrollToSectionInView(view, selector) {
    await navigateTo(view);
    setTimeout(() => {
      const target = document.querySelector(selector);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  }

  function menuButton(id, iconKey, label, rightBadge = '', extraClass = '') {
    return `
      <button type="button" class="drawer-item ${extraClass}" data-drawer-action="${esc(id)}">
        <span class="drawer-item-left">
          ${ICONS[iconKey] || ''}
          <span>${esc(label)}</span>
        </span>
        ${rightBadge || ICONS.chevron}
      </button>
    `;
  }

  function renderDrawerContent(loading = false, loadError = '') {
    const u = state.user;

    if (loading) {
      content.innerHTML = `
        <div class="drawer-header">
          <button type="button" class="drawer-close-btn" id="drawer-close-btn" aria-label="Close menu">${ICONS.close}</button>
          <h3 id="drawer-heading">Account Menu</h3>
          <p style="font-size:0.86rem;opacity:0.85;margin-top:4px">Checking authenticated session…</p>
        </div>
        <div class="drawer-body"><p class="meta">Loading account details…</p></div>
      `;
      content.querySelector('#drawer-close-btn').onclick = closeDrawer;
      return;
    }

    if (!u) {
      content.innerHTML = `
        <div class="drawer-header">
          <button type="button" class="drawer-close-btn" id="drawer-close-btn" aria-label="Close menu">${ICONS.close}</button>
          <h3 id="drawer-heading" style="font-size:1.35rem;padding-right:36px">Welcome to BiteBridge</h3>
          <p style="font-size:0.88rem;opacity:0.88;margin-top:6px">Join us in rescuing food and making affordable meals accessible.</p>
          <div class="btns" style="margin-top:12px;gap:8px">
            <button type="button" class="btn p sm" id="dr-login-btn" style="flex:1;padding:6px 10px;font-size:0.8rem">${ICONS.login} Login</button>
            <button type="button" class="btn sm" id="dr-signup-btn" style="flex:1;padding:6px 10px;font-size:0.8rem;color:#F7F7F0;border-color:rgba(247,247,240,0.45)">${ICONS.plus} Sign Up</button>
          </div>
        </div>
        <div class="drawer-body">
          ${loadError ? `<p class="alert-box bad">${esc(loadError)}</p>` : ''}
          <div class="drawer-section-label">Explore Platform</div>
          <nav class="drawer-nav" aria-label="Guest menu links">
            ${menuButton('explore', 'utensils', 'Explore Meals')}
            ${menuButton('donate', 'heart', 'Donate Food')}
            ${menuButton('how', 'compass', 'How It Works')}
            ${menuButton('about', 'info', 'About BiteBridge')}
            ${menuButton('help', 'help', 'Contact / Help')}
          </nav>
        </div>
      `;

      content.querySelector('#drawer-close-btn').onclick = closeDrawer;
      content.querySelector('#dr-login-btn').onclick = () => {
        closeDrawer();
        openAuthModal('login', onAuthChanged);
      };
      content.querySelector('#dr-signup-btn').onclick = () => {
        closeDrawer();
        openAuthModal('register', onAuthChanged);
      };
      bindActions({});
      return;
    }

    const joinedDate = u.created_at
      ? new Date(u.created_at).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' })
      : '—';
    const unreadBadge = state.unreadNotifications > 0
      ? `<span class="badge-count">${state.unreadNotifications}</span>`
      : ICONS.chevron;

    let roleNavHtml = '';
    if (u.role === 'consumer') {
      roleNavHtml = `
        ${menuButton('profile', 'user', 'My Profile')}
        ${menuButton('dashboard', 'bag', 'My Reservations')}
        ${menuButton('c-history', 'history', 'Order / Collection History')}
        ${menuButton('explore', 'utensils', 'Explore Surplus Meals')}
        ${menuButton('notifications', 'bell', 'Notifications', unreadBadge)}
        ${menuButton('settings', 'settings', 'Settings')}
      `;
    } else if (u.role === 'provider') {
      roleNavHtml = `
        ${menuButton('profile', 'user', 'My Profile')}
        ${menuButton('dashboard', 'dashboard', 'Provider Dashboard')}
        ${menuButton('p-listings', 'utensils', 'My Food Listings')}
        ${menuButton('p-reservations', 'bag', 'Reservations Received')}
        ${menuButton('p-donations', 'heart', 'NGO Donations')}
        ${menuButton('notifications', 'bell', 'Notifications', unreadBadge)}
        ${menuButton('settings', 'settings', 'Settings')}
      `;
    } else if (u.role === 'ngo') {
      roleNavHtml = `
        ${menuButton('profile', 'user', 'My Profile')}
        ${menuButton('dashboard', 'dashboard', 'NGO Dashboard')}
        ${menuButton('explore', 'utensils', 'Available Food')}
        ${menuButton('ngo-history', 'history', 'Distribution History')}
        ${menuButton('notifications', 'bell', 'Notifications', unreadBadge)}
        ${menuButton('settings', 'settings', 'Settings')}
      `;
    } else {
      roleNavHtml = `
        ${menuButton('profile', 'user', 'My Profile')}
        ${menuButton('dashboard', 'dashboard', 'Admin Dashboard')}
        ${menuButton('agents', 'compass', 'AI Agents')}
        ${menuButton('impact', 'history', 'Impact Dashboard')}
        ${menuButton('notifications', 'bell', 'Notifications', unreadBadge)}
        ${menuButton('settings', 'settings', 'Settings')}
      `;
    }

    content.innerHTML = `
      <div class="drawer-header">
        <button type="button" class="drawer-close-btn" id="drawer-close-btn" aria-label="Close menu">${ICONS.close}</button>
        <div class="drawer-profile-row">
          <div class="drawer-avatar" aria-hidden="true">${esc(getInitials(u.name))}</div>
          <div style="min-width:0">
            <h3 id="drawer-heading" style="font-size:1.12rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(u.name)}</h3>
            <div style="font-size:0.82rem;opacity:0.86;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(u.email)}</div>
            <span class="drawer-role-pill">${esc(formatRoleLabel(u))}</span>
          </div>
        </div>
      </div>

      <div class="drawer-body">
        ${loadError ? `<p class="alert-box bad">${esc(loadError)}</p>` : ''}
        <div class="drawer-section-label">Account Information</div>
        <div class="drawer-info-card">
          <div class="drawer-info-row"><span>Full Name</span><strong>${esc(u.name)}</strong></div>
          <div class="drawer-info-row"><span>Email</span><strong>${esc(u.email)}</strong></div>
          ${u.phone ? `<div class="drawer-info-row"><span>Phone</span><strong>${esc(u.phone)}</strong></div>` : ''}
          <div class="drawer-info-row"><span>Role</span><strong>${esc(formatRoleLabel(u))}</strong></div>
          ${u.organization_name ? `<div class="drawer-info-row"><span>Organization</span><strong>${esc(u.organization_name)}</strong></div>` : ''}
          <div class="drawer-info-row"><span>Registered</span><strong>${esc(joinedDate)}</strong></div>
        </div>

        <div class="drawer-section-label">Account Navigation</div>
        <nav class="drawer-nav" aria-label="Account actions">
          ${roleNavHtml}
          <div class="drawer-divider"></div>
          ${menuButton('help', 'help', 'Contact / Help')}
          ${menuButton('logout', 'logout', 'Logout', '', 'danger')}
        </nav>
      </div>
    `;

    content.querySelector('#drawer-close-btn').onclick = closeDrawer;
    bindActions(u);
  }

  function bindActions(u) {
    content.querySelectorAll('[data-drawer-action]').forEach((btn) => {
      btn.onclick = async () => {
        const act = btn.dataset.drawerAction;
        closeDrawer();
        if (act === 'explore') await navigateTo('explore');
        else if (act === 'donate') {
          if (!u) openAuthModal('register', () => navigateTo('dashboard'));
          else await navigateTo('dashboard');
        } else if (act === 'how') await scrollToSectionInView('home', '.hp-journey');
        else if (act === 'about') await navigateTo('impact');
        else if (act === 'help') openHelpDialog();
        else if (act === 'profile') openProfileModal(onAuthChanged);
        else if (act === 'dashboard') await navigateTo('dashboard');
        else if (act === 'c-history') await scrollToSectionInView('dashboard', 'table');
        else if (act === 'p-listings') await selectProviderTab('listings');
        else if (act === 'p-reservations') await selectProviderTab('reservations');
        else if (act === 'p-donations') await selectProviderTab('donations');
        else if (act === 'ngo-history') await scrollToSectionInView('dashboard', 'table');
        else if (act === 'agents') await navigateTo('agents');
        else if (act === 'impact') await navigateTo('impact');
        else if (act === 'notifications') await openNotificationsModal(onRefreshNotifications);
        else if (act === 'settings') openSettingsDialog(onAuthChanged);
        else if (act === 'logout') {
          try {
            await apiFetch('/api/auth/logout', { method: 'POST' });
            state.user = null;
            toast('Signed out.');
            onAuthChanged();
          } catch (err) {
            toast(err.message || 'Logout failed.', true);
          }
        }
      };
    });
  }

  async function openDrawer() {
    if (isOpen) return;
    isOpen = true;
    toggleBtn.classList.add('is-open');
    toggleBtn.setAttribute('aria-expanded', 'true');
    toggleBtn.setAttribute('aria-label', 'Close account menu');
    drawer.classList.add('is-open');
    drawer.setAttribute('aria-hidden', 'false');
    backdrop.classList.remove('hidden');
    requestAnimationFrame(() => backdrop.classList.add('is-visible'));
    document.body.classList.add('drawer-open');

    // Render immediately with current verified session state (0ms), then silently revalidate with backend
    const prevSnapshot = JSON.stringify(state.user ? { id: state.user.id, role: state.user.role, v: state.user.is_verified, n: state.user.name } : null);
    renderDrawerContent(false);
    const closeBtn = content.querySelector('#drawer-close-btn');
    if (closeBtn) closeBtn.focus();

    apiFetch('/api/auth/me')
      .then((me) => {
        const nextUser = me.user || null;
        const nextSnapshot = JSON.stringify(nextUser ? { id: nextUser.id, role: nextUser.role, v: nextUser.is_verified, n: nextUser.name } : null);
        state.user = nextUser;
        if (isOpen && nextSnapshot !== prevSnapshot) {
          renderDrawerContent(false);
        }
      })
      .catch(() => {
        // Keep current rendered drawer state if background check fails
      });
  }

  function closeDrawer() {
    if (!isOpen) return;
    isOpen = false;
    toggleBtn.classList.remove('is-open');
    toggleBtn.setAttribute('aria-expanded', 'false');
    toggleBtn.setAttribute('aria-label', 'Open account menu');
    drawer.classList.remove('is-open');
    drawer.setAttribute('aria-hidden', 'true');
    backdrop.classList.remove('is-visible');
    setTimeout(() => {
      if (!isOpen) backdrop.classList.add('hidden');
    }, 160);
    document.body.classList.remove('drawer-open');
    toggleBtn.focus();
  }

  toggleBtn.onclick = () => {
    if (isOpen) closeDrawer();
    else openDrawer();
  };
  backdrop.onclick = closeDrawer;
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen) {
      e.preventDefault();
      closeDrawer();
    }
  });

  renderDrawerContent(false);

  return {
    render: () => {
      if (isOpen) renderDrawerContent(false);
    },
    close: closeDrawer
  };
}
