// Chạy trên GitHub Actions: tìm bìa, thể loại, mô tả, điểm MAL cho các bộ trong data/wishlist.json.
// Nguồn: MyAnimeList (qua Jikan) và MangaDex. Chỉ nhận khi tên khớp đúng và tác giả khớp (nếu có).
// Mô tả tiếng Việt: ưu tiên tools/wish-sheet.json (sheet Gác Manga), rồi tools/wish-vi.json (dịch tay), rồi MangaDex, không thì giữ tiếng Anh.
// Kết quả: data/wishmeta.json, covers/w<key>.jpg. Mỗi lần chạy tối đa ~25 phút, lần sau làm tiếp.
import fs from 'node:fs';
import crypto from 'node:crypto';

const UA = 'manga-reader-scraper/1.0 (github.com/spidshadow/manga)';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const VER = 2, T0 = Date.now(), BUDGET = +(process.env.WISH_MIN || 25) * 60e3;
const norm = s => (s || '').normalize('NFKC').toLowerCase().replace(/[’'`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const STOP = new Set(['cốt', 'truyện', 'họa', 'hoạ', 'nguyên', 'tác', 'tranh', 'story', 'art', 'and', 'the']);
const toks = s => new Set(norm(s).split(' ').filter(w => w.length >= 3 && !STOP.has(w)));
const authorOk = (au, people) => people.some(p => [...toks(p)].some(w => toks(au).has(w)));
export const keyOf = t => crypto.createHash('sha1').update(norm(t)).digest('hex').slice(0, 10);

async function getJSON(u) {
  for (let t = 0; t < 4; t++) {
    const r = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (r.status === 429) { await sleep(4000 * (t + 1)); continue; }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  throw new Error('429');
}
function names(t) {
  const s = new Set(), add = x => { x = (x || '').trim(); if (norm(x).length >= 2) s.add(x); };
  add(t); add(t.replace(/\s*\(.*?\)\s*/g, ' ')); for (const m of t.matchAll(/\(([^)]+)\)/g)) add(m[1]);
  for (const p of t.split(/\s*[\/|]\s*/)) add(p);
  return [...s];
}

const GV = {
  Action: 'Hành động', Adventure: 'Phiêu lưu', Comedy: 'Hài', Drama: 'Drama', Fantasy: 'Giả tưởng', Horror: 'Kinh dị', Mystery: 'Bí ẩn',
  Romance: 'Tình cảm', 'Sci-Fi': 'Viễn tưởng', 'Slice of Life': 'Đời thường', Sports: 'Thể thao', Supernatural: 'Siêu nhiên', Suspense: 'Hồi hộp',
  Psychological: 'Tâm lý', Historical: 'Lịch sử', Military: 'Quân sự', Mecha: 'Mecha', 'Martial Arts': 'Võ thuật', Gourmet: 'Ẩm thực', School: 'Học đường',
  Ecchi: 'Ecchi', Erotica: '18+', 'Boys Love': 'Đam mỹ', 'Girls Love': 'Bách hợp', Workplace: 'Công sở', Detective: 'Trinh thám', Samurai: 'Samurai',
  Survival: 'Sinh tồn', 'Time Travel': 'Du hành thời gian', Isekai: 'Isekai', Music: 'Âm nhạc', Gore: 'Máu me', Delinquents: 'Côn đồ',
  'Adult Cast': 'Người lớn', Childcare: 'Nuôi con', Iyashikei: 'Chữa lành', 'Otaku Culture': 'Otaku', Parody: 'Nhại', Reincarnation: 'Chuyển sinh',
  'Strategy Game': 'Đấu trí', 'Team Sports': 'Thể thao đồng đội', 'Combat Sports': 'Đối kháng', Mythology: 'Thần thoại', 'Super Power': 'Siêu năng lực',
  'Video Game': 'Game', 'Visual Arts': 'Hội hoạ', 'Organized Crime': 'Xã hội đen', 'High Stakes Game': 'Sinh tử', Space: 'Vũ trụ', 'Performing Arts': 'Biểu diễn',
  Racing: 'Đua xe', Vampire: 'Ma cà rồng', Medical: 'Y khoa', 'Love Polygon': 'Tình tay ba', Showbiz: 'Showbiz', Educational: 'Giáo dục',
  Pets: 'Thú cưng', 'Award Winning': '', Hentai: '18+', 'Crossdressing': 'Giả gái', 'Anthropomorphic': 'Nhân hoá', 'Avant Garde': 'Thể nghiệm',
};
const STV = { Finished: 'Đã full', Publishing: 'Đang ra', 'On Hiatus': 'Tạm ngưng', Discontinued: 'Bỏ dở' };
const cleanSum = s => String(s || '').replace(/\[Written by[^\]]*\]/gi, '').replace(/\(Source:[^)]*\)/gi, '').replace(/\n{2,}[\s\S]*?(Included one-shot|Note:)[\s\S]*$/i, '').replace(/\s+/g, ' ').trim().slice(0, 900);

