// 순수 모델: 가구 생성기, 간섭 판정, 재단 목록, DAE·GLB·DXF. DOM·three.js에 기대지 않는다(node로 테스트).
// 단위 mm. 방: x→오른쪽, z→평면도 아래, y↑. 가구 로컬: 부품 x,y,z = 최소 모서리, z는 뒤(0)→앞(+).
// 배치: item.x,z = 발자국 중심, rot(도)는 y축 회전(0° = 앞면이 +z, 90° = 앞면이 +x).

export const DEG = Math.PI / 180, WT = 100; // WT: 벽 두께(방 치수 바깥쪽으로 붙는다)
export const uid = () => Math.random().toString(36).slice(2, 10);
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const num = (v, d, a, b) => clamp(v !== null && v !== '' && Number.isFinite(+v) ? Math.round(+v) : d, a, b);
const real = (v, d, a, b) => clamp(v !== null && v !== '' && Number.isFinite(+v) ? +v : d, a, b); // num과 같되 반올림하지 않는다
const hex = v => (/^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null);
const str = (v, d) => String(v ?? d).slice(0, 60) || d;

const c = { ply: '#d8b98b', oak: '#b88a5b', walnut: '#6b4a34', white: '#f0eee8', gray: '#9aa1a8', black: '#2d3035', fabric: '#7f909e', linen: '#ece8de', metal: '#c8cdd2', rug: '#c5b59f' };
export const COLORS = [['자작합판', c.ply], ['오크', c.oak], ['월넛', c.walnut], ['화이트', c.white], ['그레이', c.gray], ['블랙', c.black], ['패브릭', c.fabric], ['린넨', c.linen], ['금속', c.metal], ['러그', c.rug]];

/* ---------- 가구 생성기: 치수 → 직육면체 부품 목록. hw = 재단 목록에서 빼는 부품(손잡이·쿠션), role = 문(경첩 쪽 L·R)·서랍 앞판 ---------- */
const ROLES = ['doorL', 'doorR', 'drawer'];
const P = (name, w, d, h, x, y, z, color, hw, role) => ({ name, w: Math.max(1, Math.round(w)), d: Math.max(1, Math.round(d)), h: Math.max(1, Math.round(h)), x: Math.round(x), y: Math.round(y), z: Math.round(z), color, hw, role });
const BACK = 6; // 뒷판·서랍 바닥판 두께

function carcassDims(p) {
  const T = Math.min(p.T, Math.floor(Math.min(p.W, p.H) / 4)), pl = clamp(p.plinth, 0, p.H - 2 * T - 20);
  return { T, pl, iw: p.W - 2 * T, y0: pl + T, y1: p.H - T };
}
function carcass(p, out, dims = carcassDims(p)) { // 옆판 2 + 상·하판 + 뒷판 + 걸레받이
  const { W, D, H, C } = p, { T, pl, iw } = dims;
  out.push(P('옆판 1', T, D, H, 0, 0, 0, C), P('옆판 2', T, D, H, W - T, 0, 0, C), P('상판', iw, D, T, T, H - T, 0, C), P('하판', iw, D, T, T, pl, 0, C),
    P('뒷판', iw, BACK, H - pl - 2 * T, T, pl + T, 0, C));
  if (pl > 0) out.push(P('걸레받이', iw, T, pl, T, 0, D - T - 20, C));
  return dims;
}
function cabinet(p) {
  const out = [], { W, D, H } = p, { T, pl, iw, y0, y1 } = carcass(p, out), g = 3;
  const gap = (y1 - y0 - p.shelves * T) / (p.shelves + 1);
  if (gap > 0) for (let i = 0; i < p.shelves; i++) out.push(P(`선반 ${i + 1}`, iw, D - BACK - 10, T, T, y0 + gap * (i + 1) + T * i, BACK, p.C));
  const n = p.doors, dw = (W - g * (n + 1)) / n, dh = H - pl - 2 * g, hh = Math.min(160, dh / 3);
  const hy = Math.min(Math.max(1000 - hh / 2, pl + g + 40), pl + g + dh - hh - 40); // 손잡이는 바닥 1m 근처, 낮은 장은 문 위쪽
  for (let i = 0; i < n; i++) {
    const x = g + i * (dw + g);
    out.push(P(`문 ${i + 1}`, dw, T, dh, x, pl + g, D, p.C2, false, i % 2 ? 'doorR' : 'doorL' /* 손잡이 반대쪽이 경첩 */), P(`손잡이 ${i + 1}`, 12, 22, hh, i % 2 ? x + 28 : x + dw - 40, hy, D + T, c.black, true));
  }
  return out;
}
function drawerLayout(p) {
  const dims = carcassDims(p), g = 3, n = p.rows, minBodyH = 30, clearance = 40;
  const fh = (p.H - dims.pl - g * (n + 1)) / n, bh = fh - clearance, bw = dims.iw - 26 /* 레일 13mm×2 */, bd = p.D - BACK - 20;
  const fixes = [], minWidth = 2 * p.T + 26 + 61;
  if (bw <= 60) fixes.push(`가로를 ${minWidth}mm 이상으로 늘리세요.`);
  if (bd <= 60) fixes.push(`깊이를 ${BACK + 20 + 61}mm 이상으로 늘리세요.`);
  if (bh <= minBodyH) {
    const perRow = clearance + minBodyH + g, space = n * perRow + g + 1;
    const maxRows = Math.floor((p.H - dims.pl - g - 1) / perRow), height = p.plinth + space;
    // 높이를 키울 때 걸레받이와 판재 두께의 상한이 함께 바뀌는 것도 반영한다.
    const keepPlinth = height <= KINDS.drawers.fields.find(f => f.k === 'H').max;
    const targetH = keepPlinth ? height : Math.max(p.H, space);
    if (keepPlinth) fixes.push(`높이를 ${height}mm 이상으로 늘리세요.`);
    else if (p.H >= space) fixes.push(`걸레받이를 ${p.H - space}mm 이하로 낮추세요.`);
    else fixes.push(`걸레받이를 0mm로 낮추고 높이를 ${space}mm 이상으로 늘리세요.`);
    if (bw > 60 && carcassDims({ ...p, H: targetH }).iw - 26 <= 60) fixes.push(`이 높이에서는 가로도 ${minWidth}mm 이상으로 늘리세요.`);
    if (maxRows >= 1) fixes.push(`또는 서랍을 ${maxRows}단 이하로 줄이세요.`);
  }
  return { ...dims, g, fh, bh, bw, bd, issue: fixes.length ? '서랍 몸통을 만들 공간이 부족합니다. ' + fixes.join(' ') : '' };
}
function drawers(p) {
  const out = [], { W, D, C, C2 } = p, dims = drawerLayout(p), { T, pl, g, fh, bw, bd, bh } = dims, n = p.rows, bt = 15, x = T + 13, z = D - bd;
  carcass(p, out, dims);
  for (let i = 0; i < n; i++) {
    const y = pl + g + i * (fh + g), k = n - i, by = Math.max(y + 20, pl + T + 2), hw = Math.min(160, W * .3);
    out.push(P(`서랍 앞판 ${k}`, W - 2 * g, T, fh, g, y, D, C2, false, 'drawer'), P(`손잡이 ${k}`, hw, 22, 12, (W - hw) / 2, y + fh * .6, D + T, c.black, true));
    if (!dims.issue) out.push(
      P(`서랍 옆판 ${k}`, bt, bd, bh, x, by, z, C), P(`서랍 옆판 ${k}`, bt, bd, bh, x + bw - bt, by, z, C),
      P(`서랍 앞뒤판 ${k}`, bw - 2 * bt, bt, bh, x + bt, by, z, C), P(`서랍 앞뒤판 ${k}`, bw - 2 * bt, bt, bh, x + bt, by, D - bt, C),
      P(`서랍 바닥판 ${k}`, bw - 2 * bt, bd - 2 * bt, BACK, x + bt, by, z + bt, C));
  }
  return out;
}
function table(p) {
  const { W, D, H, C, C2 } = p, t = Math.min(p.top, H - 50), L = Math.min(p.leg, W / 3, D / 3), ins = clamp(p.inset, 0, Math.min(W, D) / 2 - L);
  const a = clamp(p.apron, 0, H - t - 50), lh = H - t, x1 = W - ins - L, z1 = D - ins - L, out = [P('상판', W, D, t, 0, lh, 0, C)];
  [[ins, ins], [x1, ins], [ins, z1], [x1, z1]].forEach(([x, z], i) => out.push(P(`다리 ${i + 1}`, L, L, lh, x, 0, z, C2)));
  if (a > 0) {
    const at = Math.min(20, L), o = (L - at) / 2, y = lh - a, fw = x1 - ins - L, sd = z1 - ins - L;
    out.push(P('에이프런 1', fw, at, a, ins + L, y, ins + o, C2), P('에이프런 2', fw, at, a, ins + L, y, z1 + o, C2),
      P('옆 에이프런 1', at, sd, a, ins + o, y, ins + L, C2), P('옆 에이프런 2', at, sd, a, x1 + o, y, ins + L, C2));
  }
  return out;
}
const bed = ({ W, D, frame, mat, head, C, C2 }) => [P('헤드보드', W, 50, Math.max(head, frame + mat), 0, 0, 0, C), P('프레임', W, D - 50, frame, 0, 0, 50, C), P('매트리스', W - 40, D - 90, mat, 20, frame, 70, C2, true)];
function sofa(p) {
  const { W, D, H, C } = p, a = Math.min(p.arm, W / 4), s = clamp(p.seat, 200, H - 100), bd = Math.min(220, D / 3);
  return [P('팔걸이 1', a, D, Math.min(H - 100, s + 200), 0, 0, 0, C), P('팔걸이 2', a, D, Math.min(H - 100, s + 200), W - a, 0, 0, C), P('등받이', W - 2 * a, bd, H, a, 0, 0, C),
    P('좌판 받침', W - 2 * a, D - bd, s - 150, a, 0, bd, C), P('방석', W - 2 * a, D - bd, 150, a, s - 150, bd, p.C2, true)];
}
function chair(p) {
  const { W, D, H, C } = p, s = clamp(p.seat, 100, H - 100), L = 35, st = 25, out = [];
  [[0, 0], [W - L, 0], [0, D - L], [W - L, D - L]].forEach(([x, z], i) => out.push(P(`다리 ${i + 1}`, L, L, s - st, x, 0, z, C)));
  return [...out, P('좌판', W, D, st, 0, s - st, 0, C), P('등받이', W, 22, H - s, 0, s, 0, p.C2)];
}

const n = (k, label, v, min = 0, unit = 'mm', max = 20000) => ({ k, label, v, min, unit, max });
const col = (k, label, v) => ({ k, label, v, color: true });
const WDH = (W, D, H, m = 100) => [n('W', '가로', W, 100), n('D', '깊이', D, 100), n('H', '높이', H, m)];
// 기성품의 모양은 부품마다 x·y·z 시작점과 끝점을 전체 치수의 %로 지정한다.
// 경계를 먼저 반올림하면 홀수 치수에서도 맞닿은 부품 사이가 벌어지지 않는다. 재단 목록에서는 뺀다.
function ready(label, W, D, H, [body, C], [detail, C2], pieces) {
  const start = (pct, size) => Math.min(size - 1, Math.round(pct * size / 100)); // 끝에 붙은 부품도 최소 1mm 확보
  return { label, ready: true, fields: [n('W', '가로', W, 100), n('D', '깊이', D, 20), n('H', '높이', H, 20), col('C', body, C), col('C2', detail, C2)],
    build: p => pieces.map(([name, x0, x1, y0, y1, z0, z1, color = 'C', profile]) => {
      const x = start(x0, p.W), y = start(y0, p.H), z = start(z0, p.D);
      const piece = P(name, Math.round(x1 * p.W / 100) - x, Math.round(z1 * p.D / 100) - z, Math.round(y1 * p.H / 100) - y,
        x, y, z, p[color] || color, true);
      if (profile) piece.profile = profile;
      return piece;
    }) };
}
export const KINDS = {
  cabinet: { label: '수납장·책장', build: cabinet, fields: [...WDH(800, 350, 1800), n('T', '판재 두께', 18, 3, 'mm', 50), n('shelves', '선반', 4, 0, '개', 30), n('doors', '문', 0, 0, '개', 8), n('plinth', '걸레받이', 60), col('C', '몸통', c.ply), col('C2', '문', c.white)] },
  drawers: { label: '서랍장', build: drawers, fields: [...WDH(900, 450, 800), n('T', '판재 두께', 18, 3, 'mm', 50), n('rows', '서랍 단수', 4, 1, '단', 12), n('plinth', '걸레받이', 60), col('C', '몸통', c.ply), col('C2', '앞판', c.white)] },
  table: { label: '테이블·책상', build: table, fields: [...WDH(1400, 700, 730), n('top', '상판 두께', 25, 5, 'mm', 200), n('leg', '다리 굵기', 50, 10, 'mm', 300), n('inset', '다리 들임', 20), n('apron', '에이프런 높이', 0), col('C', '상판', c.oak), col('C2', '다리', c.black)] },
  bed: { label: '침대', build: bed, fields: [n('W', '가로', 1600, 600), n('D', '길이', 2100, 1000), n('frame', '프레임 높이', 300, 50, 'mm', 1000), n('mat', '매트리스 두께', 220, 50, 'mm', 600), n('head', '헤드보드 높이', 950, 0, 'mm', 2500), col('C', '프레임', c.oak), col('C2', '매트리스', c.linen)] },
  sofa: { label: '소파', build: sofa, fields: [...WDH(2100, 900, 800, 400), n('arm', '팔걸이 폭', 180, 20, 'mm', 600), n('seat', '좌면 높이', 420, 200, 'mm', 800), col('C', '몸체', c.fabric), col('C2', '방석', c.linen)] },
  chair: { label: '의자', build: chair, fields: [...WDH(450, 480, 850, 300), n('seat', '좌면 높이', 450, 100, 'mm', 1200), col('C', '몸체', c.oak), col('C2', '등받이', c.oak)] },
  box: { label: '단순 상자', build: p => [P('본체', p.W, p.D, p.H, 0, 0, 0, p.C)], fields: [...WDH(600, 600, 600, 1), col('C', '재료', c.gray)] },
  sectional: ready('카우치 소파', 2700, 1600, 820, ['몸체', c.fabric], ['방석', c.linen], [
    ['받침', 0, 100, 0, 30, 0, 56], ['등받이', 0, 100, 30, 100, 0, 13, 'C', 'soft'], ['팔걸이 1', 0, 6, 30, 78, 13, 56, 'C', 'soft'], ['팔걸이 2', 94, 100, 30, 78, 13, 56, 'C', 'soft'],
    ['방석 1', 6, 34, 30, 52, 13, 56, 'C2', 'soft'], ['방석 2', 35, 64, 30, 52, 13, 56, 'C2', 'soft'], ['방석 3', 65, 94, 30, 52, 13, 100, 'C2', 'soft'], ['발 받침', 65, 94, 0, 30, 56, 100],
  ]),
  rack: ready('스탠드 행거', 1000, 450, 1600, ['프레임', c.black], ['선반', c.oak], [
    ['왼발', 0, 4, 0, 2, 0, 100], ['오른발', 96, 100, 0, 2, 0, 100], ['기둥 1', 0, 4, 2, 98, 46, 54], ['기둥 2', 96, 100, 2, 98, 46, 54],
    ['옷걸이 봉', 0, 100, 98, 100, 46, 54], ['아래 선반', 4, 96, 8, 10, 4, 96, 'C2'],
  ]),
  lamp: ready('갓 스탠드', 400, 400, 1550, ['기둥', c.walnut], ['갓', '#f5dab2'], [
    ['받침', 14, 86, 0, 4, 14, 86, 'C', 'cylinder'], ['기둥', 45, 55, 4, 75, 45, 55, 'C', 'cylinder'], ['갓', 0, 100, 75, 100, 0, 100, 'C2', 'shade'],
  ]),
  taskLamp: ready('독서등', 180, 320, 450, ['몸체', '#447569'], ['조명', '#ffe4a2'], [
    ['받침', 6, 94, 0, 7, 0, 50, 'C', 'cylinder'], ['기둥', 43, 57, 7, 100, 10, 18, 'C', 'cylinder'], ['연결대', 43, 57, 92, 100, 18, 83],
    ['전등갓', 0, 100, 72, 92, 56, 100], ['조명', 6, 94, 69, 72, 59, 97, 'C2'],
  ]),
  plant: ready('화분', 380, 380, 700, ['화분', '#cd815f'], ['잎', '#527d4b'], [
    ['화분', 22, 78, 0, 33, 22, 78, 'C', 'pot'], ['테두리', 18, 82, 33, 38, 18, 82, 'C', 'cylinder'], ['흙', 22, 78, 38, 39, 22, 78, '#614738', 'cylinder'],
    ['줄기', 46, 54, 39, 90, 46, 54, '#496743', 'cylinder'], ['잎 1', 0, 54, 46, 76, 31, 70, 'C2', 'round'], ['잎 2', 46, 100, 51, 83, 27, 69, 'C2', 'round'],
    ['잎 3', 33, 64, 57, 92, 0, 57, '#658e50', 'round'], ['잎 4', 30, 76, 54, 86, 42, 100, 'C2', 'round'], ['잎 5', 27, 62, 64, 100, 32, 66, '#86a963', 'round'],
  ]),
  flowers: ready('꽃병', 240, 180, 380, ['화병', '#98bdc8'], ['꽃', '#ed987e'], [
    ['화병', 24, 76, 0, 39, 12, 88, 'C', 'round'], ['목', 34, 66, 39, 52, 26, 74, 'C', 'cylinder'],
    ['줄기 1', 35, 38, 52, 82, 38, 42, '#498166', 'cylinder'], ['줄기 2', 48, 51, 52, 90, 62, 66, '#498166', 'cylinder'], ['줄기 3', 62, 65, 52, 78, 37, 41, '#498166', 'cylinder'],
    ['꽃 1', 0, 45, 69, 92, 5, 55, 'C2', 'round'], ['꽃 2', 36, 66, 83, 100, 52, 100, '#ffd581', 'round'], ['꽃 3', 54, 100, 65, 89, 0, 56, 'C2', 'round'],
  ]),
  frame: ready('액자·거울', 500, 35, 700, ['프레임', c.oak], ['안쪽', '#adc7d4'], [
    ['프레임', 0, 100, 0, 100, 0, 80], ['안쪽', 5, 95, 4, 96, 80, 100, 'C2'],
  ]),
  art: ready('풍경 액자', 800, 35, 600, ['프레임', c.walnut], ['하늘', '#f9dcc0'], [
    ['프레임', 0, 100, 0, 100, 0, 60], ['여백', 3, 97, 4, 96, 60, 70, c.white], ['하늘', 9, 91, 12, 88, 70, 80, 'C2'],
    ['해', 61, 75, 58, 77, 80, 90, '#fc8c5a', 'round'], ['산', 9, 55, 26, 54, 80, 90, '#8b9bbe', 'round'], ['바다', 9, 91, 12, 33, 80, 100, '#496887'],
  ]),
  cushion: ready('쿠션·베개', 450, 160, 450, ['원단', '#d79365'], ['띠', c.linen], [
    ['쿠션', 0, 100, 1, 99, 2, 98, 'C', 'soft'], ['띠', 37, 63, 0, 100, 0, 100, 'C2', 'soft'],
  ]),
  monitor: ready('모니터', 615, 220, 460, ['프레임', c.black], ['화면', '#465678'], [
    ['받침', 27, 73, 0, 4, 0, 100], ['기둥', 45, 55, 4, 47, 30, 48], ['본체', 0, 100, 21, 100, 48, 70], ['화면', 2, 98, 26, 98, 70, 74, 'C2'],
  ]),
  laptop: ready('노트북', 340, 240, 230, ['본체', c.metal], ['화면', '#49678d'], [
    ['본체', 0, 100, 0, 7, 0, 100], ['키보드', 5, 95, 7, 8, 11, 66, c.black], ['터치패드', 34, 66, 7, 8, 71, 95, c.gray],
    ['덮개', 0, 100, 7, 100, 0, 4], ['화면', 3, 97, 12, 96, 4, 5, 'C2'],
  ]),
  keyboard: ready('키보드', 360, 140, 32, ['본체', c.gray], ['키캡', c.white], [
    ['본체', 0, 100, 0, 52, 0, 100], ['숫자 행', 3, 97, 52, 100, 6, 21, 'C2'], ['윗글쇠', 3, 97, 52, 100, 24, 39, 'C2'],
    ['가운데 글쇠', 3, 97, 52, 100, 42, 57, 'C2'], ['아랫글쇠', 3, 97, 52, 100, 60, 75, 'C2'], ['스페이스바', 26, 74, 52, 100, 78, 94, 'C2'],
  ]),
  books: ready('책 더미', 200, 270, 105, ['아래 표지', '#497975'], ['위 표지', '#d5835c'], [
    ['책 1', 0, 100, 0, 35, 0, 100], ['책 2', 4, 91, 35, 61, 8, 95, c.linen], ['책 3', 7, 98, 61, 100, 5, 92, 'C2'],
  ]),
  speaker: ready('스피커', 180, 240, 320, ['몸체', c.walnut], ['전면', '#3d414a'], [
    ['몸체', 0, 100, 0, 100, 0, 92], ['전면', 3, 97, 2, 98, 92, 96, 'C2'], ['트위터', 35, 65, 68, 86, 96, 100, c.metal, 'round'], ['우퍼', 17, 83, 13, 51, 96, 100, c.black, 'round'],
  ]),
  microwave: ready('전자레인지·오븐', 490, 390, 290, ['몸체', c.white], ['창', '#394455'], [
    ['본체', 0, 100, 0, 100, 0, 90], ['창', 5, 76, 10, 90, 90, 94, 'C2'], ['손잡이', 69, 73, 18, 82, 94, 100, c.metal],
    ['표시창', 81, 96, 66, 90, 90, 93, 'C2'], ['다이얼', 84, 93, 23, 39, 90, 98, c.gray, 'round'],
  ]),
};

