// Chạy trên GitHub Actions: kho truyện lớn (tools/kho.json, ~900 bộ).
// Mỗi lần chạy chỉ làm một phần trong giới hạn thời gian, để vài ngày là đủ:
// - liệt kê thư mục Drive chưa có (bộ "Đang ra" quét lại sau 7 ngày) -> data/src2.json
// - tìm bìa cho bộ chưa có (bộ không thấy thì thử lại sau 10 ngày) -> covers/<dòng>.jpg
import fs from 'node:fs';

const input = JSON.parse(fs.readFileSync('tools/kho.json', 'utf8'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const UA = 'manga-reader-scraper/1.0 (github.com/spidshadow/manga)';
const natural = (a, b) => a.n.localeCompare(b.n, undefined, { numeric: true, sensitivity: 'base' });
const T0 = Date.now(), DRIVE_MIN = +(process.env.KHO_DRIVE_MIN || 25), COVER_MIN = +(process.env.KHO_COVER_MIN || 45);
const old = fs.existsSync('data/src2.json') ? JSON.parse(fs.readFileSync('data/src2.json', 'utf8')) : {};
const out = { gen: new Date().toISOString(), drive: old.drive || {}, seen: old.seen || {}, covers: old.covers || {}, tried: old.tried || {} };
const log = [];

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
      if (depth < 3) { await sleep(250); const sub = await driveFolder(m[1], depth + 1); items.push({ n, d: 1, id: m[1], c: sub.c || [], err: sub.err }); }
    } else items.push({ n, id: m[1] });
  }
  return { c: items.sort(natural) };
}

// ---------- Drive ----------
let nd = 0;
for (const it of input) {
  if (Date.now() - T0 > DRIVE_MIN * 60e3) { log.push('drive: hết giờ, lần sau làm tiếp'); break; }
  const id = it.drive[0].id, have = out.drive[id] && !out.drive[id].err;
  const stale = it.st !== 'Đã full' && Date.now() - Date.parse(out.seen[id] || 0) > 7 * 864e5;
  if (have && !stale) continue;
  let got; try { got = await driveFolder(id); } catch (e) { got = { err: String(e.message || e) }; }
  if (got.err && have) { log.push(`drive ${it.r}: lỗi, giữ bản cũ`); continue; }
  out.drive[id] = got; out.seen[id] = out.gen; nd++;
  log.push(`drive ${it.r} ${it.t}: ${got.err || got.c.length + ' mục'}`);
}

// ---------- Bìa ----------
const norm = s => (s || '').normalize('NFKC').toLowerCase().replace(/[’'`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function names(it) {
  const s = new Set();
  const add = x => { x = (x || '').trim(); if (norm(x).length >= 3) s.add(x); };
  add(it.t); add(it.t.replace(/\s*\(.*?\)\s*/g, ' '));
  for (const p of it.t.replace(/\s*\(.*?\)\s*/g, ' ').split(' - ')) add(p);
  for (const a of it.alt || []) add(a);
  return [...s];
}
async function getJSON(u) {
  for (let t = 0; t < 3; t++) {
    const r = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (r.status === 429) { await sleep(4000); continue; }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  throw new Error('429');
}
async function save(url, file) {
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length < 3000) throw new Error('ảnh quá nhỏ');
  fs.writeFileSync(file, b);
}
// Chỉ nhận bìa khi tên khớp đúng và chỉ có một bộ khớp, để tránh bìa nhầm.
async function findCover(it) {
  const want = new Set(names(it).map(norm)), cands = [];
  for (const q of names(it).slice(0, 4)) {
    let j; try { j = await getJSON('https://api.mangadex.org/manga?limit=10&includes[]=cover_art&title=' + encodeURIComponent(q) + ['safe', 'suggestive', 'erotica'].map(x => '&contentRating[]=' + x).join('')); } catch (e) { continue; }
    await sleep(300);
    for (const m of j.data || []) {
      if (cands.some(c => c.id === m.id)) continue;
      const all = [...Object.values(m.attributes.title || {}), ...(m.attributes.altTitles || []).flatMap(o => Object.values(o))];
      const cv = (m.relationships || []).find(x => x.type === 'cover_art');
      if (cv?.attributes?.fileName && all.some(x => want.has(norm(x))))
        cands.push({ src: 'mangadex', id: m.id, name: m.attributes.title.en || Object.values(m.attributes.title)[0], url: `https://uploads.mangadex.org/covers/${m.id}/${cv.attributes.fileName}.512.jpg` });
    }
  }
  if (cands.length === 1) return cands[0];
  if (cands.length) return null;
  for (const q of names(it).slice(0, 3)) {
    let j; try { j = await getJSON('https://api.jikan.moe/v4/manga?limit=10&q=' + encodeURIComponent(q)); } catch (e) { await sleep(1500); continue; }
    await sleep(1200);
    for (const m of j.data || []) {
      const all = [m.title, m.title_english, m.title_japanese, ...(m.title_synonyms || []), ...(m.titles || []).map(x => x.title)];
      const img = m.images?.jpg?.large_image_url || m.images?.jpg?.image_url;
      if (img && all.some(x => want.has(norm(x))) && !cands.some(c => c.id === m.mal_id)) cands.push({ src: 'myanimelist', id: m.mal_id, name: m.title, url: img });
    }
  }
  return cands.length === 1 ? cands[0] : null;
}
let nc = 0;
const T1 = Date.now();
for (const it of input) {
  if (Date.now() - T1 > COVER_MIN * 60e3) { log.push('bìa: hết giờ, lần sau làm tiếp'); break; }
  if (it.nocv || out.covers[it.r] || fs.existsSync(`covers/${it.r}.jpg`)) continue;
  if (Date.now() - Date.parse(out.tried[it.r] || 0) < 10 * 864e5) continue;
  out.tried[it.r] = out.gen;
  try {
    const c = await findCover(it);
    if (c) { await save(c.url, `covers/${it.r}.jpg`); out.covers[it.r] = { src: c.src, id: c.id, name: c.name }; nc++; }
    log.push(`bìa ${it.r} ${it.t}: ${c ? c.src + ' ' + c.name : 'không thấy'}`);
  } catch (e) { log.push(`bìa ${it.r} ${it.t}: lỗi ${e.message}`); }
}
fs.mkdirSync('data', { recursive: true });
fs.writeFileSync('data/src2.json', JSON.stringify(out));
fs.writeFileSync('data/kho-log.txt', `${out.gen}: quét ${nd} thư mục, thêm ${nc} bìa. Đã có ${Object.keys(out.drive).length}/${input.length} thư mục, ${Object.keys(out.covers).length} bìa.\n` + log.join('\n') + '\n');
console.log(log.slice(-20).join('\n'));
