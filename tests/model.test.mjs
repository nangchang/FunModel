import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as M from '../src/model.js';
import { CATALOG, CATS } from '../src/catalog.js';

const example = () => M.newProject('예시', true);
const defNamed = (p, name) => p.library.find(d => d.name === name);
const itemOf = (p, name) => p.items.find(i => i.def === defNamed(p, name).id);

test('예시 방은 간섭이 없다 — 책상 밑으로 들어간 의자 포함', () => {
  const p = example(), chair = M.shape(p, itemOf(p, '의자')), desk = M.shape(p, itemOf(p, '책상'));
  assert.ok(M.overlap(chair.poly, desk.poly), '발자국은 겹쳐 있어야 높이 판정을 시험하는 것');
  assert.deepEqual([...M.conflicts(p).items], []);
});

test('겹침, 벽 밖, 문 막음을 구분한다', () => {
  const p = example(), chair = itemOf(p, '의자'), why = () => M.conflicts(p).items.get(chair.id);
  chair.z = 3250; assert.equal(why(), '겹침');                 // 등받이가 책상 상판과 부딪힌다
  chair.x = 100; chair.z = 1000; assert.equal(why(), '벽 밖');
  chair.x = 1400; chair.z = 3300; assert.equal(why(), '문 막음');
  assert.equal(M.conflicts(p).doors.size, 1);
  p.openings[0].swing = 'out'; chair.z = 3000; assert.equal(why(), undefined); // 바깥 열림은 문 앞 100mm만 본다
  const rug = itemOf(p, '러그'); rug.x = 1500; rug.z = 1050; assert.equal(M.conflicts(p).items.has(rug.id), false); // 러그는 침대 밑에 깔려도 된다
});

test('빈자리 찾기: 오른쪽·아래쪽 벽에 딱 맞는 끝 좌표도 검사한다', () => {
  for (const [w, d, bw, bd, rot, blocks, expected] of [
    [3050, 2000, 1525, 2000, 0, [{ x: 0, z: 0, w: 1525, d: 2000 }], [2287.5, 1000]],
    [2000, 3050, 1525, 2000, 270, [{ x: 0, z: 0, w: 2000, d: 1525 }], [1000, 2287.5]],
    [3050, 3250, 1525, 1625, 0, [{ x: 0, z: 0, w: 1525, d: 3250 }, { x: 1525, z: 0, w: 1525, d: 1625 }], [2287.5, 2437.5]],
  ]) {
    const p = M.sanitize({ room: { w, d }, library: [{ id: 'bed', kind: 'custom', parts: [{ w: bw, d: bd, h: 450 }] }], blocks });
    const it = { id: 'new', def: 'bed', x: 0, z: 0, rot };
    const [x, z] = M.freeSpot(p, it);
    assert.ok(Math.abs(x - expected[0]) < 1e-9 && Math.abs(z - expected[1]) < 1e-9, `잘못된 위치: ${x}, ${z}`);
    assert.equal(M.checker(p)({ ...it, x, z }).why, null);
    p.blocks.push({ x: 0, z: 0, w, d, h: p.room.h });
    assert.equal(M.freeSpot(p, it), undefined);
  }
});

test('빈자리 찾기: 격자에서 못 찾으면 방 가운데에 딱 맞는 자리도 확인한다', () => {
  const p = M.sanitize({ room: { w: 2050, d: 2000 },
    library: [{ id: 'bed', kind: 'custom', parts: [{ w: 1000, d: 2000, h: 450 }] }],
    blocks: [{ x: 0, z: 0, w: 525, d: 2000 }, { x: 1525, z: 0, w: 525, d: 2000 }] });
  const it = { id: 'new', def: 'bed', x: 0, z: 0, rot: 0 };
  assert.equal(M.checker(p)({ ...it, x: 1025, z: 1000 }).why, null);
  assert.deepEqual(M.freeSpot(p, it), [1025, 1000]);
  p.blocks = [];
  assert.deepEqual(M.freeSpot(p, it), [1000, 1000]); // 빈 격자 자리가 있으면 먼저 쓴다
});

test('끌기 위치: 자석 범위 안에서는 벽·기둥에 붙이고 밖에서는 격자에 맞춘다', () => {
  const p = M.sanitize({ room: { w: 3050, d: 2000, snap: 50 },
    library: [{ id: 'bed', kind: 'custom', parts: [{ w: 500, d: 400, h: 450 }] }],
    items: [{ id: 'bed1', def: 'bed', x: 1750, z: 1400, rot: 0 }],
    blocks: [{ x: 1000, z: 900, w: 310, d: 300 }] });
  const [it] = p.items;
  assert.deepEqual(M.place(p, it, 2775, 1780), [2800, 1800]);
  assert.deepEqual(M.place(p, it, 1530, 698), [1560, 700]);
  assert.deepEqual(M.place(p, it, 1717, 1455), [1700, 1450]);
});

test('생성기: 모든 종류가 유한한 치수의 부품을 만들고 요청한 가로·높이를 지킨다', () => {
  for (const kind of Object.keys(M.KINDS)) {
    const d = { kind, params: {} }, p = M.paramsOf(d), parts = M.partsOf(d), b = M.bounds(parts);
    assert.ok(parts.length > 0, kind);
    for (const q of parts) for (const k of ['w', 'd', 'h', 'x', 'y', 'z']) assert.ok(Number.isInteger(q[k]) && (q[k] >= (k < 'x' ? 1 : 0)), `${kind} ${q.name}.${k}=${q[k]}`);
    assert.equal(b.W, p.W, kind + ' W');
    if (p.H) assert.equal(b.H, p.H, kind + ' H');
  }
  const extreme = M.partsOf({ kind: 'cabinet', params: { W: 100, H: 100, T: 50, shelves: 30, doors: 8, plinth: 9999 } });
  assert.ok(extreme.every(q => q.w >= 1 && q.h >= 1 && q.y >= 0));
});

test('서랍장 재단 목록에 서랍 몸통이 들어가고 손잡이는 빠진다', () => {
  const { rows, area } = M.cutList(M.partsOf({ kind: 'drawers', params: {} })), get = n => rows.find(r => r.name === n);
  assert.equal(get('서랍 옆판').n, 8);
  assert.equal(get('서랍 앞뒤판').n, 8);
  assert.equal(get('서랍 바닥판').n, 4);
  assert.equal(get('서랍 앞판').n, 4);
  assert.ok(!rows.some(r => r.name.includes('손잡이')));
  assert.ok(area > 2 && area < 6, String(area));
  assert.match(M.cutCSV(rows), /^부품,길이/);
});

test('서랍 몸통이 빠지는 치수에서 제작을 보류하고 실제로 적용할 수 있는 치수를 안내한다', () => {
  const def = params => ({ kind: 'drawers', params });
  const issue = params => M.productionIssue(def(params));
  const bottoms = params => M.partsOf(def(params)).filter(p => p.name.startsWith('서랍 바닥판')).length;
  for (const H of [350, 355]) {
    const params = { H, rows: 4 };
    assert.equal(bottoms(params), 0);
    assert.match(issue(params), /356\s*mm/);
    assert.match(issue(params), /3단/);
  }
  for (const params of [{ H: 356, rows: 4 }, { H: 350, rows: 3 }]) {
    assert.equal(issue(params), '');
    assert.equal(bottoms(params), params.rows);
  }
  assert.match(issue({ W: 122 }), /123\s*mm/);
  assert.equal(issue({ W: 123 }), '');
  const short = { W: 150, H: 100, T: 50, rows: 4 };
  assert.match(issue(short), /356\s*mm/);
  assert.match(issue(short), /187\s*mm/, '높이가 올라가면 판재 두께 상한도 바뀐다');
  assert.equal(bottoms({ ...short, H: 356, W: 187 }), 4);
  assert.match(issue({ H: 350, plinth: 1000 }), /1296\s*mm/);
  assert.equal(bottoms({ H: 1296, plinth: 1000 }), 4);
  assert.match(issue({ H: 350, plinth: 20000 }), /걸레받이를 54mm 이하/);
  assert.doesNotMatch(issue({ H: 350, plinth: 20000 }), /20296/);
  assert.equal(bottoms({ H: 350, plinth: 54 }), 4);
  assert.match(issue({ H: 100, plinth: 20000 }), /걸레받이를 0mm로 낮추고 높이를 296mm/);
  assert.equal(bottoms({ H: 296, plinth: 0 }), 4);
  const saved = M.readStore({ projects: [{ room: {}, library: [def({ H: 350, rows: 4 })] }] }).library[0];
  assert.deepEqual([saved.params.H, saved.params.rows], [350, 4]);
  assert.equal(M.productionIssue(saved), issue({ H: 350, rows: 4 }));
  assert.equal(M.productionIssue({ kind: 'custom', parts: [] }), '');
});

test('문·창문: 벽을 개구부 둘레로 나누고 범위를 벗어난 값은 고친다', () => {
  const p = example(), boxes = M.wallBoxes(p.room, p.openings);
  assert.equal(boxes.filter(b => b.kind === 'top').length, 2);
  assert.equal(boxes.filter(b => b.kind === 'glass').length, 1);
  const vol = boxes.filter(b => b.wall === 'S' && b.kind !== 'glass').reduce((s, b) => s + b.w * b.h * b.d, 0);
  assert.equal(vol, (p.room.w + 2 * M.WT) * p.room.h * M.WT - 900 * 2100 * M.WT, '아래 벽 부피 = 전체 − 문 구멍');
  const o = M.fixOpening(p.room, { type: 'window', wall: 'X', pos: 99999, w: 99999, h: 99999, sill: 500 });
  assert.deepEqual([o.wall, o.pos, o.w, o.h, o.sill], ['S', 0, 4200, 2400, 0]);
});

