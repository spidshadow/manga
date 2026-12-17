// Chạy trên GitHub Actions: liệt kê sách (EPUB/PDF) trong các thư mục Drive ở tools/books.json,
// đọc tên, tác giả, giới thiệu và bìa từ file EPUB. Không lưu file sách vào repo, chỉ lưu bìa.
// Kết quả: data/books.json và covers/b<số>.jpg
import fs from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
import sharp from 'sharp';

const cfg = JSON.parse(fs.readFileSync('tools/books.json', 'utf8'));
const UA = 'manga-reader-scraper/1.0 (github.com/spidshadow/manga)';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const BOOK = /\.(epub|pdf)$/i;
const old = fs.existsSync('data/books.json') ? JSON.parse(fs.readFileSync('data/books.json', 'utf8')) : { items: [] };
const byId = new Map((old.items || []).map(b => [b.id, b]));
let next = Math.max(9000, ...(old.items || []).map(b => b.r)) + 1;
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
      if (depth < 2) { await sleep(300); const sub = await driveFolder(m[1], depth + 1); for (const x of sub.c || []) items.push({ ...x, sub: x.sub || n }); }
    } else items.push({ n, id: m[1] });
  }
  return { c: items };
}

async function download(id) {
  const r = await fetch(`https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  if (/text\/html/.test(r.headers.get('content-type') || '')) throw new Error('Drive trả về trang HTML, không phải file');
  return new Uint8Array(await r.arrayBuffer());
}

const dec = s => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const all = (xml, tag) => [...xml.matchAll(new RegExp(`<(?:dc:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:dc:)?${tag}>`, 'gi'))].map(m => dec(m[1])).filter(Boolean);
const attr = (tag, a) => (tag.match(new RegExp(`\\b${a}\\s*=\\s*"([^"]*)"`, 'i')) || tag.match(new RegExp(`\\b${a}\\s*=\\s*'([^']*)'`, 'i')) || [])[1];
const join = (base, href) => { const p = base.split('/').slice(0, -1); for (const s of decodeURIComponent(href).split('/')) { if (s === '..') p.pop(); else if (s && s !== '.') p.push(s); } return p.join('/'); };

