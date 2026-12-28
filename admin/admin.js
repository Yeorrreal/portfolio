'use strict';
/* 관리자 페이지: GitHub API로 저장소에 바로 커밋한다. 토큰은 이 브라우저에만 저장된다. */
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
if (location.protocol !== 'https:' && !LOCAL) location.replace('https://' + location.host + location.pathname);

const REPO = 'Yeorrreal/portfolio', BRANCH = 'main', KEY = 'portfolio-admin-token';
const MAX_MB = 35;
const HANGUL = /[가-힣]/;
const $ = id => document.getElementById(id);
const S = { token: '', sha: '', paths: new Set(), web: {}, order: [], savedOrder: [], hidden: [], proj: {}, cur: null, busy: false };

/* ── GitHub ── */
async function api(path, method = 'GET', body) {
  const res = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    method, cache: 'no-store',
    headers: { Authorization: `Bearer ${S.token}`, Accept: 'application/vnd.github+json' },
    body: body && JSON.stringify(body)
  });
  if (!res.ok) {
    const e = new Error((await res.json().catch(() => ({}))).message || `HTTP ${res.status}`);
    e.status = res.status;
    throw e;
  }
  return res.json();
}
const enc = p => p.split('/').map(encodeURIComponent).join('/');
const raw = (p, sha = S.sha) => `https://raw.githubusercontent.com/${REPO}/${sha}/${enc(p)}`;
async function readText(path, sha) {
  const r = await fetch(raw(path, sha));
  if (!r.ok) throw new Error(`${path} 읽기 실패 (${r.status})`);
  return r.text();
}
const headSha = async () => (await api(`/git/ref/heads/${BRANCH}`)).object.sha;

/* ── text.txt ── */
const getKey = (txt, k) => (txt.match(new RegExp(`^${k}:[ \\t]*(.*)$`, 'm')) || [, ''])[1].trim();
function setKey(txt, k, v) {
  const line = `${k}: ${v}`, re = new RegExp(`^${k}:.*$`, 'm');
  if (re.test(txt)) return txt.replace(re, () => line);
  return (txt ? txt.replace(/\n*$/, '\n') : '') + line + '\n';
}
const oneLine = v => v.replace(/\s*\n\s*/g, ' ').trim();
const TEXT_KEYS = ['titleKo', 'descKo', 'titleEn', 'descEn', 'playUrl'];

function makeProject(txt) {
  const p = { f: {}, was: {}, images: getKey(txt, 'images').split(/\s+/).filter(Boolean).map(ref => ({ ref })), isNew: false };
  for (const k of TEXT_KEYS) p.f[k] = p.was[k] = getKey(txt, k);
  p.thumb = p.wasThumb = getKey(txt, 'thumb');
  p.wasImages = p.images.map(i => i.ref).join(' ');
  p.auto = true;
  return p;
}
const changed = p => p.isNew || TEXT_KEYS.some(k => oneLine(p.f[k]) !== p.was[k]) || p.thumb !== p.wasThumb || p.images.map(i => i.ref).join(' ') !== p.wasImages;
const dirty = () => S.order.join('\n') !== S.savedOrder.join('\n') || Object.values(S.proj).some(changed);

/* 최신 text.txt 위에 바꾼 항목만 덮어쓴다 (자동 번역이 그사이 커밋됐어도 안 지워지게) */
function merge(txt, p) {
  const now = Object.fromEntries(TEXT_KEYS.map(k => [k, oneLine(p.f[k])]));
  const diff = k => now[k] !== p.was[k];
  for (const k of TEXT_KEYS) if (p.isNew ? k !== 'playUrl' || now[k] : diff(k)) txt = setKey(txt, k, now[k]);
  const want = new Set(getKey(txt, 'translate').split(/\s+/).filter(Boolean));
  for (const [ko, en, tag] of [['descKo', 'descEn', 'desc'], ['titleKo', 'titleEn', 'title']]) {
    if (diff(en)) want.delete(tag);
    if (diff(ko) && !diff(en)) {
      if (!HANGUL.test(now[ko])) {
        want.delete(tag);
        if (tag === 'title') txt = setKey(txt, 'titleEn', now.titleKo);
      } else if (p.auto) want.add(tag);
    }
  }
  if (want.size || getKey(txt, 'translate')) txt = setKey(txt, 'translate', [...want].join(' '));
  const imgs = p.images.map(i => i.ref).join(' ');
  if (p.isNew || imgs !== p.wasImages) {
    txt = setKey(txt, 'layout', ['text', ...p.images.map(() => 'img')].join(' '));
    txt = setKey(txt, 'images', imgs);
  }
  if (p.thumb !== p.wasThumb) txt = setKey(txt, 'thumb', p.thumb);
  return txt;
}

