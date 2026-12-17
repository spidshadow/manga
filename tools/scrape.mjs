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
const out = { gen: new Date().toISOString(), mega: old.mega || {}, drive: old.drive || {}, covers: old.covers || {}, news: old.news || {}, coverVer: old.coverVer, megaVer: old.megaVer };
if (out.megaVer !== 2) { out.mega = {}; out.megaVer = 2; }
const only = (process.env.ONLY || 'mega,drive,covers').split(',');
const REFRESH = process.env.REFRESH === '1';
// Danh sách "chap" của một cây thư mục: tệp không phải ảnh, hoặc thư mục chứa ảnh trực tiếp.
function leaves(c, pre = '', acc = new Set()) {
  if (!Array.isArray(c)) return acc;
  if (c.some(x => !x.d && IMG.test(x.n))) { acc.add(pre || '.'); }
  for (const x of c) {
    if (x.d) leaves(x.c, pre + '/' + x.n, acc);
    else if (!IMG.test(x.n)) acc.add(pre + '/' + x.n);
  }
  return acc;
}
const keysOf = it => {
  const s = new Set();
  for (const u of it.mega) { const h = (u.match(/folder\/([^#?/]+)/) || [])[1]; const t = out.mega[h]; if (t && !t.err) for (const k of leaves(t.c)) s.add('m' + h + k); }
  for (const L of it.drive.filter(x => x.k === 'f')) { const t = out.drive[L.id]; if (t && !t.err) for (const k of leaves(t.c)) s.add('d' + L.id + k); }
  return s;
};
if (out.coverVer !== 2) { for (const r of Object.keys(out.covers)) fs.rmSync(`covers/${r}.jpg`, { force: true }); out.covers = {}; out.coverVer = 2; }

// ---------- Mega ----------
function megaNode(n) {
  if (n.directory) {
    const c = (n.children || []).map(megaNode).filter(Boolean).sort(natural);
    return { n: n.name || '', d: 1, c };
  }
  const id = n.nodeId || (Array.isArray(n.downloadId) ? n.downloadId[n.downloadId.length - 1] : n.downloadId) || '';
  return { n: n.name || '', h: id, s: n.size || 0, k: n.key ? b64(n.key) : '' };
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
  for (const p of it.cvq || []) add(p);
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
const STOP = new Set(['cốt', 'truyện', 'họa', 'hoạ', 'nguyên', 'tác', 'tranh', 'story', 'art', 'and', 'the']);
const toks = s => new Set(norm(s).split(' ').filter(w => w.length >= 3 && !STOP.has(w)));
function authorOk(it, people) {
  if (!it.au) return null;
  const a = toks(it.au);
  return people.some(p => [...toks(p)].some(w => a.has(w)));
}
let lastCands = [];
// Bìa chọn tay: cvid = 'mangadex:<id>' hoặc 'mal:<id>'
async function pickCover(it) {
  const [src, id] = it.cvid.split(':');
  if (src === 'muimg') return { src: 'mangaupdates', id: it.cvid, name: it.t, people: [], url: `https://cdn.mangaupdates.com/image/${id}` };
  if (src === 'malimg') return { src: 'myanimelist', id: it.cvid, name: it.t, people: [], url: `https://cdn.myanimelist.net/images/manga/${id}l.jpg` };
  if (src === 'mangadex') {
    const j = await getJSON(`https://api.mangadex.org/manga/${id}?includes[]=cover_art&includes[]=author&includes[]=artist`);
    const m = j.data, cv = (m.relationships || []).find(x => x.type === 'cover_art');
    return { src, id, name: m.attributes.title.en || Object.values(m.attributes.title)[0], people: (m.relationships || []).filter(x => x.type === 'author' || x.type === 'artist').map(x => x.attributes?.name || ''), url: `https://uploads.mangadex.org/covers/${id}/${cv.attributes.fileName}.512.jpg` };
  }
  const j = await getJSON(`https://api.jikan.moe/v4/manga/${id}`), m = j.data;
  return { src: 'myanimelist', id, name: m.title, people: (m.authors || []).map(a => a.name), url: m.images?.jpg?.large_image_url || m.images?.jpg?.image_url };
}
// Tìm theo tác giả trên MangaDex: lấy các bộ của tác giả, chọn bộ có tên khớp một trong cvq.
async function byAuthor(it) {
  const want = (it.cvq || [it.t]).map(norm);
  const aj = await getJSON(`https://api.mangadex.org/author?name=${encodeURIComponent(it.cvau)}&limit=10`);
  for (const a of aj.data || []) {
    const mj = await getJSON(`https://api.mangadex.org/manga?authorOrArtist=${a.id}&limit=100&includes[]=cover_art&includes[]=author&includes[]=artist&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica`);
    await sleep(500);
    for (const m of mj.data || []) {
      const tt = [...Object.values(m.attributes.title), ...(m.attributes.altTitles || []).flatMap(o => Object.values(o))].map(norm);
      lastCands.push([0, 'mangadex', m.id, m.attributes.title.en || Object.values(m.attributes.title)[0], a.attributes.name]);
      if (!tt.some(x => want.some(w => x === w || (w.length > 6 && x.startsWith(w))))) continue;
      const cv = m.relationships.find(x => x.type === 'cover_art');
      if (!cv) continue;
      return { src: 'mangadex', id: m.id, name: m.attributes.title.en || Object.values(m.attributes.title)[0], people: [a.attributes.name], url: `https://uploads.mangadex.org/covers/${m.id}/${cv.attributes.fileName}.512.jpg` };
    }
  }
  return null;
}
async function findCover(it) {
  const want = new Set(names(it).map(norm));
  let cands = [];
  for (const q of names(it)) {
    let j;
    try {
      j = await getJSON('https://api.mangadex.org/manga?limit=15&includes[]=cover_art&includes[]=author&includes[]=artist&title=' + encodeURIComponent(q) +
        ['safe', 'suggestive', 'erotica', 'pornographic'].map(x => '&contentRating[]=' + x).join(''));
    } catch (e) { continue; }
    await sleep(300);
    for (const m of j.data || []) {
      if (cands.some(c => c.id === m.id)) continue;
      const all = [...Object.values(m.attributes.title || {}), ...(m.attributes.altTitles || []).flatMap(o => Object.values(o))];
      const exact = all.some(x => want.has(norm(x)));
      const cv = (m.relationships || []).find(x => x.type === 'cover_art');
      if (!cv?.attributes?.fileName) continue;
      const people = (m.relationships || []).filter(x => x.type === 'author' || x.type === 'artist').map(x => x.attributes?.name || '');
      cands.push({ exact, src: 'mangadex', id: m.id, people, name: m.attributes.title.en || Object.values(m.attributes.title)[0], url: `https://uploads.mangadex.org/covers/${m.id}/${cv.attributes.fileName}.512.jpg` });
    }
  }
  for (const q of names(it).slice(0, 5)) {
    let j;
    try { j = await getJSON('https://api.jikan.moe/v4/manga?limit=10&q=' + encodeURIComponent(q)); } catch (e) { await sleep(1500); continue; }
    await sleep(1200);
    for (const m of j.data || []) {
      const all = [m.title, m.title_english, m.title_japanese, ...(m.title_synonyms || []), ...(m.titles || []).map(x => x.title)];
      const exact = all.some(x => want.has(norm(x)));
      if (cands.some(c => c.src === 'myanimelist' && c.id === m.mal_id)) continue;
      const img = m.images?.jpg?.large_image_url || m.images?.jpg?.image_url;
      if (img) cands.push({ exact, src: 'myanimelist', id: m.mal_id, people: (m.authors || []).map(a => a.name), name: m.title, url: img });
    }
  }
  lastCands = cands.slice(0, 16).map(c => [c.exact ? 1 : 0, c.src, c.id, c.name, c.people.join(' / ')]);
  const all = cands; cands = all.filter(c => c.exact);
  if (!cands.length) return null;
  if (it.au) return cands.find(c => authorOk(it, c.people)) || null;
  const md = cands.filter(c => c.src === 'mangadex');
  return md.length === 1 ? md[0] : (!md.length && cands.length === 1 ? cands[0] : null);
}

// ---------- chạy ----------
const log = [];
for (const it of input) {
  const before = REFRESH ? keysOf(it) : null;
  if (only.includes('mega')) for (const u of it.mega) {
    const h = (u.match(/folder\/([^#?/]+)/) || [])[1];
    if (!h || (!REFRESH && out.mega[h] && !out.mega[h].err)) continue;
    const got = await listMega(u); await sleep(800);
    if (got.err && out.mega[h] && !out.mega[h].err) { log.push(`mega ${it.r} ${h}: lỗi, giữ bản cũ`); continue; }
    out.mega[h] = got;
    log.push(`mega ${it.r} ${h}: ${out.mega[h].err || (out.mega[h].c || []).length + ' mục'}`);
  }
  if (only.includes('drive')) for (const L of it.drive.filter(x => x.k === 'f')) {
    if (!REFRESH && out.drive[L.id] && !out.drive[L.id].err) continue;
    let got; try { got = await driveFolder(L.id); } catch (e) { got = { err: String(e.message || e) }; }
    if (got.err && out.drive[L.id] && !out.drive[L.id].err) { log.push(`drive ${it.r} ${L.id}: lỗi, giữ bản cũ`); continue; }
    out.drive[L.id] = got;
    log.push(`drive ${it.r} ${L.id}: ${out.drive[L.id].err || out.drive[L.id].c.length + ' mục'}`);
  }
  if (before && before.size) {
    const add = [...keysOf(it)].filter(k => !before.has(k));
    if (add.length) {
      const nm = add.map(k => k.split('/').pop()).filter(n => n && n !== '.');
      out.news[it.r] = { t: out.gen, n: add.length + (out.news[it.r] && Date.now() - Date.parse(out.news[it.r].t) < 864e5 ? out.news[it.r].n : 0), last: nm.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop() || '' };
      log.push(`mới ${it.r} ${it.t}: +${add.length}`);
    }
  }
  if (only.includes('covers') && !it.cv && !fs.existsSync(`covers/${it.r}.jpg`)) {
    try {
      lastCands = [];
      const c = it.cvid ? await pickCover(it) : it.cvau ? await byAuthor(it) : await findCover(it);
      if (c) { await save(c.url, `covers/${it.r}.jpg`); out.covers[it.r] = { src: c.src, id: c.id, name: c.name }; delete out.cands?.[it.r]; }
      else { out.cands = out.cands || {}; out.cands[it.r] = lastCands; }
      log.push(`bìa ${it.r} ${it.t}: ${c ? c.src + ' ' + c.name + ' / ' + c.people.join(', ') : 'không thấy'}`);
    } catch (e) { log.push(`bìa ${it.r} ${it.t}: lỗi ${e.message}`); }
  }
}
for (const r of Object.keys(out.news)) if (Date.now() - Date.parse(out.news[r].t) > 14 * 864e5) delete out.news[r];
fs.mkdirSync('data', { recursive: true });
fs.writeFileSync('data/src.json', JSON.stringify(out));
fs.writeFileSync('data/log.txt', log.join('\n') + '\n');
console.log(log.join('\n'));
