'use strict';
/* 底层：加密存储、GitHub 提交、文件开头（front matter）的读写。界面在 app.js。 */

const OWNER = 'rantsao';
const API = 'https://api.github.com';
const TZ = 'Australia/Melbourne';
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });

/* ---------- 加密：令牌和没同步的稿子都用密码加密后才存进浏览器 ---------- */
const enc = new TextEncoder(), dec = new TextDecoder();
const toB64 = bytes => { let s = ''; const b = new Uint8Array(bytes); for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
const fromB64 = s => Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0));

const Vault = {
  key: null, token: null,
  exists: () => !!localStorage.getItem('studio:vault'),
  async bits(pass, salt) {
    const base = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveBits']);
    return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, base, 256);
  },
  aes: bits => crypto.subtle.importKey('raw', bits, 'AES-GCM', false, ['encrypt', 'decrypt']),
  async derive(pass, salt) { return this.aes(await this.bits(pass, salt)); },
  async seal(value) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    return toB64(iv) + '.' + toB64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, enc.encode(JSON.stringify(value))));
  },
  async open(text) {
    const [iv, data] = text.split('.').map(fromB64);
    return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, this.key, data)));
  },
  async create(token, pass) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    this.key = await this.derive(pass, salt); this.token = token;
    localStorage.setItem('studio:vault', JSON.stringify({ salt: toB64(salt), token: await this.seal(token) }));
  },
  async unlock(pass) { // 返回钥匙原文，只有打开指纹解锁时才用得到
    const v = JSON.parse(localStorage.getItem('studio:vault')), bits = await this.bits(pass, fromB64(v.salt));
    if (!await this.enter(bits)) throw new Error('密码不对');
    return bits;
  },
  async enter(bits) {
    const old = this.key; this.key = await this.aes(bits);
    try { this.token = await this.open(JSON.parse(localStorage.getItem('studio:vault')).token); return true; } catch { this.key = old; return false; }
  },
  async replaceToken(token) {
    const v = JSON.parse(localStorage.getItem('studio:vault'));
    v.token = await this.seal(token); this.token = token;
    localStorage.setItem('studio:vault', JSON.stringify(v));
  },
  wipe() { Object.keys(localStorage).filter(k => k.startsWith('studio:')).forEach(k => localStorage.removeItem(k)); this.key = this.token = null; self.caches?.delete('studio-inbox').catch(() => {}); }
};

/* ---------- 指纹解锁 ----------
   钥匙本身不直接存：安卓 app 里用手机安全硬件里的钥匙加密，浏览器里用通行密钥（WebAuthn PRF）加密，
   两种都必须先验指纹或面容才能解开。密码始终可用。 */
const Bio = {
  salt: enc.encode('案头·指纹解锁·v1'),
  get saved() { try { return JSON.parse(localStorage.getItem('studio:bio')); } catch { return null; } },
  native: () => typeof window.AntouShell?.bioSave === 'function',
  async available() {
    if (this.native()) return AntouShell.bioAvailable();
    try { return !window.AntouShell && !!window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch { return false; }
  },
  call: (name, data) => new Promise((ok, no) => {
    window.bioDone = (err, out) => { window.bioDone = null; err ? no(Object.assign(new Error(err), { cancel: err === 'cancel', gone: err === 'gone' })) : ok(out); };
    AntouShell[name](data);
  }),
  async web(fn) {
    try { return await fn(); }
    catch (e) { throw Object.assign(new Error(e.name === 'NotAllowedError' ? '没有验证成功' : e.message), { cancel: e.name === 'NotAllowedError' || e.name === 'AbortError' }); }
  },
  async prf(id) {
    const c = await this.web(() => navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), rpId: location.hostname, userVerification: 'required',
      allowCredentials: [{ type: 'public-key', id, transports: ['internal'] }], extensions: { prf: { eval: { first: this.salt } } } } }));
    const out = c.getClientExtensionResults().prf?.results?.first;
    if (!out) throw new Error('这个浏览器还不支持用指纹解锁，请继续用密码');
    return Vault.aes(out);
  },
  async enable(bits) {
    if (this.native()) { localStorage.setItem('studio:bio', JSON.stringify({ native: await this.call('bioSave', toB64(bits)) })); return; }
    const c = await this.web(() => navigator.credentials.create({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), rp: { id: location.hostname, name: '案头' },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: '案头', displayName: '案头' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' }, extensions: { prf: { eval: { first: this.salt } } } } }));
    const r = c.getClientExtensionResults().prf;
    if (!r?.enabled) throw new Error('这个浏览器还不支持用指纹解锁，请继续用密码');
    const key = r.results?.first ? await Vault.aes(r.results.first) : await this.prf(c.rawId), iv = crypto.getRandomValues(new Uint8Array(12));
    localStorage.setItem('studio:bio', JSON.stringify({ id: toB64(c.rawId), iv: toB64(iv), data: toB64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bits)) }));
  },
  async unlock() {
    const s = this.saved; let bits;
    if (s.native) { if (!this.native()) throw new Error('请用密码打开'); bits = fromB64(await this.call('bioOpen', s.native)); }
    else bits = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(s.iv) }, await this.prf(fromB64(s.id)), fromB64(s.data));
    if (!await Vault.enter(bits)) throw Object.assign(new Error(), { gone: true });
  },
  disable() { localStorage.removeItem('studio:bio'); }
};

