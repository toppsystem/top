
import { cors, json, sb, userFrom, settle, settleLead } from '../_lib/pay.js';

export const onRequestOptions = ({ request, env }) => new Response(null, { status: 204, headers: cors(env, request) });

// Called by the page when the person returns from Paystack, refreshes, or reopens the tracker.
export async function onRequestGet({ request, env }) {
  const h = cors(env, request);
  const u = await userFrom(env, request);
  if (!u) return json({ error: 'Please sign in again.' }, 401, h);
  const q = new URL(request.url).searchParams;
  const ref = q.get('reference'), lead = q.get('lead_id');
  let r;
  if (ref && /^[A-Za-z0-9_.-]{8,80}$/.test(ref)) {
    const a = await sb(env, '/rest/v1/payment_attempts?reference=eq.' + encodeURIComponent(ref) + '&user_id=eq.' + u.id + '&select=reference');
    if (!a.data || !a.data[0]) return json({ status: 'unknown' }, 200, h);
    r = await settle(env, ref);
  } else if (lead && /^[0-9a-f-]{36}$/i.test(lead)) {
    r = await settleLead(env, lead, u.id);
  } else return json({ error: 'Bad request' }, 400, h);
  return json({ status: r.status }, 200, h);
}
  
