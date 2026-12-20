// Chạy trên GitHub Actions sau tools/kho.mjs: lấy thể loại, mô tả, điểm MAL cho các bộ kho đã tìm được bìa.
// Dùng đúng bộ đã khớp lúc tìm bìa (data/src2.json covers: mangadex id hoặc myanimelist id).
// Mô tả: MangaDex tiếng Việt nếu có, không thì tiếng Anh (MangaDex hoặc MAL). Bản dịch tay nằm ở tools/kho-vi.json, trang tự gộp.
// Kết quả: data/khometa.json { m: { r: { g, sum, lang, mal, tot, md, malid } } }.
import fs from 'node:fs';

const UA = 'manga-reader-scraper/1.0 (github.com/spidshadow/manga)';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const T0 = Date.now(), BUDGET = +(process.env.KHOMETA_MIN || 15) * 60e3, VER = 1;
const src = fs.existsSync('data/src2.json') ? JSON.parse(fs.readFileSync('data/src2.json', 'utf8')) : {};
const out = fs.existsSync('data/khometa.json') ? JSON.parse(fs.readFileSync('data/khometa.json', 'utf8')) : {};
if (out.ver !== VER) { out.m = {}; out.ver = VER; }
out.m ||= {};
const log = [];

async function getJSON(u) {
  for (let t = 0; t < 4; t++) {
    const r = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (r.status === 429) { await sleep(4000 * (t + 1)); continue; }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  throw new Error('429');
}
const GV = {
  Action: 'Hành động', Adventure: 'Phiêu lưu', Comedy: 'Hài', Drama: 'Drama', Fantasy: 'Giả tưởng', Horror: 'Kinh dị', Mystery: 'Bí ẩn',
  Romance: 'Tình cảm', 'Sci-Fi': 'Viễn tưởng', 'Slice of Life': 'Đời thường', Sports: 'Thể thao', Supernatural: 'Siêu nhiên', Suspense: 'Hồi hộp',
  Thriller: 'Hồi hộp', Tragedy: 'Bi kịch', Crime: 'Tội phạm', Philosophical: 'Triết lý', Psychological: 'Tâm lý', Historical: 'Lịch sử',
  Military: 'Quân sự', Mecha: 'Mecha', 'Martial Arts': 'Võ thuật', Wuxia: 'Võ hiệp', Gourmet: 'Ẩm thực', Cooking: 'Ẩm thực', School: 'Học đường',
  'School Life': 'Học đường', Ecchi: 'Ecchi', Erotica: '18+', 'Boys Love': 'Đam mỹ', "Boys' Love": 'Đam mỹ', 'Girls Love': 'Bách hợp',
  "Girls' Love": 'Bách hợp', Workplace: 'Công sở', 'Office Workers': 'Công sở', Detective: 'Trinh thám', Police: 'Cảnh sát', Samurai: 'Samurai',
  Ninja: 'Ninja', Survival: 'Sinh tồn', 'Time Travel': 'Du hành thời gian', Isekai: 'Isekai', Music: 'Âm nhạc', Gore: 'Máu me',
  Delinquents: 'Côn đồ', Iyashikei: 'Chữa lành', Parody: 'Nhại', Reincarnation: 'Chuyển sinh', 'Strategy Game': 'Đấu trí',
  'Team Sports': 'Thể thao', 'Combat Sports': 'Đối kháng', Mythology: 'Thần thoại', 'Super Power': 'Siêu năng lực', Superhero: 'Siêu anh hùng',
  'Video Game': 'Game', 'Video Games': 'Game', 'Virtual Reality': 'Thực tế ảo', 'Organized Crime': 'Xã hội đen', Mafia: 'Xã hội đen',
  'High Stakes Game': 'Sinh tử', Space: 'Vũ trụ', Aliens: 'Người ngoài hành tinh', Racing: 'Đua xe', Vampire: 'Ma cà rồng', Vampires: 'Ma cà rồng',
  Zombies: 'Zombie', Monsters: 'Quái vật', Demons: 'Ác quỷ', Ghosts: 'Ma', Magic: 'Phép thuật', Medical: 'Y khoa', Harem: 'Harem',
  'Post-Apocalyptic': 'Hậu tận thế', Animals: 'Động vật', Pets: 'Thú cưng', Childcare: 'Nuôi con', Educational: 'Giáo dục', Showbiz: 'Showbiz',
  'Performing Arts': 'Biểu diễn', 'Visual Arts': 'Hội hoạ', 'Love Polygon': 'Tình tay ba', 'Traditional Games': 'Trò chơi dân gian',
  Crossdressing: 'Giả gái', Genderswap: 'Hoán đổi giới tính', Anthropomorphic: 'Nhân hoá', Villainess: 'Phản diện', Hentai: '18+',
};
// Thể loại chính trước, chủ đề sau
const ORDER = Object.keys(GV);
const gOf = names => {
  const v = [...new Set(names.filter(n => n in GV).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)).map(n => GV[n]).filter(Boolean))].slice(0, 4);
  return v.map((x, i) => i ? (x === x.toUpperCase() || /^(Mecha|Ecchi|Harem|Isekai|Showbiz|Zombie|Ninja|Samurai|Drama|Game)$/.test(x) ? x : x[0].toLowerCase() + x.slice(1)) : x).join(', ');
};
const clean = s => String(s || '').replace(/\[Written by[^\]]*\]/gi, '').replace(/\(Source:[^)]*\)/gi, '').replace(/\[(?:url|b|i)[^\]]*\]|\[\/(?:url|b|i)\]/gi, '')
  .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\n-{3,}[\s\S]*$/, '').replace(/\n{2,}[\s\S]*?(Included one-shot|Note:|Links?:|Official)[\s\S]*$/i, '').replace(/[*_]{1,2}/g, '').replace(/\s+/g, ' ').trim().slice(0, 900);

