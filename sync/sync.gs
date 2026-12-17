// Đồng bộ tiến độ đọc cho Tủ truyện manga.
// Dán toàn bộ vào script.google.com, rồi Triển khai > Ứng dụng web
// (Thực thi với tư cách: Tôi, Ai có quyền truy cập: Bất kỳ ai).
// Dữ liệu nằm trong Thuộc tính tập lệnh của dự án này, trong tài khoản Google của bạn.
function doGet() { return out(load_(PropertiesService.getScriptProperties())); }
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
