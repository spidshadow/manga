// Đồng bộ tiến độ đọc cho Tủ truyện manga.
// Dán toàn bộ vào script.google.com, rồi Triển khai > Ứng dụng web
// (Thực thi với tư cách: Tôi, Ai có quyền truy cập: Bất kỳ ai).
// Dữ liệu nằm trong Thuộc tính tập lệnh của dự án này, trong tài khoản Google của bạn.
// Phần tải sách: chỉ tải các file có trong danh sách sách của trang (data/books.json),
// để trang đọc được EPUB. Cần quyền "kết nối với dịch vụ bên ngoài".
var BOOKS_URL = 'https://spidshadow.github.io/manga/data/books.json';
function doGet(e) {
  var id = e && e.parameter && e.parameter.book;
  if (id) return book_(String(id));
  return out(load_(PropertiesService.getScriptProperties()));
}
function bookIds_(fresh) {
  var C = CacheService.getScriptCache(), s = fresh ? null : C.get('books');
  if (!s) {
    var r = UrlFetchApp.fetch(BOOKS_URL + '?t=' + Date.now(), { muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) return [];
    var ids = [];
    try { (JSON.parse(r.getContentText()).items || []).forEach(function (b) { if (b && b.id) ids.push(String(b.id)); }); } catch (err) {}
    s = JSON.stringify(ids);
    try { C.put('books', s, 21600); } catch (err) {}
  }
  return JSON.parse(s);
}
function book_(id) {
  if (!/^[\w-]{10,100}$/.test(id)) return fail_('id');
  if (bookIds_(false).indexOf(id) < 0 && bookIds_(true).indexOf(id) < 0) return fail_('not_listed');
  var r = UrlFetchApp.fetch('https://drive.usercontent.google.com/download?id=' + encodeURIComponent(id) + '&export=download&confirm=t',
    { muteHttpExceptions: true, followRedirects: true });
  if (r.getResponseCode() !== 200) return fail_('drive_' + r.getResponseCode());
  var b = r.getBlob().getBytes();
  if (b.length < 100 || b[0] !== 0x50 || b[1] !== 0x4B) return fail_('not_file');
  return ContentService.createTextOutput(JSON.stringify({ ok: true, book: id, b64: Utilities.base64Encode(b) }))
    .setMimeType(ContentService.MimeType.JSON);
}
function fail_(why) {
  return ContentService.createTextOutput(JSON.stringify({ ok: false, err: why }))
    .setMimeType(ContentService.MimeType.JSON);
}
function doPost(e) {
  var inc = {};
  try { inc = JSON.parse((e.postData && e.postData.contents) || '{}').set || {}; } catch (err) {}
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var P = PropertiesService.getScriptProperties();
    var all = load_(P);
    for (var r in inc) {
      var v = inc[r];
      if (!/^\d{1,4}$/.test(r) || !v || typeof v !== 'object') continue;
      if (!all[r] || (+v.t || 0) > (+all[r].t || 0)) { all[r] = v; save_(P, r, v); }
    }
    return out(all);
  } finally { lock.releaseLock(); }
}
function load_(P) {
  var p = P.getProperties(), all = {};
  for (var k in p) {
    var m = /^s(\d+)_0$/.exec(k); if (!m) continue;
    var s = '', i = 0;
    while (p['s' + m[1] + '_' + i] != null) { s += p['s' + m[1] + '_' + i]; i++; }
    try { all[m[1]] = JSON.parse(s); } catch (err) {}
  }
  return all;
}
function save_(P, r, v) {
  var s = JSON.stringify(v), old = P.getProperties(), o = {};
  for (var k in old) if (k.indexOf('s' + r + '_') === 0) P.deleteProperty(k);
  for (var i = 0; i * 2500 < s.length; i++) o['s' + r + '_' + i] = s.slice(i * 2500, (i + 1) * 2500);
  P.setProperties(o);
}
function out(o) {
  return ContentService.createTextOutput(JSON.stringify({ ok: true, data: o }))
    .setMimeType(ContentService.MimeType.JSON);
}
