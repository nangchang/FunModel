// 아티팩트용 사본(npm run build:artifact)과 그것을 합친 파일 하나(npm run build:single)를 claude.ai와 비슷하게 격리된 프레임에서 연다: 내려받기·대화상자·팝업이 막히고 밖의 주소는 CSP가 막는다
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';

const HOST = 'https://artifact.test', OUT = new URL('../../dist/artifact/', import.meta.url), SINGLE = new URL('../../dist/FunModel.html', import.meta.url);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const CSP = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'", ALONE = CSP.replaceAll("'self' ", '').replace("connect-src 'self'", "connect-src 'none'"); // ALONE: 한 파일은 다른 파일을 하나도 받지 못하게 한다
test.beforeAll(() => { execFileSync(process.execPath, ['scripts/single.mjs']); });

// downloads: 저장 기능을 주는지. 저장한 파일은 window.saved에 쌓인다
async function open(page, single, downloads = true) {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && !/autofocusing|focus-without-user-activation/.test(m.text()) && errors.push(m.text())); // CSP에 막힌 요청을 잡는다. 다른 출처 프레임의 자동 포커스는 브라우저가 막고 동작에는 영향이 없다
  await page.addInitScript(on => {
    window.saved = [];
    window.claude = { use: async name => name === 'downloads' && on ? { save: async f => { saved.push({ name: f.filename, head: Array.from(new Uint8Array(await new Blob([f.data]).arrayBuffer()).slice(0, 4)) }); return { status: 'saved' }; } } : null };
  }, downloads);
  await page.route('https://claude.test/', r => r.fulfill({ contentType: 'text/html', body: `<body style="margin:0"><iframe sandbox="allow-scripts allow-same-origin allow-forms" allow="clipboard-write" style="border:0;width:100vw;height:100vh" src="${HOST}/index.html"></iframe>` }));
  await page.route(HOST + '/**', r => {
    const path = new URL(r.request().url()).pathname.slice(1);
    if (single) return path === 'index.html' ? r.fulfill({ contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': ALONE }, body: readFileSync(SINGLE) }) : r.fulfill({ status: 404 });
    try { return r.fulfill({ contentType: TYPES[extname(path)], headers: { 'content-security-policy': CSP }, body: readFileSync(new URL(path, OUT)) }); } catch { return r.fulfill({ status: 404 }); }
  });
  await page.goto('https://claude.test/');
  const frame = page.frame({ url: HOST + '/index.html' });
  await frame.waitForFunction(() => !!window.app);
  return { frame, errors };
}

for (const [kind, single] of [['아티팩트', false], ['한 파일', true]]) test(`${kind}: 파일을 저장 기능으로 넘기고, 막힌 버튼은 없고, 다시 열어도 방이 남는다`, async ({ page }) => {
  const { frame, errors } = await open(page, single);
  await frame.locator('#start [name=w]').fill('5100');
  await frame.locator('#start [data-a=start]').click();
  await frame.locator('#pbody [data-a=add]').first().click();
  expect(await frame.locator('header .modes .ico').first().evaluate(el => el.querySelector('use').getBoundingClientRect().width)).toBeGreaterThan(0); // 문서 안에 넣은 아이콘이 그려진다
  for (const [a, name, head] of [['png', /\.png$/, [137, 80, 78, 71]], ['shot', /\.png$/, [137, 80, 78, 71]], ['dae', /\.zip$/, [80, 75, 3, 4]], ['glb', /\.zip$/, [80, 75, 3, 4]], ['dxf', /\.zip$/, [80, 75, 3, 4]], ['backup', /\.json$/, null]]) {
    const n = await frame.evaluate(() => saved.length);
    await frame.locator('header [data-a=exports]').click();
    await expect(frame.locator('#menu [data-a=print], #menu [data-a=shotShare]')).toHaveCount(0);
    await frame.locator(`#menu [data-a=${a}]`).click();
    await expect.poll(() => frame.evaluate(() => saved.length)).toBe(n + 1);
    const file = await frame.evaluate(() => saved.at(-1));
    expect(file.name).toMatch(name);
    if (head) expect(file.head).toEqual(head);
  }
  await expect.poll(() => frame.evaluate(() => JSON.parse(localStorage.getItem('funmodel-v2'))?.projects[0]?.items.length)).toBe(1);
  await page.reload();
  const again = page.frame({ url: HOST + '/index.html' });
  await again.waitForFunction(() => !!window.app);
  expect(await again.evaluate(() => [app.proj.room.w, app.proj.items.length])).toEqual([5100, 1]);
  expect(errors).toEqual([]);
});

for (const [kind, single] of [['아티팩트', false], ['한 파일', true]]) test(`${kind}: 공유 링크는 공개 주소로 만들고, 삭제 확인은 화면 안에서 묻는다`, async ({ page }) => {
  const { frame, errors } = await open(page, single);
  await frame.locator('#start button:not([data-a])').click();
  await frame.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('막힘')); });
  await frame.locator('header [data-a=exports]').click();
  await frame.locator('#menu [data-a=share]').click();
  await expect(frame.locator('#menu input[name=v]')).toHaveValue(/^https:\/\/nangchang\.github\.io\/FunModel\/#room=[\w-]+$/);
  await frame.locator('#menu .row button').click();
  await frame.locator('header [data-a=mode][data-v=house]').click();
  const floors = () => frame.evaluate(() => app.store.houses[0].floors.length);
  await frame.locator('[data-a=levelForm][data-v=floor]').click();
  await frame.locator('#menu .btn.pri').click();
  await expect.poll(floors).toBe(2);
  for (const [button, left] of [['취소', 2], ['삭제', 1]]) {
    await frame.locator('[data-a=levelForm]:not([data-v=floor], [data-v=house])').click();
    await frame.locator('#menu [data-a=deleteLevel][data-v=floor]').click();
    await expect(frame.locator('#menu')).toContainText('삭제할까요?');
    await frame.locator('#menu').getByRole('button', { name: button, exact: true }).click();
    await expect.poll(floors).toBe(left);
  }
  expect(errors).toEqual([]);
});

