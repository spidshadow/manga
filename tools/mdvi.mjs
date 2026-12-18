// Chạy trên GitHub Actions: tìm bộ nào có bản dịch tiếng Việt trên MangaDex, ghi data/mdvi.json.
// Chỉ ghi id MangaDex và số chap tiếng Việt để trang hiện link mở MangaDex, không tải trang truyện.
import fs from 'node:fs';

const input = JSON.parse(fs.readFileSync('tools/input.json', 'utf8'));
const src = fs.existsSync('data/src.json') ? JSON.parse(fs.readFileSync('data/src.json', 'utf8')) : {};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const UA = 'manga-reader-scraper/1.0 (github.com/spidshadow/manga)';
const norm = s => (s || '').normalize('NFKC').toLowerCase().replace(/[’'`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const STOP = new Set(['cốt', 'truyện', 'họa', 'hoạ', 'nguyên', 'tác', 'tranh', 'story', 'art', 'and', 'the']);
const toks = s => new Set(norm(s).split(' ').filter(w => w.length >= 3 && !STOP.has(w)));
const RATING = ['safe', 'suggestive', 'erotica', 'pornographic'].map(x => '&contentRating[]=' + x).join('');

async function getJSON(u) {
  for (let t = 0; t < 4; t++) {
    const r = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (r.status === 429) { await sleep(5000); continue; }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  throw new Error('429');
}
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
const people = m => (m.relationships || []).filter(x => x.type === 'author' || x.type === 'artist').map(x => x.attributes?.name || '');
const authorOk = (it, ps) => { if (!it.au) return null; const a = toks(it.au); return ps.some(p => [...toks(p)].some(w => a.has(w))); };

// Id MangaDex đã chắc chắn: bìa lấy từ MangaDex (đã khớp tên và tác giả) hoặc chọn tay.
function knownId(it) {
  if (it.cvid && it.cvid.startsWith('mangadex:')) return it.cvid.slice(9);
  const c = src.covers?.[it.r];
  return c && c.src === 'mangadex' ? c.id : null;
}
async function search(it) {
  const want = new Set(names(it).map(norm));
  const found = new Map();
  for (const q of names(it).slice(0, 4)) {
    let j;
    try { j = await getJSON(`https://api.mangadex.org/manga?limit=15&includes[]=author&includes[]=artist&title=${encodeURIComponent(q)}${RATING}`); } catch { continue; }
    await sleep(250);
    for (const m of j.data || []) {
      const all = [...Object.values(m.attributes.title || {}), ...(m.attributes.altTitles || []).flatMap(o => Object.values(o))];
      if (all.some(x => want.has(norm(x)))) found.set(m.id, m);
    }
  }
  const c = [...found.values()];
  if (it.au) return c.find(m => authorOk(it, people(m))) || null;
  return c.length === 1 ? c[0] : null; // không có tác giả: chỉ nhận khi đúng một bộ trùng tên
}

const out = {}, log = [];
for (const it of input) {
  try {
    let id = knownId(it), m = null;
    if (id) m = (await getJSON(`https://api.mangadex.org/manga/${id}`)).data;
    else m = await search(it);
    await sleep(250);
    if (!m) { log.push(`${it.r} ${it.t}: không khớp`); continue; }
    if (!(m.attributes.availableTranslatedLanguages || []).includes('vi')) { log.push(`${it.r} ${it.t}: có trên MangaDex, chưa có tiếng Việt`); continue; }
    const ag = await getJSON(`https://api.mangadex.org/manga/${m.id}/aggregate?translatedLanguage[]=vi`);
    await sleep(250);
    const ch = new Set();
    for (const v of Object.values(ag.volumes || {})) for (const k of Object.keys(v.chapters || {})) if (k !== 'none') ch.add(k);
    const nums = [...ch].map(Number).filter(n => !isNaN(n));
    if (!ch.size) { log.push(`${it.r} ${it.t}: có cờ tiếng Việt nhưng 0 chap đọc được`); continue; }
    out[it.r] = { id: m.id, n: ch.size, last: nums.length ? Math.max(...nums) : null };
    log.push(`${it.r} ${it.t}: tiếng Việt ${ch.size} chap (${m.id})`);
  } catch (e) { log.push(`${it.r} ${it.t}: lỗi ${e.message}`); }
}
fs.mkdirSync('data', { recursive: true });
fs.writeFileSync('data/mdvi.json', JSON.stringify({ gen: new Date().toISOString(), s: out }));
fs.writeFileSync('data/mdvi-log.txt', log.join('\n') + '\n');
console.log(`${Object.keys(out).length} bộ có tiếng Việt trên MangaDex`);
