// 화면 스모크 테스트(npm run test:e2e). 서버는 Playwright가 띄우고 내린다. 5173·5174는 다른 세션이 쓸 수 있어 5199
import { defineConfig, devices } from '@playwright/test';
import { resolve } from 'node:path';

// macOS Firefox의 앱 데이터 경로를 테스트 전용으로 둔다. 기본 사용자 프로필과 함께 쓰지 않는다.
const firefoxEnv = process.platform === 'darwin' ? { ...process.env,
  MOZ_APP_DATA: resolve('test-results/firefox-app'), MOZ_LOCAL_APP_DATA: resolve('test-results/firefox-local') } : undefined;
const compatible = { testMatch: ['compat.spec.mjs', 'smoke.spec.mjs'], grep: /compat\.spec\.mjs|@storage|@render/ };

export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1, // serve.py(http.server)는 접속 대기열이 5라 브라우저 여럿이 동시에 열면 ERR_CONNECTION_RESET으로 모듈을 못 받는다
  use: { baseURL: 'http://localhost:5199' },
  projects: [
    { name: 'chromium', testMatch: ['smoke.spec.mjs', 'artifact.spec.mjs'], use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', ...compatible, use: { ...devices['Desktop Firefox'], launchOptions: { env: firefoxEnv,
      firefoxUserPrefs: { 'dom.events.testing.asyncClipboard': true } } } }, // 제품이 클립보드에 쓴 공유 주소를 테스트에서 읽는다
    { name: 'webkit', ...compatible, use: { ...devices['Desktop Safari'] } },
  ],
  webServer: { command: 'python3 serve.py 5199', url: 'http://localhost:5199', reuseExistingServer: false },
});
