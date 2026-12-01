import { mailOwner } from './mail.js';
// Shared helpers for the Paystack functions. Secrets come from Cloudflare environment variables.
export const cors = (env, req) => {
  const o = req.headers.get('Origin') || '';
  const ok = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  return { 'Access-Control-Allow-Origin': ok.includes(o) ? o : '', 'Access-Control-Allow-Headers': 'authorization,content-type',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Vary': 'Origin' };
};
export const json = (d, s, h) => new Response(JSON.stringify(d), { status: s || 200,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(h || {}) } });

export async function sb(env, path, opt = {}) {
  const k = env.SUPABASE_SERVICE_KEY || '';
  // New sb_secret_... keys are not JWTs: send them only as apikey. Old service_role JWT keys go in both.
  const auth = k.startsWith('eyJ') ? { Authorization: 'Bearer ' + k } : {};
  const r = await fetch(env.SUPABASE_URL + path, { ...opt, headers: { apikey: k, ...auth,
    'Content-Type': 'application/json', ...(opt.headers || {}) } });
  const t = await r.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch (e) {}
  return { ok: r.ok, status: r.status, data: d };
}
export async function userFrom(env, req) {
  const a = req.headers.get('Authorization') || '';
  if (!/^Bearer /.test(a)) return null;
  const r = await fetch(env.SUPABASE_URL + '/auth/v1/user', { headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: a } });
  if (!r.ok) return null;
  const u = await r.json(); return u && u.id ? u : null;
}
const patch = (env, ref, body) => sb(env, '/rest/v1/payment_attempts?reference=eq.' + encodeURIComponent(ref),
  { method: 'PATCH', body: JSON.stringify(body), headers: { Prefer: 'return=minimal' } });

// Ask Paystack what really happened, check amount/currency, then let the database move the stage.
// Safe to call any number of times (webhook, page return, refresh, retry).
export async function settle(env, reference) {
  const a = await sb(env, '/rest/v1/payment_attempts?reference=eq.' + encodeURIComponent(reference) + '&select=*');
  const at = a.data && a.data[0];
  if (!at) return { status: 'unknown' };
  if (at.status === 'success') return { status: 'success', lead_id: at.lead_id, part: at.part };
  if (at.status !== 'pending') return { status: at.status };
  const v = await fetch('https://api.paystack.co/transaction/verify/' + encodeURIComponent(reference),
    { headers: { Authorization: 'Bearer ' + env.PAYSTACK_SECRET } });
  const j = await v.json().catch(() => null);
  if (!v.ok || !j || !j.data) return { status: 'pending' };
  const d = j.data;
  if (d.status === 'success') {
    // Paystack may add its fee for the customer: then d.amount is bigger and d.requested_amount is what we asked for.
    const want = at.amount * 100, asked = d.requested_amount != null ? d.requested_amount : d.amount;
    if (d.currency !== 'NGN' || (asked !== want && d.amount !== want) || d.reference !== at.reference) {
      await patch(env, reference, { status: 'mismatch' }); return { status: 'mismatch' };
    }
    const r = await sb(env, '/rest/v1/rpc/_verify_payment', { method: 'POST',
      body: JSON.stringify({ p_lead: at.lead_id, p_part: at.part, p_ref: reference, p_by: 'paystack' }) });
    if (!r.ok) return { status: 'pending', error: true };
    await patch(env, reference, { status: 'success', paid_at: new Date().toISOString() });
    try { // email the owner (best effort; needs RESEND_API_KEY and OWNER_EMAIL)
      const L = await sb(env, '/rest/v1/leads?id=eq.' + at.lead_id + '&select=ref');
      const ref = (Array.isArray(L.data) && L.data[0] && L.data[0].ref) || at.lead_id;
      await mailOwner(env, 'Payment received ' + ref, 'Part ' + at.part + ' (NGN ' + at.amount + ') was confirmed by Paystack for ' + ref + '.\n\nOpen admin: ' + (env.SITE_URL || '').replace(/\/$/, '') + '/admin.html');
    } catch (e) {}
    return { status: 'success', lead_id: at.lead_id, part: at.part };
  }
  if (d.status === 'failed' || d.status === 'reversed') {
    await patch(env, reference, { status: d.status }); return { status: d.status };
  }
  return { status: 'pending' }; // abandoned / ongoing: the person may still be paying or may come back
}

// Settle every recent pending attempt of a lead. Returns the first success if any.
export async function settleLead(env, leadId, userId) {
  const q = '/rest/v1/payment_attempts?lead_id=eq.' + leadId + '&user_id=eq.' + userId +
    '&status=eq.pending&created_at=gte.' + encodeURIComponent(new Date(Date.now() - 48 * 36e5).toISOString()) +
    '&order=created_at.desc&limit=5&select=reference';
  const a = await sb(env, q);
  for (const x of (Array.isArray(a.data) ? a.data : [])) { const r = await settle(env, x.reference); if (r.status === 'success') return r; }
  return { status: 'pending' };
}

// ONE payment link per project part, shared by the client Pay button and the admin WhatsApp link.
// If a pending link for the same amount exists (last 12 hours), it is reused, so nobody pays twice.
export async function payLink(env, lead, part, amount, email, userId, by) {
  const since = new Date(Date.now() - 12 * 36e5).toISOString();
  const ex = await sb(env, '/rest/v1/payment_attempts?lead_id=eq.' + lead.id + '&part=eq.' + part + '&amount=eq.' + amount +
    '&status=eq.pending&pay_url=not.is.null&created_at=gte.' + encodeURIComponent(since) + '&order=created_at.desc&limit=1&select=reference,pay_url');
  if (Array.isArray(ex.data) && ex.data[0] && ex.data[0].pay_url) return { url: ex.data[0].pay_url, reference: ex.data[0].reference, reused: true };

  const ref = lead.ref + '-P' + part + '-' + crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const ins = await sb(env, '/rest/v1/payment_attempts', { method: 'POST', headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ reference: ref, lead_id: lead.id, user_id: userId, part, amount }) });
  if (!ins.ok) return { error: 'Could not start payment: ' + String((ins.data && (ins.data.message || ins.data.hint)) || ins.status).slice(0, 160), code: 500 };
  const init = await fetch('https://api.paystack.co/transaction/initialize', { method: 'POST',
    headers: { Authorization: 'Bearer ' + env.PAYSTACK_SECRET, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, amount: amount * 100, currency: 'NGN', reference: ref,
      callback_url: (env.SITE_URL || '').replace(/\/$/, '') + '/?pay=' + part,
      metadata: { lead_id: lead.id, part, ref: lead.ref, by } }) });
  const j = await init.json().catch(() => null);
  if (!init.ok || !j || !j.data || !j.data.authorization_url) return { error: 'Paystack is not available. Try again.', code: 502 };
  await patch(env, ref, { pay_url: j.data.authorization_url }); // needs the pay_url column (SQL step); ignored if missing
  return { url: j.data.authorization_url, reference: ref };
}