export const paramsOf = d => Object.fromEntries(KINDS[d.kind].fields.map(f => [f.k, f.color ? hex(d.params?.[f.k]) || f.v : num(d.params?.[f.k], f.v, f.min, f.max)]));
export const productionIssue = d => d?.kind === 'drawers' ? drawerLayout(paramsOf(d)).issue : '';
const cache = new WeakMap(); // def.params 객체 기준. 치수를 바꿀 때는 params를 새 객체로 갈아 끼운다
export function partsOf(def) {
  if (def.kind === 'custom') return def.parts;
  let r = cache.get(def.params);
  if (!r) cache.set(def.params, r = KINDS[def.kind].build(paramsOf(def)).map((p, i) => ({ id: 'g' + i, ...p })));
  return r;
}
export const part = p => ({ id: str(p.id, uid()), name: str(p.name, '부품'), w: num(p.w, 100, 1, 20000), d: num(p.d, 100, 1, 20000), h: num(p.h, 100, 1, 20000),
  x: num(p.x, 0, -20000, 20000), y: num(p.y, 0, 0, 20000), z: num(p.z, 0, -20000, 20000), rx: num(p.rx, 0, -180, 180), ry: num(p.ry, 0, -180, 180), rz: num(p.rz, 0, -180, 180),
  color: hex(p.color) || c.ply, ...(p.hw && { hw: true }), ...(['round', 'soft', 'cylinder', 'pot', 'shade'].includes(p.profile) && { profile: p.profile }), ...(ROLES.includes(p.role) && { role: p.role }), ...(p.g && typeof p.g === 'string' && { g: p.g.slice(0, 60) }) }); // g: 함께 움직이는 묶음(같은 값끼리)

// 부품 회전: rx·ry·rz(도)를 부품 중심 기준으로 적용. x,y,z는 돌리기 전 상자의 최소 모서리 그대로다
export function rotOf(p) { // 오일러 XYZ 회전 행렬(행 우선). three.js 기본 순서와 같아 mesh.rotation에 그대로 넣으면 일치한다
  const [a, b, c, d, e, f] = [p.rx, p.ry, p.rz].flatMap(v => [Math.cos((v || 0) * DEG), Math.sin((v || 0) * DEG)]);
  return [[c * e, -c * f, d], [a * f + b * e * d, a * e - b * f * d, -b * c], [b * f - a * e * d, b * e + a * f * d, a * c]];
}
export function ext(p) { // 돌린 부품을 감싸는 축 정렬 상자: 중심 c, 반치수 e (순서 x, y, z)
  const h = [p.w / 2, p.h / 2, p.d / 2];
  return { c: [p.x + h[0], p.y + h[1], p.z + h[2]], e: rotOf(p).map(r => Math.abs(r[0]) * h[0] + Math.abs(r[1]) * h[1] + Math.abs(r[2]) * h[2]) };
}

export function bounds(parts) {
  if (!parts.length) return { x0: 0, y0: 0, z0: 0, x1: 100, y1: 100, z1: 100, W: 100, D: 100, H: 100, cx: 50, cz: 50 };
  const E = parts.map(ext), lo = i => Math.min(...E.map(q => q.c[i] - q.e[i])), hi = i => Math.max(...E.map(q => q.c[i] + q.e[i]));
  const x0 = lo(0), y0 = lo(1), z0 = lo(2), x1 = hi(0), y1 = hi(1), z1 = hi(2);
  return { x0, y0, z0, x1, y1, z1, W: x1 - x0, D: z1 - z0, H: y1, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2 };
}

/* ---------- 방·벽·문 ---------- */
// 방 = 축 정렬 사각형 조각(room.parts: x,z = 최소 모서리)의 합집합. room.w·d는 원점부터 감싸는 크기
export const inside = (room, x, z) => room.parts.some(p => p.x <= x && x <= p.x + p.w && p.z <= z && z <= p.z + p.d);
function grid(room) { // 조각 경계(와 0, 감싸는 크기)로 나눈 압축 격자: 칸 (i, j) = xs[i]~xs[i+1] × zs[j]~zs[j+1]. 격자 밖은 방 밖
  const cut = (a, b, L) => [...new Set([0, L, ...room.parts.flatMap(p => [p[a], p[a] + p[b]])])].sort((m, n) => m - n), xs = cut('x', 'w', room.w), zs = cut('z', 'd', room.d), mid = (v, i) => (v[i] + v[i + 1]) / 2;
  const box = xs.slice(1).map((_, i) => zs.slice(1).map((_, j) => inside(room, mid(xs, i), mid(zs, j))));
  return { xs, zs, in: (i, j) => !!box[i]?.[j] };
}
export function cells(room) { // 칸을 줄마다 이어 붙인 사각형 { x, z, w, d }: inn = 방 안(서로 안 겹침), out = 감싸는 상자 안의 방 밖
  const { xs, zs, in: on } = grid(room), r = { inn: [], out: [] };
  for (let j = 0; j + 1 < zs.length; j++) for (let i = 0; i + 1 < xs.length;) {
    const k = i, v = on(i, j);
    while (i + 1 < xs.length && on(i, j) === v) i++;
    r[v ? 'inn' : 'out'].push({ x: xs[k], z: zs[j], w: xs[i] - xs[k], d: zs[j + 1] - zs[j] });
  }
  return r;
}
// 둘레 벽 조각 [{ wall, at, s0, s1 }]: wall = 방의 위쪽(N, 벽 아래가 방)/아래쪽(S)/왼쪽(W)/오른쪽(E) 벽, at = 벽 선의 z(N·S)·x(W·E), s0~s1 = 벽을 따라가는 절대 좌표. 한 줄로 이어지면 하나로
// 그 뒤에 안쪽 벽(walls)을 면마다 하나씩 { ..., inner: id }: 가로 벽은 N(아래를 보는 면)·S, 세로 벽은 W(오른쪽을 보는 면)·E. 문을 붙인 면이 곧 열리는 쪽이다
export function segs(room, walls = []) {
  const { xs, zs, in: on } = grid(room), out = [];
  const scan = (wall, lines, cuts, edge) => { for (let a = 0; a < lines.length; a++) for (let i = 0; i + 1 < cuts.length; i++) if (edge(a, i)) {
    const last = out.at(-1);
    if (last?.wall === wall && last.at === lines[a] && last.s1 === cuts[i]) last.s1 = cuts[i + 1]; else out.push({ wall, at: lines[a], s0: cuts[i], s1: cuts[i + 1] });
  } };
  scan('N', zs, xs, (j, i) => on(i, j) && !on(i, j - 1)); scan('S', zs, xs, (j, i) => on(i, j - 1) && !on(i, j));
  scan('W', xs, zs, (i, j) => on(i, j) && !on(i - 1, j)); scan('E', xs, zs, (i, j) => on(i - 1, j) && !on(i, j));
  for (const w of walls) { const v = w.dir === 'v', at = v ? w.x : w.z, s0 = v ? w.z : w.x; for (const wall of v ? 'WE' : 'NS') out.push({ wall, at, s0, s1: s0 + w.len, inner: w.id }); }
  return out;
}
export const onSeg = (s, o) => s.wall === o.wall && s.at === o.at && s.s0 <= o.pos && o.pos + o.w <= s.s1; // 개구부가 이 벽 조각에 붙어 있는가
export function reach(room, x, z, walls = []) { // 점에서 왼쪽·오른쪽·위·아래로 방 안이 이어지는 끝 좌표 { x0, x1, z0, z1 }(안쪽 벽 면에서 멈춘다. 문 자리도 벽으로 본다). 방 밖의 점이면 감싸는 상자
  if (!inside(room, x, z)) return { x0: 0, x1: room.w, z0: 0, z1: room.d };
  const P = room.parts, r = { x0: x, x1: x, z0: z, z1: z }, row = p => p.z <= z && z <= p.z + p.d, col = p => p.x <= x && x <= p.x + p.w; // 끝에 닿은 조각이 더 없을 때까지 늘린다
  for (let k; (k = P.filter(p => row(p) && p.x < r.x0 && r.x0 <= p.x + p.w)).length;) r.x0 = Math.min(...k.map(p => p.x));
  for (let k; (k = P.filter(p => row(p) && p.x <= r.x1 && r.x1 < p.x + p.w)).length;) r.x1 = Math.max(...k.map(p => p.x + p.w));
  for (let k; (k = P.filter(p => col(p) && p.z < r.z0 && r.z0 <= p.z + p.d)).length;) r.z0 = Math.min(...k.map(p => p.z));
  for (let k; (k = P.filter(p => col(p) && p.z <= r.z1 && r.z1 < p.z + p.d)).length;) r.z1 = Math.max(...k.map(p => p.z + p.d));
  // shortcut: 안쪽 벽의 문 자리도 벽으로 본다(문 너머 방까지 재지 않음), 문 너머 거리가 필요해지면 개구부 구간을 뺀다
  for (const w of walls) { // 세로 벽은 지나는 가로선(x0·x1)을, 가로 벽은 세로선(z0·z1)을 자른다
    const [a, p, q, s0] = w.dir === 'v' ? ['x', x, z, w.z] : ['z', z, x, w.x], c = w[a];
    if (s0 <= q && q <= s0 + w.len) { if (c <= p) r[a + '0'] = Math.max(r[a + '0'], c + WT / 2); if (c >= p) r[a + '1'] = Math.min(r[a + '1'], c - WT / 2); }
  }
  return r;
}
export function wallGaps(proj, it, s = shape(proj, it)) { // 가구 가장자리와 중심선을 지나는 벽 면 사이의 거리. 벽을 넘으면 음수
  const r = reach(proj.room, it.x, it.z, proj.walls);
  return { left: s.minx - r.x0, right: r.x1 - s.maxx, top: s.minz - r.z0, bottom: r.z1 - s.maxz };
}
// 벽 좌표계(벽 조각이나 개구부의 wall·at으로): o = 벽 선 위의 원점, u = 벽을 따라가는 방향, n = 방 안쪽. s는 절대 좌표(N·S는 x, W·E는 z)
const FRAMES = { N: r => ({ o: [0, r.at], u: [1, 0], n: [0, 1] }), S: r => ({ o: [0, r.at], u: [1, 0], n: [0, -1] }), W: r => ({ o: [r.at, 0], u: [0, 1], n: [1, 0] }), E: r => ({ o: [r.at, 0], u: [0, 1], n: [-1, 0] }) };
const at = (f, s, t) => [f.o[0] + f.u[0] * s + f.n[0] * t, f.o[1] + f.u[1] * s + f.n[1] * t];
export function spanBox(sg, s0, s1, t0, t1, y0, y1) { // 벽 좌표 구간 → 상자. sg = { wall, at }
  const f = FRAMES[sg.wall](sg), a = at(f, s0, t0), b = at(f, s1, t1);
  return { x: Math.min(a[0], b[0]), z: Math.min(a[1], b[1]), y: y0, w: Math.abs(a[0] - b[0]), d: Math.abs(a[1] - b[1]), h: y1 - y0 };
}
// 같은 방향 벽 조각 중 at이 가장 가까운 줄, 그 안에서 pos가 가장 가까운 구간에 붙인다. at이 없으면(예전 저장본) 바깥 벽(N·W는 가장 작은 줄, S·E는 가장 큰 줄). 300mm 못 되는 벽은 가능하면 피한다
export function fixOpening(room, o, walls = []) { // walls: 안쪽 벽(그 면도 고를 수 있다)
  const door = o.type !== 'window', wall = ['N', 'S', 'W', 'E'].includes(o.wall) ? o.wall : 'S', all = segs(room, walls).filter(s => s.wall === wall), long = all.filter(s => s.s1 - s.s0 >= 300), ss = long.length ? long : all;
  const ats = ss.map(s => s.at), want = Number.isFinite(o.at) ? o.at : 'NW'.includes(wall) ? Math.min(...ats) : Math.max(...ats), line = ats.reduce((b, a) => (Math.abs(a - want) < Math.abs(b - want) ? a : b));
  const p = +o.pos || 0, gap = s => Math.max(s.s0 - p, p - s.s1, 0), sg = ss.filter(s => s.at === line).reduce((b, s) => (gap(s) < gap(b) ? s : b));
  const w = num(o.w, 900, 300, sg.s1 - sg.s0), h = num(o.h, door ? 2100 : 1200, 300, room.h);
  return { id: str(o.id, uid()), type: door ? 'door' : 'window', wall, at: sg.at, pos: num(o.pos, sg.s0, sg.s0, sg.s1 - w), w, h, sill: door ? 0 : num(o.sill, 900, 0, room.h - h), hinge: o.hinge === 'b' ? 'b' : 'a', swing: o.swing === 'out' ? 'out' : 'in' };
}
export function fixBlock(room, b) { // 기둥·붙박이: 방 좌표의 축 정렬 상자. x,z = 최소 모서리, h = 바닥부터 높이(기본 방 높이)
  const w = num(b.w, 400, 50, room.w), d = num(b.d, 400, 50, room.d);
  return { id: str(b.id, uid()), x: num(b.x, 0, 0, room.w - w), z: num(b.z, 0, 0, room.d - d), w, d, h: num(b.h, room.h, 50, room.h) };
}
// shortcut: 방 안이 아니라 감싸는 상자 안으로만 맞춘다(둘레 벽 위·ㄱ자 방의 바깥 칸에도 놓인다), 헷갈린다는 말이 나오면 방 안 구간으로 자른다
export function fixWall(room, w) { // 안쪽 벽: 축 정렬 선분. h = (x, z)에서 +x로, v = +z로 len만큼(감싸는 상자 안). 두께 WT는 선 양쪽에 반씩, 높이는 방 높이
  const h = w.dir === 'h', x = num(w.x, 0, 0, room.w - (h ? 300 : 0)), z = num(w.z, 0, 0, room.d - (h ? 0 : 300));
  return { id: str(w.id, uid()), dir: h ? 'h' : 'v', x, z, len: num(w.len, h ? room.w : room.d, 300, h ? room.w - x : room.d - z) };
}
export function doorZone(o) { // 비워 둬야 하는 바닥 영역(볼록 다각형): 안쪽 열림은 문이 쓸고 가는 부채꼴, 아니면 문 앞 100mm
  const f = FRAMES[o.wall](o);
  if (o.swing !== 'in') return [at(f, o.pos, 0), at(f, o.pos + o.w, 0), at(f, o.pos + o.w, 100), at(f, o.pos, 100)];
  const h = o.hinge === 'b' ? o.pos + o.w : o.pos, dir = o.hinge === 'b' ? -1 : 1, pts = [at(f, h, 0)];
  for (let i = 0; i <= 6; i++) pts.push(at(f, h + dir * o.w * Math.cos(i * Math.PI / 12), o.w * Math.sin(i * Math.PI / 12)));
  return pts;
}
// 안쪽 벽(walls)은 벽 하나에 한 번(N·W 면에서), 선 양쪽 WT/2씩. 어느 면에 붙은 개구부든 뚫는다. { inner: true, id: 벽 id }이고 wall이 없어 카메라 쪽 벽 숨기기에 안 걸린다
export function wallBoxes(room, openings, blocks = [], walls = []) { // kind: wall | top(개구부 위, 평면에서는 숨김) | glass | block(기둥·붙박이, wall 없음)
  const out = [], inn = cells(room).inn;
  for (const sg of segs(room, walls)) {
    if (sg.inner && 'SE'.includes(sg.wall)) continue;
    // 위·아래 벽이 볼록한 모서리를 채운다: 끝 너머 바깥쪽 WT×WT 칸이 방과 조금도 안 겹칠 때만(오목한 모서리에서 늘리면 방 안을 침범한다)
    const { wall, inner } = sg, back = inner && { ...sg, wall: wall === 'N' ? 'S' : 'E' }, [t0, t1] = inner ? [-WT / 2, WT / 2] : [-WT, 0];
    const ext = (a, b) => { const q = spanBox(sg, a, b, -WT, 0, 0, 0); return !inner && 'NS'.includes(wall) && !inn.some(c => c.x < q.x + q.w && q.x < c.x + c.w && c.z < q.z + q.d && q.z < c.z + c.d) ? WT : 0; };
    const add = (kind, s0, s1, y0, y1, a = t0, b = t1) => { if (s1 - s0 >= 1 && y1 - y0 >= 1) out.push({ ...(inner ? { inner: true, id: inner } : { wall }), kind, ...spanBox(sg, s0, s1, a, b, y0, y1) }); };
    let s = sg.s0 - ext(sg.s0 - WT, sg.s0);
    for (const o of openings.filter(o => onSeg(sg, o) || (back && onSeg(back, o))).sort((a, b) => a.pos - b.pos)) {
      add('wall', s, o.pos, 0, room.h); add('wall', o.pos, o.pos + o.w, 0, o.sill); add('top', o.pos, o.pos + o.w, o.sill + o.h, room.h);
      if (o.type === 'window') add('glass', o.pos, o.pos + o.w, o.sill, o.sill + o.h, (t0 + t1) / 2 - 10, (t0 + t1) / 2 + 10);
      s = Math.max(s, o.pos + o.w);
    }
    add('wall', s, sg.s1 + ext(sg.s1, sg.s1 + WT), 0, room.h);
  }
  for (const b of blocks) out.push({ kind: 'block', ...b, y: 0 });
  return out;
}

