// 화면 스모크 테스트: 방 구조를 바꾸기 전에 지금 동작을 지키는 안전망. 상태는 window.app으로 읽기만 하고 조작은 화면으로 한다
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

let errors;
test.beforeEach(({ page }) => { errors = []; page.on('pageerror', e => errors.push(e.message)); });
test.afterEach(() => { expect(errors).toEqual([]); }); // 잡히지 않은 예외가 한 번도 없어야 한다

const KEY = 'funmodel-v2';
const example = async page => { await page.goto('/'); await page.locator('#start button:not([data-a])').click(); }; // 첫 화면에서 "예시 방 둘러보기"
const frame = page => page.evaluate(() => new Promise(r => requestAnimationFrame(r))); // 패널은 다음 프레임에 다시 그려진다
const items = page => page.evaluate(() => app.proj.items.length);
// 설계 화면의 손잡이: 고른 부품(여럿이면 감싸는 상자)의 가운데에서 잰 화면 좌표. 정사영에서 축 화살표와 고리의 반지름은 화면 높이 × 손잡이 크기 ÷ 8이다
const handle = (page, dx, dz = 0) => page.locator('#c').evaluate((canvas, [dx, dz]) => {
  const { x, y, width, height } = canvas.getBoundingClientRect(), { camera, proj, ui, M } = app;
  const b = M.bounds(proj.library.find(d => d.id === ui.defId).parts.filter(p => ui.partIds.includes(p.id)));
  const center = camera.position.clone().set(b.cx, (b.y0 + b.y1) / 2, b.cz).project(camera);
  const radius = height * Math.min(2, Math.max(.8, 600 / height)) / 8;
  return [x + (center.x + 1) * width / 2 + radius * dx, y + (1 - center.y) * height / 2 + radius * dz];
}, [dx, dz]);
const pull = async (page, from, to) => { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(...to, { steps: 8 }); await page.mouse.up(); };
const bed = p => p.evaluate(() => { const it = app.proj.items.find(i => app.M.defOf(app.proj, i).name === '퀸 침대'), r = app.camera.position.clone().set(it.x, app.M.shape(app.proj, it).y1 / 2, it.z).project(app.camera), c = document.querySelector('#c').getBoundingClientRect(); return { x: (r.x + 1) / 2 * c.width, y: (1 - r.y) / 2 * c.height }; }); // 침대가 화면에 찍히는 곳

test('첫 화면: 치수를 넣고 시작하면 그 치수의 내 방이 저장된다', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#start')).toBeVisible();
  await page.locator('#start [name=w]').fill('3000');
  await page.locator('#start [name=d]').fill('2500');
  await page.locator('#start [name=h]').fill('2300');
  await page.locator('#start [data-a=start]').click();
  await expect(page.locator('#start')).toBeHidden();
  expect(await page.evaluate(() => [app.proj.name, app.proj.room.w, app.proj.room.d, app.proj.room.h, app.store.projects.length])).toEqual(['내 방', 3000, 2500, 2300, 1]);
  await expect.poll(() => page.evaluate(k => JSON.parse(localStorage.getItem(k))?.projects?.[0]?.name, KEY)).toBe('내 방');
});

for (const [width, height] of [[900, 520], [360, 320]]) {
  test(`첫 화면: 낮은 창(${width}×${height})에서 시작 버튼까지 스크롤할 수 있다`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    const start = page.locator('#start');
    await start.hover({ position: { x: 12, y: 40 } });
    await page.mouse.wheel(0, 500);
    await expect.poll(() => start.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await expect(start.locator('[data-a=start]')).toBeInViewport({ ratio: 1 });
    await expect(start.getByRole('button', { name: '예시 방 둘러보기' })).toBeInViewport({ ratio: 1 });
  });
}

test('첫 화면: 예시 방 둘러보기는 예시를 남기고, 고르기 전 pagehide에는 저장하지 않는다', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#start')).toBeVisible();
  expect(await page.evaluate(k => { dispatchEvent(new Event('pagehide')); return localStorage.getItem(k); }, KEY)).toBeNull();
  await page.locator('#start button:not([data-a])').click();
  expect(await page.evaluate(() => [app.proj.name, app.proj.items.length])).toEqual(['침실 예시', 6]);
  await expect.poll(() => page.evaluate(k => localStorage.getItem(k) !== null, KEY)).toBe(true);
});

test('첫 화면: 평면으로 전환할 수 있고 예시를 연 뒤에만 가구가 선택된다', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#start')).toBeVisible();
  await page.getByRole('button', { name: '평면', exact: true }).click();
  await expect(page.locator('#start')).toBeVisible();
  await expect(page.locator('#labels .name', { hasText: '퀸 침대' })).toBeVisible();
  const clickBed = async () => {
    await frame(page); // 새 시점으로 그린 뒤 카메라의 투영 좌표를 읽는다
    await page.locator('#c').click({ position: await bed(page) });
  };
  await clickBed();
  expect(await page.evaluate(() => app.ui.sel)).toBeNull();
  await page.getByRole('button', { name: '예시 방 둘러보기' }).click();
  await expect(page.locator('#panel')).toBeVisible();
  await clickBed();
  await expect(page.locator('#pbody h2')).toHaveText('퀸 침대');
});

test('WebGL 2를 시작할 수 없으면 실행 요건을 알리고 저장 원문을 백업한다', async ({ page }) => {
  const saved = JSON.stringify({ v: 4, cur: 'room', projects: [{ id: 'room', name: '보존 방', room: { w: 3000, d: 2500, h: 2300 } }], library: [] }, null, 2);
  await page.addInitScript(([key, saved]) => {
    localStorage.setItem(key, saved);
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type === 'webgl2' ? null : getContext.call(this, type, ...args);
    };
  }, [KEY, saved]);
  await page.goto('/');
  await expect.poll(() => errors).toEqual(['THREE.WebGLRenderer: Error creating WebGL context.']);
  errors.shift(); // 이번 테스트에서만 렌더러 시작 실패를 유도한다

  const alert = page.locator('#oops');
  await expect(alert).toContainText('WebGL 2가 필요합니다');
  const [download] = await Promise.all([page.waitForEvent('download'), alert.getByRole('button', { name: '백업 저장' }).click()]);
  expect(readFileSync(await download.path(), 'utf8')).toBe(saved);
  expect(await page.evaluate(key => localStorage.getItem(key), KEY)).toBe(saved);
});

test('가구 놓기: 내 가구·규격 가구를 누르면 놓이고 고른 상태, 되돌리기 한 번에 목록까지 돌아간다', async ({ page }) => {
  await example(page);
  await page.locator('#pbody [data-a=add]').first().click();
  expect(await items(page)).toBe(7);
  expect(await page.evaluate(() => app.ui.sel?.id === app.proj.items.at(-1).id)).toBe(true);
  const lib = await page.evaluate(() => app.store.library.length);
  await page.locator('#pbody [data-a=desel]').click(); // 고른 가구 패널을 닫아야 가구 탭이 다시 보인다
  await page.locator('#pbody [data-a=addCat]').first().click();
  expect(await page.evaluate(() => [app.proj.items.length, app.store.library.length, app.ui.sel?.id === app.proj.items.at(-1).id])).toEqual([8, lib + 1, true]);
  await page.locator('[data-a=undo]').click();
  expect(await page.evaluate(() => [app.proj.items.length, app.store.library.length])).toEqual([7, lib]);
});

test('가구 놓기: 100mm 격자 끝을 지나 벽에 딱 맞는 빈자리를 찾는다', async ({ page }) => {
  await page.addInitScript(([key, backup]) => localStorage.setItem(key, JSON.stringify(backup)), [KEY, {
    v: 4, cur: 'room', projects: [{ id: 'room', room: { w: 3050, d: 2000 },
      items: [{ id: 'left', def: 'bed', x: 762.5, z: 1000, rot: 0 }] }],
    library: [{ id: 'bed', name: '테스트 침대', kind: 'custom', parts: [{ w: 1525, d: 2000, h: 450 }] }],
  }]);
  await page.goto('/');
  await page.locator('#pbody .card', { hasText: '테스트 침대' }).locator('[data-a=add]').click();
  expect(await page.evaluate(() => {
    const it = app.proj.items.at(-1);
    return [it.x, it.z, app.M.checker(app.proj)(it).why, app.ui.sel?.id === it.id];
  })).toEqual([2287.5, 1000, null, true]);
  await expect(page.locator('#toast')).not.toContainText('빈자리를 자동으로 찾지 못해');
  await page.locator('#pbody [data-a=desel]').click();
  await page.locator('#pbody .card', { hasText: '테스트 침대' }).locator('[data-a=add]').click();
  await expect(page.locator('#toast')).toContainText('빈자리를 자동으로 찾지 못해 가운데에 놓았습니다');
  expect(await page.evaluate(() => { const it = app.proj.items.at(-1); return [it.x, it.z]; })).toEqual([1525, 1000]);
  await page.locator('[data-a=undo]').click();
  expect(await items(page)).toBe(2);
});

