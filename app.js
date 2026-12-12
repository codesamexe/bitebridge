import { apiFetch, esc, state, toast, urgencyBadgeClass } from './api.js';
import { openAuthModal, openNotificationsModal, openProfileModal, openReportModal } from './views/authModal.js';
import { initAccountDrawer } from './views/accountDrawer.js';
import { initExploreView, loadExploreListings, openMealDetailModal } from './views/explore.js';
import { renderConsumerDashboard } from './views/consumer.js';
import { renderProviderDashboard } from './views/provider.js';
import { renderNgoDashboard } from './views/ngo.js';
import { renderAdminDashboard } from './views/admin.js';
import { renderAgentsView } from './views/agents.js';
import { renderImpactView } from './views/impact.js';

const VIEWS = ['home', 'explore', 'dashboard', 'agents', 'impact'];

function initThemeToggle() {
  const saved = localStorage.getItem('bb_theme');
  if (saved === 'dark' || saved === 'light') {
    document.documentElement.setAttribute('data-theme', saved);
  }
  document.getElementById('theme-toggle').onclick = () => {
    const current = document.documentElement.getAttribute('data-theme');
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('bb_theme', next);
  };
}

function initHeroDemoWidget() {
  const pk = document.getElementById('demo-pk');
  const dl = document.getElementById('demo-dl');
  const dist = document.getElementById('demo-dist');
  const km = document.getElementById('demo-km');
  const kmv = document.getElementById('demo-kmv');
  const tot = document.getElementById('demo-tot');
  const cd = document.getElementById('demo-cd');
  if (!pk) return;

  let mode = 'pk';
  const update = () => {
    const price = 30 + (mode === 'dl' ? 10 * Number(km.value) : 0);
    tot.textContent = `₹${price}`;
    kmv.textContent = `${km.value} km`;
    dist.hidden = mode !== 'dl';
    pk.setAttribute('aria-pressed', String(mode === 'pk'));
    dl.setAttribute('aria-pressed', String(mode === 'dl'));
  };
  pk.onclick = () => { mode = 'pk'; update(); };
  dl.onclick = () => { mode = 'dl'; update(); };
  km.oninput = update;
  update();

  const end = Date.now() + 2 * 3600 * 1000;
  setInterval(() => {
    const sec = Math.max(0, Math.floor((end - Date.now()) / 1000));
    cd.textContent = `${Math.floor(sec / 3600)}h ${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}m`;
  }, 1000);
}

async function refreshNotificationBadge() {
  const btn = document.getElementById('notif-btn');
  const badge = document.getElementById('notif-badge');
  const repBtn = document.getElementById('report-btn');
  if (!state.user) {
    btn.classList.add('hidden');
    repBtn.classList.add('hidden');
    return;
  }
  btn.classList.remove('hidden');
  repBtn.classList.remove('hidden');
  try {
    const data = await apiFetch('/api/notifications');
    state.unreadNotifications = data.unread_count || 0;
    badge.textContent = String(state.unreadNotifications);
    badge.classList.toggle('hidden', state.unreadNotifications === 0);
  } catch {
    // Ignore transient notification count fetch issues
  }
}

function renderAuthHeader() {
  const container = document.getElementById('auth-controls');
  const dashLink = document.getElementById('nav-dashboard-link');

  if (!state.user) {
    dashLink.textContent = 'Dashboard';
    container.innerHTML = '';
    return;
  }

  const roleLabels = {
    provider: 'Provider Dashboard',
    consumer: 'My Reservations',
    ngo: 'NGO Dashboard',
    admin: 'Admin Dashboard'
  };
  dashLink.textContent = roleLabels[state.user.role] || 'Dashboard';

  container.innerHTML = `<span class="badge status">${esc(state.user.name)} (${esc(state.user.role)})</span>`;
}

let accountDrawerApi = null;

function handleAuthChanged() {
  renderAuthHeader();
  refreshNotificationBadge();
  if (accountDrawerApi) accountDrawerApi.render();
  if (state.currentView === 'dashboard') {
    renderDashboardByRole();
  } else if (state.currentView === 'explore') {
    loadExploreListings();
  }
}