test('sanitize: 망가진 입력을 거르고 정상 입력은 그대로 둔다', () => {
  assert.equal(M.sanitize(null), null);
  assert.equal(M.sanitize({ items: [] }), null);
  const p = example();
  assert.deepEqual(M.sanitize(JSON.parse(JSON.stringify(p))), p);
  const bad = M.sanitize({ room: { w: 'x', wall: 'red"onload=' }, library: [{ kind: 'constructor' }, { id: 7, kind: 'box', params: { W: -5, C: '<b>' } }, null], items: [{ def: 7, rot: 450 }, { def: 'nope' }] });
  assert.equal(bad.room.w, 4000);
  assert.equal(bad.room.wall, '#f2f0eb');
  assert.equal(bad.library.length, 1);
  assert.equal(bad.library[0].params.W, 100);
  assert.match(bad.library[0].params.C, /^#[0-9a-f]{6}$/);
  assert.deepEqual(bad.items.map(i => [i.def, i.rot]), [['7', 90]]);
});

test('adopt: 방에 딸려 온 가구 목록을 공용 목록에 합친다', () => {
  const lib = [], a = M.adopt(lib, example()), b = M.adopt(lib, example());
  assert.equal(lib.length, 11, '내용이 같은 기본 가구는 하나로');
  assert.equal(b.library, lib);
  assert.equal(itemOf(b, '의자').def, defNamed(a, '의자').id);
  assert.deepEqual([...M.conflicts(b).items], []);
  const c = example(), bed = defNamed(c, '퀸 침대'), placed = itemOf(c, '퀸 침대'), old = defNamed(a, '퀸 침대').id; // id는 같은데 내용이 다르면 새 id로 들어가고, 놓인 가구도 따라간다
  placed.def = bed.id = old; bed.params = { ...bed.params, W: 1100 };
  M.adopt(lib, c);
  assert.equal(lib.length, 12);
  assert.equal(M.paramsOf(M.defOf(c, placed)).W, 1100);
  assert.notEqual(placed.def, old);
  assert.equal(M.newProject('빈 방', false, lib).library.length, 12);
});

test('가구만 내보낸 파일: 방 없이 읽어 목록에 없는 가구만 더한다', () => {
  const lib = M.adopt([], example()).library, read = l => M.sanitize({ room: {}, library: JSON.parse(JSON.stringify({ library: l })).library }); // 앱의 내보내기·불러오기와 같은 경로
  M.adopt(lib, read(lib));
  assert.equal(lib.length, 11, '같은 파일을 다시 불러오면 늘지 않는다');
  const other = M.adopt([], example()).library;
  other[0].name = '싱글 침대';
  M.adopt(lib, read(other));
  assert.deepEqual([lib.length, lib[11].name], [12, '싱글 침대']);
});

test('저장본 읽기: 버전 확인, v1, 방이 없으면 실패', () => {
  const p = example(), v1 = JSON.parse(JSON.stringify({ cur: p.id, projects: [p] })); // v 없음, 방마다 library
  assert.deepEqual(M.readStore({ v: M.VER + 1, projects: [] }), { newer: true }, '더 새 버전');
  const r = M.readStore(v1);
  assert.deepEqual([r.cur, r.projects.length, r.library.length, r.projects[0].library === r.library], [p.id, 1, 11, true]);
  assert.equal(M.readStore({ ...JSON.parse(M.dumpStore(r)), v: 2 }).projects.length, 1, 'v 2');
  assert.deepEqual(M.readStore({ ...JSON.parse(M.dumpStore(r)), v: 4 }), r, '기성품 추가 전 저장본');
  for (const bad of [null, 'x', {}, { v: 2, projects: [] }, { v: 2, projects: [null, { name: '방 없음' }] }]) assert.equal(M.readStore(bad), null, JSON.stringify(bad));
});

test('전체 백업: 직렬화→읽기 왕복, 두 번 합쳐도 그대로, id만 겹치면 새 id', () => {
  const a = example(), b = M.newProject('빈 방', false, a.library), s = { cur: b.id, library: a.library, projects: [a, b], cut: M.cutOpts() };
  const read = () => M.readStore(JSON.parse(M.dumpStore(s)));
  assert.ok(!JSON.parse(M.dumpStore(s)).projects.some(p => 'library' in p), '방마다 library를 쓰지 않는다');
  const r = read();
  assert.deepEqual(r, { ...s, projects: s.projects.map(p => ({ ...p, library: r.library })) });
  assert.equal(M.mergeStore(s, read()), 0, '같은 백업은 더할 방이 없다');
  assert.deepEqual([s.projects.length, s.library.length], [2, 11]);
  const other = () => { const o = read(); o.projects[0].name = '다른 침실'; return o; }; // id는 a와 같고 내용이 다르다
  assert.equal(M.mergeStore(s, other()), 1);
  const added = s.projects[2];
  assert.notEqual(added.id, a.id);
  assert.deepEqual([added.name, added.library === s.library, s.library.length, added.items.every(i => M.defOf(added, i))], ['다른 침실', true, 11, true]);
  assert.equal(M.mergeStore(s, other()), 0, '새 id로 더한 방도 다시 더하지 않는다');
});

test('부품 보관함: 고른 부품을 묶음으로 저장해 다른 가구에 넣고, 백업으로 오간다', () => {
  const parts = [M.part({ name: '옆판', x: 300, y: 100, z: 50, w: 18, d: 400, h: 600 }), M.part({ name: '손잡이', x: 500, y: 400, z: 450, w: 100, d: 20, h: 20, hw: true, role: 'drawer' })];
  const kit = M.kitOf('서랍', parts);
  assert.deepEqual(kit.parts.map(p => [p.x, p.y, p.z]), [[0, 0, 0], [200, 300, 400]], '상대 위치만 남는다');
  assert.deepEqual([kit.name, kit.parts[1].hw, kit.parts[1].role, kit.parts[0].id !== parts[0].id], ['서랍', true, 'drawer', true], '구매품·역할 표시는 남고 id는 새로');
  const added = M.kitParts(kit, [M.part({ w: 600, d: 300, h: 18, y: 700 })]);
  assert.deepEqual(added.map(p => [p.x, p.y, p.z]), [[0, 718, 0], [200, 1018, 400]], '있는 부품 위에 올린다');
  assert.deepEqual(M.kitParts(kit, []).map(p => p.y), [0, 300], '빈 가구에는 바닥부터');
  assert.ok(added.every((p, i) => p.id !== kit.parts[i].id), '넣을 때마다 새 id');
  // 묶음 표시 g: 넣은 부품끼리 같은 값이라 화면에서 통째로 골라진다. 보관함에는 남기지 않는다
  assert.ok(added[0].g && added[0].g === added[1].g && M.kitParts(kit, [])[0].g !== added[0].g, '넣을 때마다 새 묶음');
  assert.equal('g' in M.kitParts(M.kitOf('하나', parts.slice(0, 1)), [])[0], false, '부품 하나짜리는 묶지 않는다');
  assert.ok(M.kitOf('다시', added).parts.every(p => !('g' in p)), '보관할 때는 묶음 표시를 뺀다');
  assert.deepEqual([M.part({ g: 'a' }).g, 'g' in M.part({ g: 3 }), 'g' in M.part({ g: '' })], ['a', false, false], 'g는 빈 값이 아닌 문자열만');
  const grouped = M.sanitize({ room: {}, library: [{ id: 'd', kind: 'custom', parts: added }], items: [] }).library[0].parts;
  assert.deepEqual(grouped.map(p => p.g), added.map(p => p.g), 'sanitize를 거쳐도 묶음이 남는다');
  const turned = M.kitOf('돌린 것', [M.part({ y: 100, w: 18, d: 18, h: 600, rx: 90 }), M.part({ y: 150, h: 20 })]); // 눕힌 부품은 감싸는 상자의 바닥(391)이 y(100)보다 높다
  assert.deepEqual(turned.parts.map(p => p.y), [0, 50], '돌린 부품이 있어도 서로의 높이 차는 그대로');
  assert.deepEqual(M.kitParts(turned, [M.part({ h: 18 })]).map(p => p.y), [0, 50], '묶음의 바닥이 이미 위에 있으면 내리지 않는다');
  // 저장본 왕복·검증·합치기
  const a = example(), s = { cur: a.id, library: a.library, projects: [a], cut: M.cutOpts(), kits: [kit] }, read = () => M.readStore(JSON.parse(M.dumpStore(s)));
  assert.deepEqual(read().kits, [kit]);
  assert.equal('kits' in M.readStore({ v: 7, projects: [example()] }), false, '예전 저장본에는 키가 없다');
  assert.deepEqual(M.kitList([null, { name: '빈 묶음', parts: [] }, { parts: [{ w: 1e9 }, 'x'] }]).map(k => [k.name, k.parts.length, k.parts[0].w]), [['부품', 1, 20000]]);
  assert.deepEqual([kit.kind, M.partsOf(kit) === kit.parts, M.kitList([{ id: 'k', name: '예전', parts: [{}] }])[0].kind], ['custom', true, 'custom'], '묶음은 직접 만든 가구와 같은 모양이라 가구처럼 열어 고친다(kind 없는 예전 저장본도)');
  M.mergeStore(s, read());
  assert.equal(s.kits.length, 1, '같은 묶음은 다시 더하지 않는다');
  const other = read(); other.kits[0].name = '다른 서랍';
  M.mergeStore(s, other);
  assert.deepEqual([s.kits.length, s.kits[1].name, s.kits[1].id !== kit.id], [2, '다른 서랍', true], 'id만 겹치고 내용이 다르면 새 id');
  const bare = { library: [], projects: [], cut: M.cutOpts() };
  M.mergeStore(bare, read());
  assert.equal(bare.kits.length, 2, '묶음이 없던 저장본에도 더한다');
});

test('부품 회전: 감싸는 상자, 가구 치수, DAE 꼭짓점·면 방향', () => {
  const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6, `${a} ≠ ${b}`));
  const board = { name: '판', w: 100, d: 20, h: 10, x: 0, y: 0, z: 0, color: '#ffffff' };
  near(M.ext(board).e, [50, 5, 10]);
  near(M.ext({ ...board, ry: 90 }).e, [10, 5, 50]);   // 수평으로 돌리면 가로·깊이가 바뀐다
  near(M.ext({ ...board, rz: 90 }).e, [5, 50, 10]);   // 세우면 가로가 높이가 된다
  near(M.ext({ ...board, rx: 30 }).c, [50, 5, 10]);   // 중심은 그대로
  const b = M.bounds([{ ...board, rz: 90 }]);
  near([b.W, b.H, b.D, b.y0], [10, 55, 20, -45]);
  assert.deepEqual([M.part({ rx: 999, ry: 'x' }).rx, M.part({}).ry, M.part({ rz: -30.4 }).rz], [180, 0, -30]);
  // 임의 각도로 돌린 상자의 DAE: 모든 삼각형이 바깥을 향하고 적힌 법선과 맞아야 한다
  const p = { ...board, x: 30, y: 40, z: 50, rx: 20, ry: 35, rz: -50 }, dae = M.toDAE([{ name: 'a', x: 0, z: 0, rot: 0, boxes: [p] }]);
  const nums = re => dae.match(re)[1].split(' ').map(Number), V = nums(/count="24">([^<]+)</), N = nums(/count="18">([^<]+)</), idx = nums(/<p>([^<]+)</);
  const at = (A, i) => A.slice(i * 3, i * 3 + 3), sub = (a, c) => a.map((v, i) => v - c[i]), dot = (a, c) => a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
  const cross = (a, c) => [a[1] * c[2] - a[2] * c[1], a[2] * c[0] - a[0] * c[2], a[0] * c[1] - a[1] * c[0]], center = [80, -60, 45]; // (cx, −cz, cy)
  for (let t = 0; t < 12; t++) {
    const [a, , c2, , c3] = idx.slice(t * 6, t * 6 + 5), n = at(N, idx[t * 6 + 1]), A = at(V, a), B = at(V, c2), C = at(V, c3), face = cross(sub(B, A), sub(C, A));
    assert.ok(dot(face, n) > 0 && dot(n, sub(A.map((v, i) => (v + B[i] + C[i]) / 3), center)) > 0, `삼각형 ${t}`);
  }
  const e = M.ext(p).e; // DAE 꼭짓점 범위 = 감싸는 상자 (Z_UP: X=x, Y=−z, Z=y)
  [[0, 0], [1, 2], [2, 1]].forEach(([k, i]) => near([Math.max(...V.filter((_, j) => j % 3 === k)) - center[k]], [e[i]].map(v => +v.toFixed(3) || v)));
});

test('돌린 부품의 간섭은 감싸는 상자가 아니라 실제 모양으로 본다', () => {
  const board = (o) => ({ id: 'a', name: 'A', kind: 'custom', parts: [{ name: '판', x: 0, y: 0, z: 0, color: '#ffffff', ...o }] });
  const scene = (o, bx, bz, by = 0) => M.sanitize({ room: { w: 4000, d: 4000, h: 2400 },
    library: [board(o), { id: 'b', name: 'B', kind: 'custom', parts: [{ name: '상자', w: 200, d: 200, h: 100, x: 0, y: by, z: 0 }] }],
    items: [{ id: 'A', def: 'a', x: 2000, z: 2000, rot: 0 }, { id: 'B', def: 'b', x: bx, z: bz, rot: 0 }] });
  const hits = p => M.conflicts(p).items.has('B'), boxes = p => { const [a, b] = p.items.map(i => M.shape(p, i)); return M.overlap(a.poly, b.poly); };
  // 수평으로 45° 돌린 긴 판(대각 방향 (1,−1)): 감싸는 사각형의 빈 모서리에 둔 상자는 안 닿는다
  const diag = { w: 1000, d: 20, h: 100, ry: 45 };
  let p = scene(diag, 2250, 2250); assert.ok(boxes(p), '감싸는 사각형끼리는 겹쳐 있어야 의미 있는 시험'); assert.equal(hits(p), false);
  assert.equal(hits(scene(diag, 2200, 1800)), true, '대각선 위에 두면 닿는다');
  // 판 법선 (1,1)/√2 방향으로: 상자 반폭 141.4 + 판 반두께 10 = 151.4. 중심 거리 = (Δx+Δz)/√2
  assert.equal(hits(scene(diag, 2113, 2113)), false, '중심 거리 159.8 → 8mm 떨어짐');
  assert.equal(hits(scene(diag, 2103, 2103)), true, '중심 거리 145.7 → 6mm 파고듦');
  // 뒤로 30° 기운 판: 위는 뒤(−z)로, 아래는 앞(+z)으로 나온다. 뒤쪽 아래 빈 곳의 상자는 안 닿고, 앞쪽 아래는 닿는다
  const lean = { w: 400, d: 20, h: 800, rx: -30 };
  p = scene(lean, 2000, 1850); assert.ok(boxes(p)); assert.equal(hits(p), false);
  assert.equal(hits(scene(lean, 2000, 2150)), true);
  assert.equal(hits(scene(lean, 2000, 1850, 600)), true, '같은 자리라도 높이 600에서는 기운 윗부분에 닿는다');
  // 가구 전체를 돌려도 같은 결과여야 한다
  p = scene(diag, 2250, 2250); p.items[0].rot = 90; assert.equal(hits(p), true, '90° 돌리면 대각선이 (1,1) 방향이 되어 닿는다');
  // 벽 밖 판정도 실제 범위로: 판(ry 45)을 가구째 45° 더 돌리면 z축 방향 판(x ±10, z ±500)이 된다. 감싸는 사각형은 ±510까지 뻗는다
  const wall = x => { const q = scene(diag, 3000, 3000); q.items[0] = { ...q.items[0], x, z: 2000, rot: 45 }; const s = M.shape(q, q.items[0]); return [M.conflicts(q).items.get('A'), Math.round(s.minx), Math.round(s.maxx), Math.round(s.minz), Math.round(Math.min(...s.poly.map(v => v[0])))]; };
  assert.deepEqual(wall(100), [undefined, 90, 110, 1500, -410], '사각형은 벽을 410mm 넘지만 판은 방 안');
  assert.equal(wall(5)[0], '벽 밖');
  assert.equal(wall(3995)[0], '벽 밖');
  assert.equal(M.shape(M.sanitize({ room: {}, library: [{ id: 'e', kind: 'custom', parts: [] }], items: [{ def: 'e', x: 500, z: 500 }] }), { def: 'e', x: 500, z: 500, rot: 0 }).minx, 450, '부품이 없는 가구는 기본 상자');
  // 문 열림 영역은 부품의 바닥 그림자와 견준다: 아래쪽 벽 문(1000~1900, 경첩 x=1000)의 부채꼴 안과, 원호 바깥 모서리
  const door = (bx, bz) => { const q = scene(diag, bx, bz); q.items.shift(); q.openings = [M.fixOpening(q.room, { type: 'door', wall: 'S', pos: 1000, w: 900 })]; return M.conflicts(q).doors.size; };
  assert.equal(door(1450, 3500), 1);
  assert.equal(door(1900, 2700), 0);
});

test('DAE: 태그 짝이 맞고, 묶음·상자 수와 좌표 변환이 맞다', () => {
  const p = example(), nodes = M.exportNodes(p), dae = M.toDAE(nodes), stack = [];
  for (const [, close, tag, self] of dae.matchAll(/<(\/?)([A-Za-z_]+)[^>]*?(\/?)>/g)) {
    if (self) continue;
    if (close) assert.equal(stack.pop(), tag); else stack.push(tag);
  }
  assert.deepEqual(stack, []);
  const boxes = nodes.reduce((s, n) => s + n.boxes.length, 0);
  assert.equal(nodes.length, 1 + p.items.length);
  assert.equal(dae.match(/<geometry /g).length, boxes);
  assert.equal(dae.match(/<instance_geometry /g).length, boxes);
  assert.match(dae, /<up_axis>Z_UP<\/up_axis>/);
  assert.match(dae, /name="옷장"><matrix>0 1 0 3880 -1 0 0 -700 0 0 1 0 0 0 0 1</, '−90° 회전, (x,−z) 이동');
  // 상자 하나: 로컬 (x 0..10, y 0..30, z 0..20) → Z_UP (X 0..10, Y −20..0, Z 0..30)
  const one = M.toDAE([{ name: 'a', x: 0, z: 0, rot: 0, boxes: [{ name: 'b', x: 0, y: 0, z: 0, w: 10, d: 20, h: 30, color: '#ffffff' }] }]);
  assert.match(one, /count="24">0 -20 0 10 -20 0 0 0 0 10 0 0 0 -20 30 10 -20 30 0 0 30 10 0 30</);
});

test('구매 목록: 손잡이·매트리스, 경첩(문 높이 기준), 서랍 레일', () => {
  const buy = params => M.buyList(M.partsOf({ kind: params.kind, params })), get = (list, n) => list.find(r => r.name === n);
  const dr = buy({ kind: 'drawers' });
  assert.deepEqual([get(dr, '서랍 레일(쌍)').n, get(dr, '서랍 레일(쌍)').spec, get(dr, '손잡이').n], [4, '400mm', 4]);
  assert.equal(get(buy({ kind: 'cabinet', W: 1200, D: 600, H: 2200, doors: 2 }), '경첩').n, 10);
  assert.equal(get(buy({ kind: 'cabinet' }), '경첩'), undefined, '문이 없으면 경첩 줄도 없다');
  assert.equal(get(buy({ kind: 'bed' }), '매트리스').n, 1);
  assert.deepEqual([M.part({ role: 'x' }).role, M.part({ role: 'doorL' }).role], [undefined, 'doorL']);
  const doors = M.partsOf({ kind: 'cabinet', params: { doors: 3 } }).filter(p => p.role);
  assert.deepEqual(doors.map(p => p.role), ['doorL', 'doorR', 'doorL']);
  assert.match(M.cutCSV([], dr), /\r\n\r\n구매품,규격,수량\r\n"손잡이"/);
});