test('가구 카드: 화면에 들어올 때 미리보기를 그리고 작업 화면의 렌더링 영역을 복원한다 @render', async ({ page }) => {
  await example(page);
  await expect(page.locator('.card canvas').first()).toBeVisible();
  const card = page.locator('.card', { hasText: '미니 화분' }), thumb = card.locator('canvas');
  await expect(card).not.toBeInViewport();
  await expect(thumb).toHaveCount(0);
  await card.scrollIntoViewIfNeeded();
  await expect(thumb).toBeVisible();
  expect(await thumb.evaluate(c => {
    const rgba = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const alpha = rgba.filter((_, i) => i % 4 === 3);
    return alpha.includes(0) && alpha.some(a => a > 0); // 배경과 실제 가구 픽셀이 모두 있어야 한다
  })).toBe(true);
  expect(await page.locator('#c').evaluate(c => {
    const gl = c.getContext('webgl2'), [x, y, w, h] = gl.getParameter(gl.VIEWPORT);
    return !gl.isEnabled(gl.SCISSOR_TEST) && !x && !y && w === gl.drawingBufferWidth && h === gl.drawingBufferHeight;
  })).toBe(true);
});

test('가구 목록: 아래쪽 소품을 배치하고 선택을 해제하면 스크롤 위치가 유지된다', async ({ page }) => {
  await example(page);
  const panel = page.locator('#pbody'), card = panel.locator('.card', { hasText: '독서등' });
  const top = () => panel.evaluate(el => el.scrollTop);
  await card.scrollIntoViewIfNeeded();
  const before = await top();
  expect(before).toBeGreaterThan(0);
  await card.getByRole('button').click();
  await expect(panel.locator('h2')).toHaveText('독서등');
  await panel.getByRole('button', { name: '선택 해제' }).click();
  await expect(panel.locator('.q')).toBeVisible();
  await expect.poll(top).toBe(before);
});

test('검색·분류: 맞는 카드만 보이고 입력 포커스가 남는다, 분류 칩은 그 분류만', async ({ page }) => {
  await example(page);
  const q = page.locator('#pbody .q');
  const h = await q.elementHandle();
  await q.fill('침대');
  await frame(page); // 다시 그려졌다면 이 입력은 문서에서 빠지고 포커스도 잃는다
  expect(await h.evaluate(e => e.isConnected && e === document.activeElement)).toBe(true);
  const names = await page.locator('#pbody .card[data-n]:visible').evaluateAll(els => els.map(e => e.dataset.n));
  expect(names.length).toBeGreaterThan(0);
  expect(names.every(n => n.includes('침대'))).toBe(true);
  await q.fill('없는 가구');
  await expect(page.locator('#pbody .card:visible')).toHaveCount(0);
  await expect(page.locator('#pbody .empty')).toBeVisible();
  await q.fill('');
  await expect(page.locator('#pbody .empty')).toBeHidden();
  await expect(page.locator('#pbody .card').first()).toBeVisible();
  await page.locator('#pbody [data-a=tab][data-k=cat][data-v=가전]').click();
  await expect(page.locator('#pbody .grp h3')).toHaveText(['가전']);
});

test('간섭 판정: 패널 입력으로 가구 둘을 같은 자리에 두면 HUD에 겹침이 뜬다', async ({ page }) => {
  await example(page);
  await expect(page.locator('#hud .chip.bad')).toHaveCount(0);
  const [x, z] = await page.evaluate(() => { const it = app.proj.items.find(i => app.M.defOf(app.proj, i).name === '퀸 침대'), s = app.M.shape(app.proj, it); return [Math.round(s.minx), Math.round(s.minz)]; });
  await page.locator('#pbody .card', { hasText: '퀸 침대' }).locator('[data-a=add]').click(); // 새 침대가 빈자리에 놓이고 골라진다
  await page.locator('[data-f="item.left"]').fill(String(x));
  await page.locator('[data-f="item.left"]').press('Tab');
  await frame(page);
  await page.locator('[data-f="item.top"]').fill(String(z));
  await page.locator('[data-f="item.top"]').press('Tab');
  await expect(page.locator('#hud .chip.bad')).toContainText('겹침·막힘');
});

