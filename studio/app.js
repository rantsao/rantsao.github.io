'use strict';
/* 案头：界面。三个站的源文件都在私有仓库里，这里改完直接提交，GitHub Actions 会自动生成网页并发布。 */

const SITES = {
  writing: { name: '原上草', kind: '写作', url: '/yuanshangcao/', repo: new Repo('yuanshangcao-src'), flow: 'hugo.yml' },
  photo: { name: '荒原', kind: '摄影', url: '/wasteland/', repo: new Repo('wasteland-src'), flow: 'publish.yml' },
  traces: { name: '给养', kind: '影音书', url: '/traces/', repo: new Repo('traces-src'), flow: 'build.yml' }
};
const SECTIONS = { poems: '诗', fiction: '小说', prose: '散文', essays: '随笔', fragments: '随想' };
const W = SITES.writing.repo, P = SITES.photo.repo, T = SITES.traces.repo;
const SELECTED = 'assets/photos/selected/', HOME = 'content/_index.md', BIO = 'content/bio.md', PERSONAL = 'content/personal/';

/* ---------- 小工具 ---------- */
const $ = s => document.querySelector(s);
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v; else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter(k => k != null && k !== false));
  return el;
}
const btn = (text, onclick, cls = '', more) => h('button', { type: 'button', className: cls, onclick, ...more }, text);
const link = (text, href, cls) => h('a', { href, className: cls || '' }, text);
const out = (text, href, cls) => h('a', { href, className: cls || '', target: '_blank', rel: 'noopener' }, text);
let uid = 0;
function field(label, input, hint) {
  input.id ||= 'f' + ++uid;
  return h('div', { className: 'field' }, h('label', { htmlFor: input.id }, label), input, hint && h('p', { className: 'hint' }, hint));
}
const pool = async (list, n, fn) => { const res = []; let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const k = i++; res[k] = await fn(list[k], k); } })); return res; };
const ago = t => { const m = Math.round((Date.now() - new Date(t)) / 6e4); return m < 1 ? '刚刚' : m < 60 ? m + ' 分钟前' : m < 1440 ? Math.round(m / 60) + ' 小时前' : Math.round(m / 1440) + ' 天前'; };

function ask(text, yes, { danger, extra, no = '取消' } = {}) {
  return new Promise(done => {
    const d = $('#dlg'); let ans = null;
    d.replaceChildren(h('p', {}, text), extra || '', h('div', { className: 'row end' }, no && btn(no, () => d.close()), btn(yes, () => { ans = true; d.close(); }, danger ? 'danger' : 'primary')));
    d.onclose = () => done(ans);
    d.showModal();
  });
}
const tell = text => ask(text, '知道了', { no: null });

/* 没有改动时点「同步」：拉一遍 GitHub 上最新的 */
async function pull(repo) { await repo.load(true); dirty = false; status('已经是最新的'); route(); }

/* 底部状态条：提交之后跟着 GitHub Actions，直到发布完 */
let statusTimer, watching = 0;
function status(kids, { keep, bad } = {}) {
  clearTimeout(statusTimer);
  const s = $('#status'); s.hidden = false; s.className = bad ? 'bad' : '';
  s.replaceChildren(h('span', {}, kids), btn('×', () => { s.hidden = true; watching++; }, 'plain', { ariaLabel: '关闭' }));
  if (!keep) statusTimer = setTimeout(() => { s.hidden = true; }, 9000);
}
async function follow(site, sha, since) {
  const me = ++watching, start = Date.now();
  status(`${site.name}：正在发布…`, { keep: true });
  while (me === watching && Date.now() - start < 15 * 6e4) {
    await new Promise(r => setTimeout(r, 6000));
    let run; try { run = await site.repo.run(sha); } catch { continue; }
    if (me !== watching) return;
    if (!run || (since && new Date(run.created_at) < since) || run.status !== 'completed') continue;
    if (run.conclusion === 'success') return status([`${site.name}：已发布，网页一两分钟内更新 `, out('打开', site.url)], { keep: true });
    return status([`${site.name}：发布失败，网站还是原来的样子 `, out('看日志', run.html_url)], { keep: true, bad: true });
  }
}
async function busy(button, fn) {
  const old = button.textContent, all = [...document.querySelectorAll('#app button')].filter(b => !b.disabled);
  all.forEach(b => { b.disabled = true; });
  try { return await fn(t => { button.textContent = t; }); }
  catch (e) { button.textContent = old; await tell(e.message); }
  finally { button.textContent = old; all.forEach(b => { b.disabled = false; }); }
}

