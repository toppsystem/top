import { cors, json, sb, userFrom } from '../_lib/pay.js';

export const onRequestOptions = ({ request, env }) => new Response(null, { status: 204, headers: cors(env, request) });

const hdr = env => { const k = env.SUPABASE_SERVICE_KEY || ''; return { apikey: k, ...(k.startsWith('eyJ') ? { Authorization: 'Bearer ' + k } : {}), 'Content-Type': 'application/json' }; };
async function listAll(env, bucket, prefix) {
  const r = await fetch(env.SUPABASE_URL + '/storage/v1/object/list/' + bucket, { method: 'POST', headers: hdr(env), body: JSON.stringify({ prefix, limit: 1000 }) });
  const items = await r.json().catch(() => []); let out = [];
  for (const it of Array.isArray(items) ? items : []) out = it.id ? out.concat(prefix + '/' + it.name) : out.concat(await listAll(env, bucket, prefix + '/' + it.name));
  return out;
}

// Owner only: deletes a client's files, rows (cascade) and Google login. Cannot be undone.
export async function onRequestPost({ request, env }) {
  const h = cors(env, request);
  const u = await userFrom(env, request);
  if (!u) return json({ error: 'Please sign in again.' }, 401, h);
  const A = await sb(env, '/rest/v1/admins?email=eq.' + encodeURIComponent((u.email || '').toLowerCase()) + '&select=role');
  if (!A.data || !A.data[0] || A.data[0].role !== 'owner') return json({ error: 'Owner only.' }, 403, h);
  let b; try { b = await request.json(); } catch (e) { return json({ error: 'Bad request' }, 400, h); }
  const id = b.user_id;
  if (!/^[0-9a-f-]{36}$/i.test(id || '') || id === u.id) return json({ error: 'Bad request' }, 400, h);
  const adm = await sb(env, '/rest/v1/admins?select=email');
  const tgt = await sb(env, '/rest/v1/profiles?id=eq.' + id + '&select=email');
  const em = ((tgt.data && tgt.data[0] && tgt.data[0].email) || '').toLowerCase();
  if ((adm.data || []).some(x => (x.email || '').toLowerCase() === em)) return json({ error: 'Cannot delete an admin.' }, 409, h);
  for (const bucket of ['uploads', 'deliveries']) {
    const files = await listAll(env, bucket, id);
    for (let i = 0; i < files.length; i += 100)
      await fetch(env.SUPABASE_URL + '/storage/v1/object/' + bucket, { method: 'DELETE', headers: hdr(env), body: JSON.stringify({ prefixes: files.slice(i, i + 100) }) });
  }
  await sb(env, '/rest/v1/audit_log', { method: 'POST', headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ admin_email: u.email, action: 'delete_client_data', target: id }) });
  const d = await fetch(env.SUPABASE_URL + '/auth/v1/admin/users/' + id, { method: 'DELETE', headers: hdr(env) });
  if (!d.ok) return json({ error: 'Could not delete the login.' }, 502, h);
  return json({ status: 'deleted' }, 200, h);
}