/* ---------- 집과 층: 층 id는 집을 통틀어 고유하다. 배치 전인 방은 어느 층에서나 고를 수 있다 ---------- */
export const currentHouse = store => store.houses?.find(h => h.id === store.houseId);
export const currentLevel = store => currentHouse(store)?.level;
export function levelName(store, level = currentLevel(store)) {
  const h = store.houses?.find(h => h.floors.some(f => f.id === level));
  return h ? h.name + ' · ' + h.floors.find(f => f.id === level).name : '집 전체';
}
export function selectLevel(store, level) {
  const h = store.houses.find(h => h.floors.some(f => f.id === level));
  if (h) { store.houseId = h.id; h.level = level; }
}
export function initHouses(store) {
  const houses = [], levels = new Set();
  for (const h of Array.isArray(store.houses) ? store.houses : []) {
    if (!h?.id || !Array.isArray(h.floors) || houses.some(q => q.id === str(h.id))) continue;
    const floors = [];
    for (const f of h.floors) if (f?.id && !levels.has(str(f.id))) {
      const id = str(f.id);
      levels.add(id); floors.push({ id, name: str(f.name, (floors.length + 1) + '층') });
    }
    if (floors.length) houses.push({ id: str(h.id), name: str(h.name, '집 ' + (houses.length + 1)), floors,
      level: floors.some(f => f.id === h.level) ? h.level : floors[0].id });
  }
  if (!houses.length) { // 같은 예전 백업을 다시 읽어도 집과 층이 늘어나지 않게 한다.
    const first = store.projects.find(p => p.home) || store.projects[0], id = first.id.slice(0, 55);
    houses.push({ id: 'h-' + id, name: '집 1', floors: [{ id: 'f-' + id, name: '1층' }], level: 'f-' + id });
  }
  store.houses = houses;
  if (!currentHouse(store)) store.houseId = houses[0].id;
  for (const p of store.projects) if (p.home && !levels.has(p.home.level)) p.home = { ...p.home, level: houses[0].floors[0].id };
  return store;
}
export function addLevel(store, newHouse, name) {
  const f = { id: uid(), name: newHouse ? '1층' : name };
  if (newHouse) store.houses.push({ id: uid(), name, floors: [f], level: f.id });
  else currentHouse(store).floors.push(f);
  selectLevel(store, f.id);
}
export function removeLevel(store, wholeHouse) {
  const h = currentHouse(store);
  if ((wholeHouse ? store.houses : h.floors).length === 1) return;
  const removed = new Set(wholeHouse ? h.floors.map(f => f.id) : [h.level]);
  if (wholeHouse) {
    store.houses = store.houses.filter(q => q !== h); store.houseId = store.houses[0].id;
  } else {
    h.floors = h.floors.filter(f => !removed.has(f.id)); h.level = h.floors[0].id;
  }
  const ids = new Set();
  for (const p of store.projects) if (removed.has(p.home?.level)) { ids.add(p.id); delete p.home; }
  if (store.openWalls) store.openWalls = store.openWalls.filter(w => !ids.has(w.a) && !ids.has(w.b));
}

/* ---------- 집 배치: 방의 왼쪽 위 안쪽 모서리만 저장하고, 집을 볼 때 방마다 같은 만큼 옮긴다 ---------- */
export const housePosition = ({ x, z, level }) => ({ x: num(x, 0, -1e5, 1e5), z: num(z, 0, -1e5, 1e5), ...(level && { level: str(level) }) });
const horizontal = s => 'NS'.includes(s.wall);
const opposite = { N: 'S', S: 'N', W: 'E', E: 'W' };
const outer = s => s.at + ('SE'.includes(s.wall) ? WT : -WT);
export function beside(p, base, side) { // ㄱ자 방도 가장 바깥에 실제로 있는 두 벽의 시작점을 맞춘다
  if (!base) return { x: 0, z: 0 };
  const edge = (r, wall) => segs(r.room).filter(s => s.wall === wall).reduce((a, b) => ('SE'.includes(wall) ? b.at > a.at : b.at < a.at) ? b : a);
  const a = edge(base, side), b = edge(p, opposite[side]), across = outer(a) - b.at, along = a.s0 - b.s0;
  return housePosition({ level: base.home.level, x: base.home.x + (horizontal(a) ? along : across), z: base.home.z + (horizontal(a) ? across : along) });
}
export function placeRoom(store, source, base, side) {
  const level = currentLevel(store);
  let p = source;
  if (source.home) {
    p = sanitize({ ...source, id: uid(), library: store.library });
    store.projects.push(p);
  }
  p.library = store.library;
  p.home = { ...beside(p, base, side), level };
  return p;
}
export function snapRoom(projects, p, x, z) { // 벽 하나 두께를 두고 붙이거나 같은 방향 벽을 일렬로 맞춘다
  const edges = segs(p.room), pos = { x, z }, out = { x: Math.round(x / 50) * 50, z: Math.round(z / 50) * 50 }, best = { x: 150, z: 150 };
  for (const q of projects) if (q.home && q.home.level === p.home?.level && q !== p) for (const a of segs(q.room)) for (const b of edges) {
    if (horizontal(a) !== horizontal(b)) continue;
    const [k, t] = horizontal(a) ? ['z', 'x'] : ['x', 'z'];
    if (a.s1 + q.home[t] + 2 * WT < b.s0 + pos[t] || a.s0 + q.home[t] - 2 * WT > b.s1 + pos[t]) continue;
    const v = q.home[k] + (a.wall === b.wall ? a.at : outer(a)) - b.at, d = Math.abs(v - pos[k]);
    if (d < best[k]) { best[k] = d; out[k] = v; }
  }
  return housePosition({ ...out, level: p.home?.level });
}
// 집 좌표의 같은 선에서 두 방이 계속 맞닿은 구간만 연다. a는 왼쪽 또는 위쪽 방이다.
const sameJoin = (w, s) => w.a === s.a && w.b === s.b && w.dir === s.dir && w.at === s.at && w.s0 < s.s1 && s.s0 < w.s1;
export function openWallsOf(plan, toggle) {
  return (plan?.joins || []).filter(j => j.open !== (j === toggle)).map(j => j.seam);
}
export function updateLevelWalls(store, plan, toggle) {
  const level = currentLevel(store), others = new Set(store.projects.filter(p => p.home && p.home.level !== level).map(p => p.id));
  store.openWalls = [...(store.openWalls || []).filter(w => others.has(w.a) && others.has(w.b)), ...openWallsOf(plan, toggle)];
}
// 분할한 양쪽과 병합에 남은 방이 이웃과 맞닿는 구간은 그대로 연다. 실제로 이어지는 구간은 housePlan에서 추린다.
export function editedWalls(walls = [], p, result, other) {
  if (other) return walls.map(w => ({ ...w, a: w.a === other.id ? p.id : w.a, b: w.b === other.id ? p.id : w.b }));
  if (!Array.isArray(result)) return walls;
  return walls.flatMap(w => w.a === p.id || w.b === p.id ? [w, { ...w, [w.a === p.id ? 'a' : 'b']: result[1].id }] : [w]);
}
// ㄱ자 등의 공유 벽 두 개가 만나던 WT × WT 빈칸을 남기면 둘레 벽이 이 자리에 작은 기둥을 만든다.
function openCorners(room, joins, merging = false) {
  if (joins.length < 2) return [];
  const ends = new Map(), out = [];
  for (const { a, s, s0, s1, open } of joins) for (const start of [s0 - WT, s1]) {
    const b = spanBox(s, start, start + WT, -WT, 0, 0, 0), key = b.x + ',' + b.z;
    if (!ends.has(key)) ends.set(key, { b, color: a.floor, removed: 0, kept: 0 });
    const end = ends.get(key);
    if (open || merging) end.removed++; else end.kept++;
  }
  for (const { b, color, removed, kept } of ends.values()) {
    if (removed < 2 || kept >= 2) continue; // 남은 벽끼리 이어지는 교차점은 채우지 않는다
    const x = b.x + WT / 2, z = b.z + WT / 2;
    if (!inside(room, x, z) && inside(room, b.x, z) && inside(room, b.x + WT, z)
      && inside(room, x, b.z) && inside(room, x, b.z + WT)) out.push({ ...b, color });
  }
  return out;
}
export function housePlan(store, level = currentLevel(store)) {
  const placed = store.projects.filter(p => p.home && (!level || p.home.level === level));
  if (!placed.length) return null;
  const x0 = Math.min(...placed.map(p => p.home.x)), z0 = Math.min(...placed.map(p => p.home.z));
  const room = { w: 0, d: 0, h: 0, wall: placed[0].room.wall, parts: [] }, walls = [], blocks = [], items = [], openings = [], floors = [], joins = [], clash = new Set();
  const rooms = placed.map((p, i) => {
    const x = p.home.x - x0, z = p.home.z - z0, r = p.room, move = b => ({ ...b, x: b.x + x, z: b.z + z });
    const along = s => horizontal(s) ? x : z, across = s => horizontal(s) ? z : x;
    room.w = Math.max(room.w, x + r.w); room.d = Math.max(room.d, z + r.d); room.h = Math.max(room.h, r.h);
    const parts = r.parts.map(move), inn = cells(r).inn.map(move), area = b => b.w * b.d, mid = inn.reduce((a, b) => area(a) >= area(b) ? a : b);
    room.parts.push(...parts); floors.push(...inn.map(c => ({ ...c, color: r.floor, id: p.id })));
    walls.push(...p.walls.map(move)); blocks.push(...p.blocks.map(move));
    items.push(...p.items.filter(it => defOf(store, it)).map(it => ({ ...move(it), source: it.id, id: i + ':' + it.id }))); // 다른 방에서 공용 설계를 지웠을 수 있다
    const edges = segs(r).map(s => ({ ...s, at: s.at + across(s), s0: s.s0 + along(s), s1: s.s1 + along(s) }));
    const ops = p.openings.map(o => ({ ...o, owner: p.id, source: o.id, id: i + ':' + o.id, at: o.at + across(o), pos: o.pos + along(o) }));
    return { id: p.id, name: p.name, floor: r.floor, x, z, parts, edges, ops, area: inn.reduce((n, c) => n + area(c), 0) / 1e6, mid };
  });
  // 벽을 없앤 구간도 바닥과 두 방의 연결은 유지한다. 문·창문은 원래 방에 남겨 복원할 수 있다.
  for (const [i, a] of rooms.entries()) for (const b of rooms.slice(i + 1)) {
    if (a.parts.some(p => b.parts.some(q => p.x < q.x + q.w + WT && q.x < p.x + p.w + WT && p.z < q.z + q.d + WT && q.z < p.z + p.d + WT))) {
      clash.add(a.id); clash.add(b.id); continue;
    }
    for (const s of a.edges) for (const t of b.edges) {
      if (s.wall !== opposite[t.wall] || outer(s) !== t.at) continue;
      const s0 = Math.max(s.s0, t.s0), s1 = Math.min(s.s1, t.s1);
      if (s0 >= s1) continue;
      const at = (s.at + t.at) / 2, h = horizontal(s), gap = spanBox(s, s0, s1, -WT, 0, 0, 0);
      room.parts.push(gap); floors.push({ ...gap, color: a.floor });
      const [first, second] = 'SE'.includes(s.wall) ? [a, b] : [b, a], along = h ? x0 : z0;
      const seam = { a: first.id, b: second.id, dir: h ? 'h' : 'v', at: at + (h ? z0 : x0), s0: s0 + along, s1: s1 + along };
      const open = !!store.openWalls?.some(w => sameJoin(w, seam));
      if (!open) walls.push({ id: 'join' + joins.length, dir: seam.dir, x: h ? s0 : at, z: h ? at : s0, len: s1 - s0 });
      const join = { a, b, s, t, s0, s1, at, seam, open, ops: [] };
      joins.push(join);
      for (const [r, edge] of [[a, s], [b, t]]) for (const o of r.ops) {
        if (!onSeg(edge, o) || o.pos >= s1 || o.pos + o.w <= s0) continue;
        o.shared = true;
        if (open) continue;
        const other = join.ops.find(q => q.pos < o.pos + o.w && o.pos < q.pos + q.w);
        if (o.pos < s0 || o.pos + o.w > s1 || other) {
          if (!other || other.type !== o.type || other.pos !== o.pos || other.w !== o.w || other.h !== o.h || other.sill !== o.sill) join.invalid = true;
        } else join.ops.push({ ...o, at });
      }
      openings.push(...join.ops);
    }
  }
  const opened = joins.filter(j => j.open);
  if (opened.length > 1) for (const c of openCorners(room, joins)) { room.parts.push(c); floors.push(c); }
  // 선택 테두리가 없앤 벽을 가로지르지 않도록 열린 구간만 뺀다.
  for (const { a, b, s, t, s0, s1 } of opened) for (const [r, edge] of [[a, s], [b, t]]) {
    r.edges = r.edges.flatMap(e => e.wall !== edge.wall || e.at !== edge.at || e.s0 >= s1 || e.s1 <= s0 ? [e]
      : [{ ...e, s1: s0 }, { ...e, s0: s1 }].filter(q => q.s0 < q.s1));
  }
  for (const r of rooms) openings.push(...r.ops.filter(o => !o.shared));
  return { name: levelName(store, level), x0, z0, room, rooms, floors, joins, clash, walls, blocks, items, openings, library: store.library };
}
export function connectingDoor(join, p) { // 선택한 방의 둘레 벽에 달면 집에서는 양쪽이 함께 쓴다
  const { a, b, s, t, s0, s1, ops } = join, [r, edge] = a.id === p.id ? [a, s] : [b, t];
  if (join.open || join.invalid || ops.some(o => o.type === 'door')) return null;
  let start = s0, len = 0, end = s0;
  for (const o of [...ops].sort((a, b) => a.pos - b.pos).concat({ pos: s1, w: 0 })) {
    if (o.pos - end > len) { start = end; len = o.pos - end; }
    end = o.pos + o.w;
  }
  if (len < 600) return null;
  const w = Math.min(900, len), pos = Math.round(start + (len - w) / 2);
  return { wall: edge.wall, at: edge.at - (horizontal(edge) ? r.z : r.x), pos: pos - (horizontal(edge) ? r.x : r.z), w };
}