for (const [kind, single] of [['아티팩트', false], ['한 파일', true]]) test(`${kind}: 고른 테마가 시스템 설정보다 먼저이고, 저장을 못 쓰는 사람에게는 저장 버튼이 없다`, async ({ page }) => {
  const { frame, errors } = await open(page, single, false);
  const surface = theme => frame.evaluate(t => { if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; return getComputedStyle(document.documentElement).getPropertyValue('--surface').trim(); }, theme);
  for (const [system, auto] of [['light', '#fff'], ['dark', '#222532']]) {
    await page.emulateMedia({ colorScheme: system });
    expect([await surface(''), await surface('light'), await surface('dark')]).toEqual([auto, '#fff', '#222532']);
  }
  await frame.locator('#start button:not([data-a])').click();
  await frame.locator('header [data-a=exports]').click();
  await expect(frame.locator('#menu')).toContainText('파일을 저장할 수 없습니다');
  await expect(frame.locator('#menu :is([data-a=backup], [data-a=png], [data-a=dae], [data-a=glb], [data-a=dxf])')).toHaveCount(0);
  await expect(frame.locator('#menu [data-a=share]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('한 파일: 내려받아 바로 열어도(file://) 켜지고 파일을 그대로 저장한다', async ({ page }) => {
  const errors = [], asked = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  page.on('request', q => /^(data|blob):/.test(q.url()) || asked.push(q.url()));
  await page.goto(SINGLE.href);
  await page.waitForFunction(() => !!window.app);
  await page.locator('#start [name=w]').fill('5100');
  await page.locator('#start [data-a=start]').click();
  await page.locator('#pbody [data-a=add]').first().click();
  for (const [a, name] of [['dae', '내_방.dae'], ['glb', '내_방.glb'], ['png', '내_방.png']]) {
    await page.locator('header [data-a=exports]').click();
    await expect(page.locator('#menu [data-a=print]')).toBeVisible();
    const [file] = await Promise.all([page.waitForEvent('download'), page.locator(`#menu [data-a=${a}]`).click()]);
    expect(file.suggestedFilename()).toBe(name);
  }
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('funmodel-v2'))?.projects[0]?.items.length)).toBe(1);
  await page.reload();
  await page.waitForFunction(() => !!window.app);
  expect(await page.evaluate(() => [app.proj.room.w, app.proj.items.length])).toEqual([5100, 1]);
  expect([...new Set(asked)]).toEqual([SINGLE.href]); // 다른 파일도, 인터넷도 부르지 않는다
  expect(errors).toEqual([]);
});