async function renderDashboardByRole() {
  const root = document.getElementById('dashboard-root');
  if (!state.user) {
    root.innerHTML = `
      <div class="card">
        <h2>Role Dashboard</h2>
        <p class="lead">Sign in or register as a Food Provider, Consumer, NGO, or Administrator to access your role workspace.</p>
        <div class="btns">
          <button type="button" class="btn p" id="dash-signin">Sign In</button>
          <button type="button" class="btn" id="dash-register">Register New Account</button>
        </div>
      </div>
    `;
    root.querySelector('#dash-signin').onclick = () => openAuthModal('login', handleAuthChanged);
    root.querySelector('#dash-register').onclick = () => openAuthModal('register', handleAuthChanged);
    return;
  }

  if (state.user.role === 'provider') await renderProviderDashboard(root);
  else if (state.user.role === 'consumer') await renderConsumerDashboard(root);
  else if (state.user.role === 'ngo') await renderNgoDashboard(root);
  else if (state.user.role === 'admin') await renderAdminDashboard(root);
}

export async function navigateTo(view) {
  const target = VIEWS.includes(view) ? view : 'home';
  state.currentView = target;
  window.location.hash = target;

  for (const v of VIEWS) {
    document.getElementById(`view-${v}`).classList.toggle('hidden', v !== target);
  }
  document.querySelectorAll('[data-nav]').forEach((a) => {
    a.classList.toggle('active', a.dataset.nav === target);
  });

  if (target === 'explore') await loadExploreListings();
  else if (target === 'dashboard') await renderDashboardByRole();
  else if (target === 'agents') await renderAgentsView(document.getElementById('agents-root'));
  else if (target === 'impact') await renderImpactView(document.getElementById('impact-root'));
}

async function bootstrap() {
  initThemeToggle();
  initHeroDemoWidget();
  initExploreView();
  initHomepageEnhancements();
  initMovableFoodPopup();

  document.querySelectorAll('[data-nav]').forEach((a) => {
    a.onclick = (e) => {
      e.preventDefault();
      navigateTo(a.dataset.nav);
    };
  });
  document.querySelectorAll('[data-go-view]').forEach((b) => {
    b.onclick = () => navigateTo(b.dataset.goView);
  });

  document.getElementById('hero-role-cta').onclick = () => {
    if (!state.user) openAuthModal('register', () => { handleAuthChanged(); navigateTo('dashboard'); });
    else navigateTo('dashboard');
  };
  document.getElementById('fc-provider-btn').onclick = () => {
    if (!state.user) openAuthModal('login', () => { handleAuthChanged(); navigateTo('dashboard'); });
    else navigateTo('dashboard');
  };
  document.getElementById('notif-btn').onclick = () => openNotificationsModal(refreshNotificationBadge);
  document.getElementById('report-btn').onclick = () => openReportModal();
  window.addEventListener('bb:navigate', (e) => navigateTo(e.detail));

  const initialHash = window.location.hash.replace('#', '');
  const initialView = VIEWS.includes(initialHash) ? initialHash : 'home';

  accountDrawerApi = initAccountDrawer({
    navigateTo,
    onAuthChanged: handleAuthChanged,
    onRefreshNotifications: refreshNotificationBadge
  });

  // Load auth state and initial view concurrently for faster startup
  const authPromise = apiFetch('/api/auth/me')
    .then((me) => { state.user = me.user || null; })
    .catch(() => { state.user = null; })
    .finally(() => {
      renderAuthHeader();
      refreshNotificationBadge();
      if (accountDrawerApi) accountDrawerApi.render();
      if (state.currentView === 'dashboard') renderDashboardByRole();
    });

  if (initialView !== 'dashboard') {
    await Promise.all([navigateTo(initialView), authPromise]);
  } else {
    await authPromise;
    await navigateTo('dashboard');
  }
}