/* ---------- 집에서 방 모양 변경·병합·분할. 결과가 유효할 때만 화면에서 원본을 교체한다 ---------- */
export function roomPoint(room, x, z) { // 가까운 방 모서리 또는 방의 끌기 격자
  const snap = room.snap || 1, axis = (v, k, size) => {
    const nearest = room.parts.flatMap(p => [p[k], p[k] + p[size]]).reduce((a, b) => Math.abs(v - a) < Math.abs(v - b) ? a : b);
    return Math.abs(nearest - v) < 100 ? nearest : Math.round(v / snap) * snap;
  };
  return { x: axis(x, 'x', 'w'), z: axis(z, 'z', 'd') };
}
const intersectRect = (p, q) => {
  const x = Math.max(p.x, q.x), z = Math.max(p.z, q.z);
  return { x, z, w: Math.min(p.x + p.w, q.x + q.w) - x, d: Math.min(p.z + p.d, q.z + q.d) - z };
};
const nonempty = b => b.w > 0 && b.d > 0;
export function splitBand(room, dir, at) {
  const band = dir === 'v' ? { x: at - WT / 2, z: 0, w: WT, d: room.d } : { x: 0, z: at - WT / 2, w: room.w, d: WT };
  return cells(room).inn.map(b => intersectRect(b, band)).filter(nonempty);
}
function subtractRect(p, q) {
  const b = intersectRect(p, q);
  if (!nonempty(b)) return [p];
  return [{ ...p, d: b.z - p.z }, { ...p, z: b.z + b.d, d: p.z + p.d - b.z - b.d },
    { ...b, x: p.x, w: b.x - p.x }, { ...b, x: b.x + b.w, w: p.x + p.w - b.x - b.w }].filter(nonempty);
}
function connected(parts) { // 꼭짓점만 닿으면 떨어진 것으로 본다
  const seen = new Set(parts.slice(0, 1));
  for (const a of seen) for (const b of parts) {
    const { w, d } = intersectRect(a, b);
    if (w >= 0 && d >= 0 && w + d > 0) seen.add(b);
  }
  return seen.size === parts.length;
}
// 가로로 이어진 칸을 세로로도 합친다. 얇은 띠(없앤 벽 등)는 이미 바닥인 쪽과 겹쳐 조각 최소 치수 500mm를 확보한다.
function floorParts(parts) {
  const rows = cells({ parts, w: 0, d: 0 }).inn, out = [];
  for (const b of rows) {
    const above = out.find(p => p.x === b.x && p.w === b.w && p.z + p.d === b.z);
    if (above) above.d += b.d; else out.push(b);
  }
  for (const b of out) if (b.d < 500) {
    for (const p of out) if (p.x <= b.x && b.x + b.w <= p.x + p.w) {
      if (p.z + p.d === b.z) { b.z = p.z; b.d += p.d; }
      else if (b.z + b.d === p.z) b.d += p.d;
      if (b.d >= 500) break;
    }
  }
  return out;
}
const floorArea = parts => cells({ parts, w: 0, d: 0 }).inn.reduce((n, p) => n + p.w * p.d, 0);
const offsetOpening = (o, x, z) => ({ ...o, at: o.at + (horizontal(o) ? z : x), pos: o.pos + (horizontal(o) ? x : z) });
function rebuiltRoom(p, floor) {
  if (!floor.length) return '남는 바닥이 없습니다.';
  const parts = floorParts(floor);
  if (parts.length > 50 || p.walls.length > 100) return '방 조각 50개 또는 안쪽 벽 100개를 넘습니다.';
  if (!connected(parts)) return '바닥이 끊어집니다. 각 방의 바닥이 하나로 이어지게 조정하세요.';
  if (parts.some(b => b.w < 500 || b.d < 500)) return '남는 방 조각의 가로와 세로가 각각 500mm 이상이어야 합니다.';
  const x = Math.min(...parts.map(b => b.x)), z = Math.min(...parts.map(b => b.z)), move = b => ({ ...b, x: b.x - x, z: b.z - z });
  const home = { ...p.home, x: p.home.x + x, z: p.home.z + z }, w = Math.max(...parts.map(b => b.x + b.w)) - x, d = Math.max(...parts.map(b => b.z + b.d)) - z;
  if (w > 30000 || d > 30000 || Math.max(Math.abs(home.x), Math.abs(home.z)) > 1e5) return '방 크기 30m 또는 집 위치 범위(±100m)를 넘습니다.';
  const room = { ...p.room, w, d, parts: parts.map(move) }, walls = p.walls.map(move), blocks = p.blocks.map(move), items = p.items.map(move);
  const openings = p.openings.map(o => offsetOpening(o, -x, -z)), edges = segs(room, walls);
  if (openings.some(o => !edges.some(s => onSeg(s, o)))) return '문이나 창문이 걸립니다. 먼저 위치를 옮기세요.';
  if (blocks.some(b => b.x < 0 || b.z < 0 || b.x + b.w > w || b.z + b.d > d)
    || walls.some(b => b.x < 0 || b.z < 0 || b.x + (b.dir === 'h' ? b.len : 0) > w || b.z + (b.dir === 'v' ? b.len : 0) > d)) return '기둥이나 안쪽 벽이 방을 벗어납니다.';
  // 복제한 방끼리 합치면 가구·벽·문이 같은 id일 수 있다. 삭제와 선택이 다른 물체까지 건드리지 않게 한다.
  const ids = new Set();
  for (const b of [...items, ...walls, ...blocks, ...openings]) {
    if (ids.has(b.id)) b.id = uid();
    ids.add(b.id);
  }
  const result = sanitize({ ...p, room, home, walls, blocks, items, openings, bg: p.bg && move(p.bg) });
  if (result.openings.some((o, i) => o.at !== openings[i].at || o.pos !== openings[i].pos || o.w !== openings[i].w)) return '문이나 창문이 걸립니다. 먼저 위치를 옮기세요.';
  result.library = p.library;
  return result;
}
export function reshapeRoom(p, box, add) {
  if (![box.x, box.z, box.w, box.d].every(Number.isInteger) || !nonempty(box)) return '가로와 세로를 양의 정수로 입력하세요.';
  const parts = p.room.parts, floor = add ? [...parts, box] : parts.flatMap(b => subtractRect(b, box));
  if (floorArea(floor) === floorArea(parts)) return '바닥 넓이가 바뀌지 않습니다. 영역을 조정하세요.';
  if (!add) {
    const hits = b => nonempty(intersectRect(b, box));
    if (p.blocks.some(hits) || wallBoxes(p.room, [], [], p.walls).some(b => b.inner && hits(b))) return '기둥이나 안쪽 벽이 걸립니다. 먼저 위치를 옮기세요.';
    const poly = rect(ZERO, box.x, box.z, box.x + box.w, box.z + box.d);
    if (p.items.some(it => shape(p, it).parts.some(b => overlap(foot(b), poly)))) return '가구가 걸립니다. 먼저 위치를 옮기세요.';
  }
  return rebuiltRoom(p, floor);
}

export function mergeRooms(a, b) {
  if (!a?.home || !b?.home || a.id === b.id) return '집에 배치한 서로 다른 두 방을 고르세요.';
  if (a.home.level !== b.home.level) return '같은 집의 같은 층에 있는 방만 병합할 수 있습니다.';
  const plan = housePlan({ projects: [a, b], library: a.library });
  if (!plan.joins.length) return '공유 벽이 있는 두 방만 병합할 수 있습니다.';
  if (plan.joins.some(j => j.invalid)) return '공유 벽에 걸친 문·창문을 정리한 뒤 병합하세요.';
  if (a.bg && b.bg) return '밑그림이 두 장입니다. 남길 밑그림 한 장만 두고 병합하세요.';
  const bg = a.bg ? a : b.bg ? b : null;
  const walls = plan.walls.slice(0, a.walls.length + b.walls.length);
  // 분할선에 잘렸던 같은 안쪽 벽은 공유 벽이 사라진 자리를 다시 잇는다.
  for (const w of walls.slice(0, a.walls.length)) {
    const k = w.dir === 'v' ? 'z' : 'x', t = k === 'x' ? 'z' : 'x';
    const other = walls.slice(a.walls.length).find(q => q.id === w.id && q.dir === w.dir && q[t] === w[t] &&
      (w[k] + w.len + WT === q[k] || q[k] + q.len + WT === w[k]));
    if (other) { w[k] = Math.min(w[k], other[k]); w.len += WT + other.len; walls.splice(walls.indexOf(other), 1); }
  }
  return rebuiltRoom({ ...a, home: { ...a.home, x: plan.x0, z: plan.z0 }, room: { ...a.room, h: plan.room.h }, blocks: plan.blocks,
    walls, items: plan.items.map(i => ({ ...i, id: i.source })),
    openings: plan.openings.filter(o => !o.shared).map(o => ({ ...o, id: o.source })),
    bg: bg && bgMove(bg.bg, [plan.x0 - bg.home.x, plan.z0 - bg.home.z]) }, [...plan.room.parts, ...openCorners(plan.room, plan.joins, true)]);
}

export function splitRoom(p, dir, at, name) { // at은 새 벽의 중심선. 왼쪽·위쪽 방의 id를 유지한다.
  const v = dir === 'v', k = v ? 'x' : 'z', size = v ? 'w' : 'd', lo = at - WT / 2, hi = at + WT / 2;
  if (!Number.isInteger(at) || lo < 500 || p.room[size] - hi < 500) return '벽 양쪽에 최소 500mm씩 남겨 주세요.';
  const pieces = [0, 1].map(i => ({ ...p, items: [], walls: [], blocks: [], openings: [], id: i ? uid() : p.id, name: i ? name : p.name, bg: i ? null : p.bg }));
  const side = x => x < at ? 0 : 1, crosses = (a, b) => a < hi && b > lo;
  for (const it of p.items) {
    const s = shape(p, it);
    if (crosses(s['min' + k], s['max' + k])) return '분할선에 가구가 걸립니다. 가구나 분할선을 옮기세요.';
    pieces[side(it[k])].items.push(it);
  }
  for (const b of p.blocks) {
    if (crosses(b[k], b[k] + b[size])) return '분할선에 기둥이 걸립니다.';
    pieces[side(b[k])].blocks.push(b);
  }
  for (const w of p.walls) {
    if (w.dir === dir) {
      if (w[k] === at) continue; // 같은 자리의 안쪽 벽은 공유 벽으로 바뀐다
      if (Math.abs(w[k] - at) < WT) return '안쪽 벽과 너무 가깝습니다. 중심선을 맞추거나 분할선을 옮기세요.';
      pieces[side(w[k])].walls.push(w);
    } else {
      const end = w[k] + w.len, start = Math.max(w[k], hi);
      if (w[k] < lo) pieces[0].walls.push({ ...w, len: Math.min(end, lo) - w[k] });
      if (end > hi) pieces[1].walls.push({ ...w, [k]: start, len: end - start });
    }
  }
  if (pieces.some(q => q.walls.some(w => w.len < 300))) return '잘린 안쪽 벽의 길이가 300mm 미만입니다.';
  for (const o of p.openings) {
    if (horizontal(o) === v) {
      if (crosses(o.pos, o.pos + o.w)) return '분할선에 문이나 창문이 걸립니다.';
      pieces[side(o.pos)].openings.push(o);
    } else if (o.at === at) {
      const i = 'NW'.includes(o.wall) ? 1 : 0;
      pieces[i].openings.push({ ...o, at: i ? hi : lo });
    } else pieces[side(o.at)].openings.push(o);
  }
  const bounds = { x: 0, z: 0, w: p.room.w, d: p.room.d };
  const rooms = pieces.map((q, i) => {
    const clip = i ? { ...bounds, [k]: hi, [size]: p.room[size] - hi } : { ...bounds, [size]: lo };
    return rebuiltRoom(q, p.room.parts.map(b => intersectRect(b, clip)).filter(nonempty));
  });
  const error = rooms.find(q => typeof q === 'string');
  if (error) return error;
  const plan = housePlan({ projects: rooms, library: p.library });
  if (!plan.joins.length || floorArea(plan.room.parts) !== floorArea(p.room.parts)) return '분할선이 꺾인 모서리에 걸립니다. 위치를 조정하세요.';
  return rooms;
}

