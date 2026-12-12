import {
  apiFetch,
  closeDialog,
  esc,
  fmtLocalInput,
  fmtTime,
  openDialog,
  requestBrowserLocation,
  state,
  toast,
  urgencyBadgeClass
} from '../api.js';

export async function renderProviderDashboard(root) {
  root.innerHTML = `
    <div class="section-head">
      <div>
        <h2>Food Provider Dashboard</h2>
        <p class="lead">${esc(state.user.organization_name || state.user.name)} — Manage surplus listings, confirm pickups, verify OTP/QR codes, and review AI surplus predictions.</p>
      </div>
      <div class="btns" style="margin-top:0">
        <button type="button" class="btn p" id="p-new-btn">+ List Surplus Food</button>
      </div>
    </div>

    <div class="tabs" role="tablist">
      <button type="button" role="tab" data-ptab="listings" aria-selected="true">My Listings</button>
      <button type="button" role="tab" data-ptab="reservations" aria-selected="false">Incoming Reservations</button>
      <button type="button" role="tab" data-ptab="donations" aria-selected="false">NGO Donations</button>
      <button type="button" role="tab" data-ptab="prediction" aria-selected="false">Surplus Prediction AI</button>
    </div>

    <div id="p-kpis" class="kpi-grid" style="margin-bottom:18px"></div>
    <div id="p-panel"><p class="meta">Loading provider data…</p></div>
  `;

  let activeTab = 'listings';
  let cachedListings = [];
  let cachedReservations = [];
  let cachedDonations = [];
  let cachedImpact = null;

  async function refreshAll() {
    try {
      const [lData, rData, dData, iData] = await Promise.all([
        apiFetch(`/api/listings?providerId=${state.user.id}&availableOnly=false`),
        apiFetch('/api/reservations'),
        apiFetch('/api/donations'),
        apiFetch(`/api/ai/impact?providerId=${state.user.id}`)
      ]);
      cachedListings = lData.listings || [];
      cachedReservations = rData.reservations || [];
      cachedDonations = dData.donations || [];
      cachedImpact = iData;

      const activeListingsCount = cachedListings.filter((l) => l.urgency.level !== 'Expired' && l.available_servings > 0 && ['Available', 'Partially Reserved', 'Reserved', 'Confirmed'].includes(l.status)).length;
      const pendingResCount = cachedReservations.filter((r) => ['Pending', 'Reserved', 'Confirmed', 'Ready for Collection', 'Ready for Pickup'].includes(r.status)).length;

      root.querySelector('#p-kpis').innerHTML = `
        <div class="kpi"><strong>${activeListingsCount}</strong><span>Active Surplus Listings</span></div>
        <div class="kpi"><strong>${pendingResCount}</strong><span>Open Reservations</span></div>
        <div class="kpi"><strong>${cachedImpact.verified_impact.verified_meals_rescued}</strong><span>Verified Meals Rescued</span></div>
        <div class="kpi"><strong>${cachedImpact.estimated_impact.estimated_kg_saved} kg</strong><span>Est. Food Waste Avoided</span></div>
      `;

      renderActiveTab();
    } catch (err) {
      root.querySelector('#p-panel').innerHTML = `<p class="alert-box bad">${esc(err.message)}</p>`;
    }
  }

  function renderActiveTab() {
    const panel = root.querySelector('#p-panel');
    if (activeTab === 'listings') renderListingsTab(panel);
    else if (activeTab === 'reservations') renderReservationsTab(panel);
    else if (activeTab === 'donations') renderDonationsTab(panel);
    else renderPredictionTab(panel);
  }

  function renderListingsTab(panel) {
    if (!cachedListings.length) {
      panel.innerHTML = '<div class="card"><p class="lead">You have not created any listings yet. Click "+ List Surplus Food" to publish a meal or NGO donation.</p></div>';
      return;
    }
    panel.innerHTML = `
      <div class="grid g2">
        ${cachedListings.map((m) => `
          <article class="card">
            <div class="row">
              <strong>${esc(m.title)}</strong>
              <span class="badge ${urgencyBadgeClass(m.urgency.level)}">${esc(m.urgency.level)} (${esc(m.status)})</span>
            </div>
            <p class="meta" style="margin-top:6px">
              Type: <strong>${m.listing_type === 'donate' ? 'Free NGO Donation' : `Meal Sale (₹${m.price_per_serving}/serving)`}</strong> · ${esc(m.category)}<br>
              Servings: ${m.available_servings} / ${m.total_servings} (${esc(m.quantity_text)})<br>
              Deadline: ${fmtTime(m.safe_until)}
            </p>
            <div class="btns" style="margin-top:12px">
              ${!['Completed', 'Collected'].includes(m.status) ? `<button type="button" class="btn sm" data-edit-list="${m.id}">Edit</button>` : ''}
              ${!['Completed', 'Collected'].includes(m.status) ? `<button type="button" class="btn danger sm" data-del-list="${m.id}">Delete</button>` : ''}
            </div>
          </article>
        `).join('')}
      </div>
    `;

    panel.querySelectorAll('[data-edit-list]').forEach((btn) => {
      btn.onclick = () => {
        const item = cachedListings.find((x) => x.id === Number(btn.dataset.editList));
        if (item) openListingFormModal(item);
      };
    });

    panel.querySelectorAll('[data-del-list]').forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          await apiFetch(`/api/listings/${btn.dataset.delList}`, { method: 'DELETE' });
          toast('Listing deleted.');
          refreshAll();
        } catch (err) {
          toast(err.message, true);
          btn.disabled = false;
        }
      };
    });
  }

  function renderReservationsTab(panel) {
    if (!cachedReservations.length) {
      panel.innerHTML = '<div class="card"><p class="lead">No consumer reservations received yet.</p></div>';
      return;
    }
    panel.innerHTML = `
      <div class="grid g2">
        ${cachedReservations.map((r) => `
          <article class="card">
            <div class="row">
              <strong>#${r.id} · ${esc(r.listing_title)} × ${r.quantity}</strong>
              <span class="badge status">${esc(r.status)}</span>
            </div>
            <p class="meta" style="margin-top:6px">
              Consumer: ${esc(r.consumer_name)} (${esc(r.consumer_phone || 'No phone')})<br>
              Mode: ${esc(r.fulfillment_mode)}${r.delivery_address ? ` to ${esc(r.delivery_address)}` : ''}<br>
              Total: ₹${r.total_amount} · Deadline: ${fmtTime(r.safe_until)}
            </p>
            <div class="btns" style="margin-top:12px">
              ${['Pending', 'Reserved'].includes(r.status) ? `<button type="button" class="btn p sm" data-rstat="${r.id}" data-to="Confirmed">Confirm Order</button>` : ''}
              ${['Pending', 'Reserved', 'Confirmed'].includes(r.status) ? `<button type="button" class="btn sm" data-rstat="${r.id}" data-to="Ready for Collection">Mark Ready for Collection</button>` : ''}
              ${['Confirmed', 'Ready for Collection', 'Ready for Pickup'].includes(r.status) ? `<button type="button" class="btn p sm" data-verify-res="${r.id}">Verify OTP / QR Collection</button>` : ''}
              ${['Pending', 'Reserved', 'Confirmed'].includes(r.status) ? `<button type="button" class="btn danger sm" data-reject-res="${r.id}">Reject</button>` : ''}
            </div>
          </article>
        `).join('')}
      </div>
    `;

    panel.querySelectorAll('[data-rstat]').forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          await apiFetch(`/api/reservations/${btn.dataset.rstat}/status`, {
            method: 'PATCH',
            body: { status: btn.dataset.to }
          });
          toast(`Reservation updated to ${btn.dataset.to}.`);
          refreshAll();
        } catch (err) {
          toast(err.message, true);
          btn.disabled = false;
        }
      };
    });

    panel.querySelectorAll('[data-reject-res]').forEach((btn) => {
      btn.onclick = async () => {
        const reason = window.prompt('Reason for rejecting reservation (optional):', 'Unable to fulfill');
        if (reason === null) return;
        btn.disabled = true;
        try {
          await apiFetch(`/api/reservations/${btn.dataset.rejectRes}/status`, {
            method: 'PATCH',
            body: { status: 'Rejected', reason }
          });
          toast('Reservation rejected and servings restored.');
          refreshAll();
        } catch (err) {
          toast(err.message, true);
          btn.disabled = false;
        }
      };
    });

    panel.querySelectorAll('[data-verify-res]').forEach((btn) => {
      btn.onclick = () => openOtpVerifyModal('reservation', Number(btn.dataset.verifyRes));
    });
  }

  function renderDonationsTab(panel) {
    if (!cachedDonations.length) {
      panel.innerHTML = '<div class="card"><p class="lead">No donation listings yet. Create a "Free NGO Donation" listing to share food with verified NGOs.</p></div>';
      return;
    }
    panel.innerHTML = `
      <div class="grid g2">
        ${cachedDonations.map((d) => `
          <article class="card">
            <div class="row">
              <strong>${esc(d.title)} (${d.servings} servings)</strong>
              <span class="badge status">${esc(d.status)}</span>
            </div>
            <p class="meta" style="margin-top:6px">
              Assigned NGO: ${d.ngo_org ? esc(d.ngo_org) : 'Awaiting NGO acceptance'}<br>
              Deadline: ${fmtTime(d.safe_until)}
            </p>
            <div class="btns" style="margin-top:12px">
              ${d.status === 'Confirmed' ? `<button type="button" class="btn p sm" data-don-ready="${d.id}">Mark Ready for NGO Collection</button>` : ''}
              ${['Confirmed', 'Ready for Collection', 'Ready for Pickup'].includes(d.status) ? `<button type="button" class="btn p sm" data-verify-don="${d.id}">Verify NGO OTP / QR</button>` : ''}
            </div>
          </article>
        `).join('')}
      </div>
    `;

    panel.querySelectorAll('[data-don-ready]').forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          await apiFetch(`/api/donations/${btn.dataset.donReady}/status`, {
            method: 'PATCH',
            body: { status: 'Ready for Collection' }
          });
          toast('Donation marked Ready for Collection.');
          refreshAll();
        } catch (err) {
          toast(err.message, true);
          btn.disabled = false;
        }
      };
    });

    panel.querySelectorAll('[data-verify-don]').forEach((btn) => {
      btn.onclick = () => openOtpVerifyModal('donation', Number(btn.dataset.verifyDon));
    });
  }

  async function renderPredictionTab(panel) {
    panel.innerHTML = '<p class="meta">Running Surplus Prediction Agent…</p>';
    const todayDow = new Date().getDay();
    const hr = new Date().getHours();
    const defaultWin = hr < 11 ? 'breakfast' : hr < 15 ? 'lunch' : hr < 19 ? 'snacks' : 'dinner';

    async function loadPrediction(dow = todayDow, win = defaultWin) {
      const pred = await apiFetch(`/api/ai/surplus-prediction?day_of_week=${dow}&meal_window=${win}`);
      panel.innerHTML = `
        <div class="card ai-panel">
          <div class="row">
            <div>
              <h3>Surplus Prediction Agent</h3>
              <p class="meta">${esc(pred.model_used)}</p>
            </div>
            <span class="badge status">Confidence: ${esc(pred.confidence_label)} (${Math.round(pred.confidence_score * 100)}%)</span>
          </div>

          <div class="fr" style="margin-top:12px">
            <div>
              <label for="sp-dow">Weekday</label>
              <select id="sp-dow">
                ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, idx) => `<option value="${idx}" ${idx === pred.day_of_week ? 'selected' : ''}>${d}</option>`).join('')}
              </select>
            </div>
            <div>
              <label for="sp-win">Meal Window</label>
              <select id="sp-win">
                ${['breakfast', 'lunch', 'snacks', 'dinner'].map((w) => `<option value="${w}" ${w === pred.meal_window ? 'selected' : ''}>${w.toUpperCase()}</option>`).join('')}
              </select>
            </div>
          </div>

          <div class="kpi-grid" style="margin-top:14px">
            <div class="kpi"><strong>${pred.predicted_servings !== null ? `${pred.predicted_servings}` : 'Insufficient Data'}</strong><span>Predicted Surplus Servings</span></div>
            <div class="kpi"><strong>${pred.sample_count}</strong><span>Historical Samples Analyzed</span></div>
            <div class="kpi"><strong>${pred.provider_adjusted_servings !== null ? pred.provider_adjusted_servings : '—'}</strong><span>Your Reviewed Override</span></div>
            <div class="kpi"><strong>${Math.round(pred.confidence_score * 100)}%</strong><span>Confidence Score</span></div>
          </div>

          <p class="meta" style="margin-top:12px"><strong>${esc(pred.actionable_suggestion || pred.explanation)}</strong></p>
          <p class="meta" style="margin-top:4px">${esc(pred.explanation)}</p>

          <h4 style="margin-top:18px">Meal Window History Breakdown</h4>
          <div class="grid g4" style="margin-top:8px">
            ${pred.window_breakdown.map((wb) => `
              <div class="card" style="padding:12px">
                <strong>${esc(wb.meal_window.toUpperCase())}</strong>
                <div class="meta">Avg: ${wb.avg_servings !== null ? `${wb.avg_servings} servings` : 'No data'}</div>
                <div class="meta">${wb.sample_count} records</div>
              </div>
            `).join('')}
          </div>

          <form id="sp-correct-form" style="margin-top:18px;border-top:1px solid var(--line);padding-top:14px">
            <h4>Review &amp; Correct Prediction</h4>
            <p class="meta">Adjusting this estimate records your operational feedback to improve future baseline predictions.</p>
            <div class="fr">
              <div>
                <label for="sp-adj">Actual / Expected Surplus Servings</label>
                <input id="sp-adj" type="number" min="0" max="2000" step="0.5" required value="${pred.provider_adjusted_servings ?? pred.predicted_servings ?? 10}">
              </div>
              <div>
                <label for="sp-note">Operational Note</label>
                <input id="sp-note" maxlength="200" placeholder="e.g., Holiday exam week, fewer diners">
              </div>
            </div>
            <div class="btns"><button type="submit" class="btn p sm" id="sp-save">Save Review &amp; Recalculate</button></div>
          </form>
        </div>
      `;

      panel.querySelector('#sp-dow').onchange = () => loadPrediction(Number(panel.querySelector('#sp-dow').value), panel.querySelector('#sp-win').value);
      panel.querySelector('#sp-win').onchange = () => loadPrediction(Number(panel.querySelector('#sp-dow').value), panel.querySelector('#sp-win').value);
      panel.querySelector('#sp-correct-form').onsubmit = async (e) => {
        e.preventDefault();
        const btn = panel.querySelector('#sp-save');
        btn.disabled = true;
        try {
          await apiFetch('/api/ai/surplus-prediction/correct', {
            method: 'POST',
            body: {
              day_of_week: Number(panel.querySelector('#sp-dow').value),
              meal_window: panel.querySelector('#sp-win').value,
              corrected_servings: Number(panel.querySelector('#sp-adj').value),
              note: panel.querySelector('#sp-note').value.trim()
            }
          });
          toast('Prediction feedback saved and model updated.');
          loadPrediction(Number(panel.querySelector('#sp-dow').value), panel.querySelector('#sp-win').value);
        } catch (err) {
          toast(err.message, true);
          btn.disabled = false;
        }
      };
    }

    await loadPrediction();
  }

  function openOtpVerifyModal(kind, id) {
    const box = openDialog(`
      <div class="row" style="margin-bottom:10px">
        <h3 id="dlg-title">Verify Food Collection (${kind === 'donation' ? 'NGO' : 'Consumer'})</h3>
        <button type="button" class="btn sm" id="ov-close">Close</button>
      </div>
      <p class="meta">Enter the 6-digit OTP or scan/paste the QR token shown by the collector to mark this order as <strong>Collected</strong> and update verified Impact Analytics.</p>
      <form id="ov-form">
        <label for="ov-code">6-digit OTP or QR Payload</label>
        <input id="ov-code" required placeholder="e.g. 482910 or BITEBRIDGE:RES:...">
        <label for="ov-method">Verification Method</label>
        <select id="ov-method">
          <option value="OTP">6-Digit OTP</option>
          <option value="QR">QR Pass</option>
        </select>
        <p id="ov-err" class="alert-box bad hidden"></p>
        <div class="btns"><button type="submit" class="btn p" id="ov-sub">Confirm Collection</button></div>
      </form>
    `);
    box.querySelector('#ov-close').onclick = closeDialog;
    box.querySelector('#ov-form').onsubmit = async (e) => {
      e.preventDefault();
      const errEl = box.querySelector('#ov-err');
      errEl.classList.add('hidden');
      const btn = box.querySelector('#ov-sub');
      btn.disabled = true;
      try {
        const endpoint = kind === 'donation'
          ? `/api/donations/${id}/status`
          : `/api/reservations/${id}/status`;
        await apiFetch(endpoint, {
          method: 'PATCH',
          body: {
            status: 'Collected',
            verification_code: box.querySelector('#ov-code').value.trim(),
            verification_method: box.querySelector('#ov-method').value
          }
        });
        closeDialog();
        toast('Collection verified! Impact Analytics updated.');
        refreshAll();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
        btn.disabled = false;
      }
    };
  }

  function openListingFormModal(existing = null) {
    const now = Date.now();
    const defaultPrep = fmtLocalInput(existing ? existing.prepared_at : now - 30 * 60 * 1000);
    const defaultDl = fmtLocalInput(existing ? existing.safe_until : now + 3 * 3600 * 1000);
    let uploadedUrl = existing ? existing.image_url : '';
    let coords = existing && existing.lat != null ? { lat: existing.lat, lng: existing.lng } : (state.user.lat != null ? { lat: state.user.lat, lng: state.user.lng } : null);

    const box = openDialog(`
      <div class="row" style="margin-bottom:10px">
        <h3 id="dlg-title">${existing ? 'Edit Food Listing' : 'Create Surplus Food Listing'}</h3>
        <button type="button" class="btn sm" id="lf-close">Close</button>
      </div>
      <form id="lf-form">
        <div class="fr">
          <div>
            <label for="lf-type">Listing Type</label>
            <select id="lf-type" ${existing ? 'disabled' : ''}>
              <option value="sell" ${existing?.listing_type === 'sell' ? 'selected' : ''}>Nominal-Price Meal (Consumers)</option>
              <option value="donate" ${existing?.listing_type === 'donate' ? 'selected' : ''}>Free Donation (Verified NGOs)</option>
            </select>
          </div>
          <div>
            <label for="lf-cat">Category</label>
            <select id="lf-cat">
              ${['Veg', 'Non-Veg', 'Vegan', 'Bakery', 'Beverage', 'Other'].map((c) => `<option value="${c}" ${existing?.category === c ? 'selected' : ''}>${c}</option>`).join('')}
            </select>
          </div>
          <div class="w">
            <label for="lf-title">Meal / Food Title</label>
            <input id="lf-title" required maxlength="100" value="${esc(existing?.title || '')}" placeholder="e.g., Veg Thali Batch">
          </div>
          <div class="w">
            <label for="lf-desc">Description</label>
            <textarea id="lf-desc" rows="2" maxlength="400">${esc(existing?.description || '')}</textarea>
          </div>
          <div>
            <label for="lf-qtxt">Batch Quantity (e.g. 5 kg)</label>
            <input id="lf-qtxt" required maxlength="60" value="${esc(existing?.quantity_text || '')}" ${existing ? 'disabled' : ''}>
          </div>
          <div>
            <label for="lf-serv">${existing ? 'Available Servings' : 'Total Servings'}</label>
            <input id="lf-serv" type="number" min="${existing ? 0 : 1}" max="2000" required value="${existing ? existing.available_servings : 15}">
          </div>
          <div id="lf-price-wrap">
            <label for="lf-price">Price per Serving (₹)</label>
            <input id="lf-price" type="number" min="0" max="500" value="${existing ? existing.price_per_serving : 30}">
          </div>
          <div>
            <label for="lf-prep">Prepared At</label>
            <input id="lf-prep" type="datetime-local" required value="${defaultPrep}" ${existing ? 'disabled' : ''}>
          </div>
          <div>
            <label for="lf-dl">Safe / Collection Deadline</label>
            <input id="lf-dl" type="datetime-local" required value="${defaultDl}">
          </div>
          <div class="w">
            <label for="lf-addr">Pickup Address</label>
            <input id="lf-addr" required maxlength="200" value="${esc(existing?.pickup_address || state.user.address || '')}">
            <div class="btns" style="margin-top:6px">
              <button type="button" class="btn sm" id="lf-gps">Use My GPS Coordinates</button>
              <span class="meta" id="lf-gps-lbl">${coords ? `Coords: ${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}` : 'No coordinates set'}</span>
            </div>
          </div>
          ${!existing ? `
            <div class="w">
              <label for="lf-ing">Verified Ingredients (optional — enables NutriLife allergen screening)</label>
              <input id="lf-ing" maxlength="350" placeholder="e.g., Wheat flour, lentils, rice, sunflower oil">
            </div>
            <div class="w">
              <label for="lf-img">Food Photo (optional, PNG/JPG/WebP up to 3MB)</label>
              <input id="lf-img" type="file" accept="image/png,image/jpeg,image/webp">
            </div>
            <div>
              <label class="ck"><input type="checkbox" id="lf-pick" checked> Pickup Available</label>
              <label class="ck"><input type="checkbox" id="lf-del"> Delivery Available</label>
            </div>
          ` : ''}
        </div>
        <p id="lf-err" class="alert-box bad hidden" role="alert"></p>
        <div class="btns"><button type="submit" class="btn p" id="lf-sub">${existing ? 'Save Changes' : 'Publish Listing'}</button></div>
      </form>
    `);

    box.querySelector('#lf-close').onclick = closeDialog;
    const typeSel = box.querySelector('#lf-type');
    const priceWrap = box.querySelector('#lf-price-wrap');
    const syncPrice = () => {
      priceWrap.classList.toggle('hidden', typeSel.value === 'donate');
    };
    typeSel.onchange = syncPrice;
    syncPrice();

    box.querySelector('#lf-gps').onclick = async () => {
      try {
        coords = await requestBrowserLocation();
        box.querySelector('#lf-gps-lbl').textContent = `Coords: ${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`;
      } catch (err) {
        toast(err.message, true);
      }
    };

    box.querySelector('#lf-form').onsubmit = async (e) => {
      e.preventDefault();
      const errEl = box.querySelector('#lf-err');
      errEl.classList.add('hidden');
      const btn = box.querySelector('#lf-sub');
      btn.disabled = true;

      try {
        if (!existing) {
          const fileInput = box.querySelector('#lf-img');
          if (fileInput?.files?.[0]) {
            const fd = new FormData();
            fd.append('image', fileInput.files[0]);
            const up = await apiFetch('/api/uploads/image', { method: 'POST', body: fd });
            uploadedUrl = up.url;
          }

          await apiFetch('/api/listings', {
            method: 'POST',
            body: {
              listing_type: typeSel.value,
              title: box.querySelector('#lf-title').value.trim(),
              description: box.querySelector('#lf-desc').value.trim(),
              category: box.querySelector('#lf-cat').value,
              quantity_text: box.querySelector('#lf-qtxt').value.trim(),
              total_servings: Number(box.querySelector('#lf-serv').value),
              price_per_serving: typeSel.value === 'donate' ? 0 : Number(box.querySelector('#lf-price').value),
              prepared_at: new Date(box.querySelector('#lf-prep').value).getTime(),
              safe_until: new Date(box.querySelector('#lf-dl').value).getTime(),
              pickup_address: box.querySelector('#lf-addr').value.trim(),
              ingredients: box.querySelector('#lf-ing').value.trim(),
              pickup_available: box.querySelector('#lf-pick').checked,
              delivery_available: box.querySelector('#lf-del').checked,
              image_url: uploadedUrl,
              ...(coords || {})
            }
          });
          toast('Listing published and urgency alerts dispatched.');
        } else {
          await apiFetch(`/api/listings/${existing.id}`, {
            method: 'PATCH',
            body: {
              title: box.querySelector('#lf-title').value.trim(),
              description: box.querySelector('#lf-desc').value.trim(),
              category: box.querySelector('#lf-cat').value,
              available_servings: Number(box.querySelector('#lf-serv').value),
              price_per_serving: Number(box.querySelector('#lf-price').value),
              safe_until: new Date(box.querySelector('#lf-dl').value).getTime(),
              pickup_address: box.querySelector('#lf-addr').value.trim()
            }
          });
          toast('Listing updated.');
        }
        closeDialog();
        refreshAll();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
        btn.disabled = false;
      }
    };
  }

  root.querySelector('#p-new-btn').onclick = () => openListingFormModal(null);
  root.querySelectorAll('[data-ptab]').forEach((b) => {
    b.onclick = () => {
      activeTab = b.dataset.ptab;
      root.querySelectorAll('[data-ptab]').forEach((x) => x.setAttribute('aria-selected', x === b));
      renderActiveTab();
    };
  });

  await refreshAll();
}