test('벽 거리 입력: 사각형·ㄱ자·안쪽 벽 방에서 치수선을 다시 입력해도 회전한 가구가 제자리에 남는다', async ({ page }) => {
  await example(page);
  await page.locator('header [data-a=view][data-v=plan]').click();
  const walls = [{ dir: 'v', x: 2100, z: 0, len: 3600 }, { dir: 'h', x: 0, z: 1800, len: 4200 }];
  const rect = { w: 4200, d: 3600 }, elbow = { parts: [{ x: 0, z: 1400, w: 4000, d: 2200 }, { x: 2100, z: 0, w: 1900, d: 1400 }] };
  for (const [name, room, ws, x, z, xWall, zWall] of [
    ['사각형', rect, [], 1000.5, 1000, 0, 0], ['ㄱ자', elbow, [], 2450.5, 800, 2100, 0],
    ['안쪽 벽', rect, walls, 2290.5, 2100, 2150, 1850],
  ]) {
    const file = { name, room, walls: ws, library: [{ id: 'box', name: '상자', kind: 'box', params: { W: 400, D: 200, H: 300 } }], items: [{ def: 'box', x, z, rot: 30 }] };
    await page.locator('#file').setInputFiles({ name: 'room.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
    await expect(page.locator('#pname')).toHaveText(name);
    const canvas = page.locator('#c');
    await canvas.click({ position: await canvas.evaluate(c => {
      const it = app.proj.items[0], v = app.camera.position.clone().set(it.x, 300, it.z).project(app.camera);
      return { x: (v.x + 1) * c.clientWidth / 2, y: (1 - v.y) * c.clientHeight / 2 };
    }) });
    const left = Math.round(x - (200 * Math.cos(Math.PI / 6) + 100 * Math.sin(Math.PI / 6)) - xWall);
    const top = Math.round(z - (200 * Math.sin(Math.PI / 6) + 100 * Math.cos(Math.PI / 6)) - zWall);
    for (const [key, value] of [['left', left], ['top', top]]) {
      const input = page.locator(`[data-f="item.${key}"]`);
      await expect(input).toHaveValue(String(value));
      await expect(page.locator('#labels').getByText(value.toLocaleString('ko-KR'), { exact: true }).first()).toBeVisible();
      await input.dispatchEvent('change');
      await frame(page);
    }
    expect(await page.evaluate(() => [app.proj.items[0].x, app.proj.items[0].z])).toEqual([x, z]);
    for (const [key, value] of [['left', left + 100], ['top', top + 100]]) {
      const field = page.locator(`[data-f="item.${key}"]`); await field.fill(String(value)); await field.press('Tab');
      await frame(page); // 다음 필드를 편집하기 전에 change가 예약한 패널 교체가 끝나야 한다.
      await expect(field).toHaveValue(String(value));
    }
    expect(await page.evaluate(() => [app.proj.items[0].x, app.proj.items[0].z])).toEqual([x + 100, z + 100]);
  }
});

test('보기 전환: 3D ↔ 평면, 화면 맞춤, 캔버스에 무언가 그려진다', async ({ page }) => {
  await example(page);
  const canvas = page.locator('#c');
  expect((await canvas.screenshot()).length).toBeGreaterThan(10000); // 한 가지 색뿐이면 PNG가 아주 작다
  await page.locator('header [data-a=view][data-v=plan]').click();
  expect(await page.evaluate(() => [app.ui.view, app.camera.isOrthographicCamera])).toEqual(['plan', true]);
  await page.locator('header [data-a=view][data-v="3d"]').click();
  expect(await page.evaluate(() => app.camera.isPerspectiveCamera)).toBe(true);
  const pos = () => page.evaluate(() => app.camera.position.toArray().map(Math.round));
  const home = await pos();
  await canvas.hover();
  await page.mouse.wheel(0, -500);
  await expect.poll(pos).not.toEqual(home);
  await page.locator('#fit').click();
  expect(await pos()).toEqual(home);
});

test('확대·축소 버튼: 3D와 평면에서 방이 커졌다가 원래 크기로 돌아온다', async ({ page }) => {
  await example(page);
  const span = () => page.evaluate(() => { // 위쪽 벽 양 끝을 화면에 투영한 너비
    const x = v => app.camera.position.clone().set(v, 0, 0).project(app.camera).x;
    return x(app.proj.room.w) - x(0);
  });
  for (const name of ['3D', '평면']) {
    await page.getByRole('button', { name, exact: true }).click();
    await frame(page);
    const before = await span();
    await page.getByRole('button', { name: '확대', exact: true }).click();
    await expect.poll(span).toBeGreaterThan(before);
    await page.getByRole('button', { name: '축소', exact: true }).click();
    await expect.poll(span).toBeCloseTo(before, 5);
  }
});

test.describe('터치 카메라', () => {
  test.use({ hasTouch: true });

  test('두 손가락 중 하나를 떼면 남은 손가락으로 계속 회전한다', async ({ page }) => {
    await example(page);
    const cdp = await page.context().newCDPSession(page);
    const { x, y, width, height } = await page.locator('#c').boundingBox();
    const point = (id, offset, dy = 0) => ({ id, x: x + width / 2 + offset, y: y + height / 2 + dy });
    const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const rotation = () => page.evaluate(() => app.camera.quaternion.toArray());
    const turned = q => page.evaluate(q => app.camera.quaternion.angleTo(app.camera.quaternion.clone().fromArray(q)), q);

    const home = await rotation();
    await touch('touchStart', point(0, -80));
    await touch('touchMove', point(0, -30, 30));
    await expect.poll(() => turned(home)).toBeGreaterThan(.01);
    await touch('touchEnd');

    await touch('touchStart', point(0, -80), point(1, 80));
    await touch('touchMove', point(0, -110), point(1, 110));
    await touch('touchEnd', point(1, 110));
    const afterLift = await rotation();
    await touch('touchMove', point(0, -45, 45));
    await expect.poll(() => turned(afterLift)).toBeGreaterThan(.01);
    await touch('touchEnd');
  });
});

test('방 목록: 새 방·복제·삭제, 삭제는 토스트에서 되돌린다', async ({ page }) => {
  await example(page);
  const names = () => page.evaluate(() => app.store.projects.map(p => p.name));
  await page.locator('[data-a=rooms]').click();
  await page.locator('#menu [data-a=newProj]').click();
  await page.locator('[data-a=rooms]').click();
  await page.locator('#menu [data-a=dupProj]').click();
  expect(await names()).toEqual(['침실 예시', '방 2', '방 2 복사']);
  await page.locator('[data-a=rooms]').click();
  await page.locator('#menu [data-a=delProj]').click();
  expect(await names()).toEqual(['침실 예시', '방 2']);
  await page.locator('#toast button').click();
  expect(await names()).toEqual(['침실 예시', '방 2', '방 2 복사']);
  expect(await page.evaluate(() => app.proj.name)).toBe('방 2 복사');
});

test('방 목록: 마지막 방을 지우면 방 1이 생기고, 되돌리면 없어진다', async ({ page }) => {
  await example(page);
  const names = () => page.evaluate(() => app.store.projects.map(p => p.name));
  await page.locator('[data-a=rooms]').click();
  await page.locator('#menu [data-a=delProj]').click();
  expect(await names()).toEqual(['방 1']);
  await page.locator('#toast button').click();
  expect(await names()).toEqual(['침실 예시']);
});

test('마지막 방 삭제 취소: 대체 방에 추가한 안쪽 벽까지 보존한다', { tag: '@storage' }, async ({ page }) => {
  await example(page);
  await page.locator('[data-a=rooms]').click();
  await page.locator('#menu [data-a=delProj]').click();
  await page.locator('[data-a=tab][data-v=open]').click();
  await page.locator('[data-a=addWall]').click();
  await page.locator('#toast button').click();
  await page.reload();
  await page.waitForFunction(() => !!window.app);
  expect(await page.evaluate(() => app.store.projects.map(p => [p.name, p.walls.length]))).toEqual([['침실 예시', 0], ['방 1', 1]]);
});

for (const editedFirst of [true, false]) test(`탭 간 저장: 편집한 탭을 ${editedFirst ? '먼저' : '나중에'} 닫아도 가구가 남는다`, { tag: '@storage' }, async ({ page, context }) => {
  await example(page);
  await page.waitForFunction(k => !!localStorage.getItem(k), KEY);
  const other = await context.newPage();
  await other.goto('/');
  await page.bringToFront();
  await page.locator('#pbody [data-a=add]').first().click();
  for (const p of editedFirst ? [page, other] : [other, page]) await p.goto('about:blank');
  await page.goto('/');
  await page.waitForFunction(() => !!window.app);
  expect(await items(page)).toBe(7);
  await page.locator('[data-a=exports]').click();
  await expect(page.getByRole('button', { name: /충돌 사본 저장/ })).toHaveCount(0);
});

async function largeStore(page) {
  const count = await page.evaluate(k => {
    const s = JSON.parse(localStorage.getItem(k)); delete s.rev;
    const cv = document.createElement('canvas'); cv.width = cv.height = 256;
    const ctx = cv.getContext('2d'), pixels = ctx.createImageData(cv.width, cv.height);
    for (let i = 0; i < pixels.data.length; i += 65536) crypto.getRandomValues(pixels.data.subarray(i, i + 65536));
    pixels.data[3] = 255;
    const template = s.projects[0]; s.projects = []; s.cur = 'big0';
    for (let i = 0; i < 20; i++) { // 엔진별 원문 크기 계산이 다르다. 한 사본은 들어가고 두 번째는 실제로 용량이 모자라는 방 수를 찾는다
      pixels.data[0] = i; ctx.putImageData(pixels, 0, 0); // 방마다 구별되는 원본 이미지
      s.projects.push({ ...template, id: 'big' + i, name: '큰 방 ' + (i + 1), bg: { src: cv.toDataURL('image/png'), ar: 1, w: 3000 } });
      const raw = JSON.stringify(s); localStorage.setItem(k, raw);
      try { localStorage.setItem('용량 확인', raw); }
      catch (e) { if (e.name === 'QuotaExceededError') return s.projects.length; throw e; }
      finally { localStorage.removeItem('용량 확인'); }
    }
    throw new Error('큰 저장본 두 사본이 모두 들어감');
  }, KEY);
  await page.reload();
  await page.waitForFunction(() => !!window.app);
  return count;
}

async function openRoomTabs(page, context) {
  // Firefox에서 각 탭이 앞에 있을 때 방 탭을 클릭하고 패널이 그려질 때까지 기다린다.
  const openRoom = async p => {
    await p.locator('[data-a=tab][data-k=tab][data-v=room]').click();
    await expect(p.locator('[data-f="proj.name"]')).toBeVisible();
  };
  await openRoom(page);
  const other = await context.newPage();
  await other.goto('/');
  await openRoom(other);
  return other;
}

for (const large of [false, true]) test(`탭 간 저장: ${large ? '큰 저장본의 ' : ''}두 편집을 마친 즉시 떠나도 새 탭에서 두 방 이름을 복구한다`, { tag: '@storage' }, async ({ page, context }) => {
  await example(page);
  await page.waitForFunction(k => !!localStorage.getItem(k), KEY);
  const count = large ? await largeStore(page) : 1;
  // 큰 PNG 원문은 브라우저 밖으로 매번 옮기지 않고 해시로 비교한다.
  const state = () => page.evaluate(async () => {
    const hash = async p => {
      if (!p.bg) return null;
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(p.bg.src));
      return btoa(String.fromCharCode(...new Uint8Array(digest)));
    };
    return { names: app.store.projects.map(p => p.name), images: await Promise.all(app.store.projects.map(hash)) };
  });
  const original = await state();
  expect(new Set(original.images.filter(Boolean)).size).toBe(large ? count : 0);
  const other = await openRoomTabs(page, context);
  // 세 번째 탭의 실제 읽기·쓰기 트랜잭션이 끝나기 전에는 두 편집 탭 모두 보류본 쓰기를 완료할 수 없다.
  const blocker = await context.newPage(); await blocker.goto('/');
  await blocker.waitForFunction(() => !!window.app);
  await blocker.evaluate(() => new Promise((acquired, reject) => {
    const request = indexedDB.open('funmodel-v2-edits');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const table = request.result.transaction('copies', 'readwrite').objectStore('copies');
      const read = () => { table.get('잠금 확인').onsuccess = () => { acquired(); read(); }; };
      read();
    };
  }));
  const editAndLeave = (p, name) => p.locator('[data-f="proj.name"]').evaluate((field, name) => {
    field.value = name; field.dispatchEvent(new Event('change', { bubbles: true })); location.assign('about:blank');
  }, name);
  await Promise.all([editAndLeave(page, '첫 탭 이름'), editAndLeave(other, '둘째 탭 이름')]);
  await Promise.all([page, other].map(p => p.waitForURL('about:blank')));
  await blocker.close();
  await page.bringToFront();
  await page.goto('/');
  await page.waitForFunction(() => !!window.app);
  await page.locator('[data-a=exports]').click();
  const recovery = page.getByRole('button', { name: /충돌 사본 저장/ });
  await expect(recovery).toHaveCount(1);
  const [dl] = await Promise.all([page.waitForEvent('download'), recovery.click()]);
  const copy = JSON.parse(readFileSync(await dl.path(), 'utf8'));
  const main = await state(), copyName = copy.projects[0].name;
  expect(main.names).toHaveLength(count); expect(copy.projects).toHaveLength(count);
  expect(main.images).toEqual(original.images);
  expect(copy.projects.map(p => p.bg ? createHash('sha256').update(p.bg.src).digest('base64') : null)).toEqual(original.images);
  expect([main.names[0], copyName].sort()).toEqual(['둘째 탭 이름', '첫 탭 이름'].sort());
  await page.reload();
  await page.waitForFunction(() => !!window.app);
  await page.locator('#file').setInputFiles(await dl.path());
  await expect(page.locator('#toast')).toContainText('방 1개');
  await page.reload();
  await page.waitForFunction(() => !!window.app);
  const merged = await state();
  expect(merged.names.sort()).toEqual([...main.names, copyName].sort());
  expect(merged.images).toEqual([...original.images, original.images[0]]); // 병합 때 추가되는 방은 첫 번째 방의 편집본이다.
});