/* ---------- 간섭 판정 ---------- */
export const defOf = (proj, it) => proj.library.find(d => d.id === it.def);
const spot = (it, x, z) => { const co = Math.cos(it.rot * DEG), si = Math.sin(it.rot * DEG); return [it.x + x * co + z * si, it.z - x * si + z * co]; }; // 가구 로컬(중심 기준) 점 → 방 좌표
const rect = (it, x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]].map(([x, z]) => spot(it, x, z));
export function shape(proj, it) { // 방에 놓인 모양: 가구 전체의 발자국·높이 구간(바닥에서 it.y만큼 띄운 값)과 부품별 기운 상자
  const b = bounds(partsOf(defOf(proj, it))), y = it.y || 0, poly = rect(it, -b.W / 2, -b.D / 2, b.W / 2, b.D / 2), parts = partsOf(defOf(proj, it)).map(p => solid(it, p, b));
  // minx~maxz: 방 안에서 실제로 차지하는 범위(부품 기준). 비스듬히 놓은 가구는 감싸는 사각형 poly보다 좁고, 중심에 대칭이 아닐 수 있다
  const span = i => (parts.length ? parts.flatMap(p => [p.c[i] - p.e[i], p.c[i] + p.e[i]]) : poly.map(p => p[i / 2])), xs = span(0), zs = span(2);
  return { b, poly, y0: b.y0 + y, y1: b.y1 + y, low: b.y1 + y <= 30 /* 러그 등은 겹쳐도 된다. 높이 건 얇은 선반은 아니다 */, minx: Math.min(...xs), maxx: Math.max(...xs), minz: Math.min(...zs), maxz: Math.max(...zs), parts };
}
function solid(it, p, b) { // 부품 하나를 방 좌표의 기운 상자로: 중심 c, 단위 축 u[3], 반치수 h, 감싸는 축 정렬 상자의 반치수 e
  const co = Math.cos(it.rot * DEG), si = Math.sin(it.rot * DEG), R = rotOf(p), h = [p.w / 2, p.h / 2, p.d / 2], lx = p.x + h[0] - b.cx, lz = p.z + h[2] - b.cz, cy = (it.y || 0) + p.y + h[1];
  const u = [0, 1, 2].map(j => [R[0][j] * co + R[2][j] * si, R[1][j], R[2][j] * co - R[0][j] * si]); // 가구 회전 · 부품 회전
  const e = [0, 1, 2].map(i => Math.abs(u[0][i]) * h[0] + Math.abs(u[1][i]) * h[1] + Math.abs(u[2][i]) * h[2]);
  return { c: [it.x + lx * co + lz * si, cy, it.z - lx * si + lz * co], u, h, e, y0: cy - e[1] };
}
function hull(pts) { // 볼록 껍질(단조 사슬)
  pts = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = list => { const h = []; for (const p of list) { while (h.length > 1 && turn(h.at(-2), h.at(-1), p) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
  return [...half(pts), ...half(pts.reverse())];
}
// 기운 상자의 여덟 꼭짓점을 축 두 개(ax)의 평면에 내린 볼록 껍질
const flat = (p, ax) => hull([0, 1, 2, 3, 4, 5, 6, 7].map(i => ax.map(k => p.c[k] + [0, 1, 2].reduce((s, j) => s + (i >> j & 1 ? 1 : -1) * p.h[j] * p.u[j][k], 0))));
// 부품이 바닥에 드리우는 그림자(문 열림 영역과 견줄 때만 쓰므로 필요할 때 계산)
const foot = p => (p.poly ||= flat(p, [0, 2]));
const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
const radiusOn = (box, axis) => Math.abs(dot(box.u[0], axis)) * box.h[0] + Math.abs(dot(box.u[1], axis)) * box.h[1] + Math.abs(dot(box.u[2], axis)) * box.h[2];
function obbHit(a, b, tol = 1) { // 기운 상자끼리 분리축 판정: 면 법선 3+3, 모서리 쌍 9. 모든 축에서 tol(mm)보다 깊이 파고들어야 겹침
  const T = [b.c[0] - a.c[0], b.c[1] - a.c[1], b.c[2] - a.c[2]], axes = [...a.u, ...b.u];
  for (const p of a.u) for (const q of b.u) axes.push(cross(p, q));
  return axes.every(L => { const n = Math.hypot(...L); return n < 1e-9 /* 나란한 모서리 */ || Math.abs(dot(T, L)) < radiusOn(a, L) + radiusOn(b, L) - tol * n; });
}
export function overlap(A, B, tol = 1) { // 볼록 다각형 분리축 판정. tol(mm)보다 깊이 겹쳐야 겹침
  for (const poly of [A, B]) for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], nx = b[1] - a[1], nz = a[0] - b[0], len = Math.hypot(nx, nz);
    if (!len) continue;
    const span = pts => { const t = pts.map(q => (q[0] * nx + q[1] * nz) / len); return [Math.min(...t), Math.max(...t)]; };
    const [a0, a1] = span(A), [b0, b1] = span(B);
    if (a1 - b0 <= tol || b1 - a0 <= tol) return false;
  }
  return true;
}
const tall = (a, b) => a.y0 < b.y1 - 1 && b.y0 < a.y1 - 1; // 높이 구간이 겹치는가
const apart = (p, q) => [0, 1, 2].some(i => Math.abs(p.c[i] - q.c[i]) > p.e[i] + q.e[i] - 1); // 감싸는 상자부터 떨어져 있으면 볼 것 없다
const ZERO = { x: 0, z: 0, rot: 0 }, blockShape = b => ({ poly: rect(ZERO, b.x, b.z, b.x + b.w, b.z + b.d), y0: b.y, y1: b.y + b.h, parts: [solid(ZERO, b, { cx: 0, cz: 0 })] });
// 기둥과 안쪽 벽을 그릴 때 쓰는 실제 상자(창유리·윗벽 포함). 개구부의 빈 공간만 지나간다.
const fixed = (proj, openings = proj.openings) => wallBoxes(proj.room, openings, proj.blocks, proj.walls).filter(b => b.kind === 'block' || b.inner).map(blockShape);
const hit = (a, b) => tall(a, b) && overlap(a.poly, b.poly) && a.parts.some(p => b.parts.some(q => !apart(p, q) && obbHit(p, q))); // 부품 단위라 책상 밑 의자는 통과
// 감싸는 상자 안의 방 밖 칸 → [{ poly, apart(부품): 감싸는 상자부터 떨어졌는가 }]. '벽 밖'과 열림 막힘이 같이 쓴다(맞붙은 조각의 이음매는 방 안이라 걸려도 된다)
const outside = room => cells(room).out.map(r => ({ poly: rect(ZERO, r.x, r.z, r.x + r.w, r.z + r.d), apart: p => p.c[0] + p.e[0] <= r.x + 1 || p.c[0] - p.e[0] >= r.x + r.w - 1 || p.c[2] + p.e[2] <= r.z + 1 || p.c[2] - p.e[2] >= r.z + r.d - 1 }));
export function checker(proj) { // 가구 하나(놓아 볼 후보 포함)의 문제를 돌려주는 함수
  const { room } = proj, shapes = [...proj.items.map(it => [it.id, shape(proj, it)]), ...fixed(proj).map(s => [null /* 가구 id와 안 겹치게 */, s])];
  const zones = proj.openings.filter(o => o.type === 'door').map(o => [o, doorZone(o)]), outs = outside(room);
  return it => {
    const s = shape(proj, it), doors = s.low ? [] : zones.filter(([o, z]) => s.parts.some(p => p.y0 < o.h && overlap(foot(p), z))).map(([o]) => o.id);
    const why = s.minx < -1 || s.minz < -1 || s.maxx > room.w + 1 || s.maxz > room.d + 1 || outs.some(r => s.parts.some(p => !r.apart(p) && overlap(foot(p), r.poly))) ? '벽 밖' : s.y1 > room.h + 1 ? '천장 넘음' : doors.length ? '문 막음'
      : !s.low && shapes.some(([id, t]) => id !== it.id && !t.low && hit(s, t)) ? '겹침' : null;
    return { why, doors };
  };
}
export function conflicts(proj) {
  const chk = checker(proj), items = new Map(), doors = new Set();
  for (const it of proj.items) { const r = chk(it); if (r.why) items.set(it.id, r.why); r.doors.forEach(d => doors.add(d)); }
  return { items, doors };
}

export function place(proj, it, x, z) { // 벽·다른 가구·기둥 가장자리가 40mm 안이면 거기에 붙이고, 아니면 격자에 맞춘다
  const s = shape(proj, it), g = proj.room.snap || 1;
  const others = proj.items.filter(o => o !== it).map(o => shape(proj, o)), sg = segs(proj.room, proj.walls), face = s => s.at + (s.inner ? ('NW'.includes(s.wall) ? WT : -WT) / 2 : 0), wx = sg.filter(s => 'WE'.includes(s.wall)).map(face), wz = sg.filter(s => 'NS'.includes(s.wall)).map(face); // 모든 벽 면(안쪽 벽은 선 ± WT/2)
  const fix = (c, lo, hi, edges) => { // lo·hi: 중심에서 양쪽 가장자리까지. 비스듬히 놓은 가구는 둘이 다를 수 있다
    let best = 40, out = Math.round((c - lo) / g) * g + lo; // 붙을 데가 없으면 왼쪽·위쪽 끝을 격자에
    for (const e of edges) for (const v of [e + lo, e - hi]) if (Math.abs(v - c) < best) { best = Math.abs(v - c); out = v; } // 자석이 격자보다 먼저: 격자에 걸려 오른쪽·아래쪽 벽을 놓치지 않게
    return out;
  };
  return [fix(x, it.x - s.minx, s.maxx - it.x, [...wx, ...others.flatMap(o => [o.minx, o.maxx]), ...proj.blocks.flatMap(b => [b.x, b.x + b.w])]), fix(z, it.z - s.minz, s.maxz - it.z, [...wz, ...others.flatMap(o => [o.minz, o.maxz]), ...proj.blocks.flatMap(b => [b.z, b.z + b.d])])];
}
export function freeSpot(proj, it) { // 방 가운데에서 가까운 순으로 후보를 훑어 처음 나오는 빈자리
  const s = shape(proj, it), { w, d } = proj.room, chk = checker(proj), c = [];
  const axis = (lo, hi) => {
    if (hi < lo - 1e-9) return []; // 직각 회전의 소수 오차로 딱 맞는 자리가 빠지지 않게
    const out = [lo];
    for (let v = lo + 100; v < hi - 1e-9; v += 100) out.push(v);
    if (hi > lo + 1e-9) out.push(hi); // 격자에서 벗어나도 반대편 벽에 딱 붙는 위치를 본다
    return out;
  };
  const xs = axis(it.x - s.minx, w - (s.maxx - it.x)), zs = axis(it.z - s.minz, d - (s.maxz - it.z));
  for (const x of xs) for (const z of zs) c.push([x, z]);
  c.sort((a, b) => Math.hypot(a[0] - w / 2, a[1] - d / 2) - Math.hypot(b[0] - w / 2, b[1] - d / 2));
  c.push([w / 2, d / 2]); // 격자에서 못 찾으면 안내를 띄우기 전에 가운데도 검사한다
  return c.find(([x, z]) => !chk({ ...it, x, z }).why);
}

// 부품 중심 좌표의 문 부채꼴·서랍 사각형을 부품 높이로 늘인 각기둥. 가구와 부품을 모두 돌린 뒤의 꼭짓점과 분리축을 구한다.
function openingPrism(p, box) {
  const [w, h, d] = box.h, hinge = p.role === 'doorR' ? w : -w, len = p.z - BACK - 20;
  const profile = p.role === 'drawer' ? [[-w, d], [w, d], [w, d + len], [-w, d + len]]
    : [[hinge, d], ...[0, 1, 2, 3, 4, 5, 6].map(i => [hinge - 2 * hinge * Math.cos(i * Math.PI / 12), d + p.w * Math.sin(i * Math.PI / 12)])];
  const up = box.u[1], pts = [-h, h].flatMap(y => profile.map(([x, z]) => box.c.map((c, i) => c + x * box.u[0][i] + y * up[i] + z * box.u[2][i])));
  const sides = profile.map((_, i) => pts[(i + 1) % profile.length].map((v, k) => v - pts[i][k])), edges = [up, ...sides], normals = [up, ...sides.map(e => cross(e, up))];
  const ys = pts.map(v => v[1]), y0 = Math.min(...ys), y1 = Math.max(...ys), poly = hull(pts.map(([x, , z]) => [x, z]));
  const hits = q => { // 각기둥과 장애물의 면 법선, 양쪽 모서리 쌍의 외적. 1mm까지 맞닿은 것은 통과
    if (q.y0 >= y1 - 1 || q.c[1] + q.e[1] <= y0 + 1) return false;
    const overlaps = axis => {
      const n = Math.hypot(...axis);
      if (n < 1e-9) return true;
      const v = pts.map(p => dot(p, axis)), c = dot(q.c, axis), r = radiusOn(q, axis);
      return Math.max(...v) > c - r + n && Math.min(...v) < c + r - n;
    };
    return q.u.every(overlaps) && normals.every(overlaps) && edges.every(e => q.u.every(u => overlaps(cross(e, u))));
  };
  return { poly, y0, y1, hits };
}
// 가구의 문·서랍을 여는 데 드는 공간 → [{ poly, y0, y1, blocked }] (방 좌표). role이 붙은 부품만 본다.
export function openZones(proj, it) {
  const { room } = proj, parts = partsOf(defOf(proj, it)), b = bounds(parts), outs = outside(room);
  const others = [...proj.items.filter(o => o.id !== it.id).map(o => shape(proj, o)).filter(s => !s.low), ...fixed(proj)];
  return parts.filter(p => p.role).map(p => {
    const { poly, y0, y1, hits } = openingPrism(p, solid(it, p, b));
    const blocked = y0 < -1 || y1 > room.h + 1 || poly.some(([x, z]) => x < -1 || z < -1 || x > room.w + 1 || z > room.d + 1)
      || outs.some(r => overlap(poly, r.poly)) || others.some(s => s.parts.some(hits));
    return { poly, y0, y1, blocked };
  });
}
// 통로 보기: 둘레 벽의 문에서 사람(폭 600 → 반경 300)이 걸어서 닿지 않는 바닥 → { none: [{ x, z, w, d }](줄마다 이어 붙인 칸), area(m²), doors(둘레 벽의 문 수), starts(시작점이 된 문 수) }
// 막힌 칸: 방 밖·격자 밖, 기둥·안쪽 벽(문 자리는 뚫림), 머리 높이(1800) 아래에 걸친 가구 부품의 바닥 그림자(러그는 뺀다). 둘레 벽에 문이 없으면 칠하지 않는다
// shortcut: 50mm 칸 중심으로 보고 사람을 원이 아니라 정사각형으로 본다(±25mm, 50mm보다 가는 부품 하나만 있으면 놓칠 수 있다), 틀린 판정이 보고되면 칸을 줄이거나 원으로 부풀린다
export function walk(proj) {
  const { room } = proj, G = 50, R = 5 /* 중심이 300mm 안인 칸 */, nx = Math.ceil(room.w / G), nz = Math.ceil(room.d / G), N = nx * nz, cs = v => Math.ceil(v / G - .5), ce = v => Math.floor(v / G - .5); // 중심이 v 이상인 첫 칸, v 이하인 끝 칸
  const exterior = segs(room), doors = proj.openings.filter(o => o.type === 'door' && exterior.some(s => onSeg(s, o)));
  if (!doors.length) return { none: [], area: 0, doors: 0, starts: 0 };
  const bad = new Uint8Array(N).fill(1);
  for (const r of cells(room).inn) for (let j = Math.max(0, cs(r.z)); j <= Math.min(nz - 1, ce(r.z + r.d)); j++) for (let i = Math.max(0, cs(r.x)); i <= Math.min(nx - 1, ce(r.x + r.w)); i++) bad[j * nx + i] = 0;
  const passable = o => o.type === 'door' && o.w >= 600 && o.h >= 1800;
  // 사람의 통로에서 창(유리가 격자보다 얇다)과 작거나 낮은 문은 막힌 벽이다.
  const parts = [...proj.items.map(it => shape(proj, it)).filter(s => !s.low), ...fixed(proj, proj.openings.filter(passable))].flatMap(s => s.parts).filter(p => p.y0 < 1800);
  for (const p of parts) { // 바닥 그림자(볼록)에 중심이 드는 칸. 감은 방향에 상관없이 모든 변의 같은 쪽이면 안
    const f = foot(p), inPoly = (x, z) => { let s = 0; for (let k = 0; k < f.length; k++) { const a = f[k], b = f[(k + 1) % f.length], t = Math.sign((b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0])); if (t && s && t !== s) return false; s ||= t; } return true; };
    for (let j = Math.max(0, cs(p.c[2] - p.e[2])); j <= Math.min(nz - 1, ce(p.c[2] + p.e[2])); j++) for (let i = Math.max(0, cs(p.c[0] - p.e[0])); i <= Math.min(nx - 1, ce(p.c[0] + p.e[0])); i++) if (inPoly((i + .5) * G, (j + .5) * G)) bad[j * nx + i] = 1;
  }
  const grow = (a, edge) => { // 정사각형(2R+1칸)으로 부풀리기: 가로로 한 번, 세로로 한 번. edge = 격자 밖을 막힌 칸으로 볼지
    const pass = (src, n, m, ix) => { const out = new Uint8Array(N), s = new Int32Array(n + 1);
      for (let j = 0; j < m; j++) { for (let k = 0; k < n; k++) s[k + 1] = s[k] + src[ix(k, j)]; for (let k = 0; k < n; k++) out[ix(k, j)] = (edge && (k < R || k + R >= n)) || s[Math.min(n, k + R + 1)] > s[Math.max(0, k - R)] ? 1 : 0; }
      return out; };
    return pass(pass(a, nx, nz, (k, j) => j * nx + k), nz, nx, (k, i) => k * nx + i);
  };
  const near = grow(bad, true), seen = new Uint8Array(N), stack = new Int32Array(N);
  let top = 0, starts = 0;
  for (const o of doors.filter(passable)) { // 문 가운데에서 방 안쪽으로 300mm. 거기 설 수 없으면(문 앞을 가구가 막음) 시작점이 못 된다
    const [x, z] = at(FRAMES[o.wall](o), o.pos + o.w / 2, 300), i = Math.floor(x / G), j = Math.floor(z / G), k = j * nx + i;
    if (i < 0 || j < 0 || i >= nx || j >= nz || near[k]) continue;
    starts++; if (!seen[k]) { seen[k] = 1; stack[top++] = k; }
  }
  while (top) { const k = stack[--top], i = k % nx; for (const q of [i > 0 && k - 1, i < nx - 1 && k + 1, k - nx, k + nx]) if (q !== false && q >= 0 && q < N && !near[q] && !seen[q]) { seen[q] = 1; stack[top++] = q; } }
  const body = grow(seen, false), none = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx;) {
    if (bad[j * nx + i] || body[j * nx + i]) { i++; continue; }
    const k = i; while (i < nx && !bad[j * nx + i] && !body[j * nx + i]) i++;
    none.push({ x: k * G, z: j * G, w: Math.min(i * G, room.w) - k * G, d: Math.min((j + 1) * G, room.d) - j * G });
  }
  return { none, area: none.reduce((s, r) => s + r.w * r.d, 0) / 1e6, doors: doors.length, starts };
}

/* ---------- 재단 목록 ---------- */
export function cutList(parts) { // 세 치수를 큰 순으로 길이·폭·두께로 보고, 같은 것끼리 묶는다
  const m = new Map();
  for (const p of parts) {
    if (p.hw) continue;
    const [L, W, T] = [p.w, p.d, p.h].sort((a, b) => b - a), key = [L, W, T, p.color].join(), r = m.get(key) || { L, W, T, color: p.color, names: new Set(), n: 0 };
    r.n++; r.names.add(p.name.replace(/\s*\d+$/, '')); m.set(key, r);
  }
  const rows = [...m.values()].map(r => ({ ...r, name: [...r.names].join(', ') })).sort((a, b) => b.T - a.T || b.L - a.L || b.W - a.W);
  return { rows, area: rows.reduce((s, r) => s + (r.T <= 40 ? r.L * r.W * r.n / 1e6 : 0), 0) };
}
export const colorName = v => COLORS.find(x => x[1] === v)?.[0] || v;
export function buyList(parts, def) { // 사서 쓰는 것 → [{ name, spec, n }]: hw 부품, 경첩, 서랍 레일
  if (KINDS[def?.kind]?.ready) { // 모양을 나타내는 잎·줄기 등을 따로 주문하지 않는다
    const { W, D, H } = paramsOf(def);
    return [{ name: def.name, spec: [W, D, H].join('×'), n: 1 }];
  }
  const m = new Map(), add = (name, spec, n = 1) => { const k = name + '|' + spec, r = m.get(k) || { name, spec, n: 0 }; r.n += n; m.set(k, r); };
  for (const p of parts) if (p.hw) add(p.name.replace(/\s*\d+$/, ''), [p.w, p.d, p.h].sort((a, b) => b - a).join('×')); // 큰 치수부터: 세운 손잡이와 눕힌 손잡이가 한 줄
  for (const p of parts) if (p.role === 'doorL' || p.role === 'doorR') add('경첩', '', p.h <= 900 ? 2 : p.h <= 1600 ? 3 : p.h <= 2000 ? 4 : 5); // 문 높이 기준 어림
  for (const p of parts) { // 레일 길이: 250~600(50 간격) 중 몸통 깊이(p.z) − 26(뒷판 6 + 여유 20, drawers의 bd) 이하 최댓값
    const len = Math.min(600, Math.floor((p.z - BACK - 20) / 50) * 50);
    if (p.role === 'drawer' && len >= 250) add('서랍 레일(쌍)', len + 'mm');
  }
  return [...m.values()];
}
const q = s => `"${String(s).replace(/"/g, '""')}"`;
export const cutCSV = (rows, buy = []) => ['부품,길이(mm),폭(mm),두께(mm),수량,재료', ...rows.map(r => [q(r.name), r.L, r.W, r.T, r.n, colorName(r.color)].join(',')),
  ...(buy.length ? ['', '구매품,규격,수량', ...buy.map(b => [q(b.name), q(b.spec), b.n].join(','))] : [])].join('\r\n');