function parseEpub(buf) {
  const z = unzipSync(buf);
  const get = p => z[p] || z[Object.keys(z).find(k => k.toLowerCase() === p.toLowerCase())];
  const cont = strFromU8(get('META-INF/container.xml'));
  const opfPath = attr(cont.match(/<rootfile\b[^>]*>/i)[0], 'full-path');
  const opf = strFromU8(get(opfPath));
  const meta = (opf.match(/<metadata\b[\s\S]*?<\/metadata>/i) || [''])[0];
  const items = [...opf.matchAll(/<item\b[^>]*>/gi)].map(m => ({ id: attr(m[0], 'id'), href: attr(m[0], 'href'), type: attr(m[0], 'media-type') || '', props: attr(m[0], 'properties') || '' }));
  let cov = items.find(i => /cover-image/.test(i.props));
  if (!cov) { const mc = meta.match(/<meta\b[^>]*name\s*=\s*["']cover["'][^>]*>/i); const cid = mc && attr(mc[0], 'content'); if (cid) cov = items.find(i => i.id === cid && /^image\//.test(i.type)); }
  if (!cov) cov = items.find(i => /^image\//.test(i.type) && /cover|bia/i.test(i.id + ' ' + i.href));
  if (!cov) {
    const first = items.find(i => i.id === attr((opf.match(/<itemref\b[^>]*>/i) || [''])[0], 'idref'));
    if (first) { const x = strFromU8(get(join(opfPath, first.href)) || new Uint8Array()); const src = (x.match(/<(?:img|image)\b[^>]*(?:src|xlink:href|href)\s*=\s*"([^"]+)"/i) || [])[1]; if (src) cov = { href: join(first.href, src), type: 'image/*' }; }
  }
  const covData = cov && get(join(opfPath, cov.href));
  return {
    t: all(meta, 'title')[0] || '', au: [...new Set(all(meta, 'creator'))], sum: (all(meta, 'description')[0] || '').slice(0, 1200),
    subj: [...new Set(all(meta, 'subject'))], cover: covData || null, spine: (opf.match(/<itemref\b/gi) || []).length,
  };
}

function fromName(n) {
  const base = n.replace(BOOK, '').trim();
  const i = base.indexOf(' - ');
  if (i < 0) return { t: base, au: '', tr: '' };
  const ppl = base.slice(i + 3).split(/\s*&\s*|\s*,\s*/).filter(Boolean), TR = /\((?:biên dịch|dịch|dich)\)/i;
  return { t: base.slice(0, i).trim(), au: ppl.filter(x => !TR.test(x)).join(', '), tr: ppl.filter(x => TR.test(x)).map(x => x.replace(TR, '').trim()).join(', ') };
}

const out = [];
for (const F of cfg) {
  let list; try { list = await driveFolder(F.folder); } catch (e) { list = { err: String(e.message || e) }; }
  if (list.err) { log.push(`thư mục ${F.name || F.folder}: lỗi ${list.err}, giữ bản cũ`); for (const b of byId.values()) if (b.folder === F.folder) out.push(b); continue; }
  const files = list.c.filter(x => BOOK.test(x.n));
  log.push(`thư mục ${F.name || F.folder}: ${files.length} sách`);
  for (const f of files) {
    const prev = byId.get(f.id);
    const ov = (F.files && F.files[f.id]) || {};
    if (prev && !prev.err && prev.n === f.n) { out.push({ ...prev, g: ov.g || F.g || prev.g, sub: f.sub || '', ...ov }); continue; }
    const r = prev ? prev.r : next++;
    const nm = fromName(f.n);
    const b = { r, id: f.id, n: f.n, folder: F.folder, f: F.name || '', sub: f.sub || '', fmt: f.n.split('.').pop().toLowerCase(), t: nm.t, au: nm.au, tr: nm.tr, g: F.g || '' };
    try {
      await sleep(500);
      const buf = await download(f.id);
      b.size = buf.length;
      if (b.fmt === 'epub') {
        const e = parseEpub(buf);
        if (e.t) b.t = e.t;
        const TR = /\(?(?:biên dịch|dịch|translator)\)?/i, au = e.au.filter(a => !TR.test(a)), tr = e.au.filter(a => TR.test(a)).map(a => a.replace(TR, '').trim());
        if (!nm.au && au.length) b.au = au.join(', ');
        if (!nm.tr && tr.length) b.tr = tr.join(', ');
        if (e.sum) b.sum = e.sum;
        if (!b.g && e.subj.length) b.g = e.subj.join(', ');
        if (e.cover) { await sharp(Buffer.from(e.cover)).resize({ width: 400, withoutEnlargement: true }).jpeg({ quality: 80 }).toFile(`covers/b${r}.jpg`); b.cv = 1; }
      }
      log.push(`sách ${r} ${b.t}: ${(b.size / 1048576).toFixed(1)} MB${b.cv ? ', có bìa' : ', chưa có bìa'}`);
    } catch (e) { b.err = String(e.message || e).slice(0, 200); log.push(`sách ${r} ${f.n}: lỗi ${b.err}`); }
    if (!b.g) b.g = 'Chưa phân loại';
    out.push({ ...b, ...ov });
  }
}
const coll = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' });
out.sort((a, b) => coll.compare(a.g, b.g) || coll.compare(a.au || '', b.au || '') || coll.compare(a.t, b.t));
fs.mkdirSync('data', { recursive: true });
fs.writeFileSync('data/books.json', JSON.stringify({ gen: new Date().toISOString(), items: out }));
fs.writeFileSync('data/books-log.txt', log.join('\n') + '\n');
console.log(log.join('\n'));