test('탭 간 저장: 자동 저장이 겹친 뒤 편집을 계속해도 탭 하나에 최신 사본 하나만 남는다', { tag: '@storage' }, async ({ page, context }) => {
  await example(page);
  await page.waitForFunction(k => !!localStorage.getItem(k), KEY);
  const other = await openRoomTabs(page, context);
  const tabs = [page, other], names = ['첫 편집', '둘째 편집'];
  const rename = async (p, name) => { const el = p.locator('[data-f="proj.name"]'); await el.fill(name); await el.press('Tab'); };
  await Promise.all(tabs.map((p, i) => rename(p, names[i])));
  await expect.poll(() => page.evaluate(k => JSON.parse(localStorage.getItem(k)).projects[0].name, KEY)).not.toBe('침실 예시');
  const mainName = await page.evaluate(k => JSON.parse(localStorage.getItem(k)).projects[0].name, KEY);
  const main = tabs[names.indexOf(mainName)], conflict = tabs[1 - names.indexOf(mainName)];
  await expect(conflict.locator('#toast')).toContainText('따로 보관');
  await main.bringToFront();
  await main.locator('[data-a=exports]').click();
  await expect(main.getByRole('button', { name: /충돌 사본 저장/ })).toHaveCount(1);
  await conflict.bringToFront();
  await rename(conflict, '마지막 편집');
  await conflict.goto('about:blank');
  await main.bringToFront();
  await main.getByRole('button', { name: '사본 삭제' }).click();
  await main.locator('#menu').getByRole('button', { name: '삭제', exact: true }).click(); // 확인했던 사본보다 나중의 편집은 지우지 않는다
  await conflict.bringToFront();
  await conflict.goto('/');
  await conflict.waitForFunction(() => !!window.app);
  await conflict.locator('[data-a=exports]').click();
  await expect(conflict.getByRole('button', { name: /충돌 사본 저장/ })).toHaveText('충돌 사본 저장 · 마지막 편집');
  expect(await conflict.evaluate(() => app.proj.name)).toBe(mainName);
});

test('기존 큰 저장본: localStorage 여유가 한 사본보다 작아도 종료 직전 변경을 복원한다', { tag: '@storage' }, async ({ page }) => {
  await example(page);
  await page.waitForFunction(k => !!localStorage.getItem(k), KEY);
  const count = await largeStore(page);
  await page.locator('[data-a=tab][data-k=tab][data-v=room]').click();
  await page.locator('[data-f="proj.name"]').evaluate(el => { el.value = '큰 방 변경'; el.dispatchEvent(new Event('change', { bubbles: true })); location.reload(); });
  await expect(page.locator('#pname')).toHaveText('큰 방 변경');
  expect(await page.evaluate(() => app.store.projects.length)).toBe(count);
});

test('IndexedDB를 쓸 수 없는 탭도 종료 직전 변경을 다시 연다', { tag: '@storage' }, async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined }));
  await example(page);
  await page.waitForFunction(k => !!localStorage.getItem(k), KEY);
  await page.locator('#pbody [data-a=add]').first().click();
  await page.reload();
  await page.waitForFunction(() => !!window.app);
  expect(await items(page)).toBe(7);
});

test('개별 백업: 방·가구 파일에 버전을 싣고 무버전은 읽으며 미래 버전은 거절한다', async ({ page }) => {
  await example(page);
  await page.locator('[data-a=exports]').click();
  const read = async button => {
    const [d] = await Promise.all([page.waitForEvent('download'), button.click()]);
    return JSON.parse(readFileSync(await d.path(), 'utf8'));
  };
  const room = await read(page.locator('#menu [data-a=json]'));
  await page.locator('[data-a=exports]').click(); // 항목을 고르면 닫히므로 다시 연다
  const lib = await read(page.locator('#menu [data-a=lib]'));
  const v = await page.evaluate(() => app.M.VER);
  expect([room.v, lib.v]).toEqual([v, v]);
  const load = json => page.locator('#file').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(json)) });
  for (const f of [room, lib]) {
    await load({ ...f, v: v + 1 });
    await expect(page.locator('#toast')).toContainText('더 새 버전');
  }
  expect(await page.evaluate(() => app.store.projects.length)).toBe(1);
  delete room.v; delete lib.v; room.name = '무버전 방'; lib.library[0].name = '무버전 가구';
  await load(room);
  await expect.poll(() => page.evaluate(() => app.proj.name)).toBe('무버전 방');
  await load(lib);
  await expect.poll(() => page.evaluate(() => app.store.library.some(d => d.name === '무버전 가구'))).toBe(true);
});

test('내보내기: 버튼이 다 있고 전체 백업·방 저장·평면도 PNG·DXF·DAE·GLB가 내려받아진다', async ({ page }) => {
  await example(page);
  await page.locator('[data-a=exports]').click();
  for (const a of ['dae', 'glb', 'dxf', 'png', 'print', 'shot', 'share', 'json', 'backup', 'import']) await expect(page.locator(`#menu [data-a=${a}]`)).toBeVisible();
  await page.keyboard.press('Escape');
  for (const [a, ext] of [['backup', '.json'], ['json', '.json'], ['png', '.png'], ['dae', '.dae'], ['glb', '.glb'], ['dxf', '.dxf']]) {
    await page.locator('[data-a=exports]').click();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator(`#menu [data-a=${a}]`).click()]);
    expect(dl.suggestedFilename().endsWith(ext)).toBe(true);
    expect(readFileSync(await dl.path()).length).toBeGreaterThan(100);
  }
});

test('전체 백업 왕복: 같은 백업은 더할 방이 없고, 다른 방은 더해지고, 더 새 버전은 거절', async ({ page }) => {
  await example(page);
  await page.locator('[data-a=exports]').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#menu [data-a=backup]').click()]);
  await page.locator('#file').setInputFiles(await dl.path());
  await expect(page.locator('#toast')).toContainText('새로 더할 방이 없습니다');
  const other = await page.evaluate(() => { const p = app.M.newProject('다른 방', false); return app.M.dumpStore({ library: p.library, projects: [p], cut: app.M.cutOpts() }); });
  await page.locator('#file').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from(other) });
  await expect(page.locator('#toast')).toContainText('방 1개를 불러왔습니다');
  expect(await page.evaluate(() => app.store.projects.map(p => p.name))).toEqual(['침실 예시', '다른 방']);
  const newer = await page.evaluate(() => JSON.stringify({ v: app.M.VER + 1, projects: [] }));
  await page.locator('#file').setInputFiles({ name: 'newer.json', mimeType: 'application/json', buffer: Buffer.from(newer) });
  await expect(page.locator('#toast')).toContainText('더 새 버전');
  expect(await page.evaluate(() => app.store.projects.length)).toBe(2);
});