/* ── 불러오기 ── */
async function load() {
  status('불러오는 중…');
  const sha = await headSha();
  const tree = await api(`/git/trees/${sha}?recursive=1`);
  if (tree.truncated) throw new Error('저장소 파일 목록이 너무 커서 다 읽지 못했어.');
  const paths = new Set(tree.tree.map(t => t.path.normalize('NFC')));
  const folders = [...paths].map(p => (p.match(/^projects\/([^/]+)\/text\.txt$/) || [])[1]).filter(Boolean);
  const order = JSON.parse(await readText('projects/index.json', sha));
  const web = JSON.parse(await readText('web/manifest.json', sha).catch(() => '{}'));
  const proj = {};
  await Promise.all(folders.map(async n => { proj[n] = makeProject(await readText(`projects/${n}/text.txt`, sha)); }));
  Object.assign(S, { sha, paths, web, proj, order: order.filter(n => proj[n]) });
  S.savedOrder = [...S.order];
  S.hidden = folders.filter(n => !S.order.includes(n));
  if (!proj[S.cur]) S.cur = S.order[0] || null;
  status('');
  draw();
}

/* ── 저장 ── */
const b64 = file => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1));
  r.onerror = () => no(new Error(`${file.name} 읽기 실패`));
  r.readAsDataURL(file);
});
async function save() {
  if (S.busy) return;
  const edited = Object.entries(S.proj).filter(([, p]) => changed(p));
  const untitled = edited.find(([, p]) => !p.f.titleKo.trim());
  if (untitled) { S.cur = untitled[0]; draw(); return status('제목을 먼저 써 줘.', true); }
  S.busy = true; draw();
  try {
    const files = edited.flatMap(([n, p]) => p.images.filter(i => i.file).map(i => [n, i]));
    let done = 0;
    for (const [, i] of files) {
      status(`사진 올리는 중 ${++done}/${files.length}`);
      if (!i.blob) i.blob = (await api('/git/blobs', 'POST', { content: await b64(i.file), encoding: 'base64' })).sha;
    }
    status('저장하는 중…');
    for (let attempt = 0; ; attempt++) {
      const head = await headSha();
      const base = (await api(`/git/commits/${head}`)).tree.sha;
      const put = (path, extra) => ({ path, mode: '100644', type: 'blob', ...extra });
      const tree = files.map(([n, i]) => put(`projects/${n}/${i.ref}`, { sha: i.blob }));
      for (const [n, p] of edited) {
        const path = `projects/${n}/text.txt`;
        tree.push(put(path, { content: merge(p.isNew ? '' : await readText(path, head), p) }));
      }
      if (S.order.join('\n') !== S.savedOrder.join('\n')) tree.push(put('projects/index.json', { content: JSON.stringify(S.order, null, 2) + '\n' }));
      const t = await api('/git/trees', 'POST', { base_tree: base, tree });
      const names = edited.map(([, p]) => p.f.titleKo.trim()).join(', ') || '순서';
      const c = await api('/git/commits', 'POST', { message: `관리자: ${names} 수정`, tree: t.sha, parents: [head] });
      try { await api(`/git/refs/heads/${BRANCH}`, 'PATCH', { sha: c.sha, force: false }); break; }
      catch (e) { if (attempt >= 2 || ![409, 422].includes(e.status)) throw e; }
    }
    for (const [, i] of files) URL.revokeObjectURL(i.url);
    S.busy = false;
    await load();
    status('저장했어. 1~3분 뒤 사이트에 반영돼.');
  } catch (e) {
    S.busy = false; draw();
    fail(e);
  }
}

