import { apiFetch, esc, fmtTime, renderQrSvg, state, toast, urgencyBadgeClass } from '../api.js';

export async function renderNgoDashboard(root) {
  root.innerHTML = `
    <div class="section-head">
      <div>
        <h2>NGO Redistribution Dashboard</h2>
        <p class="lead">${esc(state.user.organization_name || state.user.name)} — Browse eligible free donations, claim batches, coordinate pickup, and verify completed distributions.</p>
      </div>
    </div>
    <div id="ngo-root"><p class="meta">Loading donation pipeline…</p></div>
  `;

  async function refresh() {
    try {
      const [donData, impactData] = await Promise.all([
        apiFetch('/api/donations'),
        apiFetch(`/api/ai/impact?ngoId=${state.user.id}`)
      ]);
      const donations = donData.donations || [];
      const isVerifiedNgo = Boolean(state.user.is_verified);
      const available = donations.filter((d) => d.status === 'Available' && d.urgency.level !== 'Expired');
      const assigned = donations.filter((d) => d.ngo_id === state.user.id && ['Confirmed', 'Ready for Collection', 'Ready for Pickup'].includes(d.status));
      const completed = donations.filter((d) => d.ngo_id === state.user.id && ['Collected', 'Cancelled', 'Rejected', 'Expired'].includes(d.status));

      const box = root.querySelector('#ngo-root');
      box.innerHTML = `
        ${!isVerifiedNgo ? `
          <div class="alert-box warn" style="margin-bottom:16px">
            <strong>Organization Verification Pending:</strong> An Administrator must verify your NGO (${esc(state.user.organization_name || state.user.name)}) before you can claim donations. You can still browse open batches below.
          </div>
        ` : `
          <div class="alert-box ok" style="margin-bottom:16px">
            <strong>Verified NGO Partner</strong> — ${esc(state.user.ngo_profile?.service_area || state.user.address || 'Active redistribution partner')}
          </div>
        `}
        <div class="kpi-grid" style="margin-bottom:20px">
          <div class="kpi"><strong>${available.length}</strong><span>Eligible Open Donations</span></div>
          <div class="kpi"><strong>${assigned.length}</strong><span>Active Assigned Pickups</span></div>
          <div class="kpi"><strong>${impactData.verified_impact.verified_meals_rescued}</strong><span>Verified Meals Donated</span></div>
          <div class="kpi"><strong>${impactData.estimated_impact.estimated_kg_saved} kg</strong><span>Est. Food Weight Rescued</span></div>
        </div>

        <h3>Eligible Donation Listings</h3>
        <div class="grid g2" style="margin-top:10px">
          ${available.length ? available.map((d) => `
            <article class="card">
              <div class="row">
                <strong>${esc(d.title)} (${d.servings} servings)</strong>
                <span class="badge ${urgencyBadgeClass(d.urgency.level)}">${esc(d.urgency.level)} · ${esc(d.urgency.time_label)}</span>
              </div>
              <p class="meta" style="margin-top:6px">
                Provider: ${esc(d.provider_org)} (${esc(d.provider_phone || 'No phone')})<br>
                Pickup: ${esc(d.pickup_address)} · Qty: ${esc(d.quantity_text)}<br>
                Deadline: ${fmtTime(d.safe_until)}
              </p>
              <div class="btns" style="margin-top:12px">
                <button type="button" class="btn p sm" data-accept-don="${d.id}" ${!isVerifiedNgo ? 'disabled title="Verification required"' : ''}>Accept Donation</button>
                <button type="button" class="btn sm" data-decline-don="${d.id}">Decline</button>
              </div>
            </article>
          `).join('') : '<div class="card"><p class="meta">No open donations awaiting NGO pickup right now.</p></div>'}
        </div>

        <h3 style="margin-top:26px">Assigned Donations &amp; Collection Passes</h3>
        <div class="grid g2" style="margin-top:10px">
          ${assigned.length ? assigned.map((d) => `
            <article class="card">
              <div class="row">
                <strong>${esc(d.title)} (${d.servings} servings)</strong>
                <span class="badge status">${esc(d.status)}</span>
              </div>
              <p class="meta" style="margin-top:6px">
                Provider: ${esc(d.provider_org)} · ${esc(d.pickup_address)}<br>
                Deadline: ${fmtTime(d.safe_until)}
              </p>
              <div class="pass-box">
                ${renderQrSvg(d.qr_payload)}
                <div>
                  <div class="meta">NGO Verification OTP / QR</div>
                  <div class="otp-code">${esc(d.verification_code)}</div>
                </div>
              </div>
              <div class="btns" style="margin-top:12px">
                <button type="button" class="btn p sm" data-collect-don="${d.id}" data-otp="${esc(d.verification_code)}">Verify &amp; Mark Collected</button>
                <button type="button" class="btn danger sm" data-decline-don="${d.id}">Release Donation</button>
              </div>
            </article>
          `).join('') : '<div class="card"><p class="meta">No assigned donations in progress.</p></div>'}
        </div>

        <h3 style="margin-top:26px">Completed Donation History</h3>
        <div class="table-wrap card" style="margin-top:10px">
          ${completed.length ? `
            <table>
              <thead><tr><th>Food Batch</th><th>Provider</th><th>Servings</th><th>Status</th><th>Updated</th></tr></thead>
              <tbody>
                ${completed.map((d) => `
                  <tr>
                    <td>${esc(d.title)}</td>
                    <td>${esc(d.provider_org)}</td>
                    <td>${d.servings}</td>
                    <td><span class="badge status">${esc(d.status)}</span></td>
                    <td>${fmtTime(d.updated_at)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          ` : '<p class="meta">No completed donations yet.</p>'}
        </div>
      `;

      box.querySelectorAll('[data-accept-don]').forEach((btn) => {
        btn.onclick = async () => {
          btn.disabled = true;
          try {
            await apiFetch(`/api/donations/${btn.dataset.acceptDon}/accept`, { method: 'POST', body: {} });
            toast('Donation accepted and assigned to your NGO!');
            refresh();
          } catch (err) {
            toast(err.message, true);
            btn.disabled = false;
          }
        };
      });

      box.querySelectorAll('[data-decline-don]').forEach((btn) => {
        btn.onclick = async () => {
          btn.disabled = true;
          try {
            await apiFetch(`/api/donations/${btn.dataset.declineDon}/reject`, {
              method: 'POST',
              body: { reason: 'NGO unable to cover pickup window' }
            });
            toast('Donation updated.');
            refresh();
          } catch (err) {
            toast(err.message, true);
            btn.disabled = false;
          }
        };
      });

      box.querySelectorAll('[data-collect-don]').forEach((btn) => {
        btn.onclick = async () => {
          const code = window.prompt('Confirm 6-digit donation OTP:', btn.dataset.otp);
          if (!code) return;
          btn.disabled = true;
          try {
            await apiFetch(`/api/donations/${btn.dataset.collectDon}/status`, {
              method: 'PATCH',
              body: { status: 'Collected', verification_code: code.trim(), verification_method: 'OTP' }
            });
            toast('Donation collection verified and impact recorded!');
            refresh();
          } catch (err) {
            toast(err.message, true);
            btn.disabled = false;
          }
        };
      });
    } catch (err) {
      root.querySelector('#ngo-root').innerHTML = `<p class="alert-box bad">${esc(err.message)}</p>`;
    }
  }

  await refresh();
}
