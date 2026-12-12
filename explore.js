import {
  apiFetch,
  closeDialog,
  esc,
  fmtTime,
  openDialog,
  renderQrSvg,
  requestBrowserLocation,
  state,
  toast,
  urgencyBadgeClass
} from '../api.js';
import { openAuthModal, openReportModal } from './authModal.js';

let currentListings = [];

export async function loadExploreListings() {
  const grid = document.getElementById('explore-grid');
  if (!grid) return;
  grid.innerHTML = '<p class="lead">Loading live surplus listings…</p>';

  const params = new URLSearchParams();
  const q = document.getElementById('f-q').value.trim();
  const cat = document.getElementById('f-cat').value;
  const maxPrice = document.getElementById('f-price').value;
  const maxKm = document.getElementById('f-km').value;
  const urg = document.getElementById('f-urg').value;
  const sort = document.getElementById('f-sort').value;
  const avail = document.getElementById('f-avail').checked;

  params.set('type', 'sell');
  if (q) params.set('q', q);
  if (cat) params.set('category', cat);
  if (maxPrice !== '') params.set('maxPrice', maxPrice);
  if (maxKm) params.set('maxKm', maxKm);
  if (urg) params.set('urgency', urg);
  params.set('sort', sort);
  params.set('availableOnly', String(avail));

  const coords = state.location || (state.user?.lat != null ? { lat: state.user.lat, lng: state.user.lng } : null);
  if (coords) {
    params.set('lat', coords.lat);
    params.set('lng', coords.lng);
    document.getElementById('exp-loc-status').textContent =
      `Location active (${coords.lat.toFixed(3)}, ${coords.lng.toFixed(3)})`;
  }

  try {
    const data = await apiFetch(`/api/listings?${params.toString()}`);
    currentListings = data.listings || [];
    renderExploreGrid();
  } catch (err) {
    grid.innerHTML = `<p class="alert-box bad">${esc(err.message)}</p>`;
  }
}

function renderExploreGrid() {
  const grid = document.getElementById('explore-grid');
  if (!currentListings.length) {
    grid.innerHTML = '<div class="card" style="grid-column:1/-1"><p class="lead">No surplus meals match these filters right now. Try adjusting your filters or check back soon.</p></div>';
    return;
  }

  grid.innerHTML = currentListings.map((m) => {
    const matchInfo = state.smartMatches[m.id];
    const isExpired = m.urgency.level === 'Expired';
    const isSoldOut = m.available_servings <= 0;
    const catCls = m.category === 'Non-Veg' ? 'nonveg' : 'veg';

    return `
      <article class="mc ${matchInfo ? 'matched' : ''}">
        <div class="ph">
          ${m.image_url ? `<img src="${esc(m.image_url)}" alt="${esc(m.title)}">` : `<span aria-hidden="true">${m.category === 'Non-Veg' ? '🍗' : m.category === 'Bakery' ? '🥐' : '🥗'}</span>`}
        </div>
        <div class="mb">
          <div class="tag-row">
            <span class="badge ${catCls}">${esc(m.category)}</span>
            <span class="badge ${urgencyBadgeClass(m.urgency.level)}">${esc(m.urgency.level)}${isExpired ? '' : ` · ${esc(m.urgency.time_label)}`}</span>
            ${m.is_demo ? '<span class="badge demo-b">Demo Data</span>' : ''}
          </div>
          <h3>${esc(m.title)}</h3>
          <p class="meta">${esc(m.description || 'No additional description provided.')}</p>
          <div class="meta"><strong>${esc(m.provider_org)}</strong> · ${m.distance_km != null ? `${m.distance_km.toFixed(1)} km away` : 'Distance unknown'}</div>
          <div class="row">
            <strong>₹${m.price_per_serving} / serving</strong>
            <span class="meta">${m.available_servings} of ${m.total_servings} left</span>
          </div>
          ${matchInfo ? `<div class="alert-box ok" style="margin-top:4px;padding:8px 10px"><strong>AI Match ${matchInfo.match_score}/100:</strong> ${esc(matchInfo.reasons.slice(0, 2).join(' · '))}</div>` : ''}
          <button type="button" class="btn p" data-open-meal="${m.id}" ${isExpired || isSoldOut ? '' : ''}>
            ${isExpired ? 'Expired (View Details)' : isSoldOut ? 'Sold Out (View Details)' : 'View & Reserve'}
          </button>
        </div>
      </article>
    `;
  }).join('');

  grid.querySelectorAll('[data-open-meal]').forEach((btn) => {
    btn.onclick = () => openMealDetailModal(Number(btn.dataset.openMeal));
  });
}