/* ── 화면 ── */
function status(msg, err) { $('status').textContent = msg; $('status').className = err ? 'err' : ''; }
function fail(e) {
  status(e.status === 401 ? '토큰이 만료됐거나 틀렸어. 로그아웃하고 새 토큰을 넣어 줘.'
    : e.status === 403 || e.status === 404 ? '이 토큰에는 저장 권한이 없어. Contents를 Read and write로 설정했는지 확인해 줘.'
    : `실패: ${e.message}`, true);
}
function h(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(k => k != null));
  return e;
}
const btn = (text, label, onclick, disabled = false) => {
  const b = h('button', { type: 'button', textContent: text, onclick, disabled: disabled || S.busy, title: label });
  b.setAttribute('aria-label', label);
  return b;
};
const swap = (a, i, j) => { [a[i], a[j]] = [a[j], a[i]]; };
const title = n => S.proj[n].f.titleKo || '제목 없음';
function touch() { $('save').disabled = S.busy || !dirty(); $('new').disabled = S.busy; }

function draw() { drawList(); drawEditor(); touch(); }
function drawList() {
  $('list').replaceChildren(...S.order.map((n, i) => {
    const li = h('li', { className: n === S.cur ? 'on' : '' },
      h('button', { type: 'button', className: 'name', textContent: title(n), onclick: () => { S.cur = n; draw(); } }),
      btn('↑', `${title(n)} 위로`, () => { swap(S.order, i, i - 1); draw(); }, i === 0),
      btn('↓', `${title(n)} 아래로`, () => { swap(S.order, i, i + 1); draw(); }, i === S.order.length - 1));
    li.querySelectorAll('button:not(.name)').forEach(b => { b.className = 'mv'; });
    return li;
  }));
  sortable($('list'), S.order, false);
  $('hidden-box').hidden = !S.hidden.length;
  $('hidden-list').replaceChildren(...S.hidden.map(n => h('li', {},
    h('button', { type: 'button', className: 'name', textContent: title(n), onclick: () => { S.cur = n; draw(); } }),
    btn('다시 올리기', `${title(n)} 다시 올리기`, () => { S.hidden = S.hidden.filter(x => x !== n); S.order.push(n); S.cur = n; draw(); }))));
}

/* 끌어서 순서 바꾸기. 놓일 자리는 파란 선으로 보인다 */
function sortable(box, arr, across) {
  const items = [...box.children];
  let from = null, to = null;
  const clear = () => items.forEach(el => el.classList.remove('before', 'after', 'dragged'));
  const spot = e => {
    // 항목 사이 빈틈에 놓아도 되도록 가장 가까운 항목을 고른다
    let best = 0, min = Infinity;
    items.forEach((el, i) => {
      const q = el.getBoundingClientRect();
      const dx = Math.max(q.left - e.clientX, 0, e.clientX - q.right), dy = Math.max(q.top - e.clientY, 0, e.clientY - q.bottom);
      const d = dx * dx + dy * dy;
      if (d < min) { min = d; best = i; }
    });
    const q = items[best].getBoundingClientRect();
    return [best, across ? e.clientX > q.left + q.width / 2 : e.clientY > q.top + q.height / 2];
  };
  items.forEach((el, i) => {
    el.draggable = !S.busy;
    el.ondragstart = e => {
      from = i;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', '');
      setTimeout(() => el.classList.add('dragged'));
    };
    el.ondragend = () => { from = to = null; clear(); };
  });
  box.ondragover = e => {
    if (from === null) return;
    e.preventDefault();
    const [i, after] = spot(e);
    to = i + (after ? 1 : 0);
    items.forEach((el, k) => {
      el.classList.toggle('before', k === i && !after);
      el.classList.toggle('after', k === i && after);
    });
  };
  box.ondrop = e => {
    if (from === null || to === null) return;
    e.preventDefault();
    const at = to > from ? to - 1 : to;
    arr.splice(at, 0, arr.splice(from, 1)[0]);
    draw();
  };
}

