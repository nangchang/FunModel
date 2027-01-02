// 화면: 상태·되돌리기, three.js 장면, 끌기, 패널, 내보내기, 저장. 계산은 model.js에 있다.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import * as M from './model.js';
import { CATALOG, CATS } from './catalog.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
const icon = name => `<svg class="ico" aria-hidden="true"><use href="icons.svg#${name}"/></svg>`;
const fmt = v => Math.round(v).toLocaleString('ko-KR');
// 아티팩트(claude.ai의 격리된 화면)에서 열렸는지: scripts/artifact.mjs가 <html data-artifact="공개 주소">를 붙인다. 그 안에서는 브라우저 내려받기·인쇄·웹 공유·#room= 주소가 막힌다
const site = document.documentElement.dataset.artifact;
const boxed = site && location.protocol !== 'file:'; // 한 파일로 합친 것(scripts/single.mjs)을 내려받아 바로 열면 막힌 것이 없다. 공유 링크만 공개 주소로 만든다
let saver = null; // 아티팩트의 파일 저장 기능. undefined = 준비 중, null = 못 씀(보통 웹에서는 쓰지 않는다)
if (boxed) { saver = undefined; Promise.resolve(window.claude?.use?.('downloads')).then(d => { saver = d || null; }, () => { saver = null; }); }
const size = b => `${fmt(b.W)} × ${fmt(b.D)} × ${fmt(b.H)}`;

/* ---------- 상태 ---------- */
const KEY = 'funmodel-v2'; // v2: 가구 목록(library)이 방 밖에 하나. v1(방마다 목록)은 읽어서 합치고 원본은 그대로 둔다
const pendingPrefix = KEY + '-pending-', writer = M.uid() + M.uid();
const anchorPrefix = '!base-', localAnchor = anchorPrefix + 'local-', pinPrefix = KEY + '-pin-', largeSize = 512 * 1024;
let db = null, base = null, needsSave = false, seq = 0, copies = [], anchorRaw = null, anchorKey = anchorPrefix + writer, makingAnchor = null;
function revision(raw) { try { return JSON.parse(raw)?.rev || raw; } catch { return raw; } } // rev가 없는 예전 저장본은 원문끼리 비교
try {
  db = await new Promise((resolve, reject) => {
    const open = indexedDB.open(KEY + '-edits', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('copies', { keyPath: 'writer' });
    open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error);
  });
} catch { /* IndexedDB를 막은 브라우저는 localStorage에 보류 사본을 둔다 */ }
function editTransaction(fn) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('copies', 'readwrite');
    tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
    fn(tx.objectStore('copies'), tx);
  });
}
// 큰 저장본은 종료 때 두 번째 전체 사본이 들어가지 않을 수 있다. 다른 탭이 방이나 밑그림을 바꿔도 참조할 수 있는 원문을 먼저 확정한다.
async function keepAnchor(raw) {
  const put = () => editTransaction(table => table.put({ writer: anchorKey, raw }));
  if (!navigator.locks) {
    await editTransaction(table => {
      const r = table.openCursor(IDBKeyRange.bound(localAnchor, localAnchor + '\uffff'));
      r.onsuccess = () => {
        const c = r.result;
        if (c && c.value.raw !== raw) return c.continue();
        anchorKey = c ? c.key : localAnchor + writer;
        localStorage.setItem(pinPrefix + writer, anchorKey);
        if (!c) table.put({ writer: anchorKey, raw });
      };
    });
    anchorRaw = raw; return;
  }
  await new Promise((resolve, reject) => {
    navigator.locks.request(KEY + anchorKey, async () => {
      await put(); anchorRaw = raw; resolve();
      await new Promise(() => {}); // 문서를 닫으면 브라우저가 해제한다. 살아 있는 탭의 원문은 정리하지 않는다.
    }).catch(reject);
  });
}
function prepareAnchor(raw) {
  if (!db || anchorRaw || raw?.length < largeSize || !raw) return;
  return makingAnchor ||= keepAnchor(raw).catch(() => { /* 전체 사본으로 저장한다 */ }).finally(() => { makingAnchor = null; });
}
function localEdits() {
  return Object.keys(localStorage).filter(k => k.startsWith(pendingPrefix)).map(k => [k, JSON.parse(localStorage.getItem(k))]);
}
async function pruneAnchors(keys) {
  if (!keys.length) return;
  // 기준 키를 읽은 뒤에 잠금을 조회한다. 이후 새로 열린 탭은 정리 후보에 들어 있지 않다.
  const held = navigator.locks?.query && (await navigator.locks.query()).held;
  await editTransaction(table => {
    table.count().onsuccess = () => {
      const refs = new Set(localEdits().map(([, r]) => r.ref));
      for (const pin of Object.keys(localStorage).filter(k => k.startsWith(pinPrefix))) refs.add(localStorage.getItem(pin));
      for (const k of keys) if (!refs.has(k) && (k.startsWith(localAnchor) || (held && !held.some(l => l.name === KEY + k)))) table.delete(k);
    };
  });
}
// JSON에서 바뀐 경로와 값만 남긴다. 값이 없으면 키 삭제, 배열이 짧아지면 length도 기록한다.
function jsonChanges(a, b, path = [], out = []) {
  if (a === b) return out;
  if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
    for (const k of Object.keys(b)) jsonChanges(a[k], b[k], [...path, k], out);
    if (Array.isArray(b)) { if (b.length < a.length) out.push([[...path, 'length'], b.length]); }
    else for (const k of Object.keys(a)) if (!Object.hasOwn(b, k)) out.push([[...path, k]]);
  } else out.push([path, b]);
  return out;
}
function restoreEdit(row, source) {
  const data = JSON.parse(source);
  for (const [path, ...value] of row.changes) {
    const key = path.at(-1);
    if (!path.length || path.includes('__proto__')) throw new Error('잘못된 변경 경로');
    let obj = data;
    for (const k of path.slice(0, -1)) { if (!Object.hasOwn(obj, k)) throw new Error('없는 변경 경로'); obj = obj[k]; }
    if (value.length) obj[key] = value[0]; else delete obj[key];
  }
  return { ...row, base: Object.hasOwn(row, 'base') ? row.base : revision(source), raw: JSON.stringify(data) };
}
// 기준본과 같은 편집만 주 저장본에 반영한다. 서로 다른 탭의 확인·쓰기는 동일한 readwrite 트랜잭션에서 직렬화된다.
function reconcile(oldAnchors, cached) {
  const apply = (rows, table, exclusive, local) => {
    const anchors = new Map(rows.filter(r => r.writer.startsWith(anchorPrefix)).map(r => [r.writer, r.raw]));
    rows = rows.filter(r => !r.writer.startsWith(anchorPrefix));
    const latest = new Map();
    for (const row of [...rows, ...local.map(([, row]) => row)]) {
      if (!latest.has(row.writer) || row.seq > latest.get(row.writer).seq) {
        try { latest.set(row.writer, row.ref ? restoreEdit(row, anchors.get(row.ref)) : row); } catch { /* 원문을 읽을 수 없으면 보류 기록을 그대로 둔다 */ }
      }
    }
    copies = [];
    for (const row of latest.values()) {
      const current = localStorage.getItem(KEY), rev = revision(current), prefix = row.writer + '-', own = typeof rev === 'string' && rev.startsWith(prefix);
      // 실패 후 늦게 도착한 보류본이 같은 탭의 최근 편집을 덮지 않게 한다.
      let applied = own && +rev.slice(prefix.length) >= row.seq;
      if (!applied && row.data) row.raw = row.writer === writer && row.seq === cached?.seq ? cached.raw : M.dumpStore(row.data); // 예전 보류본은 raw
      if (!applied && (rev === row.base || own)) try { localStorage.setItem(KEY, row.raw); applied = true; } catch { /* 남은 사본에서 복구 */ }
      if (!applied) copies.push(row);
      if (applied && row.writer === writer) base = revision(localStorage.getItem(KEY));
      const old = rows.find(r => r.writer === row.writer);
      if (old && (applied || old.seq < row.seq)) table.delete(row.writer);
      for (const [k, r] of local) if (r.writer === row.writer && (r.seq < row.seq || (r.seq === row.seq && applied && exclusive))) localStorage.removeItem(k);
      // 직렬화 수단이 모두 없는 환경은 비교·쓰기가 겹칠 수 있어 마지막 사본도 보관한다.
    }
  };
  const drain = () => db ? editTransaction(table => {
    const range = IDBKeyRange.bound(anchorPrefix, anchorPrefix + '\uffff');
    if (oldAnchors) { const keys = table.getAllKeys(range); keys.onsuccess = () => oldAnchors.push(...keys.result); }
    const r = table.getAll(IDBKeyRange.lowerBound('0'));
    r.onsuccess = () => {
      const local = localEdits(), refs = [...new Set(local.map(([, row]) => row.ref).filter(Boolean))], rows = r.result;
      if (!refs.length) return apply(rows, table, true, local);
      refs.forEach((ref, i) => { const src = table.get(ref); src.onsuccess = () => {
        if (src.result) rows.push(src.result);
        if (i === refs.length - 1) apply(rows, table, true, local);
      }; });
    };
  }) : apply([], null, !!navigator.locks, localEdits());
  return navigator.locks ? navigator.locks.request(KEY, drain) : Promise.resolve().then(drain);
}
if (!location.hash.startsWith('#room=')) try {
  const oldAnchors = []; await reconcile(oldAnchors); if (oldAnchors.length) await pruneAnchors(oldAnchors);
} catch { /* 저장소를 못 쓰더라도 앱은 연다 */ }
let locked = false; // 더 새 앱이 쓴 저장본: 예시로 시작하되 덮어쓰지 않게 저장을 막는다
let fresh = false; // 저장본이 전혀 없음: 첫 화면(#start)에서 고르기 전까지 저장하지 않는다
function load() {
  try {
    const current = localStorage.getItem(KEY), raw = current ?? localStorage.getItem('funmodel-v1');
    base = revision(current);
    fresh = raw === null;
    const r = M.readStore(JSON.parse(raw));
    if (r?.newer) locked = true; else if (r) { if (db && current?.length >= largeSize) largeSource = current; return r; }
  } catch { /* 저장본이 없거나 깨졌으면 예시로 시작 */ }
  if (!locked) try { const raw = localStorage.getItem(KEY); if (raw) localStorage.setItem(KEY + '-bad', raw); } catch { /* 못 옮겨도 시작은 한다 */ } // 예시로 덮어쓰기 전에 원문을 남긴다
  const p = M.newProject('침실 예시', true);
  return { library: p.library, projects: [p], cut: M.cutOpts() };
}
let largeSource = null;
const store = load();
if (!store.houses) M.initHouses(store);
store.kits ||= []; // 부품 보관함(묶음이 없는 저장본에는 키가 없다)
if (largeSource && !location.hash.startsWith('#room=')) await prepareAnchor(largeSource);
largeSource = null;
if (locked) window.fmBar?.('지금은 저장되지 않습니다', '이 저장본은 더 새 버전에서 만들었습니다. 새로 고침하세요(예전 화면이 캐시에 남았을 수 있습니다).', true); // index.html의 오류 안내 막대
// 공유 링크(#room=)로 열면 받은 방을 읽기 전용으로 보여 준다(viewing). store에는 넣지 않고 저장도 하지 않는다.
// 최상위 await: 풀기가 끝난 뒤에 화면을 처음 만드니 내 방이 먼저 그려지거나 그 사이 편집이 끼어들 일이 없다
const shareHash = location.hash.startsWith('#room='), shared = shareHash ? await M.decodeShare(location.hash.slice(6)) : null;
let viewing = shared?.room ? shared : null;
let proj = viewing || store.projects.find(p => p.id === store.cur) || store.projects[0];
const ui = { mode: 'room', view: '3d', side: 'E', tab: 'add', dtab: 'edit', sel: null, defId: null, kitId: null, partIds: [], multi: false, q: '', cat: '전체', pick: null, walk: false }; // q: 가구 검색어, cat: 가구 탭의 분류, pick: 밑그림 점 찍기 { kind: 'scale' | 'origin', pts }, walk: 통로 보기(저장하지 않음), partIds: 설계 화면에서 고른 부품들, multi: 누를 때마다 선택에 더하기(Shift+클릭과 같음)
const hist = { undo: [], redo: [] };
let house = null, draft = null; // 집 도면과 적용 전인 모양 변경·분할·병합
const houseRoom = () => store.projects.find(p => p.home?.level === M.currentLevel(store) && p.id === ui.roomId);
const isHouse = () => ui.mode === 'house', isPart = () => ui.mode === 'part', isDesign = () => ui.mode === 'design' || isPart(); // 부품 단계는 설계 화면이 가구 대신 내 부품 하나(store.kits)를 연다
let bad = { items: new Map(), doors: new Set() };

const curDef = () => (isPart() ? store.kits.find(k => k.id === ui.kitId) : proj.library.find(d => d.id === ui.defId)); // 설계 화면이 연 것: 가구, 부품 단계에서는 내 부품
const selItem = () => (ui.sel?.type === 'item' ? proj.items.find(i => i.id === ui.sel.id) : null);
const selOpen = () => (ui.sel?.type === 'open' ? proj.openings.find(o => o.id === ui.sel.id) : null);
const selBlock = () => (ui.sel?.type === 'block' ? proj.blocks.find(b => b.id === ui.sel.id) : null);
const selWall = () => (ui.sel?.type === 'wall' ? proj.walls.find(w => w.id === ui.sel.id) : null); // 안쪽 벽
const selPiece = () => (ui.sel?.type === 'part' && proj.room.parts.length > 1 ? proj.room.parts.find(p => p.id === ui.sel.id) : null); // 방 조각. 하나뿐이면 늘 (0,0)·방 치수라 고를 것이 없다
const pickedParts = () => { const d = curDef(); return d ? M.partsOf(d).filter(p => ui.partIds.includes(p.id)) : []; }; // 설계 화면에서 고른 부품. 치수로 만든 가구에서도 고른다(묶음 저장용)
const selParts = () => (curDef()?.kind === 'custom' ? pickedParts() : []); // 그중 고칠 수 있는 것(직접 만든 가구)
const selPart = () => { const ps = selParts(); return ps.length === 1 ? ps[0] : null; }; // 하나만 골랐을 때: 치수 입력과 화살표

function setProj(p) { if (!viewing) { store.projects[store.projects.indexOf(proj)] = p; store.cur = p.id; store.library = p.library; } proj = p; } // 지금 방의 library가 곧 공용 가구 목록(보기 방의 library는 그 방 것)
// shortcut: 스냅숏마다 밑그림(data URL, 수백 KB)까지 복사된다(최대 60개), 메모리가 문제 되면 bg를 되돌리기 기록 밖에 둔다
// 집에서는 방을 통째로 교체하거나 home을 새로 지정하거나 문을 추가한다. 밑그림과 가구를 매번 복제하지 않는다.
const snapshot = () => isHouse() ? { cur: proj.id, selected: ui.roomId, houseId: store.houseId, houses: structuredClone(store.houses), openWalls: store.openWalls, projects: store.projects.map(p => ({ ...p, openings: [...p.openings] })) } : isPart() ? { kits: JSON.stringify(store.kits), kitId: ui.kitId } : JSON.stringify(proj); // 부품 단계의 편집은 방이 아니라 내 부품에 남는다
function snap() { needsSave = true; hist.undo.push(snapshot()); if (hist.undo.length > 60) hist.undo.shift(); hist.redo = []; }
function commit(fn) { if (viewing) return; snap(); fn(); refresh(); }
function travel(from, to) {
  if (draft) return closeDraft();
  if (!from.length || viewing) return;
  to.push(snapshot());
  const state = from.pop();
  if (isHouse()) {
    store.houses = state.houses; store.houseId = state.houseId;
    store.projects = state.projects; store.cur = state.cur; store.openWalls = state.openWalls; ui.roomId = state.selected;
    proj = store.projects.find(p => p.id === store.cur);
  } else if (isPart()) { store.kits = JSON.parse(state.kits); ui.kitId = state.kitId; }
  else setProj(JSON.parse(state));
  refresh();
  if (isHouse()) fit();
}
function refresh() { // 모든 변경 뒤: 값 범위를 다시 맞추고(sanitize) 장면·패널·저장을 갱신
  if (!isHouse()) setProj(M.sanitize(proj));
  if (isPart()) store.kits = M.kitList(store.kits); // 내 부품의 값 범위도 맞춘다
  if (ui.sel && !selItem() && !selOpen() && !selBlock() && !selPiece() && !selWall()) ui.sel = null;
  if (!proj.bg) ui.pick = null;
  rebuild();
  if (isHouse() && store.openWalls?.length) M.updateLevelWalls(store, house); // 끌기를 마친 뒤 더는 맞닿지 않는 구간은 닫는다
  renderPanel(); save();
}

