// POST /api/owner-alert {lead_id, kind} kind = new_lead | accepted | message
// Called by the client page after a real action. The caller must own the lead; the email text is built here
// from the database (never from the caller). Each alert is sent once (message: at most once per 2 minutes).
import { cors, json, sb, userFrom } from '../_lib/pay.js';
import { mailOwner } from '../_lib/mail.js';
export const onRequestOptions = ({ request, env }) => new Response(null, { status: 204, headers: cors(env, request) });
const N = (x) => 'NGN ' + Number(x || 0).toLocaleString('en-US');
export async function onRequestPost({ request, env }) {
  const h = cors(env, request);
  const u = await userFrom(env, request);
  if (!u) return json({ error: 'Please sign in again.' }, 401, h);
  const b = await request.json().catch(() => ({}));
  const kind = String(b.kind || ''), id = String(b.lead_id || '');
  if (!['new_lead', 'accepted', 'message'].includes(kind) || !/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'Bad request' }, 400, h);
  const L = await sb(env, '/rest/v1/leads?id=eq.' + id + '&user_id=eq.' + u.id + '&select=id,ref,stage,kind,topic,price,budget,timeline');
  const lead = Array.isArray(L.data) && L.data[0];
  if (!lead) return json({ error: 'Project not found.' }, 404, h);
  const act = 'owner_alert_' + kind;
  let q = '/rest/v1/audit_log?action=eq.' + act + '&target=eq.' + id + '&select=id&limit=1';
  if (kind === 'message') q += '&ts=gte.' + encodeURIComponent(new Date(Date.now() - 120000).toISOString());
  const seen = await sb(env, q);
  if (Array.isArray(seen.data) && seen.data[0]) return json({ ok: true, skipped: true }, 200, h);
  const P = await sb(env, '/rest/v1/profiles?id=eq.' + u.id + '&select=full_name,email,whatsapp');
  const p = (Array.isArray(P.data) && P.data[0]) || {};
  const who = (p.full_name || 'Client') + ' <' + (p.email || u.email || '') + '>' + (p.whatsapp ? ', WhatsApp ' + p.whatsapp : '');
  const link = (env.SITE_URL || '').replace(/\/$/, '') + '/admin.html';
  let subject, body;
  if (kind === 'new_lead') {
    subject = 'New request ' + lead.ref;
    body = 'A client submitted a new request.\n\nClient: ' + who + '\nType: ' + (lead.kind || '-') + '\nTopic: ' + String(lead.topic || '-').slice(0, 200) +
      '\nTimeline: ' + (lead.timeline || '-') + '\nBudget: ' + (lead.budget || '-');
  } else if (kind === 'accepted') {
    if (['received', 'under_review', 'review_ready'].includes(lead.stage)) return json({ error: 'Not accepted yet.' }, 409, h);
    subject = 'Quote accepted ' + lead.ref;
    body = 'The client accepted the quote (' + N(lead.price) + ').\nWaiting for the deposit.\n\nClient: ' + who;
  } else {
    const M = await sb(env, '/rest/v1/messages?lead_id=eq.' + id + '&sender=eq.client&order=created_at.desc&limit=1&select=body,created_at');
    const m = Array.isArray(M.data) && M.data[0];
    if (!m || Date.now() - new Date(m.created_at).getTime() > 5 * 60000) return json({ error: 'No new message.' }, 409, h);
    subject = 'New client message ' + lead.ref;
    body = 'Client: ' + who + '\n\n' + String(m.body || '').slice(0, 300);
  }
  const r = await mailOwner(env, subject, body + '\n\nProject: ' + lead.ref + '\nOpen admin: ' + link);
  if (r.sent) await sb(env, '/rest/v1/audit_log', { method: 'POST', headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ admin_email: 'system', action: act, target: id }) });
  return json({ ok: true, sent: r.sent }, 200, h);
}