test('판재 배치: 띠 채우기, 톱날 간격, 원판보다 큰 조각, 묶음', () => {
  const o = M.cutOpts({ L: 1220, W: 2440, kerf: 3 }), row = (L, W, n, T = 18, color = '#d8b98b', name = '판') => ({ name, L, W, T, n, color });
  assert.deepEqual(o, { L: 2440, W: 1220, kerf: 3 }, '폭이 길이보다 크면 맞바꾼다');
  assert.deepEqual(M.cutOpts({ L: 'x', kerf: 99 }), { L: 2440, W: 1220, kerf: 10 });
  assert.equal(M.nest([row(1200, 600, 4)], o)[0].sheets.length, 1);
  assert.equal(M.nest([row(1200, 600, 5)], o)[0].sheets.length, 2);
  // 실제 가구: 모든 조각이 한 번씩, 원판 안에, 서로 톱날 두께 이상 떨어져 놓인다
  const { rows } = M.cutList(M.partsOf({ kind: 'drawers', params: {} })), groups = M.nest(rows, o);
  assert.equal(groups.reduce((s, g) => s + g.over.length + g.sheets.flat().length, 0), rows.reduce((s, r) => s + r.n, 0));
  for (const g of groups) for (const sheet of g.sheets) sheet.forEach((a, i) => {
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.l <= o.L && a.y + a.w <= o.W, '원판 안');
    for (const b of sheet.slice(i + 1)) assert.ok(a.x + a.l + o.kerf <= b.x || b.x + b.l + o.kerf <= a.x || a.y + a.w + o.kerf <= b.y || b.y + b.w + o.kerf <= a.y, '톱날 간격');
  });
  const mixed = M.nest([row(3000, 500, 2), row(500, 300, 1), row(500, 300, 1, 15), row(500, 300, 1, 18, '#ffffff'), row(900, 90, 4, 90)], o);
  assert.deepEqual(mixed.map(g => [g.T, g.color, g.sheets.length, g.over.length]), [[18, '#d8b98b', 1, 2], [15, '#d8b98b', 1, 0], [18, '#ffffff', 1, 0]], '두께·색이 다르면 묶음이 갈리고 각재(90mm)는 빠진다');
  const svg = M.nestSVG(M.nest([row(500, 300, 1, 18, '#d8b98b', '<b>')], o), o);
  assert.ok(!svg.includes('<b>') && svg.includes('500×300') && svg.includes('18mm 자작합판 1/1'));
});

test('치수 도면: 부품마다 세 그림, 전체 치수, 이름 escape, 돌린 부품', () => {
  const nums = s => [...s.matchAll(/>(\d+)<\/text>/g)].map(m => +m[1]).sort((a, b) => a - b);
  const d = { name: '<b>장', kind: 'cabinet', params: { doors: 2 } }, b = M.bounds(M.partsOf(d)), svg = M.drawingSVG(d);
  assert.equal(svg.match(/<polygon /g).length, M.partsOf(d).length * 3);
  assert.deepEqual(nums(svg), [b.W, b.H, b.D].sort((x, y) => x - y));
  assert.ok(!svg.includes('<b>') && svg.includes('단위 mm'));
  const tilt = M.drawingSVG({ name: '기운 판', kind: 'custom', parts: [M.part({ w: 400, d: 20, h: 800, rx: -30, ry: 45, rz: 10 }), M.part({ w: 100, d: 100, h: 100, x: 500 })] });
  assert.equal(tilt.match(/<polygon /g).length, 6);
  assert.ok(!/NaN|Infinity|undefined/.test(tilt));
  // 정면도(둘째 묶음)에서 앞에 있는 문이 뒷판보다 나중에 그려진다
  const one = M.drawingSVG({ name: 'a', kind: 'custom', parts: [M.part({ w: 100, d: 10, h: 100, z: 90, color: '#111111' }), M.part({ w: 100, d: 10, h: 100, z: 0, color: '#eeeeee' })] });
  assert.deepEqual([...one.matchAll(/fill="(#[0-9a-f]{6})"\/>/g)].slice(2, 4).map(m => m[1]), ['#eeeeee', '#111111']);
});

test('가구 높이(y): 위에 올리면 안 겹치고, 천장을 넘으면 알려 준다', () => {
  const library = [{ id: 'desk', name: '책상', kind: 'table' }, { id: 'box', name: '상자', kind: 'box', params: { W: 300, D: 300, H: 800 } },
    { id: 'dr', name: '서랍장', kind: 'drawers' }, { id: 'sh', name: '벽 선반', kind: 'box', params: { W: 800, D: 250, H: 20 } }];
  const scene = (...items) => M.sanitize({ room: { w: 4000, d: 4000, h: 2400 }, openings: [{ type: 'door', wall: 'N', pos: 1000, w: 900, h: 2100 }], library, items: items.map(([def, x, z, y]) => ({ id: def, def, x, z, y })) });
  const why = (p, id) => M.conflicts(p).items.get(id) ?? null;
  assert.equal(why(scene(['desk', 2000, 2000], ['box', 2000, 2000, 0]), 'box'), '겹침'); // 책상(높이 730) 상판을 뚫는다
  assert.equal(why(scene(['desk', 2000, 2000], ['box', 2000, 2000, 730]), 'box'), null);
  let p = scene(['dr', 2000, 2000], ['sh', 2000, 2000, 1500]);
  assert.equal(why(p, 'sh'), null); assert.equal(M.shape(p, p.items[1]).low, false, '높이 건 얇은 선반은 러그가 아니다');
  assert.equal(M.shape(p, { ...p.items[1], y: 0 }).low, true);
  assert.equal(why(scene(['sh', 1450, 300, 1000]), 'sh'), '문 막음');
  assert.equal(why(scene(['sh', 1450, 300, 2200]), 'sh'), null, '문 높이(2100)보다 위');
  assert.equal(why(scene(['box', 2000, 2000, 1700]), 'box'), '천장 넘음');
  p = scene(['box', 2000, 2000, -50]); assert.equal(p.items[0].y, 0);
  assert.equal(M.sanitize(JSON.parse(JSON.stringify({ ...p, items: [{ def: 'box', x: 1, z: 1 }] }))).items[0].y, 0, 'y가 없는 예전 저장본');
  assert.ok(M.toDAE(M.exportNodes(scene(['box', 2000, 2000, 730]))).includes('0 0 1 730 0 0 0 1</matrix>'), 'DAE의 Z 이동');
});

test('문·서랍 열림 공간이 막혔는지 본다', () => {
  const library = [{ id: 'w', name: '옷장', kind: 'cabinet', params: { W: 1200, D: 600, H: 2200, doors: 2 } }, { id: 'dr', name: '서랍장', kind: 'drawers' },
    { id: 'bed', name: '침대', kind: 'bed' }, { id: 'rug', name: '러그', kind: 'box', params: { W: 1500, D: 1000, H: 10 } }, { id: 'box', name: '상자', kind: 'box' }];
  const scene = (...items) => M.sanitize({ room: { w: 4000, d: 4000, h: 2400 }, library, items: items.map(([def, x, z, y]) => ({ id: def, def, x, z, y })) });
  const zones = (p, id = p.items[0].id) => M.openZones(p, p.items.find(i => i.id === id)), blocked = p => zones(p).some(z => z.blocked);
  const half = id => M.bounds(M.partsOf(scene().library.find(d => d.id === id))).D / 2; // 중심에서 앞면까지
  // 아래쪽 벽(z = 4000)을 보는 옷장: 문 폭은 약 600
  assert.equal(zones(scene(['w', 2000, 4000 - 300 - half('w')])).length, 2);
  assert.equal(blocked(scene(['w', 2000, 4000 - 300 - half('w')])), true);
  assert.equal(blocked(scene(['w', 2000, 4000 - 1000 - half('w')])), false);
  // 서랍장 앞
  const front = 1000 + half('dr');
  assert.equal(zones(scene(['dr', 2000, 1000])).length, 4);
  assert.equal(blocked(scene(['dr', 2000, 1000])), false);
  assert.equal(blocked(scene(['dr', 2000, 1000], ['bed', 2000, front + half('bed')])), true);
  assert.equal(blocked(scene(['dr', 2000, 1000], ['rug', 2000, front + 500])), false, '러그는 통과');
  assert.equal(blocked(scene(['dr', 2000, 1000], ['box', 2000, front + 300, 1200])), false, '서랍보다 위에 뜬 상자는 통과');
  assert.equal(blocked(scene(['dr', 2000, 1000], ['box', 2000, front + 300, 0])), true);
  assert.equal(zones(scene(['box', 2000, 2000])).length, 0, '문·서랍이 없는 가구');
  const ex = example(); assert.deepEqual(ex.items.flatMap(it => M.openZones(ex, it)).filter(z => z.blocked), [], '예시 방은 막힌 곳이 없다');
});