let saveT = 0, toastT = 0, unconfirmed = null;
function save() {
  needsSave = true;
  // WebKit은 pagehide에서 시작한 IndexedDB 쓰기를 취소할 수 있다. 편집을 마치는 즉시 보류하고 탭 간 조정만 모아서 한다.
  const staged = db && stageEdit();
  clearTimeout(saveT); saveT = setTimeout(() => flush(staged), 400);
}
const pendingEdit = () => needsSave && !locked && !fresh && !viewing;
function saveFailed() { toast('자동 저장하지 못했습니다. 내보내기에서 전체 백업을 저장하세요'); }
function stageEdit(closing = false) {
  if (!pendingEdit()) { if (closing) unconfirmed?.(); return; }
  const row = { writer, base, seq: ++seq }, data = { ...store, v: M.VER, projects: store.projects.map(({ library, ...p }) => p), rev: writer + '-' + seq };
  const fallback = () => {
    if (row.seq !== seq) return true;
    const key = pendingPrefix + writer + '-' + row.seq, raw = M.dumpStore(data);
    try { localStorage.setItem(key, JSON.stringify({ ...row, raw })); return true; }
    catch {
      if (!anchorRaw) return false;
      try {
        const changes = jsonChanges(JSON.parse(anchorRaw), JSON.parse(raw));
        localStorage.setItem(key, JSON.stringify({ ...row, base: row.base === revision(anchorRaw) ? undefined : row.base, ref: anchorKey, changes }));
        return true;
      } catch { return false; }
    }
  };
  const failed = () => { needsSave = true; saveFailed(); };
  needsSave = false;
  if (!db) { if (!fallback()) failed(); return; }
  if (closing && fallback()) return; // 끌기를 끝내기 전 떠난 편집도 동기 사본으로 보관한다.
  // put을 큐에 넣은 뒤에도 완료 이벤트 전에는 문서를 떠나며 취소될 수 있다. 동일 순번의 동기 사본을 남길 수 있게 한다.
  unconfirmed = fallback;
  return editTransaction((table, tx) => { table.put({ ...row, data }); tx.commit?.(); }).then(() => ({ seq: row.seq, data })).catch(() => { if (!fallback()) failed(); })
    .finally(() => { if (unconfirmed === fallback) unconfirmed = null; });
}
async function flush(staged) {
  if (!staged && !pendingEdit()) return;
  try {
    const row = await (staged || stageEdit());
    // 작은 방으로 시작해 밑그림·백업을 넣은 탭도 첫 큰 저장본을 반영하기 전에 기준을 확정한다.
    const cached = row && row.seq === seq && !needsSave && !anchorRaw && { seq: row.seq, raw: M.dumpStore(row.data) };
    const ready = cached && prepareAnchor(cached.raw); if (ready) await ready;
    await reconcile(undefined, cached);
    if (copies.some(c => c.writer === writer)) toast('이 탭의 편집본을 따로 보관했습니다. 내보내기에서 사본을 저장하세요');
  } catch { saveFailed(); }
}
addEventListener('pagehide', e => {
  stageEdit(true);
  if (!e.persisted && anchorRaw && !navigator.locks) try { localStorage.removeItem(pinPrefix + writer); } catch { /* 기준은 보존한다 */ }
});
function toast(msg, undo) { // undo: 주면 [되돌리기] 버튼을 달고 8초 보여 준다. 사라지면 잊는다
  const el = $('#toast'), b = undo && document.createElement('button');
  el.textContent = msg;
  if (b) { b.textContent = '되돌리기'; b.onclick = () => { el.classList.remove('show'); b.onclick = null; undo(); }; el.append(b); }
  el.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => { el.classList.remove('show'); if (b) b.onclick = null; }, b ? 8000 : 2600);
}

/* ---------- three.js 장면 (장면 단위 = mm) ---------- */
const stage = $('#stage'), canvas = $('#c'), start = $('#start');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene(), world = new THREE.Group();
const persp = new THREE.PerspectiveCamera(40, 1, 50, 200000), ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 50, 200000);
let camera = persp, orthoH = 3000;
const sun = new THREE.DirectionalLight(0xfff8ee, 1.5);
sun.shadow.mapSize.set(1024, 1024); sun.shadow.radius = 4; sun.shadow.normalBias = 4; sun.shadow.bias = -.0006;
renderer.shadowMap.autoUpdate = false;
scene.add(world, sun, sun.target, new THREE.HemisphereLight(0xf5f7ff, 0xffefdb, 2.25));

const controls = new OrbitControls(camera, canvas);
Object.assign(controls, { zoomToCursor: true, minDistance: 300, maxDistance: 60000, minZoom: .3, maxZoom: 20 });
const gizmo = new TransformControls(camera, canvas); gizmo.setRotationSnap(5 * M.DEG); scene.add(gizmo.getHelper());
const pivot = new THREE.Group(), quat = new THREE.Quaternion(), eul = new THREE.Euler(); // pivot: 설계 화면에서 여러 부품을 함께 끌 때 잡는 점. 고른 부품의 메시를 이 아래에 둔다

const BOX = new THREE.BoxGeometry(1, 1, 1), EDGE = new THREE.EdgesGeometry(BOX), mats = {};
// 소품의 곡면은 치수 상자 안에 그린다. 선택 테두리·간섭·도면·3D 파일은 기존의 부품 상자를 쓴다.
const profiles = { round: new THREE.SphereGeometry(.5, 24, 16), cylinder: new THREE.CylinderGeometry(.5, .5, 1, 24),
  shade: new THREE.CylinderGeometry(.33, .5, 1, 24), pot: new THREE.CylinderGeometry(.5, .39, 1, 24) };
profiles.soft = profiles.round.clone();
const fabric = profiles.soft.attributes.position.array;
for (let i = 0; i < fabric.length; i++) fabric[i] = Math.sign(fabric[i]) * (Math.abs(fabric[i]) * 2) ** .28 / 2;
profiles.soft.computeVertexNormals();
const mat = c => (mats[c] ||= new THREE.MeshLambertMaterial({ color: c, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
const GLASS = new THREE.MeshLambertMaterial({ color: 0x9fd0ea, transparent: true, opacity: .45 });
const WALK = new THREE.MeshBasicMaterial({ color: 0xe03b3b, transparent: true, opacity: .4, depthWrite: false, side: THREE.DoubleSide }); // 통로 보기: 닿지 않는 바닥
const line = (color, o) => new THREE.LineBasicMaterial({ color, ...o });
const FLAT = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2); // 밑그림 판: 그림 위쪽이 −z(평면도 위)
let bgTex = null, bgSrc = ''; // 밑그림 텍스처는 src 하나만 캐시(장면을 다시 만들 때마다 디코드하지 않게)
const L = { edge: line(0x46382f, { transparent: true, opacity: .18 }), door: line(0x5d6976), sel: line(0x5c55fe, { depthTest: false }), dim: line(0xb86e00, { depthTest: false }), bad: line(0xc42f2f, { depthTest: false }), none: line(0, { visible: false }) };

let pick = [], labels = [], dimPts = [], tmp = [], walked = null, walkFor = null; // walked: 통로 보기 결과(walkFor 방 객체 기준. 끄는 동안은 같은 객체라 다시 계산하지 않는다)
function outline(b, m) { // b = {x,y,z,w,h,d} 최소 모서리 기준
  const l = new THREE.LineSegments(EDGE, m); l.scale.set(b.w, b.h, b.d); l.position.set(b.x + b.w / 2, b.y + b.h / 2, b.z + b.d / 2);
  if (m !== L.edge) l.renderOrder = 9; // 선택·경고 선은 맨 위에
  return l;
}
function box(b, color, edge = L.edge) {
  const m = new THREE.Mesh(profiles[b.profile] || BOX, color.isMaterial ? color : mat(color)), e = outline(b, b.profile && edge === L.edge ? L.none : edge);
  m.castShadow = m.receiveShadow = sun.castShadow && !m.material.transparent;
  m.scale.copy(e.scale); m.position.copy(e.position); e.scale.setScalar(1); e.position.setScalar(0); m.add(e);
  m.rotation.set((b.rx || 0) * M.DEG, (b.ry || 0) * M.DEG, (b.rz || 0) * M.DEG); // 부품 회전(중심 기준, 오일러 XYZ = model.rotOf)
  return m;
}
function geom(flat) { const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(flat, 3)); tmp.push(g); return g; }
function dim(a, b, len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])) { // 벽을 넘은 거리는 음수로 표시한다
  if (!Math.round(len)) return;
  dimPts.push(...a, ...b); labels.push({ v: new THREE.Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), text: fmt(len), cls: '' });
}