async function fromMal(it) {
  const want = new Set(names(it.t).map(norm)), cands = [];
  for (const q of names(it.t).slice(0, 3)) {
    let j;
    for (let t = 0; t < 3 && !j; t++) { try { j = await getJSON('https://api.jikan.moe/v4/manga?limit=10&q=' + encodeURIComponent(q)); } catch (e) { await sleep(8000 * (t + 1)); } }
    if (!j) { fails++; continue; }
    await sleep(1100);
    for (const m of j.data || []) {
      if (cands.some(c => c.mal_id === m.mal_id)) continue;
      const all = [m.title, m.title_english, m.title_japanese, ...(m.title_synonyms || []), ...(m.titles || []).map(x => x.title)];
      if (all.some(x => want.has(norm(x)))) cands.push(m);
    }
    if (cands.length) break;
  }
  const ppl = m => (m.authors || []).map(a => a.name);
  if (it.au) return cands.find(m => authorOk(it.au, ppl(m))) || null;
  return cands.length === 1 ? cands[0] : null;
}
async function fromDex(it, mal) {
  const want = new Set(names(it.t).map(norm));
  let j; try { j = await getJSON('https://api.mangadex.org/manga?limit=10&includes[]=cover_art&includes[]=author&includes[]=artist&title=' + encodeURIComponent(it.t) + ['safe', 'suggestive', 'erotica', 'pornographic'].map(x => '&contentRating[]=' + x).join('')); }
  catch (e) { return null; }
  await sleep(300);
  const ok = (j.data || []).filter(m => {
    if (mal && String(m.attributes.links?.mal || '') === String(mal)) return true;
    const all = [...Object.values(m.attributes.title || {}), ...(m.attributes.altTitles || []).flatMap(o => Object.values(o))];
    if (!all.some(x => want.has(norm(x)))) return false;
    const people = (m.relationships || []).filter(x => x.type === 'author' || x.type === 'artist').map(x => x.attributes?.name || '');
    return !it.au || authorOk(it.au, people);
  });
  const m = (mal && ok.find(m => String(m.attributes.links?.mal || '') === String(mal))) || (it.au ? ok.find(m => m.attributes.links?.mal) || ok[0] : ok.length === 1 ? ok[0] : null);
  if (!m) return null;
  const cv = (m.relationships || []).find(x => x.type === 'cover_art');
  return {
    id: m.id, vi: cleanSum(m.attributes.description?.vi), en: cleanSum(m.attributes.description?.en),
    tags: (m.attributes.tags || []).map(t => t.attributes?.name?.en).filter(Boolean),
    cover: cv?.attributes?.fileName ? `https://uploads.mangadex.org/covers/${m.id}/${cv.attributes.fileName}.512.jpg` : '',
  };
}
async function save(url, file) {
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length < 3000) throw new Error('ảnh quá nhỏ');
  fs.writeFileSync(file, b);
}