/* ---------- 판재 배치 ---------- */
export function cutOpts(raw) { // 원판 길이·폭과 톱날 두께(공구 설정이라 방이 아니라 저장본 최상위에 둔다)
  const L = num(raw?.L, 2440, 300, 5000), W = num(raw?.W, 1220, 300, 3000);
  return { L: Math.max(L, W), W: Math.min(L, W), kerf: num(raw?.kerf, 3, 0, 10) };
}
// cutList 줄 → 두께·색이 같은 묶음마다 [{ T, color, sheets: [[{ name, l, w, x, y }]], over: [{ name, l, w }] }]. 두께 40mm 이하만(면적 계산과 같은 기준)
// 조각의 긴 쪽은 늘 원판 길이 방향(결 유지, 돌리지 않음). 띠 단위라 길게 켠 뒤 토막 내는 순서와 같다
// shortcut: 띠 채우기라 최적이 아니다, 버리는 판재가 아까워지면 길로틴 최적 맞춤으로 바꾼다
export function nest(rows, o) {
  const groups = new Map();
  for (const r of rows) {
    if (r.T > 40) continue;
    const key = r.T + r.color, g = groups.get(key) || { T: r.T, color: r.color, sheets: [], over: [], pcs: [] };
    for (let i = 0; i < r.n; i++) (r.L > o.L || r.W > o.W ? g.over : g.pcs).push({ name: r.name, l: r.L, w: r.W });
    groups.set(key, g);
  }
  return [...groups.values()].map(({ pcs, ...g }) => {
    const strips = [], next = []; // strips: { s: 원판 번호, y, w, x: 다음 조각 자리 }, next: 원판마다 다음 띠의 y
    for (const p of pcs.sort((a, b) => b.w - a.w || b.l - a.l)) { // 폭이 넓은 순
      let t = strips.find(t => p.w <= t.w && t.x + p.l <= o.L);
      if (!t) {
        let s = next.findIndex(y => y + p.w <= o.W);
        if (s < 0) { s = next.push(0) - 1; g.sheets.push([]); }
        strips.push(t = { s, y: next[s], w: p.w, x: 0 }); next[s] += p.w + o.kerf;
      }
      g.sheets[t.s].push({ ...p, x: t.x, y: t.y }); t.x += p.l + o.kerf;
    }
    return g;
  });
}

/* ---------- DAE (COLLADA 1.4.1, Z_UP, mm) ---------- */
// 내보낼 묶음: 가구 하나만(def) 또는 방 전체. 묶음마다 상자는 묶음 로컬 좌표(y↑)
export function exportNodes(proj, def) {
  const node = (d, x = 0, z = 0, rot = 0, y = 0) => { const parts = partsOf(d), b = bounds(parts); return { name: d.name, x, y, z, rot, boxes: parts.map(p => ({ ...p, x: p.x - b.cx, z: p.z - b.cz })) }; };
  if (def) return [node(def)];
  const { room } = proj, walls = wallBoxes(room, proj.openings, proj.blocks, proj.walls).filter(b => b.kind !== 'glass').map(b => ({ ...b, name: b.kind === 'block' ? '기둥' : '벽', color: room.wall }));
  return [{ name: proj.rooms ? proj.name : '방', x: 0, z: 0, rot: 0, boxes: [...(proj.floors || cells(room).inn).map(c => ({ name: '바닥', x: c.x, y: -50, z: c.z, w: c.w, d: c.d, h: 50, color: c.color || room.floor })), ...walls] }, ...proj.items.map(it => node(defOf(proj, it), it.x, it.z, it.rot, it.y))];
}
const xml = s => String(s).replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
// 꼭짓점 번호 = X비트 + 2·Y비트 + 4·Z비트. 면마다 바깥에서 볼 때 반시계: -Z +Z -Y +Y -X +X
const TRI = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]].map(([a, b, d, e], f) => [a, b, d, a, d, e].map(v => `${v} ${f}`).join(' ')).join(' ');
export function toDAE(nodes) {
  const f = v => +v.toFixed(3), colors = [...new Set(nodes.flatMap(n => n.boxes.map(b => b.color)))], now = new Date().toISOString();
  const rgb = v => [1, 3, 5].map(i => f(parseInt(v.slice(i, i + 2), 16) / 255)).join(' ');
  const src = (id, count, data) => `<source id="${id}"><float_array id="${id}a" count="${count * 3}">${data}</float_array><technique_common><accessor source="#${id}a" count="${count}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>`;
  let geo = '', scene = '', gi = 0;
  nodes.forEach((n, ni) => {
    // y-up의 y축 회전 θ는 (X,Y,Z) = (x,−z,y)에서 Z축 회전 +θ가 된다(det = +1, 면 방향 유지)
    const co = f(Math.cos(n.rot * DEG)), si = f(Math.sin(n.rot * DEG));
    scene += `<node id="n${ni}" name="${xml(n.name)}"><matrix>${co} ${-si} 0 ${n.x} ${si} ${co} 0 ${-n.z} 0 0 1 ${n.y || 0} 0 0 0 1</matrix>`;
    for (const b of n.boxes) {
      const id = 'g' + gi++, R = rotOf(b), h = [b.w / 2, b.h / 2, b.d / 2], c = [b.x + h[0], -(b.z + h[2]), b.y + h[1]], v = [];
      const zup = (x, y, z) => { const r = R.map(r => r[0] * x + r[1] * y + r[2] * z); return [r[0], -r[2], r[1]]; }; // 부품 회전 후 Z_UP으로
      for (let i = 0; i < 8; i++) v.push(...zup((i & 1 ? 1 : -1) * h[0], (i >> 2 ? 1 : -1) * h[1], (i >> 1 & 1 ? -1 : 1) * h[2]).map((t, k) => t + c[k]));
      const nrm = [[0, -1, 0], [0, 1, 0], [0, 0, 1], [0, 0, -1], [-1, 0, 0], [1, 0, 0]].flatMap(n => zup(...n)); // TRI의 면 순서(-Z +Z -Y +Y -X +X)에 맞춘 y-up 법선
      geo += `<geometry id="${id}" name="${xml(b.name)}"><mesh>${src(id + 'p', 8, v.map(f).join(' '))}${src(id + 'n', 6, nrm.map(f).join(' '))}<vertices id="${id}v"><input semantic="POSITION" source="#${id}p"/></vertices><triangles material="m" count="12"><input semantic="VERTEX" source="#${id}v" offset="0"/><input semantic="NORMAL" source="#${id}n" offset="1"/><p>${TRI}</p></triangles></mesh></geometry>`;
      scene += `<node name="${xml(b.name)}"><instance_geometry url="#${id}"><bind_material><technique_common><instance_material symbol="m" target="#m${b.color.slice(1)}"/></technique_common></bind_material></instance_geometry></node>`;
    }
    scene += '</node>';
  });
  return `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
<asset><contributor><authoring_tool>FunModel</authoring_tool></contributor><created>${now}</created><modified>${now}</modified><unit name="millimeter" meter="0.001"/><up_axis>Z_UP</up_axis></asset>
<library_effects>${colors.map(v => `<effect id="e${v.slice(1)}"><profile_COMMON><technique sid="common"><lambert><diffuse><color>${rgb(v)} 1</color></diffuse></lambert></technique></profile_COMMON></effect>`).join('')}</library_effects>
<library_materials>${colors.map(v => `<material id="m${v.slice(1)}" name="${xml(colorName(v))}"><instance_effect url="#e${v.slice(1)}"/></material>`).join('')}</library_materials>
<library_geometries>${geo}</library_geometries>
<library_visual_scenes><visual_scene id="scene">${scene}</visual_scene></library_visual_scenes>
<scene><instance_visual_scene url="#scene"/></scene>
</COLLADA>`;
}

/* ---------- GLB (glTF 2.0 바이너리, Y_UP, m) ---------- */
// 상자는 모두 한 변 1인 정육면체 하나(24꼭짓점)를 나눠 쓰고 노드의 크기·회전으로 치수를 준다. 메시는 색마다 하나. 좌표축은 모델과 같다(x→, y↑, z 앞)
export function toGLB(nodes) {
  const m = v => +(v / 1000).toFixed(6) || 0, colors = [...new Set(nodes.flatMap(n => n.boxes.map(b => b.color)))], pos = [], nrm = [], idx = [], list = [];
  for (let a = 0; a < 3; a++) for (const s of [-1, 1]) { // 면마다 바깥에서 볼 때 반시계
    const k = pos.length / 3, put = (u, v) => { const p = [0, 0, 0], n = [0, 0, 0]; p[a] = s / 2; n[a] = s; p[(a + 1) % 3] = u / 2; p[(a + 2) % 3] = v * s / 2; pos.push(...p); nrm.push(...n); };
    put(-1, -1); put(1, -1); put(1, 1); put(-1, 1); idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  const quat = (rx, ry, rz) => { // 오일러 XYZ → 사원수(rotOf와 같은 회전)
    const [a, b, c, d, e, f] = [rx, ry, rz].flatMap(v => [Math.cos((v || 0) * DEG / 2), Math.sin((v || 0) * DEG / 2)]);
    return [b * c * e + a * d * f, a * d * e - b * c * f, a * c * f + b * d * e, a * c * e - b * d * f];
  };
  const lin = v => { const t = parseInt(v, 16) / 255; return +(t <= .04045 ? t / 12.92 : ((t + .055) / 1.055) ** 2.4).toFixed(5); }; // glTF의 색은 선형 값
  const roots = nodes.map(n => {
    const kids = n.boxes.map(b => list.push({ name: b.name, mesh: colors.indexOf(b.color), translation: [b.x + b.w / 2, b.y + b.h / 2, b.z + b.d / 2].map(m), scale: [b.w, b.h, b.d].map(m), ...((b.rx || b.ry || b.rz) && { rotation: quat(b.rx, b.ry, b.rz) }) }) - 1);
    return list.push({ name: n.name, translation: [n.x, n.y || 0, n.z].map(m), rotation: quat(0, n.rot, 0), ...(kids.length && { children: kids }) }) - 1;
  });
  const json = { asset: { version: '2.0', generator: 'FunModel' }, scene: 0, scenes: [{ nodes: roots }], nodes: list,
    ...(colors.length && { // 부품이 없는 가구면 메시도 없다(glTF는 빈 배열을 허용하지 않는다)
      meshes: colors.map((v, i) => ({ name: colorName(v), primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: i }] })),
      materials: colors.map(v => ({ name: colorName(v), pbrMetallicRoughness: { baseColorFactor: [...[1, 3, 5].map(i => lin(v.slice(i, i + 2))), 1], metallicFactor: 0, roughnessFactor: .8 } })),
      accessors: [{ bufferView: 0, componentType: 5126, count: 24, type: 'VEC3', min: [-.5, -.5, -.5], max: [.5, .5, .5] }, { bufferView: 1, componentType: 5126, count: 24, type: 'VEC3' }, { bufferView: 2, componentType: 5123, count: 36, type: 'SCALAR' }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 288, target: 34962 }, { buffer: 0, byteOffset: 288, byteLength: 288, target: 34962 }, { buffer: 0, byteOffset: 576, byteLength: 72, target: 34963 }],
      buffers: [{ byteLength: 648 }] }) };
  const text = new TextEncoder().encode(JSON.stringify(json)), len = Math.ceil(text.length / 4) * 4, bin = colors.length ? 656 : 0; // 청크는 4바이트 단위, JSON의 남는 자리는 공백
  const out = new Uint8Array(20 + len + bin).fill(32), v = new DataView(out.buffer), u32 = (at, x) => v.setUint32(at, x, true), at = 28 + len;
  u32(0, 0x46546c67); u32(4, 2); u32(8, out.length); u32(12, len); u32(16, 0x4e4f534a); out.set(text, 20);
  if (bin) { u32(20 + len, 648); u32(24 + len, 0x004e4942); [...pos, ...nrm].forEach((x, i) => v.setFloat32(at + i * 4, x, true)); idx.forEach((x, i) => v.setUint16(at + 576 + i * 2, x, true)); }
  return out;
}