// 한 장의 마루 무늬를 모든 방 조각에서 같이 쓴다.
function floorTexture() {
  const tile = document.createElement('canvas'); tile.width = tile.height = 512;
  const ctx = tile.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = `rgba(98, 56, 27, ${(i * 3 % 8) * .01})`; ctx.fillRect(0, i * 64, 512, 64);
    ctx.fillStyle = '#76461720'; ctx.fillRect(0, i * 64, 512, 2); ctx.fillRect(i * 189 % 512, i * 64, 2, 64);
    ctx.fillStyle = '#ffffff52'; ctx.fillRect(0, i * 64 + 2, 512, 1);
  }
  const map = new THREE.CanvasTexture(tile); map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return map;
}
const floor = new THREE.MeshLambertMaterial({ map: floorTexture() });
function floorBox(c) {
  const m = box({ x: c.x - M.WT, y: -90, z: c.z - M.WT, w: c.w + 2 * M.WT, h: 90, d: c.d + 2 * M.WT }, proj.room.floor, L.none);
  m.castShadow = false;
  if (ui.view === '3d' && !proj.bg) {
    m.material = floor;
    m.geometry = BOX.clone(); tmp.push(m.geometry);
    const { position: p, uv } = m.geometry.attributes;
    // 방 좌표를 써서 겹치거나 맞붙은 바닥에서도 줄눈이 이어진다.
    for (let i = 0; i < p.count; i++) uv.setXY(i, (m.position.x + p.getX(i) * m.scale.x) / 1440, -(m.position.z + p.getZ(i) * m.scale.z) / 1440);
  }
  return m;
}
// 첫 화면의 3D 침실에만 소품을 그린다. 편집·평면도·내보내기는 실제 부품만 쓴다.
function dressExample() {
  const { soft, round: leaf, pot } = profiles;
  const put = (geo, color, x, y, z, w, h, d) => {
    const m = new THREE.Mesh(geo, mat(color));
    m.position.set(x, y, z); m.scale.set(w, h, d);
    if (geo !== BOX) m.scale.multiply(new THREE.Vector3(2, geo === pot ? 1 : 2, 2));
    m.castShadow = m.receiveShadow = true; world.add(m); return m;
  };
  // 침구, 러그 끝단
  put(soft, '#8ca6d0', 1500, 495, 1400, 826, 127, 745);
  put(soft, '#bacdea', 1500, 607, 812, 829, 54, 147);
  for (const x of [1130, 1870]) put(soft, '#ffffff', x, 625, 375, 342, 106, 233).rotation.x = .22;
  for (const z of [1700, 1760, 1820]) put(BOX, '#cfddf1', 1500, 623, z, 1400, 3, 15);
  for (const x of [570, 620, 2380, 2430]) put(BOX, '#eee6d9', x, 11, 2300, 18, 1, 1400);
  // 창, 벽에 걸린 그림
  put(BOX, '#d5efff', -78, 1500, 1300, 10, 1200, 1400).userData.wall = 'W';
  put(BOX, '#fffaf3', 0, 900, 1300, 210, 55, 1510).userData.wall = 'W';
  const frame = put(BOX, '#986b43', 1500, 1580, 23, 1080, 760, 44); frame.userData.wall = 'N';
  const art = document.createElement('canvas'); art.width = 480; art.height = 330;
  const ctx = art.getContext('2d');
  ctx.fillStyle = '#fffcf2'; ctx.fillRect(0, 0, 480, 330); ctx.fillStyle = '#ffe2c4'; ctx.fillRect(30, 30, 420, 270);
  ctx.fillStyle = '#f68253'; ctx.beginPath(); ctx.arc(310, 121, 64, 0, Math.PI * 2); ctx.fill();
  for (const [x, y, c] of [[174, 137, '#9aabd0'], [362, 198, '#52699d'], [95, 225, '#2c486d']]) {
    ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(30, 300); ctx.quadraticCurveTo(x, 2 * y - 300, 450, 300); ctx.fill();
  }
  const map = new THREE.CanvasTexture(art); map.colorSpace = THREE.SRGBColorSpace;
  const print = new THREE.Mesh(new THREE.PlaneGeometry(.96, .94), new THREE.MeshBasicMaterial({ map }));
  print.position.z = .51; frame.add(print); tmp.push(print.geometry, print.material, map);
  // 서랍장과 책상 위의 책, 노트북
  for (const [i, color] of ['#506680', '#fff5dc', '#d78256'].entries()) put(BOX, color, 235, 819 + i * 38, 3080, 240, 38, 300).rotation.y = i * .1;
  put(BOX, '#465062', 3330, 746, 3290, 451, 30, 295);
  put(BOX, '#727e94', 3330, 900, 3425, 452, 292, 20).rotation.x = .13;
  put(BOX, '#ede9e1', 3770, 750, 3220, 210, 40, 275).rotation.y = -.2;
  const plant = (x, y, z, s) => {
    put(pot, '#fff4e0', x, y + 172 * s, z, 193 * s, 344 * s, 193 * s);
    put(pot, '#6b5340', x, y + 344 * s, z, 167 * s, 3, 167 * s);
    for (let i = 0; i < 14; i++) {
      const a = i * 2.4, r = (55 + i * 10) * s, h = (420 - i * 19) * s;
      const m = put(leaf, ['#72975d', '#4f8060', '#3b6e58'][i % 3], x + Math.cos(a) * r, y + 320 * s + h, z + Math.sin(a) * r, 87 * s, Math.hypot(r, h), 47 * s);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(r * Math.cos(a), h, r * Math.sin(a)).normalize());
    }
  };
  plant(2910, 0, 470, 1.16); plant(222, 800, 2680, .42); plant(2800, 730, 3340, .34);
}
function buildRoom(proj, hideSelection) {
  const { room } = proj;
  bad = house ? { items: new Map(), doors: new Set() } : M.conflicts(proj);
  if (house) {
    for (const c of house.floors) {
      const m = box({ ...c, y: -50, h: 50 }, c.color, L.none);
      world.add(m);
      if (c.id) { m.userData.room = c.id; pick.push(m); }
    }
    for (const r of house.rooms) {
      const on = !hideSelection && r.id === ui.roomId, clash = house.clash.has(r.id);
      const b = r.mid;
      labels.push({ v: new THREE.Vector3(b.x + b.w / 2, 0, b.z + b.d / 2), text: r.name, cls: 'roomLabel' + (clash ? ' bad' : on ? ' on' : '') });
      if ((on && ui.view === 'plan') || clash) for (const s of r.edges) {
        const b = M.spanBox(s, s.s0, s.s1, 0, 30, 1, 1);
        world.add(outline(b, clash ? L.bad : L.sel));
      }
    }
  } else {
    if (start.open && ui.view === '3d') dressExample();
    floor.color.set(room.floor);
    for (const c of M.cells(room).inn) world.add(floorBox(c));
  }
  if (selPiece()) world.add(outline({ ...selPiece(), y: 0, h: room.h }, L.sel));
  if (proj.bg) { // 바닥 바로 위, 가구·러그 아래
    const g = proj.bg, h = g.w * g.ar;
    if (bgSrc !== g.src) { bgTex?.dispose(); bgSrc = g.src; bgTex = new THREE.TextureLoader().load(g.src, invalidate); bgTex.colorSpace = THREE.SRGBColorSpace; }
    const m = new THREE.Mesh(FLAT, new THREE.MeshBasicMaterial({ map: bgTex, transparent: true, opacity: g.op, depthWrite: false }));
    m.scale.set(g.w, 1, h); m.position.set(g.x + g.w / 2, 2, g.z + h / 2); tmp.push(m.material); world.add(m);
  }
  if (ui.walk && (!house || houseWalkable())) { // 집은 방을 끄는 동안 통로 계산을 미룬다
    if (walkFor !== proj) { walked = M.walk(proj); walkFor = proj; }
    if (walked.none.length) world.add(new THREE.Mesh(geom(walked.none.flatMap(r => { const a = [r.x, 3, r.z], b = [r.x + r.w, 3, r.z], c = [r.x + r.w, 3, r.z + r.d], d = [r.x, 3, r.z + r.d]; return [...a, ...b, ...c, ...a, ...c, ...d]; })), WALK));
  }
  if (ui.pick?.pts.length) { const [x, z] = ui.pick.pts[0]; dimPts.push(x - 150, 5, z, x + 150, 5, z, x, 5, z - 150, x, 5, z + 150); } // 찍은 첫째 점
  for (const b of M.wallBoxes(room, proj.openings, proj.blocks, proj.walls)) {
    const m = box(b, b.kind === 'glass' ? GLASS : room.wall, ui.view === 'plan' || !b.wall ? L.edge : L.none);
    if (b.wall) m.castShadow = false;
    m.userData = { wall: b.wall, top: b.kind === 'top' }; world.add(m);
    if (b.id && b.id === (b.kind === 'block' ? selBlock() : selWall())?.id) world.add(outline(b, L.sel));
  }
  for (const o of proj.openings) {
    const on = ui.sel?.id === o.id;
    if (o.type === 'window' && ui.view === '3d') {
      const [sg, i] = segOf(o, proj), t = sg[i]?.inner ? 0 : -M.WT / 2;
      const frame = (x, w, y, h) => {
        const m = box(M.spanBox(o, o.pos + x, o.pos + x + w, t - 46, t + 46, o.sill + y, o.sill + y + h), '#ffffff', L.none);
        m.userData.wall = sg[i]?.inner ? null : o.wall; m.castShadow = false; world.add(m);
      };
      for (const x of [0, o.w / 2 - 20, o.w - 40]) frame(x, 40, 0, o.h);
      for (const y of [0, o.h - 40]) frame(0, o.w, y, 40);
    }
    if (o.type === 'door') { // 바닥에 문 열림 궤적
      const l = new THREE.LineLoop(geom(M.doorZone(o).flatMap(([x, z]) => [x, 4, z])), bad.doors.has(o.id) ? L.bad : on ? L.sel : L.door);
      l.renderOrder = 9; world.add(l);
    }
    if (on) { const [sg, i] = segOf(o, proj), t = sg[i]?.inner ? M.WT / 2 : 0; world.add(outline(M.spanBox(o, o.pos, o.pos + o.w, t - M.WT, t, o.sill, o.sill + o.h), L.sel)); } // 안쪽 벽은 선 양쪽으로 반씩
  }
  for (const it of proj.items) {
    const d = M.defOf(proj, it), parts = M.partsOf(d), b = M.bounds(parts), g = new THREE.Group(), on = ui.sel?.id === it.id, why = bad.items.get(it.id);
    g.position.set(it.x, it.y, it.z); g.rotation.y = it.rot * M.DEG; g.userData.item = it.id;
    for (const p of parts) g.add(box({ ...p, x: p.x - b.cx, z: p.z - b.cz }, p.color));
    if (on || why) g.add(outline({ x: -b.W / 2 - 5, y: 0, z: -b.D / 2 - 5, w: b.W + 10, h: b.y1 + 5, d: b.D + 10 }, why ? L.bad : L.sel));
    world.add(g); if (!house) pick.push(g);
    if (!house && ui.view === 'plan') labels.push({ v: new THREE.Vector3(it.x, it.y + b.y1, it.z), text: d.name, cls: 'name' });
    if (on) { // 선택한 가구에서 네 벽까지 거리, 문·서랍을 여는 데 드는 바닥(막히면 빨강)
      for (const z of M.openZones(proj, it)) { const l = new THREE.LineLoop(geom(z.poly.flatMap(([x, v]) => [x, 4, v])), z.blocked ? L.bad : L.door); l.renderOrder = 9; world.add(l); }
      const s = M.shape(proj, it), y = 5, { left, right, top, bottom } = M.wallGaps(proj, it, s);
      dim([s.minx - left, y, it.z], [s.minx, y, it.z], left); dim([s.maxx, y, it.z], [s.maxx + right, y, it.z], right);
      dim([it.x, y, s.minz - top], [it.x, y, s.minz], top); dim([it.x, y, s.maxz], [it.x, y, s.maxz + bottom], bottom);
    }
  }
}
function buildDesign() {
  const d = curDef();
  if (!d) return;
  const parts = M.partsOf(d), b = M.bounds(parts), n = Math.ceil(Math.max(b.W, b.D) / 1000) + 1, grid = new THREE.GridHelper(n * 1000, n * 10, 0x8894a0, 0xb4bcc5);
  grid.position.set(b.cx, -1, b.cz); world.add(grid); tmp.push(grid.geometry, grid.material);
  const sel = selParts(), g = sel.length > 1 && M.bounds(sel); // 여럿을 고르면 감싸는 상자의 가운데(pivot)를 잡고 함께 옮긴다
  if (g) { pivot.position.set(g.cx, (g.y0 + g.y1) / 2, g.cz); pivot.rotation.set(0, 0, 0); world.add(pivot); gizmo.attach(pivot); }
  for (const p of parts) {
    const on = ui.partIds.includes(p.id), m = box(p, p.color, on ? L.sel : L.edge);
    m.userData.part = p.id; pick.push(m);
    if (g && on) { m.position.sub(pivot.position); pivot.add(m); } else world.add(m);
    if (on && sel.length === 1) gizmo.attach(m);
  }
  dim([b.x0, 0, b.z1 + 100], [b.x1, 0, b.z1 + 100]); dim([b.x1 + 100, 0, b.z0], [b.x1 + 100, 0, b.z1]); dim([b.x0 - 100, 0, b.z1], [b.x0 - 100, b.y1, b.z1]);
}
function rebuild(hideSelection = false) {
  gizmo.detach(); tmp.forEach(g => g.dispose()); tmp = []; world.clear(); pivot.clear(); pick = []; labels = []; dimPts = [];
  house = isHouse() ? M.housePlan(draft?.projects ? { ...store, projects: draft.projects, openWalls: draft.openWalls } : store) : null;
  if (house && !houseRoom()) ui.roomId = house.rooms[0].id;
  world.position.set(house?.x0 || 0, 0, house?.z0 || 0); // 왼쪽 끝 방을 끌어도 집 좌표의 원점은 고정한다
  const r = house?.room || proj.room, span = Math.hypot(r.w, r.d, r.h);
  sun.target.position.set(r.w / 2, 0, r.d / 2).add(world.position);
  sun.position.set(-.55, 1.6, .8).multiplyScalar(span).add(sun.target.position);
  Object.assign(sun.shadow.camera, { left: -span / 2, right: span / 2, top: span / 2, bottom: -span / 2, far: span * 3 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.castShadow = renderer.shadowMap.enabled = (ui.mode === 'room' || !!house) && ui.view === '3d';
  renderer.shadowMap.needsUpdate = true;
  if (isHouse()) { if (house) buildRoom(house, hideSelection); }
  else if (ui.mode === 'room') buildRoom(proj); else buildDesign();
  if (draft && draft.kind !== 'merge') drawDraft();
  if (dimPts.length) { const l = new THREE.LineSegments(geom(dimPts), L.dim); l.renderOrder = 9; world.add(l); }
  const box = $('#labels');
  while (box.children.length < labels.length) box.append(document.createElement('div'));
  [...box.children].forEach((el, i) => { el.hidden = !labels[i]; if (labels[i]) { el.textContent = labels[i].text; el.className = labels[i].cls; } });
  const n = ui.mode === 'room' ? bad.items.size : 0;
  const pk = ui.pick && (ui.pick.kind === 'origin' ? '그림 속 방의 왼쪽 위 모서리를 찍으세요' : ui.pick.pts.length ? '둘째 점을 찍으세요' : '첫째 점을 찍으세요');
  const w = ui.walk && walked, wk = w && (w.area ? `<span class="chip warn">닿지 않는 바닥 ${Math.max(.1, w.area).toFixed(1)} m²</span>` : `<span class="chip ok">${w.doors ? '통로 막힘 없음' : house ? '바깥문이 있어야 통로를 볼 수 있습니다' : '문이 없어 통로를 볼 수 없습니다'}</span>`);
  const walk = `<button class="btn${ui.walk ? ' on' : ''}" data-a="walk" aria-pressed="${ui.walk}" title="문에서 사람 폭 600mm로 걸어서 닿지 않는 바닥을 칠합니다">${icon('walk')}통로 보기</button>${wk ? ' ' + wk : ''}`;
  $('#hud').classList.toggle('empty', isHouse() && !house);
  $('#hud').innerHTML = start.open ? `<div class="preview">${icon('sofa')}<b>침실 예시</b> ${fmt(proj.room.w)} × ${fmt(proj.room.d)} mm</div>`
    : isHouse() ? houseHud(walk) : pk ? `<span class="chip pick">${pk}</span> <button class="btn" data-a="desel">취소</button>`
    : ui.mode === 'room' ? (n ? `<span class="chip bad">겹침·막힘 ${n}</span> ` : '') + walk
    : isDesign() && curDef() ? `<button class="btn${ui.multi ? ' on' : ''}" data-a="multi" aria-pressed="${ui.multi}" title="켜면 누르는 판재가 선택에 더해집니다. Shift를 누른 채 눌러도 됩니다">여러 개 선택</button>`
      + (gizmo.object ? ` <div class="seg">${[['translate', '이동'], ['rotate', '회전']].map(([v, t]) => `<button data-a="gmode" data-v="${v}"${v === gizmo.mode ? ' class="on"' : ''}>${t}</button>`).join('')}</div>` : '') : ''; // 고른 부품을 끌 때: 화살표(이동) / 고리(회전)
  world.updateMatrixWorld(true); // 다음 프레임을 그리기 전에 눌러도 새 물체가 잡히게
  invalidate();
}

let dirty = false;
const v3 = new THREE.Vector3();
function invalidate() { if (!dirty) { dirty = true; requestAnimationFrame(render); } }
function render() {
  dirty = false;
  const plan = ui.view === 'plan', r = house?.room || proj.room, c = v3.copy(camera.position).sub(world.position), w = stage.clientWidth, h = stage.clientHeight;
  const inside = { N: c.z > 0, S: c.z < r.d, W: c.x > 0, E: c.x < r.w }; // 카메라 쪽 벽은 숨겨 안이 보이게
  for (const m of world.children) if (m.userData.wall || m.userData.top) m.visible = plan ? !m.userData.top : !m.userData.wall || inside[m.userData.wall]; // 안쪽 벽(wall 없음)은 3D에서 늘 보이고 평면에서는 문 위 조각만 숨긴다
  renderer.render(scene, camera);
  labels.forEach((l, i) => {
    const el = $('#labels').children[i]; v3.copy(l.v).add(world.position).project(camera);
    el.hidden = Math.abs(v3.z) > 1; el.style.transform = `translate(-50%,-50%) translate(${(v3.x + 1) / 2 * w}px,${(1 - v3.y) / 2 * h}px)`;
  });
}
controls.addEventListener('change', invalidate); gizmo.addEventListener('change', invalidate);

function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  gizmo.setSize(Math.min(2, Math.max(.8, 600 / h))); // 화살표·고리는 화면 높이에 비례해 그려지므로, 낮은 화면(휴대폰)에서도 손가락으로 잡히게 약 70px로 맞춘다
  persp.aspect = w / h; persp.updateProjectionMatrix();
  Object.assign(ortho, { left: -orthoH * w / h, right: orthoH * w / h, top: orthoH, bottom: -orthoH }); ortho.updateProjectionMatrix();
  invalidate();
}
function fit() {
  const d = curDef(), r = house?.room || proj.room, { x, z } = world.position;
  const b = ui.mode === 'room' || isHouse() ? { x0: x, x1: x + r.w, z0: z, z1: z + r.d, y1: r.h } : M.bounds(d ? M.partsOf(d) : []);
  const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2, W = b.x1 - b.x0, D = b.z1 - b.z0, a = stage.clientWidth / stage.clientHeight || 1;
  if (ui.view === 'plan') {
    orthoH = Math.max(D / 2, W / 2 / a) * 1.15 + 250; ortho.zoom = 1;
    controls.target.set(cx, 0, cz); ortho.position.set(cx, 50000, cz);
  } else {
    const half = Math.atan(Math.tan(persp.fov * M.DEG / 2) * Math.min(1, a)), dist = Math.hypot(W, D, b.y1) / 2 / Math.sin(half) * (start.open && stage.clientHeight > 480 ? 1.17 : 1.25);
    controls.maxDistance = Math.max(60000, dist * 2); persp.far = Math.max(200000, dist * 3);
    const [dx, dy, dz] = house ? [.33, .81, .48] : [.45, .6, .66]; // 집은 안쪽 벽 너머도 보이도록 조금 더 위에서 본다
    controls.target.set(cx, b.y1 / 3, cz); persp.position.set(cx + dist * dx, b.y1 / 3 + dist * dy, cz + dist * dz);
  }
  resize(); controls.update();
}
function zoom(factor) {
  if (camera === persp) persp.position.sub(controls.target).divideScalar(factor).add(controls.target);
  else { ortho.zoom = THREE.MathUtils.clamp(ortho.zoom * factor, controls.minZoom, controls.maxZoom); ortho.updateProjectionMatrix(); }
  controls.update(); invalidate();
}
function setView() { // 평면 = 바로 위에서 보는 정사영(회전 잠금, 한 손가락 이동)
  const plan = ui.view === 'plan';
  camera = plan ? ortho : persp; controls.object = camera; gizmo.camera = camera;
  controls.enableRotate = !plan; controls.maxPolarAngle = plan ? 0 : Math.PI / 2 - .02;
  controls.touches.ONE = plan ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE; controls.mouseButtons.LEFT = plan ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
  rebuild(); fit();
}
function go(mode, id) { // id: 생략 = 지금 것 유지. 가구 단계에서 null = 새 가구 고르기 화면, 부품 단계에서는 열 부품
  draft = null;
  if (isHouse() !== (mode === 'house')) {
    if (isHouse()) setProj(M.sanitize({ ...proj, library: store.library })); // 집에서는 sanitize를 건너뛴다. 다른 방에서 지운 가구가 이 방에 남아 있을 수 있다
    hist.undo = []; hist.redo = []; $('#pbody').scrollTop = 0;
    if (mode === 'house') { ui.view = 'plan'; if (proj.home?.level === M.currentLevel(store)) ui.roomId = proj.id; }
  }
  if (isPart() !== (mode === 'part')) { hist.undo = []; hist.redo = []; } // 되돌리기 기록은 방과 내 부품이 따로다
  const keep = (list, cur) => (id !== undefined ? id : list.some(x => x.id === cur) ? cur : list[0]?.id ?? null);
  Object.assign(ui, { mode, sel: null, partIds: [], multi: false, pick: null }, mode === 'part' ? { kitId: keep(store.kits, ui.kitId) } : { defId: keep(proj.library, ui.defId) });
  setView(); renderPanel();
}
const scheme = matchMedia('(prefers-color-scheme: dark)');
function paint() { renderer.setClearColor(getComputedStyle(document.documentElement).getPropertyValue('--scene').trim(), 0); invalidate(); }
scheme.addEventListener('change', paint); paint();
new MutationObserver(paint).observe(document.documentElement, { attributeFilter: ['data-theme'] }); // 아티팩트는 보는 사람의 테마를 여기에 쓴다
new ResizeObserver(() => start.open ? fit() : resize()).observe(stage);

/* ---------- 누르기·끌기 ---------- */
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0)), pt = new THREE.Vector3();
function cast(e) { const r = canvas.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2); ray.setFromCamera(ndc, camera); }
function hitTest(e) {
  cast(e);
  const h = ray.intersectObjects(pick, true).find(h => h.object.isMesh);
  if (!h) return null;
  let o = h.object; while (o.parent !== world && o.parent !== pivot) o = o.parent;
  return { data: o.userData, point: h.point };
}

// 터치는 "고른 가구만 끌린다"(화면 돌리기와 헷갈리지 않게), 마우스는 바로 끈다. capture라 OrbitControls보다 먼저 판단한다
let down = null, drag = null, gz = 0;
canvas.addEventListener('pointerdown', e => {
  if (!e.isPrimary) return;
  down = { x: e.clientX, y: e.clientY };
  if (draft) return;
  if (house && ui.view === 'plan' && !viewing) {
    const h = hitTest(e), p = h && store.projects.find(p => p.id === h.data.room);
    if (!p || !(e.pointerType === 'mouse' ? e.button === 0 : ui.roomId === p.id)) return;
    plane.constant = 0;
    drag = { room: p, dx: p.home.x - h.point.x, dz: p.home.z - h.point.z, moved: false };
    controls.enabled = false; canvas.setPointerCapture(e.pointerId); return;
  }
  if (ui.mode !== 'room' || viewing || start.open || ui.pick) return; // 점 찍기 중에는 가구를 끌지 않는다(화면 이동·확대는 된다)
  const h = hitTest(e), id = h?.data.item;
  if (!id || !(e.pointerType === 'mouse' ? e.button === 0 : ui.sel?.id === id)) return;
  const it = proj.items.find(i => i.id === id);
  plane.constant = -h.point.y; // 잡은 높이의 수평면 위에서 끌어야 손가락을 그대로 따라온다
  drag = { it, dx: it.x - h.point.x, dz: it.z - h.point.z, moved: false };
  controls.enabled = false; canvas.setPointerCapture(e.pointerId);
}, true);
canvas.addEventListener('pointermove', e => {
  if (!drag || !e.isPrimary) return;
  if (!drag.moved) {
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) return;
    drag.moved = true; snap();
    if (drag.room) ui.roomId = drag.room.id; else ui.sel = { type: 'item', id: drag.it.id };
  }
  cast(e);
  if (!ray.ray.intersectPlane(plane, pt)) return;
  if (drag.room) drag.room.home = M.snapRoom(store.projects, drag.room, pt.x + drag.dx, pt.z + drag.dz);
  else [drag.it.x, drag.it.z] = M.place(proj, drag.it, pt.x + drag.dx, pt.z + drag.dz);
  rebuild();
});
function up(e) {
  if (!down || !e.isPrimary) return;
  const tap = e.type === 'pointerup' && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5, was = drag;
  down = drag = null;
  if (was) { controls.enabled = true; if (was.moved) return refresh(); }
  if (gz) { gz = 0; return; } // 방금 화살표(gizmo)를 눌렀다
  if (!tap || viewing || start.open) return;
  if (draft) return draftPoint(e);
  if (ui.pick) return pickAt(e);
  const h = hitTest(e);
  if (house && h) ui.roomId = h.data.room;
  if (ui.mode === 'room') ui.sel = h ? { type: 'item', id: h.data.item } : null; else if (isDesign()) { pickParts(h?.data.part, e.shiftKey || e.ctrlKey || e.metaKey || ui.multi); reveal = true; }
  rebuild(); renderPanel();
}
function pickParts(id, add) { // 화면에서 누른 부품. 묶음(g)이면 통째로 고르고, add(Shift·여러 개 선택)면 지금 선택에 더하거나 뺀다
  const ps = curDef() ? M.partsOf(curDef()) : [], p = ps.find(p => p.id === id), ids = p ? (p.g ? ps.filter(q => q.g === p.g) : [p]).map(q => q.id) : [];
  ui.partIds = !add ? ids : ids.every(i => ui.partIds.includes(i)) ? ui.partIds.filter(i => !ids.includes(i)) : [...new Set([...ui.partIds, ...ids])];
}
function pickAt(e) { // 밑그림 점 찍기: 누른 곳과 바닥(y = 0)의 교점
  cast(e); plane.constant = 0;
  if (!ray.ray.intersectPlane(plane, pt)) return;
  const p = [pt.x, pt.z], k = ui.pick;
  if (k.kind === 'scale' && !k.pts.length) { k.pts.push(p); return rebuild(); }
  ui.pick = null;
  if (k.kind === 'origin') return commit(() => { proj.bg = M.bgMove(proj.bg, p); });
  ask('밑그림 축척', '두 점 사이의 실제 거리(mm)를 입력하세요.', '맞추기', '').then(v => {
    const dist = +String(v ?? '').replace(/,/g, '');
    if (dist > 0 && proj.bg) commit(() => { proj.bg = M.bgScale(proj.bg, k.pts[0], p, dist); }); else rebuild();
  });
}
canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
// iOS: 캔버스를 길게 누르면 사파리가 자체 제스처로 받아 그다음 첫 탭을 삼킨다. 기본 처리를 꺼도 포인터 이벤트는 그대로 온다
canvas.addEventListener('touchstart', e => e.preventDefault(), { passive: false });