export async function runSmartMatch() {
  const panel = document.getElementById('smart-match-panel');
  panel.classList.remove('hidden');
  panel.innerHTML = '<p class="meta">Smart Food Matching Agent is analyzing distance, urgency, affordability, and dietary fit…</p>';

  const params = new URLSearchParams();
  const coords = state.location || (state.user?.lat != null ? { lat: state.user.lat, lng: state.user.lng } : null);
  if (coords) {
    params.set('lat', coords.lat);
    params.set('lng', coords.lng);
  }
  const cat = document.getElementById('f-cat').value;
  const maxPrice = document.getElementById('f-price').value;
  const maxKm = document.getElementById('f-km').value;
  if (cat) params.set('diet', cat);
  if (maxPrice !== '') params.set('maxPrice', maxPrice);
  if (maxKm) params.set('maxKm', maxKm);

  try {
    const data = await apiFetch(`/api/ai/match?${params.toString()}`);
    state.smartMatches = {};
    for (const rec of data.recommendations) {
      state.smartMatches[rec.listing_id] = rec;
    }

    if (!data.recommendations.length) {
      panel.innerHTML = `
        <div class="row"><h3>Smart Food Matching Agent</h3><button type="button" class="btn sm" id="close-match-panel">Hide</button></div>
        <p class="meta" style="margin-top:6px">No active listings matched your current filters. (${esc(data.algorithm)})</p>
      `;
    } else {
      panel.innerHTML = `
        <div class="row">
          <div>
            <h3>Smart Food Matching Agent — Top Recommendations</h3>
            <p class="meta">${esc(data.algorithm)}</p>
          </div>
          <button type="button" class="btn sm" id="close-match-panel">Hide</button>
        </div>
        <div class="grid g3" style="margin-top:12px">
          ${data.recommendations.slice(0, 3).map((r) => `
            <div class="card" style="padding:14px">
              <div class="row"><strong>${esc(r.title)}</strong><span class="badge status">${r.match_score}/100</span></div>
              <p class="meta" style="margin-top:4px">${esc(r.provider_org)} · ₹${r.price_per_serving} · ${r.available_servings} left</p>
              <ul style="margin:8px 0;padding-left:18px;font-size:0.84rem;color:var(--muted)">
                ${r.reasons.map((rs) => `<li>${esc(rs)}</li>`).join('')}
              </ul>
              <button type="button" class="btn p sm" data-rec-open="${r.listing_id}">Inspect Match</button>
            </div>
          `).join('')}
        </div>
      `;
      panel.querySelectorAll('[data-rec-open]').forEach((b) => {
        b.onclick = () => openMealDetailModal(Number(b.dataset.recOpen));
      });
    }
    panel.querySelector('#close-match-panel').onclick = () => panel.classList.add('hidden');
    renderExploreGrid();
  } catch (err) {
    panel.innerHTML = `<p class="alert-box bad">${esc(err.message)}</p>`;
  }
}

