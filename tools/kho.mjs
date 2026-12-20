// Chạy trên GitHub Actions: kho truyện lớn (tools/kho.json, ~900 bộ).
// Mỗi lần chạy chỉ làm một phần trong giới hạn thời gian, để vài ngày là đủ:
// - liệt kê thư mục Drive chưa có (bộ "Đang ra" quét lại sau 7 ngày) -> data/src2.json
// - tìm bìa cho bộ chưa có (bộ không thấy thì thử lại sau 10 ngày) -> covers/<dòng>.jpg
import fs from 'node:fs';

const input = JSON.parse(fs.readFileSync('tools/kho.json', 'utf8'));
// Bộ của trang chính (dòng dưới 2000) chưa có bìa: chỉ tìm bìa, không quét Drive
const extra = fs.existsSync('tools/old-cover.json') ? JSON.parse(fs.readFileSync('tools/old-cover.json', 'utf8')) : [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const UA = 'manga-reader-scraper/1.0 (github.com/spidshadow/manga)';
const natural = (a, b) => a.n.localeCompare(b.n, undefined, { numeric: true, sensitivity: 'base' });
const T0 = Date.now(), DRIVE_MIN = +(process.env.KHO_DRIVE_MIN || 25), COVER_MIN = +(process.env.KHO_COVER_MIN || 45);
const old = fs.existsSync('data/src2.json') ? JSON.parse(fs.readFileSync('data/src2.json', 'utf8')) : {};
const out = { gen: new Date().toISOString(), drive: old.drive || {}, seen: old.seen || {}, covers: old.covers || {}, tried: old.tried || {}, tk: old.tk || {} };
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
  const add = x => { x = (x || '').trim(); if (norm(x).length >= 2) s.add(x); };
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
// AniList (GraphQL, không cần khoá): dùng khi MangaDex không khớp. Giới hạn ~30 lượt/phút nên nghỉ 2,2 giây mỗi lượt.
const ALQ = `query($s:String){Page(perPage:10){media(search:$s,type:MANGA){id idMal format popularity title{romaji english native} synonyms coverImage{extraLarge large}}}}`;
async function alSearch(q) {
  for (let t = 0; t < 3; t++) {
    const r = await fetch('https://graphql.anilist.co', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': UA }, body: JSON.stringify({ query: ALQ, variables: { s: q } }) });
    if (r.status === 429) { await sleep(+(r.headers.get('retry-after') || 30) * 1000); continue; }
    if (!r.ok) throw new Error('AniList HTTP ' + r.status);
    const j = await r.json(); return j.data?.Page?.media || [];
  }
  throw new Error('AniList 429');
}
async function save(url, file) {
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length < 3000) throw new Error('ảnh quá nhỏ');
  fs.writeFileSync(file, b);
}
// Chỉ nhận bìa khi tên khớp đúng. Nếu nhiều bộ cùng khớp: bỏ doujinshi, ưu tiên bộ có tên chính khớp,
// rồi chọn bộ được theo dõi nhiều gấp 3 lần bộ đứng sau; không rõ ràng thì bỏ qua để tránh bìa nhầm.
async function pickMD(cands) {
  let c = cands.filter(x => !x.dj); if (c.length <= 1) return c[0] || null;
  const main = c.filter(x => x.main); if (main.length) c = main;
  if (c.length === 1) return c[0];
  try {
    const j = await getJSON('https://api.mangadex.org/statistics/manga?' + c.map(x => 'manga[]=' + x.id).join('&'));
    for (const x of c) x.f = j.statistics?.[x.id]?.follows || 0;
    c.sort((a, b) => b.f - a.f);
    if (c[0].f >= 50 && c[0].f >= 3 * (c[1].f || 0)) return c[0];
  } catch (e) {}
  return null;
}
function pickMAL(cands) {
  if (cands.length <= 1) return cands[0] || null;
  let c = cands.filter(x => !/novel/i.test(x.type || '')); if (!c.length) return null;
  const main = c.filter(x => x.main); if (main.length) c = main;
  if (c.length === 1) return c[0];
  c.sort((a, b) => b.mem - a.mem);
  return c[0].mem >= 1000 && c[0].mem >= 3 * (c[1].mem || 0) ? c[0] : null;
}
// MangaUpdates: tìm được cả theo tên tiếng Việt (mục Associated Names), cho ra tên gốc, bìa, thể loại, mô tả.
async function muFind(it) {
  const want = new Set(names(it).map(norm)), hits = [];
  for (const q of names(it).slice(0, 3)) {
    let j;
    try {
      const r = await fetch('https://api.mangaupdates.com/v1/series/search', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': UA }, body: JSON.stringify({ search: q, perpage: 10 }) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      j = await r.json();
    } catch (e) { log.push(`mu ${it.r}: ${e.message}`); break; }
    await sleep(1000);
    for (const x of j.results || []) {
      const m = x.record || {}, img = m.image?.url?.original;
      if (!img || hits.some(h => h.id === m.series_id)) continue;
      const main = want.has(norm(m.title));
      if (main || want.has(norm(x.hit_title))) hits.push({ id: m.series_id, name: m.title, main, type: m.type || '', votes: m.rating_votes || 0, url: img, gen: (m.genres || []).map(g => g.genre) });
    }
    if (hits.some(h => h.main)) break;
  }
  let c = hits.filter(h => !/novel/i.test(h.type)); if (!c.length) return null;
  const main = c.filter(h => h.main); if (main.length) c = main;
  if (c.length > 1) { c.sort((a, b) => b.votes - a.votes); if (!(c[0].votes >= 20 && c[0].votes >= 3 * (c[1].votes || 0))) return null; }
  const h = c[0];
  let sumen = '';
  try { const d = await (await fetch('https://api.mangaupdates.com/v1/series/' + h.id, { headers: { Accept: 'application/json', 'User-Agent': UA } })).json(); sumen = String(d.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 900); await sleep(1000); } catch (e) {}
  return { src: 'mangaupdates', id: h.id, name: h.name, url: h.url, gen: h.gen, sumen };
}
// Wikipedia (tiếng Việt rồi tiếng Anh): cho truyện Việt, truyện Trung, comic Âu Mỹ mà MangaDex/AniList không có.
// Chỉ nhận khi tên trang (bỏ phần trong ngoặc) khớp đúng tên bộ và trang nói về truyện tranh.
const COMIC = /comic|manga|manhua|manhwa|truyện tranh|graphic novel|bande dessinée|webtoon|lianhuanhua/i;
async function wikiFind(it) {
  if (it.nowiki) return null; // trang Wikipedia khớp tên nhưng không phải bộ này
  const want = new Set(names(it).map(norm));
  for (const lang of ['vi', 'en']) for (const q of names(it).slice(0, 3)) {
    const u = `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&redirects=1&generator=search&gsrlimit=5&gsrsearch=${encodeURIComponent(q + (lang === 'vi' ? ' truyện tranh' : ' comic'))}`
      + '&prop=pageimages|description|extracts|langlinks&piprop=thumbnail&pithumbsize=512&pilicense=any&exintro=1&explaintext=1&exsentences=4&exlimit=5&lllang=en';
    let j; try { j = await getJSON(u); } catch (e) { log.push(`wiki ${it.r} ${lang}: ${e.message}`); continue; }
    await sleep(300);
    const pages = Object.values(j.query?.pages || {}).sort((a, b) => a.index - b.index);
    for (const pg of pages) {
      if (!want.has(norm(pg.title.replace(/\s*\([^)]*\)\s*$/, '')))) continue;
      if (!COMIC.test((pg.description || '') + ' ' + (pg.extract || '').slice(0, 400) + ' ' + pg.title)) continue;
      let img = pg.thumbnail?.source, from = lang + ':' + pg.title;
      if (!img && lang === 'vi' && pg.langlinks?.[0]?.['*']) {
        try {
          const e = await getJSON('https://en.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageimages&piprop=thumbnail&pithumbsize=512&pilicense=any&titles=' + encodeURIComponent(pg.langlinks[0]['*']));
          img = Object.values(e.query?.pages || {})[0]?.thumbnail?.source; from = 'en:' + pg.langlinks[0]['*'];
        } catch (e) {}
      }
      if (!img || /\.svg/i.test(img) || /logo/i.test(img)) continue;
      return { src: 'wikipedia', id: from, name: pg.title, url: img, sum: lang === 'vi' ? String(pg.extract || '').slice(0, 900) : '', sumen: lang === 'en' ? String(pg.extract || '').slice(0, 900) : '' };
    }
  }
  return null;
}
async function findCover(it, onlyNew) {
  if (onlyNew) return (await muFind(it)) || wikiFind(it); // MangaDex và AniList đã thử với đúng tên này rồi
  const want = new Set(names(it).map(norm)), cands = [];
  for (const q of names(it).slice(0, 5)) {
    let j; try { j = await getJSON('https://api.mangadex.org/manga?limit=10&includes[]=cover_art&title=' + encodeURIComponent(q) + ['safe', 'suggestive', 'erotica'].map(x => '&contentRating[]=' + x).join('')); } catch (e) { continue; }
    await sleep(300);
    for (const m of j.data || []) {
      if (cands.some(c => c.id === m.id)) continue;
      const mains = Object.values(m.attributes.title || {});
      const all = [...mains, ...(m.attributes.altTitles || []).flatMap(o => Object.values(o))];
      const cv = (m.relationships || []).find(x => x.type === 'cover_art');
      const dj = (m.attributes.tags || []).some(t => t.attributes?.name?.en === 'Doujinshi');
      if (cv?.attributes?.fileName && all.some(x => want.has(norm(x))))
        cands.push({ src: 'mangadex', id: m.id, dj, main: mains.some(x => want.has(norm(x))), name: m.attributes.title.en || mains[0], url: `https://uploads.mangadex.org/covers/${m.id}/${cv.attributes.fileName}.512.jpg` });
    }
  }
  if (cands.length) { const p = await pickMD(cands); if (p) return p; }
  const al = [];
  for (const q of names(it).slice(0, 3)) {
    let list; try { list = await alSearch(q); } catch (e) { log.push(`bìa ${it.r}: ${e.message}`); break; }
    await sleep(2200);
    for (const m of list) {
      const mains = [m.title?.romaji, m.title?.english, m.title?.native];
      const all = [...mains, ...(m.synonyms || [])];
      const img = m.coverImage?.extraLarge || m.coverImage?.large;
      if (img && all.some(x => want.has(norm(x))) && !al.some(c => c.id === m.id))
        al.push({ src: 'anilist', id: m.id, mal: m.idMal || 0, type: m.format, mem: m.popularity || 0, main: mains.some(x => want.has(norm(x))), name: m.title?.romaji || m.title?.english, url: img });
    }
    if (al.some(c => c.main)) break;
  }
  { const p = pickMAL(al.map(c => ({ ...c, mem: c.mem * 10 }))); if (p) return p; }
  { const u = await muFind(it); if (u) return u; }
  { const w = await wikiFind(it); if (w) return w; }
  const mal = [];
  for (const q of names(it).slice(0, 3)) {
    let j; try { j = await getJSON('https://api.jikan.moe/v4/manga?limit=10&q=' + encodeURIComponent(q)); } catch (e) { await sleep(1500); continue; }
    await sleep(1200);
    for (const m of j.data || []) {
      const mains = [m.title, m.title_english, m.title_japanese];
      const all = [...mains, ...(m.title_synonyms || []), ...(m.titles || []).map(x => x.title)];
      const img = m.images?.jpg?.large_image_url || m.images?.jpg?.image_url;
      if (img && all.some(x => want.has(norm(x))) && !mal.some(c => c.id === m.mal_id))
        mal.push({ src: 'myanimelist', id: m.mal_id, type: m.type, mem: m.members || 0, main: mains.some(x => want.has(norm(x))), name: m.title, url: img });
    }
  }
  return pickMAL(mal);
}
let nc = 0;
const T1 = Date.now();
for (const it of [...input, ...extra]) {
  if (Date.now() - T1 > COVER_MIN * 60e3) { log.push('bìa: hết giờ, lần sau làm tiếp'); break; }
  if (it.nocv || out.covers[it.r] || fs.existsSync(`covers/${it.r}.jpg`)) continue;
  // Đổi tên thì thử lại ngay, còn không thì chờ 10 ngày
  const base = names(it).join('|'), key = base + '|al1|mu1|wk2'; // đã thử cả AniList, MangaUpdates, Wikipedia
  const onlyNew = (out.tk[it.r] || '').startsWith(base + '|al1');
  if (out.tk[it.r] === key && Date.now() - Date.parse(out.tried[it.r] || 0) < 10 * 864e5) continue;
  out.tried[it.r] = out.gen; out.tk[it.r] = key;
  try {
    const c = await findCover(it, onlyNew);
    if (c) { await save(c.url, `covers/${it.r}.jpg`); out.covers[it.r] = { src: c.src, id: c.id, name: c.name, ...(c.mal ? { mal: c.mal } : {}), ...(c.sum ? { sum: c.sum } : {}), ...(c.sumen ? { sumen: c.sumen } : {}), ...(c.gen ? { gen: c.gen } : {}) }; nc++; }
    log.push(`bìa ${it.r} ${it.t}: ${c ? c.src + ' ' + c.name : 'không thấy'}`);
  } catch (e) { log.push(`bìa ${it.r} ${it.t}: lỗi ${e.message}`); }
}
fs.mkdirSync('data', { recursive: true });
fs.writeFileSync('data/src2.json', JSON.stringify(out));
fs.writeFileSync('data/kho-log.txt', `${out.gen}: quét ${nd} thư mục, thêm ${nc} bìa. Đã có ${Object.keys(out.drive).length}/${input.length} thư mục, ${Object.keys(out.covers).length} bìa.\n` + log.join('\n') + '\n');
console.log(log.slice(-20).join('\n'));