/* ---------- SVG: 판재 배치도, 치수 도면. viewBox 단위 = mm. 패널에 innerHTML로도 넣으므로 사용자 문자열은 xml()을 거친다 ---------- */
const r1 = v => +v.toFixed(1);
const svg = (w, h, fs, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${r1(w)} ${r1(h)}" font-family="system-ui, sans-serif" font-size="${r1(fs)}" fill="#111"><rect width="${r1(w)}" height="${r1(h)}" fill="#fff"/>${body}</svg>`;
export function nestSVG(groups, o) { // 원판을 세로로 쌓고 원판마다 제목, 조각마다 이름과 길이×폭
  const pad = 40, th = 80;
  let y = pad, body = '';
  for (const g of groups) g.sheets.forEach((sheet, i) => {
    body += `<text x="${pad}" y="${y + 52}" font-weight="600">${g.T}mm ${xml(colorName(g.color))} ${i + 1}/${g.sheets.length}</text><rect x="${pad}" y="${y + th}" width="${o.L}" height="${o.W}" fill="#eceff2" stroke="#222" stroke-width="3"/>`;
    for (const p of sheet) {
      const t = `${p.name} ${p.l}×${p.w}`, fs = Math.max(8, Math.min(40, p.w * .5, p.l / t.length / .8));
      body += `<rect x="${pad + p.x}" y="${y + th + p.y}" width="${p.l}" height="${p.w}" fill="${xml(g.color)}" stroke="#222" stroke-width="2"/><text x="${pad + p.x + p.l / 2}" y="${y + th + p.y + p.w / 2}" font-size="${r1(fs)}" text-anchor="middle" dominant-baseline="central" paint-order="stroke" stroke="#fff" stroke-width="${r1(fs / 5)}" stroke-linejoin="round">${xml(t)}</text>`;
    }
    y += th + o.W + pad;
  });
  return svg(o.L + 2 * pad, y, 48, body);
}
// 3각법: 평면도 위, 정면도 아래, 우측면도 오른쪽. 부품을 제 색으로 뒤에서부터 덮어 그려 가려진 선을 처리한다
// shortcut: 덮어 그리기라 서로 엇갈린 부품은 순서가 틀릴 수 있다, 부품별 치수는 재단 목록으로 대신한다
function drawing(def) { // SVG·DXF가 같이 쓰는 배치: 그림마다 뒤에서부터 늘어놓은 다각형, 전체 치수(끝 눈금·치수선·끝 눈금). y는 아래로
  const parts = partsOf(def), b = bounds(parts), S = parts.map(p => ({ ...solid({ x: 0, z: 0, rot: 0 }, p, b), color: p.color })); // 가구 중심 좌표의 기운 상자
  const { W, D } = b, yb = Math.min(0, b.y0), H = b.y1 - yb, u = Math.max(W + D, D + H) / 60, m = 8 * u, top = 2 * m, fy = top + D + m, sx = m + W + m;
  const views = [ // [내리는 축 둘, 보는 방향 축(가까운 것이 나중), 화면 좌표]
    [[0, 2], 1, ([x, z]) => [m + x + W / 2, top + z + D / 2]],   // 평면도
    [[0, 1], 2, ([x, y]) => [m + x + W / 2, fy + b.y1 - y]],     // 정면도
    [[2, 1], 0, ([z, y]) => [sx + D / 2 - z, fy + b.y1 - y]],    // 우측면도: 앞(+z)이 정면도 쪽(왼쪽)
  ];
  const polys = views.map(([ax, k, to]) => [...S].sort((p, q) => p.c[k] + p.e[k] - q.c[k] - q.e[k]).map(p => ({ pts: flat(p, ax).map(to), color: p.color })));
  const dims = [[m, fy + H + 3 * u, m + W, fy + H + 3 * u, W], [m - 3 * u, fy, m - 3 * u, fy + b.y1, b.H], [m - 3 * u, top, m - 3 * u, top + D, D]] // 전체 가로·높이(바닥에서)·깊이
    .map(([x1, y1, x2, y2, v]) => { const side = x1 === x2, [tx, ty] = side ? [u, 0] : [0, u]; return { side, v, x: (x1 + x2) / 2, y: (y1 + y2) / 2, lines: [[[x1 - tx, y1 - ty], [x1 + tx, y1 + ty]], [[x1, y1], [x2, y2]], [[x2 - tx, y2 - ty], [x2 + tx, y2 + ty]]] }; });
  return { u, m, polys, dims, w: sx + D + m, h: fy + H + m };
}
const pathOf = dims => dims.flatMap(d => d.lines).map(([a, b]) => `M${a.map(r1).join(' ')}L${b.map(r1).join(' ')}`).join('');
export function drawingSVG(def) {
  const { u, m, dims, w, h, ...g } = drawing(def), polys = g.polys.flat().map(p => `<polygon points="${p.pts.map(v => v.map(r1).join()).join(' ')}" fill="${xml(p.color)}"/>`).join('');
  const texts = dims.map(({ side, v, ...d }) => { const x = r1(d.x), y = r1(d.y); return side ? `<text x="${x}" y="${y}" dy="${r1(-u)}" text-anchor="middle" transform="rotate(-90 ${x} ${y})">${Math.round(v)}</text>` : `<text x="${x}" y="${y}" dy="${r1(2.8 * u)}" text-anchor="middle">${Math.round(v)}</text>`; }).join('');
  return svg(w, h, 2.2 * u, `<text x="${r1(m)}" y="${r1(m)}" font-size="${r1(3 * u)}" font-weight="600">${xml(def.name)} · 단위 mm</text><g stroke="#222" stroke-width="${r1(u / 6)}" stroke-linejoin="round">${polys}</g><path d="${pathOf(dims)}" fill="none" stroke="#b86e00" stroke-width="${r1(u / 6)}"/>${texts}`);
}
// 방 평면도(PNG·인쇄가 같이 쓴다): 바닥, 벽(개구부 위·아래 조각은 빼고 유리는 다른 색)·기둥, 문 열림(점선), 가구 발자국(낮은 것부터)과 이름·W × D,
// 치수: 위·왼쪽 바깥에 방 안치수, 문·창문이 있는 벽마다 바깥쪽에 모서리→개구부→모서리 이어 붙인 치수. 가구 발자국만 <polygon>이다
function plan(proj) { // SVG·DXF가 같이 쓰는 내용: 벽·유리·기둥 상자, 문 열림, 낮은 것부터 늘어놓은 가구, 이름표, 치수
  const { room } = proj, u = Math.max(room.w, room.d) / 80, dims = [];
  const boxes = wallBoxes(room, proj.openings, proj.blocks, proj.walls).filter(b => b.kind === 'glass' || b.kind === 'block' || (b.kind === 'wall' && b.h >= room.h));
  const doors = proj.openings.filter(o => o.type === 'door').map(doorZone);
  const items = proj.items.map(it => [defOf(proj, it), shape(proj, it), it]).sort((a, b) => a[1].y1 - b[1].y1);
  const names = proj.rooms ? proj.rooms.flatMap(({ name, area, mid: b }) => {
    const x = b.x + b.w / 2, z = b.z + b.d / 2, t = Math.min(u, b.w / 10, b.d / 5);
    return [[name, x, z - t, Math.min(2 * t, b.w * .9 / name.length), 700], [area.toFixed(1) + ' m²', x, z + t, 1.5 * t]];
  })
    : items.flatMap(([d, s, it]) => [[d.name, it.x, it.z - u, 1.8 * u, 600], [`${Math.round(s.b.W)} × ${Math.round(s.b.D)}`, it.x, it.z + u, 1.4 * u]]);
  const dim = (sg, s0, s1, off) => { // 벽 sg({ wall, at })의 구간 s0~s1을 벽 바깥 off에: 치수선, 양 끝 눈금, 가운데 숫자(세로 벽은 돌려 쓴다)
    if (s1 - s0 < 1) return;
    const f = FRAMES[sg.wall](sg), pt = (s, t) => at(f, s, -t), [x, y] = at(f, (s0 + s1) / 2, -off - 1.6 * u);
    dims.push({ side: 'WE'.includes(sg.wall), v: s1 - s0, x, y, lines: [[pt(s0, off), pt(s1, off)], [pt(s0, off - u), pt(s0, off + u)], [pt(s1, off - u), pt(s1, off + u)]] });
  };
  for (const sg of proj.rooms ? [] : segs(room, proj.walls)) { // 집 전체에서는 방 사이에 치수선이 겹쳐 전체 치수만 표시한다
    const ops = proj.openings.filter(o => onSeg(sg, o));
    if (!ops.length) continue;
    const cuts = [...new Set([sg.s0, ...ops.flatMap(o => [o.pos, o.pos + o.w]), sg.s1])].sort((a, b) => a - b);
    cuts.slice(1).forEach((s, i) => dim(sg, cuts[i], s, WT + 2 * u));
  }
  dim({ wall: 'N', at: 0 }, 0, room.w, WT + 6 * u); dim({ wall: 'W', at: 0 }, 0, room.d, WT + 6 * u); // 전체(감싸는 크기)
  return { u, boxes, doors, items, names, dims };
}
export function planSVG(proj) {
  const { room } = proj, { u, boxes, doors, items, names, dims } = plan(proj), o = WT + 10 * u, P = pts => pts.map(([x, z]) => `${r1(x)},${r1(z)}`).join(' ');
  const walls = boxes.map(b => `<rect x="${r1(b.x)}" y="${r1(b.z)}" width="${r1(b.w)}" height="${r1(b.d)}" fill="${b.kind === 'glass' ? '#7db7d8' : '#3a424b'}"/>`).join('');
  const swing = doors.map(z => `M${P(z).replace(/ /g, 'L')}Z`).join('');
  const label = ([t, x, y, fs, w = 400]) => `<text x="${r1(x)}" y="${r1(y)}" font-size="${r1(fs)}" font-weight="${w}" text-anchor="middle" dominant-baseline="central" paint-order="stroke" stroke="#fff" stroke-width="${r1(fs / 4)}" stroke-linejoin="round">${xml(t)}</text>`;
  const feet = items.map(([d, s]) => `<polygon points="${P(s.poly)}" fill="${partsOf(d)[0]?.color || '#ccc'}"/>`).join('');
  const texts = dims.map(d => { const x = r1(d.x), y = r1(d.y); return `<text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central"${d.side ? ` transform="rotate(-90 ${x} ${y})"` : ''}>${Math.round(d.v)}</text>`; }).join('');
  const g = proj.bg, under = g ? `<image href="${xml(g.src)}" x="${r1(g.x)}" y="${r1(g.z)}" width="${r1(g.w)}" height="${r1(g.w * g.ar)}" opacity="${g.op}" preserveAspectRatio="none"/>` : ''; // 밑그림: 바닥 위·가구 아래
  return svg(room.w + 2 * o, room.d + 2 * o, 2.2 * u, `<g transform="translate(${r1(o)} ${r1(o)})">${(proj.floors || room.parts).map(p => `<rect x="${p.x}" y="${p.z}" width="${p.w}" height="${p.d}" fill="${p.color || room.floor}"/>`).join('')}${under}${walls}
<path d="${swing}" fill="none" stroke="#3a424b" stroke-width="${r1(u / 8)}" stroke-dasharray="${r1(u)} ${r1(u * .7)}"/><g stroke="#3a424b" stroke-width="${r1(u / 12)}" stroke-linejoin="round">${feet}</g>${names.map(label).join('')}
<path d="${pathOf(dims)}" fill="none" stroke="#b86e00" stroke-width="${r1(u / 8)}"/>${texts}<text x="${r1(-WT)}" y="${r1(room.d + WT + 8.5 * u)}" font-size="${r1(2.6 * u)}" font-weight="600">${xml(proj.name)} · 단위 mm</text></g>`);
}

/* ---------- DXF (R12 = AC1009, mm, 1:1): 판재 배치도, 치수 도면, 평면도. 가장 널리 읽히는 옛 형식이라 단위 표시가 없다 ---------- */
// 층 이름은 R12 규칙(영문 대문자·숫자·_)을 따른다. 값 = AutoCAD 색 번호. CNC는 CUT만 켜고 쓴다
const LAYERS = { SHEET: 8, CUT: 7, OUTLINE: 7, HIDDEN: 8, WALL: 7, COLUMN: 7, WINDOW: 5, DOOR: 3, FURNITURE: 30, DIM: 1, TEXT: 7 };
function dxf(base) { // 받는 좌표는 SVG처럼 y가 아래로. base = DXF의 y 0이 될 y
  const out = [], used = new Set(), lo = [Infinity, Infinity], hi = [-Infinity, -Infinity], n = v => +v.toFixed(3) || 0;
  const xy = ([x, y], k = 0) => { const p = [n(x), n(base - y)]; p.forEach((v, i) => { lo[i] = Math.min(lo[i], v); hi[i] = Math.max(hi[i], v); }); return [10 + k, p[0], 20 + k, p[1], 30 + k, 0]; };
  const add = (type, layer, ...v) => { used.add(layer); out.push(0, type, 8, layer, ...v); };
  // 한글 등은 \U+XXXX로 적어 파일이 ASCII로만 남는다. 줄바꿈이 섞인 이름은 파일 구조를 깨므로 공백으로
  const esc = t => String(t).replace(/[\x00-\x1f\x7f]/g, ' ').replace(/[^\x20-\x7e]/gu, ch => ch.length > 1 ? '?' : '\\U+' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
  return {
    line: (layer, a, b) => add('LINE', layer, ...xy(a), ...xy(b, 1)),
    poly(layer, pts) { add('POLYLINE', layer, 66, 1, 10, 0, 20, 0, 30, 0, 70, 1); for (const p of pts) add('VERTEX', layer, ...xy(p)); add('SEQEND', layer); }, // 닫힌 선
    rect(layer, x, y, w, h) { this.poly(layer, [[x, y + h], [x + w, y + h], [x + w, y], [x, y]]); },
    text: (layer, t, x, y, h, { left, side } = {}) => add('TEXT', layer, ...xy([x, y]), 40, n(h), 1, esc(t), 50, side ? 90 : 0, 7, 'KR', ...(left ? [] : [72, 1, ...xy([x, y], 1), 73, 2])), // 기본은 가운데 맞춤, left는 왼쪽 아래가 (x, y)
    dims(list, u) { for (const d of list) { for (const [a, b] of d.lines) this.line('DIM', a, b); this.text('DIM', Math.round(d.v), d.x + (d.dx || 0), d.y + (d.dy || 0), 1.6 * u, d); } },
    end() {
      const table = (name, rows) => [0, 'TABLE', 2, name, 70, rows.length, ...rows.flat(), 0, 'ENDTAB'], ext = v => v.map(x => (Number.isFinite(x) ? x : 0));
      return [0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', ...[['$EXTMIN', ext(lo)], ['$EXTMAX', ext(hi)]].flatMap(([k, [x, y]]) => [9, k, 10, x, 20, y, 30, 0]), 0, 'ENDSEC', 0, 'SECTION', 2, 'TABLES',
        ...table('LTYPE', [[0, 'LTYPE', 2, 'CONTINUOUS', 70, 0, 3, 'Solid line', 72, 65, 73, 0, 40, 0], [0, 'LTYPE', 2, 'DASHED', 70, 0, 3, 'Dashed', 72, 65, 73, 2, 40, 30, 49, 20, 49, -10]]),
        ...table('LAYER', ['0', ...used].map(k => [0, 'LAYER', 2, k, 70, 0, 62, LAYERS[k] || 7, 6, k === 'HIDDEN' || k === 'DOOR' ? 'DASHED' : 'CONTINUOUS'])),
        ...table('STYLE', [[0, 'STYLE', 2, 'KR', 70, 0, 40, 0, 41, 1, 50, 0, 71, 0, 42, 2.5, 3, 'malgun.ttf', 4, '']]), 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES', ...out, 0, 'ENDSEC', 0, 'EOF']
        .join('\r\n') + '\r\n';
    },
  };
}
export function nestDXF(groups, o) { // 첫 원판의 왼쪽 아래가 원점. 원판은 아래로 200mm씩 띄워 쌓고, 조각은 닫힌 선이다(톱날 두께는 조각 사이에 이미 비어 있다)
  const f = dxf(o.W);
  let y = 0;
  for (const g of groups) g.sheets.forEach((sheet, i) => {
    f.rect('SHEET', 0, y, o.L, o.W); f.text('TEXT', `${g.T}mm ${colorName(g.color)} ${i + 1}/${g.sheets.length}`, 0, y - 40, 48, { left: true });
    for (const p of sheet) { const t = `${p.name} ${p.l}×${p.w}`; f.rect('CUT', p.x, y + p.y, p.l, p.w); f.text('TEXT', t, p.x + p.l / 2, y + p.y + p.w / 2, Math.max(5, Math.min(30, p.w * .4, p.l / t.length / 1.1))); }
    y += o.W + 200;
  });
  return f.end();
}
// 뒤에서부터 늘어놓은 볼록 다각형의 변 → { seen, hid }: 앞 다각형 안쪽을 지나는 구간은 hid. 한 직선 위의 겹친 선은 하나로 합친다(맞붙은 판재의 변, 보이는 선 밑의 숨은 선)
function edges(polys) {
  const lines = new Map(), E = .01;
  const join = list => list.sort((a, b) => a[0] - b[0]).reduce((r, [a, b]) => { if (r.length && a <= r.at(-1)[1] + E) r.at(-1)[1] = Math.max(r.at(-1)[1], b); else r.push([a, b]); return r; }, []);
  const minus = (list, holes) => holes.reduce((r, [a, b]) => r.flatMap(([s, t]) => [[s, Math.min(t, a)], [Math.max(s, b), t]].filter(([p, q]) => q - p > E)), list);
  const faces = polys.map(({ pts }) => { // 변마다 안쪽을 향하는 단위 법선과 거리
    const area = pts.reduce((s, [x, y], i) => { const q = pts[(i + 1) % pts.length]; return s + x * q[1] - q[0] * y; }, 0), k = Math.sign(area);
    return pts.map(([x, y], i) => { const q = pts[(i + 1) % pts.length], l = Math.hypot(q[0] - x, q[1] - y) || 1, n = [-(q[1] - y) / l * k, (q[0] - x) / l * k]; return [...n, n[0] * x + n[1] * y]; });
  });
  polys.forEach(({ pts }, i) => pts.forEach((a, j) => {
    const b = pts[(j + 1) % pts.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < E) return;
    let u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    if (u[0] < -1e-9 || (u[0] < 1e-9 && u[1] < 0)) u = [-u[0], -u[1]]; // 반대로 그은 변도 같은 직선으로
    const c = u[0] * a[1] - u[1] * a[0], pos = p => p[0] * u[0] + p[1] * u[1], s = [pos(a), pos(b)].sort((m, n) => m - n), key = [u[0] * 1e4, u[1] * 1e4, c * 10].map(Math.round).join();
    const holes = faces.slice(i + 1).flatMap(f => { // 직선 p = t·u + c·(−u1, u0)을 앞 다각형의 모든 변으로 자른다
      let [t0, t1] = s;
      for (const [nx, ny, d] of f) { const k = nx * u[0] + ny * u[1], h = c * (ny * u[0] - nx * u[1]) - d; if (Math.abs(k) < 1e-9) { if (h < E) return []; } else if (k > 0) t0 = Math.max(t0, -h / k); else t1 = Math.min(t1, -h / k); }
      return t1 - t0 > E ? [[t0, t1]] : [];
    });
    const r = lines.get(key) || { u, c, seen: [], hid: [] };
    r.seen.push(...minus([s], holes)); r.hid.push(...holes); lines.set(key, r);
  }));
  const out = { seen: [], hid: [] };
  for (const { u, c, ...r } of lines.values()) { const seen = join(r.seen), at = t => [t * u[0] - c * u[1], t * u[1] + c * u[0]]; for (const [k, list] of [['seen', seen], ['hid', minus(join(r.hid), seen)]]) out[k].push(...list.map(v => v.map(at))); }
  return out;
}
export function drawingDXF(def) { // drawingSVG와 같은 배치. 색을 덮어 가리는 대신 가려진 선을 HIDDEN 층의 점선으로 나눈다
  const { u, m, polys, dims, h } = drawing(def), f = dxf(h);
  for (const view of polys) { const { seen, hid } = edges(view); for (const [a, b] of seen) f.line('OUTLINE', a, b); for (const [a, b] of hid) f.line('HIDDEN', a, b); }
  f.dims(dims.map(d => ({ ...d, ...(d.side ? { dx: -1.8 * u } : { dy: 2 * u }) })), u);
  f.text('TEXT', `${def.name} · 단위 mm`, m, m, 2.2 * u, { left: true });
  return f.end();
}
export function planDXF(proj) { // planSVG와 같은 내용(밑그림·바닥색은 뺀다). 방의 왼쪽 아래 안쪽 모서리가 원점. 벽은 이어진 덩어리의 윤곽선만 그린다
  const { room } = proj, { u, boxes, doors, items, names, dims } = plan(proj), f = dxf(room.d), rect = (k, b) => f.rect(k, b.x, b.z, b.w, b.d);
  for (const s of segs({ w: 0, d: 0, parts: boxes.filter(b => b.kind === 'wall') })) { const w = FRAMES[s.wall](s); f.line('WALL', at(w, s.s0, 0), at(w, s.s1, 0)); }
  for (const b of boxes) if (b.kind !== 'wall') rect(b.kind === 'glass' ? 'WINDOW' : 'COLUMN', b);
  for (const z of doors) f.poly('DOOR', z);
  for (const [, s] of items) f.poly('FURNITURE', s.poly);
  for (const [t, x, z, fs] of names) f.text('TEXT', t, x, z, fs * .75);
  f.dims(dims, u); f.text('TEXT', `${proj.name} · 단위 mm`, -WT, room.d + WT + 8.5 * u, 2 * u, { left: true });
  return f.end();
}

/* ---------- 프로젝트(방 하나). library는 계산용으로 달려 있을 뿐, 모든 방이 같은 목록을 본다(adopt) ---------- */
const half = v => Math.round(clamp(+v || 0, -1e5, 1e5) * 2) / 2; // 가장자리를 벽에 딱 붙이려면 중심이 0.5mm 단위여야 한다
const turn = v => { const r = ((num(v, 0, -1e6, 1e6) % 360) + 360) % 360; return r > 180 ? r - 360 : r; };
// 밑그림(평면도 그림): src = 줄인 그림의 data URL, ar = 세로/가로, x,z = 그림 왼쪽 위의 방 좌표, w = 그림 가로의 실제 길이, op = 불투명도. 못 쓰면 null
export const BGMAX = 1.5e6;
function fixBg(g) {
  if (!g || typeof g.src !== 'string' || g.src.length > BGMAX || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(g.src)) return null;
  return { src: g.src, ar: real(g.ar, 1, .05, 20), x: real(g.x, 0, -1e5, 1e5), z: real(g.z, 0, -1e5, 1e5), w: real(g.w, 4000, 100, 1e5), op: real(g.op, .6, .1, 1) };
}
export function bgScale(bg, p1, p2, dist) { // 방 좌표의 두 점 p1·p2([x, z]) 사이가 실제 dist(mm)가 되게 p1을 중심으로 늘이거나 줄인다
  const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]), k = dist / len;
  if (!(len >= 10 && k > 0 && Number.isFinite(k))) return bg; // 두 점이 10mm 안이거나 dist가 이상하면 그대로
  return { ...bg, x: p1[0] + (bg.x - p1[0]) * k, z: p1[1] + (bg.z - p1[1]) * k, w: bg.w * k };
}
export const bgMove = (bg, p) => ({ ...bg, x: bg.x - p[0], z: bg.z - p[1] }); // 찍은 점 p를 방의 왼쪽 위 안쪽 모서리 (0,0)으로
export function sanitize(raw) { // 저장본·불러온 JSON을 믿지 않고 형태와 범위를 맞춘다. 못 쓰면 null
  if (!raw || typeof raw !== 'object' || !raw.room || typeof raw.room !== 'object') return null;
  const arr = v => (Array.isArray(v) ? v.filter(o => o && typeof o === 'object') : []), r = raw.room;
  // 방 조각: 하나면 늘 (0,0)이고 치수는 room.w·d가 정한다(예전 저장본도). 둘 이상이면 조각이 모양을 정하고 room.w·d는 원점부터 감싸는 크기. 남이 준 링크라 개수를 막는다(격자 계산)
  const ps = arr(r.parts).slice(0, 50).map(p => ({ id: str(p.id, uid()), x: num(p.x, 0, 0, 30000), z: num(p.z, 0, 0, 30000), w: num(p.w, 2000, 500, 30000), d: num(p.d, 2000, 500, 30000) }));
  const parts = ps.length > 1 ? ps : [{ id: ps[0]?.id ?? 'r1' /* 정해 둔 id: 예전 백업을 두 번 불러와도 같은 방으로 보이게 */, x: 0, z: 0, w: num(r.w, 4000, 500, 30000), d: num(r.d, 3000, 500, 30000) }];
  const room = { w: Math.max(...parts.map(p => p.x + p.w)), d: Math.max(...parts.map(p => p.z + p.d)), h: num(r.h, 2400, 1000, 6000), wall: hex(r.wall) || '#f2f0eb', floor: hex(r.floor) || '#d6c3a6', snap: [0, 10, 50, 100].includes(+r.snap) ? +r.snap : 50, parts };
  const library = arr(raw.library).filter(d => d.kind === 'custom' || Object.hasOwn(KINDS, d.kind))
    .map(d => ({ id: str(d.id, uid()), name: str(d.name, '가구'), kind: d.kind, ...(d.kind === 'custom' ? { parts: arr(d.parts).map(part) } : { params: paramsOf(d) }) }));
  const bg = fixBg(raw.bg), items = arr(raw.items).filter(i => library.some(d => d.id === String(i.def))).map(i => ({ id: str(i.id, uid()), def: String(i.def), x: half(i.x), y: num(i.y, 0, 0, 6000), z: half(i.z), rot: turn(i.rot) }));
  const walls = arr(raw.walls).slice(0, 100 /* 남이 준 링크라 막는다 */).map(w => fixWall(room, w)); // 안쪽 벽. 없으면(예전 저장본) 빈 목록
  const home = raw.home && typeof raw.home === 'object' && !Array.isArray(raw.home) && housePosition(raw.home);
  return { id: str(raw.id, uid()), name: str(raw.name, '방'), room, walls, openings: arr(raw.openings).map(o => fixOpening(room, o, walls)), blocks: arr(raw.blocks).map(b => fixBlock(room, b)), ...(bg && { bg }), library, items, ...(home && { home }) };
}
// 가구 목록은 방과 따로 하나만 둔다(모든 방이 같이 쓴다). 방에 딸려 온 목록(백업 파일·v1 저장본)을 거기에 합친다:
// 내용이 같은 가구는 있던 것을 쓰고, id만 겹치고 내용이 다르면 새 id로 넣는다. p.items의 def도 따라 바꾼다
const same = (a, b) => JSON.stringify({ ...a, id: 0 }) === JSON.stringify({ ...b, id: 0 }); // id만 빼고 내용이 같은가
export function adopt(library, p) {
  const old = [...library], map = new Map();
  for (const d of p.library) {
    let e = old.find(e => e.id === d.id && same(e, d)) || old.find(e => same(e, d));
    if (!e) library.push(e = library.some(e => e.id === d.id) ? { ...d, id: uid() } : d);
    map.set(d.id, e.id);
  }
  for (const i of p.items) i.def = map.get(i.def);
  p.library = library;
  return p;
}
// 규격 가구 { name, kind, params } → 공용 목록의 가구. sanitize가 만드는 모양(키 순서·채운 params)과 같게 만들어 견준다
const defOfEntry = ({ name, kind, params }) => ({ id: uid(), name, kind, params: paramsOf({ kind, params }) });
export const findDef = (library, e) => { const d = defOfEntry(e); return library.find(x => x.name === d.name && same(x, d)); }; // 내용이 같은 가구(없으면 undefined)
export function useDef(library, e) { return findDef(library, e) || library[library.push(defOfEntry(e)) - 1]; } // 있으면 그것, 없으면 새 id로 넣는다
/* ---------- 부품 보관함: 따로 저장한 부품 묶음 { id, name, kind: 'custom', parts }. 가구 목록처럼 모든 가구가 함께 쓴다(저장본 최상위 kits).
   모양이 직접 만든 가구와 같아 partsOf·재단 목록·내보내기가 그대로 통하고, 화면이 가구처럼 열어 고친다 ---------- */
// 고른 부품 → 묶음. 상대 위치만 남긴다: x·z는 감싸는 상자의 모서리, y는 가장 낮은 부품이 0(부품의 y는 음수가 될 수 없어 돌린 부품도 어긋나지 않게)
export function kitOf(name, parts) {
  const b = bounds(parts), y0 = Math.min(...parts.map(p => p.y));
  return { id: uid(), name: str(name, '부품'), kind: 'custom', parts: parts.map(p => part({ ...p, id: uid(), g: 0, x: p.x - b.x0, y: p.y - y0, z: p.z - b.z0 })) }; // 가구 안의 묶음 표시(g)는 뺀다
}
// 묶음을 가구에 넣을 사본(새 id). 있는 부품 위에 올린다(＋ 부품과 같은 자리, 겹치지 않아 바로 보인다)
export function kitParts(kit, parts) {
  const dy = parts.length ? Math.max(0, Math.round(bounds(parts).y1 - bounds(kit.parts).y0)) : 0;
  const g = kit.parts.length > 1 && uid(); // 넣은 부품들은 한 묶음(g)이라 화면에서 통째로 골라진다
  return kit.parts.map(p => part({ ...p, id: uid(), y: p.y + dy, g }));
}
export const kitList = raw => (Array.isArray(raw) ? raw : []).filter(k => k && typeof k === 'object' && Array.isArray(k.parts)) // 저장본·백업의 kits. 부품이 없는 묶음은 뺀다
  .map(k => ({ id: str(k.id, uid()), name: str(k.name, '부품'), kind: 'custom', parts: k.parts.filter(p => p && typeof p === 'object').map(part) })).filter(k => k.parts.length);
/* ---------- 저장본 = 전체 백업 파일: { v, cur, library, projects(방마다 library 없음), houses, houseId, openWalls, cut, kits } ---------- */
export const VER = 9; // 3: blocks·bg, 4: room.parts·개구부 at·walls, 5: 기성품 생성기·부품 profile과 home, 6: openWalls, 7: 집·층, 8: 부품 보관함 kits, 9: 부품의 묶음 표시 g
export const dumpStore = s => JSON.stringify({ v: VER, ...s, projects: s.projects.map(({ library, ...p }) => p) });
export function readStore(s) { // 저장본·전체 백업(v1: v 없음, 방마다 library) → { cur, library, projects, cut }. 더 새 버전이면 { newer: true }, 못 읽으면 null
  if (s?.v > VER) return { newer: true };
  if (!Array.isArray(s?.projects)) return null;
  const library = [], projects = s.projects.map(p => sanitize({ library: s.library, ...p })).filter(Boolean).map(p => adopt(library, p));
  if (!projects.length) return null;
  const kits = kitList(s.kits), store = { cur: s.cur, library, projects, cut: cutOpts(s.cut), ...(kits.length && { kits }) };
  if (s.houses) initHouses(Object.assign(store, { houses: s.houses, houseId: s.houseId }));
  if (Array.isArray(s.openWalls) && s.openWalls.length) {
    const ids = new Set(projects.filter(p => p.home).map(p => p.id));
    const walls = s.openWalls.filter(w => w && ids.has(w.a) && ids.has(w.b) && w.a !== w.b && ['h', 'v'].includes(w.dir)
      && [w.at, w.s0, w.s1].every(Number.isInteger) && w.s0 < w.s1);
    if (walls.length) {
      const levels = new Set(projects.filter(p => p.home).map(p => p.home.level));
      store.openWalls = [...levels].flatMap(level => openWallsOf(housePlan({ ...store, openWalls: walls }, level)));
    }
  }
  return store;
}
export function uniqueName(list, base) {
  let name = base;
  for (let i = 2; list.some(q => q.name === name); i++) name = base.slice(0, 50) + ' (' + i + ')';
  return name;
}
function mergeHouses(store, inc) {
  if (!inc.houses && store.houses && inc.projects.some(p => p.home)) initHouses(inc);
  if (!inc.houses) return;
  if (!store.houses) initHouses(store);
  const levels = new Map();
  for (const h of inc.houses) {
    let dest = store.houses.find(q => q.id === h.id);
    if (!dest) {
      dest = { id: h.id, name: uniqueName(store.houses, h.name), floors: [] };
      store.houses.push(dest);
    }
    for (const f of h.floors) {
      let id = f.id;
      for (let i = 2; store.houses.some(q => q !== dest && q.floors.some(e => e.id === id)); i++) id = f.id.slice(0, 50) + '-' + i;
      levels.set(f.id, id);
      if (!dest.floors.some(e => e.id === id)) dest.floors.push({ id, name: uniqueName(dest.floors, f.name) });
    }
    dest.level ||= levels.get(h.level);
  }
  for (const p of inc.projects) if (p.home) p.home.level = levels.get(p.home.level);
}
export function mergeStore(store, inc) { // 읽은 전체 백업(readStore)을 지우지 않고 더한다 → 더한 방 수. 가구는 adopt로 합친 뒤 견줘야 같은 방이 같게 보인다
  mergeHouses(store, inc);
  const key = p => JSON.stringify({ ...p, id: 0, library: 0 }), n = store.projects.length, ids = new Map();
  for (const p of inc.projects) {
    adopt(store.library, p);
    const existing = store.projects.find(q => key(q) === key(p)), id = p.id;
    if (existing) { ids.set(id, existing.id); continue; } // 같은 백업을 두 번 불러와도 방이 늘지 않게
    if (store.projects.some(q => q.id === p.id)) p.id = uid();
    ids.set(id, p.id);
    store.projects.push(p);
  }
  for (const w of inc.openWalls || []) {
    const seam = { ...w, a: ids.get(w.a), b: ids.get(w.b) };
    if (!store.openWalls?.some(q => sameJoin(q, seam))) (store.openWalls ||= []).push(seam);
  }
  for (const k of inc.kits || []) { // 부품 묶음도 가구처럼: 내용이 같으면 건너뛰고 id만 겹치면 새 id
    const kits = store.kits ||= [];
    if (!kits.some(q => same(q, k))) kits.push(kits.some(q => q.id === k.id) ? { ...k, id: uid() } : k);
  }
  return store.projects.length - n;
}
/* ---------- 공유 링크: #room= 뒤에 base64url(deflate-raw(JSON { v, ...방 })). 방에는 놓인 가구의 정의만 싣는다 ---------- */
const MAXSHARE = 2e6; // 남이 준 링크라 압축을 풀 때 이 크기(바이트)에서 끊는다
export async function encodeShare(proj) { // → 해시 뒤에 붙일 문자열. 압축을 못 하는 브라우저(deflate-raw가 없는 Chromium 103 전 포함)면 null
  const used = new Set(proj.items.map(i => i.def)), json = JSON.stringify({ v: VER, ...proj, home: undefined, bg: undefined /* 밑그림은 링크가 너무 길어져 뺀다 */, library: proj.library.filter(d => used.has(d.id)) });
  let buf;
  try { buf = new Uint8Array(await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()); } catch { return null; }
  let bin = '';
  for (let i = 0; i < buf.length; i += 8192) bin += String.fromCharCode(...buf.subarray(i, i + 8192));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export async function decodeShare(s) { // → sanitize를 거친 방. 더 새 버전이면 { newer: true }, 못 읽으면 null(예외를 던지지 않는다)
  if (!s || typeof DecompressionStream === 'undefined') return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/')), r = new Blob([Uint8Array.from(bin, ch => ch.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), parts = [];
    for (let n = 0; ;) {
      const { done, value } = await r.read();
      if (done) break;
      if ((n += value.length) > MAXSHARE) { r.cancel().catch(() => {}); return null; }
      parts.push(value);
    }
    const raw = JSON.parse(await new Blob(parts).text());
    return raw?.v > VER ? { newer: true } : sanitize(raw);
  } catch { return null; }
}
export function newProject(name, example, lib) { // lib: 이미 있는 가구 목록. 없으면 기본 가구로 시작
  const L = {}, mk = (key, name, kind, params = {}) => (L[key] = { id: uid(), name, kind, params });
  const library = lib || [mk('bed', '퀸 침대', 'bed'), mk('wardrobe', '옷장', 'cabinet', { W: 1200, D: 600, H: 2200, shelves: 1, doors: 2 }), mk('desk', '책상', 'table'), mk('chair', '의자', 'chair'),
    mk('drawers', '서랍장', 'drawers'), mk('shelf', '책장', 'cabinet', { D: 300, C: c.white }), mk('sofa', '3인 소파', 'sofa'),
    mk('dining', '식탁', 'table', { W: 1600, D: 800, H: 750, top: 30, leg: 70, inset: 60, apron: 80, C: c.walnut, C2: c.walnut }),
    mk('tv', 'TV장', 'cabinet', { W: 1800, D: 400, H: 450, shelves: 0, doors: 3, plinth: 0, C: c.white, C2: c.oak }),
    mk('rug', '러그', 'box', { W: 2000, D: 1400, H: 10, C: c.rug }), mk('fridge', '냉장고', 'box', { W: 900, D: 750, H: 1800, C: c.metal })];
  const put = (key, x, z, rot = 0) => ({ def: L[key].id, x, z, rot });
  return sanitize({ name, room: { w: 4200, d: 3600, h: 2400 }, library, ...(example && {
    openings: [{ type: 'door', wall: 'S', pos: 1000, w: 900 }, { type: 'window', wall: 'W', pos: 600, w: 1400 }],
    items: [put('rug', 1500, 2300), put('bed', 1500, 1050), put('wardrobe', 3880, 700, -90), put('desk', 3300, 3250, 180), put('chair', 3300, 2700), put('drawers', 245, 2900, 90)],
  }) });
}
// 파일 하나를 압축 없이 담은 ZIP(.dae·.glb·.dxf를 저장할 수 없는 아티팩트용). 내용은 문자열이나 바이트, 이름은 UTF-8
export function zip(name, body) {
  const enc = new TextEncoder(), n = enc.encode(name), data = typeof body === 'string' ? enc.encode(body) : body;
  let crc = ~0;
  for (const b of data) { crc ^= b; for (let i = 0; i < 8; i++) crc = crc >>> 1 ^ (crc & 1 && 0xedb88320); }
  // 공통 필드: 필요 버전 2.0, UTF-8 이름, 무압축, 시각 0, 날짜 1980-01-01, CRC, 크기 둘, 이름 길이, 추가 필드 0
  const out = new Uint8Array(98 + n.length * 2 + data.length), v = new DataView(out.buffer), u16 = (at, x) => v.setUint16(at, x, true), u32 = (at, x) => v.setUint32(at, x, true);
  const common = at => { u16(at, 20); u16(at + 2, 0x800); u16(at + 8, 33); u32(at + 10, ~crc); u32(at + 14, data.length); u32(at + 18, data.length); u16(at + 22, n.length); };
  const dir = 30 + n.length + data.length, end = dir + 46 + n.length;
  u32(0, 0x04034b50); common(4); out.set(n, 30); out.set(data, 30 + n.length);
  u32(dir, 0x02014b50); u16(dir + 4, 20); common(dir + 6); out.set(n, dir + 46);
  u32(end, 0x06054b50); u16(end + 8, 1); u16(end + 10, 1); u32(end + 12, end - dir); u32(end + 16, dir);
  return out;
}