/* ---------- 从相册分享过来的照片 ---------- */
const Inbox = {
  native: () => typeof window.AntouShell?.shares === 'function',
  async count() {
    if (this.native()) return JSON.parse(AntouShell.shares()).length;
    if (!self.caches || !await caches.has('studio-inbox')) return 0;
    return (await (await caches.open('studio-inbox')).keys()).length;
  },
  /* 有的相册不报格式：看文件开头几个字节 */
  async named(f) {
    const b = new Uint8Array(await f.slice(0, 4).arrayBuffer());
    const type = b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : f.type === 'image/jpeg' || f.type === 'image/png' ? '' : f.type;
    return new File([f], f.name, { type });
  },
  async take() { return Promise.all((await this.read()).map(this.named)); },
  async read() {
    const out = [];
    if (this.native()) {
      const list = JSON.parse(AntouShell.shares());
      for (let i = 0; i < list.length; i++) {
        const parts = []; let s;
        if (!AntouShell.shareOpen(i)) { out.push(new File([], list[i].name)); continue; }
        while ((s = AntouShell.shareRead())) { if (s === '!') { parts.length = 0; break; } parts.push(fromB64(s)); await new Promise(r => setTimeout(r)); }
        out.push(new File(parts, list[i].name, { type: list[i].type }));
      }
      AntouShell.shareDone();
      return out;
    }
    if (!await this.count()) return out;
    const box = await caches.open('studio-inbox');
    for (const k of await box.keys()) { const r = await box.match(k); out.push(new File([await r.blob()], decodeURIComponent(r.headers.get('X-Name') || 'photo'), { type: r.headers.get('Content-Type') })); await box.delete(k); }
    return out;
  }
};

/* 本机草稿：写到一半自动存在这台设备上 */
const Local = {
  keys: () => Object.keys(localStorage).filter(k => k.startsWith('studio:draft:')).map(k => k.slice(13)),
  async get(id) { const s = localStorage.getItem('studio:draft:' + id); if (!s) return null; try { return await Vault.open(s); } catch { return null; } },
  async set(id, value) { localStorage.setItem('studio:draft:' + id, await Vault.seal(value)); },
  del(id) { localStorage.removeItem('studio:draft:' + id); }
};