// 설계 화면: 고른 부품(여럿이면 함께)을 축 화살표로 끌기. 다른 부품의 면이 8mm 안이면 붙는다
gizmo.addEventListener('dragging-changed', e => { controls.enabled = !e.value; });
gizmo.addEventListener('mouseDown', () => { gz = 1; });
gizmo.addEventListener('objectChange', () => {
  const ps = selParts(), p = ps[0], m = gizmo.object, others = curDef().parts.filter(q => !ps.includes(q)).map(M.ext); // 돌린 부품은 감싸는 상자의 면으로 붙인다
  const near = (c, e, i) => { for (const q of others) for (const face of [q.c[i] - q.e[i], q.c[i] + q.e[i]]) for (const t of [face + e, face - e]) if (Math.abs(t - c) <= 8) c = t; return c; };
  if (gz === 1) { gz = 2; snap(); }
  if (m === pivot) { // 여러 부품: 이동은 모두 같은 mm만큼(서로의 위치 그대로), 회전은 pivot 기준으로 부품마다 자리와 각도를 다시 읽는다
    if (gizmo.mode === 'rotate') for (const c of pivot.children) {
      const q = ps.find(q => q.id === c.userData.part); c.getWorldPosition(v3); eul.setFromQuaternion(c.getWorldQuaternion(quat));
      Object.assign(q, { x: Math.round(v3.x - q.w / 2), y: Math.round(v3.y - q.h / 2), z: Math.round(v3.z - q.d / 2), rx: Math.round(eul.x / M.DEG), ry: Math.round(eul.y / M.DEG), rz: Math.round(eul.z / M.DEG) });
    } else {
      const b = M.bounds(ps), at = [b.cx, (b.y0 + b.y1) / 2, b.cz], e = [b.W / 2, (b.y1 - b.y0) / 2, b.D / 2];
      ['x', 'y', 'z'].forEach((k, i) => { const d = Math.round(pivot.position[k] - at[i]) && Math.round(near(pivot.position[k], e[i], i) - at[i]); for (const q of ps) q[k] += d; pivot.position[k] = at[i] + d; });
    }
    const low = Math.min(...ps.map(q => q.y)); // 부품의 y는 0 이상이라, 하나라도 바닥 아래로 가면 묶음을 통째로 올린다
    if (low < 0) { for (const q of ps) q.y -= low; pivot.position.y -= low; }
    return;
  }
  if (gizmo.mode === 'rotate') { for (const k of 'xyz') p['r' + k] = Math.round(m.rotation[k] / M.DEG); return; } // mesh.rotation도 오일러 XYZ라 그대로 읽는다
  const e = M.ext(p).e;
  ['x', 'y', 'z'].forEach((k, i) => {
    const half = [p.w, p.h, p.d][i] / 2;
    let c = m.position[k];
    if (Math.round(c - half) !== p[k]) c = near(c, e[i], i);
    p[k] = Math.round(c - half); if (k === 'y') p.y = Math.max(0, p.y);
    m.position[k] = p[k] + half;
  });
});
gizmo.addEventListener('mouseUp', () => { if (gz === 2) refresh(); });

