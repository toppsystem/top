import { settle } from '../_lib/pay.js';

const same = (a, b) => { if (a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0; };

export async function onRequestPost({ request, env }) {
  const raw = await request.text();
  const sig = request.headers.get('x-paystack-signature') || '';
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.PAYSTACK_SECRET), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw));
  const hex = [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('');
  if (!same(hex, sig)) return new Response('bad signature', { status: 401 });
  let e; try { e = JSON.parse(raw); } catch (x) { return new Response('ok'); }
  if (e.event === 'charge.success' && e.data && e.data.reference) {
    const r = await settle(env, e.data.reference);
    if (r.error) return new Response('retry', { status: 500 }); // Paystack will call again
  }
  return new Response('ok');
}

