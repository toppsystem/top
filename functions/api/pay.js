
import { cors, json, sb, userFrom, settleLead } from '../_lib/pay.js';

export const onRequestOptions = ({ request, env }) => new Response(null, { status: 204, headers: cors(env, request) });

export async function onRequestPost({ request, env }) {
  const h = cors(env, request);
  const u = await userFrom(env, request);
  if (!u) return json({ error: 'Please sign in again.' }, 401, h);
  let b; try { b = await request.json(); } catch (e) { return json({ error: 'Bad request' }, 400, h); }
  const part = +b.part;
  if (![1, 2].includes(part) || !/^[0-9a-f-]{36}$/i.test(b.lead_id || '')) return json({ error: 'Bad request' }, 400, h);

  const L = await sb(env, '/rest/v1/leads?id=eq.' + b.lead_id + '&user_id=eq.' + u.id + '&select=id,ref,stage');
  const lead = L.data && L.data[0];
  if (!lead) return json({ error: 'Project not found.' }, 404, h);
  const due = (part === 1 && lead.stage === 'accepted') || (part === 2 && lead.stage === 'demo_ready');
  const P = await sb(env, '/rest/v1/payments?lead_id=eq.' + lead.id + '&part=eq.' + part + '&select=amount,status');
  const p = P.data && P.data[0];
  if (p && p.status === 'verified') return json({ status: 'success' }, 200, h);
  if (!due || !p) return json({ error: 'This payment is not due yet.' }, 409, h);

  // Never create a second charge if an earlier try was actually paid
  const done = await settleLead(env, lead.id, u.id);
  if (done.status === 'success' && done.part === part) return json({ status: 'success' }, 200, h);

  const ref = lead.ref + '-P' + part + '-' + crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const ins = await sb(env, '/rest/v1/payment_attempts', { method: 'POST', headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ reference: ref, lead_id: lead.id, user_id: u.id, part, amount: p.amount }) });
  if (!ins.ok) return json({ error: 'Could not start payment. Try again.' }, 500, h);

  const init = await fetch('https://api.paystack.co/transaction/initialize', { method: 'POST',
    headers: { Authorization: 'Bearer ' + env.PAYSTACK_SECRET, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: u.email, amount: p.amount * 100, currency: 'NGN', reference: ref,
      callback_url: (env.SITE_URL || '').replace(/\/$/, '') + '/?pay=' + part,
      metadata: { lead_id: lead.id, part, ref: lead.ref } }) });
  const j = await init.json().catch(() => null);
  if (!init.ok || !j || !j.data || !j.data.authorization_url) return json({ error: 'Paystack is not available. Try again.' }, 502, h);
  return json({ url: j.data.authorization_url, reference: ref }, 200, h);
                                                     }