// Gộp bìa của trang chính (data/src.json) cho các bộ cũ chưa có thể loại/mô tả; trang chỉ điền chỗ còn trống.
const src1 = fs.existsSync('data/src.json') ? JSON.parse(fs.readFileSync('data/src.json', 'utf8')) : {};
const COV = { ...(src1.covers || {}), ...(src.covers || {}) };
const todo = Object.entries(COV).filter(([r, c]) => !out.m[r] || out.m[r].id !== String(c.id));
// MangaDex: lấy 100 bộ mỗi lần
const md = todo.filter(([, c]) => c.src === 'mangadex');
for (let i = 0; i < md.length && Date.now() - T0 < BUDGET; i += 100) {
  const part = md.slice(i, i + 100);
  let j; try { j = await getJSON('https://api.mangadex.org/manga?limit=100&' + part.map(([, c]) => 'ids[]=' + c.id).join('&') + ['safe', 'suggestive', 'erotica', 'pornographic'].map(x => '&contentRating[]=' + x).join('')); }
  catch (e) { log.push('mangadex lỗi ' + e.message); continue; }
  await sleep(400);
  const by = Object.fromEntries((j.data || []).map(m => [m.id, m]));
  for (const [r, c] of part) {
    const m = by[c.id]; if (!m) continue;
    const a = m.attributes, vi = clean(a.description?.vi), en = clean(a.description?.en);
    out.m[r] = { id: String(c.id), md: m.id, g: gOf((a.tags || []).map(t => t.attributes?.name?.en)), sum: vi || en, lang: vi ? 'vi' : en ? 'en' : '', malid: +(a.links?.mal || 0) || 0 };
  }
}
// Bìa lấy từ Wikipedia: mô tả là đoạn mở đầu bài viết (tiếng Việt nếu là trang vi)
for (const [r, c] of todo.filter(([, c]) => c.src === 'wikipedia' || c.src === 'mangaupdates')) {
  const sum = c.sum || c.sumen || '';
  out.m[r] = { id: String(c.id), g: gOf(c.gen || []), sum, lang: c.sum ? 'vi' : sum ? 'en' : '', al: 0 };
}
// AniList thay Jikan (Jikan không vào được từ GitHub): lấy thể loại, mô tả, số chap cho bộ có link MAL hoặc bìa lấy từ AniList.
const ALF = 'id idMal chapters genres tags{name rank} description(asHtml:false)';
async function alBatch(field, ids) {
  const q = `query($ids:[Int]){Page(perPage:50){media(${field}:$ids,type:MANGA){${ALF}}}}`;
  for (let t = 0; t < 3; t++) {
    const r = await fetch('https://graphql.anilist.co', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': UA }, body: JSON.stringify({ query: q, variables: { ids } }) });
    if (r.status === 429) { await sleep(+(r.headers.get('retry-after') || 30) * 1000); continue; }
    if (!r.ok) throw new Error('AniList HTTP ' + r.status);
    return (await r.json()).data?.Page?.media || [];
  }
  throw new Error('AniList 429');
}
const alg = m => gOf([...(m.genres || []), ...(m.tags || []).filter(t => t.rank >= 60).map(t => t.name)]);
const fill = (y, m) => { const g = alg(m); if (g && !y.g) y.g = g; if (!y.sum) { y.sum = clean(m.description); y.lang = y.sum ? 'en' : ''; } if (m.chapters) y.tot = m.chapters; return y; };
let nm = 0;
// 1) bìa lấy từ AniList
const alc = todo.filter(([, c]) => c.src === 'anilist');
for (let i = 0; i < alc.length && Date.now() - T0 < BUDGET; i += 50) {
  const part = alc.slice(i, i + 50);
  let list; try { list = await alBatch('id_in', part.map(([, c]) => +c.id)); } catch (e) { log.push('AniList lỗi ' + e.message); break; }
  await sleep(2200);
  const by = Object.fromEntries(list.map(m => [m.id, m]));
  for (const [r, c] of part) { const m = by[+c.id]; if (!m) continue; out.m[r] = fill({ id: String(c.id), malid: m.idMal || 0, al: m.id, mal: 0 }, m); nm++; }
}
// 2) bộ MangaDex có link MAL mà chưa có số chap / thể loại / mô tả
const need = Object.entries(out.m).filter(([, x]) => x.malid && x.al === undefined);
for (let i = 0; i < need.length && Date.now() - T0 < BUDGET; i += 50) {
  const part = need.slice(i, i + 50);
  let list; try { list = await alBatch('idMal_in', part.map(([, x]) => x.malid)); } catch (e) { log.push('AniList lỗi ' + e.message); break; }
  await sleep(2200);
  const by = Object.fromEntries(list.map(m => [m.idMal, m]));
  for (const [r, x] of part) { const m = by[x.malid]; out.m[r] = m ? fill({ ...x, al: m.id }, m) : { ...x, al: 0 }; if (m) nm++; }
}
if (Date.now() - T0 > BUDGET) log.push('AniList: hết giờ, lần sau làm tiếp');
out.gen = new Date().toISOString();
fs.writeFileSync('data/khometa.json', JSON.stringify(out));
const all = Object.values(out.m);
log.unshift(`${out.gen}: ${all.length} bộ có thông tin, ${all.filter(x => x.g).length} có thể loại, ${all.filter(x => x.lang === 'vi').length} mô tả tiếng Việt, ${all.filter(x => x.lang === 'en').length} tiếng Anh; AniList thêm ${nm}.`);
fs.writeFileSync('data/khometa-log.txt', log.join('\n') + '\n');
console.log(log.slice(0, 20).join('\n'));
