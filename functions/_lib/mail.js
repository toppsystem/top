// Sends a plain-text email to the owner through Resend (HTTPS, works on Cloudflare).
// Cloudflare variables: RESEND_API_KEY (Secret), OWNER_EMAIL (Text), MAIL_FROM (Text, optional).
export async function mailOwner(env, subject, text) {
  if (!env.RESEND_API_KEY || !env.OWNER_EMAIL) return { sent: false };
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.MAIL_FROM || 'TOPP Alerts <onboarding@resend.dev>', to: [env.OWNER_EMAIL], subject, text }),
    });
    return { sent: r.ok };
  } catch (e) { return { sent: false }; }
}