test('저장본 버전 잠금: 더 새 저장본이면 닫기 없는 안내가 뜨고 편집해도 원문이 그대로다', async ({ page }) => {
  const raw = JSON.stringify({ v: 999, projects: [] });
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [KEY, raw]);
  await page.goto('/');
  await expect(page.locator('#oops')).toBeVisible();
  await expect(page.locator('#oops [data-k=x]')).toBeHidden();
  await expect(page.locator('#start')).toBeHidden();
  await page.locator('#pbody [data-a=add]').first().click();
  expect(await items(page)).toBe(7);
  expect(await page.evaluate(k => { dispatchEvent(new Event('pagehide')); return localStorage.getItem(k); }, KEY)).toBe(raw); // pagehide = 바로 저장 시도
});

test('깨진 저장본: 원문을 -bad에 남기고 첫 화면은 띄우지 않는다', async ({ page }) => {
  await page.addInitScript(k => localStorage.setItem(k, '{깨짐'), KEY);
  await page.goto('/');
  await expect(page.locator('#pbody [data-a=add]').first()).toBeVisible();
  await expect(page.locator('#start')).toBeHidden();
  expect(await page.evaluate(k => localStorage.getItem(k + '-bad'), KEY)).toBe('{깨짐');
});

test('공유 링크: 빈 저장소에서 읽기 전용으로 열리고, 복사·닫기·못 읽는 링크', async ({ page, browser, baseURL }) => {
  await example(page);
  const hash = '/#room=' + await page.evaluate(() => app.M.encodeShare({ ...app.proj, name: '받은 방' })); // 예시와 이름이 달라야 "받은 방만 남음"을 가린다
  const ctxs = [], open = async url => { const c = await browser.newContext({ baseURL }); ctxs.push(c); const p = await c.newPage(); p.on('pageerror', e => errors.push(e.message)); await p.goto(url); return p; };

  const v = await open(hash);
  await expect(v.locator('body')).toHaveClass(/viewing/);
  await expect(v.locator('#panel')).toBeHidden();
  await expect(v.locator('header [data-a=exports]')).toBeHidden();
  await expect(v.locator('#start')).toBeHidden();
  const before = await v.evaluate(() => JSON.stringify(app.proj.items));
  await v.locator('#c').click({ position: await bed(v) });
  await v.keyboard.press('r');
  await v.keyboard.press('ArrowLeft');
  expect(await v.evaluate(() => [JSON.stringify(app.proj.items), app.ui.sel])).toEqual([before, null]);
  await v.locator('[data-a=copyShared]').click();
  await expect(v.locator('body')).not.toHaveClass(/viewing/);
  expect(await v.evaluate(() => [app.store.projects.map(p => p.name), location.hash])).toEqual([['받은 방'], '']);
  await v.locator('#c').click({ position: await bed(v) }); // 편집할 수 있게 되면 같은 탭이 침대를 고른다(위의 탭이 헛손질이 아니었음)
  await expect.poll(() => v.evaluate(() => app.ui.sel?.type)).toBe('item');

  const c = await open(hash);
  await c.locator('[data-a=closeShared]').click();
  await expect(c.locator('#start')).toBeVisible();

  const bad = await open('/#room=망가진링크');
  await expect(bad.locator('#toast')).toContainText('읽을 수 없는 공유 링크');
  for (const c of ctxs) await c.close();
});

test('기둥: 넣고 치수를 키우면 방 안으로 맞춰지고 가구와 겹치면 경고, 삭제', async ({ page }) => {
  await example(page);
  await page.locator('#pbody [data-a=tab][data-k=tab][data-v=open]').click();
  await page.locator('#pbody [data-a=addBlock]').click();
  await page.locator('[data-f="block.w"]').fill('99999');
  await page.locator('[data-f="block.w"]').press('Tab');
  expect(await page.evaluate(() => { const b = app.proj.blocks[0]; return [b.x, b.w]; })).toEqual([0, 4200]);
  await expect(page.locator('#hud .chip.bad')).toContainText('겹침·막힘');
  await page.locator('#pbody [data-a=del]').click();
  expect(await page.evaluate(() => app.proj.blocks.length)).toBe(0);
});

test('밑그림: 그림을 넣으면 방 탭에 입력이 생기고, 두 점으로 축척을 맞추고, 지운다', async ({ page }) => {
  await example(page);
  const png = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 40; c.height = 30; const g = c.getContext('2d'); g.fillStyle = '#c33'; g.fillRect(0, 0, 20, 30); return c.toDataURL('image/png').split(',')[1]; });
  await page.locator('#img').setInputFiles({ name: 'plan.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect.poll(() => page.evaluate(() => !!app.proj.bg)).toBe(true);
  await page.locator('#pbody [data-a=tab][data-k=tab][data-v=room]').click();
  await expect(page.locator('[data-f="bg.w"]')).toBeVisible();
  const w = await page.evaluate(() => app.proj.bg.w);
  await page.locator('#pbody [data-a=pickBg][data-v=scale]').click();
  await expect(page.locator('#hud .chip.pick')).toBeVisible();
  const box = await page.locator('#c').boundingBox();
  await page.locator('#c').click({ position: { x: box.width * .4, y: box.height / 2 } });
  await expect(page.locator('#hud .chip.pick')).toContainText('둘째 점');
  await page.locator('#c').click({ position: { x: box.width * .6, y: box.height / 2 } });
  await page.locator('#menu input[name=v]').fill('1,000');
  await page.locator('#menu input[name=v]').press('Enter');
  await expect.poll(() => page.evaluate(() => app.proj.bg.w)).not.toBe(w);
  await page.locator('#pbody [data-a=bgDel]').click();
  expect(await page.evaluate(() => app.proj.bg)).toBeUndefined();
});

test('설계 화면: 치수를 바꾸면 가구 크기가 바뀌고 재단 목록에 표가 나온다', async ({ page }) => {
  await example(page);
  await page.locator('header [data-a=mode][data-v=design]').click();
  await page.locator('#pbody select[data-f="ui.defId"]').selectOption({ label: '책상' });
  await page.locator('[data-f="param.W"]').fill('1500');
  await page.locator('[data-f="param.W"]').press('Tab');
  expect(await page.evaluate(() => { const d = app.proj.library.find(d => d.id === app.ui.defId); return [d.name, app.M.bounds(app.M.partsOf(d)).W]; })).toEqual(['책상', 1500]);
  await page.locator('#pbody [data-a=tab][data-k=dtab][data-v=cut]').click();
  await expect(page.locator('#pbody table.cut tr').nth(1)).toBeVisible(); // 머리줄 + 부품 줄
});

