import express from 'express';
import fetch from 'node-fetch';
import { v4 as uuidv4 } from 'uuid';
import { spawn } from 'child_process';
import path from 'path';
import fs from 'fs';
import cors from 'cors';
import cheerio from 'cheerio';
import crypto from 'crypto';

const __dirname = process.cwd();
const app = express();
app.use(cors());
app.use(express.json());

const PUBLIC = path.join(__dirname, 'public');
const STREAMS = path.join(__dirname, 'streams');
if (!fs.existsSync(STREAMS)) fs.mkdirSync(STREAMS, { recursive: true });

app.use('/', express.static(PUBLIC));

// SWF proxy - fetches the SWF and returns it with permissive CORS
app.get('/swf-proxy', async (req, res) => {
  const url = req.query.url;
  if (!url) return res.status(400).send('Missing url query param.');
  try {
    const r = await fetch(url);
    if (!r.ok) return res.status(502).send('Upstream fetch failed: ' + r.status);
    res.setHeader('Content-Type', 'application/x-shockwave-flash');
    res.setHeader('Access-Control-Allow-Origin', '*');
    const buffer = await r.arrayBuffer();
    res.send(Buffer.from(buffer));
  } catch (err) {
    console.error(err);
    res.status(500).send('Error fetching: ' + err.message);
  }
});

// Archive fetch: only allow web.archive.org to avoid SSRF
function resolveUrl(base, href) {
  try { return new URL(href, base).toString(); } catch (e) { return null; }
}

app.get('/archive/fetch', async (req, res) => {
  const url = req.query.url;
  if (!url) return res.status(400).json({ error: 'Missing url' });
  if (!url.startsWith('https://web.archive.org/')) return res.status(400).json({ error: 'Only web.archive.org URLs allowed' });
  try {
    const r = await fetch(url);
    if (!r.ok) return res.status(502).json({ error: 'Upstream fetch failed', status: r.status });
    const html = await r.text();
    const $ = cheerio.load(html);
    const found = new Set();

    const tags = ['object','embed','param','video','source','audio','a','link','script'];
    tags.forEach(tag => {
      $(tag).each((i, el) => {
        const t = $(el);
        ['data','src','href','value','codebase'].forEach(attr => {
          const v = t.attr(attr);
          if (v) {
            const abs = resolveUrl(url, v);
            if (abs) found.add(abs);
          }
        });
        if (t.is('param') && t.attr('value')) {
          const abs = resolveUrl(url, t.attr('value'));
          if (abs) found.add(abs);
        }
      });
    });

    // scan raw HTML for urls (rtmp/http)
    const urlPattern = /(?:(?:https?|ftp|rtmp):\/\/)[^\s'"<>]+/ig;
    let m;
    while ((m = urlPattern.exec(html)) !== null) {
      const abs = resolveUrl(url, m[0]);
      if (abs) found.add(abs);
    }

    const exts = ['.swf', '.flv', '.mp4', '.m3u8', '.f4v', '.mp3'];
    const candidates = [...found].filter(u => {
      const lower = u.toLowerCase();
      return exts.some(e => lower.includes(e)) || lower.startsWith('rtmp://') || lower.includes('player') || lower.includes('netconnection') || lower.includes('netstream');
    });

    res.json({ page: url, candidates });
  } catch (err) {
    console.error('archive/fetch error', err);
    res.status(500).json({ error: err.message });
  }
});

// Inspect SWF partial bytes
app.get('/swf/inspect', async (req, res) => {
  const url = req.query.url;
  const bytes = Number(req.query.bytes) || 64 * 1024;
  if (!url) return res.status(400).json({ error: 'Missing url' });
  try {
    const parsed = new URL(url);
    if (!(parsed.hostname.endsWith('web.archive.org') || parsed.hostname.endsWith('archive.org'))) {
      return res.status(400).json({ error: 'Only archive.org URLs allowed for inspection by default' });
    }
    const r = await fetch(url, { headers: { Range: `bytes=0-${bytes-1}` } });
    if (!(r.status >= 200 && r.status < 300)) {
      const txt = await r.text().catch(() => null);
      return res.json({ status: r.status, headers: Object.fromEntries(r.headers), snippet: txt ? txt.slice(0,200) : null });
    }
    const arrayBuf = await r.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    const sig = buf.slice(0,3).toString('utf8');
    const version = buf.length >= 4 ? buf.readUInt8(3) : null;
    let fileLength = null;
    if (buf.length >= 8) fileLength = buf.readUInt32LE(4);
    const hasDoABC = buf.includes(Buffer.from('DoABC'));
    const ruffleGuess = hasDoABC ? 'AS3 likely — Ruffle support limited today' : 'AS1/AS2 likely — Ruffle may work better';
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    res.json({ url, status: r.status, headers: Object.fromEntries(r.headers), snippet_length: buf.length, swf: { signature: sig, version, fileLength }, hasDoABC, ruffleGuess, partialSha256: sha256, sampleHex: buf.slice(0,128).toString('hex') });
  } catch (err) {
    console.error('swf/inspect error', err);
    res.status(500).json({ error: err.message });
  }
});

// Map of running ffmpeg jobs: id -> { proc, dir }
const jobs = {};

// Start proxy: spawn ffmpeg to convert RTMP/FLV/MP4 -> HLS
app.post('/proxy/start', async (req, res) => {
  const { url } = req.body || req.query;
  if (!url) return res.status(400).json({ error: 'Missing url' });
  const id = uuidv4();
  const dir = path.join(STREAMS, id);
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, 'index.m3u8');

  const args = [
    '-y',
    '-i', url,
    '-c:v', 'copy',
    '-c:a', 'copy',
    '-f', 'hls',
    '-hls_time', '4',
    '-hls_list_size', '6',
    '-hls_flags', 'delete_segments+omit_endlist',
    out
  ];

  console.log('spawning ffmpeg', args.join(' '));
  const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stderr.on('data', d => console.log(`[ffmpeg ${id}] ${d.toString()}`));
  proc.on('exit', (code, sig) => {
    console.log(`ffmpeg ${id} exited code=${code} sig=${sig}`);
    delete jobs[id];
  });

  jobs[id] = { proc, dir };
  const playlistUrl = `/streams/${id}/index.m3u8`;
  res.json({ id, playlist: playlistUrl });
});

// Stop and cleanup a job
app.post('/proxy/stop', (req, res) => {
  const { id } = req.body || req.query;
  if (!id || !jobs[id]) return res.status(404).json({ error: 'job not found' });
  try {
    jobs[id].proc.kill('SIGINT');
    delete jobs[id];
    res.json({ stopped: id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Serve HLS static files
app.use('/streams', express.static(STREAMS, { index: false }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
