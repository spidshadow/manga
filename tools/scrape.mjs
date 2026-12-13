// Chạy trên GitHub Actions: liệt kê chap trong thư mục Mega và Drive, tìm bìa thật cho bộ chưa có bìa.
// Kết quả: data/src.json (danh sách chap) và covers/<dòng>.jpg (bìa).
import fs from 'node:fs';
import { File } from 'megajs';

const input = JSON.parse(fs.readFileSync('tools/input.json', 'utf8'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const UA = 'manga-reader-scraper/1.0 (github.com/spidshadow/manga)';
const IMG = /\.(jpe?g|png|webp|gif|avif)$/i;
const natural = (a, b) => a.n.localeCompare(b.n, undefined, { numeric: true, sensitivity: 'base' });
const b64 = buf => Buffer.from(buf).toString('base64url');

const old = fs.existsSync('data/src.json') ? JSON.parse(fs.readFileSync('data/src.json', 'utf8')) : {};
const out = { gen: new Date().toISOString(), mega: old.mega || {}, drive: old.drive || {}, covers: old.covers || {} };
const only = (process.env.ONLY || 'mega,drive,covers').split(',');

// ---------- Mega ----------
function megaNode(n) {
  if (n.directory) {
    const c = (n.children || []).map(megaNode).filter(Boolean).sort(natural);
    return { n: n.name || '', d: 1, c };
  }
  return { n: n.name || '', h: n.nodeId, s: n.size || 0, k: n.key ? b64(n.key) : '' };
}
async function listMega(url) {
  const m = url.match(/mega\.nz\/folder\/([^#?/]+)#([^/?]+)/);
  if (!m) return { err: 'link lạ' };
  for (let t = 0; t < 3; t++) {
    try {
      const f = File.fromURL(url);
      await f.loadAttributes();
      const root = megaNode(f);
      return { h: m[1], c: root.c, n: root.n };
    } catch (e) {
      if (t === 2) return { h: m[1], err: String(e.message || e).slice(0, 200) };
      await sleep(5000 * (t + 1));
    }
  }
}

// ---------- Drive (thư mục công khai, không cần khoá API) ----------
async function driveFolder(id, depth = 0) {
  const r = await fetch(`https://drive.google.com/embeddedfolderview?id=${id}`, { headers: { 'User-Agent': UA } });
  if (!r.ok) return { err: 'HTTP ' + r.status };
  const html = await r.text();
  const items = [];
  const re = /<div class="flip-entry" id="entry-([\w-]+)"[\s\S]*?<a href="([^"]+)"[\s\S]*?<div class="flip-entry-title">([\s\S]*?)<\/div>/g;
  let m;
  while ((m = re.exec(html))) {
    const n = m[3].replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();
    if (m[2].includes('/folders/')) {
      if (depth < 3) { await sleep(300); const sub = await driveFolder(m[1], depth + 1); items.push({ n, d: 1, id: m[1], c: sub.c || [], err: sub.err }); }
    } else items.push({ n, id: m[1] });
  }
  return { c: items.sort(natural) };
}

// ---------- Bìa ----------
const norm = s => (s || '').normalize('NFKC').toLowerCase().replace(/[’'`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function names(it) {
  const s = new Set();
  const add = x => { x = (x || '').replace(/\(manga\)/i, '').trim(); if (x) s.add(x); };
  add(it.t);
  add(it.t.replace(/\s*\(.*?\)\s*/g, ' '));
  for (const m of it.t.matchAll(/\(([^)]+)\)/g)) add(m[1]);
  for (const a of it.alt || []) for (const p of a.split(/\s*;\s*/)) add(p);
  return [...s].filter(x => norm(x).length >= 2);
}
async function getJSON(u) {
  for (let t = 0; t < 3; t++) {
    const r = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (r.status === 429) { await sleep(4000); continue; }
    if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + u);
    return r.json();
  }
  throw new Error('429 ' + u);
}
async function save(url, file) {
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length < 3000) throw new Error('ảnh quá nhỏ');
  fs.writeFileSync(file, b);
}
async function findCover(it) {
  const want = new Set(names(it).map(norm));
  for (const q of names(it)) {
    const u = 'https://api.mangadex.org/manga?limit=10&includes[]=cover_art&title=' + encodeURIComponent(q) +
      ['safe', 'suggestive', 'erotica', 'pornographic'].map(x => '&contentRating[]=' + x).join('');
    const j = await getJSON(u); await sleep(300);
    for (const m of j.data || []) {
      const all = [...Object.values(m.attributes.title || {}), ...(m.attributes.altTitles || []).flatMap(o => Object.values(o))];
      if (!all.some(x => want.has(norm(x)))) continue;
      const cv = (m.relationships || []).find(x => x.type === 'cover_art');
      if (!cv?.attributes?.fileName) continue;
      return { src: 'mangadex', id: m.id, name: m.attributes.title.en || Object.values(m.attributes.title)[0], url: `https://uploads.mangadex.org/covers/${m.id}/${cv.attributes.fileName}.512.jpg` };
    }
  }
  for (const q of names(it)) {
    const j = await getJSON('https://api.jikan.moe/v4/manga?limit=10&q=' + encodeURIComponent(q)); await sleep(1200);
    for (const m of j.data || []) {
      const all = [m.title, m.title_english, m.title_japanese, ...(m.title_synonyms || []), ...(m.titles || []).map(x => x.title)];
      if (!all.some(x => want.has(norm(x)))) continue;
      const img = m.images?.jpg?.large_image_url || m.images?.jpg?.image_url;
      if (img) return { src: 'myanimelist', id: m.mal_id, name: m.title, url: img };
    }
  }
  return null;
}

// ---------- chạy ----------
const log = [];
for (const it of input) {
  if (only.includes('mega')) for (const u of it.mega) {
    const h = (u.match(/folder\/([^#?/]+)/) || [])[1];
    if (!h || (out.mega[h] && !out.mega[h].err)) continue;
    out.mega[h] = await listMega(u); await sleep(800);
    log.push(`mega ${it.r} ${h}: ${out.mega[h].err || (out.mega[h].c || []).length + ' mục'}`);
  }
  if (only.includes('drive')) for (const L of it.drive.filter(x => x.k === 'f')) {
    if (out.drive[L.id] && !out.drive[L.id].err) continue;
    try { out.drive[L.id] = await driveFolder(L.id); } catch (e) { out.drive[L.id] = { err: String(e.message || e) }; }
    log.push(`drive ${it.r} ${L.id}: ${out.drive[L.id].err || out.drive[L.id].c.length + ' mục'}`);
  }
  if (only.includes('covers') && !it.cv && !fs.existsSync(`covers/${it.r}.jpg`)) {
    try {
      const c = await findCover(it);
      if (c) { await save(c.url, `covers/${it.r}.jpg`); out.covers[it.r] = { src: c.src, id: c.id, name: c.name }; }
      log.push(`bìa ${it.r} ${it.t}: ${c ? c.src + ' ' + c.name : 'không thấy'}`);
    } catch (e) { log.push(`bìa ${it.r} ${it.t}: lỗi ${e.message}`); }
  }
}
fs.mkdirSync('data', { recursive: true });
fs.writeFileSync('data/src.json', JSON.stringify(out));
fs.writeFileSync('data/log.txt', log.join('\n') + '\n');
console.log(log.join('\n'));