test('내 부품: 가구에서 고른 판재를 저장해 어느 가구에서나 꺼내 쓴다', async ({ page }) => {
  await example(page);
  await page.locator('header [data-a=mode][data-v=design]').click();
  const panel = page.locator('#pbody'), saveBtn = panel.locator('[data-a=saveKit]'), row = name => panel.locator(`[data-a=pickPart]:has(span:text-is("${name}"))`);
  await panel.locator('select[data-f="ui.defId"]').selectOption({ label: '서랍장' });
  await expect(panel.locator('[data-f="param.W"]')).toBeVisible(); // 치수로 만든 가구는 치수 탭이 먼저 열린다
  await panel.locator('[data-a=tab][data-k=dtab][data-v=kits]').click();
  await expect(saveBtn).toHaveText('이 가구를 내 부품에 저장'); // 고르지 않으면 가구 전체
  await row('서랍 앞판 1').click();
  await row('손잡이 1').click({ modifiers: ['Shift'] });
  await expect(saveBtn).toHaveText('고른 판재 2개를 내 부품에 저장');
  await saveBtn.click();
  const menu = page.locator('#menu');
  await menu.locator('[name=kit]').fill('서랍 앞판');
  await menu.locator('.btn.pri').click();
  await expect(page.locator('#toast')).toContainText('내 부품에 저장했습니다');
  expect(await page.evaluate(() => app.store.kits.map(k => [k.name, k.parts.map(p => [p.name, p.x, p.y, p.z])]))).toEqual([['서랍 앞판', [['서랍 앞판 1', 0, 0, 0], ['손잡이 1', 367, 109, 18]]]]);

  // 치수로 만든 가구에도 바로 넣는다: 직접 편집으로 바뀌고, 넣은 묶음이 통째로 골라진다. 되돌리기 한 번에 치수 가구로
  const def = () => page.evaluate(() => { const d = app.proj.library.find(d => d.id === app.ui.defId), ps = app.M.partsOf(d), on = ps.filter(p => app.ui.partIds.includes(p.id)); return [d.kind, ps.length, on.length, new Set(on.map(p => p.g)).size]; });
  await panel.locator('[data-a=useKit]').click();
  await expect.poll(def).toEqual(['custom', 36, 2, 1]);
  await expect(panel.locator('h3', { hasText: '선택' })).toHaveText('판재 2개 선택');
  await page.locator('header [data-a=undo]').click();
  await expect.poll(def).toEqual(['drawers', 34, 0, 0]);
  await panel.locator('[data-a=tab][data-k=dtab][data-v=kits]').click();
  await panel.locator('[data-a=addPart]').click(); // 새 판재도 같은 길로 들어간다
  await expect.poll(def).toEqual(['custom', 35, 1, 1]);
  await page.locator('header [data-a=undo]').click();
  await expect.poll(def).toEqual(['drawers', 34, 0, 0]);

  await panel.locator('[data-a=newDefUI]').click();
  await panel.locator('[data-a=newDef][data-v=custom]').click();
  const parts = () => page.evaluate(() => app.proj.library.find(d => d.id === app.ui.defId).parts.map(p => [p.name, p.y]));
  await panel.locator('[data-a=useKit]').click(); // 직접 만든 가구는 부품 탭이 먼저 열린다
  await expect.poll(parts).toEqual([['판재', 0], ['서랍 앞판 1', 18], ['손잡이 1', 127]]); // 있는 판재(18mm) 위에, 서로의 위치는 그대로
  await page.locator('header [data-a=undo]').click();
  await expect.poll(parts).toEqual([['판재', 0]]);
  await expect.poll(() => page.evaluate(k => JSON.parse(localStorage.getItem(k))?.kits?.length, KEY)).toBe(1); // 가구에서 되돌려도 내 부품은 남고 저장된다

  await panel.locator('[data-a=newDefUI]').click(); // 새 가구를 내 부품으로 시작한다
  await panel.locator('[data-a=newDef][data-kit]').click();
  expect(await page.evaluate(() => { const d = app.proj.library.find(d => d.id === app.ui.defId); return [d.name, d.parts.map(p => [p.name, p.y, 'g' in p])]; })).toEqual(['서랍 앞판', [['서랍 앞판 1', 0, false], ['손잡이 1', 109, false]]]);
});

