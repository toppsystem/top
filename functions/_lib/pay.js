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
    if (d.currency !== 'NGN' || d.amount !== at.amount * 100 || d.reference !== at.reference) {
      await patch(env, reference, { status: 'mismatch' }); return { status: 'mismatch' };
    }
    const r = await sb(env, '/rest/v1/rpc/_verify_payment', { method: 'POST',
      body: JSON.stringify({ p_lead: at.lead_id, p_part: at.part, p_ref: reference, p_by: 'paystack' }) });
    if (!r.ok) return { status: 'pending', error: true };
    await patch(env, reference, { status: 'success', paid_at: new Date().toISOString() });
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