const ytId = s => (s.match(/[?&]v=([^&]+)/) || s.match(/youtu\.be\/([^?&]+)/) || [])[1];
function preview(n, i) {
  const yt = ytId(i.ref);
  if (yt) return h('img', { src: `https://img.youtube.com/vi/${encodeURIComponent(yt)}/mqdefault.jpg`, alt: '' });
  const path = `projects/${n}/${i.ref}`;
  const src = i.url || raw((S.web[path] || {}).thumb || path);
  return /\.(mp4|mov|webm)$/i.test(i.ref)
    ? h('video', { src, muted: true, preload: 'metadata' })
    : h('img', { src, alt: '', loading: 'lazy' });
}
function field(p, key, label, area) {
  const el = h(area ? 'textarea' : 'input', { value: p.f[key], disabled: S.busy });
  el.oninput = () => { p.f[key] = el.value; if (key === 'titleKo') drawList(); touch(); };
  return h('label', { className: 'field' }, h('span', { textContent: label }), el);
}
function drawEditor() {
  const n = S.cur, p = S.proj[n];
  if (!p) return $('editor').replaceChildren();
  const auto = h('input', { type: 'checkbox', checked: p.auto, disabled: S.busy, onchange: e => { p.auto = e.target.checked; } });
  const photos = h('div', { className: 'photos' }, ...p.images.map((im, i) => {
    const isThumb = p.thumb ? p.thumb === im.ref : i === 0;
    const card = h('div', { className: 'photo' + (isThumb ? ' thumb' : '') },
      preview(n, im), h('p', { textContent: im.ref, title: im.ref }),
      h('div', {},
        btn('←', '앞으로', () => { swap(p.images, i, i - 1); draw(); }, i === 0),
        btn('→', '뒤로', () => { swap(p.images, i, i + 1); draw(); }, i === p.images.length - 1),
        btn(isThumb ? '★' : '☆', '썸네일로 쓰기', () => { p.thumb = im.ref; draw(); }),
        btn('✕', '빼기', () => { p.images.splice(i, 1); if (p.thumb === im.ref) p.thumb = ''; draw(); })));
    return card;
  }));
  sortable(photos, p.images, true);
  const pick = h('input', { type: 'file', multiple: true, hidden: true, accept: 'image/jpeg,image/png,image/gif,video/mp4,video/quicktime', onchange: e => addFiles(n, e.target.files) });
  const link = h('input', { placeholder: '유튜브 링크', disabled: S.busy });
  link.setAttribute('aria-label', '유튜브 링크');
  const box = h('div', {},
    h('div', { className: 'cols' },
      h('div', {}, field(p, 'titleKo', '제목'), field(p, 'descKo', '설명', true)),
      h('div', {}, field(p, 'titleEn', '영어 제목'), field(p, 'descEn', '영어 설명', true))),
    h('label', { className: 'check' }, auto, '한국어를 고치면 영어도 자동 번역 (영어를 직접 고치면 그대로 둬)'),
    field(p, 'playUrl', 'Play 버튼 링크 (없으면 비워 둬)'),
    h('div', { className: 'row' }, btn('+ 사진·영상 추가', '사진이나 영상 추가', () => pick.click()), pick, link,
      btn('링크 추가', '유튜브 링크 추가', () => {
        const v = link.value.trim();
        if (!/^https:\/\/\S+$/.test(v) || !ytId(v)) return status('유튜브 영상 링크가 아니야.', true);
        p.images.push({ ref: v }); status(''); draw();
      })),
    h('p', { className: 'hint', textContent: '사진을 끌면 순서가 바뀌어. 파일을 이 화면에 끌어다 놓으면 추가되고, 사진 위에 놓으면 그 앞에 들어가.' }),
    photos,
    S.order.includes(n) ? h('div', { className: 'off' }, btn(p.isNew ? '새 프로젝트 취소' : '사이트에서 내리기', '프로젝트 내리기', () => {
      S.order = S.order.filter(x => x !== n);
      if (p.isNew) delete S.proj[n]; else S.hidden.push(n);
      S.cur = S.order[0] || null; draw();
    })) : null);
  $('editor').replaceChildren(box);
}