/* ---------- GitHub ---------- */
class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
async function gh(path, { method = 'GET', body, raw, token } = {}) {
  let r;
  try {
    r = await fetch(API + path, {
      method, cache: 'no-store',
      headers: { Authorization: 'Bearer ' + (token || Vault.token), Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      body: body && JSON.stringify(body)
    });
  } catch { throw new ApiError(0, '连不上 GitHub，检查一下网络'); }
  if (r.ok) return raw ? r.blob() : r.status === 204 ? null : r.json();
  const detail = (await r.json().catch(() => ({}))).message || '';
  const msg = r.status === 401 ? '令牌失效或过期了，到「设置」里换一个新的'
    : r.status === 403 && /rate limit/i.test(detail) ? 'GitHub 请求太频繁，过一会儿再试'
    : r.status === 403 ? '令牌没有这个权限（需要 Contents 和 Actions 的读写权限）'
    : r.status === 404 ? '找不到，或者令牌没有包含这个仓库' : `GitHub 出错（${r.status}）${detail}`;
  throw new ApiError(r.status, msg);
}

class Repo {
  constructor(name) { this.name = name; this.base = `/repos/${OWNER}/${name}`; this.files = null; this.texts = new Map(); this.blobs = new Map(); }
  async tree(commit) {
    const c = await gh(`${this.base}/git/commits/${commit}`);
    const t = await gh(`${this.base}/git/trees/${c.tree.sha}?recursive=1`);
    if (t.truncated) throw new Error('仓库文件太多，读不全');
    return { sha: c.tree.sha, files: new Map(t.tree.filter(x => x.type === 'blob').map(x => [x.path, { sha: x.sha, size: x.size }])) };
  }
  async head() { return (await gh(`${this.base}/git/ref/heads/main`)).object.sha; }
  async load(force) { if (!this.files || force) this.files = (await this.tree(await this.head())).files; return this.files; }
  async text(path) {
    const f = (await this.load()).get(path);
    if (!f) throw new Error('文件不在了：' + path);
    if (!this.texts.has(f.sha)) this.texts.set(f.sha, dec.decode(fromB64((await gh(`${this.base}/git/blobs/${f.sha}`)).content)));
    return this.texts.get(f.sha);
  }
  async image(sha) {
    if (!this.blobs.has(sha)) this.blobs.set(sha, gh(`${this.base}/git/blobs/${sha}`, { raw: true }).then(b => URL.createObjectURL(new Blob([b], { type: 'image/jpeg' }))).catch(e => { this.blobs.delete(sha); throw e; }));
    return this.blobs.get(sha);
  }
  /* 把一组改动合成一次提交。
     changes: { path, text } | { path, blob(File) } | { path, sha }（改名用）| { path, remove: true }
     expect: { 路径: 打开时的 sha，新文件为 null }，如果期间别处改过就停下来，不覆盖。 */
  async commit(changes, message, expect = {}, progress = () => {}) {
    const ready = [];
    let n = 0; const total = changes.filter(c => c.blob).length;
    for (const c of changes) {
      if (!c.blob) { ready.push(c); continue; }
      progress(`上传照片 ${++n}/${total}…`);
      const b = await gh(`${this.base}/git/blobs`, { method: 'POST', body: { encoding: 'base64', content: toB64(await c.blob.arrayBuffer()) } });
      ready.push({ path: c.path, sha: b.sha });
    }
    progress('提交…');
    for (let attempt = 0; ; attempt++) {
      const parent = await this.head(), now = await this.tree(parent);
      for (const [path, sha] of Object.entries(expect)) {
        const cur = now.files.get(path)?.sha ?? null;
        if (cur !== sha) { this.files = now.files; throw Object.assign(new Error(sha === null ? '已经有同名的文件了，换个标题或文件名' : '这个文件在别处被改过了，为免覆盖，没有同步'), { conflict: true }); }
      }
      const tree = await gh(`${this.base}/git/trees`, { method: 'POST', body: { base_tree: now.sha, tree: ready.map(c => {
        const e = { path: c.path, mode: '100644', type: 'blob' };
        if (c.remove) e.sha = null; else if (c.sha) e.sha = c.sha; else e.content = c.text;
        return e;
      }) } });
      const made = await gh(`${this.base}/git/commits`, { method: 'POST', body: { message, tree: tree.sha, parents: [parent] } });
      try { await gh(`${this.base}/git/refs/heads/main`, { method: 'PATCH', body: { sha: made.sha, force: false } }); }
      catch (e) { if (e.status === 422 && attempt < 2) continue; throw e; }
      this.files = (await this.tree(made.sha)).files;
      return made.sha;
    }
  }
  async run(sha) { const r = await gh(`${this.base}/actions/runs?branch=main&per_page=1${sha ? '&head_sha=' + sha : ''}`); return r.workflow_runs[0] || null; }
}

/* ---------- 文件开头 ---------- */
/* 只改动动过的那几行，其他行（包括注释）原样保留 */
const quote = s => JSON.stringify(String(s));
const unquote = s => {
  s = s.trim();
  if (s[0] === '"') { try { return JSON.parse(s.replace(/("(?:[^"\\]|\\.)*").*/, '$1')); } catch { return s; } }
  if (s[0] === "'") return s.slice(1, s.lastIndexOf("'")).replace(/''/g, "'");
  return s.replace(/\s+#.*$/, '');
};
class Doc {
  constructor(text) {
    const m = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
    this.lines = m ? m[1].split(/\r?\n/) : [];
    const rest = m ? text.slice(m[0].length) : text;
    this.gap = m ? /^(?:[ \t]*\r?\n)*/.exec(rest)[0] : '\n';
    this.body = m ? rest.slice(this.gap.length) : rest;
  }
  at(key) { return this.lines.findIndex(l => l.startsWith(key + ':')); }
  raw(key) { const i = this.at(key); return i < 0 ? '' : this.lines[i].slice(key.length + 1).trim(); }
  get(key) { return unquote(this.raw(key)); }
  set(key, raw) { // raw 是写进文件的原文；null 表示删掉这一行
    const i = this.at(key);
    if (raw === null) { if (i >= 0) this.lines.splice(i, 1); }
    else if (i >= 0) this.lines[i] = `${key}: ${raw}`;
    else this.lines.push(`${key}: ${raw}`);
  }
  put(key, value) { if (this.get(key) !== value) this.set(key, value === '' ? null : quote(value)); }
  list(key) { return (this.raw(key).match(/"(?:[^"\\]|\\.)*"|'[^']*'|[^\[\],\s][^\[\],]*/g) || []).map(unquote).filter(Boolean); }
  /* 下面这种块：  photos:\n  - file: a.jpg\n    caption: "…" */
  span(key) { const s = this.at(key); if (s < 0) return null; let e = s + 1; while (e < this.lines.length && /^(\s+\S|-\s|\s*$)/.test(this.lines[e])) e++; return [s, e]; }
  items(key) {
    const r = this.span(key), out = []; if (!r) return out;
    for (const l of this.lines.slice(r[0] + 1, r[1])) {
      const m = /^\s*(-\s+)?([\w-]+):\s*(.*)$/.exec(l); if (!m) continue;
      if (m[1]) out.push({});
      if (out.length) out[out.length - 1][m[2]] = unquote(m[3]);
    }
    return out;
  }
  setItems(key, items) {
    const lines = [`${key}:`];
    for (const it of items) Object.entries(it).forEach(([k, v], i) => lines.push(`${i ? '    ' : '  - '}${k}: ${k === 'file' ? v : quote(v)}`));
    const r = this.span(key);
    if (r) this.lines.splice(r[0], r[1] - r[0], ...lines); else this.lines.push(...lines);
  }
  toString() { return `---\n${this.lines.join('\n')}\n---\n${this.gap}${this.body.replace(/\s+$/, '')}${this.body.trim() ? '\n' : ''}`; }
}

/* 文件名：去掉系统不允许的符号 */
const safeName = s => s.replace(/[\\/:*?"<>|#%\u0000-\u001f]/g, '').replace(/^\.+/, '').trim().slice(0, 80);
let pinyinReady;
const loadPinyin = () => pinyinReady ||= new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'vendor/pinyin-pro.js'; s.onload = ok; s.onerror = () => { pinyinReady = null; no(new Error('拼音库没加载出来')); }; document.head.append(s); });
async function toSlug(title) {
  let s = title;
  if (/[^\x00-\x7f]/.test(s)) { await loadPinyin(); s = pinyinPro.pinyin(s, { toneType: 'none', type: 'array', nonZh: 'consecutive', v: true }).join(' '); }
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70);
}
/* 日期还没到（Hugo 按 UTC 零点算，墨尔本上午也算“没到”）时，补一行 publishDate，否则文章不会出现在网站上 */
function fixFuture(doc) {
  const d = doc.get('date'); if (!d || doc.at('publishDate') >= 0) return;
  const t = Date.parse(d.length === 10 ? d + 'T00:00:00Z' : d);
  if (t > Date.now()) doc.set('publishDate', new Date(Date.now()).toISOString().slice(0, 10));
}
if (typeof module !== 'undefined') module.exports = { Doc, safeName, fixFuture };