function initMovableFoodPopup() {
  const popup = document.getElementById('food-popup');
  const handle = document.getElementById('food-popup-handle');
  const body = document.getElementById('food-popup-body');
  const reopen = document.getElementById('food-popup-reopen');
  const prevBtn = document.getElementById('food-popup-prev');
  const nextBtn = document.getElementById('food-popup-next');
  const closeBtn = document.getElementById('food-popup-close');
  if (!popup || !handle || !body) return;

  let items = [];
  let index = 0;
  let paused = false;

  const foodEmoji = (cat) => (cat === 'Non-Veg' ? '🍗' : cat === 'Bakery' ? '🥐' : cat === 'Vegan' ? '🥗' : '🍛');

  function renderSlide() {
    if (!items.length) {
      popup.classList.add('hidden');
      return;
    }
    const item = items[index % items.length];
    body.innerHTML = `
      <div class="food-popup-top">
        <div class="food-popup-emoji" aria-hidden="true">${foodEmoji(item.category)}</div>
        <div style="min-width:0;flex:1">
          <div class="tag-row" style="margin-bottom:3px">
            <span class="badge ${urgencyBadgeClass(item.urgency.level)}">${esc(item.urgency.level)} · ${esc(item.urgency.time_label)}</span>
          </div>
          <strong style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(item.title)}</strong>
          <div class="meta">₹${item.price_per_serving}/serving · ${item.available_servings} left</div>
        </div>
      </div>
      <div class="meta" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(item.provider_org)} · ${esc(item.pickup_address)}</div>
      <div class="btns" style="margin-top:2px">
        <button type="button" class="btn p sm" style="flex:1" id="fp-view-btn">View &amp; Reserve</button>
      </div>
    `;
    body.querySelector('#fp-view-btn').onclick = () => openMealDetailModal(item.id);
  }

  async function loadPopupMeals() {
    try {
      const data = await apiFetch('/api/listings?type=sell&availableOnly=true&sort=urgent');
      items = (data.listings || []).slice(0, 6);
      if (items.length) {
        const isSmallViewport = window.innerWidth <= 900;
        if (isSmallViewport && popup.dataset.userOpened !== 'true') {
          popup.classList.add('hidden');
          reopen.classList.remove('hidden');
        } else if (reopen.classList.contains('hidden')) {
          popup.classList.remove('hidden');
        }
      }
      renderSlide();
    } catch {
      // Keep hidden if API unavailable
    }
  }

  prevBtn.onclick = (e) => {
    e.stopPropagation();
    if (!items.length) return;
    index = (index - 1 + items.length) % items.length;
    renderSlide();
  };
  nextBtn.onclick = (e) => {
    e.stopPropagation();
    if (!items.length) return;
    index = (index + 1) % items.length;
    renderSlide();
  };
  closeBtn.onclick = (e) => {
    e.stopPropagation();
    popup.dataset.userOpened = 'false';
    popup.classList.add('hidden');
    reopen.classList.remove('hidden');
  };
  reopen.onclick = () => {
    popup.dataset.userOpened = 'true';
    reopen.classList.add('hidden');
    popup.classList.remove('hidden');
    // Re-trigger pop-up spring animation
    popup.style.animation = 'none';
    void popup.offsetWidth;
    popup.style.animation = '';
  };

  popup.addEventListener('mouseenter', () => { paused = true; });
  popup.addEventListener('mouseleave', () => { paused = false; });

  setInterval(() => {
    if (!paused && items.length > 1 && !popup.classList.contains('hidden')) {
      index = (index + 1) % items.length;
      renderSlide();
    }
  }, 7000);

  // Pointer drag logic (mouse + touch) constrained within viewport
  let dragState = null;
  handle.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    const rect = popup.getBoundingClientRect();
    dragState = {
      startX: e.clientX,
      startY: e.clientY,
      origLeft: rect.left,
      origTop: rect.top,
      w: rect.width,
      h: rect.height
    };
    popup.classList.add('dragging');
    popup.style.right = 'auto';
    popup.style.bottom = 'auto';
    popup.style.left = `${rect.left}px`;
    popup.style.top = `${rect.top}px`;
    handle.setPointerCapture(e.pointerId);
  });

  handle.addEventListener('pointermove', (e) => {
    if (!dragState) return;
    const maxLeft = Math.max(8, window.innerWidth - dragState.w - 8);
    const maxTop = Math.max(8, window.innerHeight - dragState.h - 8);
    const nextLeft = Math.min(maxLeft, Math.max(8, dragState.origLeft + (e.clientX - dragState.startX)));
    const nextTop = Math.min(maxTop, Math.max(8, dragState.origTop + (e.clientY - dragState.startY)));
    popup.style.left = `${nextLeft}px`;
    popup.style.top = `${nextTop}px`;
  });

  const endDrag = () => {
    if (!dragState) return;
    dragState = null;
    popup.classList.remove('dragging');
  };
  handle.addEventListener('pointerup', endDrag);
  handle.addEventListener('pointercancel', endDrag);

  loadPopupMeals();
  setInterval(loadPopupMeals, 60000);
}