test('부품 단계에서 가구 파일을 불러오면 가구 목록에서 되돌릴 수 있다', async ({ page }) => {
  await example(page);
  await page.locator('header [data-a=mode][data-v=part]').click();
  const library = await page.evaluate(() => [{ ...app.store.library[0], name: '불러온 가구' }]);
  const imported = () => page.evaluate(() => app.store.library.some(d => d.name === '불러온 가구'));
  await page.locator('#file').setInputFiles({ name: 'library.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ library })) });
  await expect.poll(imported).toBe(true);
  await page.locator('header [data-a=undo]').click();
  await expect.poll(imported).toBe(false);
  await page.locator('header [data-a=redo]').click();
  await expect.poll(imported).toBe(true);
});

test('판재가 없는 가구는 내 부품에 저장할 수 없다', async ({ page }) => {
  await example(page);
  const panel = page.locator('#pbody');
  await page.locator('header [data-a=mode][data-v=design]').click();
  await panel.locator('[data-a=newDefUI]').click();
  await panel.locator('[data-a=newDef][data-v=custom]').click();
  await panel.locator('[data-a=pickPart]').click();
  await panel.locator('[data-a=delPart]').click();
  await expect(panel.locator('[data-a=saveKit]')).toBeDisabled();
  await panel.locator('[data-a=addPart]').click();
  await expect(panel.locator('[data-a=saveKit]')).toBeEnabled();
});

test('부품 단계: 판재로 부품을 따로 만들어 고치고 가구에 넣는다', async ({ page }) => {
  await example(page);
  const panel = page.locator('#pbody'), menu = page.locator('#menu'), undo = page.locator('header [data-a=undo]');
  const kits = () => page.evaluate(() => app.store.kits.map(k => [k.name, k.parts.map(p => p.y)]));
  const def = () => page.evaluate(() => { const d = app.proj.library.find(d => d.id === app.ui.defId), on = app.M.partsOf(d).filter(p => app.ui.partIds.includes(p.id)); return [app.ui.mode, d.name, d.kind, on.length, new Set(on.map(p => p.g)).size]; });
  await page.locator('header [data-a=mode][data-v=part]').click();
  await panel.locator('[data-a=newKit]').click(); // 내 부품이 없으면 만들기 버튼만 보인다
  await expect.poll(kits).toEqual([['새 부품', [0]]]);
  await expect(panel.locator('[data-a=tab][data-k=dtab]')).toHaveText(['판재', '재단 목록']);
  await panel.locator('[data-a=addPart]').click();
  await expect.poll(kits).toEqual([['새 부품', [0, 18]]]);
  await undo.click(); // 부품 단계의 되돌리기는 내 부품을 되돌린다
  await expect.poll(kits).toEqual([['새 부품', [0]]]);
  await expect(panel.locator('[data-a=pickPart]')).toHaveCount(1);
  await panel.locator('[data-a=pickPart]').click();
  await panel.locator('[data-a=delPart]').click(); // 마지막 판재는 지우지 않는다(빈 부품은 저장되지 않는다)
  await expect(page.locator('#toast')).toContainText('판재가 하나는');
  await page.locator('header [data-a=redo]').click();
  await panel.locator('[data-f="def.name"]').fill('다리 세트');
  await panel.locator('[data-f="def.name"]').press('Enter');
  await expect.poll(kits).toEqual([['다리 세트', [0, 18]]]);
  await expect.poll(() => page.evaluate(k => JSON.parse(localStorage.getItem(k))?.kits?.map(q => [q.name, q.kind, q.parts.length]), KEY)).toEqual([['다리 세트', 'custom', 2]]);

  await panel.locator('[data-a=toDef]').click(); // 가구에 넣기: 넣을 가구를 고른다. 치수로 만든 가구면 직접 편집으로 바뀌고 되돌리기 한 번에 돌아간다
  await menu.locator('[data-a=putKit]', { hasText: '책상' }).click();
  await expect.poll(def).toEqual(['design', '책상', 'custom', 2, 1]);
  await undo.click();
  await expect.poll(def).toEqual(['design', '책상', 'table', 0, 0]);
  await panel.locator('[data-a=tab][data-k=dtab][data-v=kits]').click();
  await panel.locator('.card', { hasText: '다리 세트' }).locator('[data-a=mode][data-v=part]').click(); // 카드의 연필: 그 부품을 고치러 간다
  await expect.poll(() => page.evaluate(() => [app.ui.mode, app.store.kits.find(k => k.id === app.ui.kitId).name])).toEqual(['part', '다리 세트']);
  await panel.locator('[data-a=toDef]').click();
  await menu.locator('[data-a=putKit]:not([data-id])').click(); // 이 부품으로 새 가구
  await expect.poll(def).toEqual(['design', '다리 세트', 'custom', 0, 0]);

  await page.locator('header [data-a=mode][data-v=part]').click(); // 부품을 지우고 되살린다. 가구에 넣은 사본은 그대로다
  await panel.locator('[data-a=delDef]').click();
  await expect.poll(kits).toEqual([]);
  await expect(panel.locator('[data-a=newKit]')).toBeVisible();
  await undo.click();
  await expect.poll(kits).toEqual([['다리 세트', [0, 18]]]);
  expect(await page.evaluate(() => app.proj.library.at(-1).parts.length)).toBe(2);
});

test('부품 묶음: 여러 부품을 함께 옮기고 돌리며, 묶으면 화면에서 통째로 골라진다', { tag: '@render' }, async ({ page }) => {
  await example(page);
  await page.locator('header [data-a=mode][data-v=design]').click();
  const panel = page.locator('#pbody'), rows = panel.locator('[data-a=pickPart]');
  await panel.locator('[data-a=newDefUI]').click();
  await panel.locator('[data-a=newDef][data-v=custom]').click();
  await page.locator('header [data-a=view][data-v=plan]').click();
  await rows.first().click();
  await panel.locator('[data-a=dupPart]').click(); // 둘째 판재: 오른쪽으로 50mm
  await expect(rows).toHaveCount(2);
  await rows.first().click({ modifiers: ['Shift'] }); // Shift로 더한다
  await expect(panel.locator('h3', { hasText: '선택' })).toHaveText('판재 2개 선택');
  const spots = () => page.evaluate(() => app.proj.library.find(d => d.id === app.ui.defId).parts.map(p => [p.x, p.z, p.ry]));
  const picked = () => page.evaluate(() => app.ui.partIds.length);

  await frame(page);
  await pull(page, await handle(page, .85), await handle(page, 1.6)); // 감싸는 상자 가운데의 x 화살표
  await expect.poll(async () => (await spots())[0][0]).toBeGreaterThan(0);
  const [[x0, z0], [x1, z1]] = await spots();
  expect([x1 - x0, z0, z1]).toEqual([50, 0, 0]); // 서로의 위치는 그대로

  await panel.locator('[data-a=group]').click(); // 묶기
  const mid = await handle(page, 0);
  await page.keyboard.press('Escape');
  await expect.poll(picked).toBe(0);
  await page.mouse.click(...mid);
  await expect.poll(picked).toBe(2); // 화면에서 누르면 통째로
  await rows.first().click();
  await expect.poll(picked).toBe(1); // 목록에서는 하나만
  await page.keyboard.press('Escape'); // 고른 부품의 손잡이가 누를 자리를 가리지 않게
  await page.mouse.click(...mid);
  await expect.poll(picked).toBe(2);
  await expect(panel.locator('[data-a=group]')).toHaveText('묶음 풀기');

  await page.locator('#hud [data-a=gmode][data-v=rotate]').click();
  await frame(page);
  const ring = 1.5 * Math.SQRT1_2; // 바깥 고리는 축 화살표의 1.5배 반지름이다.
  await pull(page, await handle(page, ring, ring), await handle(page, -ring, ring));
  await expect.poll(async () => Math.abs((await spots())[0][2])).toBeGreaterThan(5);
  const turned = await spots();
  expect([turned[0][2] === turned[1][2], Math.abs(turned[0][2] % 5), turned[0][1] !== turned[1][1]]).toEqual([true, 0, true]); // 같은 각도로, 가운데를 중심으로 돈다

  await page.locator('[data-a=undo]').click();
  await expect.poll(spots).toEqual([[x0, 0, 0], [x1, 0, 0]]);
  await panel.locator('[data-a=group]').click(); // 묶음 풀기
  await page.keyboard.press('Escape');
  await page.mouse.click(...mid);
  await expect.poll(picked).toBe(1);
});

test('작업 순서: 앞 단계에서 만든 것을 다음 단계의 카드에서 꺼내 쓴다', async ({ page }) => {
  await example(page);
  expect(await page.locator('header .modes button').evaluateAll(els => els.map(el => el.dataset.v))).toEqual(['part', 'design', 'room', 'house']);
  const panel = page.locator('#pbody'), first = panel.locator('.card b').first();
  await page.locator('header [data-a=mode][data-v=design]').click(); // 가구 단계에서 만든 가구는 방 단계의 내 가구 맨 앞에
  await panel.locator('[data-a=newDefUI]').click();
  await panel.locator('[data-a=newDef][data-v=custom]').click();
  await page.locator('header [data-a=mode][data-v=room]').click();
  await expect(first).toHaveText('새 가구');

  await page.locator('header [data-a=rooms]').click(); // 방 단계에서 만든 방은 집의 내 방 맨 앞에
  await page.locator('#menu [data-a=newProj]').click();
  await page.locator('header [data-a=mode][data-v=house]').click();
  await expect(first).toHaveText('방 2');
  await expect(panel.locator('.card svg.plan polygon').first()).toBeAttached(); // 예시 방 카드에는 놓인 가구가 보인다
  await first.click();
  await expect.poll(() => page.evaluate(() => app.store.projects.map(p => !!p.home))).toEqual([false, true]);
  await panel.locator('.card', { hasText: '침실 예시' }).locator('[data-a=proj]').click(); // 카드의 연필: 그 방을 고치러 간다
  await expect.poll(() => page.evaluate(() => [app.ui.mode, app.proj.name])).toEqual(['room', '침실 예시']);
  await panel.locator('[data-a=tab][data-k=tab][data-v=room]').click();
  await panel.locator('[data-a=toHouse]').click(); // 방 탭에서 바로 집에 놓는다
  await expect.poll(() => page.evaluate(() => [app.ui.mode, !!app.proj.home, app.ui.roomId === app.proj.id])).toEqual(['house', true, true]);
  await expect(panel.locator('.card')).toHaveCount(0); // 놓인 방은 선반에서 빠진다
  await panel.locator('[data-a=houseEdit]').click();
  await expect(panel.locator('[data-a=mode][data-v=house]')).toBeVisible(); // 놓인 방은 방 탭에서 집으로 간다
});

test('부품 손잡이: 평면에서 옮기고 5도 단위로 돌리면 입력과 되돌리기에 반영된다', { tag: '@render' }, async ({ page }) => {
  await example(page);
  await page.locator('header [data-a=mode][data-v=design]').click();
  await page.locator('#pbody [data-a=newDefUI]').click();
  await page.locator('#pbody [data-a=newDef][data-v=custom]').click();
  await page.locator('header [data-a=view][data-v=plan]').click();
  await page.locator('#pbody [data-a=pickPart]').click();

  const point = (dx, dz) => handle(page, dx, dz), drag = (from, to) => pull(page, from, to);

  const x = page.locator('[data-f="part.x"]'), ry = page.locator('[data-f="part.ry"]');
  await expect(x).toHaveValue('0');
  await frame(page);
  await drag(await point(.85), await point(1.6));
  await expect.poll(async () => Number(await x.inputValue())).toBeGreaterThan(0);
  const moved = Number(await x.inputValue());
  await expect(page.locator('[data-f="part.z"]')).toHaveValue('0');

  await page.locator('#hud [data-a=gmode][data-v=rotate]').click();
  await frame(page);
  const ring = 1.5 * Math.SQRT1_2; // 바깥 고리는 축 화살표의 1.5배 반지름이다.
  await drag(await point(ring, ring), await point(-ring, ring));
  await expect.poll(async () => Math.abs(Number(await ry.inputValue()))).toBeGreaterThan(5);
  const degrees = Number(await ry.inputValue());
  expect(degrees / 5).toBe(Math.round(degrees / 5));

  await page.locator('[data-a=undo]').click();
  await expect(ry).toHaveValue('0');
  await expect(x).toHaveValue(String(moved));
  await page.locator('[data-a=undo]').click();
  await expect(x).toHaveValue('0');
});

test('낮은 4단 서랍장: 치수를 고치거나 되돌려야 제작 목록과 저장을 쓸 수 있다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await example(page);
  await page.locator('header [data-a=mode][data-v=design]').click();
  await page.locator('#pbody select[data-f="ui.defId"]').selectOption({ label: '서랍장' });
  const height = page.locator('[data-f="param.H"]'), panel = page.locator('#pbody');
  await height.fill('350'); await height.press('Tab');
  await expect(panel.getByRole('alert')).toContainText(/356\s*mm/);
  await expect(panel.locator('[data-a=toCustom]')).toBeDisabled();
  await panel.locator('[data-v=cut]').click();
  await expect(panel.getByRole('alert')).toContainText('3단');
  await expect(panel.locator('table.cut, [data-a=csv], [data-a=nestSvg], [data-a=nestDxf]')).toHaveCount(0);
  await page.locator('header [data-a=exports]').click();
  await expect(page.locator('#menu [data-a=csv]')).toBeDisabled();
  await expect(page.locator('#menu')).toContainText('서랍 몸통');
  await page.keyboard.press('Escape');
  await panel.locator('[data-v=edit]').click();
  await height.fill('356'); await height.press('Tab');
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.locator('[data-a=toCustom]')).toBeEnabled();
  await panel.locator('[data-v=cut]').click();
  await expect(panel.locator('table.cut tr', { hasText: '서랍 옆판' }).locator('td').last()).toHaveText('8');
  await expect(panel.locator('table.cut tr', { hasText: '서랍 레일' }).locator('td').last()).toHaveText('4');
  await expect(panel.locator('[data-a=nestSvg]')).toBeEnabled();
  const [nest] = await Promise.all([page.waitForEvent('download'), panel.locator('[data-a=nestDxf]').click()]);
  expect(nest.suggestedFilename()).toBe('서랍장_판재배치.dxf');
  expect(readFileSync(await nest.path(), 'utf8')).toMatch(/^0\r\nSECTION[^]+\r\nCUT\r\n[^]+EOF\r\n$/);
  await page.locator('header [data-a=exports]').click();
  const pending = page.waitForEvent('download');
  await page.locator('#menu [data-a=csv]').click();
  const csv = readFileSync(await (await pending).path(), 'utf8');
  expect(csv).toMatch(/^\uFEFF부품,길이/);
  expect(csv).toMatch(/서랍 바닥판[^\n]+,4,/);
  expect(csv).toMatch(/서랍 레일[^\n]+,4/);
  await page.locator('[data-a=undo]').click();
  await expect(panel.getByRole('alert')).toContainText('서랍 몸통');
  await expect(panel.locator('table.cut')).toHaveCount(0);
});

