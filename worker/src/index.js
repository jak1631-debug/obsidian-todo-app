// Cloudflare Worker: ส่ง Web Push เตือนงานจาก ⏰ ในไฟล์ ToDo/*.md
// Secrets (ตั้งผ่าน Cloudflare): GH_TOKEN (read-only), VAPID_PRIVATE_JWK
const FILES = ['Inbox.md', 'งานเร่ง.md', 'งานดำเนินการ.md', 'ประชุม.md', 'ส่วนตัวและสวน.md', 'งานประจำ.md'];
const PUSH_HOST = /(^|\.)(googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;
const enc = new TextEncoder();

const sha = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const cors = env => ({ 'Access-Control-Allow-Origin': env.ALLOW_ORIGIN, 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Vary': 'Origin' });
const json = (env, data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...cors(env) } });

async function vapidHeader(env, endpoint) {
  const key = await crypto.subtle.importKey('jwk', JSON.parse(env.VAPID_PRIVATE_JWK), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:noreply@example.com' })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${body}`));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${env.VAPID_PUBLIC}`;
}
// ส่ง push แบบไม่มี payload (Service Worker จะมาดึงข้อความจาก /pending เอง)
async function sendPush(env, id, endpoint) {
  const r = await fetch(endpoint, { method: 'POST', headers: { Authorization: await vapidHeader(env, endpoint), TTL: '3600', Urgency: 'high', 'Content-Length': '0' } });
  if (r.status === 404 || r.status === 410) { await env.KV.delete('sub:' + id); await env.KV.delete('msg:' + id); }
  return r.status;
}
async function queue(env, id, item) {
  const cur = JSON.parse((await env.KV.get('msg:' + id)) || '[]'); cur.push(item);
  await env.KV.put('msg:' + id, JSON.stringify(cur.slice(-10)), { expirationTtl: 3600 });
}
async function subs(env) {
  const { keys } = await env.KV.list({ prefix: 'sub:' });
  return (await Promise.all(keys.map(async k => ({ id: k.name.slice(4), endpoint: JSON.parse(await env.KV.get(k.name)).endpoint })))).filter(Boolean);
}

async function ghFile(env, name) {
  const path = [env.FOLDER, name].map(encodeURIComponent).join('/');
  const r = await fetch(`https://api.github.com/repos/${env.REPO}/contents/${path}?ref=${encodeURIComponent(env.BRANCH)}`, {
    headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github.raw+json', 'User-Agent': 'todo-push-worker' },
  });
  return r.ok ? r.text() : '';
}

async function runReminders(env) {
  const list = await subs(env);
  if (!list.length) return;
  const now = Date.now(), off = (Number(env.TZ_OFFSET) || 7) * 3600e3;
  for (const f of FILES) {
    const text = await ghFile(env, f);
    for (const line of text.split('\n')) {
      const m = line.match(/^\s*- \[ \]\s*(.*)$/);
      const t = m && line.match(/⏰\uFE0F?\s*(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/u);
      if (!t) continue;
      const ts = Date.UTC(+t[1], +t[2] - 1, +t[3], +t[4], +t[5]) - off;
      if (ts > now || ts < now - 15 * 60e3) continue; // เตือนเมื่อถึงเวลา (ชดเชยได้ 15 นาที)
      const key = 'sent:' + await sha(f + line);
      if (await env.KV.get(key)) continue;
      const title = m[1].split(' | ')[0].trim();
      const item = { title: '⏰ ' + title, body: `ถึงเวลาเตือน ${t[4]}:${t[5]} • ${f.replace('.md', '')}`, tag: key };
      for (const s of list) { await queue(env, s.id, item); await sendPush(env, s.id, s.endpoint); }
      await env.KV.put(key, '1', { expirationTtl: 2 * 86400 });
    }
  }
}

export default {
  async scheduled(_e, env, ctx) { ctx.waitUntil(runReminders(env)); },
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors(env) });
    try {
      if (url.pathname === '/subscribe' && req.method === 'POST') {
        const b = await req.json(), ep = new URL(b.endpoint);
        if (ep.protocol !== 'https:' || !PUSH_HOST.test(ep.hostname)) return json(env, { error: 'bad endpoint' }, 400);
        if ((await env.KV.list({ prefix: 'sub:' })).keys.length >= 20) return json(env, { error: 'too many' }, 429);
        await env.KV.put('sub:' + await sha(b.endpoint), JSON.stringify({ endpoint: b.endpoint }));
        return json(env, { ok: true });
      }
      if (url.pathname === '/pending') {
        const id = await sha(url.searchParams.get('e') || ''), items = JSON.parse((await env.KV.get('msg:' + id)) || '[]');
        await env.KV.delete('msg:' + id);
        return json(env, items);
      }
      if (url.pathname === '/test' && req.method === 'POST') {
        const { endpoint } = await req.json(), id = await sha(endpoint);
        if (!(await env.KV.get('sub:' + id))) return json(env, { error: 'not subscribed' }, 404);
        await queue(env, id, { title: '🔔 ทดสอบแจ้งเตือน', body: 'ระบบเตือนงานทำงานปกติ', tag: 'test' });
        return json(env, { status: await sendPush(env, id, endpoint) });
      }
    } catch (e) { return json(env, { error: String(e.message || e) }, 500); }
    return json(env, { name: 'todo-push-worker' });
  },
};