function initHomepageEnhancements() {
  const home = document.getElementById('view-home');
  if (!home) return;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Scroll-reveal sections
  const reveals = home.querySelectorAll('.hp-reveal');
  if (reducedMotion || !('IntersectionObserver' in window)) {
    reveals.forEach((el) => el.classList.add('is-visible'));
  } else {
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            io.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.1 }
    );
    reveals.forEach((el) => io.observe(el));
  }

  // Subtle hero stage pointer parallax
  const stage = document.getElementById('hp-hero-stage');
  if (stage && !reducedMotion) {
    const layers = stage.querySelectorAll('[data-parallax]');
    stage.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      const r = stage.getBoundingClientRect();
      const nx = (e.clientX - r.left) / r.width - 0.5;
      const ny = (e.clientY - r.top) / r.height - 0.5;
      layers.forEach((el) => {
        const depth = Number(el.dataset.parallax) || 10;
        el.style.transform = `translate3d(${(nx * depth).toFixed(1)}px, ${(ny * depth).toFixed(1)}px, 0)`;
      });
    });
    stage.addEventListener('pointerleave', () => {
      layers.forEach((el) => {
        el.style.transform = '';
      });
    });
  }

  // Interactive How It Works step cards
  const stepCards = home.querySelectorAll('[data-hp-step]');
  stepCards.forEach((card) => {
    const activate = () => {
      stepCards.forEach((c) => c.classList.remove('is-active'));
      card.classList.add('is-active');
    };
    card.addEventListener('mouseenter', activate);
    card.addEventListener('click', activate);
  });

  // Real-data hydration for homepage stats and agent statuses (zero fabricated metrics)
  function animateValue(el, target) {
    if (!el) return;
    if (reducedMotion || target <= 0) {
      el.textContent = String(target);
      return;
    }
    const start = performance.now();
    const duration = 650;
    const tick = (now) => {
      const p = Math.min(1, (now - start) / duration);
      el.textContent = String(Math.round(target * (1 - (1 - p) * (1 - p))));
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  Promise.all([apiFetch('/api/ai/overview'), apiFetch('/api/ai/impact')])
    .then(([ov, imp]) => {
      const v = imp?.verified_impact || {};
      animateValue(document.getElementById('hp-stat-meals'), Number(v.verified_meals_rescued || 0));
      animateValue(document.getElementById('hp-stat-listings'), Number(ov?.active_listings || 0));
      const partners = Number(v.participating_providers || 0) + Number(v.participating_ngos || 0);
      animateValue(document.getElementById('hp-stat-partners'), partners);

      for (const ag of ov?.agents || []) {
        const badge = home.querySelector(`[data-hp-agent="${ag.id}"]`);
        if (badge) badge.textContent = ag.status || 'Active';
      }
    })
    .catch(() => {
      // Leave fallback dashes cleanly if backend unavailable
    });
}

bootstrap();