test('좁은 화면(360px): 헤더가 넘치지 않고 가로 스크롤이 없다', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await example(page);
  await expect(page.locator('#pbody [data-a=add]').first()).toBeVisible();
  expect(await page.evaluate(() => { const h = document.querySelector('header'), d = document.documentElement; return [h.scrollWidth <= h.clientWidth, d.scrollWidth <= d.clientWidth]; })).toEqual([true, true]);
});

test('방 조각: 더하면 ㄱ자, 방 밖 칸의 가구는 경고, 문을 꺾인 벽으로, 지우면 사각형', async ({ page }) => {
  await example(page);
  await page.locator('#pbody [data-a=tab][data-k=tab][data-v=room]').click();
  await page.locator('#pbody [data-a=addPiece]').click();
  expect(await page.evaluate(() => [app.M.segs(app.proj.room).length, app.proj.room.w, app.ui.sel?.type])).toEqual([6, 6200, 'part']);
  await expect(page.locator('[data-f="piece.w"]')).toBeVisible();
  await page.locator('#pbody [data-a=desel]').click();
  await expect(page.locator('[data-f="room.w"]')).toHaveCount(0); // 조각이 둘이면 가로·세로 대신 조각 목록
  await expect(page.locator('#pbody [data-a=pick][data-t=part]')).toHaveCount(2);
  // 방 밖 칸(오른쪽 아래)에 가구를 놓는다
  await page.locator('#pbody [data-a=tab][data-k=tab][data-v=add]').click();
  await page.locator('#pbody .card', { hasText: '의자' }).locator('[data-a=add]').click();
  for (const [f, v] of [['item.left', '5000'], ['item.top', '2800']]) { await page.locator(`[data-f="${f}"]`).fill(v); await page.locator(`[data-f="${f}"]`).press('Tab'); await frame(page); }
  await expect(page.locator('#pbody .head .pill.bad')).toHaveText('벽 밖');
  await page.locator('#pbody [data-a=del]').click();
  // 아래쪽 벽의 문을 꺾인 벽(오른쪽 벽 · 2,000~3,600)으로
  await page.locator('#pbody [data-a=tab][data-k=tab][data-v=open]').click();
  await page.locator('#pbody [data-a=pick][data-t=open]').first().click();
  const opt = page.locator('[data-f="open.wall"] option', { hasText: '오른쪽 벽 · 2,000~3,600' });
  await page.locator('[data-f="open.wall"]').selectOption(await opt.getAttribute('value'));
  expect(await page.evaluate(() => { const o = app.proj.openings[0]; return [o.wall, o.at, o.pos >= 2000 && o.pos + o.w <= 3600]; })).toEqual(['E', 4200, true]);
  // 조각을 지우면 사각형으로
  await page.locator('#pbody [data-a=desel]').click();
  await page.locator('#pbody [data-a=tab][data-k=tab][data-v=room]').click();
  await page.locator('#pbody [data-a=pick][data-t=part]').nth(1).click();
  await page.keyboard.press('Delete');
  expect(await page.evaluate(() => [app.M.segs(app.proj.room).length, app.proj.room.w, app.proj.room.d, app.proj.room.parts.length, app.ui.sel])).toEqual([4, 4200, 3600, 1, null]);
  await expect(page.locator('[data-f="room.w"]')).toBeVisible();
});

test('안쪽 벽: 넣으면 방을 나누고 걸친 가구는 경고, 문을 안쪽 벽 면으로 옮기고, 벽을 지우면 문이 바깥 벽으로', async ({ page }) => {
  await example(page);
  await page.locator('#pbody [data-a=tab][data-k=tab][data-v=open]').click();
  await expect(page.locator('#pbody [data-a=tab][data-v=open]')).toHaveText('벽·문·기둥');
  await page.locator('#pbody [data-a=addWall]').click();
  expect(await page.evaluate(() => { const w = app.proj.walls; return [w.length, w[0]?.dir, w[0]?.x, w[0]?.len, app.ui.sel?.type]; })).toEqual([1, 'v', 2100, 3600, 'wall']);
  await expect(page.locator('[data-f="wall.len"]')).toBeVisible();
  expect(await page.evaluate(() => { const it = app.proj.items.find(i => app.M.defOf(app.proj, i).name === '퀸 침대'); return app.M.conflicts(app.proj).items.get(it.id); })).toBe('겹침'); // 침대(x 700~2300)가 벽에 걸친다
  await expect(page.locator('#hud .chip.bad')).toContainText('겹침·막힘');
  // 문을 넣어 안쪽 벽의 오른쪽으로 열리는 면에 붙인다
  await page.locator('#pbody [data-a=desel]').click();
  await page.locator('#pbody [data-a=addOpen][data-v=door]').click();
  const opt = page.locator('[data-f="open.wall"] option', { hasText: '안쪽 벽 1 · 오른쪽으로' });
  await page.locator('[data-f="open.wall"]').selectOption(await opt.getAttribute('value'));
  const door = () => page.evaluate(() => { const o = app.proj.openings.at(-1); return [app.proj.openings.length, o.wall, o.at]; });
  expect(await door()).toEqual([3, 'W', 2100]);
  // 벽을 지우면 문은 남고 같은 방향의 바깥 벽으로
  await page.locator('#pbody [data-a=desel]').click();
  await page.locator('#pbody [data-a=pick][data-t=wall]').click();
  await page.locator('#pbody [data-a=del]').click();
  expect(await page.evaluate(() => [app.proj.walls.length, app.ui.sel])).toEqual([0, null]);
  expect(await door()).toEqual([3, 'W', 0]);
});

test('통로 보기: 켜면 HUD에 결과, 문 앞을 가구로 막으면 닿지 않는 바닥이 커지고, 끄면 사라진다', async ({ page }) => {
  await example(page);
  const btn = page.locator('#hud [data-a=walk]'), chip = page.locator('#hud .chip.warn, #hud .chip.ok');
  await expect(chip).toHaveCount(0);
  await btn.click();
  await expect(btn).toHaveClass(/on/);
  await expect(chip).toContainText(/닿지 않는 바닥|통로 막힘 없음/); // 예시 방은 침대 왼쪽 틈이 막혀 있다
  const before = await page.evaluate(() => app.M.walk(app.proj).area);
  await page.locator('#pbody .card', { hasText: '퀸 침대' }).locator('[data-a=add]').click();
  for (const [f, v] of [['item.left', '1000'], ['item.top', '1500']]) { await page.locator(`[data-f="${f}"]`).fill(v); await page.locator(`[data-f="${f}"]`).press('Tab'); await frame(page); } // 아래쪽 벽 문(1000~1900) 바로 앞
  await expect(chip).toContainText('닿지 않는 바닥');
  expect(await page.evaluate(b => { const w = app.M.walk(app.proj); return [w.starts, w.area > b + 3]; }, before)).toEqual([0, true]); // 시작 못 함 → 남은 바닥 전체
  await btn.click();
  await expect(chip).toHaveCount(0);
  await expect(btn).not.toHaveClass(/on/);
});

test('집: 다른 방에서 설계를 지운 가구가 남은 방을 배치한 뒤 설계를 거쳐 배치 화면으로 돌아온다', async ({ page }) => {
  await example(page);
  await page.locator('[data-a=rooms]').click();
  await page.locator('#menu [data-a=newProj]').click();
  await page.locator('header [data-a=mode][data-v=design]').click();
  await page.locator('#pbody select[data-f="ui.defId"]').selectOption({ label: '퀸 침대' });
  await page.locator('#pbody [data-a=delDef]').click(); // 예시 방의 가구는 그 방을 다시 열 때까지 남는다
  await page.locator('[data-a=mode][data-v=house]').click();
  await page.locator('#hud [data-a=houseAdd]').click();
  await page.locator('#pbody [data-a=houseAdd]', { hasText: '침실 예시' }).click();
  expect(await page.evaluate(() => app.store.projects.map(p => p.name + (p.home ? ' ' + p.home.x : '')))).toEqual(['침실 예시 4300', '방 2 0']);
  await page.locator('header [data-a=mode][data-v=design]').click();
  await page.locator('header [data-a=mode][data-v=room]').click();
  expect(await page.evaluate(() => [app.proj.name, app.proj.items.length > 0, app.proj.items.every(i => app.M.defOf(app.proj, i))])).toEqual(['침실 예시', true, true]);
});
