// Chạy trên GitHub Actions: liệt kê sách (EPUB/PDF) trong các thư mục Drive ở tools/books.json,
// đọc tên, tác giả, giới thiệu và bìa từ file EPUB.
// File EPUB chỉ được lưu lên repo dưới dạng đã khoá (books/b<số>.bin): mã hoá bằng khoá công khai
// trong tools/book-pub.json (ECDH P-256 + HKDF-SHA256 + AES-256-GCM). Chỉ máy có khoá riêng mới mở được.
// Chỉ khoá lại khi sách mới hoặc nội dung trên Drive đổi, để repo không phình ra mỗi ngày.
// Kết quả: data/books.json, covers/b<số>.jpg, books/b<số>.bin
import fs from 'node:fs';
import crypto from 'node:crypto';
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

// Khoá công khai để khoá sách. Không có file này thì bỏ qua bước khoá.
const b64u = s => Buffer.from(s, 'base64url');
let PUB = null;
try {
  const k = JSON.parse(fs.readFileSync('tools/book-pub.json', 'utf8'));
  const raw = Buffer.concat([Buffer.from([4]), b64u(k.x), b64u(k.y)]);
  if (raw.length === 65) PUB = { x: k.x, y: k.y, raw, fp: crypto.createHash('sha256').update(raw).digest('hex').slice(0, 12) };
} catch (e) {}
const MAXENC = 95 * 1048576;
const INFO = Buffer.from('tu-truyen-sach-v1');
function encrypt(buf) {
  const e = crypto.createECDH('prime256v1'); e.generateKeys();
  const eph = e.getPublicKey(), sec = e.computeSecret(PUB.raw);
  const key = Buffer.from(crypto.hkdfSync('sha256', sec, eph, INFO, 32));
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(buf), c.final(), c.getAuthTag()]);
  return Buffer.concat([Buffer.from('TTS1'), eph, iv, ct]);
}
const encPath = r => `books/b${r}.bin`;
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
// Khoá file nếu cần. Trả về các trường ghi vào books.json.
function seal(b, buf, prev) {
  if (!PUB || b.fmt !== 'epub') return {};
  const h = sha(buf);
  if (prev && prev.ek === PUB.fp && prev.eh === h && fs.existsSync(encPath(b.r))) return { ek: prev.ek, eh: prev.eh, es: prev.es };
  if (buf.length > MAXENC) { log.push(`sách ${b.r} ${b.t}: quá lớn để lưu bản khoá (${(buf.length / 1048576).toFixed(0)} MB)`); return {}; }
  const out = encrypt(buf);
  fs.mkdirSync('books', { recursive: true });
  fs.writeFileSync(encPath(b.r), out);
  log.push(`sách ${b.r} ${b.t}: đã khoá ${(out.length / 1048576).toFixed(1)} MB`);
  return { ek: PUB.fp, eh: h, es: out.length };
}

async function driveFolder(id, depth = 0) {
  const r = await fetch(`https://drive.google.com/embeddedfolderview?id=${id}`, { headers: { 'User-Agent': UA } });
  if (!r.ok) return { err: 'HTTP ' + r.status };
  const html = await r.text();
  const items = [];
  for (const chunk of html.split('<div class="flip-entry" ').slice(1)) {
    const m = chunk.match(/^id="entry-([\w-]+)"[\s\S]*?<a href="([^"]+)"[\s\S]*?<div class="flip-entry-title">([\s\S]*?)<\/div>/);
    if (!m) continue;
    const n = m[3].replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();
    const mt = ((chunk.match(/<div class="flip-entry-last-modified"><div>([^<]*)</) || [])[1] || '').trim();
    if (m[2].includes('/folders/')) {
      if (depth < 2) { await sleep(300); const sub = await driveFolder(m[1], depth + 1); for (const x of sub.c || []) items.push({ ...x, sub: x.sub || n }); }
    } else items.push({ n, id: m[1], mt });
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
    const same = prev && !prev.err && prev.n === f.n && (!f.mt || !prev.mt || prev.mt === f.mt);
    const sealed = !PUB || prev?.fmt !== 'epub' || (prev?.ek === PUB.fp && fs.existsSync(encPath(prev.r)));
    if (same && sealed) { out.push({ ...prev, mt: f.mt || prev.mt || '', g: ov.g || F.g || prev.g, sub: f.sub || '', ...ov }); continue; }
    if (same) {
      // Thông tin sách không đổi, chỉ cần tải về để khoá.
      const b = { ...prev, mt: f.mt || prev.mt || '', g: ov.g || F.g || prev.g, sub: f.sub || '' };
      try { await sleep(500); Object.assign(b, seal(b, await download(f.id), prev)); }
      catch (e) { log.push(`sách ${b.r} ${b.t}: chưa khoá được, ${String(e.message || e).slice(0, 200)}`); }
      out.push({ ...b, ...ov }); continue;
    }
    const r = prev ? prev.r : next++;
    const nm = fromName(f.n);
    const b = { r, id: f.id, n: f.n, mt: f.mt || '', folder: F.folder, f: F.name || '', sub: f.sub || '', fmt: f.n.split('.').pop().toLowerCase(), t: nm.t, au: nm.au, tr: nm.tr, g: F.g || '' };
    try {
      await sleep(500);
      const buf = await download(f.id);
      b.size = buf.length;
      Object.assign(b, seal(b, buf, prev));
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
// Xoá bản khoá của sách không còn trong danh sách.
if (fs.existsSync('books')) { const keep = new Set(out.filter(b => b.ek).map(b => `b${b.r}.bin`)); for (const f of fs.readdirSync('books')) if (/^b\d+\.bin$/.test(f) && !keep.has(f)) { fs.unlinkSync(`books/${f}`); log.push(`xoá bản khoá ${f}`); } }
fs.writeFileSync('data/books.json', JSON.stringify({ gen: new Date().toISOString(), pub: PUB ? { x: PUB.x, y: PUB.y, fp: PUB.fp } : null, items: out }));
fs.writeFileSync('data/books-log.txt', log.join('\n') + '\n');
console.log(log.join('\n'));