/* ---------- 路由 ---------- */
let dirty = false, here = '', drawing = 0, leave = null, receive = null, placing = false, arrived = false;   // leave：离开编辑页前先把稿子存到本机
const go = hash => { if (location.hash === hash) route(); else location.hash = hash; };
addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });
addEventListener('hashchange', async () => {
  if (location.hash === here) return;
  if (leave) { await leave(); dirty = false; }
  if (dirty) {
    const want = location.hash; history.replaceState(null, '', here || '#/');
    if (!await ask('改动还没同步，离开就没有了。', '不要了，离开', { danger: true, no: '留下' })) return;
    dirty = false; location.hash = want; return;
  }
  route();
});
const TABS = [['#/', '总览'], ['#/writing', '写作'], ['#/photos', '照片'], ['#/traces', '给养'], ['#/settings', '设置']];
const ROUTES = [
  [/^#\/writing(?:\/(\w+))?$/, writingView, 1], [/^#\/new\/(\w+)$/, newPiece, 1], [/^#\/edit\/(.+)$/, editor, 1], [/^#\/local\/(.+)$/, editor, 1],
  [/^#\/photos$/, photosView, 2], [/^#\/share$/, shareView, 2], [/^#\/photos\/selected$/, selectedView, 2], [/^#\/photos\/bio$/, bioView, 2], [/^#\/photos\/new$/, () => seriesView(null), 2], [/^#\/photos\/series\/(.+)$/, seriesView, 2],
  [/^#\/traces$/, tracesView, 3], [/^#\/settings$/, settingsView, 4], [/^/, homeView, 0]
];
async function route() {
  if (!Vault.token) return gate();
  if (!arrived) { arrived = true; arrive(); }
  here = location.hash || '#/'; dirty = false; leave = receive = null;
  const me = ++drawing;
  const [re, view, tab] = ROUTES.find(([r]) => r.test(here));
  const main = h('main', {}, h('p', { className: 'muted' }, '读取中…'));
  $('#app').replaceChildren(h('nav', {}, h('span', { className: 'brand' }, '案头'), TABS.map(([href, t], i) => h('a', { href, className: i === tab ? 'on' : '', 'aria-current': i === tab ? 'page' : null }, t))), main);
  scrollTo(0, 0);
  try {
    const kids = await view(...(re.exec(here) || []).slice(1).map(x => x && decodeURIComponent(x)));
    if (me === drawing && kids) main.replaceChildren(...[kids].flat(9).filter(Boolean));
  } catch (e) {
    if (me === drawing) main.replaceChildren(h('p', {}, e.message), h('div', { className: 'row' }, btn('再试一次', route), e.status === 401 && link('去设置', '#/settings', 'button')));
  }
}
const head = (title, ...right) => h('header', {}, h('h1', {}, title), h('div', { className: 'row' }, right));

/* ---------- 进门：第一次设置 / 输密码 ---------- */
const secret = (id, auto, more) => h('input', { type: 'password', id, autocomplete: auto, required: true, ...more });
function gate() {
  const err = h('p', { className: 'err', role: 'alert' });
  const form = (kids, label, fn) => {
    const b = h('button', { className: 'primary' }, label);
    return h('form', { onsubmit: async e => {
      e.preventDefault(); b.disabled = true; b.textContent = '稍等…'; err.textContent = '';
      try { await fn(); route(); } catch (x) { err.textContent = x.message; }
      b.disabled = false; b.textContent = label;
    } }, kids, err, b);
  };
  const user = h('input', { type: 'text', autocomplete: 'username', value: '案头', hidden: true, readOnly: true });
  if (Vault.exists()) {
    const pass = secret('pass', 'current-password'), bio = !!Bio.saved, waiting = h('p', { hidden: true });
    const finger = btn('用指纹打开', async () => {
      err.textContent = ''; finger.disabled = true;
      try { await Bio.unlock(); return route(); }
      catch (e) {
        if (e.gone) { Bio.disable(); finger.hidden = true; err.textContent = '手机的指纹有变动，原来的指纹解锁作废了。用密码打开后，到「设置」里重新打开它。'; }
        else if (!e.cancel) err.textContent = e.message || '没有打开，请用密码';
      }
      finger.disabled = false;
    }, bio ? 'primary wide' : '', { hidden: !bio });
    $('#app').replaceChildren(h('main', { className: 'gate' }, h('h1', {}, '案头'), waiting, finger,
      form([user, field('密码', pass)], '打开', () => Vault.unlock(pass.value)),
      btn('忘了密码', async () => { if (await ask('只能清空重来：需要重新填 GitHub 令牌，这台设备上还没同步的稿子也会丢掉。已经同步的不受影响。', '清空', { danger: true })) { Vault.wipe(); gate(); } }, 'plain')));
    Inbox.count().then(n => { if (n) { waiting.textContent = `打开后就能放进这 ${n} 张照片。`; waiting.hidden = false; } }).catch(() => {});
    // 打开时直接弹指纹；自己点「锁上」之后不自动弹
    if (bio && !sessionStorage.getItem('studio:locked')) return finger.click();
    sessionStorage.removeItem('studio:locked');
    return bio ? finger.focus() : pass.focus();
  }
  const token = secret('token', 'off', { placeholder: 'github_pat_…' }), a = secret('pass', 'new-password', { minLength: 8 }), b = secret('pass2', 'new-password', { minLength: 8 });
  $('#app').replaceChildren(h('main', { className: 'gate' }, h('h1', {}, '案头'), h('p', {}, '在这里管理原上草、荒原和给养。第一次用，需要一个 GitHub 令牌。'), tokenHelp(),
    form([user, field('GitHub 令牌', token), field('给这台设备设一个密码', a, '至少 8 位。令牌和没同步的稿子会用它加密，存在这台设备上；每次打开时输入。'), field('再输一次密码', b)], '开始', async () => {
      if (a.value !== b.value) throw new Error('两次密码不一样');
      await checkToken(token.value.trim()); await Vault.create(token.value.trim(), a.value);
    })));
}
const tokenHelp = () => h('details', { open: !Vault.exists() }, h('summary', {}, '怎么拿令牌'), h('ol', {},
  h('li', {}, out('打开 GitHub 的新建令牌页', 'https://github.com/settings/personal-access-tokens/new'), '，名字随便填，有效期自己选。'),
  h('li', {}, 'Repository access 选 Only select repositories，勾上 ', Object.values(SITES).map((s, i) => [i ? '、' : '', h('code', {}, s.repo.name)]), '。'),
  h('li', {}, 'Permissions 里加上 Contents 和 Actions，都选 Read and write。'),
  h('li', {}, '生成后复制，粘贴到下面。')));
async function checkToken(token) {
  if (!token) throw new Error('先填令牌');
  const bad = [];
  for (const s of Object.values(SITES)) {
    try { await gh(s.repo.base + '/git/ref/heads/main', { token }); await gh(s.repo.base + '/actions/runs?per_page=1', { token }); }
    catch (e) { if (!e.status || e.status === 401) throw e; bad.push(s.repo.name); }
  }
  if (bad.length) throw new Error('这个令牌读不到：' + bad.join('、') + '。检查勾选的仓库，以及 Contents 和 Actions 权限。');
}

/* ---------- 总览 ---------- */
const runText = r => !r ? '还没有发布记录' : r.status !== 'completed' ? '正在发布…' : (r.conclusion === 'success' ? '上次发布成功 · ' : '上次发布失败 · ') + ago(r.updated_at);
async function homeView() {
  const lines = Object.values(SITES).map(s => {
    const st = h('span', { className: 'muted' }, '…');
    s.repo.run().then(r => { st.textContent = runText(r); if (r?.status === 'completed' && r.conclusion !== 'success') { st.className = 'err'; st.append(' ', out('看日志', r.html_url)); } }).catch(e => { st.textContent = e.message; });
    return h('li', {}, h('div', {}, out(s.name, s.url, 'big'), h('span', { className: 'muted' }, ' ' + s.kind)), st);
  });
  const all = await pieces();
  return h('div', { className: 'split' }, h('div', {},
    h('div', { className: 'row quick' }, link('写新的', '#/new/poems', 'button primary'), link('加照片', '#/photos/selected', 'button'), btn('同步给养', e => syncTraces(e.target))),
    h('ul', { className: 'sites' }, lines)), h('div', {},
    await unfinished(all),
    h('h2', {}, '最近写的'), list(all.filter(p => !p.draft && p.section).slice(0, 8))));
}

/* ---------- 写作 ---------- */
async function pieces(force) {
  const files = await W.load(force);
  const paths = [...files.keys()].filter(p => /^content\/.+\.md$/.test(p) && !p.endsWith('_index.md'));
  const res = await pool(paths, 8, async path => {
    const d = new Doc(await W.text(path)), parts = path.split('/');
    return { path, title: d.get('title') || parts.at(-1).slice(0, -3), date: d.get('date').slice(0, 10), draft: d.get('draft') === 'true', weight: +d.get('weight') || 0, slug: d.get('slug'), section: parts.length > 2 ? parts[1] : '', folder: parts.slice(1, -1).join('/'), body: d.body };
  });
  return res.sort((a, b) => b.date.localeCompare(a.date));
}
async function folders() {
  const files = await W.load(), res = [];
  for (const s of Object.keys(SECTIONS)) {
    res.push({ path: s, name: SECTIONS[s] });
    for (const p of files.keys()) { const m = new RegExp(`^content/(${s}/[^/]+)/_index\\.md$`).exec(p); if (m) res.push({ path: m[1], name: `${SECTIONS[s]} · ${new Doc(await W.text(p)).get('title')}`, book: true }); }
  }
  return res;
}
const list = (items, empty = '还没有') => items.length ? h('ul', { className: 'list' }, items.map(p => h('li', {}, h('a', { href: p.href || '#/edit/' + encodeURIComponent(p.path) },
  h('span', { className: 'title' }, p.title || '（没有标题）'), h('span', { className: 'muted' }, p.note ?? p.date.replace(/-/g, '.')))))) : h('p', { className: 'muted' }, empty);
async function unfinished(all) {
  const local = [];
  for (const id of Local.keys()) { const r = await Local.get(id); if (r) local.push({ title: r.f.title, href: (r.path ? '#/edit/' : '#/local/') + encodeURIComponent(id), note: (r.path ? '改动没同步 · ' : '只在这台设备 · ') + ago(r.at), at: r.at }); }
  const drafts = all.filter(p => p.draft).map(p => ({ ...p, note: '草稿' }));
  const rows = [...local.sort((a, b) => b.at - a.at), ...drafts];
  return rows.length ? [h('h2', {}, '没写完的'), list(rows)] : null;
}
async function writingView(section) {
  const all = await pieces(), books = (await folders()).filter(f => f.book), box = h('div', { className: 'groups' });
  const q = h('input', { type: 'search', placeholder: '搜标题和正文', 'aria-label': '搜标题和正文', oninput: draw });
  function draw() {
    const w = q.value.trim().toLowerCase(), hit = all.filter(p => !p.draft && (!section || p.section === section) && (!w || (p.title + '\n' + p.body).toLowerCase().includes(w)));
    if (w) return box.replaceChildren(list(hit, '没找到'));
    box.replaceChildren(...[
      ...books.filter(b => !section || b.path.startsWith(section + '/')).map(b => [h('h2', {}, b.name), list(hit.filter(p => p.folder === b.path).sort((x, y) => x.weight - y.weight))]),
      Object.keys(SECTIONS).filter(s => !section || s === section).map(s => [h('h2', {}, SECTIONS[s]), list(hit.filter(p => p.folder === s))]),
      !section && [h('h2', {}, '页面'), list(all.filter(p => !p.section).map(p => ({ ...p, note: '' })))]
    ].flat(9).filter(Boolean));
  }
  draw();
  return [
    head('写作', btn('同步', e => busy(e.target, () => pull(W))), link('写新的', '#/new/' + (section || 'poems'), 'button primary')), q,
    h('div', { className: 'chips' }, [['', '全部'], ...Object.entries(SECTIONS)].map(([k, t]) => link(t, '#/writing' + (k && '/' + k), (section || '') === k ? 'on' : ''))),
    !section && await unfinished(all), box
  ];
}
function newPiece(section) {
  const id = 'new-' + Date.now();
  history.replaceState(null, '', '#/local/' + id); here = location.hash;
  return editor(id, SECTIONS[section] ? section : 'poems');
}

async function editor(id, folder) {
  const files = await W.load(), isNew = id.startsWith('new-');
  const saved = await Local.get(id);
  if (!isNew && !files.has(id) && !saved) throw new Error('这个文件不在了');
  const src = !isNew && files.has(id) ? new Doc(await W.text(id)) : new Doc('');
  const page = !isNew && id.split('/').length === 2;   // 关于页：只有标题和正文
  const KEYS = ['title', 'slug', 'place', 'description'];
  const clean = {
    f: { ...Object.fromEntries(KEYS.map(k => [k, src.get(k)])), date: isNew ? today() : src.get('date').slice(0, 10), lastmod: src.get('lastmod').slice(0, 10), weight: src.get('weight'), tags: src.list('tags').join('，') },
    body: src.body.replace(/\r\n/g, '\n').replace(/\s+$/, ''), folder: isNew ? folder || 'poems' : id.split('/').slice(1, -1).join('/'), path: isNew ? null : id, sha: isNew ? null : files.get(id)?.sha ?? null
  };
  const rec = saved || structuredClone(clean), f = rec.f, isDraft = src.get('draft') === 'true';
  const live = !isNew && !isDraft;

  const note = h('span', { className: 'muted' }), body = h('textarea', { id: 'body', value: rec.body, placeholder: '正文', 'aria-label': '正文', spellcheck: 'false' });
  let timer, chain = Promise.resolve(), gone = false;
  const same = () => JSON.stringify([rec.f, rec.body, rec.folder]) === JSON.stringify([clean.f, clean.body, clean.folder]);
  const count = () => { const n = (rec.body.match(/[\u3400-\u9fff\uf900-\ufaff]|[A-Za-z0-9]+/g) || []).length; return n + ' 字'; };
  const flush = () => {
    clearTimeout(timer);
    if (gone) return chain;
    if (same()) { Local.del(id); note.textContent = count(); return chain; }
    rec.at = Date.now();
    return chain = chain.then(() => gone ? 0 : Local.set(id, rec)).then(() => { dirty = false; note.textContent = count() + ' · 已存在这台设备'; }).catch(() => { note.textContent = '这台设备存不下了，请尽快同步'; });
  };
  const touch = () => { dirty = true; clearTimeout(timer); timer = setTimeout(flush, 500); note.textContent = count(); if (same()) dirty = false; };
  const bind = (key, props = {}) => h('input', { type: 'text', id: 'f-' + key, value: f[key], autocomplete: 'off', oninput: e => { f[key] = e.target.value; touch(); }, ...props });
  body.oninput = () => { rec.body = body.value; touch(); };
  const onHide = () => { if (!body.isConnected && body.dataset.used) return removeEventListener('visibilitychange', onHide); if (document.hidden && dirty) flush(); };
  addEventListener('visibilitychange', onHide); body.dataset.used = 1;

  const dirs = await folders(), slug = bind('slug', { placeholder: '自动', autocapitalize: 'off' });
  const slugField = field('网址', slug, '网页地址的最后一段，只用小写字母、数字和连字符。发布后再改，旧链接会失效。');
  const weight = bind('weight', { type: 'number', inputMode: 'numeric' }), weightField = field('在集子里排第几', weight);
  const bookNow = () => dirs.find(d => d.path === rec.folder)?.book;
  const nextWeight = async () => Math.max(0, ...(await pieces()).filter(p => p.folder === rec.folder).map(p => p.weight)) + 1;
  const place = h('select', { id: 'folder', onchange: async e => {
    rec.folder = e.target.value; weightField.hidden = !bookNow();
    f.weight = weight.value = bookNow() ? String(await nextWeight()) : ''; touch();
  } }, dirs.map(d => h('option', { value: d.path, selected: d.path === rec.folder }, d.name)));
  weightField.hidden = !bookNow();
  if (isNew && bookNow() && !f.weight) f.weight = weight.value = String(await nextWeight());
  const title = bind('title', { className: 'title-in', placeholder: '标题', 'aria-label': '标题' });

  async function upload(b, asDraft) {
    await busy(b, async say => {
      rec.body = body.value;
      f.title = f.title.trim(); f.slug = f.slug.trim();
      if (!f.title) throw new Error('还没写标题');
      if (!asDraft && !rec.body.trim()) throw new Error('正文是空的');
      if (!page && !f.date) throw new Error('还没填写作日期');
      if (f.slug && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(f.slug)) throw new Error('网址只能用小写字母、数字和连字符');
      if (!page && isNew && !f.slug) { try { f.slug = await toSlug(f.title); } catch { throw new Error('网址没能自动生成，请在「更多」里自己填一个'); } slug.value = f.slug; }
      const others = (await pieces()).filter(p => p.path !== rec.path && p.folder === rec.folder);
      if (f.slug && others.some(p => (p.slug || p.path.split('/').pop().slice(0, -3)) === f.slug)) throw new Error('这个网址别的作品用过了，在「更多」里换一个：' + f.slug);
      const path = rec.path || `content/${rec.folder}/${safeName(f.title) || f.slug}.md`;
      if (!asDraft && !live && !await ask(`把《${f.title}》发布到网站上？所有人都能看到。`, '发布')) return;
      const doc = new Doc(rec.path && files.has(path) ? await W.text(path) : '');
      doc.put('title', f.title);
      if (!page) {
        for (const k of ['date', 'lastmod']) if (doc.get(k).slice(0, 10) !== f[k]) doc.set(k, f[k] || null);
        if (f.weight !== doc.get('weight')) doc.set('weight', f.weight ? String(+f.weight) : null);
        for (const k of ['slug', 'place', 'description']) doc.put(k, f[k].trim());
        const tags = f.tags.split(/[,，、]/).map(t => t.trim()).filter(Boolean);
        if (tags.join() !== doc.list('tags').join()) doc.set('tags', tags.length ? '[' + tags.map(quote).join(', ') + ']' : null);
      }
      doc.set('draft', asDraft ? 'true' : null);
      if (!asDraft) fixFuture(doc);
      doc.body = rec.body;
      const word = asDraft ? (live ? '收回' : '草稿') : live ? '修改' : '发布', save = () => W.commit([{ path, text: doc.toString() }], `${word}《${f.title}》`, { [path]: rec.sha }, say);
      let sha;
      try { sha = await save(); }
      catch (e) {
        if (!e.conflict || !rec.path || !files.has(path)) throw e;
        if (!await ask('这篇在别处被改过了（比如另一台设备）。用这里的版本盖掉那边的？那边的版本在 GitHub 历史里还能找到。', '用这里的', { danger: true })) return;
        rec.sha = W.files.get(path)?.sha ?? null; sha = await save();
      }
      gone = true; clearTimeout(timer); await chain; Local.del(id); dirty = false;
      if (asDraft && !live) status('草稿已存到私有仓库，换设备也能接着写'); else follow(SITES.writing, sha);
      go(asDraft ? '#/edit/' + encodeURIComponent(path) : '#/writing/' + rec.folder.split('/')[0]);
    });
  }
  async function remove(b) {
    if (isNew) { if (await ask('丢掉这篇没同步的稿子？找不回来。', '丢掉', { danger: true })) { gone = true; clearTimeout(timer); await chain; Local.del(id); dirty = false; go('#/writing'); } return; }
    if (!await ask(`从网站上删掉《${src.get('title')}》？GitHub 的历史记录里还留有一份。`, '删掉', { danger: true })) return;
    await busy(b, async say => {
      const sha = await W.commit([{ path: id, remove: true }], `删除《${src.get('title')}》`, { [id]: files.get(id).sha }, say);
      gone = true; clearTimeout(timer); await chain; Local.del(id); dirty = false;
      if (live) follow(SITES.writing, sha); go('#/writing');
    });
  }

  const view = h('div', { className: 'view', hidden: true }), panel = h('div', { className: 'paper' }, title, body);
  const render = () => view.replaceChildren(h('article', { className: 'piece ' + rec.folder.split('/')[0] }, h('h1', {}, f.title), !page && h('p', { className: 'muted' }, f.date.replace(/-/g, '.') + (f.place ? ' · ' + f.place : '')), markdown(body.value)));
  let soon; panel.addEventListener('input', () => { if (!view.hidden) { clearTimeout(soon); soon = setTimeout(render, 200); } });   // 宽屏上边写边看
  const desk = h('div', { className: 'desk' }), toggle = btn('预览', () => {
    const on = view.hidden; view.hidden = !on; desk.classList.toggle('viewing', on); toggle.textContent = on ? '收起预览' : '预览';
    if (on) render();
  });
  note.textContent = count(); leave = flush;
  setTimeout(() => { if (isNew && !f.title) title.focus(); });
  desk.append(panel, view, h('aside', {},
    !page ? h('div', { className: 'grid' }, isNew ? field('放在', place) : [], field('写作日期', bind('date', { type: 'date' })), weightField) : '',
    !page ? h('details', {}, h('summary', {}, '更多'), slugField, field('地点', bind('place', { placeholder: '可不填' })), field('简介', bind('description', { placeholder: '可不填' })),
      field('标签', bind('tags', { placeholder: '用逗号隔开' })), field('编辑日期', bind('lastmod', { type: 'date' }), '不填就按最后一次同步自动算')) : '',
    h('details', {}, h('summary', {}, '排版提示'), h('ul', { className: 'hint' }, h('li', {}, '诗：换行就是换行，空一行是分节。'), h('li', {}, '小说、散文：空一行是分段；单独一行 --- 是场景分隔。'), h('li', {}, '*斜体*　**加粗**　> 引用　### 小标题'))),
    !page ? h('div', { className: 'row foot' }, live && btn('收回成草稿', async e => { const b = e.target; if (await ask(`把《${f.title}》从网站上收回？会变成草稿，之后可以再发布。`, '收回')) upload(b, true); }), btn(isNew ? '丢掉' : '删除', e => remove(e.target), 'danger')) : ''));
  return [
    h('header', { className: 'bar' }, h('div', { className: 'row' }, note), h('div', { className: 'row' }, toggle,
      !live && !page && btn('存草稿', e => upload(e.target, true)), btn(live ? '更新' : '发布', e => upload(e.target, false), 'primary'))),
    saved && !isNew && h('p', { className: 'notice' }, '接着上次没同步的修改。 ', btn('放弃修改', async () => { if (await ask('恢复成网站上的版本？', '放弃修改', { danger: true })) { gone = true; clearTimeout(timer); await chain; Local.del(id); dirty = false; route(); } }, 'plain')),
    isDraft && h('p', { className: 'notice' }, '草稿：存在私有仓库里，网站上看不到。'),
    desk
  ];
}
/* 预览：跟网站一样换行；去掉会执行的东西 */
function markdown(text) {
  const d = new DOMParser().parseFromString(marked.parse(text, { breaks: true, gfm: true }), 'text/html');
  d.querySelectorAll('script,style,iframe,object,embed,form,link,meta,base').forEach(x => x.remove());
  d.querySelectorAll('*').forEach(x => [...x.attributes].forEach(a => { if (/^on|^style$|^id$/i.test(a.name) || /^\s*javascript:/i.test(a.value)) x.removeAttribute(a.name); }));
  d.querySelectorAll('a').forEach(a => { a.target = '_blank'; a.rel = 'noopener'; });
  return h('div', { className: 'content' }, [...d.body.childNodes]);
}

/* ---------- 照片 ---------- */
const nextFrame = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { nextFrame.unobserve(e.target); e.target.load(); } }), { rootMargin: '300px' });
function thumb(item) {
  const img = h('img', { alt: '' });
  if (item.blob) img.src = item.url ||= URL.createObjectURL(item.blob);
  else { img.load = () => P.image(item.sha).then(u => { img.src = u; }).catch(() => { img.alt = '没加载出来'; }); nextFrame.observe(img); }
  return img;
}
const sift = async files => {
  const good = files.filter(f => /^image\/(jpeg|png)$/.test(f.type) && f.size && f.size < 40e6);
  if (good.length < files.length) await tell(`有 ${files.length - good.length} 张没加进来：只收 JPG 和 PNG，每张不超过 40 MB。`);
  return good;
};
/* 从相册分享过来的照片。正在编辑某个相册就直接加进去，否则先问放哪里 */
let shared = [], arriving = Promise.resolve();
const arrive = () => arriving = arriving.then(async () => {
  if (!await Inbox.count()) return;
  status('正在读取分享过来的照片…', { keep: true });
  const good = await sift(await Inbox.take());
  $('#status').hidden = true;
  if (!good.length) return;
  if (receive) { receive(good); return status(`加进来 ${good.length} 张，写好说明后点「同步」`); }
  shared.push(...good); go('#/share');
}).catch(e => { $('#status').hidden = true; return tell('分享过来的照片没读出来：' + e.message); });
window.onShare = () => { if (Vault.token) arrive(); else if (Vault.exists()) gate(); };
async function shareView() {
  if (!shared.length) return [head('分享过来的照片'), h('p', { className: 'muted' }, '还没有。在相册里选好照片，点分享，选「案头」。')];
  const to = href => e => { e.preventDefault(); placing = true; go(href); };
  const row = (title, href, note) => h('li', {}, h('a', { href, onclick: to(href) }, h('span', { className: 'title' }, title), h('span', { className: 'muted' }, note)));
  const series = await seriesList();
  return [head(`${shared.length} 张照片放到哪里？`), h('div', { className: 'strip' }, shared.map(f => thumb({ blob: f }))),
    h('ul', { className: 'list' }, row('Selected Works', '#/photos/selected', ''), series.map(s => row(s.title, '#/photos/series/' + encodeURIComponent(s.dir), s.year)), row('新建系列', '#/photos/new', '')),
    h('p', { className: 'hint' }, '选好后还可以调顺序、写说明，点「同步」才会放到网站上。'),
    h('div', { className: 'row' }, btn('不要了', () => { shared = []; go('#/photos'); }, 'plain'))];
}
/* 相册页面打开时，把刚才选好去处的照片放进来 */
function accept(add) { receive = add; if (placing) { placing = false; add(shared.splice(0)); } }
function pickPhotos(onadd) {
  const input = h('input', { type: 'file', accept: 'image/jpeg,image/png', multiple: true, hidden: true, onchange: async () => {
    const files = [...input.files]; input.value = '';
    const good = await sift(files); if (good.length) onadd(good);
  } });
  return [input, btn('加照片', () => input.click())];
}
const move = (arr, i, d) => { const [x] = arr.splice(i, 1); arr.splice(i + d, 0, x); };
const arrows = (arr, i, draw) => [btn('↑', () => { move(arr, i, -1); draw(i - 1, 0); }, 'square', { disabled: i === 0, ariaLabel: '往前移' }), btn('↓', () => { move(arr, i, 1); draw(i + 1, 1); }, 'square', { disabled: i === arr.length - 1, ariaLabel: '往后移' })];
const refocus = (box, i, k) => { if (i == null) return; const bs = box.children[i]?.querySelectorAll('.square'); (bs?.[k]?.disabled ? bs[1 - k] : bs?.[k])?.focus(); box.children[i]?.scrollIntoView({ block: 'nearest' }); };
const ascii = name => name.replace(/\.\w+$/, '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'photo';
const ext = b => b.type === 'image/png' ? '.png' : '.jpg';

async function seriesList() {
  const files = await P.load(), res = [];
  for (const p of files.keys()) { const m = /^content\/personal\/([^/]+)\/index\.md$/.exec(p); if (m) { const d = new Doc(await P.text(p)); res.push({ dir: m[1], title: d.get('title'), year: d.get('year'), weight: +d.get('weight') || 0, draft: d.get('draft') === 'true' }); } }
  return res.sort((a, b) => a.weight - b.weight);
}
async function photosView() {
  const n = new Doc(await P.text(HOME)).items('photos').length, series = await seriesList();
  return [head('照片', btn('同步', e => busy(e.target, () => pull(P))), out('看网站', SITES.photo.url, 'button')),
    shared.length > 0 && h('p', { className: 'notice' }, `还有 ${shared.length} 张分享过来的照片没放好。 `, link('去放', '#/share')),
    list([{ title: 'Selected Works', href: '#/photos/selected', note: n + ' 张' }, { title: 'Bio', href: '#/photos/bio', note: '' }]),
    h('h2', {}, 'Personal 系列'), list(series.map(s => ({ title: s.title, href: '#/photos/series/' + encodeURIComponent(s.dir), note: s.draft ? '草稿' : s.year }))),
    h('div', { className: 'row' }, link('新建系列', '#/photos/new', 'button'))];
}
async function selectedView() {
  const files = await P.load(), doc = new Doc(await P.text(HOME)), sha0 = files.get(HOME).sha;
  const items = doc.items('photos').map(x => ({ ...x, sha: files.get(SELECTED + x.file)?.sha })), box = h('div', { className: 'photos' });
  const before = items.map(x => x.file);
  const draw = (i, k) => {
    box.replaceChildren(...items.map((it, i) => h('figure', { className: it.blob ? 'fresh' : '' }, thumb(it), h('div', {},
      field('说明', h('input', { type: 'text', value: it.caption || '', placeholder: '地点, 年份. 胶卷.', oninput: e => { it.caption = e.target.value; dirty = true; } })),
      field('画面描述', h('input', { type: 'text', value: it.alt || '', placeholder: '给读屏软件用', oninput: e => { it.alt = e.target.value; dirty = true; } })),
      h('div', { className: 'row' }, arrows(items, i, (a, b) => { dirty = true; draw(a, b); }), btn('拿掉', async () => { if (await ask('从 Selected Works 里拿掉这张？点「同步」后生效。', '拿掉')) { items.splice(items.indexOf(it), 1); dirty = true; draw(); } }, 'plain'))))));
    refocus(box, i, k);
  };
  draw();
  const add = fs => { items.push(...fs.map(blob => ({ blob, caption: '', alt: '' }))); dirty = true; draw(items.length - fs.length, 1); };
  accept(add);
  const save = btn('同步', () => busy(save, async say => {
    if (!dirty) return pull(P);
    if (!items.length) throw new Error('至少留一张');
    if (items.some(x => !x.caption?.trim())) throw new Error('有照片还没写说明');
    const changes = [], expect = { [HOME]: sha0 }, used = new Set([...files.keys()].filter(p => p.startsWith(SELECTED)).map(p => p.slice(SELECTED.length)));
    let n = Math.max(0, ...[...used].map(f => parseInt(f, 10) || 0));
    for (const it of items) if (it.blob) { const file = `${String(++n).padStart(2, '0')}-${ascii(it.blob.name)}${ext(it.blob)}`; it.newFile = file; changes.push({ path: SELECTED + file, blob: it.blob }); expect[SELECTED + file] = null; }
    const keep = new Set(items.map(x => x.newFile || x.file));
    for (const f of before) if (!keep.has(f) && files.has(SELECTED + f)) changes.push({ path: SELECTED + f, remove: true });
    doc.setItems('photos', items.map(({ sha, blob, url, newFile, file, caption, alt, ...rest }) => ({ file: newFile || file, caption: caption.trim(), alt: (alt || '').trim() || caption.trim(), ...rest })));
    changes.push({ path: HOME, text: doc.toString() });
    const sha = await P.commit(changes, '更新 Selected Works', expect, say);
    dirty = false; follow(SITES.photo, sha); go('#/photos');
  }), 'primary');
  return [h('header', { className: 'bar' }, h('h1', {}, 'Selected Works'), h('div', { className: 'row' }, pickPhotos(add), save)),
    h('p', { className: 'hint' }, '原图只存在私有仓库；网站上的是压缩过的，去掉了拍摄地点和设备信息，并加了水印。'), box];
}
async function seriesView(dir) {
  const files = await P.load(), index = dir && `${PERSONAL}${dir}/index.md`, isNew = !dir;
  if (dir && !files.has(index)) throw new Error('这个系列不在了');
  const doc = new Doc(isNew ? '' : await P.text(index)), sha0 = isNew ? null : files.get(index).sha, isDraft = doc.get('draft') === 'true';
  const base = d => `${PERSONAL}${d}/pages/`;
  const pages = isNew ? [] : [...files].filter(([p]) => p.startsWith(base(dir))).sort(([a], [b]) => a < b ? -1 : 1).map(([p, x]) => ({ name: p.slice(base(dir).length), sha: x.sha }));
  const before = pages.map(p => p.name), box = h('div', { className: 'pages' });
  const f = { title: doc.get('title'), year: isNew ? today().slice(0, 4) : doc.get('year'), en: doc.get('summary_en'), cn: doc.get('summary_cn'), purchase: doc.at('purchase') >= 0 };
  const on = k => e => { f[k] = e.target.value; dirty = true; };
  const draw = (i, k) => {
    box.replaceChildren(...pages.map((it, i) => h('figure', { className: it.blob ? 'fresh' : '' }, thumb(it), h('div', { className: 'row' }, arrows(pages, i, (a, b) => { dirty = true; draw(a, b); }), i ? h('span', { className: 'muted' }, i + 1) : h('span', { className: 'muted' }, '封面'),
      btn('拿掉', async () => { if (await ask('从这个系列里拿掉这张？点「同步」后生效。', '拿掉')) { pages.splice(pages.indexOf(it), 1); dirty = true; draw(); } }, 'plain')))));
    refocus(box, i, k);
  };
  draw();
  const add = fs => { pages.push(...fs.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })).map(blob => ({ blob }))); dirty = true; draw(pages.length - fs.length, 1); };
  accept(add);
  const upload = (b, draft) => busy(b, async say => {
    if (!dirty && !isNew && draft === isDraft) return pull(P);
    if (!f.title.trim()) throw new Error('还没写标题');
    if (!pages.length) throw new Error('还没有照片');
    if (!draft && (isNew || isDraft) && !await ask(`把「${f.title.trim()}」发布到网站上？所有人都能看到。`, '发布')) return;
    let d = dir;
    if (isNew) { d = await toSlug(f.title); if (!d) throw new Error('标题里要有文字或数字'); if (files.has(`${PERSONAL}${d}/index.md`)) throw new Error('已经有同名的系列了'); }
    const changes = [], width = Math.max(2, String(pages.length).length);
    // 顺序没变就保留原文件名，否则按新顺序重新编号（版权年份按照片内容认，改名不影响）
    const plain = pages.every((p, i) => p.name && (!i || pages[i - 1].name < p.name));
    const after = new Map();
    pages.forEach((p, i) => {
      const name = plain ? p.name : `${String(i + 1).padStart(width, '0')}-${p.name ? p.name.replace(/^\d+-/, '') : ascii(p.blob.name) + ext(p.blob)}`;
      after.set(name, p);
    });
    for (const [name, p] of after) { if (p.blob) changes.push({ path: base(d) + name, blob: p.blob }); else if (p.name !== name) changes.push({ path: base(d) + name, sha: p.sha }); }
    for (const name of before) if (!after.has(name)) changes.push({ path: base(d) + name, remove: true });
    doc.put('title', f.title.trim());
    if (doc.get('year') !== f.year) doc.set('year', /^\d+$/.test(f.year) ? f.year : quote(f.year));
    if (isNew) doc.set('weight', String(Math.max(0, ...(await seriesList()).map(s => s.weight)) + 10));
    if (doc.get('description') === doc.get('summary_en')) doc.put('description', f.en.trim());
    doc.put('summary_en', f.en.trim()); doc.put('summary_cn', f.cn.trim());
    if (f.purchase !== doc.at('purchase') >= 0) doc.set('purchase', f.purchase ? quote('Available for Purchase · 可购买') : null);
    doc.set('draft', draft ? 'true' : null);
    const path = `${PERSONAL}${d}/index.md`;
    changes.push({ path, text: doc.toString() });
    const expect = { [path]: sha0 }; pages.forEach(p => { if (p.name) expect[base(d) + p.name] = p.sha; });
    const sha = await P.commit(changes, `${isNew ? '新系列' : '更新系列'}：${f.title.trim()}`, expect, say);
    dirty = false; if (draft && (isNew || isDraft)) status('草稿已存到私有仓库，网站上看不到'); else follow(SITES.photo, sha);
    go('#/photos');
  });
  const area = k => h('textarea', { className: 'short', value: f[k], oninput: on(k) });
  return [h('header', { className: 'bar' }, h('h1', {}, isNew ? '新建系列' : f.title), h('div', { className: 'row' }, (isNew || isDraft) && btn('存草稿', e => upload(e.target, true)), btn(isNew || isDraft ? '发布' : '同步', e => upload(e.target, false), 'primary'))),
    isDraft && h('p', { className: 'notice' }, '草稿：网站上看不到。'),
    h('div', { className: 'grid' }, field('标题', h('input', { type: 'text', value: f.title, oninput: on('title') })), field('年份', h('input', { type: 'text', value: f.year, oninput: on('year') }))),
    field('英文介绍', area('en')), field('中文介绍', area('cn')),
    h('label', { className: 'check' }, h('input', { type: 'checkbox', checked: f.purchase, onchange: e => { f.purchase = e.target.checked; dirty = true; } }), '显示「可购买」'),
    h('header', {}, h('h2', {}, '照片'), h('div', { className: 'row' }, pickPhotos(add))), box];
}
async function bioView() {
  const doc = new Doc(await P.text(BIO)), sha0 = P.files.get(BIO).sha, items = doc.items('lines'), box = h('div');
  const draw = () => box.replaceChildren(...items.map((it, i) => h('section', { className: 'pair' },
    field('英文', h('textarea', { className: 'short', value: it.en || '', oninput: e => { it.en = e.target.value; dirty = true; } })),
    field('中文', h('textarea', { className: 'short', value: it.cn || '', oninput: e => { it.cn = e.target.value; dirty = true; } })),
    h('div', { className: 'row' }, arrows(items, i, () => { dirty = true; draw(); }), btn('删掉这段', () => { items.splice(i, 1); dirty = true; draw(); }, 'plain')))));
  draw();
  const save = btn('同步', () => busy(save, async say => {
    if (!dirty) return pull(P);
    const one = s => (s || '').replace(/\s*\n\s*/g, ' ').trim(), rows = items.map(x => ({ ...x, en: one(x.en), cn: one(x.cn) })).filter(x => x.en || x.cn);
    if (!rows.length) throw new Error('至少留一段');
    doc.setItems('lines', rows);
    const sha = await P.commit([{ path: BIO, text: doc.toString() }], '更新 Bio', { [BIO]: sha0 }, say);
    dirty = false; follow(SITES.photo, sha); go('#/photos');
  }), 'primary');
  return [h('header', { className: 'bar' }, h('h1', {}, 'Bio'), h('div', { className: 'row' }, save)), box, h('div', { className: 'row' }, btn('加一段', () => { items.push({ en: '', cn: '' }); dirty = true; draw(); }))];
}