/* ---------- 패널 ---------- */
const WALLS = { N: '위쪽 벽', S: '아래쪽 벽', W: '왼쪽 벽', E: '오른쪽 벽' };
const FACES = { N: '아래쪽으로', S: '위쪽으로', W: '오른쪽으로', E: '왼쪽으로' }; // 안쪽 벽의 면: 문이 열리는 쪽·창이 보는 쪽
const wallName = (sg, s) => s.inner ? `안쪽 벽 ${proj.walls.findIndex(w => w.id === s.inner) + 1} · ${FACES[s.wall]}` : WALLS[s.wall] + (sg.filter(x => x.wall === s.wall && !x.inner).length > 1 ? ` · ${fmt(s.s0)}~${fmt(s.s1)}` : ''); // 같은 방향 둘레 벽이 여럿이면 구간을 붙인다
const segOf = (o, plan = proj) => { const sg = M.segs(plan.room, plan.walls); return [sg, sg.findIndex(s => M.onSeg(s, o))]; };
const fld = (label, f, v, unit = 'mm', min = 0) => `<label class="fld"><span>${label}</span><input type="number" inputmode="numeric" data-f="${f}" value="${v}" min="${min}"><em>${unit}</em></label>`;
const text = (label, f, v) => `<label class="fld"><span>${label}</span><input type="text" data-f="${f}" value="${esc(v)}" maxlength="60"></label>`;
const sel = (label, f, v, opts) => `<label class="fld"><span>${label}</span><select data-f="${f}">${opts.map(([k, t]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
const colorFld = (label, f, v) => `<div class="fld wide"><span>${label}</span><div class="sw">${M.COLORS.map(([n, c]) => `<button title="${n}" aria-label="${n}" style="background:${c}" data-a="set" data-f="${f}" data-v="${c}"${c === v ? ' class="on"' : ''}></button>`).join('')}<input type="color" data-f="${f}" value="${v}" aria-label="${label} 색 직접 고르기"></div></div>`;
const btn = (label, a, attrs = '', cls = '') => `<button class="btn ${cls}" data-a="${a}" ${attrs}>${label}</button>`;
const productionWarning = issue => issue ? `<p role="alert"><strong>제작 치수 확인</strong> · ${esc(issue)}</p>` : '';
const tabs = (k, list, cls = 'tabs') => `<nav class="${cls}">${list.map(([v, t]) => `<button data-a="tab" data-k="${k}" data-v="${v}" aria-pressed="${v === ui[k]}"${v === ui[k] ? ' class="on"' : ''}>${t}</button>`).join('')}</nav>`;
const head = (title, sub, why) => `<div class="head"><h2>${esc(title)}</h2><small>${sub}</small>${why ? `<span class="pill bad">${why}</span>` : ''}<button class="ib x" data-a="desel" aria-label="선택 해제">${icon('close')}</button></div>`;

// 가구 검색: 글자마다 [data-n](소문자 이름)을 숨기기만 하고 패널은 다시 그리지 않는다(입력 포커스·한글 조합이 끊기지 않게). 다시 그린 뒤에도 같은 필터를 건다
const search = `<div class="search">${icon('search')}<input type="search" class="q" placeholder="가구·소품 이름 검색" aria-label="가구·소품 이름 검색" maxlength="60"></div>`;
const empty = '<p class="hint empty" role="status" hidden>조건에 맞는 가구가 없습니다.</p>';
function filterQ() {
  const q = ui.q.trim().toLowerCase(), body = $('#pbody'), box = body.querySelector('.q');
  if (!box) return;
  if (box.value !== ui.q) box.value = ui.q; // 다시 그린 입력에만(입력 중 값을 건드리면 한글 조합이 끊긴다)
  body.querySelectorAll('[data-n]').forEach(el => { el.hidden = !el.dataset.n.includes(q); });
  body.querySelector('.empty').hidden = !!body.querySelector('[data-n]:not([hidden])');
  body.querySelectorAll('.grp').forEach(g => { g.hidden = !g.querySelector('[data-n]:not([hidden])'); }); // 비게 된 분류 소제목도 숨긴다
}
// 평면에서 모양·분할선을 미리 본다. [적용] 전에는 원본과 되돌리기 기록을 건드리지 않는다.
function startDraft(kind) {
  const p = houseRoom(), { w, d } = p.room;
  if (kind === 'merge') {
    const others = new Map();
    for (const { a, b } of house.joins) {
      const q = a.id === p.id ? b : b.id === p.id ? a : null;
      if (q) others.set(q.id, q.name);
    }
    draft = { kind, options: [...others], target: others.keys().next().value };
  } else if (kind === 'split') draft = { kind, dir: w >= d ? 'v' : 'h', at: Math.round(Math.max(w, d) / 2), name: p.name.slice(0, 58) + ' 2' };
  else draft = { kind, add: 'no', x: Math.floor(w / 2), z: Math.floor(d / 2), w: Math.ceil(w / 2), d: Math.ceil(d / 2) };
  ui.view = 'plan'; $('#pbody').scrollTop = 0;
  previewDraft(true);
}
function closeDraft() { draft = null; rebuild(); fit(); renderPanel(); }
function previewDraft(start = false) {
  const p = houseRoom(), e = draft, source = { ...p, library: store.library, items: p.items.filter(it => M.defOf(store, it)) };
  const other = store.projects.find(q => q.id === e.target);
  const result = e.kind === 'merge' ? M.mergeRooms(source, other) : e.kind === 'split' ? M.splitRoom(source, e.dir, e.at, e.name) : M.reshapeRoom(source, e, e.add === 'yes');
  e.projects = null;
  e.error = typeof result === 'string' ? result : '';
  if (!e.error) {
    const next = store.projects.flatMap(q => q === p ? result : q === other ? [] : [q]);
    if (e.kind === 'shape' && e.add === 'yes' && M.housePlan({ ...store, projects: next }).clash.has(p.id)) e.error = '다른 방과 겹칩니다. 영역을 줄이거나 방 병합을 사용하세요.';
    else { e.projects = next; e.openWalls = M.editedWalls(store.openWalls, p, result, other); }
  }
  if (start) setView(); else rebuild();
  renderPanel();
}
const DRAFT = new THREE.MeshBasicMaterial({ color: 0x247bde, transparent: true, opacity: .32, depthTest: false, depthWrite: false });
function drawDraft() {
  const p = houseRoom(), e = draft;
  const boxes = e.kind === 'split' ? M.splitBand(p.room, e.dir, e.at)
    : e.first ? [{ x: e.first.x - 50, z: e.first.z - 50, w: 100, d: 100 }] : [e];
  DRAFT.color.setHex(e.error && !e.first ? 0xc42f2f : 0x247bde);
  for (const r of boxes) {
    if (!(r.w > 0 && r.d > 0)) continue;
    const b = { x: p.home.x - house.x0 + r.x, z: p.home.z - house.z0 + r.z, w: r.w, d: r.d, y: 5, h: 1 };
    const m = new THREE.Mesh(FLAT, DRAFT);
    m.scale.set(b.w, 1, b.d); m.position.set(b.x + b.w / 2, b.y, b.z + b.d / 2); m.renderOrder = 10;
    world.add(m, outline(b, e.error && !e.first ? L.bad : L.sel));
  }
}
function draftPoint(e) {
  if (draft.kind === 'merge') return;
  cast(e); plane.constant = 0;
  if (!ray.ray.intersectPlane(plane, pt)) return;
  const p = houseRoom(), t = M.roomPoint(p.room, pt.x - p.home.x, pt.z - p.home.z);
  if (draft.kind === 'split') draft.at = draft.dir === 'v' ? t.x : t.z;
  else if (!draft.first) { draft.first = t; draft.projects = null; rebuild(); return renderPanel(); }
  else {
    const a = draft.first;
    Object.assign(draft, { first: null, x: Math.min(a.x, t.x), z: Math.min(a.z, t.z), w: Math.abs(t.x - a.x), d: Math.abs(t.z - a.z) });
  }
  previewDraft();
}
function draftPanel() {
  const p = houseRoom(), e = draft, v = e.dir === 'v';
  const title = { shape: '모양 편집', merge: '방 병합', split: '방 분할' }[e.kind];
  const fields = e.kind === 'merge' ? `${sel('함께 병합할 방', 'draft.target', e.target, e.options)}
    <p class="hint">두 방을 ‘${esc(p.name)}’ 하나로 합칩니다. 선택한 방의 색과 더 높은 천장을 사용하고, 공유 벽과 그 위의 문·창문은 없앱니다.</p>`
    : e.kind === 'split' ? `<div class="grid">${sel('나누는 방향', 'draft.dir', e.dir, [['v', '좌우로'], ['h', '위아래로']])}${fld(v ? '왼쪽에서 벽 중심까지' : '위에서 벽 중심까지', 'draft.at', e.at)}</div>
      ${text(v ? '오른쪽 방 이름' : '아래쪽 방 이름', 'draft.name', e.name)}
      <p class="hint">평면을 눌러 위치를 고르거나 거리를 입력하세요. 두께 ${M.WT}mm의 벽이 생깁니다. 기존 안쪽 벽의 중심에 맞추면 문도 그대로 이어집니다.</p>`
    : `${sel('바닥 영역', 'draft.add', e.add, [['no', '영역 빼기'], ['yes', '영역 더하기']])}
      <div class="grid">${fld('왼쪽에서', 'draft.x', e.x, 'mm', '')}${fld('위에서', 'draft.z', e.z, 'mm', '')}${fld('가로', 'draft.w', e.w, 'mm', 1)}${fld('세로', 'draft.d', e.d, 'mm', 1)}</div>
      <p class="hint">평면에서 직사각형의 두 모서리를 대각선으로 찍거나 치수를 입력하세요. 모서리를 빼면 ㄱ자, 한쪽 벽 가운데를 빼면 ㄷ자가 됩니다.</p>`;
  return `<div class="head"><h2>${title}</h2><small>${esc(p.name)} · ${fmt(p.room.w)} × ${fmt(p.room.d)} mm</small></div>
    ${fields}${e.first ? '<p class="hint">반대편 모서리를 찍으세요.</p>' : e.error ? `<p class="hint bad" role="alert">${esc(e.error)}</p>` : ''}
    <div class="row">${btn('적용', 'applyDraft', e.projects ? '' : 'disabled', 'pri')}${btn('취소', 'cancelDraft')}</div>`;
}

// 통로 격자는 기존 방 최대 크기(60m × 60m)의 칸 수 안에서만 만든다.
const houseWalkable = () => !draft && !drag?.room && !house.clash.size && !house.joins.some(j => j.invalid) && house.room.w * house.room.d <= 60000 ** 2;
function houseHud(walk) {
  if (draft) return `<span class="chip pick">${draft.kind === 'split' ? '새 벽의 중심을 찍으세요' : draft.kind === 'merge' ? '병합 미리보기' : draft.first ? '반대편 모서리를 찍으세요' : '영역의 첫 모서리를 찍으세요'}</span> ${btn('취소', 'cancelDraft')}`;
  if (!house) return `<h2>${esc(M.levelName(store))}</h2><p>내 방에서 첫 방을 꺼내 놓으세요.</p>${proj.home
    ? btn('새 방 만들기', 'newProj', '', 'pri') : btn('지금 방부터 놓기', 'houseAdd', `data-id="${esc(proj.id)}"`, 'pri')}`;
  const { room, clash, joins } = house;
  return `<span class="chip ok">${fmt(room.w)} × ${fmt(room.d)} mm</span> ${clash.size ? '<span class="chip bad">방 겹침</span>' : joins.some(j => j.invalid) ? '<span class="chip bad">문·창문 위치 확인</span>' : houseWalkable() ? walk : ''}`;
}
// 방 카드의 작은 평면도: 방 모양과 놓인 가구의 자리만
const roomThumb = q => `<svg class="plan" viewBox="0 0 ${q.room.w} ${q.room.d}" aria-hidden="true">${M.cells(q.room).inn.map(c => `<rect x="${c.x}" y="${c.z}" width="${c.w}" height="${c.d}"/>`).join('')}${q.items.map(it => (M.defOf(store, it) ? `<polygon points="${M.shape(store, it).poly.map(([x, z]) => Math.round(x) + ',' + Math.round(z)).join(' ')}"/>` : '')).join('')}</svg>`;
function housePanel() {
  if (draft) return draftPanel();
  const home = M.currentHouse(store), elsewhere = store.projects.filter(q => q.home && q.home.level !== home.level);
  const p = houseRoom(), rooms = house?.rooms || [];
  const shelf = [...store.projects.filter(q => !q.home).sort((a, b) => (b === proj) - (a === proj)), ...elsewhere]; // 이 층에 없는 방 모두. 방금 고치던 방이 맨 앞, 다른 집·층의 방은 복사해서 놓는다
  const links = house?.joins.map((j, i) => {
    if (p?.id !== j.a.id && p?.id !== j.b.id) return '';
    const [other, side] = p.id === j.a.id ? [j.b, j.s] : [j.a, j.t];
    const door = j.ops.find(o => o.type === 'door');
    const status = j.open ? '개방됨' : j.invalid ? '문·창문 위치 확인' : door ? btn('연결문 편집', 'editDoor', `data-room="${esc(door.owner)}" data-id="${esc(door.source)}"`)
      : M.connectingDoor(j, p) ? btn('연결문 추가', 'houseDoor', `data-i="${i}"`) : '문을 달 공간 부족';
    return `<div class="join"><span>${WALLS[side.wall]} · ${esc(other.name)}<small>${fmt(j.s1 - j.s0)} mm</small></span>${status}${btn(j.open ? '벽 복원' : '벽 없애기', 'toggleWall', `data-i="${i}"`)}</div>`;
  }).join('');
  return `<div class="head"><h2>집 배치도</h2><small>방 ${rooms.length}개${house && !house.clash.size ? ' · 바닥 ' + rooms.reduce((v, r) => v + r.area, 0).toFixed(1) + ' m²' : ''}</small></div>
    <div class="grid">${sel('집', 'location.house', home.id, store.houses.map(h => [h.id, h.name]))}${sel('층', 'location.floor', home.level, home.floors.map(f => [f.id, f.name]))}</div>
    <div class="row">${btn('＋ 새 집', 'levelForm', 'data-v="house"')}${btn('＋ 층 추가', 'levelForm', 'data-v="floor"')}${btn('집·층 관리', 'levelForm')}</div>
    ${house ? `<div class="list">${rooms.map(r => `<button data-a="housePick" data-id="${esc(r.id)}"${r.id === p?.id ? ' class="on"' : ''}><span>${esc(r.name)}</span>${house.clash.has(r.id) ? '<small class="bad">겹침</small>' : ''}<small>${r.area.toFixed(1)} m²</small></button>`).join('')}</div>` : ''}
    ${p ? `<div class="row">${btn('모양 편집', 'editRoom', 'data-v="shape"')}${btn('방 분할', 'editRoom', 'data-v="split"')}${btn('방 병합', 'editRoom', 'data-v="merge"' + (links ? '' : ' disabled'))}</div>
      <div class="grid">${fld('가로 위치', 'home.x', p.home.x, 'mm', '')}${fld('세로 위치', 'home.z', p.home.z, 'mm', '')}</div>
      <p class="hint">평면에서 방을 끌면 이웃한 방의 벽에 맞춰 붙습니다.</p>
      ${house.clash.has(p.id) ? '<p class="hint">방이 겹칩니다. 평면에서 방을 끌어 벽을 맞추세요.</p>' : links ? `<div>${links}</div><p class="hint">벽을 없애도 두 방은 따로 유지되고, 복원하면 문과 창문도 돌아옵니다.</p>` : rooms.length > 1 ? '<p class="hint">맞닿은 벽이 없습니다. 다른 방 가까이 끌어 보세요.</p>' : ''}
      <div class="row">${btn('방 편집', 'houseEdit')}${btn('집에서 빼기', 'houseRemove', '', 'danger')}</div>` : ''}
    <div class="row"><h3>내 방</h3><button class="ib" data-a="newProj">${icon('plus')}새 방</button></div>
    ${shelf.length && p ? sel('선택한 방에 붙일 방향', 'ui.side', ui.side, [['E', '오른쪽 →'], ['S', '아래쪽 ↓'], ['W', '왼쪽 ←'], ['N', '위쪽 ↑']]) : ''}
    ${shelf.length ? `<div class="cards">${shelf.map(q => `<div class="card"><button data-a="houseAdd" data-id="${esc(q.id)}">${roomThumb(q)}<b>${esc(q.name)}</b><small>${q.home ? esc(M.levelName(store, q.home.level)) + '에서 복사' : fmt(q.room.w) + ' × ' + fmt(q.room.d)}</small></button><button class="ib mini" data-a="proj" data-id="${esc(q.id)}" aria-label="${esc(q.name)} 방 편집" title="방 편집">${icon('pencil')}</button></div>`).join('')}</div>` : ''}
    <p class="hint">${shelf.length ? '방을 누르면 이 층에 놓입니다. ' : ''}방 단계에서 고치면 집에도 반영되고, 집에서 뺀 방은 여기로 돌아옵니다.</p>`;
}
function roomPanel() {
  const it = selItem(), o = selOpen(), bl = selBlock(), pc = selPiece(), wl = selWall(), { room } = proj;
  if (it) {
    const d = M.defOf(proj, it), s = M.shape(proj, it), gap = M.wallGaps(proj, it, s);
    return `${head(d.name, size(s.b) + ' mm', bad.items.get(it.id) || (M.openZones(proj, it).some(z => z.blocked) && '열림 막힘'))}
      <div class="row">${[[90, '↺ 90°'], [15, '↺ 15°'], [-15, '↻ 15°'], [-90, '↻ 90°']].map(([v, t]) => btn(t, 'rot', `data-v="${v}"`)).join('')}</div>
      <div class="grid">${fld('왼쪽 벽에서', 'item.left', Math.round(gap.left), 'mm', '')}${fld('위쪽 벽에서', 'item.top', Math.round(gap.top), 'mm', '')}${fld('회전', 'item.rot', it.rot, '°', -360)}${fld('바닥에서', 'item.y', it.y)}</div>
      <div class="row pairs">${btn('아래 가구 위에 올리기', 'onTop')}${btn('복제', 'dup')}${btn('가구 편집', 'mode', `data-v="design" data-id="${esc(d.id)}"`)}${btn('삭제', 'del', '', 'danger')}</div>`;
  }
  if (o) {
    const door = o.type === 'door', horiz = 'NS'.includes(o.wall), ends = horiz ? ['왼쪽', '오른쪽'] : ['위쪽', '아래쪽'];
    return `${head(door ? '문' : '창문', `${fmt(o.w)} × ${fmt(o.h)} mm`, bad.doors.has(o.id) && '가구에 막힘')}
      <div class="grid">${(([sg, i]) => sel('벽 (평면도 기준)', 'open.wall', String(i), sg.map((s, j) => [String(j), wallName(sg, s)])))(segOf(o))}${fld(`${ends[0]} 모서리에서`, 'open.pos', o.pos)}${fld('폭', 'open.w', o.w)}${fld('높이', 'open.h', o.h)}
      ${door ? sel('경첩', 'open.hinge', o.hinge, [['a', ends[0]], ['b', ends[1]]]) + sel('열림', 'open.swing', o.swing, [['in', '방 안쪽으로'], ['out', '바깥쪽·미닫이']]) : fld('바닥에서', 'open.sill', o.sill)}</div>
      <div class="row">${btn('삭제', 'del', '', 'danger')}</div>`;
  }
  if (pc) return `${head(`조각 ${room.parts.indexOf(pc) + 1}`, `${fmt(pc.w)} × ${fmt(pc.d)} mm`)}
      <div class="grid">${fld('왼쪽에서', 'piece.x', pc.x)}${fld('위에서', 'piece.z', pc.z)}${fld('가로', 'piece.w', pc.w, 'mm', 500)}${fld('세로', 'piece.d', pc.d, 'mm', 500)}</div>
      <div class="row">${btn('삭제', 'del', '', 'danger')}</div><p class="hint">조각을 옮겨도 가구는 따라가지 않습니다.</p>`;
  if (wl) return `${head(`안쪽 벽 ${proj.walls.indexOf(wl) + 1}`, `${wl.dir === 'h' ? '가로' : '세로'} ${fmt(wl.len)} mm`)}
      <div class="grid">${sel('방향', 'wall.dir', wl.dir, [['h', '가로'], ['v', '세로']])}${fld('왼쪽에서', 'wall.x', wl.x)}${fld('위에서', 'wall.z', wl.z)}${fld('길이', 'wall.len', wl.len, 'mm', 300)}</div>
      <div class="row">${btn('삭제', 'del', '', 'danger')}</div>`;
  if (bl) return `${head('기둥·붙박이', `${fmt(bl.w)} × ${fmt(bl.d)} × ${fmt(bl.h)} mm`)}
      <div class="grid">${fld('왼쪽 벽에서', 'block.x', bl.x)}${fld('위쪽 벽에서', 'block.z', bl.z)}${fld('가로', 'block.w', bl.w, 'mm', 50)}${fld('세로', 'block.d', bl.d, 'mm', 50)}${fld('높이', 'block.h', bl.h, 'mm', 50)}</div>
      <div class="row">${btn('삭제', 'del', '', 'danger')}</div>`;
  return tabs('tab', [['add', '가구'], ['room', '방'], ['open', '벽·문·기둥']]) + {
    add: () => `${search}${tabs('cat', ['전체', '내 가구', ...CATS].map(c => [c, c]), 'chips')}
      ${['전체', '내 가구'].includes(ui.cat) ? `<div class="grp"><div class="row"><h3>내 가구</h3><button class="ib" data-n="" data-a="newDefUI">${icon('plus')}새 가구</button></div><div class="cards">${[...proj.library].sort((a, b) => (b.id === ui.defId) - (a.id === ui.defId)).map(d => `<div class="card" data-n="${esc(d.name.toLowerCase())}"><button data-a="add" data-id="${esc(d.id)}"><b>${esc(d.name)}</b><small>${size(M.bounds(M.partsOf(d)))}</small></button><button class="ib mini" data-a="mode" data-v="design" data-id="${esc(d.id)}" aria-label="${esc(d.name)} 가구 편집" title="가구 편집">${icon('pencil')}</button></div>`).join('')}</div></div>` : ''}
      ${CATS.filter(c => ui.cat === '전체' || ui.cat === c).map(c => `<div class="grp"><h3>${c}</h3><div class="cards">${CATALOG.map((e, i) => e.cat === c && !M.findDef(proj.library, e) ? `<div class="card" data-n="${esc(e.name.toLowerCase())}"><button data-a="addCat" data-i="${i}"><b>${esc(e.name)}</b><small>${size(M.bounds(M.partsOf(e)))}</small></button></div>` : '').join('')}</div></div>`).join('')}
      ${empty}<p class="hint">가구를 누르면 방의 빈자리에 놓입니다. 치수는 대표값이니 카드의 연필을 눌러 실제 크기로 고치세요.</p>`,
    room: () => `<div class="grid">${text('방 이름', 'proj.name', proj.name)}${room.parts.length > 1 ? '' : fld('가로', 'room.w', room.w) + fld('세로', 'room.d', room.d)}${fld('천장 높이', 'room.h', room.h)}
      ${sel('끌기 격자', 'room.snap', String(room.snap), [['0', '없음'], ['10', '10 mm'], ['50', '50 mm'], ['100', '100 mm']])}${colorFld('벽', 'room.wall', room.wall)}${colorFld('바닥', 'room.floor', room.floor)}</div>
      ${room.parts.length > 1 ? `<h3>방 조각</h3><div class="list">${room.parts.map((p, i) => `<button data-a="pick" data-t="part" data-id="${esc(p.id)}"><span>조각 ${i + 1}</span><small>${fmt(p.w)} × ${fmt(p.d)}</small></button>`).join('')}</div>` : ''}
      <div class="row">${btn('＋ 방 조각 더하기 (ㄱ자·ㄷ자 방)', 'addPiece')}</div>
      <p class="hint">조각을 맞붙이면 한 방으로 이어집니다. 조각을 옮겨도 가구는 따라가지 않습니다.</p>
      <h3>밑그림</h3>${(g => g ? `<div class="grid">${fld('그림 가로(실제)', 'bg.w', Math.round(g.w), 'mm', 100)}${fld('왼쪽에서', 'bg.x', Math.round(g.x), 'mm', '')}${fld('위에서', 'bg.z', Math.round(g.z), 'mm', '')}${sel('진하기', 'bg.op', String(g.op), [.2, .4, .6, .8, 1].map(v => [String(v), v * 100 + '%']))}</div>
      <div class="row">${btn('두 점으로 축척 맞추기', 'pickBg', 'data-v="scale"')}${btn('방 모서리 맞추기', 'pickBg', 'data-v="origin"')}${btn('밑그림 지우기', 'bgDel', '', 'danger')}</div>
      <p class="hint">길이를 아는 벽의 양 끝을 찍어 축척을 맞춘 뒤, 그림 속 이 방의 왼쪽 위 안쪽 모서리를 찍어 위치를 맞춥니다.</p>` : '')(proj.bg)}
      <div class="row">${btn('평면도 그림 불러오기', 'bgLoad')}</div>
      <h3>집</h3><div class="row">${proj.home ? btn('집에서 보기', 'mode', 'data-v="house"') : btn('집에 놓기', 'toHouse', '', 'pri')}</div>
      <p class="hint">${proj.home ? `${esc(M.levelName(store, proj.home.level))}에 놓인 방입니다.` : '집 단계의 내 방에서도 꺼내 놓을 수 있습니다.'}</p>`,
    open: () => `${proj.walls.length || proj.openings.length || proj.blocks.length ? `<div class="list">${proj.walls.map((w, i) => `<button data-a="pick" data-t="wall" data-id="${esc(w.id)}"><span>안쪽 벽 ${i + 1} · ${w.dir === 'h' ? '가로' : '세로'}</span><small>${fmt(w.len)}</small></button>`).join('')}${proj.openings.map(o => `<button data-a="pick" data-t="open" data-id="${esc(o.id)}"><span>${o.type === 'door' ? '문' : '창문'} · ${(([sg, i]) => wallName(sg, sg[i]))(segOf(o))}</span><small>${fmt(o.w)} × ${fmt(o.h)}</small></button>`).join('')}${proj.blocks.map(b => `<button data-a="pick" data-t="block" data-id="${esc(b.id)}"><span>기둥·붙박이</span><small>${fmt(b.w)} × ${fmt(b.d)}</small></button>`).join('')}</div>` : '<p class="hint">아직 안쪽 벽·문·창문·기둥이 없습니다.</p>'}
      <div class="row pairs">${btn('＋ 안쪽 벽', 'addWall')}${btn('＋ 문', 'addOpen', 'data-v="door"')}${btn('＋ 창문', 'addOpen', 'data-v="window"')}${btn('＋ 기둥·붙박이', 'addBlock')}</div>
      <p class="hint">문은 달 면(열리는 쪽)을 골라 붙입니다. 가구가 문이 열리는 자리나 기둥·안쪽 벽과 겹치면 경고합니다.</p>`,
  }[ui.tab]();
}
const usedN = id => store.projects.reduce((n, r) => n + r.items.filter(i => i.def === id).length, 0); // 모든 방에 놓인 개수
function designPanel() {
  const d = curDef(), kit = isPart();
  if (!d && kit) return `<div class="head"><h2>부품</h2></div><p class="hint">다리 세트나 서랍 한 칸처럼 여러 가구에 다시 쓸 것을 부품으로 만들어 둡니다. 가구를 만들다가 고른 판재를 저장해도 여기에 모입니다.</p><div class="row">${btn('＋ 새 부품', 'newKit', '', 'pri')}</div>`;
  if (!d) return `<h2>새 가구</h2>${store.kits.length ? `<h3>내 부품으로 시작</h3><div class="cards">${store.kits.map(k => `<div class="card"><button data-a="newDef" data-kit="${esc(k.id)}"><b>${esc(k.name)}</b><small>판재 ${k.parts.length}개</small></button></div>`).join('')}</div><h3>종류에서 시작</h3>` : ''}
    <div class="cards">${Object.entries(M.KINDS).map(([k, v]) => `<div class="card"><button data-a="newDef" data-v="${k}"><b>${v.label}</b><small>치수로 만들기</small></button></div>`).join('')}
    <div class="card"><button data-a="newDef" data-v="custom"><b>직접 만들기</b><small>판재와 내 부품으로</small></button></div></div>
    <div class="row">${proj.library.length ? btn('취소', 'mode', 'data-v="design"') : ''}${btn('가구 파일 불러오기', 'import')}</div>`;
  const parts = M.partsOf(d), custom = d.kind === 'custom', used = !kit && usedN(d.id), picked = pickedParts(), p = selPart(), issue = M.productionIssue(d);
  if (custom && ui.dtab === 'kits') ui.dtab = 'edit'; // edit = 이 가구를 고치는 탭(직접 만든 가구는 부품, 치수로 만든 가구는 치수). kits는 치수로 만든 가구의 부품 탭
  // 부품 탭(부품 단계에서는 판재 탭): 위는 이것을 이루는 판재(고르고 고치기), 아래는 꺼내 쓸 내 부품. 방 단계의 '내 가구', 집 단계의 '내 방'과 같은 자리·같은 카드다
  const partsTab = () => `<div class="row"><h3>판재</h3><button class="ib" data-a="addPart">${icon('plus')}새 판재</button></div>
    <div class="list scroll">${parts.map(q => `<button data-a="pickPart" data-id="${esc(q.id)}"${ui.partIds.includes(q.id) ? ' class="on"' : ''}><i class="dot" style="background:${q.color}"></i><span>${esc(q.name)}</span><small>${q.w} × ${q.d} × ${q.h}</small></button>`).join('')}</div>
    ${p ? `<div class="row">${btn('복제', 'dupPart')}${btn('삭제', 'delPart', '', 'danger')}</div>
      <div class="grid">${text('판재 이름', 'part.name', p.name)}${fld('가로', 'part.w', p.w, 'mm', 1)}${fld('깊이', 'part.d', p.d, 'mm', 1)}${fld('높이', 'part.h', p.h, 'mm', 1)}
      ${fld('왼쪽에서 x', 'part.x', p.x, 'mm', '')}${fld('바닥에서 y', 'part.y', p.y)}${fld('뒤에서 z', 'part.z', p.z, 'mm', '')}
      ${fld('앞뒤 기울기', 'part.rx', p.rx, '°', -180)}${fld('수평 회전', 'part.ry', p.ry, '°', -180)}${fld('좌우 기울기', 'part.rz', p.rz, '°', -180)}${colorFld('재료', 'part.color', p.color)}</div>
      <div class="row"><span class="hint">90° 돌리기</span>${[['wd', '가로↔깊이'], ['wh', '가로↔높이'], ['dh', '깊이↔높이']].map(([v, t]) => btn(t, 'turnPart', `data-v="${v}"`)).join('')}</div>`
    : picked.length ? `<h3>판재 ${picked.length}개 선택</h3><div class="row">${custom ? (kit ? '' : btn(picked.every(q => q.g && q.g === picked[0].g) ? '묶음 풀기' : '묶기', 'group')) + btn('복제', 'dupPart') + btn('삭제', 'delPart', '', 'danger') : ''}${btn('선택 해제', 'desel')}</div>` : ''}
    ${kit ? '' : `<div class="row"><h3>내 부품</h3><button class="ib" data-a="newKit">${icon('plus')}새 부품</button></div>
    ${store.kits.length ? `<div class="cards">${store.kits.map(k => `<div class="card"><button data-a="useKit" data-kit="${esc(k.id)}"><b>${esc(k.name)}</b><small>판재 ${k.parts.length}개 · ${size(M.bounds(k.parts))}</small></button><button class="ib mini" data-a="mode" data-v="part" data-id="${esc(k.id)}" aria-label="${esc(k.name)} 부품 편집" title="부품 편집">${icon('pencil')}</button></div>`).reverse().join('')}</div>` : ''}
    <div class="row">${btn(picked.length ? `고른 판재 ${picked.length}개를 내 부품에 저장` : '이 가구를 내 부품에 저장', 'saveKit', issue || !parts.length ? 'disabled' : '')}</div>
    <p class="hint">${store.kits.length ? '내 부품을 누르면 이 가구에 한 덩어리로 놓입니다.' : '다시 쓸 것을 부품으로 만들어 두면 어느 가구에서든 꺼내 씁니다.'}${custom ? '' : ' 치수로 만든 가구에 넣으면 직접 편집으로 바뀝니다(되돌리기 가능).'}</p>`}`;
  const dims = () => `<div class="grid">${(pv => M.KINDS[d.kind].fields.map(f => (f.color ? colorFld(f.label, 'param.' + f.k, pv[f.k]) : fld(f.label, 'param.' + f.k, pv[f.k], f.unit, f.min))).join(''))(M.paramsOf(d))}</div>
    <p class="hint">${M.KINDS[d.kind].ready ? '기성품의 크기와 색을 조절할 수 있습니다. 간섭 판정과 도면, 3D 파일에는 곡면 대신 감싸는 상자를 씁니다.' : `판재 ${parts.length}개가 치수에서 자동으로 만들어집니다.`} 직접 편집으로 바꾸면 판재를 하나씩 고칠 수 있지만 치수 폼은 쓸 수 없습니다(되돌리기 가능).</p>
    <div class="row">${btn('직접 편집으로 전환', 'toCustom', issue ? 'disabled' : '')}</div>`;
  const cut = () => { const { rows, area } = M.cutList(parts), buy = M.buyList(parts, d), groups = M.nest(rows, store.cut); return `<table class="cut"><tr><th>판재</th><th>길이</th><th>폭</th><th>두께</th><th>수량</th></tr>
    ${rows.map(r => `<tr><td><i class="dot" style="background:${r.color}"></i>${esc(r.name)}</td><td>${r.L}</td><td>${r.W}</td><td>${r.T}</td><td>${r.n}</td></tr>`).join('')}</table>
    ${buy.length ? `<table class="cut"><tr><th>구매품</th><th>규격</th><th>수량</th></tr>${buy.map(r => `<tr><td>${esc(r.name)}</td><td>${esc(r.spec)}</td><td>${r.n}</td></tr>`).join('')}</table>` : ''}
    <p class="hint">두께 40mm 이하 판재 면적 ${area.toFixed(2)} m². 원판 가장자리 다듬는 여유는 넣지 않았고, 손잡이·매트리스·방석은 구매 목록으로 뺐습니다. 경첩 수는 문 높이 기준 어림입니다.</p><div class="row">${btn('CSV로 저장', 'csv')}</div>
    <div class="grid">${fld('원판 길이', 'cut.L', store.cut.L, 'mm', 300)}${fld('원판 폭', 'cut.W', store.cut.W, 'mm', 300)}${fld('톱날 두께', 'cut.kerf', store.cut.kerf)}</div>
    ${groups.map(g => `<p class="hint">${g.T}mm ${esc(M.colorName(g.color))} — 원판 ${g.sheets.length}장${g.over.length ? ` · 원판보다 큰 조각 ${g.over.length}개는 뺌` : ''}</p>`).join('')}
    ${groups.some(g => g.sheets.length) ? `<div class="nest">${M.nestSVG(groups, store.cut)}</div><div class="row">${btn('배치도 저장 (.svg)', 'nestSvg')}${btn(`CNC용 배치도 (${extLabel('.dxf')})`, 'nestDxf')}</div>` : ''}`; };
  return `<div class="grid">${kit ? sel('부품', 'ui.kitId', d.id, store.kits.map(x => [x.id, x.name])) : sel('가구', 'ui.defId', d.id, proj.library.map(x => [x.id, x.name]))}${text('이름', 'def.name', d.name)}</div>
    <div class="row pairs">${kit ? btn('가구에 넣기', 'toDef', '', 'pri') + btn('＋ 새 부품', 'newKit') : btn('방에 놓기', 'place', '', 'pri') + btn('＋ 새 가구', 'newDefUI')}${btn('복제', 'dupDef')}${btn(used ? `삭제 (모든 방에 놓인 ${used}개도)` : '삭제', 'delDef', '', 'danger')}</div>
    ${tabs('dtab', kit ? [['edit', '판재'], ['cut', '재단 목록']] : custom ? [['edit', '부품'], ['cut', '재단 목록']] : [['kits', '부품'], ['edit', '치수'], ['cut', '재단 목록']])}${productionWarning(issue)}${ui.dtab === 'cut' ? (issue ? '<p class="hint">치수 탭에서 수정하면 재단·구매 목록과 판재 배치를 확인할 수 있습니다.</p>' : cut()) : custom || ui.dtab === 'kits' ? partsTab() : dims()}`;
}
// 가구 카드: 보이는 것만 같은 렌더러의 작은 영역에서 그려 두고, 부품이 바뀌면 새로 만든다.
const previews = new WeakMap(), templates = Object.keys(M.KINDS).map(kind => ({ kind, params: {} }));
const preview = new THREE.Scene(), thumbCam = new THREE.OrthographicCamera(-14 / 9, 14 / 9, 1, -1, 1, 20);
const light = new THREE.DirectionalLight(0xfff9ef, 2); light.position.set(-2, 6, 4);
preview.add(light, new THREE.HemisphereLight(0xffffff, 0xd8d4d0, 1.9));
thumbCam.position.set(4, 4, 8); thumbCam.lookAt(0, 0, 0); thumbCam.updateMatrixWorld();
const thumbnails = new IntersectionObserver(entries => {
  const ratio = renderer.getPixelRatio(), unit = Math.min(16, Math.floor(canvas.height / 9), Math.floor(canvas.width / 14)), w = 14 * unit, h = 9 * unit;
  if (!unit) return;
  let drew = false;
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting || !target.isConnected) continue;
    thumbnails.unobserve(target);
    const { id, i, v, kit } = target.dataset;
    const def = kit ? store.kits.find(k => k.id === kit) : id ? proj.library.find(d => d.id === id) : v ? templates.find(d => d.kind === v) : CATALOG[i];
    if (!def) continue;
    const parts = kit ? def.parts : M.partsOf(def);
    if (!previews.has(parts)) {
      const b = M.bounds(parts), group = new THREE.Group();
      for (const p of parts) group.add(box(p, p.color));
      const bounds = new THREE.Box3(new THREE.Vector3(b.x0, b.y0, b.z0), new THREE.Vector3(b.x1, b.y1, b.z1));
      const size = bounds.applyMatrix4(thumbCam.matrixWorldInverse).getSize(new THREE.Vector3());
      const scale = 1.85 / Math.max(size.x * h / w, size.y);
      group.position.set(-b.cx, -(b.y0 + b.y1) / 2, -b.cz).multiplyScalar(scale); group.scale.setScalar(scale);
      renderer.setScissorTest(true); renderer.setScissor(0, 0, w / ratio, h / ratio);
      renderer.setViewport(0, 0, w / ratio, h / ratio);
      preview.add(group); renderer.render(preview, thumbCam); preview.remove(group); drew = true;
      const thumb = document.createElement('canvas'); thumb.width = w; thumb.height = h; thumb.setAttribute('aria-hidden', 'true');
      thumb.getContext('2d').drawImage(canvas, 0, canvas.height - h, w, h, 0, 0, w, h);
      previews.set(parts, thumb);
    }
    target.prepend(previews.get(parts));
  }
  if (drew) { renderer.setScissorTest(false); renderer.setViewport(0, 0, stage.clientWidth, stage.clientHeight); render(); }
});
let panelRaf = 0, catalogTop = 0, reveal = false; // reveal: 화면에서 부품을 골랐다 → 다음에 그릴 때 목록에서 그 줄을 보여 준다
function renderPanel() { // 다음 프레임에 그린다: Tab으로 옮겨 간 포커스를 잃지 않게
  cancelAnimationFrame(panelRaf);
  panelRaf = requestAnimationFrame(() => {
    const body = $('#pbody'), a = document.activeElement, f = body.contains(a) && a.matches('input,select') && a.dataset.f, part = body.contains(a) && a.matches('[data-a=pickPart]') && a.dataset.id;
    const panel = ui.mode === 'room' ? ui.sel?.type || ui.tab : ui.mode;
    if (body.dataset.panel === 'add') catalogTop = body.scrollTop;
    const top = panel === body.dataset.panel ? body.scrollTop : panel === 'add' ? catalogTop : 0, listTop = body.querySelector('.list.scroll')?.scrollTop || 0;
    body.dataset.panel = panel;
    body.innerHTML = { room: roomPanel, house: housePanel, design: designPanel, part: designPanel }[ui.mode]();
    thumbnails.disconnect();
    body.querySelectorAll('.card > button:first-child:not([data-v=custom], :has(.plan))').forEach(el => thumbnails.observe(el));
    filterQ(); body.scrollTop = top;
    const list = body.querySelector('.list.scroll'), row = reveal && list?.querySelector('.on');
    if (list) list.scrollTop = listTop; // 긴 부품 목록은 목록 안에서 스크롤한다. 화면에서 고른 부품이 가려져 있으면 보이는 데로 옮긴다
    if (row) { const r = row.getBoundingClientRect(), b = list.getBoundingClientRect(); if (r.top < b.top || r.bottom > b.bottom) list.scrollTop += r.top - b.top - (b.height - r.height) / 2; }
    reveal = false;
    if (a.matches('[data-a=tab]')) body.querySelector(`[data-k="${a.dataset.k}"].on`)?.focus({ preventScroll: true });
    if (f) body.querySelector(`:is(input,select)[data-f="${f}"]`)?.focus();
    if (part) body.querySelector(`[data-a=pickPart][data-id="${CSS.escape(part)}"]`)?.focus({ preventScroll: true }); // 목록에서 키보드로 부품을 고르는 중
    document.querySelectorAll('header [data-v]').forEach(b => {
      const on = b.dataset.v === ui[b.dataset.a];
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
    });
    $('[data-a=undo]').disabled = !hist.undo.length; $('[data-a=redo]').disabled = !hist.redo.length;
    $('[data-a=exports]').disabled = !!draft;
    const title = isHouse() ? M.levelName(store) : proj.name;
    document.title = `${title} — FunModel`; $('#pname').textContent = title;
  });
}

/* ---------- 동작 ---------- */
const SET = { // data-f="범위.키" 입력이 바뀌면 호출 (v: 숫자로 읽히면 숫자, raw: 원문)
  proj: (k, v, raw) => { proj.name = raw; },
  home: (k, v) => { const p = houseRoom(); p.home = M.housePosition({ ...p.home, [k]: v }); },
  room: (k, v) => { proj.room[k] = v; },
  open: (k, v) => { const o = selOpen(), s = k === 'wall' && M.segs(proj.room, proj.walls)[v]; if (s) Object.assign(o, { wall: s.wall, at: s.at, pos: Math.max(s.s0, Math.min(o.pos, s.s1 - o.w)) }); else o[k] = v; }, // 벽: segs 순번. pos를 그 구간으로 옮겨야 같은 줄의 다른 구간으로 돌아가지 않는다
  block: (k, v) => { selBlock()[k] = v; },
  wall: (k, v) => { selWall()[k] = v; },
  piece: (k, v) => { selPiece()[k] = v; },
  bg: (k, v) => { proj.bg[k] = v; },
  item: (k, v) => { const it = selItem(); if (k === 'rot' || k === 'y') it[k] = v; else it[k === 'left' ? 'x' : 'z'] += v - Math.round(M.wallGaps(proj, it)[k]); },
  def: (k, v, raw) => { curDef().name = raw; },
  param: (k, v) => { const d = curDef(); d.params = { ...d.params, [k]: v }; },
  part: (k, v, raw) => { selPart()[k] = k === 'name' ? raw : v; },
};
function apply(f, raw) {
  const [s, k] = f.split('.');
  if (s === 'location') {
    const level = k === 'house' ? store.houses.find(h => h.id === raw).level : raw;
    M.selectLevel(store, level); hist.undo = []; hist.redo = [];
    setLevelRoom(); refresh(); fit(); return;
  }
  if (s === 'draft') {
    const { room } = houseRoom();
    draft[k] = ['add', 'dir', 'name', 'target'].includes(k) ? raw : Math.round(+raw);
    draft.first = null;
    if (k === 'dir') draft.at = Math.round((raw === 'v' ? room.w : room.d) / 2);
    if (k === 'add') Object.assign(draft, raw === 'yes' ? { x: room.w, z: 0 } : { x: room.w - draft.w, z: room.d - draft.d });
    return previewDraft(k === 'add');
  }
  if (s === 'ui' && k === 'side') { ui.side = raw; return; }
  if (s === 'ui') { ui[k] = raw; ui.partIds = []; fit(); rebuild(); return renderPanel(); }
  if (s === 'cut') { store.cut = M.cutOpts({ ...store.cut, [k]: raw }); save(); return renderPanel(); } // 공구 설정: 되돌리기 대상이 아니다
  commit(() => SET[s](k, raw.trim() !== '' && isFinite(raw) ? +raw : raw, raw));
  if (s === 'home') fit();
}
function addItem(base) { // base가 함수면 commit 안에서 부른다(규격 가구를 목록에 넣는 것까지 되돌리기 한 번에)
  commit(() => {
    const it = { ...(typeof base === 'function' ? base() : base), id: M.uid() }, spot = M.freeSpot(proj, it);
    if (!spot) toast('빈자리를 자동으로 찾지 못해 가운데에 놓았습니다');
    [it.x, it.z] = spot || [proj.room.w / 2, proj.room.d / 2];
    proj.items.push(it); ui.sel = { type: 'item', id: it.id };
  });
}
function setLevelRoom() {
  const p = store.projects.find(q => q.home?.level === M.currentLevel(store));
  ui.roomId = p?.id; $('#pbody').scrollTop = 0;
  proj = p || store.projects.find(q => !q.home) || proj;
  proj.library = store.library; store.cur = proj.id;
}
function levelForm(kind) {
  const h = M.currentHouse(store), f = h.floors.find(q => q.id === h.level), addHouse = kind === 'house';
  const input = (key, label, value) => `<label class="fld"><span>${label}</span><input name="${key}" maxlength="60" required value="${esc(value)}"></label>`;
  menu.innerHTML = `<form>${menuTitle(!kind ? '집·층 관리' : addHouse ? '새 집 만들기' : '층 추가')}
    ${kind !== 'floor' ? input('house', '집 이름', kind ? M.uniqueName(store.houses, '집 ' + (store.houses.length + 1)) : h.name) : ''}
    ${!addHouse ? input('floor', '층 이름', kind ? M.uniqueName(h.floors, (h.floors.length + 1) + '층') : f.name) : ''}
    <p class="hint">${!kind ? '집이나 층을 삭제해도 방은 목록에 남습니다.' : addHouse ? '빈 1층에서 시작합니다.' : esc(h.name) + '에 새 층을 만듭니다.'}</p>
    <div class="row"><button class="btn pri">${kind ? '만들기' : '저장'}</button><button type="button" class="btn" data-a="close">취소</button></div>
    ${kind ? '' : `<div class="row">${btn('층 삭제', 'deleteLevel', 'type="button" data-v="floor"' + (h.floors.length === 1 ? ' disabled' : ''), 'danger')}${btn('집 삭제', 'deleteLevel', 'type="button" data-v="house"' + (store.houses.length === 1 ? ' disabled' : ''), 'danger')}</div>`}
  </form>`;
  const form = menu.querySelector('form');
  form.onsubmit = e => {
    e.preventDefault();
    for (const field of form.querySelectorAll('input')) {
      const list = field.name === 'house' ? store.houses : h.floors, current = field.name === 'house' ? h : f;
      const name = field.value.trim();
      if (!name || list.some(q => (kind || q !== current) && q.name === name)) {
        field.setCustomValidity(!name ? '이름을 입력하세요.' : '이미 사용 중인 이름입니다.');
        field.oninput = () => field.setCustomValidity(''); field.reportValidity(); return;
      }
    }
    menu.close();
    commit(() => {
      if (kind) { M.addLevel(store, addHouse, form.querySelector('input').value.trim()); setLevelRoom(); }
      else { h.name = form.elements.house.value.trim(); f.name = form.elements.floor.value.trim(); }
    });
    if (kind) fit();
  };
  menu.showModal(); form.querySelector('input').select();
}
function openProject(p) {
  proj = p; hist.undo = []; hist.redo = [];
  if (p.home) M.selectLevel(store, p.home.level);
  setProj(M.sanitize({ ...p, library: store.library })); // 공용 가구 목록을 붙인다. 그 사이 지워진 가구는 이 방에서도 빠진다
  go('room', null); save();
}
function addProject(p) { delete p.home; M.adopt(store.library, p); p.id = M.uid(); store.projects.push(p); openProject(p); } // 받은 방 하나(파일·공유 링크)를 내 방으로
function endView() { viewing = null; document.body.classList.remove('viewing'); history.replaceState(null, '', location.pathname + location.search); } // 해시를 지운다(location.hash를 바꾸면 hashchange로 새로 고침된다)
const extLabel = e => (boxed ? `${e}를 담은 .zip` : e); // 내보내기 버튼에 적는 확장자
function download(name, data, type) {
  const a = document.createElement('a');
  name = name.replace(/[\\/:*?"<>|\s]+/g, '_');
  if (boxed) { // 아티팩트는 정해진 확장자만 저장한다. .dae·.glb·.dxf는 없어서 .zip에 담는다
    if (!saver) return toast(saver === null ? '이 화면에서는 파일을 저장할 수 없습니다' : '저장 기능을 준비하는 중입니다. 다시 눌러 주세요');
    const wrap = /\.(dae|glb|dxf)$/.test(name);
    saver.save({ filename: wrap ? name.replace(/\w+$/, 'zip') : name, data: wrap ? M.zip(name, data) : data }).catch(e => { if (e?.code !== 'declined') toast(e?.code === 'rate_limited' ? '이미 열린 저장 확인을 먼저 닫아 주세요' : '파일을 저장하지 못했습니다'); }); // 취소는 조용히
    return;
  }
  a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function planPNG() { // 평면도 SVG(인쇄와 같은 그림)를 가로 1600px 그림으로. width·height가 없는 SVG는 Firefox가 캔버스에 그리지 않는다
  const plan = house || proj, s = M.planSVG(plan), W = 1600, [, , w, h] = s.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number), H = Math.round(W * h / w), img = new Image();
  img.onload = () => { const cv = document.createElement('canvas'); cv.width = W; cv.height = H; cv.getContext('2d').drawImage(img, 0, 0, W, H); cv.toBlob(b => download(plan.name + '.png', b)); };
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s.replace('<svg ', `<svg width="${W}" height="${H}" `));
}
function shot() { // 지금 화면(3D·평면)을 PNG 파일로. 선택 표시를 빼고 그린 직후 같은 작업 안에서 읽는다(preserveDrawingBuffer 꺼짐). #labels(DOM 이름표)는 안 찍힌다
  const was = ui.sel; ui.sel = null; rebuild(true); renderer.setClearAlpha(1); render();
  const bin = atob(canvas.toDataURL('image/png').split(',')[1]);
  renderer.setClearAlpha(0); ui.sel = was; rebuild();
  return new File([Uint8Array.from(bin, ch => ch.charCodeAt(0))], 'FunModel.png', { type: 'image/png' });
}
let link; // 공유 링크: 내보내기 대화상자를 열 때 미리 만든다(압축이 비동기라. 클립보드는 누른 그 자리에서 써야 Safari가 받는다). undefined = 만드는 중, null = 못 만듦

const menu = $('#menu'), designDef = () => (ui.mode !== 'room' && !isHouse() ? curDef() : undefined);
const menuTitle = title => `<div class="head"><h2 id="menu-title">${esc(title)}</h2><button type="button" class="ib x" data-a="close" aria-label="닫기">${icon('close')}</button></div>`;
// 브라우저의 prompt·confirm을 대신한다(아티팩트에서는 둘 다 막힌다). value가 있으면 읽기 전용으로 보여 주고, 빈 문자열이면 입력을 받아 그 값을, 없으면 true를 준다. 취소는 null
function ask(title, hint, ok, value, cls = 'pri') {
  menu.innerHTML = `<form method="dialog">${menuTitle(title)}<p class="hint">${esc(hint)}</p>${value === undefined ? '' : `<label class="fld"><input name="v" aria-label="${esc(title)}" inputmode="${value ? 'none' : 'decimal'}" value="${esc(value)}"${value ? ' readonly' : ''}></label>`}
    <div class="row"><button class="btn ${cls}">${ok}</button>${value ? '' : '<button type="button" class="btn" data-a="close">취소</button>'}</div></form>`;
  const form = menu.querySelector('form'), el = form.elements.v;
  let out = null;
  form.onsubmit = () => { out = el ? el.value : true; };
  menu.showModal(); el?.select();
  return new Promise(resolve => {
    const done = () => { if (menu.open) return; menu.removeEventListener('close', done); resolve(out); }; // 메뉴에서 바로 넘어왔으면 앞 메뉴의 close가 늦게 온다
    menu.addEventListener('close', done);
  });
}
const toCustom = d => { d.parts = M.partsOf(d).map(p => M.part({ ...p, id: M.uid() })); d.kind = 'custom'; delete d.params; }; // 치수로 만든 가구 → 부품 직접 편집
const intoDef = make => { // 지금 연 가구(나 부품)에 판재·내 부품을 넣는다. 치수로 만든 가구는 직접 편집으로 바꾸면서 넣는다(되돌리기 한 번에 둘 다 돌아간다)
  const def = curDef(), issue = M.productionIssue(def), made = def?.kind !== 'custom';
  if (!def) return;
  if (issue) return toast(issue);
  commit(() => { if (made) toCustom(def); const ps = make(def.parts); def.parts.push(...ps); ui.partIds = ps.map(p => p.id); ui.dtab = 'edit'; reveal = true; });
  if (made) toast('직접 편집으로 바꾸고 넣었습니다(되돌리기 가능)');
};
const productionAction = fn => () => {
  const d = designDef(), issue = M.productionIssue(d);
  if (issue) return toast(issue);
  if (d) fn(d);
};
let exportCopies = []; // 대화상자를 열 때 본 사본. 열어 둔 동안 다른 탭이 더 편집할 수 있다
const ACT = {
  mode: d => isHouse() && d.v === 'room' && houseRoom() ? openProject(houseRoom()) : go(d.v, d.id),
  view: d => { if (draft && d.v !== 'plan') draft = null; ui.view = d.v; setView(); renderPanel(); },
  tab: d => { ui[d.k] = d.v; renderPanel(); },
  walk: () => { ui.walk = !ui.walk; rebuild(); }, // 화면 상태만(commit 아님): 공유받은 방 보기에서도 된다
  fit, zoom: d => zoom(d.v === 'in' ? 1.2 : 1 / 1.2), undo: () => travel(hist.undo, hist.redo), redo: () => travel(hist.redo, hist.undo),
  fold: () => { $('#grab').setAttribute('aria-expanded', !document.body.classList.toggle('folded')); fit(); },
  set: d => apply(d.f, d.v),
  desel: () => { if (draft) return closeDraft(); ui.sel = null; ui.partIds = []; ui.pick = null; rebuild(); renderPanel(); }, // 밑그림 점 찍기 [취소]·Esc도 여기
  pick: d => { ui.sel = { type: d.t, id: d.id }; rebuild(); renderPanel(); }, // t: open | block | part(방 조각) | wall(안쪽 벽)
  // 집
  levelForm: d => levelForm(d.v),
  deleteLevel: async d => {
    const all = d.v === 'house', name = all ? M.currentHouse(store).name : M.levelName(store);
    if (!await ask(all ? '집 삭제' : '층 삭제', `‘${name}’${all ? '의 모든 층' : ''}을 삭제할까요? 방은 목록에 남고 배치와 공유 벽 설정은 사라집니다.`, '삭제', undefined, 'danger')) return;
    commit(() => { M.removeLevel(store, all); setLevelRoom(); }); fit();
  },
  editRoom: d => startDraft(d.v),
  cancelDraft: closeDraft,
  applyDraft: () => {
    if (!draft?.projects || draft.first) return;
    commit(() => {
      store.projects = draft.projects; store.openWalls = draft.openWalls; draft = null;
      proj = houseRoom(); store.cur = proj.id;
    });
    fit(); $('#pbody').scrollTop = 0;
  },
  housePick: d => { ui.roomId = d.id; rebuild(); renderPanel(); },
  houseAdd: d => {
    const source = store.projects.find(q => q.id === d.id);
    commit(() => {
      const p = M.placeRoom(store, source, houseRoom(), ui.side);
      ui.roomId = p.id; proj = p; store.cur = p.id;
    });
    fit(); $('#pbody').scrollTop = 0;
  },
  houseRemove: () => { commit(() => { delete houseRoom().home; }); fit(); },
  houseEdit: () => { ui.tab = 'room'; openProject(houseRoom()); },
  toHouse: () => { const { id } = proj; go('house'); ACT.houseAdd({ id }); }, // 배치 → 집: 지금 방을 집 목록에서 누른 것과 같다
  toggleWall: d => commit(() => { M.updateLevelWalls(store, house, house.joins[d.i]); }),
  editDoor: d => {
    ui.tab = 'open'; openProject(store.projects.find(p => p.id === d.room));
    ACT.pick({ t: 'open', id: d.id });
  },
  houseDoor: d => {
    const p = houseRoom(), o = M.connectingDoor(house.joins[d.i], p);
    if (o) commit(() => p.openings.push(M.fixOpening(p.room, o, p.walls)));
  },
  // 방
  add: d => addItem({ def: d.id, x: 0, z: 0, rot: 0 }),
  addCat: d => addItem(() => ({ def: M.useDef(proj.library, CATALOG[d.i]).id, x: 0, z: 0, rot: 0 })), // 규격 가구: 공용 목록에 넣고(있으면 그것) 놓는다
  dup: () => addItem(selItem()),
  rot: d => commit(() => { selItem().rot += +d.v; }),
  onTop: () => commit(() => { const it = selItem(), s = M.shape(proj, it); it.y = Math.max(0, ...proj.items.filter(o => o !== it).map(o => M.shape(proj, o)).filter(t => M.overlap(s.poly, t.poly)).map(t => t.y1)); }), // 발자국이 겹치는 가구 중 가장 높은 윗면으로
  del: () => commit(() => {
    const id = ui.sel.id, r = proj.room, pc = selPiece();
    proj.items = proj.items.filter(i => i.id !== id); proj.openings = proj.openings.filter(o => o.id !== id); proj.blocks = proj.blocks.filter(b => b.id !== id); proj.walls = proj.walls.filter(w => w.id !== id); // 지운 안쪽 벽의 문은 sanitize가 가까운 벽으로 옮긴다
    if (pc) { r.parts = r.parts.filter(p => p !== pc); if (r.parts.length === 1) Object.assign(r, { w: r.parts[0].w, d: r.parts[0].d }); } // 하나만 남으면 그 치수가 방 치수(조각은 (0,0)으로)
  }),
  addOpen: d => commit(() => { const s = M.segs(proj.room).find(s => s.wall === 'N'), o = M.fixOpening(proj.room, { type: d.v, wall: 'N', at: s.at, pos: (s.s0 + s.s1 - 900) / 2 }, proj.walls); proj.openings.push(o); ui.sel = { type: 'open', id: o.id }; }), // 첫 위쪽 벽 가운데
  addPiece: () => commit(() => { const r = proj.room, f = r.parts[0], p = { id: M.uid(), x: f.x + f.w, z: 0, w: 2000, d: 2000 }; r.parts.push(p); ui.sel = { type: 'part', id: p.id }; }), // 첫 조각 오른쪽에 맞붙여
  addWall: () => commit(() => { const r = proj.room, w = M.fixWall(r, { dir: 'v', x: Math.round(r.w / 2), z: 0, len: r.d }); proj.walls.push(w); ui.sel = { type: 'wall', id: w.id }; }), // 가운데 세로로 끝까지
  addBlock: () => commit(() => { const b = M.fixBlock(proj.room, { x: 200, z: 200 }); proj.blocks.push(b); ui.sel = { type: 'block', id: b.id }; }), // 400 × 400 × 방 높이
  bgLoad: () => $('#img').click(),
  pickBg: d => { Object.assign(ui, { pick: { kind: d.v, pts: [] }, sel: null }); if (ui.view === 'plan') rebuild(); else { ui.view = 'plan'; setView(); } renderPanel(); },
  bgDel: () => commit(() => { delete proj.bg; }),
  // 가구 설계
  newDefUI: () => go('design', null),
  newDef: d => { commit(() => {
    const k = store.kits.find(k => k.id === d.kit); // 보관한 묶음으로 시작: 가구 전체가 그 묶음이라 묶음 표시(g)는 뺀다
    const def = k ? { id: M.uid(), name: k.name, kind: 'custom', parts: M.kitParts(k, []).map(({ g, ...p }) => p) } : d.v === 'custom' ? { id: M.uid(), name: '새 가구', kind: 'custom', parts: [M.part({ name: '판재', w: 600, d: 300, h: 18 })] } : { id: M.uid(), name: M.KINDS[d.v].label, kind: d.v, params: {} };
    proj.library.push(def); ui.defId = def.id; ui.dtab = 'edit';
  }); fit(); },
  dupDef: () => commit(() => { const d = JSON.parse(JSON.stringify(curDef())); d.id = M.uid(); d.name += ' 복사'; if (isPart()) { store.kits.push(d); ui.kitId = d.id; } else { proj.library.push(d); ui.defId = d.id; } }),
  delDef: () => { commit(() => {
    if (isPart()) { store.kits = store.kits.filter(k => k.id !== ui.kitId); ui.kitId = store.kits[0]?.id ?? null; } // 가구에 이미 넣은 것은 사본이라 남는다
    else { const id = ui.defId; proj.items = proj.items.filter(i => i.def !== id); proj.library = proj.library.filter(d => d.id !== id); ui.defId = proj.library[0]?.id ?? null; }
    ui.partIds = [];
  }); fit(); },
  // 부품 단계: 내 부품(store.kits)을 가구처럼 열어 고친다. 되돌리기 기록에는 방 대신 내 부품이 남는다(snapshot)
  newKit: () => { go('part'); commit(() => { const k = M.kitOf('새 부품', [M.part({ name: '판재', w: 600, d: 300, h: 18 })]); store.kits.push(k); ui.kitId = k.id; ui.dtab = 'edit'; }); fit(); },
  toDef: () => { // 가구에 넣기: 넣을 가구를 고른다(방·집과 달리 지금 가구가 화면에 보이지 않아서)
    const k = esc(ui.kitId);
    menu.innerHTML = `<div>${menuTitle('넣을 가구 고르기')}<div class="list">${proj.library.map(d => `<button data-a="putKit" data-id="${esc(d.id)}" data-kit="${k}"><span>${esc(d.name)}</span><small>${size(M.bounds(M.partsOf(d)))}</small></button>`).join('')}</div>
      <div class="row">${btn('＋ 이 부품으로 새 가구', 'putKit', `data-kit="${k}"`, 'pri')}</div></div>`;
    menu.showModal();
  },
  putKit: d => { go('design', d.id); if (d.id) ACT.useKit(d); else ACT.newDef(d); },
  toCustom: productionAction(d => commit(() => toCustom(d))),
  place: () => { const def = ui.defId; go('room'); addItem({ def, x: 0, z: 0, rot: 0 }); },
  pickPart: (d, e) => { // 목록에서는 묶음이어도 그 부품 하나만. Shift·여러 개 선택이면 더하거나 뺀다
    ui.partIds = !(ui.multi || e?.shiftKey || e?.ctrlKey || e?.metaKey) ? [d.id] : ui.partIds.includes(d.id) ? ui.partIds.filter(i => i !== d.id) : [...ui.partIds, d.id];
    rebuild(); renderPanel();
  },
  multi: () => { ui.multi = !ui.multi; rebuild(); },
  gmode: d => { gizmo.setMode(d.v); rebuild(); },
  addPart: () => intoDef(parts => [M.part({ name: '판재', w: 600, d: 300, h: 18, y: parts.length ? M.bounds(parts).y1 : 0 })]),
  dupPart: () => commit(() => { const gs = {}, ps = selParts().map(p => M.part({ ...p, id: M.uid(), x: p.x + 50, g: p.g && (gs[p.g] ||= M.uid()) })); curDef().parts.push(...ps); ui.partIds = ps.map(p => p.id); }), // 묶음은 새 묶음으로
  turnPart: d => commit(() => { const p = selPart(), [a, b] = d.v; [p[a], p[b]] = [p[b], p[a]]; }), // 90° 회전 = 두 치수 맞바꾸기. 최소 모서리는 그대로
  delPart: () => {
    const d = curDef(), rest = d.parts.filter(p => !ui.partIds.includes(p.id));
    if (isPart() && !rest.length) return toast('부품에는 판재가 하나는 있어야 합니다. 부품을 없애려면 위의 삭제를 누르세요');
    commit(() => { d.parts = rest; ui.partIds = []; });
  },
  group: () => commit(() => { const ps = selParts(), g = ps.every(p => p.g && p.g === ps[0].g) ? undefined : M.uid(); for (const p of ps) p.g = g; }), // 이미 한 묶음이면 푼다
  // 가구 단계에서 내 부품(store.kits)에 저장: 방 밖에 있어 방의 되돌리기 기록에 들지 않는다. 가구에 넣는 것만 commit
  saveKit: productionAction(d => { // 고른 판재(없으면 가구 전체)를 이름만 물어 부품으로 저장한다
    const picked = pickedParts(), parts = picked.length ? picked : M.partsOf(d);
    menu.innerHTML = `<form>${menuTitle('내 부품에 저장')}
      <label class="fld"><span>이름</span><input name="kit" maxlength="60" required value="${esc(picked.length === 1 ? picked[0].name : d.name)}"></label>
      <p class="hint">${picked.length ? `고른 판재 ${parts.length}개` : `가구 전체(판재 ${parts.length}개)`}를 서로의 위치 그대로 부품으로 저장합니다. 부품 단계에서 고치고, 어느 가구에서든 꺼내 씁니다.</p>
      <div class="row"><button class="btn pri">저장</button><button type="button" class="btn" data-a="close">취소</button></div></form>`;
    const form = menu.querySelector('form');
    form.onsubmit = e => {
      e.preventDefault();
      const kit = M.kitOf(form.elements.kit.value.trim(), parts);
      store.kits.push(kit); menu.close(); save(); renderPanel(); toast(`내 부품에 저장했습니다: ${kit.name}`);
    };
    menu.showModal(); form.elements.kit.select();
  }),
  useKit: d => { const k = store.kits.find(k => k.id === d.kit); if (k) intoDef(parts => M.kitParts(k, parts)); },
  // 헤더 대화상자
  help: () => {
    menu.innerHTML = `<div>${menuTitle('사용 방법')}
      <h3>작업 순서</h3><p class="hint">위쪽 메뉴는 만드는 것의 이름이고 작은 것에서 큰 것 순서입니다: 부품 › 가구 › 방 › 집. 앞 단계에서 만든 것을 다음 단계에서 꺼내 씁니다. 가구에서는 내 부품을, 방에서는 내 가구를, 집에서는 내 방을 꺼내 놓습니다. 카드를 누르면 놓이고, 카드의 연필을 누르면 그것을 만든 단계로 가서 고칩니다. 어느 단계에서 시작해도 됩니다.</p>
      <h3>화면 조작</h3><p class="hint">3D에서 빈 곳을 끌면 방이 돌아갑니다. 평면에서는 끌어서 이동합니다. 두 손가락을 벌리거나 마우스 휠을 돌리면 확대·축소됩니다. 화면 맞춤으로 처음 시점에 돌아갈 수 있습니다.</p>
      <h3>부품과 가구</h3><p class="hint">부품은 판재를 조립해 만듭니다. 부품 단계에서 새로 만들거나, 가구를 만들다가 고른 판재를 '내 부품에 저장'합니다. 가구는 치수를 넣어 만들거나 판재와 내 부품을 조립합니다. 가구에 넣은 부품은 사본이라, 나중에 부품을 고쳐도 이미 넣은 것은 바뀌지 않습니다. 판재를 누르면 화살표로 옮기고 '회전'으로 돌립니다. Shift를 누른 채 누르거나 '여러 개 선택'을 켜면 여러 판재를 함께 고릅니다. 넣은 부품과 '묶기'로 묶은 판재는 화면에서 누르면 통째로, 목록에서 누르면 하나만 골라집니다.</p>
      <h3>방에 가구 놓기</h3><p class="hint">가구 카드를 누르면 빈자리에 놓입니다. 터치할 때는 먼저 가구를 선택한 뒤 끌어 주세요. 마우스로는 바로 끌 수 있습니다. 소품을 가구 위에 올리려면 겹치게 놓고 소품에서 '아래 가구 위에 올리기'를 누르세요. 내 가구는 모든 방이 함께 써서, 가구를 고치면 다른 방에 놓인 것도 바뀝니다.</p>
      <h3>집 배치도</h3><p class="hint">집과 층을 고르고 내 방에서 방을 꺼내 놓으세요. 놓인 방을 고르면 모양을 바꾸거나 방을 나누고 합칠 수 있습니다. 두 방을 따로 유지하면서 연결하려면 맞닿은 벽에서 벽 없애기를 누르세요. 새 연결문은 선택한 방에 달립니다.</p>
      <h3>키보드 단축키</h3><p class="hint">방향키로 10 mm씩, Shift와 함께 누르면 100 mm씩 이동합니다. R로 90° 회전하고, Esc로 선택을 해제합니다. Delete로 선택한 가구나 판재를 삭제합니다.</p>
      <h3>저장과 백업</h3><p class="hint">만든 것은 이 브라우저에 자동으로 저장됩니다. 다른 기기로 옮기려면 내보내기에서 전체 백업 파일을 저장하세요.</p></div>`;
    menu.showModal();
  },
  rooms: () => {
    menu.innerHTML = `<div>${menuTitle('방 목록')}<div class="list">${store.projects.map(p => `<button data-a="proj" data-id="${esc(p.id)}"${p === proj ? ' class="on"' : ''}><span>${esc(p.name)}</span><small>${p.home ? esc(M.levelName(store, p.home.level)) : fmt(p.room.w) + ' × ' + fmt(p.room.d)}</small></button>`).join('')}</div>
      <div class="row">${btn('＋ 새 방', 'newProj', '', 'pri')}${isHouse() ? '' : btn('이 방 복제', 'dupProj') + btn('이 방 삭제', 'delProj', '', 'danger')}</div></div>`;
    menu.showModal();
  },
  exports: async () => {
    try { await reconcile(); } catch { /* 저장소 접근이 막혀도 메모리의 방은 내보낸다 */ }
    const d = designDef(), issue = M.productionIssue(d);
    exportCopies = copies;
    const recovery = exportCopies.map(c => {
      const s = JSON.parse(c.raw), name = (s.projects.find(p => p.id === s.cur) || s.projects[0]).name;
      return `<div class="row">${btn('충돌 사본 저장 · ' + esc(name), 'copyFile', `data-id="${esc(c.writer)}"`)}${btn('사본 삭제', 'delCopy', `data-id="${esc(c.writer)}"`)}</div>`;
    }).join('');
    if (!d && !isHouse()) { link = undefined; M.encodeShare(proj).then(s => { link = s && `${site || location.origin + location.pathname}#room=${s}`; }); }
    menu.innerHTML = `<div>${menuTitle('내보내기 · ' + (isHouse() ? M.levelName(store) : d ? d.name : '방 전체'))}<div class="row"${isHouse() && !house ? ' hidden' : ''}>${btn(`SketchUp용 3D (${extLabel('.dae')})`, 'dae')}${btn(`3D 모델 (${extLabel('.glb')})`, 'glb')}${d ? btn('재단 목록 (.csv)', 'csv', issue ? 'disabled' : '') + btn('도면 (.svg)', 'svg') + btn(`CAD 도면 (${extLabel('.dxf')})`, 'dxf')
      : btn('평면도 (.png)', 'png') + btn(`CAD 평면도 (${extLabel('.dxf')})`, 'dxf') + (boxed ? '' : btn('평면도 인쇄·PDF', 'print')) + btn('화면 이미지 (.png)', 'shot') + (!boxed && navigator.canShare?.({ files: [new File([''], 'a.png', { type: 'image/png' })] }) ? btn('화면 이미지 공유', 'shotShare') : '')}</div>
      <p class="hint">GLB는 Blender와 웹 3D 뷰어에서, DXF는 CAD에서 엽니다. DXF를 열 때 단위를 물으면 mm를 고르세요.</p>
      ${issue ? productionWarning(issue) + '<p class="hint">가구 단계의 치수 탭에서 수정하면 재단 목록을 저장할 수 있습니다.</p>' : ''}
      ${isHouse() ? '<p class="hint">평면도와 3D는 선택한 층을 저장합니다. 전체 백업에는 모든 집과 층이 포함됩니다.</p>' : d ? '' : `${boxed ? '' : `<p class="hint">PDF는 인쇄 대화상자에서 'PDF로 저장'을 고르세요.</p>`}
      <h3>공유</h3><div class="row">${btn('공유 링크 복사', 'share', '', 'pri')}</div><p class="hint">링크에 방 내용이 그대로 들어 있습니다(서버에 올라가지 않음). ${site ? '받은 사람은 FunModel 웹사이트에서 봅니다. ' : ''}고친 뒤에는 링크를 다시 만드세요.</p>`}
      <h3>백업</h3><div class="row">${isHouse() ? '' : btn('이 방만 저장 (.json)', 'json')}${btn('가구만 저장 (.json)', 'lib')}${btn('전체 백업 (.json)', 'backup')}${btn('파일에서 불러오기', 'import')}</div>
      ${recovery && '<h3>탭 편집 복구</h3><p class="hint">충돌 사본을 파일로 저장한 뒤 새로 고침하세요. 최신 방이 열리면 파일에서 불러오기로 두 편집을 합칠 수 있습니다.</p>' + recovery}
      <p class="hint">전체 백업을 불러오면 기존 데이터를 유지하면서 집과 층, 방, 가구를 추가합니다.</p>
      <a class="hint" href="https://github.com/nangchang/FunModel/issues" target="_blank" rel="noopener">의견·오류 알리기</a></div>`;
    if (saver === null && boxed) { // 저장을 못 쓰는 사람(링크만 받은 외부인 등)에게는 저장 버튼을 보이지 않는다
      for (const a of ['dae', 'glb', 'csv', 'svg', 'dxf', 'png', 'shot', 'json', 'lib', 'backup', 'copyFile']) for (const el of menu.querySelectorAll(`[data-a=${a}]`)) el.remove();
      menu.querySelector('.head').insertAdjacentHTML('afterend', '<p class="hint">이 화면에서는 파일을 저장할 수 없습니다.</p>');
    }
    menu.showModal();
  },
  proj: d => openProject(store.projects.find(p => p.id === d.id)),
  newProj: () => {
    const p = M.newProject(`방 ${store.projects.length + 1}`, false, store.library);
    if (isHouse()) { ui.tab = 'room'; toast("방 이름과 치수를 정한 뒤 '집에 놓기'를 누르세요"); }
    store.projects.push(p); openProject(p);
  },
  dupProj: () => { const p = M.sanitize({ ...JSON.parse(JSON.stringify(proj)), home: undefined, id: M.uid(), name: proj.name + ' 복사' }); store.projects.push(p); openProject(p); },
  delProj: () => { // 바로 지우고 알림에서 되돌린다. 지운 방은 알림이 떠 있는 동안 메모리에만 있다
    const gone = proj, i = store.projects.indexOf(gone), auto = store.projects.length === 1 && M.newProject('방 1', false, store.library);
    const roomData = p => JSON.stringify({ ...p, library: undefined }), original = auto && roomData(auto);
    store.projects.splice(i, 1);
    if (auto) store.projects.push(auto);
    openProject(store.projects[0]);
    toast(`"${gone.name}" 방을 지웠습니다`, () => {
      const a = auto && store.projects.find(p => p.id === auto.id); // 방은 바뀔 때마다 새 객체(sanitize)라 id로 찾는다
      if (a && roomData(a) === original) store.projects.splice(store.projects.indexOf(a), 1);
      store.projects.splice(Math.min(i, store.projects.length), 0, gone); openProject(gone);
    });
  },
  start: () => { // 첫 화면 "이 치수로 시작": 예시 방을 빼고 그 치수의 빈 방으로(공용 가구 목록은 그대로). 값 범위는 sanitize가 맞춘다
    const v = k => { const el = $(`#start [name=${k}]`); return el.value || el.defaultValue; }, p = M.newProject('내 방', false, store.library); // 빈 칸은 보이던 기본값으로
    Object.assign(p.room, { w: v('w'), d: v('d'), h: v('h') }); store.projects = [p]; start.close(); openProject(p);
    toast('벽·문·기둥 탭에서 문과 창을 넣어 보세요');
  },
  dae: () => { const d = designDef(); download((d || house || proj).name + '.dae', M.toDAE(M.exportNodes(house || proj, d)), 'model/vnd.collada+xml'); },
  glb: () => { const d = designDef(); download((d || house || proj).name + '.glb', M.toGLB(M.exportNodes(house || proj, d)), 'model/gltf-binary'); },
  dxf: () => { const d = designDef(), plan = house || proj; download(d ? d.name + ' 도면.dxf' : plan.name + ' 평면도.dxf', d ? M.drawingDXF(d) : M.planDXF(plan), 'image/vnd.dxf'); },
  csv: productionAction(d => { const parts = M.partsOf(d); download(d.name + ' 재단목록.csv', '﻿' + M.cutCSV(M.cutList(parts).rows, M.buyList(parts, d)), 'text/csv'); }), // BOM: 엑셀 한글
  nestSvg: productionAction(d => download(d.name + ' 판재배치.svg', M.nestSVG(M.nest(M.cutList(M.partsOf(d)).rows, store.cut), store.cut), 'image/svg+xml')),
  nestDxf: productionAction(d => download(d.name + ' 판재배치.dxf', M.nestDXF(M.nest(M.cutList(M.partsOf(d)).rows, store.cut), store.cut), 'image/vnd.dxf')),
  svg: () => { const d = curDef(); download(d.name + ' 도면.svg', M.drawingSVG(d), 'image/svg+xml'); },
  png: planPNG,
  print: () => { $('#print').innerHTML = M.planSVG(house || proj); window.print(); }, // 인쇄 화면에는 #print만 보인다(style.css). 끝나면 afterprint에서 비운다
  shot: () => download((house || proj).name + ' 화면.png', shot()),
  shotShare: () => navigator.share({ files: [shot()], title: (house || proj).name }).catch(e => { if (e.name !== 'AbortError') toast('공유하지 못했습니다'); }), // 취소는 조용히
  share: () => {
    if (link === undefined) return toast('링크를 만드는 중입니다. 다시 눌러 주세요');
    if (!link) return toast('이 브라우저에서는 공유 링크를 만들 수 없습니다');
    const long = link.length > 8000 ? '. 링크가 길어 일부 메신저에서 잘릴 수 있습니다' : '', url = link, manual = () => ask('공유 링크', '자동으로 복사하지 못했습니다. 아래 링크를 복사하세요.', '닫기', url);
    if (!navigator.clipboard) return manual();
    navigator.clipboard.writeText(url).then(() => toast('링크를 복사했습니다. 받은 사람은 설치·가입 없이 봅니다' + long), manual);
  },
  // 공유받은 방(읽기 전용) 막대
  copyShared: () => { const p = viewing; endView(); if (fresh) { store.projects = []; fresh = false; } addProject(p); toast(`"${p.name}" 방을 내 방으로 복사했습니다`); }, // 저장본이 없던 사람은 예시 방 대신 받은 방만
  closeShared: () => { endView(); openProject(store.projects.find(p => p.id === store.cur) || store.projects[0]); if (fresh) { start.show(); setView(); } },
  json: () => download(proj.name + '.json', JSON.stringify({ v: M.VER, ...proj, home: undefined }, null, 1), 'application/json'),
  backup: () => download(`FunModel 전체 백업 ${new Date().toLocaleDateString('sv')}.json`, locked ? localStorage.getItem(KEY) : M.dumpStore(store), 'application/json'), // sv = 지역 날짜 YYYY-MM-DD. 저장본과 같은 내용(잠겼으면 화면의 예시가 아니라 저장본 원문)
  lib: () => download('가구 목록.json', JSON.stringify({ v: M.VER, library: proj.library }, null, 1), 'application/json'), // 방 없이 가구만
  copyFile: d => { const c = exportCopies.find(c => c.writer === d.id); if (c) download('FunModel 충돌 사본.json', c.raw, 'application/json'); },
  delCopy: async d => {
    const c = exportCopies.find(c => c.writer === d.id);
    if (!c || !await ask('사본 삭제', '파일로 저장한 충돌 사본을 이 브라우저에서 삭제할까요?', '삭제', undefined, 'danger')) return;
    if (db) await editTransaction(table => {
      const r = table.get(c.writer); r.onsuccess = () => { if (r.result?.seq === c.seq) table.delete(c.writer); };
    });
    localStorage.removeItem(pendingPrefix + c.writer + '-' + c.seq);
  },
  import: () => $('#file').click(),
};
document.addEventListener('click', e => { const el = e.target.closest('[data-a]'); if (el) ACT[el.dataset.a]?.(el.dataset, e); });
menu.addEventListener('click', e => { if (e.target === menu || e.target.closest('[data-a]')) menu.close(); }); // 바깥을 누르거나 항목을 고르면 닫힘
$('#pbody').addEventListener('input', e => { if (e.target.matches('.q')) { ui.q = e.target.value; filterQ(); } }); // 검색은 data-f·apply를 타지 않는다
start.addEventListener('close', () => { fresh = false; setView(); save(); }); // 첫 화면: 어느 쪽으로 닫든 고른 것이니 그때부터 저장한다
$('#pbody').addEventListener('change', e => {
  const el = e.target, f = el.dataset.f;
  if (!f) return;
  if (el.type === 'number' && !Number.isFinite(el.valueAsNumber)) return renderPanel(); // 빈 칸은 원래 값으로
  apply(f, el.value);
});
$('#file').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  let p = null, lib = false, all = null;
  try {
    if (f.size < 2e7) {
      const raw = JSON.parse(await f.text());
      if (raw.v > M.VER) return toast('더 새 버전에서 만든 파일입니다');
      if (Array.isArray(raw.projects)) all = M.readStore(raw); // 전체 백업
      else { lib = !raw.room && Array.isArray(raw.library); p = M.sanitize(lib ? { room: {}, library: raw.library } : raw); }
    }
  } catch { /* 아래에서 알림 */ }
  if (all) { // 지우지 않고 더한다. 되돌리기 기록은 비운다(지난 기록으로 돌아가면 새로 합친 가구가 공용 목록에서 빠진다)
    const count = () => store.houses.reduce((n, h) => n + h.floors.length, 0);
    const before = store.openWalls?.length || 0, homes = store.houses.length, levels = count(), kits = store.kits.length;
    const n = M.mergeStore(store, all), opened = (store.openWalls?.length || 0) - before;
    if (isHouse()) {
      if (store.houses.length > homes) store.houseId = store.houses.find(h => h.id === all.houseId)?.id || store.houses[homes].id;
      hist.undo = []; hist.redo = []; setLevelRoom(); refresh(); fit();
    } else openProject(proj);
    const added = [store.houses.length > homes && `집 ${store.houses.length - homes}개`, count() > levels && `층 ${count() - levels}개`, n && `방 ${n}개`, store.kits.length > kits && `부품 ${store.kits.length - kits}개`, opened && `개방한 구간 ${opened}곳`].filter(Boolean);
    return toast(added.length ? added.join(' · ') + (opened ? '을' : '를') + ' 불러왔습니다' : '새로 더할 방이 없습니다');
  }
  if (!p) return toast('읽을 수 없는 파일입니다');
  if (lib) { // 가구만 든 파일: 방은 만들지 않고 공용 목록에 없는 가구만 더한다(되돌리기 가능)
    if (isHouse() || isPart()) go('design');
    const n = proj.library.length;
    commit(() => M.adopt(proj.library, p));
    return toast(proj.library.length > n ? `가구 ${proj.library.length - n}개를 불러왔습니다` : '새로 더할 가구가 없습니다');
  }
  addProject(p); toast(`"${p.name}" 방을 불러왔습니다`);
});
$('#img').addEventListener('change', e => { // 평면도 그림 → 긴 변 1600px 이하 JPEG(투명은 흰 바탕). 그래도 크면 더 줄인다
  const f = e.target.files[0], img = new Image();
  e.target.value = '';
  if (!f || viewing) return;
  img.onerror = () => { URL.revokeObjectURL(img.src); toast('읽을 수 없는 그림입니다'); };
  img.onload = () => {
    URL.revokeObjectURL(img.src);
    const W = img.naturalWidth, H = img.naturalHeight;
    if (!W || !H) return toast('읽을 수 없는 그림입니다');
    const shrink = px => { const k = Math.min(1, px / Math.max(W, H)), cv = document.createElement('canvas'), c = cv.getContext('2d'); cv.width = Math.max(1, Math.round(W * k)); cv.height = Math.max(1, Math.round(H * k)); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); c.drawImage(img, 0, 0, cv.width, cv.height); return cv.toDataURL('image/jpeg', .8); };
    let px = 1600, src = shrink(px);
    while (src.length > M.BGMAX && (px = Math.round(px * .7)) >= 400) src = shrink(px);
    if (src.length > M.BGMAX) return toast('그림이 너무 큽니다');
    commit(() => { proj.bg = { src, ar: H / W, x: 0, z: 0, w: proj.room.w, op: .6 }; });
  };
  img.src = URL.createObjectURL(f);
});
addEventListener('keydown', e => {
  if (menu.open || viewing) return;
  if (start.open) { if (e.key === 'Escape') start.close(); return; }
  if (e.target.matches('input,select,textarea')) return;
  const k = e.key.toLowerCase(), it = selItem();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); return e.shiftKey ? ACT.redo() : ACT.undo(); }
  if (k === 'escape') return ACT.desel();
  if (k === 'delete' || k === 'backspace') return ui.sel ? ACT.del() : selParts().length && ACT.delPart();
  if (!it) return;
  if (k === 'r') ACT.rot({ v: e.shiftKey ? -90 : 90 });
  const step = e.shiftKey ? 100 : 10, move = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] }[k];
  if (move) { e.preventDefault(); commit(() => { it.x += move[0]; it.z += move[1]; }); }
});

addEventListener('afterprint', () => { $('#print').innerHTML = ''; });
addEventListener('hashchange', () => { if (!boxed) location.reload(); }); // 열린 채로 주소창에 공유 링크를 붙여 넣었을 때
if (viewing) { document.body.classList.add('viewing'); $('#shared span').textContent = `공유받은 방 "${viewing.name}" · 읽기 전용`; } // 패널을 숨긴 뒤에 화면을 맞춘다(setView → fit)
if (fresh && !viewing) start.show(); // 예시의 시점과 보기만 조작할 수 있다
setView(); renderPanel();
if (shareHash && !viewing) toast(shared?.newer ? '더 새 버전에서 만든 링크입니다. 새로 고침해 보세요' : '읽을 수 없는 공유 링크입니다');
if (!fresh && !viewing && !locked && copies.length) toast('저장되지 않은 탭 편집본이 있습니다. 내보내기에서 확인하세요');
window.app = { M, ui, store, get proj() { return proj; }, get camera() { return camera; } }; // 콘솔 디버깅용