function addFiles(n, list, at = S.proj[n].images.length) {
  const p = S.proj[n], bad = [];
  for (const file of list) {
    if (!/\.(jpe?g|png|gif|mp4|mov|webm)$/i.test(file.name)) { bad.push(`${file.name}: 지원하지 않는 형식`); continue; }
    if (file.size > MAX_MB * 1048576) { bad.push(`${file.name}: ${MAX_MB}MB 초과`); continue; }
    // images 줄은 빈칸으로 나뉘므로 파일 이름에 빈칸이 있으면 안 된다
    const clean = file.name.normalize('NFC').replace(/[\s\\/:*?"<>|#%]+/g, '_').replace(/^\.+/, '');
    const dot = clean.lastIndexOf('.');
    let ref = clean, k = 2;
    while (S.paths.has(`projects/${n}/${ref}`) || p.images.some(i => i.ref === ref)) ref = `${clean.slice(0, dot)}_${k++}${clean.slice(dot)}`;
    p.images.splice(at++, 0, { ref, file, url: URL.createObjectURL(file) });
  }
  status(bad.join(' / '), bad.length > 0);
  draw();
}

/* Finder에서 끌어다 놓기: 사진 위에 놓으면 그 앞에, 다른 곳이면 맨 뒤에 */
const dropping = on => document.body.classList.toggle('dropping', on);
const hasFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
addEventListener('dragover', e => {
  if (!hasFiles(e)) return;
  e.preventDefault(); // 안 막으면 브라우저가 파일을 열면서 페이지를 떠난다
  const ok = !S.busy && !!S.proj[S.cur];
  e.dataTransfer.dropEffect = ok ? 'copy' : 'none';
  dropping(ok);
});
addEventListener('dragleave', e => { if (!e.relatedTarget) dropping(false); });
addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dropping(false);
  if (S.busy || !S.proj[S.cur]) return;
  const card = e.target.closest && e.target.closest('.photo');
  const at = card ? [...card.parentNode.children].indexOf(card) : undefined;
  const files = [...e.dataTransfer.files].sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
  addFiles(S.cur, files, at);
});

function newProject() {
  const name = prompt('새 프로젝트 제목');
  if (!name || !name.trim()) return;
  const t = name.trim().normalize('NFC');
  const base = t.replace(/[\s\\/:*?"<>|#%]+/g, ' ').replace(/^[.\s]+|[.\s]+$/g, '') || 'project';
  let folder = base, k = 2;
  while (S.proj[folder] || [...S.paths].some(p => p.startsWith(`projects/${folder}/`))) folder = `${base} ${k++}`;
  const p = makeProject('');
  p.isNew = true;
  p.f.titleKo = t;
  S.proj[folder] = p;
  S.order.unshift(folder);
  S.cur = folder;
  draw();
}

/* ── 로그인 ── */
async function enter(token) {
  S.token = token;
  const repo = await api('');
  if (!repo.permissions || !repo.permissions.push) throw Object.assign(new Error(), { status: 403 });
  $('login').hidden = true;
  $('app').hidden = false;
  await load();
}
function forget() { localStorage.removeItem(KEY); sessionStorage.removeItem(KEY); }
$('login-form').onsubmit = async e => {
  e.preventDefault();
  const token = $('token').value.trim();
  $('login-msg').textContent = '';
  try {
    await enter(token);
    forget();
    ($('remember').checked ? localStorage : sessionStorage).setItem(KEY, token);
    $('token').value = '';
  } catch (err) {
    if ($('app').hidden) $('login-msg').textContent = err.status ? '들어갈 수 없는 토큰이야. 저장소와 권한 설정을 확인해 줘.' : `연결 실패: ${err.message}`;
    else fail(err);
  }
};
$('logout').onclick = () => {
  if (dirty() && !confirm('저장하지 않은 내용이 사라져. 로그아웃할까?')) return;
  forget();
  S.proj = {}; S.order = S.savedOrder = [];
  location.reload();
};
$('save').onclick = save;
$('new').onclick = newProject;
addEventListener('beforeunload', e => { if (S.busy || dirty()) e.preventDefault(); });

const kept = localStorage.getItem(KEY) || sessionStorage.getItem(KEY);
if (location.protocol === 'https:' || LOCAL) {
  if (!kept) $('login').hidden = false;
  else enter(kept).catch(e => {
    if (!$('app').hidden) return fail(e);
    $('login').hidden = false;
    if (e.status === 401) forget();
    $('login-msg').textContent = e.status ? '저장된 토큰으로 들어갈 수 없어. 다시 넣어 줘.' : `연결 실패: ${e.message}`;
  });
}
