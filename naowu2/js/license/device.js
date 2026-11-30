__squidDefine('src/license/device.js', function (exports) {
'use strict';
// 这台设备的设备码和启动码存在哪：浏览器本地存储里单独的一项（键名 DEVICE_KEY），和玩家进度（squid.progress.v1）分开存。
// 所以「复制进度 / 粘贴导入 / 导出」从来不带这两样，导入进度也碰不到它们；清空记录也不清它们。不碰页面。
//
// 已经授权的设备不能因为换版本被要求重新授权，所以这里守三条（tools/devicetest.mjs 逐条有测试）：
//   1. 只增不改：键名、记录的写法（{ code, act }）定了就不许动；读得到一份完好的记录时，这个文件一个字节都不写它。
//   2. 读不出来不等于没有：本地存储这一下读不了（抛异常）时只在内存里临时用一个码，绝不拿新码去盖存着的那份；
//      存着的东西认不得（被改坏）时先原样留一份到 DEVICE_KEY + '.broken' 再换新码。
//   3. 存启动码时连同「验的是哪个设备码」一起存：两个页面同时第一次打开各自生成了设备码时，存下来的码和启动码也一定是一对。
//   另有一份备份（DEVICE_KEY + '.bak'，内容和主记录一样）：主记录没了或坏了而备份完好时，从备份恢复。
const { makeDeviceCode, normalizeDevice } = __squidRequire('src/license/code.js');

const DEVICE_KEY = 'naowukexing.device.v1';
const BACKUP_KEY = DEVICE_KEY + '.bak';
const BROKEN_KEY = DEVICE_KEY + '.broken';

function storage() { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; } }

/** 把一段存着的文字认成记录；认不得返回 null */
function parse(raw) {
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object' || typeof v.code !== 'string') return null;
    const n = normalizeDevice(v.code);
    return n.error ? null : { code: n.code, act: typeof v.act === 'string' ? v.act : '' };
  } catch (e) { return null; }
}

/** 读一个键：{ state: 'ok' | 'none' | 'bad' | 'error', rec, raw }。error = 本地存储这一下用不了，不代表里面没有东西 */
function readKey(key) {
  const s = storage();
  if (!s) return { state: 'error' };
  let raw;
  try { raw = s.getItem(key); } catch (e) { return { state: 'error' }; }
  if (raw == null) return { state: 'none' };
  const rec = parse(raw);
  return rec ? { state: 'ok', rec, raw } : { state: 'bad', raw };
}
function writeKey(key, text) { try { const s = storage(); if (!s) return false; s.setItem(key, text); return true; } catch (e) { return false; } }

/** 新的设备码：用浏览器的安全随机数（拿不到时退回 Math.random，只影响设备码好不好猜，不影响锁） */
function freshCode() {
  for (let k = 0; k < 20; k++) {
    const bytes = new Uint8Array(16);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    const code = makeDeviceCode(bytes);
    if (code) return code;
  }
  return null;
}

let memo = null;   // 本地存储用不了（隐私模式、这一下读不了）时只在这次打开里记着
/**
 * 本机的记录 { code, act, saved }：code 是设备码，act 是存下来的启动码（可能没有），saved 表示能不能存进本地存储。
 * 第一次打开时生成设备码并存下来；之后一直用这一个。
 */
function deviceRecord() {
  const main = readKey(DEVICE_KEY);
  if (main.state === 'ok') return { ...main.rec, saved: true };
  // 读不了：不知道里面有没有，什么都不写
  if (main.state === 'error') return memo || (memo = { code: freshCode(), act: '', saved: false });
  // 主记录没了或坏了：备份完好就从备份恢复（坏的那份先原样留底）
  const bak = readKey(BACKUP_KEY);
  if (main.state === 'bad') { try { const s = storage(); if (s && s.getItem(BROKEN_KEY) == null) s.setItem(BROKEN_KEY, main.raw); } catch (e) { /* 留不了底也不拦着 */ } }
  if (bak.state === 'ok') { writeKey(DEVICE_KEY, bak.raw); return { ...bak.rec, saved: true }; }
  // 这次打开里已经临时用过一个码（刚才读不了、现在能读了而且确实是空的）：就存这一个，别让玩家看到的设备码变掉
  const code = memo ? memo.code : freshCode(), act = memo ? memo.act : '';
  let saved = writeKey(DEVICE_KEY, JSON.stringify(act ? { code, act } : { code }));
  // 写完再读一遍：另一个页面可能抢先写了它的码，以存下来的那一个为准，两个页面就不会各说各的
  const again = saved ? readKey(DEVICE_KEY) : null;
  if (again && again.state === 'ok') return (memo = { ...again.rec, saved: true });
  if (again && again.state !== 'ok') saved = false;
  return (memo = { code, act, saved });
}

/** 记下验过的启动码（只在验签通过后调用）。device 是验签时用的那个设备码：存下来的码和启动码一定是一对 */
function saveStartCode(device, code) {
  const text = JSON.stringify({ code: device, act: code });
  const ok = writeKey(DEVICE_KEY, text);
  if (ok) writeKey(BACKUP_KEY, text);
  memo = { code: device, act: code, saved: ok };
}

/** 启动时验过存着的启动码之后调用：还没有备份（或备份和主记录不一样）就补一份。主记录一个字节都不动 */
function ensureBackup() {
  const main = readKey(DEVICE_KEY);
  if (main.state !== 'ok' || !main.rec.act) return;
  const bak = readKey(BACKUP_KEY);
  if (bak.state === 'error' || (bak.state === 'ok' && bak.raw === main.raw)) return;
  writeKey(BACKUP_KEY, main.raw);
}

exports.deviceRecord = deviceRecord;
exports.saveStartCode = saveStartCode;
exports.ensureBackup = ensureBackup;
exports.DEVICE_KEY = DEVICE_KEY;
exports.BACKUP_KEY = BACKUP_KEY;
exports.BROKEN_KEY = BROKEN_KEY;
});