if (process.argv[1] && process.argv[1].endsWith('wish.mjs')) {
  const WL = JSON.parse(fs.readFileSync('data/wishlist.json', 'utf8'));
  const out = fs.existsSync('data/wishmeta.json') ? JSON.parse(fs.readFileSync('data/wishmeta.json', 'utf8')) : { m: {}, miss: {} };
  out.m ||= {}; out.miss ||= {};
  if (out.ver !== VER) { out.miss = {}; out.ver = VER; }
  const VI0 = fs.existsSync('tools/wish-vi.json') ? JSON.parse(fs.readFileSync('tools/wish-vi.json', 'utf8')) : {};
  // Mô tả từ sheet "Siêu tổng hợp Gác Manga" (cột Nội dung) được ưu tiên trước bản dịch tay.
  const SHEET = fs.existsSync('tools/wish-sheet.json') ? JSON.parse(fs.readFileSync('tools/wish-sheet.json', 'utf8')) : {};
  const VI = { ...VI0, ...SHEET };
  const log = []; let done = 0;
  for (const it of WL.items) {
    const k = keyOf(it.t);
    if ((out.m[k] && !out.m[k].p) || (out.miss[k] && Date.now() - out.miss[k] < 7 * 864e5)) continue;
    if (Date.now() - T0 > BUDGET) { log.push('hết giờ, lần sau làm tiếp'); break; }
    try {
      const m = await fromMal(it);
      const d = await fromDex(it, m?.mal_id);
      if (!m && !d) { out.miss[k] = Date.now(); log.push(`không thấy: ${it.t}`); continue; }
      const g = m ? [...(m.genres || []), ...(m.themes || [])].map(x => x.name) : d.tags;
      const x = {
        mal: m?.mal_id || 0, md: d?.id || '', score: m?.score || 0, st: STV[m?.status] || '', tot: m?.chapters || 0,
        g: [...new Set(g.map(n => GV[n]).filter(Boolean))].slice(0, 4).join(', '),
        sum: VI[k] || d?.vi || cleanSum(m?.synopsis) || d?.en || '', lang: VI[k] || d?.vi ? 'vi' : 'en',
      };
      const img = d?.cover || m?.images?.jpg?.large_image_url || m?.images?.jpg?.image_url;
      if (img) { try { await save(img, `covers/w${k}.jpg`); x.cv = 1; } catch (e) {} }
      x.t = it.t; x.k = k; if (out.m[k]?.lc) { x.lc = out.m[k].lc; x.cvi = out.m[k].cvi; x.cen = out.m[k].cen; } out.m[k] = x; delete out.miss[k]; done++;
      log.push(`${it.t}: ${x.mal ? 'MAL ' + x.mal : ''}${x.md ? ' MD' : ''}${x.cv ? ', bìa' : ''}${x.sum ? ', mô tả ' + x.lang : ''}`);
    } catch (e) { log.push(`lỗi ${it.t}: ${e.message}`); }
  }
  // Mô tả dịch tay luôn áp cho mọi bộ đã có, kể cả khi vòng tra cứu dừng vì hết giờ.
  for (const [k, v] of Object.entries(VI)) if (out.m[k]) { out.m[k].sum = v; out.m[k].lang = 'vi'; }
  // Bộ chưa tra được trên MAL/MangaDex nhưng có mô tả trong sheet: vẫn hiện mô tả (p=1 để lần sau tra tiếp).
  for (const it of WL.items) { const k = keyOf(it.t); if (!out.m[k] && VI[k]) out.m[k] = { t: it.t, k, sum: VI[k], lang: 'vi', p: 1 }; }
  // Chap mới: chỉ lấy từ MangaDex (nguồn chính thức), số chap mới nhất tiếng Việt và tiếng Anh của mỗi bộ.
  const CB = +(process.env.WISH_CH_MIN || 8) * 60e3, T1 = Date.now(); out.news ||= {};
  const lastCh = async (md, lang) => {
    const j = await getJSON(`https://api.mangadex.org/manga/${md}/aggregate?translatedLanguage[]=${lang}`); await sleep(250);
    let mx = 0; for (const v of Object.values(j.volumes || {})) for (const c of Object.keys(v.chapters || {})) { const n = parseFloat(c); if (isFinite(n) && n > mx) mx = n; }
    return mx;
  };
  let chk = 0;
  for (const [k, x] of Object.entries(out.m)) {
    if (!/^[\w-]{36}$/.test(x.md || '')) continue;
    if (Date.now() - T1 > CB) { log.push('chap: hết giờ, lần sau làm tiếp'); break; }
    try {
      const vi = await lastCh(x.md, 'vi'), en = await lastCh(x.md, 'en'), top = Math.max(vi, en);
      if (x.lc && top > x.lc) {
        const old = out.news[k] && Date.now() - Date.parse(out.news[k].t) < 864e5 ? out.news[k].n : 0;
        out.news[k] = { t: new Date().toISOString(), n: old + Math.max(1, Math.round(top - x.lc)), last: top, vi: vi > (x.cvi || 0) };
        log.push(`chap mới: ${x.t} tới chap ${top}`);
      }
      x.cvi = vi; x.cen = en; if (top) x.lc = top; chk++;
    } catch (e) { log.push(`lỗi chap ${x.t}: ${e.message}`); }
  }
  for (const k of Object.keys(out.news)) if (!out.m[k] || Date.now() - Date.parse(out.news[k].t) > 14 * 864e5) delete out.news[k];
  log.push(`chap: đã xem ${chk} bộ trên MangaDex`);
  out.gen = new Date().toISOString();
  fs.writeFileSync('data/wishmeta.json', JSON.stringify(out));
  fs.writeFileSync('data/wish-log.txt', log.join('\n') + '\n');
  console.log(`lỗi tải MAL ${fails} lần; thêm ${done}, tổng ${Object.keys(out.m).length}/${WL.items.length}, chưa thấy ${Object.keys(out.miss).length}`);
}
