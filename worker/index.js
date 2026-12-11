// Posso Worker: serves the game (posso/ static assets) and a tiny bug/feedback endpoint.
//
//   POST /api/feedback        {kind, message, name, details} -> saves the report (and emails it if set up)
//   GET  /api/feedback?key=…  private list of recent reports (key = the FEEDBACK_ADMIN_KEY secret)
//
// Settings (Cloudflare dashboard > Workers > posso > Settings > Variables and secrets):
//   FEEDBACK_ADMIN_KEY  secret  any long password; needed to read reports
//   FEEDBACK_TO         secret  optional: your email address, to get each report by email
//   FEEDBACK_FROM       text    optional: sender on your domain, e.g. feedback@yourdomain.com
// Email also needs the domain onboarded to Cloudflare Email Service and the send_email
// binding "EMAIL" added to wrangler.jsonc. Without it, reports are still saved.

const KINDS = ['Bug', 'Idea', 'Other'];
const ALLOWED_ORIGINS = ['https://cianweeresinghe-sudo.github.io'];
const MAX_PER_HOUR = 10;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/api/feedback') {
      const cors = corsHeaders(req, url);
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
      if (req.method === 'POST') return withHeaders(await saveReport(req, env), cors);
      if (req.method === 'GET') return listReports(url, env);
      return json({ ok: false, error: 'method' }, 405);
    }
    if (url.pathname.startsWith('/api/')) return json({ ok: false, error: 'not found' }, 404);
    return env.ASSETS.fetch(req);
  },
};

function corsHeaders(req, url) {
  const o = req.headers.get('Origin');
  if (!o || o === url.origin || !ALLOWED_ORIGINS.includes(o)) return {};
  return { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Accept', Vary: 'Origin' };
}
function withHeaders(res, h) { for (const [k, v] of Object.entries(h)) res.headers.set(k, v); return res; }
function json(obj, status = 200) { return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }); }
const clip = (v, n) => String(v == null ? '' : v).slice(0, n).trim();

async function saveReport(req, env) {
  if (!env.FEEDBACK) return json({ ok: false, error: 'storage not set up' }, 503);
  let body;
  try { body = await req.json(); } catch { return json({ ok: false, error: 'bad json' }, 400); }
  const message = clip(body.message, 4000);
  if (!message) return json({ ok: false, error: 'empty' }, 400);
  const report = {
    at: new Date().toISOString(),
    kind: KINDS.includes(body.kind) ? body.kind : 'Other',
    name: clip(body.name, 40),
    message,
    details: clip(body.details, 2000),
    country: (req.cf && req.cf.country) || '',
  };
  // light rate limit per IP (hashed, never stored raw)
  const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
  const ipKey = 'rl:' + (await sha(ip)).slice(0, 16) + ':' + Math.floor(Date.now() / 3600000);
  const n = parseInt((await env.FEEDBACK.get(ipKey)) || '0', 10);
  if (n >= MAX_PER_HOUR) return json({ ok: false, error: 'too many' }, 429);
  await env.FEEDBACK.put(ipKey, String(n + 1), { expirationTtl: 3700 });
  // newest first when listed: key sorts by inverted time
  const key = 'r:' + String(9e15 - Date.now()).padStart(16, '0') + ':' + crypto.randomUUID().slice(0, 8);
  await env.FEEDBACK.put(key, JSON.stringify(report));
  let emailed = false;
  if (env.EMAIL && env.FEEDBACK_TO && env.FEEDBACK_FROM) {
    try {
      await env.EMAIL.send({
        from: { email: env.FEEDBACK_FROM, name: 'Posso feedback' },
        to: env.FEEDBACK_TO,
        subject: `Posso ${report.kind.toLowerCase()}${report.name ? ' from ' + report.name : ''}: ${message.slice(0, 60).replace(/\s+/g, ' ')}`,
        text: `${message}\n\n---\nFrom: ${report.name || '(no name)'}${report.country ? ' · ' + report.country : ''}\n${report.at}\n${report.details}`,
      });
      emailed = true;
    } catch (e) { console.log('feedback email failed', e && (e.code || e.message)); }
  }
  return json({ ok: true, emailed });
}

async function listReports(url, env) {
  const key = url.searchParams.get('key') || '';
  if (!env.FEEDBACK_ADMIN_KEY || !env.FEEDBACK || !(await same(key, env.FEEDBACK_ADMIN_KEY))) return json({ ok: false, error: 'forbidden' }, 403);
  const list = await env.FEEDBACK.list({ prefix: 'r:', limit: 200 });
  const reports = (await Promise.all(list.keys.map(k => env.FEEDBACK.get(k.name, 'json')))).filter(Boolean);
  if (url.searchParams.get('format') === 'json') return json({ ok: true, reports });
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const rows = reports.map(r => `<article><h2><span class="k ${esc(r.kind)}">${esc(r.kind)}</span> ${esc(r.name || 'Anonymous')} <time>${esc(r.at.replace('T', ' ').slice(0, 16))} UTC${r.country ? ' · ' + esc(r.country) : ''}</time></h2><p>${esc(r.message)}</p><pre>${esc(r.details)}</pre></article>`).join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Posso feedback (${reports.length})</title>
<style>body{font:16px/1.45 system-ui,sans-serif;background:#1d3b2c;color:#f6ecd4;margin:0;padding:16px;max-width:760px;margin:auto}h1{font-size:20px}article{background:#f6ecd4;color:#2a1c12;border-radius:10px;padding:12px 14px;margin:12px 0}h2{font-size:15px;margin:0 0 6px}time{font-weight:400;color:#7a6650;font-size:13px}p{white-space:pre-wrap;margin:6px 0}pre{white-space:pre-wrap;font-size:12px;color:#6b6157;background:#efe3c8;padding:6px;border-radius:6px;margin:0}.k{display:inline-block;padding:1px 8px;border-radius:9px;background:#f2c14e;font-size:12px}.k.Bug{background:#d9473b;color:#fff}</style></head>
<body><h1>Posso feedback · ${reports.length} report${reports.length === 1 ? '' : 's'}</h1>${rows || '<p>No reports yet.</p>'}</body></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
}

async function sha(s) { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join(''); }
async function same(a, b) { return (await sha(a)) === (await sha(b)); }