test('규격 가구 목록: 개수, 이름, 분류, 생성기 범위 안의 치수', () => {
  assert.ok(CATALOG.length >= 100, String(CATALOG.length));
  assert.deepEqual(new Set(CATALOG.map(c => c.cat)), new Set(CATS));
  assert.equal(new Set(CATALOG.map(c => c.name)).size, CATALOG.length, '이름 중복 없음');
  for (const c of CATALOG) {
    assert.ok(CATS.includes(c.cat) && Object.hasOwn(M.KINDS, c.kind), c.name);
    const pv = M.paramsOf(c), parts = M.partsOf(c), b = M.bounds(parts);
    for (const [k, v] of Object.entries(c.params)) assert.equal(pv[k], v, `${c.name} ${k}`); // 범위 밖이면 paramsOf가 바꾼다
    assert.ok(parts.length > 0 && [b.W, b.D, b.H].every(n => Number.isFinite(n) && n > 0), c.name);
    assert.equal(M.productionIssue(c), '', c.name);
    for (const part of parts) {
      assert.match(part.color, /^#[a-f0-9]{6}$/, c.name);
      assert.ok([part.w, part.d, part.h].every(n => Number.isInteger(n) && n > 0), c.name);
    }
  }
  assert.equal(M.paramsOf(CATALOG.find(c => c.name === '퀸 침대 (1500)')).W - 40, 1500, '침대 가로 = 매트리스 + 40');
});

test('useDef: 규격 가구를 공용 목록에 한 번만 넣고, 저장·되돌리기(sanitize)를 거쳐도 같은 가구로 찾는다', () => {
  const lib = example().library, n = lib.length, e = CATALOG.find(c => c.name === '드럼 세탁기');
  assert.equal(M.findDef(lib, e), undefined);
  const d = M.useDef(lib, e);
  assert.deepEqual([lib.length, M.useDef(lib, e), lib.length], [n + 1, d, n + 1]);
  const again = M.sanitize({ room: {}, library: lib }).library; // 매 변경 뒤의 경로
  assert.equal(M.findDef(again, e).id, d.id);
  assert.equal(M.useDef(again, e).id, d.id);
  assert.equal(again.length, n + 1);
  assert.ok(M.findDef(lib, CATALOG.find(c => c.name === '3인 소파')), '예시 목록의 3인 소파와 내용이 같다');
  assert.equal(M.findDef(lib, { ...e, name: '세탁기' }), undefined, '이름이 다르면 다른 가구');
});

test('가구와 소품: 규격 목록 전체를 백업·복원한 뒤에도 치수와 부품, 공용 목록이 그대로다', () => {
  const p = M.newProject('전체 목록', false, []);
  for (const e of CATALOG) M.useDef(p.library, e);
  const { library } = M.readStore(JSON.parse(M.dumpStore({ projects: [p], library: p.library })));
  for (const e of CATALOG) assert.deepEqual(M.partsOf(M.useDef(library, e)), M.partsOf(e), e.name);
  assert.deepEqual(library, p.library);
});

test('기성품: 최소 치수에서도 외곽을 지키고 직접 편집으로 바꿔도 곡면이 남는다', () => {
  for (const [kind, k] of Object.entries(M.KINDS)) if (k.ready) {
    const d = { kind, params: { W: 0, D: 0, H: 0 } }, { W, D, H } = M.paramsOf(d);
    const parts = M.partsOf(d), b = M.bounds(parts);
    assert.deepEqual([b.W, b.D, b.H], [W, D, H], kind);
    for (const p of parts) assert.equal(M.part(p).profile, p.profile, p.name);
  }
  assert.equal(M.part({ profile: 'unknown' }).profile, undefined);
});

test('소품: 치수와 재료를 바꿔 책상에 올리고 공유해도 값과 배치가 유지된다', async () => {
  const p = M.newProject('서재', false), lamp = M.useDef(p.library, CATALOG.find(e => e.name === '독서등'));
  lamp.params = { ...lamp.params, W: 173, D: 309, H: 467, C: '#7262a0' };
  const parts = M.partsOf(lamp), b = M.bounds(parts);
  assert.deepEqual([b.W, b.D, b.H], [173, 309, 467]);
  assert.ok(parts.some(q => q.color === '#7262a0'));
  assert.deepEqual(M.cutList(parts).rows, []);
  assert.deepEqual(M.buyList(parts, lamp), [{ name: '독서등', spec: '173×309×467', n: 1 }]);
  p.items = [{ id: 'desk', def: defNamed(p, '책상').id, x: 1400, z: 1500, y: 0, rot: 0 },
    { id: 'lamp', def: lamp.id, x: 1400, z: 1500, y: 730, rot: 90 }];
  const copy = await M.decodeShare(await M.encodeShare(p));
  assert.deepEqual(copy.items, p.items);
  assert.deepEqual(M.partsOf(defNamed(copy, '독서등')), parts);
  assert.equal(M.conflicts(copy).items.size, 0);
  copy.items[1].y = 720;
  assert.equal(M.conflicts(copy).items.get('lamp'), '겹침');
});

test('공유 링크: 왕복하면 배치·문·방 치수가 같고, 가구 목록에는 놓인 가구만 싣는다', async () => {
  const p = example(), s = await M.encodeShare(p), r = await M.decodeShare(s);
  assert.match(s, /^[A-Za-z0-9_-]+$/);
  assert.ok(s.length < 2000, String(s.length));
  assert.deepEqual([r.name, r.room, r.openings, r.items], [p.name, p.room, p.openings, p.items]);
  assert.deepEqual(r.library.map(d => d.id).sort(), [...new Set(p.items.map(i => i.def))].sort());
  assert.ok(r.library.length < p.library.length, '놓이지 않은 가구는 빠진다');
  const named = { ...p, name: '<b>"방"</b>&', library: p.library.map(d => ({ ...d, name: d.name + '<i>' })) };
  const back = await M.decodeShare(await M.encodeShare(named));
  assert.deepEqual([back.name, back.library[0].name.endsWith('<i>')], ['<b>"방"</b>&', true]);
});

test('공유 링크: 쓰레기·빈 문자열은 null, 더 새 버전은 newer, 너무 크게 풀리면 null', async () => {
  const pack = async o => Buffer.from(await new Response(new Blob([JSON.stringify(o)]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()).toString('base64url');
  for (const bad of ['', 'abc', '!!!!', '%%%', 'AAAAAAAA']) assert.equal(await M.decodeShare(bad), null, bad);
  assert.equal(await M.decodeShare(await pack({ v: 2 })), null, '방이 없다');
  assert.deepEqual(await M.decodeShare(await pack({ ...example(), v: M.VER + 1 })), { newer: true });
  assert.equal((await M.decodeShare(await pack(example()))).items.length, 6, '다른 인코더로 만든 것도 읽는다');
  assert.equal(await M.decodeShare(await pack({ ...example(), pad: 'x'.repeat(3e6) })), null, '2MB 넘게 풀리면 끊는다');
  const CS = globalThis.CompressionStream;
  try { globalThis.CompressionStream = class { constructor() { throw new TypeError('deflate-raw 없음'); } }; assert.equal(await M.encodeShare(example()), null, '압축을 못 하면 null'); } finally { globalThis.CompressionStream = CS; }
});

test('평면도 SVG: 가구 발자국, 방·문·창문 치수, 이름 escape, 돌린 가구', () => {
  const p = example(), svg = M.planSVG(p), nums = [...svg.matchAll(/>(\d+)<\/text>/g)].map(m => +m[1]);
  assert.equal(svg.match(/<polygon /g).length, p.items.length);
  for (const v of [4200, 3600, 1000, 900, 2300, 600, 1400, 1600]) assert.ok(nums.includes(v), String(v)); // 방 가로·세로, 아래 벽 문, 왼쪽 벽 창문
  assert.ok(svg.includes('단위 mm') && svg.includes('퀸 침대'));
  const odd = M.sanitize({ ...p, name: '<b>방', library: p.library.map(d => ({ ...d, name: '<b>' + d.name })), items: p.items.map(i => ({ ...i, rot: 33 })) });
  const s2 = M.planSVG(odd);
  assert.ok(!s2.includes('<b>') && s2.includes('&#60;b&#62;방'));
  assert.ok(!/NaN|Infinity|undefined/.test(s2));
});

test('기둥·붙박이: sanitize, 겹침(높이 포함), 열림 막힘, 평면도, 저장본 왕복', () => {
  const library = [{ id: 'box', name: '상자', kind: 'box' }, { id: 'sh', name: '벽 선반', kind: 'box', params: { W: 800, D: 250, H: 20 } }, { id: 'rug', name: '러그', kind: 'box', params: { W: 1500, D: 1000, H: 10 } }, { id: 'dr', name: '서랍장', kind: 'drawers' }];
  const scene = (blocks, ...items) => M.sanitize({ room: { w: 4000, d: 4000, h: 2400 }, blocks, library, items: items.map(([def, x, z, y]) => ({ id: def, def, x, z, y })) });
  const why = (p, id) => M.conflicts(p).items.get(id) ?? null, pillar = { id: 'box', x: 1000, z: 1000, w: 400, d: 400 }; // id가 가구 id와 같아도 헷갈리지 않는다
  assert.deepEqual(M.sanitize({ room: {} }).blocks, [], '없으면 빈 목록');
  const [b] = scene([{ x: -5, z: 99999, w: 10, d: 400, h: 'x' }]).blocks;
  assert.deepEqual([b.x, b.z, b.w, b.d, b.h], [0, 3600, 50, 400, 2400], '범위를 맞추고 높이 기본값은 방 높이');
  assert.deepEqual(['x', 'w', 'd', 'h'].map(k => M.fixBlock({ w: 1000, d: 800, h: 2000 }, { x: 300, w: 5000, d: 5000, h: 9000 })[k]), [0, 1000, 800, 2000], '방보다 큰 블록');
  assert.equal(why(scene([pillar], ['box', 1600, 1200]), 'box'), '겹침');
  assert.equal(why(scene([pillar], ['box', 1700, 1200]), 'box'), null, '옆에 딱 붙이면 통과');
  assert.equal(why(scene([{ ...pillar, h: 300 }], ['sh', 1200, 1200, 1500]), 'sh'), null, '낮은 블록 위에 건 선반');
  assert.equal(why(scene([pillar], ['sh', 1200, 1200, 1500]), 'sh'), '겹침');
  assert.equal(why(scene([pillar], ['rug', 1200, 1200]), 'rug'), null, '러그는 통과');
  const dr = scene([], ['dr', 2000, 1000]), front = 1000 + M.bounds(M.partsOf(dr.library[3])).D / 2, zones = p => M.openZones(p, p.items[0]).some(z => z.blocked);
  assert.equal(zones(dr), false);
  assert.equal(zones(scene([{ x: 1800, z: front + 100, w: 400, d: 400 }], ['dr', 2000, 1000])), true, '서랍 앞을 막은 기둥');
  const p = scene([pillar]);
  assert.ok(M.planSVG(p).includes('<rect x="1000" y="1000" width="400" height="400" fill="#3a424b"/>'));
  assert.equal(M.exportNodes(p)[0].boxes.filter(b => b.name === '기둥').length, 1, 'DAE에 벽과 같이');
  const s = { cur: p.id, library: p.library, projects: [p], cut: M.cutOpts() };
  assert.deepEqual(M.readStore(JSON.parse(M.dumpStore(s))).projects[0].blocks, p.blocks);
});

test('밑그림: sanitize, 두 점 축척, 모서리 맞추기, 공유 링크에서 빠짐, 저장본·평면도', async () => {
  const src = 'data:image/png;base64,iVBORw0KGgo=', p = example(), withBg = bg => M.sanitize({ ...JSON.parse(JSON.stringify(p)), bg });
  assert.deepEqual(M.sanitize(JSON.parse(JSON.stringify(p))), p, 'bg 없는 예전 방은 그대로');
  assert.ok(!('bg' in p));
  for (const bad of ['data:image/svg+xml;base64,AAAA', 'data:image/png;base64,AA"A', 'javascript:x', 'data:image/png;base64,' + 'A'.repeat(1.5e6), 7, null]) assert.equal(withBg({ src: bad, w: 4000 }).bg, undefined, String(bad).slice(0, 30));
  assert.deepEqual(withBg({ src, ar: .753, x: -120.5, z: 'x', w: 50, op: .35 }).bg, { src, ar: .753, x: -120.5, z: 0, w: 100, op: .35 }, '소수 유지와 범위');
  assert.deepEqual([withBg({ src, ar: 99, op: 5 }).bg.ar, withBg({ src, ar: 0, op: 0 }).bg.op, withBg({ src }).bg.op], [20, .1, .6]);
  const bg = { src, ar: .5, x: -300, z: -200, w: 8000, op: .6 }, map = (g, u, v) => [g.x + u * g.w, g.z + v * g.w]; // 그림 위 점(가로 비율 u, v) → 방 좌표
  const [u1, v1, u2, v2] = [.1, .1, .6, .3], s = M.bgScale(bg, map(bg, u1, v1), map(bg, u2, v2), 2500), d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  assert.ok(Math.abs(d(map(s, u1, v1), map(s, u2, v2)) - 2500) < 1e-6, '두 점 거리가 dist');
  assert.ok(d(map(s, u1, v1), map(bg, u1, v1)) < 1e-6, '첫째 점은 제자리');
  assert.deepEqual(M.bgScale(bg, [5, 5], [6, 5], 1000), bg, '너무 가까운 두 점');
  assert.deepEqual(M.bgScale(bg, [0, 0], [1000, 0], NaN), bg);
  const m = M.bgMove(bg, map(bg, .2, .1));
  assert.ok(d(map(m, .2, .1), [0, 0]) < 1e-6, '찍은 점이 (0,0)으로');
  const q = withBg(bg), r = await M.decodeShare(await M.encodeShare(q));
  assert.ok(r && !('bg' in r), '공유 링크에는 밑그림이 없다');
  const st = { cur: q.id, library: q.library, projects: [q], cut: M.cutOpts() };
  assert.deepEqual(M.readStore(JSON.parse(M.dumpStore(st))).projects[0].bg, bg);
  assert.ok(M.planSVG(q).includes(`<image href="${src}" x="-300" y="-200" width="8000" height="4000" opacity="0.6" preserveAspectRatio="none"/>`));
  assert.ok(!M.planSVG(p).includes('<image'));
});

// ㄱ자 방: 왼쪽 4200 × 3600에 오른쪽 위 2000 × 2000을 맞붙인다(오른쪽 아래 2000 × 1600이 방 밖)
const L = (extra = {}) => M.sanitize({ room: { h: 2400, parts: [{ id: 'a', x: 0, z: 0, w: 4200, d: 3600 }, { id: 'b', x: 4200, z: 0, w: 2000, d: 2000 }] }, library: [{ id: 'box', name: '상자', kind: 'box', params: { W: 400, D: 400, H: 400 } }], ...extra });

test('방 조각 sanitize: 없으면 w·d로 하나, 둘 이상이면 w·d가 감싸는 크기, 범위, 하나면 (0,0)·w/d 우선', () => {
  const old = M.sanitize({ room: { w: 5000, d: 3200 } });
  assert.deepEqual(old.room.parts, [{ id: 'r1', x: 0, z: 0, w: 5000, d: 3200 }]);
  assert.deepEqual(M.sanitize({ room: { w: 5000, d: 3200 } }).room.parts, old.room.parts, '예전 저장본을 두 번 읽어도 같은 조각(mergeStore가 같은 방으로 본다)');
  assert.deepEqual([L().room.w, L().room.d], [6200, 3600]);
  const one = M.sanitize({ room: { w: 3000, d: 2500, parts: [{ id: 'q', x: 700, z: 900, w: 1000, d: 1000 }] } }).room;
  assert.deepEqual([one.w, one.d, one.parts], [3000, 2500, [{ id: 'q', x: 0, z: 0, w: 3000, d: 2500 }]]);
  const bad = M.sanitize({ room: { w: 100, parts: [{ x: -5, z: 'x', w: 10, d: 99999 }, null, { x: 40000, z: 0, w: 600, d: 600 }] } }).room;
  assert.deepEqual(bad.parts.map(p => [p.x, p.z, p.w, p.d]), [[0, 0, 500, 30000], [30000, 0, 600, 600]]);
  assert.deepEqual([bad.w, bad.d], [30600, 30000]);
  assert.equal(M.sanitize({ room: { parts: Array.from({ length: 80 }, (_, i) => ({ x: i * 10, w: 600, d: 600 })) } }).room.parts.length, 50, '남이 준 링크의 조각 수를 막는다');
  const p = L();
  assert.deepEqual(M.sanitize(JSON.parse(JSON.stringify(p))), p, '다시 거쳐도 그대로');
});

test('ㄱ자 방: segs 6개(좌표까지), 이음매에는 벽이 없음, inside, cells, reach', () => {
  const { room } = L();
  assert.deepEqual(M.segs(room), [{ wall: 'N', at: 0, s0: 0, s1: 6200 }, { wall: 'S', at: 2000, s0: 4200, s1: 6200 }, { wall: 'S', at: 3600, s0: 0, s1: 4200 },
    { wall: 'W', at: 0, s0: 0, s1: 3600 }, { wall: 'E', at: 4200, s0: 2000, s1: 3600 }, { wall: 'E', at: 6200, s0: 0, s1: 2000 }]);
  assert.deepEqual(M.segs(M.sanitize({ room: { w: 4200, d: 3600 } }).room).map(s => [s.wall, s.at, s.s0, s.s1]), [['N', 0, 0, 4200], ['S', 3600, 0, 4200], ['W', 0, 0, 3600], ['E', 4200, 0, 3600]], '사각형');
  const lap = M.sanitize({ room: { parts: [{ x: 0, z: 0, w: 3000, d: 3000 }, { x: 2000, z: 1000, w: 3000, d: 1000 }] } }).room; // 겹친 조각
  assert.equal(M.segs(lap).length, 8);
  assert.ok(!M.segs(lap).some(s => s.wall === 'E' && s.at === 3000 && s.s0 < 2000 && s.s1 > 1000), '겹친 곳 안에는 벽이 없다');
  assert.ok(M.inside(room, 5000, 1000) && M.inside(room, 4200, 1000) && !M.inside(room, 5000, 3000));
  const c = M.cells(room);
  assert.deepEqual(c.out, [{ x: 4200, z: 2000, w: 2000, d: 1600 }]);
  assert.equal(c.inn.reduce((s, r) => s + r.w * r.d, 0), 4200 * 3600 + 2000 * 2000, '안쪽 칸은 겹치지 않는다');
  assert.deepEqual(M.reach(room, 1000, 1000), { x0: 0, x1: 6200, z0: 0, z1: 3600 }, '이음매 너머까지');
  assert.deepEqual(M.reach(room, 1000, 3000), { x0: 0, x1: 4200, z0: 0, z1: 3600 });
  assert.deepEqual(M.reach(room, 5000, 1000), { x0: 0, x1: 6200, z0: 0, z1: 2000 });
  assert.deepEqual(M.reach(room, 5000, 3000), { x0: 0, x1: 6200, z0: 0, z1: 3600 }, '방 밖이면 감싸는 상자');
});

test('가구의 벽 거리: 중심을 가로지르는 벽 면을 기준으로 재고 파고든 쪽은 음수다', () => {
  const gaps = (room, walls, x, z) => {
    const p = L({ room, walls, items: [{ def: 'box', x, z }] });
    return M.wallGaps(p, p.items[0]);
  };
  const room = { w: 4200, d: 3600 };
  assert.deepEqual(gaps(room, [], 1000, 1200), { left: 800, right: 3000, top: 1000, bottom: 2200 });
  const elbow = { parts: [{ x: 0, z: 2000, w: 4200, d: 1600 }, { x: 2200, z: 0, w: 2000, d: 2000 }] };
  assert.deepEqual(gaps(elbow, [], 2500, 1000), { left: 100, right: 1500, top: 800, bottom: 2400 });
  assert.deepEqual(gaps(elbow, [], 1000, 2300), { left: 800, right: 3000, top: 100, bottom: 1100 });
  const walls = [{ dir: 'v', x: 2100, z: 0, len: 3600 }, { dir: 'h', x: 0, z: 1800, len: 4200 }];
  assert.deepEqual(gaps(room, walls, 2250, 2200), { left: -100, right: 1750, top: 150, bottom: 1200 });
  assert.deepEqual(gaps(room, walls, 1900, 1700), { left: 1700, right: -50, top: 1500, bottom: -150 });
  assert.deepEqual(gaps(room, walls, 2100, 1800), { left: -250, right: -250, top: -250, bottom: -250 }, '가구 중심이 벽 중심선에 있는 경우');
});

test('ㄱ자 방의 벽 상자: 방 안을 침범하지 않고 볼록 모서리를 채운다', () => {
  const p = L({ openings: [{ type: 'door', wall: 'S', at: 2000, pos: 4800, w: 800 }] }), boxes = M.wallBoxes(p.room, p.openings).filter(b => b.kind === 'wall' || b.kind === 'top');
  const inn = M.cells(p.room).inn, cut = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.z + a.d, b.z + b.d) - Math.max(a.z, b.z));
  for (const b of boxes) assert.equal(inn.reduce((s, c) => s + cut(b, c), 0), 0, JSON.stringify(b));
  const covered = (x, z) => boxes.some(b => b.x <= x && x <= b.x + b.w && b.z <= z && z <= b.z + b.d);
  for (const [x, z] of [[-50, -50], [6250, -50], [6250, 2050], [-50, 3650], [4250, 3650], [4250, 2050]]) assert.ok(covered(x, z), `모서리 ${x},${z}`); // 볼록 5 + 오목 1
  const area = boxes.reduce((s, b) => s + b.w * b.d * (b.kind === 'top' ? 0 : b.h === 2400 ? 1 : 0), 0) + 800 * M.WT; // 문 자리를 더하면 둘레 길이 × WT + 볼록 모서리 5칸
  assert.equal(area, 19600 * M.WT + 5 * M.WT * M.WT, '볼록 모서리만 늘린다(오목 모서리에서 늘리면 한 칸 더)');
});

test('문·창문 붙기: 예전 형식은 바깥 벽, 꺾인 벽은 유지, 조각을 지우면 같은 방향의 가까운 벽으로', () => {
  const p = L({ openings: [{ type: 'door', wall: 'S', pos: 1000, w: 900 }, { type: 'window', wall: 'E', pos: 500, w: 1000 }, { type: 'door', wall: 'E', at: 4200, pos: 2300, w: 900 }, { type: 'door', wall: 'S', at: 2000, pos: 99999, w: 99999 }] });
  assert.deepEqual(p.openings.map(o => [o.wall, o.at, o.pos, o.w]), [['S', 3600, 1000, 900], ['E', 6200, 500, 1000], ['E', 4200, 2300, 900], ['S', 2000, 4200, 2000]]);
  assert.deepEqual(M.sanitize(JSON.parse(JSON.stringify(p))).openings, p.openings, '안쪽으로 꺾인 벽에 붙인 것은 그대로');
  const z = M.doorZone(p.openings[2]); // 꺾인 벽(x = 4200, 방은 왼쪽)의 문: 부채꼴이 방 안쪽(−x)으로
  assert.ok(z.every(([x]) => x <= 4200 + 1e-9) && Math.min(...z.map(v => v[0])) < 3400 && z.every(([x, v]) => M.inside(p.room, x, v)));
  const gone = M.sanitize({ ...JSON.parse(JSON.stringify(p)), room: { ...p.room, w: 4200, d: 3600, parts: [p.room.parts[0]] } }); // 오른쪽 조각을 지움(app처럼 남은 조각 치수를 w·d로)
  assert.deepEqual(gone.openings.map(o => [o.wall, o.at, o.pos, o.w]), [['S', 3600, 1000, 900], ['E', 4200, 500, 1000], ['E', 4200, 2300, 900], ['S', 3600, 2200, 2000]]);
  assert.ok(gone.openings.every(o => M.segs(gone.room).some(s => M.onSeg(s, o))), '모두 벽 구간 안');
  const tiny = M.sanitize({ room: { parts: [{ x: 0, z: 0, w: 3000, d: 3000 }, { x: 3000, z: 0, w: 500, d: 2800 }] }, openings: [{ type: 'door', wall: 'E', pos: 2850, w: 900 }] }); // 200mm 벽(x = 3000, z 2800~3000)은 피한다
  assert.deepEqual([tiny.openings[0].at, tiny.openings[0].pos], [3500, 1900]);
});

test('ㄱ자 방의 판정: 방 밖 칸은 벽 밖, 이음매에 걸친 가구는 통과, 오목 모서리를 넘으면 벽 밖, 열림 막힘', () => {
  const at = (x, z, rot = 0) => { const p = L({ items: [{ id: 'i', def: 'box', x, z, rot }] }); return M.conflicts(p).items.get('i') ?? null; };
  assert.equal(at(5000, 3000), '벽 밖', '감싸는 상자 안이지만 방 밖');
  assert.equal(at(4200, 1000), null, '맞붙은 조각의 이음매');
  assert.equal(at(4000, 1700), null, '오목 모서리 안쪽 끝까지는 방 안');
  assert.equal(at(4100, 2100), '벽 밖', '오목 모서리를 넘어 방 밖으로 삐져나옴');
  assert.equal(at(3950, 1850, 45), null, '45° 돌린 상자: 축 정렬 범위는 바깥 칸에 닿지만 실제 모양은 방 안');
  const lib = [{ id: 'dr', name: '서랍장', kind: 'drawers' }], dr = x => { const p = M.sanitize({ room: L().room, library: lib, items: [{ id: 'd', def: 'dr', x, z: 1500, rot: 0 }] }); return M.openZones(p, p.items[0]).some(z => z.blocked); };
  assert.equal(dr(2000), false);
  assert.equal(dr(5200), true, '서랍이 방 밖 칸으로 나온다');
});

test('ㄱ자 방의 평면도·DAE, 저장본·공유 링크 왕복에서 parts·at 유지', async () => {
  const p = L({ openings: [{ type: 'door', wall: 'E', at: 4200, pos: 2300, w: 900 }], items: [{ def: 'box', x: 1000, z: 1000 }] }), svg = M.planSVG(p);
  assert.ok(!/NaN|Infinity|undefined/.test(svg));
  assert.equal(svg.split(`fill="${p.room.floor}"`).length - 1, p.room.parts.length, '바닥은 조각마다');
  const nums = [...svg.matchAll(/>(\d+)<\/text>/g)].map(m => +m[1]);
  for (const v of [6200, 3600, 300, 900, 400]) assert.ok(nums.includes(v), String(v)); // 전체 가로·세로, 꺾인 벽(2000~3600)의 모서리→문→모서리
  assert.equal(M.exportNodes(p)[0].boxes.filter(b => b.name === '바닥').length, M.cells(p.room).inn.length);
  const s = { cur: p.id, library: p.library, projects: [p], cut: M.cutOpts() }, back = M.readStore(JSON.parse(M.dumpStore(s))).projects[0];
  assert.deepEqual([back.room, back.openings], [p.room, p.openings]);
  const r = await M.decodeShare(await M.encodeShare(p));
  assert.deepEqual([r.room, r.openings], [p.room, p.openings]);
  const e = example(), v3 = JSON.parse(JSON.stringify(e)); delete v3.room.parts; v3.openings.forEach(o => delete o.at);
  const old = M.readStore({ v: 3, projects: [v3] }).projects[0];
  assert.deepEqual([old.room, old.openings], [e.room, e.openings], 'v 3 사각형 방은 그대로(조각 r1, 문은 바깥 벽)');
});

// 안쪽 벽: 4200 × 3600 방을 x = 2100 세로 벽으로 나눈다
const split = (extra = {}) => M.sanitize({ room: { w: 4200, d: 3600, h: 2400 }, walls: [{ id: 'w', dir: 'v', x: 2100, z: 0, len: 3600 }],
  library: [{ id: 'box', name: '상자', kind: 'box', params: { W: 400, D: 400, H: 400 } }, { id: 'rug', name: '러그', kind: 'box', params: { W: 1500, D: 1000, H: 10 } }, { id: 'dr', name: '서랍장', kind: 'drawers' }], ...extra });

test('안쪽 문의 윗벽과 창유리는 렌더링한 두께·높이에서 가구와 열린 서랍을 막는다', () => {
  const at = (type, x, y) => {
    const p = split({ openings: [{ type, wall: 'W', at: 2100, pos: 1000, w: 900, h: type === 'door' ? 2000 : 900, sill: 900, swing: 'out' }],
      items: [{ id: 'i', def: 'box', x, y, z: 1450 }] });
    return M.conflicts(p).items.get('i') ?? null;
  };
  assert.equal(at('door', 1900, 1600), null, '가구가 문 높이에 딱 맞는다');
  assert.equal(at('door', 1900, 1900), '겹침', '문 높이 위의 벽에 걸친다');
  assert.equal(at('window', 1900, 1000), '겹침', '창유리에 걸친다');
  assert.equal(at('window', 1880, 1000), null, '유리가 벽보다 얇아서 창틀 안쪽에 여유가 있다');
  const drawer = y => {
    const p = split({ openings: [{ type: 'door', wall: 'W', at: 2100, pos: 800, w: 1500, h: 1900 }],
      items: [{ def: 'dr', x: 1560, z: 1550, y, rot: 90 }] });
    return M.openZones(p, p.items[0]);
  };
  assert.ok(drawer(0).every(z => !z.blocked));
  assert.ok(drawer(1500).some(z => z.blocked), '열리는 서랍만 문의 윗벽에 닿는다');
});

test('직접 편집한 문 회전: 경첩 쪽과 장애물 판정에 부품 회전과 가구 회전이 함께 적용된다', () => {
  const zone = (role, ry, rot, x, z, rz = 0) => {
    const p = M.sanitize({ room: { w: 4000, d: 4000, h: 2400 }, library: [{ id: 'c', kind: 'custom', parts: [{ w: 400, h: 200, d: 20, z: 300, role, ry, rz }] }],
      items: [{ def: 'c', x: 2000, z: 2000, y: 800, rot }], blocks: [{ x: x - 25, z: z - 25, w: 50, d: 50, h: 1200 }] });
    return M.openZones(p, p.items[0])[0];
  };
  for (const role of ['doorL', 'doorR']) {
    const sign = role === 'doorL' ? -1 : 1;
    assert.equal(zone(role, 0, 0, 2000 + sign * 150, 2320).blocked, true);
    assert.equal(zone(role, 0, 0, 2000 - sign * 150, 2320).blocked, false);
    assert.equal(zone(role, 180, 0, 2000 - sign * 150, 1680).blocked, true);
    assert.equal(zone(role, 180, 0, 2000 + sign * 150, 2320).blocked, false);
    assert.equal(zone(role, 180, 90, 1680, 2000 + sign * 150).blocked, true);
  }
  const roll = zone('doorL', 0, 90, 3800, 3800, 90);
  assert.deepEqual([roll.y0, roll.y1].map(Math.round), [700, 1100], '옆으로 돌리면 문 폭이 열림 영역의 높이가 된다');
});

test('기울어진 서랍은 실제 열림 입체가 닿는 높이에서만 막힌다', () => {
  const at = (y, z, lift = 800) => {
    const p = M.sanitize({ room: { w: 4000, d: 4000, h: 2400 }, library: [
      { id: 'c', kind: 'custom', parts: [{ w: 400, d: 20, h: 200, z: 326, rx: 45, role: 'drawer' }] },
      { id: 'ob', kind: 'custom', parts: [{ w: 20, d: 20, h: 20 }] }],
      items: [{ def: 'c', x: 2000, z: 2000, y: lift }, { def: 'ob', x: 2000, z, y }] });
    return M.openZones(p, p.items[0])[0];
  };
  const hit = at(780, 2150);
  assert.deepEqual([hit.y0, hit.y1].map(Math.round), [610, 964]);
  assert.equal(hit.blocked, true);
  assert.equal(at(940, 2260).blocked, false, '그림자와 전체 높이는 겹쳐도 기울어진 서랍 위의 상자와는 떨어진다');
  assert.equal(at(940, 3200, 100).blocked, true, '아래로 기운 서랍은 꺼낼 때 바닥에 닿는다');
});

test('안쪽 벽 sanitize와 segs: 없으면 빈 목록, 방향·범위·길이·개수, 면마다 하나씩 덧붙이고 둘레 벽은 그대로', () => {
  assert.deepEqual([M.sanitize({ room: {} }).walls, example().walls], [[], []]);
  const bad = M.sanitize({ room: { w: 4000, d: 3000 }, walls: [{ dir: 'x', x: 99999, z: -5, len: 10 }, { dir: 'h', x: 3900, z: 1000, len: 99999 }, null, { dir: 'h', x: 'x' }] }).walls;
  assert.deepEqual(bad.map(w => [w.dir, w.x, w.z, w.len]), [['v', 4000, 0, 300], ['h', 3700, 1000, 300], ['h', 0, 0, 4000]]);
  assert.equal(M.sanitize({ room: {}, walls: Array.from({ length: 150 }, () => ({})) }).walls.length, 100);
  const p = split();
  assert.deepEqual(M.sanitize(JSON.parse(JSON.stringify(p))), p, '다시 거쳐도 그대로');
  assert.deepEqual(M.segs(p.room, p.walls), [...M.segs(p.room), { wall: 'W', at: 2100, s0: 0, s1: 3600, inner: 'w' }, { wall: 'E', at: 2100, s0: 0, s1: 3600, inner: 'w' }]);
  assert.deepEqual(M.segs(p.room, [{ id: 'h', dir: 'h', x: 500, z: 1800, len: 1000 }]).slice(4).map(s => [s.wall, s.at, s.s0, s.s1]), [['N', 1800, 500, 1500], ['S', 1800, 500, 1500]]);
});

test('안쪽 벽의 문: 예전 개구부는 바깥 벽, 고른 면에 붙고 그쪽으로 열림, 벽을 지우면 가까운 벽으로', () => {
  const p = split({ openings: [{ type: 'door', wall: 'W', pos: 500, w: 900 }, { type: 'window', wall: 'E', pos: 500, w: 900 }, { type: 'door', wall: 'W', at: 2100, pos: 1000, w: 900 }, { type: 'door', wall: 'E', at: 2100, pos: 2400, w: 900 }] });
  assert.deepEqual(p.openings.map(o => [o.wall, o.at, o.pos]), [['W', 0, 500], ['E', 4200, 500], ['W', 2100, 1000], ['E', 2100, 2400]]);
  assert.deepEqual(M.sanitize(JSON.parse(JSON.stringify(p))).openings, p.openings);
  const right = M.doorZone(p.openings[2]), left = M.doorZone(p.openings[3]);
  assert.ok(right.every(([x]) => x >= 2100 - 1e-9) && Math.max(...right.map(v => v[0])) > 2900, '오른쪽으로 열림');
  assert.ok(left.every(([x]) => x <= 2100 + 1e-9) && Math.min(...left.map(v => v[0])) < 1300, '왼쪽으로 열림');
  const gone = M.sanitize({ ...JSON.parse(JSON.stringify(p)), walls: [] });
  assert.deepEqual(gone.openings.map(o => [o.wall, o.at, o.pos]), [['W', 0, 500], ['E', 4200, 500], ['W', 0, 1000], ['E', 4200, 2400]]);
});

test('안쪽 벽 상자: 벽 하나에 한 번, 선 양쪽 반씩, 어느 면에 붙은 문·창이든 뚫림', () => {
  const inner = p => M.wallBoxes(p.room, p.openings, p.blocks, p.walls).filter(b => b.inner);
  const plain = inner(split());
  assert.deepEqual(plain.map(b => [b.kind, b.x, b.z, b.w, b.d, b.h, b.wall, b.id]), [['wall', 2050, 0, 100, 3600, 2400, undefined, 'w']]);
  const p = split({ openings: [{ type: 'door', wall: 'W', at: 2100, pos: 300, w: 900 }, { type: 'window', wall: 'E', at: 2100, pos: 2000, w: 800, h: 1200, sill: 900 }] }), b = inner(p);
  assert.deepEqual([b.filter(x => x.kind === 'top').length, b.filter(x => x.kind === 'glass').length], [2, 1]);
  assert.ok(b.filter(x => x.kind !== 'glass').every(x => x.x === 2050 && x.w === 100));
  const vol = b.filter(x => x.kind !== 'glass').reduce((s, x) => s + x.w * x.d * x.h, 0);
  assert.equal(vol, M.WT * (3600 * 2400 - 900 * 2100 - 800 * 1200), '벽 부피 = 전체 − 문 − 창');
  assert.equal(M.wallBoxes(p.room, p.openings, p.blocks, p.walls).filter(x => x.wall).length, M.wallBoxes(p.room, []).length, '둘레 벽은 그대로');
});

test('안쪽 벽 판정: 걸친 가구는 겹침, 문 자리는 지나감, 러그는 통과, 열림 막힘, reach가 벽 면에서 멈춤', () => {
  const why = (x, z, def = 'box', openings = []) => { const p = split({ openings, items: [{ id: 'i', def, x, z }] }); return M.conflicts(p).items.get('i') ?? null; };
  assert.equal(why(2100, 500), '겹침');
  assert.equal(why(2350, 500), null, '벽 면(2150)에 딱 붙이면 통과');
  const out = [{ type: 'door', wall: 'W', at: 2100, pos: 1000, w: 900, swing: 'out' }]; // 바깥 열림: 문 앞(오른쪽) 100mm만 본다
  assert.equal(why(1900, 1450), '겹침', '벽 두께 왼쪽 반에 파고듦');
  assert.equal(why(1900, 1450, 'box', out), null, '문 자리라 벽 조각에 안 닿는다');
  assert.equal(why(2100, 2500, 'rug'), null, '러그는 통과');
  const lib = split().library, front = 1000 + M.bounds(M.partsOf(lib[2])).D / 2, dr = walls => { const p = split({ walls, items: [{ id: 'd', def: 'dr', x: 3000, z: 1000 }] }); return M.openZones(p, p.items[0]).some(z => z.blocked); };
  assert.equal(dr([]), false);
  assert.equal(dr([{ dir: 'h', x: 2200, z: front + 300, len: 2000 }]), true, '서랍 앞을 막은 안쪽 벽');
  const { room, walls } = split({ walls: [{ id: 'w', dir: 'v', x: 2100, z: 0, len: 3600 }, { id: 'h', dir: 'h', x: 0, z: 2000, len: 1000 }] });
  assert.deepEqual(M.reach(room, 1000, 1000, walls), { x0: 0, x1: 2050, z0: 0, z1: 1950 });
  assert.deepEqual(M.reach(room, 1500, 1000, walls), { x0: 0, x1: 2050, z0: 0, z1: 3600 }, '가로 벽 끝 너머');
  assert.deepEqual(M.reach(room, 3000, 1000, walls), { x0: 2150, x1: 4200, z0: 0, z1: 3600 });
});

test('안쪽 벽의 평면도·DAE, 저장본·공유 링크 왕복에서 walls 유지', async () => {
  const p = split({ openings: [{ type: 'door', wall: 'W', at: 2100, pos: 1000, w: 900 }] }), svg = M.planSVG(p);
  assert.ok(svg.includes('<rect x="2050" y="0" width="100" height="1000" fill="#3a424b"/>') && svg.includes('<rect x="2050" y="1900" width="100" height="1700" fill="#3a424b"/>'));
  const nums = [...svg.matchAll(/>(\d+)<\/text>/g)].map(m => +m[1]);
  for (const v of [1000, 900, 1700]) assert.ok(nums.includes(v), String(v)); // 안쪽 벽의 모서리→문→모서리
  assert.ok(M.exportNodes(p)[0].boxes.some(b => b.name === '벽' && b.x === 2050 && b.w === 100));
  const s = { cur: p.id, library: p.library, projects: [p], cut: M.cutOpts() }, back = M.readStore(JSON.parse(M.dumpStore(s))).projects[0];
  assert.deepEqual([back.walls, back.openings], [p.walls, p.openings]);
  const r = await M.decodeShare(await M.encodeShare(p));
  assert.deepEqual([r.walls, r.openings], [p.walls, p.openings]);
});

// 통로 보기: 4200 × 3600 방, 아래쪽 벽에 문
const hall = (extra = {}) => M.sanitize({ room: { w: 4200, d: 3600, h: 2400 }, openings: [{ type: 'door', wall: 'S', pos: 1000, w: 900 }],
  library: [{ id: 'long', name: '긴 장', kind: 'box', params: { W: 3000, D: 400, H: 900 } }, { id: 'bar', name: '가로막', kind: 'box', params: { W: 4200, D: 600, H: 300 } }, { id: 'rug', name: '러그', kind: 'box', params: { W: 4200, D: 600, H: 10 } }], ...extra });
const area = p => M.walk(p).area;

test('통로의 출입문은 폭 600mm와 높이 1800mm를 모두 확보해야 한다', () => {
  for (const [w, h, pass] of [[300, 2100, false], [900, 1000, false], [599, 1800, false], [600, 1799, false], [600, 1800, true], [900, 2100, true]]) {
    const o = { type: 'door', wall: 'S', w, h, pos: 1000 }, outer = M.walk(hall({ openings: [o] }));
    assert.equal(outer.doors, 1);
    assert.equal(outer.starts, Number(pass), `바깥문 ${w} × ${h}`);
    assert.equal(outer.area, pass ? 0 : 15.12);
    const inner = split({ openings: [{ type: 'door', wall: 'S', w: 900, pos: 400 }, { ...o, wall: 'W', at: 2100 }] });
    assert.equal(M.walk(inner).area === 0, pass, `안쪽 문 ${w} × ${h}`);
  }
  const window = split({ openings: [{ type: 'door', wall: 'S', w: 900, pos: 400 }, { type: 'window', wall: 'W', at: 2100, pos: 1000, w: 900, h: 2200, sill: 0 }] });
  assert.ok(M.walk(window).area > 7, '바닥까지 내려온 창유리로는 걸어갈 수 없다');
});

test('통로 보기: 문 하나인 빈 방은 다 닿고, 벽과 400mm 틈의 긴 가구 뒤는 안 닿고 700mm면 닿는다', () => {
  assert.deepEqual(M.walk(hall()), { none: [], area: 0, doors: 1, starts: 1 });
  assert.deepEqual(M.walk(hall({ openings: [{ type: 'door', wall: 'N', pos: 300, w: 800 }, { type: 'door', wall: 'E', pos: 2000, w: 800 }] })), { none: [], area: 0, doors: 2, starts: 2 }, '위쪽·오른쪽 벽의 문');
  const w = M.walk(hall({ items: [{ def: 'long', x: 2100, z: 600 }] })); // 뒤쪽 모서리가 z = 400
  assert.ok(w.area > 1 && w.none.every(r => r.z + r.d <= 400), JSON.stringify(w.none.slice(0, 3)));
  assert.equal(area(hall({ items: [{ def: 'long', x: 2100, z: 900 }] })), 0, '틈 700');
});

test('통로 보기: 러그와 1800 이상에 건 것은 막지 않고, 1700에 건 것과 기둥은 막는다', () => {
  const at = (def, y) => area(hall({ items: [{ def, x: 2100, z: 1500, y }] }));
  assert.equal(at('rug', 0), 0);
  assert.equal(at('bar', 1800), 0);
  assert.ok(Math.abs(at('bar', 1700) - 4.2 * 1.2) < .01, String(at('bar', 1700))); // 가로막 위쪽(z < 1200)
  assert.ok(Math.abs(area(hall({ blocks: [{ x: 0, z: 1200, w: 4200, d: 600 }] })) - 4.2 * 1.2) < .01, '기둥');
});

test('통로 보기: 안쪽 벽 너머는 문이 900이면 닿고 500이면 못 지나간다, ㄱ자 방은 꺾인 쪽까지', () => {
  const room = door => M.walk(split({ openings: [{ type: 'door', wall: 'S', pos: 500, w: 900 }, ...(door ? [{ type: 'door', wall: 'W', at: 2100, ...door }] : [])] }));
  const shut = room();
  assert.ok(Math.abs(shut.area - 2.05 * 3.6) < .01 && shut.none.every(r => r.x >= 2150), String(shut.area)); // 벽 오른쪽 전체
  assert.equal(room({ pos: 1000, w: 900 }).area, 0);
  assert.equal(room({ pos: 1010, w: 600 }).area, 0, '600이면 칸에 안 맞아도 지나간다');
  assert.ok(room({ pos: 1010, w: 500 }).area >= shut.area, '500은 못 지나간다(문 자리 바닥도 안 닿음)');
  assert.equal(room({ pos: 1000, w: 900 }).starts, 1, '안쪽 벽의 문은 시작점이 아니다');
  assert.deepEqual(M.walk(L({ openings: [{ type: 'door', wall: 'S', at: 3600, pos: 1000, w: 900 }] })), { none: [], area: 0, doors: 1, starts: 1 });
});

test('통로 보기: 둘레 벽에 문이 없으면 칠하지 않고, 문 앞을 막으면 시작 못 해 방 전체가 안 닿는다', () => {
  assert.deepEqual(M.walk(hall({ openings: [{ type: 'window', wall: 'W', pos: 600, w: 1400 }] })), { none: [], area: 0, doors: 0, starts: 0 });
  assert.equal(M.walk(split({ openings: [{ type: 'door', wall: 'W', at: 2100, pos: 1000, w: 900 }] })).doors, 0, '안쪽 벽의 문뿐');
  const w = M.walk(hall({ items: [{ def: 'long', x: 1500, z: 3400 }] })); // 문 앞에 붙인 긴 장
  assert.deepEqual([w.doors, w.starts], [1, 0]);
  assert.ok(Math.abs(w.area - (4.2 * 3.6 - 3 * .4)) < .01, String(w.area));
});

test('통로 보기: 돌린 가구, 넓이 = 사각형 넓이 합, 10m 방 시간', () => {
  const p = example(); itemOf(p, '퀸 침대').rot = 30;
  const w = M.walk(M.sanitize(p));
  assert.ok(Number.isFinite(w.area) && w.none.every(r => [r.x, r.z, r.w, r.d].every(Number.isFinite) && r.w > 0 && r.d > 0));
  assert.ok(Math.abs(w.area - w.none.reduce((s, r) => s + r.w * r.d, 0) / 1e6) < 1e-9);
  const big = M.sanitize({ ...example(), room: { w: 10000, d: 10000, h: 2400 } });
  big.items = Array.from({ length: 10 }, (_, i) => ({ ...big.items[i % big.items.length], id: 'i' + i, x: 800 + i * 900, z: 1500 + (i % 3) * 3000, rot: i * 20 }));
  const t = performance.now(); M.walk(big);
  assert.ok(performance.now() - t < 500, String(performance.now() - t));
});

test('여러 집: 예전 배치는 첫 집 1층에서 위치와 없앤 벽을 유지하고 미배치 방은 그대로 남는다', () => {
  const a = M.sanitize({ room: {}, home: { x: -4100 } }), b = M.sanitize({ room: {}, home: {} });
  const old = { v: 6, projects: [a, b, example()] };
  old.openWalls = [M.housePlan(old).joins[0].seam];
  const store = M.initHouses(M.readStore(old)), h = M.housePlan(store);
  assert.equal(h.name, '집 1 · 1층'); assert.equal(h.x0, -4100);
  assert.equal(h.joins[0].open, true); assert.equal(store.projects[2].home, undefined);
  assert.equal(M.mergeStore(store, M.readStore(old)), 0);
  assert.equal(store.houses.length, 1); assert.equal(store.openWalls.length, 1);
});

test('여러 집: 같은 위치에 배치해도 방·벽·통로·내보내기가 층마다 독립적이고 복사본 변경이 원본에 닿지 않는다', async () => {
  const a = M.sanitize({ name: '아래 거실', room: {}, openings: [{ wall: 'N', pos: 600 }] }), b = M.sanitize({ room: {} });
  const store = M.initHouses({ projects: [a, b], library: [] }), first = M.currentLevel(store);
  M.placeRoom(store, a); M.placeRoom(store, b, a, 'E');
  const downstairs = M.housePlan(store);
  M.updateLevelWalls(store, downstairs, downstairs.joins[0]);
  M.addLevel(store, false, '다락');
  assert.equal(M.housePlan(store), null);
  const second = M.currentLevel(store), c = M.placeRoom(store, a);
  c.name = '윗방'; c.openings[0].pos = 1100;
  assert.notEqual(c.id, a.id); assert.equal(a.openings[0].pos, 600);
  assert.deepEqual(M.snapRoom(store.projects, c, 4100, 70), { level: second, x: 4100, z: 50 });
  assert.equal(M.snapRoom(store.projects, c, 10, 10).level, second);
  M.placeRoom(store, b, c, 'E');
  const upstairs = M.housePlan(store);
  assert.equal(upstairs.clash.size, 0); assert.equal(upstairs.joins.length, 1);
  assert.equal(upstairs.joins[0].open, false);
  assert.ok(M.walk(upstairs).area >= 12); assert.equal(M.walk(M.housePlan(store, first)).area, 0);
  assert.equal(M.exportNodes(upstairs)[0].name, '집 1 · 다락');
  assert.doesNotMatch(M.planSVG(upstairs), /아래 거실/);
  assert.match(M.mergeRooms(a, c), /같은 층/);
  assert.equal(M.reshapeRoom(c, { x: 2000, z: 1500, w: 2000, d: 1500 }, false).home.level, second);
  const pair = M.splitRoom(c, 'v', 2500, '옆방');
  assert.ok(pair.every(p => p.home.level === second)); assert.equal(M.mergeRooms(...pair).home.level, second);
  M.updateLevelWalls(store, upstairs, upstairs.joins[0]);
  M.addLevel(store, true, '새 집');
  assert.equal(M.housePlan(store), null);
  M.placeRoom(store, a); M.updateLevelWalls(store, M.housePlan(store));
  assert.equal(store.openWalls.length, 2);
  const restored = M.readStore(JSON.parse(M.dumpStore(store)));
  assert.equal(M.housePlan(restored).name, '새 집 · 1층');
  assert.equal(restored.houses[0].level, second);
  for (const level of [first, second]) {
    M.selectLevel(restored, level);
    assert.equal(M.housePlan(restored).joins[0].open, true);
  }
  assert.equal((await M.decodeShare(await M.encodeShare(c))).home, undefined);
});

test('여러 집: 집과 층을 삭제하면 그 안의 방만 배치에서 빠지고 마지막 집과 층은 남긴다', () => {
  const store = M.initHouses({ projects: [example()], library: [] });
  const a = M.placeRoom(store, store.projects[0]);
  M.addLevel(store, true, '다른 집');
  const b = M.placeRoom(store, a);
  M.addLevel(store, false, '지하');
  const c = M.placeRoom(store, b);
  M.removeLevel(store, false);
  assert.ok(a.home && b.home && !c.home);
  assert.equal(M.housePlan(store).rooms[0].id, b.id);
  M.removeLevel(store, true);
  assert.ok(a.home && !b.home && !c.home);
  M.removeLevel(store, true); M.removeLevel(store, false);
  assert.equal(store.houses.length, 1); assert.equal(store.projects.length, 3);
  assert.equal(M.housePlan(store).rooms[0].id, a.id);
});

test('여러 집 백업: 빈 층도 가져오고 같은 이름·층 id·방 id가 겹쳐도 배치가 섞이지 않는다', () => {
  const make = id => M.initHouses({ houses: [{ id, name: '우리 집', floors: [{ id: 'one', name: '1층' }] }],
    library: [], projects: [M.sanitize({ id: 'r', room: {}, home: {} })] });
  const store = make('a'), inc = make('b');
  M.addLevel(inc, false, '2층');
  const read = () => M.readStore(JSON.parse(M.dumpStore(inc)));
  assert.equal(M.mergeStore(store, read()), 1);
  assert.equal(M.mergeStore(store, read()), 0);
  assert.equal(store.houses.length, 2); assert.notEqual(store.houses[0].name, store.houses[1].name);
  assert.equal(M.housePlan(store).rooms.length, 1);
  const target = store.houses[1];
  M.selectLevel(store, target.level);
  assert.equal(M.housePlan(store), null);
  M.selectLevel(store, target.floors[0].id);
  assert.equal(M.housePlan(store).rooms.length, 1);
  assert.notEqual(store.projects[0].home.level, store.projects[1].home.level);
});

test('집 배치: 네 방향 모두 벽 하나 두께를 두고 붙으며, 음수 위치·끌기·겹침을 처리한다', () => {
  const a = M.sanitize({ room: { w: 4200, d: 3600 }, home: { x: -225, z: 25 } }), b = M.sanitize({ room: { w: 2100, d: 1700 } });
  const projects = [a, b];
  for (const [side, dx, dz, wall] of [['N', 0, -1800, 'S'], ['S', 0, 3700, 'N'], ['E', 4300, 0, 'W'], ['W', -2200, 0, 'E']]) {
    b.home = M.beside(b, a, side);
    assert.deepEqual(b.home, { x: a.home.x + dx, z: a.home.z + dz });
    assert.deepEqual(M.snapRoom(projects, b, b.home.x + 60, b.home.z - 30), b.home);
    const h = M.housePlan({ projects });
    assert.equal(h.clash.size, 0);
    assert.equal(h.joins.length, 1);
    assert.equal(M.connectingDoor(h.joins[0], b).wall, wall);
    const shared = M.wallBoxes(h.room, [], [], h.walls).filter(x => x.inner);
    assert.equal(shared.length, 1);
    assert.equal(Math.min(shared[0].w, shared[0].d), M.WT);
  }
  b.home = { x: a.home.x + a.room.w + M.WT - 1, z: 25 };
  assert.deepEqual(M.housePlan({ projects }).clash, new Set([a.id, b.id]));
  assert.deepEqual(M.sanitize({ room: {}, home: { x: '값', z: 1e20 } }).home, { x: 0, z: 1e5 });
});

test('집 연결문: 한쪽에서만 달아도 양쪽으로 통하고 맞은편의 같은 문은 겹쳐 그리지 않는다', () => {
  const a = M.sanitize({ room: {}, openings: [{ wall: 'N', pos: 1000 }], home: { x: 0, z: 0 } });
  const b = M.sanitize({ room: {}, home: { x: 4100, z: 500 } }), plan = () => M.housePlan({ projects: [a, b] });
  assert.ok(M.walk(plan()).area >= 12);
  const j = plan().joins[0], door = M.connectingDoor(j, b);
  assert.deepEqual(door, { wall: 'W', at: 0, pos: 800, w: 900 });
  b.openings.push(M.fixOpening(b.room, door));
  assert.equal(M.connectingDoor(plan().joins[0], a), null);
  const shared = plan().joins[0].ops[0];
  assert.deepEqual([shared.owner, shared.source], [b.id, b.openings[0].id], '다른 쪽에서 눌러도 원래 방의 문을 편집한다');
  assert.equal(M.walk(plan()).area, 0);
  assert.equal(M.walk(plan()).doors, 1, '방 사이의 문은 출발점이 아니다');
  a.openings.push(M.fixOpening(a.room, { wall: 'E', pos: 1300 }));
  assert.equal(plan().openings.length, 2);
  assert.equal(plan().openings[0].at, 4050);
  assert.ok(!plan().joins[0].invalid);
  b.home.z += 10;
  assert.ok(plan().joins[0].invalid, '서로 어긋나 겹친 문');
  b.home.z = 1800;
  assert.ok(plan().joins[0].invalid, '맞닿은 벽 끝에 걸친 문');
  assert.equal(M.connectingDoor(plan().joins[0], a), null);
});

test('공유 벽 없애기: 두 방과 바닥을 유지하고 통로·평면도·3D에서 벽과 문·창문만 뺀다', () => {
  const a = M.sanitize({ name: '거실', room: {}, home: { x: -4100, z: 300 }, openings: [{ wall: 'N', pos: 600 }, { wall: 'E', pos: 100, w: 500 }] });
  const b = M.sanitize({ name: '주방', room: {}, home: { x: 0, z: 300 }, openings: [{ type: 'window', wall: 'W', pos: 1600 }] });
  const store = { projects: [a, b], library: [] }, before = M.housePlan(store), raw = JSON.stringify(store.projects);
  assert.ok(M.walk(before).area >= 12, '좁은 연결문으로는 지나갈 수 없다');
  store.openWalls = M.openWallsOf(before, before.joins[0]);
  const h = M.housePlan(store);
  assert.deepEqual(h.rooms.map(r => [r.name, r.area]), [['거실', 12], ['주방', 12]]);
  assert.deepEqual(h.floors, before.floors);
  assert.equal(h.walls.length, 0);
  assert.equal(M.connectingDoor(h.joins[0], b), null);
  assert.deepEqual(h.openings.map(o => o.wall), ['N']);
  assert.equal(M.walk(h).area, 0);
  assert.doesNotMatch(M.planSVG(h), /#7db7d8/);
  assert.ok(!M.exportNodes(h)[0].boxes.some(b => b.inner));
  assert.equal(JSON.stringify(store.projects), raw);
  store.openWalls = M.openWallsOf(h, h.joins[0]);
  assert.deepEqual(M.housePlan(store), before, '벽을 복원하면 양쪽의 문·창문도 돌아온다');
});

test('공유 벽 없애기: ㄱ자에서 한 면씩 열고 두 면이 만난 모서리에 벽을 남기지 않는다', () => {
  const a = M.sanitize({ room: { parts: [{ w: 5000, d: 2000 }, { w: 2000, d: 5000 }] }, home: {}, blocks: [{ x: 1500, z: 1500 }] });
  const b = M.sanitize({ room: { w: 2900, d: 2900 }, home: { x: 2100, z: 2100 } });
  const store = { projects: [a, b] }, toggle = dir => {
    const h = M.housePlan(store);
    store.openWalls = M.openWallsOf(h, h.joins.find(j => j.seam.dir === dir));
    return M.housePlan(store);
  };
  assert.deepEqual(toggle('h').walls.map(w => w.dir), ['v']);
  store.projects.reverse();
  const both = toggle('v');
  assert.equal(both.walls.length, 0); assert.equal(M.segs(both.room).length, 4);
  assert.deepEqual(both.blocks, a.blocks);
  assert.equal(M.mergeRooms(a, b).room.parts.length, 1);
  assert.deepEqual(toggle('h').walls.map(w => w.dir), ['h']);
  assert.equal(toggle('v').walls.length, 2);
});

test('공유 벽 없애기: 네 방이 만나는 곳에서 남겨 둔 두 벽 사이에 틈을 내지 않는다', () => {
  const projects = [[0, 0], [4100, 0], [0, 3100], [4100, 3100]].map(([x, z]) => M.sanitize({ room: {}, home: { x, z } }));
  const { joins } = M.housePlan({ projects }), openWalls = joins.filter(j => j.seam.dir === 'v').map(j => j.seam);
  const two = M.housePlan({ projects, openWalls });
  assert.equal(two.walls.length, 2);
  assert.ok(M.exportNodes(two)[0].boxes.some(b => b.name === '벽' && b.x === 4000 && b.z === 3000));
  const all = M.housePlan({ projects, openWalls: joins.map(j => j.seam) });
  assert.equal(all.walls.length, 0); assert.deepEqual(M.cells(all.room).out, []);
});

test('공유 벽 없애기: 전체 백업의 방 id 변경·순서·다른 방 이동에 영향받지 않고 다른 이웃에게 넘어가지 않는다', () => {
  const a = M.sanitize({ name: '거실', home: { x: -1000, z: -500 }, room: {} });
  const b = M.sanitize({ name: '주방', home: { x: -1000, z: 2600 }, room: {} });
  const store = { projects: [a, b], library: [] }, h = M.housePlan(store);
  store.openWalls = M.openWallsOf(h, h.joins[0]);
  const raw = JSON.parse(M.dumpStore(store)), restore = () => M.readStore(raw);
  assert.equal(M.housePlan(restore()).walls.length, 0);
  const dest = { projects: [M.sanitize({ ...a, home: { x: -9000, z: -10000 } })], library: [] };
  assert.equal(M.mergeStore(dest, restore()), 2);
  assert.equal(M.mergeStore(dest, restore()), 0);
  assert.equal(dest.openWalls.length, 1); assert.equal(M.housePlan(dest).walls.length, 0);
  assert.notEqual(dest.projects[1].id, a.id);
  dest.projects[1].home = undefined; dest.projects[0].home = a.home;
  assert.equal(M.housePlan(dest).walls.length, 1);
  assert.equal(M.housePlan(M.readStore({ ...raw, openWalls: [null, {}, { ...raw.openWalls[0], s1: '값' }] })).walls.length, 1);
  assert.equal(M.housePlan(M.readStore({ ...raw, v: 5, openWalls: undefined })).walls.length, 1);
});

test('공유 벽 없애기: 열린 구간에서 분할한 새 방은 이웃과 통하며 새로 생긴 벽은 닫혀 있다', () => {
  const a = M.sanitize({ name: '거실', room: {}, home: {} }), b = M.sanitize({ name: '주방', room: {}, home: { x: 4100 } });
  const h = M.housePlan({ projects: [a, b] }), open = M.openWallsOf(h, h.joins[0]);
  const split = M.splitRoom(a, 'h', 1400, '식당'), parts = M.housePlan({ projects: [...split, b], openWalls: M.editedWalls(open, a, split) });
  assert.equal(parts.joins.length, 3);
  assert.deepEqual(parts.walls.map(w => w.dir), ['h']);
  assert.equal(M.openWallsOf(parts).length, 2);
  const merged = M.mergeRooms(split[1], split[0]), walls = M.editedWalls(M.openWallsOf(parts), split[1], merged, split[0]);
  const again = M.housePlan({ projects: [merged, b], openWalls: walls });
  assert.equal(again.walls.length, 0); assert.equal(M.openWallsOf(again).length, 1);
});

test('집 배치: ㄱ자 방의 빈 곳에 넣으면 두 면이 이어지고 창문이 있는 구간은 피한다', () => {
  const a = M.sanitize({ room: { parts: [{ x: 0, z: 0, w: 5000, d: 2000 }, { x: 0, z: 0, w: 2000, d: 5000 }] }, home: {},
    openings: [{ type: 'window', wall: 'S', at: 2000, pos: 2100, w: 1800 }] });
  const b = M.sanitize({ room: { w: 2900, d: 2900 }, home: { x: 2100, z: 2100 } });
  const h = M.housePlan({ projects: [a, b] });
  assert.equal(h.clash.size, 0);
  assert.equal(h.rooms[0].area, 16);
  assert.equal(h.joins.length, 2);
  assert.deepEqual(M.connectingDoor(h.joins.find(j => j.s.wall === 'S'), b), { wall: 'N', at: 0, pos: 1900, w: 900 });
  assert.equal(h.openings[0].at, 2050);
});

test('집 전체 평면도·3D·백업: 원본을 보존하며 가구와 구조를 옮기고 방 단독 링크는 위치를 빼고 보낸다', async () => {
  const a = example(), b = M.sanitize({ ...a, id: 'copy', name: '거실 <&>', room: { ...a.room, floor: '#abc123' },
    walls: [{ dir: 'h', x: 100, z: 200, len: 800 }], blocks: [{ x: 300, z: 500 }] });
  const store = { projects: [a, b, M.newProject('다른 방', false, a.library)], library: a.library };
  assert.equal(M.housePlan(store), null);
  a.home = { x: -4300, z: 0 }; b.home = { x: 0, z: 0 };
  const before = M.dumpStore(store), h = M.housePlan(store), e = M.exportNodes(h), svg = M.planSVG(h);
  assert.equal(h.room.w, 8500);
  assert.deepEqual([h.items[6].x, h.blocks[0].x, h.walls[0].x], [a.items[0].x + 4300, 4600, 4400]);
  assert.equal(new Set(h.items.map(i => i.id)).size, 12);
  assert.equal(e.length, 13); assert.equal(e[7].x, h.items[6].x);
  assert.match(svg, /거실 &#60;&#38;&#62;/); assert.match(svg, /#abc123/); assert.match(svg, /8500/);
  assert.doesNotMatch(svg, /다른 방|<&>/);
  assert.equal(M.dumpStore(store), before);
  const restored = M.readStore(JSON.parse(before));
  assert.deepEqual(M.housePlan(restored).rooms, h.rooms);
  assert.equal(M.mergeStore(store, restored), 0);
  assert.equal((await M.decodeShare(await M.encodeShare(a))).home, undefined);
  assert.equal(M.readStore({ v: 4, projects: [example()] }).projects[0].home, undefined);
});

test('집에 놓인 방을 고치면 새 치수·가구가 반영되고, 집에서 빼도 방은 남는다', () => {
  const a = example(), b = M.newProject('다른 방', false, a.library);
  const s = { projects: [a, b], library: a.library };
  a.home = M.beside(a); b.home = M.beside(b, a, 'S');
  assert.equal(M.housePlan(s).joins[0].ops.length, 1);
  s.library = s.library.filter(d => d.name !== '책상');
  b.room.d = 2500;
  s.projects[1] = M.sanitize(b);
  const h = M.housePlan(s);
  assert.equal(h.room.d, 6200);
  assert.equal(h.items.length, a.items.length - 1, '다른 방에서 지운 공용 설계는 도면에서도 빠진다');
  assert.doesNotMatch(M.planSVG(h), /NaN|undefined/);
  delete a.home;
  assert.equal(M.housePlan(s).rooms.length, 1);
  assert.equal(s.projects.length, 2);
  assert.equal(a.openings.length, 2);
});

test('집 모양 편집: 모서리와 벽 가운데를 빼서 ㄱ자·ㄷ자를 만들고 다시 채운다', () => {
  const p = M.sanitize({ room: { w: 4000, d: 3000 }, home: { x: -100, z: 700 } });
  const cut = { x: 1000, z: 0, w: 2000, d: 1600 }, area = r => M.housePlan({ projects: [r] }).rooms[0].area;
  const elbow = M.reshapeRoom(p, { ...cut, x: 2000 }, false), u = M.reshapeRoom(p, cut, false);
  assert.equal(area(elbow), 8.8); assert.equal(area(u), 8.8);
  assert.equal(M.segs(elbow.room).length, 6); assert.equal(M.segs(u.room).length, 8);
  assert.deepEqual(M.splitBand(u.room, 'v', 2000), [{ x: 1950, z: 1600, w: 100, d: 1400 }]);
  const halves = M.splitRoom(u, 'v', 2000, '오른쪽');
  assert.equal(M.housePlan({ projects: halves }).joins.length, 1);
  assert.deepEqual(M.segs(M.mergeRooms(...halves).room), M.segs(u.room));
  assert.match(M.splitRoom(u, 'h', 1000), /끊어/);
  assert.ok(!M.inside(u.room, 2500, 300) && M.inside(u.room, 3400, 300));
  assert.deepEqual(M.roomPoint(p.room, 3930, 1123), { x: 4000, z: 1100 });
  assert.deepEqual(M.sanitize(JSON.parse(JSON.stringify(u))), u);
  const filled = M.reshapeRoom(u, cut, true);
  assert.equal(area(filled), 12); assert.equal(filled.room.parts.length, 1);
  assert.match(M.reshapeRoom(p, { ...cut, d: 3000 }, false), /끊어/);
  assert.match(M.reshapeRoom(p, { ...cut, x: 4000, z: 3000 }, true), /끊어/);
  assert.match(M.reshapeRoom(p, { ...cut, w: 0 }, true), /양의 정수/);
  assert.equal(area(M.reshapeRoom(p, { ...cut, x: 3500, w: 1000 }, false)), 11.2);
  assert.equal(area(p), 12);
});

test('집 모양 편집: 왼쪽으로 늘려도 가구·기둥·벽·창문·밑그림의 집 좌표가 그대로다', () => {
  const p = M.sanitize({ room: {}, home: { x: 100, z: 500 }, bg: { src: 'data:image/png;base64,AAAA', x: -15.5 },
    library: [{ id: 'a', kind: 'box' }], items: [{ def: 'a', x: 500, z: 750 }], blocks: [{ x: 3000, z: 1600 }],
    walls: [{ dir: 'h', x: 1000, z: 1000, len: 1500 }], openings: [{ wall: 'N', type: 'window', pos: 1200 }, { wall: 'E', pos: 1000 }] });
  const box = { x: -1300, z: 900, w: 1400, d: 1200 }, q = M.reshapeRoom(p, box, true);
  assert.equal(q.home.x, -1200); assert.equal(q.room.w, 5300);
  assert.deepEqual([q.items[0].x, q.blocks[0].x, q.walls[0].x, q.openings[0].pos, q.openings[1].at, q.bg.x], [1800, 4300, 2300, 2500, 5300, 1284.5]);
  assert.match(M.reshapeRoom(p, { ...box, x: 0, z: 0, w: 800 }, false), /가구/);
  assert.match(M.reshapeRoom(p, { ...box, x: 2500, z: 1200 }, false), /기둥/);
  assert.match(M.reshapeRoom(p, { ...box, x: 1100, z: 0, d: 600 }, false), /문이나 창문/);
  assert.equal(p.items[0].x, 500);
});

test('방 분할과 병합: 두 방향 모두 집 외곽, 기존 문·창, 가구, 기둥을 보존하고 공유 벽과 연결문만 없앤다', () => {
  const p = M.sanitize({ name: '거실', room: { w: 5000, d: 4000 }, home: { x: -500, z: 250 }, library: [{ id: 'd', kind: 'box' }],
    items: [{ id: 'i', def: 'd', x: 500, z: 500 }, { id: 'j', def: 'd', x: 4300, z: 3450, rot: 45, y: 50 }],
    blocks: [{ x: 3900, z: 2600 }], openings: [{ wall: 'N', pos: 800 }, { wall: 'S', type: 'window', pos: 3200 }] });
  const original = JSON.stringify(p);
  for (const dir of ['v', 'h']) {
    const [a, b] = M.splitRoom(p, dir, 2100, '작은 방');
    assert.deepEqual([a.id, a.name, b.name], [p.id, '거실', '작은 방']); assert.notEqual(b.id, p.id);
    assert.deepEqual(b.home, dir === 'v' ? { x: 1650, z: 250 } : { x: -500, z: 2400 });
    assert.deepEqual([a.items.length, b.items.length, b.blocks.length, b.openings.length], [1, 1, 1, 1]);
    const store = { projects: [a, b], library: p.library }, h = M.housePlan(store);
    assert.deepEqual([h.room.w, h.room.d, h.joins.length, h.clash.size], [5000, 4000, 1, 0]);
    b.openings.push(M.fixOpening(b.room, M.connectingDoor(h.joins[0], b)));
    const restored = M.readStore(JSON.parse(M.dumpStore(store)));
    assert.equal(M.housePlan(restored).joins[0].ops.length, 1);
    const q = M.mergeRooms(...restored.projects);
    assert.equal(q.room.parts.length, 1); assert.equal(q.walls.length, 0);
    assert.deepEqual([q.name, q.home, q.items, q.blocks, q.openings], [p.name, p.home, p.items, p.blocks, p.openings]);
  }
  assert.equal(JSON.stringify(p), original);
});

test('방 분할: 안쪽 벽의 문을 양쪽 중 열리는 쪽으로 옮기고 가로지르는 벽만 자른다', () => {
  const p = M.sanitize({ room: {}, home: {}, walls: [{ dir: 'v', x: 2000, z: 0 }, { dir: 'h', x: 0, z: 2300 }],
    openings: [{ wall: 'W', at: 2000, pos: 700 }, { wall: 'S', at: 2300, pos: 300 }] });
  const [a, b] = M.splitRoom(p, 'v', 2000, '옆방');
  assert.deepEqual([a.walls[0].len, b.walls[0].len, b.walls[0].x], [1950, 1950, 0]);
  assert.deepEqual([a.openings[0].at, b.openings[0].at, b.openings[0].wall], [2300, 0, 'W']);
  const h = M.housePlan({ projects: [a, b] });
  assert.equal(h.joins[0].ops[0].pos, 700);
  assert.deepEqual(M.mergeRooms(a, b).walls, [p.walls[1]]);
  assert.match(M.splitRoom(p, 'v', 650), /문이나 창문/);
  assert.match(M.splitRoom(p, 'v', 2050), /안쪽 벽/);
  assert.match(M.splitRoom(p, 'v', 200), /500mm/);
});

test('방 병합: 어긋난 두 방의 외곽과 중복 id를 처리하고, 떨어진 방과 가구를 자르는 분할은 거절한다', () => {
  const a = M.sanitize({ ...example(), home: { x: 0, z: 0 } }), b = M.sanitize({ ...a, id: 'b', home: { x: 0, z: 3700 } });
  assert.match(M.splitRoom(a, 'v', 1500), /가구/);
  a.room.floor = '#884433'; a.room.snap = 10; b.room.h = 2800;
  const q = M.mergeRooms(a, b);
  assert.deepEqual([q.room.floor, q.room.snap, q.room.h], ['#884433', 10, 2800]);
  assert.equal(q.items.length, 12); assert.equal(new Set(q.items.map(i => i.id)).size, 12);
  assert.equal(q.openings.length, 3);
  b.home.x = 1300;
  const shifted = M.mergeRooms(a, b);
  assert.match(shifted, /공유 벽에 걸친/);
  b.home.x = 800;
  const joined = M.mergeRooms(a, b);
  assert.deepEqual([joined.room.w, joined.room.d, joined.items[6].x, joined.items[6].z], [5000, 7300, a.items[0].x + 800, a.items[0].z + 3700]);
  b.home.z += 500;
  assert.match(M.mergeRooms(a, b), /공유 벽이 있는/);
});

// DXF를 (코드, 값) 쌍으로 읽어 도형마다 { type, layer, v: { 코드: [값...] } }로. 꼭짓점은 앞 POLYLINE의 pts에 모은다
const readDXF = s => {
  const L = s.split('\r\n'), ents = [];
  assert.ok(/^[\x20-\x7e\r\n]*$/.test(s) && !/NaN|Infinity|undefined/.test(s), 'ASCII만, 깨진 수 없음');
  assert.equal(L.pop(), ''); assert.equal(L.length % 2, 0); assert.deepEqual(L.slice(-2), ['0', 'EOF']);
  for (let i = L.indexOf('ENTITIES') + 1; L[i + 1] !== 'ENDSEC'; i += 2) {
    assert.match(L[i], /^\d+$/);
    if (L[i] === '0') ents.push({ type: L[i + 1], v: {} }); else (ents.at(-1).v[L[i]] ||= []).push(L[i + 1]);
  }
  const out = [], n = (e, k) => +e.v[k][0];
  for (const e of ents) { e.layer = e.v[8][0]; if (e.type === 'VERTEX') out.at(-1).pts.push([n(e, 10), n(e, 20)]); else if (e.type !== 'SEQEND') out.push(Object.assign(e, { pts: e.type === 'LINE' ? [[n(e, 10), n(e, 20)], [n(e, 11), n(e, 21)]] : [] })); }
  for (const l of new Set(out.map(e => e.layer))) assert.ok(s.includes(`\r\nLAYER\r\n2\r\n${l}\r\n`), '쓴 층은 표에 있다: ' + l);
  return out;
};
const on = (list, layer) => list.filter(e => e.layer === layer), sized = e => [0, 1].map(k => Math.max(...e.pts.map(p => p[k])) - Math.min(...e.pts.map(p => p[k])));

test('DXF 판재 배치도: 조각이 제 치수의 닫힌 선이고 원판마다 원점에서 쌓인다, 이름의 줄바꿈은 구조를 못 깬다', () => {
  const o = M.cutOpts(), groups = M.nest([{ L: 1200, W: 600, T: 18, color: '#d8b98b', name: '옆판\n0\r\nEOF', n: 5 }], o), d = readDXF(M.nestDXF(groups, o));
  assert.deepEqual([on(d, 'SHEET').length, on(d, 'CUT').length], [2, 5]);
  assert.ok(on(d, 'CUT').every(e => e.type === 'POLYLINE' && e.v[70][0] === '1' && sized(e).join() === '1200,600'));
  assert.deepEqual(on(d, 'SHEET').map(e => e.pts[0]), [[0, 0], [0, -1420]]);
  assert.deepEqual(on(d, 'CUT')[0].pts[3], [0, 1220], '첫 조각은 원판 왼쪽 위');
  assert.ok(on(d, 'TEXT').some(e => e.v[1][0] === '\\U+C606\\U+D310 0  EOF 1200\\U+00D7600'));
  assert.deepEqual(readDXF(M.nestDXF([], o)), [], '놓을 조각이 없어도 열리는 파일');
});

test('DXF 도면: 가려진 선은 HIDDEN, 겹친 선은 하나로, 전체 치수', () => {
  const draw = (...parts) => readDXF(M.drawingDXF({ name: 'a', kind: 'custom', parts: parts.map(M.part) })), len = list => list.reduce((s, { pts: [a, b] }) => s + Math.hypot(a[0] - b[0], a[1] - b[1]), 0);
  const big = { w: 200, d: 10, h: 200 };
  assert.equal(len(on(draw(big, { w: 100, d: 100, h: 100, z: 10 }), 'HIDDEN')), 0, '앞 상자의 변과 겹친 판의 변은 보이는 선이다');
  assert.equal(len(on(draw({ ...big, z: 50 }, { w: 100, d: 50, h: 20, x: 50, y: 90 }), 'HIDDEN')), 240, '앞판에 가린 가로대는 정면도에서 둘레가 통째로 점선');
  // 맞붙은 상자 둘: 그림마다 바깥 변은 이어진 한 줄, 맞닿은 변은 한 번만
  const two = on(draw({ w: 100, d: 100, h: 100 }, { w: 100, d: 100, h: 100, x: 100 }), 'OUTLINE');
  assert.deepEqual([two.length, len(two)], [5 + 5 + 4, 2 * (400 + 300) + 400]);
  const all = draw(big); assert.deepEqual(on(all, 'DIM').filter(e => e.type === 'TEXT').map(e => e.v[1][0]), ['200', '200', '10']);
  for (const d of CATALOG) readDXF(M.drawingDXF(d));
  readDXF(M.drawingDXF({ name: '빈 가구', kind: 'custom', parts: [] }));
});

test('DXF 평면도: 방 안쪽 모서리가 원점이고 벽은 이어진 윤곽선, 가구·문·치수가 층마다 있다', () => {
  const p = example(), d = readDXF(M.planDXF(p)), wall = on(d, 'WALL').flatMap(e => e.pts), { w, d: D } = p.room;
  const r = k => [Math.min(...wall.map(q => q[k])), Math.max(...wall.map(q => q[k]))];
  assert.deepEqual([r(0), r(1)], [[-100, w + 100], [-100, D + 100]], '바깥 면까지');
  assert.deepEqual([on(d, 'FURNITURE').length, on(d, 'DOOR').length, on(d, 'WINDOW').length], [p.items.length, 1, 1]);
  const bare = M.sanitize({ ...p, openings: [], items: [] }); // 개구부가 없으면 벽은 안팎 사각형 둘: 모서리에서 벽끼리 만나는 선이 없다
  assert.equal(on(readDXF(M.planDXF(bare)), 'WALL').length, 8);
  const bed = p.items[1], f = on(d, 'FURNITURE').find(e => sized(e).join() === [M.shape(p, bed).b.W, M.shape(p, bed).b.D].join());
  assert.ok(f.pts.some(q => q[1] === D - (bed.z - M.shape(p, bed).b.D / 2)), '평면도 아래(z+)가 DXF의 아래(y−)');
});

test('GLB: 청크 구조, 색, 꼭짓점이 모델과 같은 자리(m)에 있고 면이 바깥을 향한다', () => {
  const read = u8 => { const v = new DataView(u8.buffer), n = v.getUint32(12, true); assert.deepEqual([v.getUint32(0, true), v.getUint32(4, true), v.getUint32(8, true), u8.length % 4], [0x46546c67, 2, u8.length, 0]); return { j: JSON.parse(new TextDecoder().decode(u8.subarray(20, 20 + n))), v, bin: 28 + n }; };
  const p = example(), nodes = M.exportNodes(p), { j } = read(M.toGLB(nodes));
  assert.equal(j.scenes[0].nodes.length, nodes.length);
  assert.equal(j.nodes.length, nodes.reduce((s, n) => s + 1 + n.boxes.length, 0));
  assert.ok(j.nodes.some(n => n.name === '옷장'));
  const rot = ([x, y, z, w], a) => { const t = [2 * (y * a[2] - z * a[1]), 2 * (z * a[0] - x * a[2]), 2 * (x * a[1] - y * a[0])]; return [a[0] + w * t[0] + y * t[2] - z * t[1], a[1] + w * t[1] + z * t[0] - x * t[2], a[2] + w * t[2] + x * t[1] - y * t[0]]; };
  const near = (a, b) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 2e-6, `${a} ≠ ${b}`));
  const box = { name: '판', w: 100, d: 20, h: 10, x: 30, y: 40, z: 50, rx: 20, ry: 35, rz: -50, color: '#ff8000' }, one = read(M.toGLB([{ name: 'a', x: 1000, y: 200, z: 3000, rot: 30, boxes: [box] }])), [leaf, root] = one.j.nodes;
  const R = M.rotOf(box), co = Math.cos(M.DEG * 30), si = Math.sin(M.DEG * 30), P = i => [0, 1, 2].map(k => one.v.getFloat32(one.bin + (i * 3 + k) * 4, true)), seen = new Set();
  for (let i = 0; i < 24; i++) {
    const q = P(i), got = rot(root.rotation, rot(leaf.rotation, q.map((x, k) => x * leaf.scale[k])).map((x, k) => x + leaf.translation[k])).map((x, k) => x + root.translation[k]);
    const s = [q[0] * 100, q[1] * 10, q[2] * 20], [x, y, z] = R.map((r, k) => r[0] * s[0] + r[1] * s[1] + r[2] * s[2] + [80, 45, 60][k]);
    near(got, [1000 + x * co + z * si, 200 + y, 3000 - x * si + z * co].map(v => v / 1000)); seen.add(q.join());
  }
  assert.equal(seen.size, 8);
  for (let t = 0; t < 12; t++) {
    const k = [0, 1, 2].map(i => one.v.getUint16(one.bin + 576 + (t * 3 + i) * 2, true)), [A, B, C] = k.map(P), N = [0, 1, 2].map(i => one.v.getFloat32(one.bin + 288 + (k[0] * 3 + i) * 4, true)), a = B.map((x, i) => x - A[i]), b = C.map((x, i) => x - A[i]);
    near([a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], N); assert.ok(N.reduce((s, x, i) => s + x * A[i], 0) > 0);
  }
  assert.deepEqual(one.j.materials[0].pbrMetallicRoughness.baseColorFactor, [1, .21586, 0, 1], '선형 색');
  assert.equal(read(M.toGLB(M.exportNodes(null, { name: '빈 가구', kind: 'custom', parts: [] }))).j.meshes, undefined);
});

test('zip: 표준 압축 풀기로 이름과 내용이 그대로 나온다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'funmodel-')), file = join(dir, 'a.zip'), text = M.toDAE(M.exportNodes(example())) + '한글';
  try {
    writeFileSync(file, M.zip('침실_예시.dae', text));
    const read = 'import sys, zipfile; z = zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; sys.stdout.buffer.write((z.namelist()[0] + "\\n").encode() + z.read(z.namelist()[0]))';
    assert.equal(execFileSync('python3', ['-c', read, file], { encoding: 'utf8', maxBuffer: 1e8 }), '침실_예시.dae\n' + text);
  } finally { rmSync(dir, { recursive: true }); }
});
