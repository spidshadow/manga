// Đồng bộ tiến độ đọc cho Tủ truyện manga.
// Dán toàn bộ vào script.google.com, rồi Triển khai > Ứng dụng web
// (Thực thi với tư cách: Tôi, Ai có quyền truy cập: Bất kỳ ai).
// Dữ liệu nằm trong Thuộc tính tập lệnh của dự án này, trong tài khoản Google của bạn.
// Nút "Chép về Drive của bạn" trên trang đọc PDF cũng gọi vào đây: chép file PDF vào thư mục FOLDER trong Drive của bạn,
// đặt "ai có link đều xem được" để trang đọc bản chép bằng khoá Drive API. Bản chép tính vào dung lượng Drive của bạn.
var FOLDER = 'Tủ truyện - bản chép PDF';
function doGet() { return out(load_(PropertiesService.getScriptProperties())); }
function doPost(e) {
  var body = {};
  try { body = JSON.parse((e.postData && e.postData.contents) || '{}'); } catch (err) {}
  if (body.copy) {
    try { return out({ copy: copy_(String(body.copy.id || ''), String(body.copy.name || '')) }); }
    catch (err) { return ContentService.createTextOutput(JSON.stringify({ ok: false, err: String(err && err.message || err) })).setMimeType(ContentService.MimeType.JSON); }
  }
  var inc = body.set || {};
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

function copy_(id, name) {
  if (!/^[\w-]{20,80}$/.test(id)) throw new Error('Mã file không hợp lệ');
  var P = PropertiesService.getScriptProperties();
  var have = P.getProperty('c_' + id);
  if (have) { try { if (!DriveApp.getFileById(have).isTrashed()) return have; } catch (err) {} }
  var src = DriveApp.getFileById(id);
  if (src.getMimeType() !== 'application/pdf') throw new Error('Chỉ chép được file PDF');
  var it = DriveApp.getFoldersByName(FOLDER), f = it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER);
  var c = src.makeCopy((name || src.getName()).slice(0, 200), f);
  c.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  P.setProperty('c_' + id, c.getId());
  return c.getId();
}
