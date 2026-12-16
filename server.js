const http = require('http'), fs = require('fs'), path = require('path');
const HOST = 'irctc-indian-railway-pnr-status.p.rapidapi.com';
const KEY = process.env.RAPIDAPI_KEY, PORT = process.env.PORT || 3000;
const hits = new Map();
// Paths come from your RapidAPI code snippet, set as environment variables.
// Put {train}, {from}, {to} or {date} where the sample value appears.
const LOOKUPS = {
  between: process.env.PATH_BETWEEN, schedule: process.env.PATH_SCHEDULE,
  coach: process.env.PATH_COACH, info: process.env.PATH_INFO, live: process.env.PATH_LIVE
};
setInterval(() => hits.clear(), 60000).unref();

const json = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};

http.createServer(async (req, res) => {
  const url = req.url.split('?')[0];
  if (req.method === 'GET' && url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return fs.createReadStream(path.join(__dirname, 'public', 'index.html')).pipe(res);
  }
  if (req.method !== 'POST' || !['/api/pnr', '/api/lookup'].includes(url)) return json(res, 404, { error: 'Not found' });

  // 10 lookups a minute per visitor protects your API quota
  const ip = (req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress, n = (hits.get(ip) || 0) + 1;
  hits.set(ip, n);
  if (n > 10) return json(res, 429, { error: 'Too many checks. Wait a minute and try again.' });

  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 200) return json(res, 413, { error: 'Request too large' });
  }
  let q;
  try { q = JSON.parse(raw) || {}; } catch { q = {}; }
  let target;
  if (url === '/api/pnr') {
    if (!/^\d{10}$/.test(q.pnr)) return json(res, 400, { error: 'Enter a 10-digit PNR number.' });
    target = `/getPNRStatus/${q.pnr}`;
  } else {
    const tpl = Object.hasOwn(LOOKUPS, q.type) && LOOKUPS[q.type];
    if (!tpl) return json(res, 501, { error: 'This lookup is not set up yet.' });
    const rules = { train: /^\d{5}$/, from: /^[A-Z]{2,5}$/, to: /^[A-Z]{2,5}$/, date: /^\d{4}-\d{2}-\d{2}$/ };
    let bad = '';
    target = tpl.replace(/\{(train|from|to|date)\}/g, (_, k) => {
      if (!rules[k].test(q[k])) bad = k;
      return q[k];
    });
    if (bad) return json(res, 400, { error: `Check the ${bad} field.` });
  }
  if (!KEY) return json(res, 500, { error: 'API key is missing. Add it to the .env file and restart.' });

  try {
    const r = await fetch(`https://${HOST}${target}`, {
      headers: { 'x-rapidapi-key': KEY, 'x-rapidapi-host': HOST },
      signal: AbortSignal.timeout(15000)
    });
    const body = await r.json();
    if (!r.ok || body.success === false) {
      console.error('Provider error', r.status, body.message || '');
      return json(res, 502, { error: 'No result. Check what you entered or try again shortly.' });
    }
    json(res, 200, body.data ?? body);
  } catch (e) {
    console.error(e.message);
    json(res, 502, { error: 'The status service did not respond. Try again.' });
  }
}).listen(PORT, () => console.log(`PNR Status: http://localhost:${PORT}`));
