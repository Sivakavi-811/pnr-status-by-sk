const http = require('http'), fs = require('fs'), path = require('path');
const HOST = 'irctc-indian-railway-pnr-status.p.rapidapi.com';
const KEY = process.env.RAPIDAPI_KEY, PORT = process.env.PORT || 3000;
const hits = new Map();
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
  if (req.method !== 'POST' || url !== '/api/pnr') return json(res, 404, { error: 'Not found' });

  // 10 lookups a minute per visitor protects your API quota
  const ip = (req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress, n = (hits.get(ip) || 0) + 1;
  hits.set(ip, n);
  if (n > 10) return json(res, 429, { error: 'Too many checks. Wait a minute and try again.' });

  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 200) return json(res, 413, { error: 'Request too large' });
  }
  let pnr;
  try { pnr = String(JSON.parse(raw).pnr); } catch { pnr = ''; }
  if (!/^\d{10}$/.test(pnr)) return json(res, 400, { error: 'Enter a 10-digit PNR number.' });
  if (!KEY) return json(res, 500, { error: 'API key is missing. Add it to the .env file and restart.' });

  try {
    const r = await fetch(`https://${HOST}/getPNRStatus/${pnr}`, {
      headers: { 'x-rapidapi-key': KEY, 'x-rapidapi-host': HOST },
      signal: AbortSignal.timeout(15000)
    });
    const body = await r.json();
    if (!r.ok || !body.success || !body.data) {
      console.error('Provider error', r.status, body.message || '');
      return json(res, 502, { error: 'No result for this PNR. Check the number or try again shortly.' });
    }
    json(res, 200, body.data);
  } catch (e) {
    console.error(e.message);
    json(res, 502, { error: 'The status service did not respond. Try again.' });
  }
}).listen(PORT, () => console.log(`PNR Status by SK: http://localhost:${PORT}`));
