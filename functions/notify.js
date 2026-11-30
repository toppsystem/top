// POST /api/notify  {lead_id, kind}  kind = stage | quote | message | payment
// Called by the admin page after an action. Only owner/reviewer may call it. The text is built here from the lead,
// so a caller can never send arbitrary text to a client.
import { cors, json, sb, userFrom } from '../_lib/pay.js';
import { notifyUser } from '../_lib/webpush.js';
const LABEL = { received: 'Received', under_review: 'Under review', review_ready: 'Quote ready', accepted: 'Accepted',
  deposit_verified: 'Deposit confirmed', in_progress: 'Work in progress', demo_ready: 'Demo or draft ready',
  paid_in_full: 'Paid in full', delivered: 'Delivered' };
export async function onRequestPost({ request, env }) {
  const h = cors(env, request);
  const u = await userFrom(env, request);
  if (!u) return json({ error: 'Please sign in again.' }, 401, h);
  const a = await sb(env, '/rest/v1/admins?select=role&email=eq.' + encodeURIComponent(String(u.email || '').toLowerCase()));
  const role = a.data && a.data[0] && a.data[0].role;
  if (role !== 'owner' && role !== 'reviewer') return json({ error: 'Not allowed.' }, 403, h);
  const b = await request.json().catch(() => ({}));
  const l = await sb(env, '/rest/v1/leads?id=eq.' + encodeURIComponent(String(b.lead_id || '')) + '&select=id,ref,user_id,stage,price');
  const lead = l.data && l.data[0];
  if (!lead) return json({ error: 'Project not found.' }, 404, h);
  const site = (env.SITE_URL || '').replace(/\/$/, '');
  const url = site + '/#track=' + lead.ref;
  const kind = String(b.kind || 'stage');
  const m = {
    stage: { title: 'Project update', body: lead.ref + ': ' + (LABEL[lead.stage] || lead.stage) + '. Tap to see details.' },
    quote: { title: 'Your quote is ready', body: lead.ref + ': open your project to review and accept it.' },
    message: { title: 'New message from TOPP', body: lead.ref + ': you have a new reply. Tap to read it.' },
    payment: { title: 'Payment confirmed', body: lead.ref + ': thank you. We have received your payment.' },
  }[kind];
  if (!m) return json({ error: 'Unknown kind.' }, 400, h);
  const r = await notifyUser(env, sb, lead.user_id, { title: m.title, body: m.body, url, tag: 'lead-' + lead.ref });
  return json({ ok: true, sent: r.sent }, 200, h);
}