/* ---------- 给养 ---------- */
const syncTraces = b => busy(b, async say => {
  say('稍等…'); const since = new Date(Date.now() - 6e4);
  await gh(`${T.base}/actions/workflows/${SITES.traces.flow}/dispatches`, { method: 'POST', body: { ref: 'main' } });
  follow(SITES.traces, null, since);
});
async function tracesView() {
  await T.load();
  const run = h('p', { className: 'muted' }, '…');
  T.run().then(r => { run.textContent = runText(r); }).catch(e => { run.textContent = e.message; });
  const editorFor = async ({ file, title, hint, make, inputs, show, message }) => {
    let text = await T.text(file), rows = text.split('\n'), sha0 = T.files.get(file).sha;
    const box = h('ul', { className: 'list rows' }), changed = new Set();
    const draw = () => box.replaceChildren(...rows.map((l, i) => l.trim() && !l.trim().startsWith('#') ? h('li', {}, h('span', { className: changed.has(l) ? 'title fresh' : 'title' }, show(l)), btn('去掉', () => { rows.splice(i, 1); changed.add('x'); mark(); draw(); }, 'plain')) : null).filter(Boolean));
    const save = btn('同步', () => busy(save, async say => {
      const sha = await T.commit([{ path: file, text: rows.join('\n').replace(/\n*$/, '\n') }], message, { [file]: sha0 }, say);
      dirty = false; follow(SITES.traces, sha); route();
    }), 'primary', { hidden: true });
    const mark = () => { dirty = true; save.hidden = false; };
    const form = h('form', { className: 'grid', onsubmit: async e => {
      e.preventDefault(); const l = make(...inputs.map(x => x.value.trim())); if (typeof l !== 'string') return tell(l.error);
      while (rows.length && !rows.at(-1).trim()) rows.pop();
      rows.push(l); changed.add(l); inputs.forEach(x => { x.value = ''; }); mark(); draw();
    } }, inputs, h('button', {}, '加上'));
    draw();
    return h('details', {}, h('summary', {}, title), h('p', { className: 'hint' }, hint), form, h('div', { className: 'row' }, save), box);
  };
  const inp = p => h('input', { type: 'text', placeholder: p, 'aria-label': p, autocapitalize: 'off', autocomplete: 'off' });
  const black = await editorFor({ file: 'blacklist.txt', title: '不显示的影片和书', message: '更新黑名单', hint: '粘贴 Trakt 或 NeoDB 的页面链接就行。',
    inputs: [inp('链接'), inp('备注，可不填')],
    make: (u, n) => { const id = u.split(/[?#]/)[0].replace(/\/+$/, '').split('/').pop(); return /^[\w-]+$/.test(id) ? id.padEnd(47) + ' # ' + (n || id).replace(/#/g, '') : { error: '没认出这个链接' }; },
    show: l => { const [id, n] = l.split('#'); return n?.trim() || id.trim(); } });
  const alias = await editorFor({ file: 'artist-aliases.txt', title: '艺人别名', message: '更新艺人别名', hint: '找不到封面时，用右边的名字去搜；网站上也显示右边的名字。',
    inputs: [inp('记录里的名字'), inp('别的叫法')],
    make: (a, b) => a && b && !/[=#]/.test(a + b) ? `${a} = ${b}` : { error: '两边都要填，不能有 = 和 #' },
    show: l => l.split('#')[0].trim() });
  return [head('给养', out('看网站', SITES.traces.url, 'button'), btn('现在同步', e => syncTraces(e.target), 'primary')), run,
    h('p', { className: 'hint' }, '看过的、读过的、听过的会自动从 Trakt、NeoDB 和 ListenBrainz 同步过来。刚标记完想马上看到，就点「现在同步」。'), h('div', { className: 'split' }, black, alias)];
}

/* ---------- 设置 ---------- */
function bioSetting() {
  const box = h('div');
  const draw = async () => {
    const on = !!Bio.saved, can = on || await Bio.available();
    box.replaceChildren(h('h2', {}, '指纹解锁'), !can
      ? h('p', { className: 'hint' }, window.AntouShell && !Bio.native() ? '装上 1.2 版的安装包后就能用。' : '这台设备或浏览器用不了指纹解锁。')
      : h('div', { className: 'row' }, on ? btn('关掉', () => { Bio.disable(); draw(); }) : btn('打开', enable, 'primary'), on && h('span', { className: 'muted' }, '已打开')),
      can ? h('p', { className: 'hint' }, '打开案头时用指纹或面容代替密码。密码还是要记住：换指纹、换手机时用得到。') : '');
  };
  async function enable() {
    const pass = secret('bio-pass', 'current-password'), err = h('p', { className: 'err', role: 'alert' });
    pass.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('#dlg .primary').click(); } };
    if (!await ask('先输一次密码，确认是你。', '下一步', { extra: h('div', {}, field('密码', pass), err) })) return;
    try { await Bio.enable(await Vault.unlock(pass.value)); status('指纹解锁打开了，下次打开案头就能用'); }
    catch (e) { if (!e.cancel) await tell(e.message); }
    draw();
  }
  draw();
  return box;
}
function themeChips() {
  const box = h('div', { className: 'row' });
  const draw = () => box.replaceChildren(...[['auto', '自动'], ['light', '浅色'], ['dark', '深色']].map(([k, t]) => btn(t, () => { Theme.set(k); draw(); box.querySelector('.primary').focus(); }, Theme.get() === k ? 'primary' : '', { ariaPressed: String(Theme.get() === k) })));
  draw();
  return [box, h('p', { className: 'hint' }, '自动：跟着手机或电脑的深浅色设置变。')];
}
let installer;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installer = e; if (here === '#/settings') route(); });
function settingsView() {
  const t = secret('token', 'off', { placeholder: 'github_pat_…' });
  const save = btn('换上', () => busy(save, async () => { await checkToken(t.value.trim()); await Vault.replaceToken(t.value.trim()); t.value = ''; status('令牌换好了'); }), 'primary');
  return [head('设置', btn('锁上', async () => { if (dirty) return; sessionStorage.setItem('studio:locked', 1); Vault.key = Vault.token = null; location.reload(); })),
    bioSetting(), h('h2', {}, '深浅色'), themeChips(),
    installer && h('div', { className: 'row' }, btn('装到桌面', async () => { await installer.prompt(); installer = null; route(); }, 'primary')),
    h('h2', {}, '换 GitHub 令牌'), tokenHelp(), field('新令牌', t), h('div', { className: 'row' }, save),
    h('h2', {}, '这台设备'), h('p', { className: 'hint' }, '令牌和没同步的稿子只存在这台设备上，用你的密码加密。不再用这台设备时，把它们清掉。'),
    h('div', { className: 'row' }, btn('清空这台设备', async () => { if (await ask('清掉令牌和还没同步的稿子？已经同步的不受影响。', '清空', { danger: true })) { Vault.wipe(); location.hash = '#/'; gate(); } }, 'danger'))];
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
route();
