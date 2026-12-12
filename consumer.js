import { apiFetch, esc, fmtTime, renderQrSvg, state, toast } from '../api.js';
import { openReportModal } from './authModal.js';

export async function renderConsumerDashboard(root) {
  root.innerHTML = `
    <div class="section-head">
      <div>
        <h2>Consumer Dashboard</h2>
        <p class="lead">Track your reservations, collection OTP/QR passes, and rescued meal history.</p>
      </div>
      <div class="btns" style="margin-top:0">
        <button type="button" class="btn p" id="c-go-explore">Browse Surplus Meals</button>
      </div>
    </div>
    <div id="c-content"><p class="meta">Loading your reservations…</p></div>
  `;
  root.querySelector('#c-go-explore').onclick = () => {
    window.dispatchEvent(new CustomEvent('bb:navigate', { detail: 'explore' }));
  };

  try {
    const data = await apiFetch('/api/reservations');
    const reservations = data.reservations || [];
    const active = reservations.filter((r) => ['Pending', 'Reserved', 'Confirmed', 'Ready for Collection', 'Ready for Pickup'].includes(r.status));
    const history = reservations.filter((r) => !['Pending', 'Reserved', 'Confirmed', 'Ready for Collection', 'Ready for Pickup'].includes(r.status));
    const collectedMeals = reservations.filter((r) => r.status === 'Collected').reduce((a, r) => a + r.quantity, 0);

    const container = root.querySelector('#c-content');
    container.innerHTML = `
      <div class="kpi-grid" style="margin-bottom:22px">
        <div class="kpi"><strong>${active.length}</strong><span>Active Reservations</span></div>
        <div class="kpi"><strong>${collectedMeals}</strong><span>Verified Meals Collected</span></div>
        <div class="kpi"><strong>${history.length}</strong><span>Past / Closed Orders</span></div>
        <div class="kpi"><strong>${state.user.dietary_preferences?.length ? esc(state.user.dietary_preferences.join(', ')) : 'Any'}</strong><span>Dietary Preference</span></div>
      </div>

      <h3>Active Reservations &amp; Collection Passes</h3>
      <div id="c-active-list" class="grid g2" style="margin-top:12px">
        ${active.length ? active.map((r) => `
          <article class="card">
            <div class="row">
              <strong>${esc(r.listing_title)} × ${r.quantity}</strong>
              <span class="badge status">${esc(r.status)}</span>
            </div>
            <p class="meta" style="margin-top:6px">
              Provider: ${esc(r.provider_org)} · ${esc(r.pickup_address)}<br>
              Mode: ${esc(r.fulfillment_mode)}${r.delivery_address ? ` to ${esc(r.delivery_address)}` : ''}<br>
              Total: ₹${r.total_amount} · Collect before ${fmtTime(r.safe_until)}
            </p>
            <div class="pass-box">
              ${renderQrSvg(r.qr_payload)}
              <div>
                <div class="meta">Show OTP / QR to Provider</div>
                <div class="otp-code">${esc(r.verification_code)}</div>
                <div class="meta" style="font-size:0.75rem">${esc(r.qr_payload)}</div>
              </div>
            </div>
            <div class="btns" style="margin-top:12px">
              ${['Pending', 'Reserved', 'Confirmed'].includes(r.status) ? `<button type="button" class="btn danger sm" data-cancel-res="${r.id}">Cancel Reservation</button>` : ''}
              <button type="button" class="btn sm" data-report-res="${r.id}" data-report-list="${r.listing_id}">Report Issue</button>
            </div>
          </article>
        `).join('') : '<div class="card"><p class="meta">No active reservations right now.</p></div>'}
      </div>

      <h3 style="margin-top:28px">Reservation History</h3>
      <div class="table-wrap card" style="margin-top:10px">
        ${history.length ? `
          <table>
            <thead><tr><th>Meal</th><th>Provider</th><th>Qty</th><th>Total</th><th>Status</th><th>Updated</th></tr></thead>
            <tbody>
              ${history.map((r) => `
                <tr>
                  <td>${esc(r.listing_title)}</td>
                  <td>${esc(r.provider_org)}</td>
                  <td>${r.quantity}</td>
                  <td>₹${r.total_amount}</td>
                  <td><span class="badge status">${esc(r.status)}</span>${r.rejection_reason ? `<div class="meta">${esc(r.rejection_reason)}</div>` : ''}</td>
                  <td>${fmtTime(r.updated_at)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        ` : '<p class="meta">No past reservations yet.</p>'}
      </div>
    `;

    container.querySelectorAll('[data-cancel-res]').forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          await apiFetch(`/api/reservations/${btn.dataset.cancelRes}/status`, {
            method: 'PATCH',
            body: { status: 'Cancelled' }
          });
          toast('Reservation cancelled and servings restored to inventory.');
          renderConsumerDashboard(root);
        } catch (err) {
          toast(err.message, true);
          btn.disabled = false;
        }
      };
    });

    container.querySelectorAll('[data-report-res]').forEach((btn) => {
      btn.onclick = () => openReportModal({
        reservation_id: Number(btn.dataset.reportRes),
        listing_id: Number(btn.dataset.reportList)
      });
    });
  } catch (err) {
    root.querySelector('#c-content').innerHTML = `<p class="alert-box bad">${esc(err.message)}</p>`;
  }
}
