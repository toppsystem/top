// functions/_middleware.js
// Runs before every /api/* function. It does two jobs:
//  1) answers the browser's CORS "preflight" (OPTIONS) check, which a call with
//     an Authorization header always triggers when the page is on another address
//  2) adds the CORS headers to every /api/* reply (only for origins you list)
// Origins come from the ALLOWED_ORIGINS variable in Cloudflare. No secrets here.

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/")) return next();

  const origin = request.headers.get("Origin") || "";

  // TEMPORARY debug route: open /api/cors-debug in the browser. Shows only origin names, no secrets.
  if (url.pathname === "/api/cors-debug") {
    const list = String(env.ALLOWED_ORIGINS || "").split(/[\s,]+/).map((x) => x.trim().replace(/\/+$/, "")).filter(Boolean);
    return new Response(JSON.stringify({
      middleware_live: true,
      allowed_origins_variable_found: !!env.ALLOWED_ORIGINS,
      allowed_origins_parsed: list,
      github_io_matches: list.includes("https://toppsystem.github.io"),
      has_service_key: !!env.SUPABASE_SERVICE_KEY,
      has_paystack_secret: !!env.PAYSTACK_SECRET,
      has_supabase_url: !!env.SUPABASE_URL,
      has_anon_key: !!env.SUPABASE_ANON_KEY,
      has_site_url: !!env.SITE_URL
    }, null, 2), { headers: { "Content-Type": "application/json" } });
  }
  const allowed = String(env.ALLOWED_ORIGINS || "")
    .split(/[\s,]+/)
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  const ok = !!origin && allowed.includes(origin);

  const cors = ok
    ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Max-Age": "86400",
        "Vary": "Origin",
      }
    : {};

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }

  let res;
  try {
    res = await next();
  } catch (e) {
    res = new Response(
      JSON.stringify({ error: "Server error", detail: String((e && e.message) || e).slice(0, 200) }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
  const out = new Response(res.body, res);
  Object.keys(cors).forEach((k) => out.headers.set(k, cors[k]));
  return out;
}