export function openNutriLifeModal(listing = null) {
  const box = openDialog(`
    <div class="row" style="margin-bottom:10px">
      <h3 id="dlg-title">NutriLife Agent — Food &amp; Nutrition Info</h3>
      <button type="button" class="btn sm" id="nl-close">Close</button>
    </div>
    ${listing ? `
      <div class="card" style="padding:12px;margin-bottom:12px">
        <strong>${esc(listing.title)} (${esc(listing.category)})</strong>
        <p class="meta" style="margin-top:4px"><strong>Ingredients:</strong> ${listing.nutrilife.has_verified_ingredients ? esc(listing.nutrilife.ingredients) : 'Not provided by provider'}</p>
        <p class="meta"><strong>Allergens:</strong> ${listing.nutrilife.potential_allergens !== null ? (listing.nutrilife.potential_allergens.length ? esc(listing.nutrilife.potential_allergens.join(', ')) : 'None detected in verified ingredients') : 'Cannot verify (missing ingredient data)'}</p>
        <p class="meta"><strong>Nutrition:</strong> ${listing.nutrilife.has_verified_nutrition ? `${listing.nutrilife.nutrition_info.calories_kcal ?? '—'} kcal, Protein ${listing.nutrilife.nutrition_info.protein_g ?? '—'}g, Carbs ${listing.nutrilife.nutrition_info.carbs_g ?? '—'}g, Fat ${listing.nutrilife.nutrition_info.fat_g ?? '—'}g` : 'Not verified/provided by provider'}</p>
      </div>
    ` : '<p class="meta">Ask general nutrition, dietary, or ingredient questions without sharing sensitive medical data.</p>'}
    <form id="nl-form">
      <label for="nl-q">Ask NutriLife a food or nutrition question</label>
      <input id="nl-q" required maxlength="300" placeholder="e.g., Does this contain dairy or gluten? What are good veg protein options?">
      <div class="btns"><button type="submit" class="btn p sm" id="nl-sub">Ask NutriLife</button></div>
    </form>
    <div id="nl-ans" class="alert-box ok hidden" style="margin-top:12px"></div>
    <p class="meta" style="margin-top:10px">NutriLife never fabricates unverified nutritional values or certifies food safety.</p>
  `);
  box.querySelector('#nl-close').onclick = closeDialog;
  box.querySelector('#nl-form').onsubmit = async (e) => {
    e.preventDefault();
    const ansBox = box.querySelector('#nl-ans');
    const btn = box.querySelector('#nl-sub');
    btn.disabled = true;
    try {
      const res = await apiFetch('/api/ai/nutrilife/ask', {
        method: 'POST',
        body: {
          listing_id: listing ? listing.id : null,
          question: box.querySelector('#nl-q').value.trim()
        }
      });
      ansBox.className = 'alert-box ok';
      ansBox.innerHTML = `<p>${esc(res.answer)}</p><p class="meta" style="margin-top:6px">${esc(res.disclaimer)}</p>`;
      ansBox.classList.remove('hidden');
    } catch (err) {
      ansBox.className = 'alert-box bad';
      ansBox.textContent = err.message;
      ansBox.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  };
}

export async function openMealDetailModal(listingId) {
  let listing;
  try {
    const data = await apiFetch(`/api/listings/${listingId}`);
    listing = data.listing;
  } catch (err) {
    toast(err.message, true);
    return;
  }

  const isExpired = listing.urgency.level === 'Expired';
  const canReserve = !isExpired && listing.available_servings > 0 && ['Available', 'Partially Reserved', 'Reserved', 'Confirmed'].includes(listing.status);
  const maxQty = Math.min(listing.available_servings, 5);
  const nl = listing.nutrilife;

  const box = openDialog(`
    <div class="row" style="margin-bottom:8px">
      <h3 id="dlg-title">${esc(listing.title)}</h3>
      <button type="button" class="btn sm" id="md-close">Close</button>
    </div>
    <div class="tag-row" style="margin-bottom:8px">
      <span class="badge ${listing.category === 'Non-Veg' ? 'nonveg' : 'veg'}">${esc(listing.category)}</span>
      <span class="badge ${urgencyBadgeClass(listing.urgency.level)}">${esc(listing.urgency.level)}${isExpired ? '' : ` · ${esc(listing.urgency.time_label)} left`}</span>
      <span class="badge status">${listing.available_servings} / ${listing.total_servings} servings available</span>
    </div>
    <p class="meta"><strong>Provider:</strong> ${esc(listing.provider_org)} · ${esc(listing.pickup_address)}</p>
    <p style="margin-top:8px">${esc(listing.description || 'No description provided.')}</p>
    <p class="meta" style="margin-top:8px">
      Batch qty: ${esc(listing.quantity_text)} · Price: <strong>₹${listing.price_per_serving} / serving</strong><br>
      Prepared: ${fmtTime(listing.prepared_at)} · Collect before: ${fmtTime(listing.safe_until)}
    </p>
    <div class="alert-box warn">${esc(listing.urgency.safety_disclaimer)}</div>

    <div class="card" style="margin-top:12px;padding:12px">
      <div class="row">
        <strong>NutriLife Nutrition &amp; Allergen Check</strong>
        <button type="button" class="btn sm" id="md-ask-nl">Ask NutriLife</button>
      </div>
      <p class="meta" style="margin-top:6px"><strong>Dietary:</strong> ${nl.dietary_compatibility.length ? esc(nl.dietary_compatibility.join(', ')) : esc(listing.category)}</p>
      <p class="meta"><strong>Ingredients:</strong> ${nl.has_verified_ingredients ? esc(nl.ingredients) : 'Not provided by provider'}</p>
      <p class="meta"><strong>Allergens:</strong> ${nl.potential_allergens !== null ? (nl.potential_allergens.length ? esc(nl.potential_allergens.join(', ')) : 'None detected from verified ingredients') : 'Unverified (ingredient data missing)'}</p>
      <p class="meta"><strong>Nutrition:</strong> ${nl.has_verified_nutrition ? `${nl.nutrition_info.calories_kcal ?? '—'} kcal · P ${nl.nutrition_info.protein_g ?? '—'}g · C ${nl.nutrition_info.carbs_g ?? '—'}g · F ${nl.nutrition_info.fat_g ?? '—'}g` : 'Not provided/verified'}</p>
    </div>

    ${!canReserve ? `
      <div class="alert-box bad">${isExpired ? 'This listing has expired and reservations are automatically blocked.' : 'No servings remain available for reservation.'}</div>
    ` : !state.user ? `
      <div class="alert-box warn">Sign in as a Consumer to reserve servings from this listing.</div>
      <div class="btns"><button type="button" class="btn p" id="md-signin">Sign In to Reserve</button></div>
    ` : state.user.role !== 'consumer' ? `
      <div class="alert-box warn">Signed in as <strong>${esc(state.user.role)}</strong>. Only Consumer accounts can reserve paid meals (NGOs claim free donations from the NGO Dashboard).</div>
    ` : `
      <form id="res-form" style="margin-top:12px">
        <div class="fr">
          <div>
            <label for="res-qty">Servings (fair limit: up to ${maxQty})</label>
            <input id="res-qty" type="number" min="1" max="${maxQty}" value="1" required>
          </div>
          <div>
            <label for="res-mode">Fulfillment</label>
            <select id="res-mode">
              ${listing.pickup_available ? '<option value="Self-pickup">Free Self-pickup</option>' : ''}
              ${listing.delivery_available ? '<option value="Delivery">Delivery (distance fee applies)</option>' : ''}
            </select>
          </div>
        </div>
        <div id="res-addr-wrap" class="hidden">
          <label for="res-addr">Delivery Address</label>
          <input id="res-addr" maxlength="200" value="${esc(state.user.address || '')}" placeholder="Enter complete delivery address">
        </div>
        <p id="res-err" class="alert-box bad hidden" role="alert"></p>
        <div class="btns">
          <button type="submit" class="btn p" id="res-sub">Reserve Now</button>
          <button type="button" class="btn sm" id="md-report">Report Listing</button>
        </div>
      </form>
    `}
    <div id="res-confirm" class="hidden"></div>
  `);

  box.querySelector('#md-close').onclick = closeDialog;
  box.querySelector('#md-ask-nl').onclick = () => openNutriLifeModal(listing);

  const signBtn = box.querySelector('#md-signin');
  if (signBtn) signBtn.onclick = () => openAuthModal('login', () => openMealDetailModal(listingId));

  const repBtn = box.querySelector('#md-report');
  if (repBtn) repBtn.onclick = () => openReportModal({ listing_id: listing.id });

  const form = box.querySelector('#res-form');
  if (form) {
    const modeSel = box.querySelector('#res-mode');
    const addrWrap = box.querySelector('#res-addr-wrap');
    const syncAddr = () => addrWrap.classList.toggle('hidden', modeSel.value !== 'Delivery');
    modeSel.onchange = syncAddr;
    syncAddr();

    form.onsubmit = async (e) => {
      e.preventDefault();
      const errEl = box.querySelector('#res-err');
      errEl.classList.add('hidden');
      const btn = box.querySelector('#res-sub');
      btn.disabled = true;
      btn.textContent = 'Reserving…';
      try {
        const res = await apiFetch('/api/reservations', {
          method: 'POST',
          body: {
            listing_id: listing.id,
            quantity: Number(box.querySelector('#res-qty').value),
            fulfillment_mode: modeSel.value,
            delivery_address: box.querySelector('#res-addr').value.trim()
          }
        });
        const r = res.reservation;
        form.classList.add('hidden');
        const conf = box.querySelector('#res-confirm');
        conf.classList.remove('hidden');
        conf.innerHTML = `
          <div class="alert-box ok">
            <strong>Reservation Confirmed (#${r.id})!</strong> Status: ${esc(r.status)}. Total: ₹${r.total_amount}.
          </div>
          <div class="pass-box">
            ${renderQrSvg(r.qr_payload)}
            <div>
              <div class="meta">Collection Verification OTP</div>
              <div class="otp-code">${esc(r.verification_code)}</div>
              <div class="meta">Show this code to ${esc(r.provider_org)} after provider confirms pickup.</div>
            </div>
          </div>
        `;
        toast('Meal reserved! Inventory updated.');
        loadExploreListings();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
        btn.disabled = false;
        btn.textContent = 'Reserve Now';
      }
    };
  }
}

export function initExploreView() {
  ['f-q', 'f-cat', 'f-price', 'f-km', 'f-urg', 'f-sort', 'f-avail'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener(el.type === 'search' || el.type === 'number' ? 'input' : 'change', loadExploreListings);
  });

  document.getElementById('exp-loc-btn').onclick = async () => {
    try {
      await requestBrowserLocation();
      toast('Location updated. Distances recalculated.');
      loadExploreListings();
    } catch (err) {
      toast(err.message, true);
    }
  };
  document.getElementById('exp-ai-btn').onclick = runSmartMatch;
  document.getElementById('exp-nutri-btn').onclick = () => openNutriLifeModal(null);
}
