import { test, expect } from '@playwright/test';

// 기대값은 사용자가 방을 만든 직후의 상태에서 읽는다. 생성·저장·공유·복원은 화면의 버튼과 실제 파일로 진행한다.
const layout = page => page.evaluate(() => {
  const { name, room, walls, items, library } = app.proj;
  return { name, room, walls, items: items.map(({ def, x, y, z, rot }) => {
    const d = library.find(d => d.id === def); return { name: d.name, kind: d.kind, x, y, z, rot };
  }) };
});

async function start(page, name) {
  await page.goto('/');
  await page.locator('#start [name=w]').fill('5300');
  await page.locator('#start [data-a=start]').click();
  await page.locator('[data-k=tab][data-v=room]').click();
  const input = page.locator('[data-f="proj.name"]'); await input.fill(name); await input.press('Tab');
  await expect(page.locator('#pname')).toHaveText(name);
}
async function place(page, name) {
  await page.locator('[data-k=tab][data-v=add]').click();
  await page.locator('#pbody [data-a=add]').filter({ has: page.getByText(name, { exact: true }) }).click();
  await expect(page.locator('#pbody h2')).toHaveText(name);
}

test('새 방에 가구를 놓고 다시 열어 실제 공유 링크로 읽기 전용 보기와 내 방 복사', async ({ page, browser, browserName, context }) => {
  await start(page, '공유할 방');
  await place(page, '책상');
  await page.locator('[data-a=rot][data-v="90"]').click();
  const home = await layout(page);
  expect(home.items).toHaveLength(1); expect(home.items[0].rot).toBe(90);
  expect(await page.locator('#c').evaluate(c => !!(c.getContext('webgl2') || c.getContext('webgl')))).toBe(true);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('funmodel-v2'))?.projects[0]?.items[0]?.rot === 90);
  await page.goto('about:blank'); await page.goto('/');
  await expect(page.locator('#pname')).toHaveText(home.name);
  expect(await layout(page)).toEqual(home);
  if (browserName === 'webkit') await context.grantPermissions(['clipboard-read']);
  await page.locator('[data-a=exports]').click();
  await page.locator('#menu [data-a=share]').click();
  const manual = page.locator('#menu[open] input[name=v]'); // 클립보드를 막은 브라우저에서는 링크를 대화상자로 보여 준다
  await expect.poll(async () => await manual.count() > 0 || (await page.locator('#toast').textContent()).includes('링크를 복사했습니다')).toBe(true);
  const link = await manual.count() ? await manual.inputValue() : await page.evaluate(() => navigator.clipboard.readText());
  const shared = new URL(link), source = new URL(page.url());
  expect([shared.origin, shared.pathname]).toEqual([source.origin, source.pathname]);
  expect(shared.hash).toMatch(/^#room=[\w-]+$/);
  const received = await browser.newContext();
  try {
    const copy = await received.newPage();
    await copy.goto(link);
    await expect(copy.locator('#shared')).toContainText('읽기 전용');
    expect(await layout(copy)).toEqual(home);
    await copy.locator('[data-a=copyShared]').click();
    await expect(copy.locator('#shared')).toBeHidden();
    await copy.reload();
    await expect(copy.locator('#pname')).toHaveText(home.name);
    expect(await layout(copy)).toEqual(home);
  } finally { await received.close(); }
});

test('ㄱ자 방·안쪽 벽·가구를 전체 백업 파일로 다른 브라우저에 복원', async ({ page, browserName, playwright, baseURL }, info) => {
  await start(page, browserName + '에서 옮긴 방');
  await page.locator('[data-a=addPiece]').click(); await page.locator('[data-a=desel]').click();
  await page.locator('[data-k=tab][data-v=open]').click();
  await page.locator('[data-a=addWall]').click(); await page.locator('[data-a=desel]').click();
  await place(page, '책상'); await page.locator('[data-a=desel]').click();
  await place(page, '의자'); await page.locator('[data-a=rot][data-v="90"]').click();
  const home = await layout(page);
  expect(home.room.parts.map(p => [p.x, p.z, p.w, p.d])).toEqual([[0, 0, 5300, 3600], [5300, 0, 2000, 2000]]);
  expect(home.walls).toEqual([expect.objectContaining({ dir: 'v', x: 3650, z: 0, len: 3600 })]);
  expect(home.items.map(i => i.kind)).toEqual(['table', 'chair']);
  await page.locator('[data-a=exports]').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#menu [data-a=backup]').click()]);
  const file = info.outputPath('전체 백업.json'); await download.saveAs(file);
  const target = browserName === 'webkit' ? 'firefox' : 'webkit', { launchOptions, headless } = info.config.projects.find(p => p.name === target).use;
  const other = await playwright[target].launch({ ...launchOptions, headless });
  try {
    const dest = await other.newPage({ baseURL }); await dest.goto('/');
    await dest.getByRole('button', { name: '예시 방 둘러보기' }).click();
    await dest.locator('[data-a=exports]').click();
    const [choose] = await Promise.all([dest.waitForEvent('filechooser'), dest.locator('#menu [data-a=import]').click()]);
    await choose.setFiles(file);
    await expect(dest.locator('#toast')).toContainText('방 1개를 불러왔습니다');
    await dest.locator('[data-a=rooms]').click(); await dest.getByRole('button', { name: new RegExp(home.name) }).click();
    await dest.reload(); await expect(dest.locator('#pname')).toHaveText(home.name);
    expect(await layout(dest)).toEqual(home);
  } finally { await other.close(); }
});
