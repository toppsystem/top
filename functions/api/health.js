// Open /api/health in the browser: {"ok":true} means Cloudflare is running your functions.
export const onRequest = () => new Response(JSON.stringify({ ok: true, time: new Date().toISOString() }),
  { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
