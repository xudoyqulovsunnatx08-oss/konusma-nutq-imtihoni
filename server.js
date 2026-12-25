// Statik fayl serveri + baholash uchun /api/score (Railway yoki boshqa Node hostlar uchun).
// Tashqi kutubxona kerak emas (Node 18+).
const http = require('http');
const fs = require('fs');
const path = require('path');
const { KONUSMA_SCORING_PROMPT } = require('./scoring-prompt.js');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

/* ---------- /api/score ---------- */
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 3600000);
  if (recent.length >= 30) {
    hits.set(ip, recent);
    return true;
  }
  recent.push(now);
  hits.set(ip, recent);
  return false;
}

function readBody(req, limit = 300000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('too large'));
        req.destroy();
      } else {
        chunks.push(c);
      }
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handleScore(req, res) {
  const send = (code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(obj));
  };
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return send(501, { error: 'no_key' });

  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (rateLimited(ip)) return send(429, { error: 'rate_limited' });

  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch (e) {
    return send(400, { error: 'bad_request' });
  }
  if (!body || !Array.isArray(body.sections)) return send(400, { error: 'bad_request' });

  const sections = body.sections.slice(0, 12).map((s) => ({
    id: String(s.id || '').slice(0, 80),
    label: String(s.label || '').slice(0, 120),
    questions: (Array.isArray(s.questions) ? s.questions : []).slice(0, 4).map((q) => String(q).slice(0, 400)),
    transcript: String(s.transcript || '').slice(0, 4000),
  }));

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 3000,
        system: KONUSMA_SCORING_PROMPT,
        messages: [{ role: 'user', content: JSON.stringify({ sections }) }],
      }),
    });
    const data = await r.json();
    if (!r.ok) {
      console.error('Anthropic xatosi:', JSON.stringify(data));
      return send(502, { error: 'upstream' });
    }
    const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    return send(200, { text });
  } catch (e) {
    console.error('Baholashda xato:', e);
    return send(502, { error: 'upstream' });
  }
}

/* ---------- server ---------- */
http.createServer((req, res) => {
  const urlPath = decodeURIComponent(req.url.split('?')[0]);

  if (urlPath === '/api/score') {
    if (req.method === 'POST') {
      handleScore(req, res);
    } else {
      res.writeHead(405);
      res.end();
    }
    return;
  }

  const filePath = path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath);

  // path traversal'dan himoya
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end("Ruxsat yo'q");
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 — sahifa topilmadi');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(PORT, () => {
  console.log(`Server ${PORT}-portda ishga tushdi (baholash: ${process.env.ANTHROPIC_API_KEY ? 'yoqilgan' : 'API kalit yo\u2018q'})`);
});
