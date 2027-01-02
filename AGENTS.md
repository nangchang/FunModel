# AGENTS.md

This file provides guidance to coding agents when working with code in this repository.

## 로컬 이슈 인계

`FUN-숫자`는 이 저장소의 로컬 Issue Tracker 이슈다. 번호만 받으면 이 작업 폴더에서 먼저 `tracker resume <이슈 번호> --json`을 실행한다. 최신 결정과 다음 행동은 응답과 연결된 원문에서 확인한다. 에이전트 작업은 응답의 `base`로 시도를 시작하고 `tracker checkpoint`로 결과를 남긴다. 검토 대기·열린 질문·개발자 행동·조건 대기이면 필요한 판단이나 조건을 알린다. 이슈 번호로 원격 작업 승인을 추론하지 않는다.

## 명령

```bash
npm start                                              # python3 serve.py → http://localhost:5173
npm test                                               # node --test (tests/*.test.mjs)
node --test --test-name-pattern="adopt" tests/model.test.mjs   # 이름으로 테스트 하나만
npm run build:artifact                                 # claude.ai 아티팩트용 사본 → dist/artifact (커밋하지 않음)
npm run build:single                                   # 위 사본을 HTML 파일 하나로 → dist/FunModel.html
npm run test:e2e                                       # Chromium 전체 화면 검증 + Firefox·WebKit 렌더링·저장·공유·백업 호환성 검증
```

- 빌드·번들러·린터가 없고 런타임 의존성이 없다(개발용으로 Playwright 하나). 정적 ES 모듈을 `index.html`의 importmap(`three` → `vendor/three.module.min.js`)으로 바로 연다. `file://`로는 모듈이 안 열리므로 서버가 필요하다.
- `serve.py`가 `Cache-Control: no-cache`를 붙인다. 이게 없으면 브라우저(특히 iOS Safari)가 예전 JS를 쓴다. 미리보기 설정은 `.claude/launch.json`의 `funmodel`(포트 5173).
- 푸시·PR마다 GitHub Actions(`.github/workflows/test.yml`)가 `npm test`를 돈다.
- `npm test`는 `src/model.js`만 보고 의존성 없이 돈다. `npm run test:e2e`는 Playwright가 `python3 serve.py 5199`를 띄운다. Chromium은 `smoke.spec.mjs`와 `artifact.spec.mjs`(아티팩트 사본과 한 파일을 sandbox·CSP 프레임에서, 한 파일은 `file://`로도 연다) 전체를, Firefox·WebKit은 부품의 화면 조작 및 저장 회귀 사례와 `compat.spec.mjs`의 공유 링크 복사 및 서로의 백업 복원을 검사한다. 처음에는 `npm ci && npx playwright install chromium firefox webkit`. Chromium만 실행하려면 `npm run test:e2e -- --project=chromium`을 쓴다. Linux CI에서 Firefox·WebKit은 Xvfb로 구동한다. 콘솔에서 `window.app`(`M`, `ui`, `store`, `proj`, `camera`)으로 상태를 볼 수 있다.

## 구조

계산과 화면 두 파일로 나뉜다(규격 가구 데이터만 따로). 계산은 전부 `src/model.js`(DOM·three.js 없음, node로 테스트)에, 화면은 `src/app.js`에 둔다. 새 계산 로직은 model.js에 넣고 테스트를 붙인다. `src/catalog.js`는 규격 가구 데이터(`CATALOG` = `{ cat, name, kind, params }[]`, 분류 순서 `CATS`)만 둔다. params는 생성기 `fields` 범위 안이어야 한다(테스트가 본다).

### 좌표와 단위 (model.js 머리 주석이 기준)
- 단위 mm. 방: x→오른쪽, z→평면도 아래, y↑. 벽 두께 `WT`(100)는 방 치수 바깥쪽에 붙는다.
- 가구 부품: `x,y,z` = 최소 모서리, z는 뒤(0)→앞(+). 부품 회전 `rx,ry,rz`(도)는 부품 중심 기준 오일러 XYZ(three.js 기본 순서와 같음, `rotOf`).
- 방에 놓인 가구(item): `x,z` = 발자국 중심, `rot` = y축 회전(0° = 앞면 +z), `y` = 바닥에서 띄운 높이(기본 0. 벽걸이, 다른 가구 위).
- 방 모양 `room.parts = [{ id, x, z, w, d }]`: 축 정렬 사각형 조각의 합집합(겹치거나 맞붙으면 이어짐). 조각이 하나면 늘 (0,0)이고 치수는 `room.w`·`room.d`가 정한다. 둘 이상이면 `room.w`·`room.d`는 sanitize가 다시 계산한 원점부터 감싸는 크기다(카메라·빈자리 훑기·SVG 크기는 이것을 쓴다). 기하는 조각 경계의 압축 격자 하나로: `inside`, `cells`(안쪽·바깥 칸 사각형), `segs`(둘레 벽 조각 `{ wall, at, s0, s1 }`, wall = 방의 위(N)/아래(S)/왼(W)/오른(E) 벽, at = 벽 선 좌표, s = 벽을 따라가는 절대 좌표), `reach`(점에서 네 방향으로 닿는 벽).
- 문·창문 `{ wall, at, pos, ... }`: `at`으로 붙은 벽 선, `pos`는 벽을 따라가는 절대 좌표(사각형 방에서는 모서리에서 잰 값과 같다). `fixOpening`이 같은 방향 벽 조각 중 가장 가까운 줄·구간에 붙인다(at 없는 예전 저장본은 바깥 벽, 벽이 사라지면 가까운 벽으로 옮김). 벽 좌표계 `FRAMES[wall]({ at })`는 벽 조각·개구부 객체에서 바로 만든다(`spanBox(sg, ...)`, `doorZone(o)`).
- 안쪽 벽 `proj.walls = [{ id, dir, x, z, len }]`: 축 정렬 선분(`h`는 (x, z)에서 +x로, `v`는 +z로). 두께 `WT`는 선 양쪽에 반씩, 높이는 방 높이. `fixWall`이 범위를 맞춘다(감싸는 상자 안, 길이 300 이상, 100개까지). `segs(room, walls)`가 둘레 벽 뒤에 면마다 하나씩 `{ ..., inner: id }`를 덧붙인다(가로 벽은 N(아래를 보는 면)·S, 세로 벽은 W(오른쪽을 보는 면)·E). wall의 뜻이 둘레 벽과 같아 `FRAMES`·`doorZone`·`spanBox`가 그대로 통하고, 문을 붙인 면이 곧 열리는 쪽이다. `wallBoxes(room, openings, blocks, walls)`는 안쪽 벽을 한 번만(`inner: true`, `id`, wall 없음) 만들고 어느 면의 개구부든 뚫는다. `segs`를 쓰는 곳(`fixOpening`, `reach`, `planSVG`, 화면의 끌기 붙이기·벽 선택)은 모두 walls를 넘겨받는다.
- DAE 내보내기는 Z_UP으로 바꾼다: (X,Y,Z) = (x, −z, y). GLB(`toGLB`)는 축이 모델과 같고 m 단위다. 둘 다 `exportNodes`의 상자를 쓴다.
- DXF(`nestDXF`·`drawingDXF`·`planDXF`)는 R12(AC1009), mm, y 위로다. 문자열은 `\U+XXXX`로 적은 ASCII이고 층 이름은 `LAYERS`에 있다. 도면과 평면도의 배치·치수는 `drawing(def)`·`plan(proj)`이 만들어 SVG와 DXF가 같이 쓴다. `edges`가 가려진 선을 `HIDDEN` 층으로 나눈다.

### 데이터 모델
- 가구 정의(def)는 두 종류: `KINDS`의 생성기(`kind` + `params`, `fields`가 폼·기본값·범위를 정함) 또는 `kind: 'custom'`(`parts` 직접 편집). `partsOf(def)`가 부품 목록을 준다.
- `partsOf`는 `def.params` 객체를 키로 WeakMap 캐시한다. 치수를 바꿀 때는 params를 고치지 말고 새 객체로 갈아 끼운다(`d.params = { ...d.params, [k]: v }`).
- 서랍 생성기와 `productionIssue(def)`는 `drawerLayout`의 몸통 치수 판정을 공유한다. 몸통이 들어가지 않는 치수도 저장·불러오기와 되돌리기가 가능하다. 제작 목록·CSV·판재 배치·부품 직접 편집 전환은 치수를 고친 뒤에 사용한다.
- 부품의 선택 표시: `hw`(사서 쓰는 것. 재단 목록에서 빠지고 구매 목록에 들어간다), `role`(`'doorL' | 'doorR' | 'drawer'`, L·R은 경첩 쪽). 생성기만 붙이고 `part()`는 허용 값만 남긴다. `buyList`가 이것으로 경첩·서랍 레일 수를 센다.
- 기성품 생성기(`KINDS[kind].ready`)는 치수에 비례하는 `hw` 부품으로 모양을 만들고, `buyList(parts, def)`에서 완제품 하나로 센다. 부품의 `profile`은 3D·미리보기용 곡면으로, 직접 편집 전환 때도 `part()`가 허용 값만 남긴다. 간섭·도면·DAE·GLB는 부품의 치수 상자를 쓴다.
- 가구 목록(library)은 방과 따로 하나뿐이고 모든 방이 함께 쓴다. 메모리에서는 `store.library`와 지금 방의 `proj.library`가 같은 배열이다(`setProj`). 저장할 때는 방에서 library를 빼고 최상위에 한 번만 쓴다.
- 다른 곳에서 온 목록(백업 파일, 가구만 내보낸 파일, v1 저장본)은 `adopt(library, p)`로 합친다. 내용이 같으면 있던 것을 쓰고, id만 겹치고 내용이 다르면 새 id를 주며 `p.items[].def`도 따라 바꾼다.
- 규격 가구는 `useDef(library, entry)`로 공용 목록에 넣는다(내용이 같은 것이 있으면 그것, 없으면 새 id로 push). `findDef`는 찾기만 한다. 견주기는 `adopt`와 같은 `same`이라 sanitize가 만드는 모양(키 순서, 다 채운 params)으로 만들어 견준다. 목록에 이미 있는 규격 항목은 가구 탭에서 숨긴다.
- `sanitize(raw)`가 유일한 검증 지점이다. 저장본·불러온 JSON뿐 아니라 매 변경 뒤에도 돈다. 새 필드를 추가하면 여기서 형태·범위를 맞춰야 저장·불러오기·되돌리기에서 살아남는다.
- 방의 고정 요소 `proj.blocks = [{ id, x, z, w, d, h }]`(기둥·붙박이): 방 좌표의 축 정렬 상자, x,z = 최소 모서리, h = 바닥부터(기본 방 높이). `fixBlock`이 범위를 맞춘다. `wallBoxes(room, openings, blocks)`가 `kind: 'block'`(wall 없음)으로 덧붙여 벽과 같이 그리고 내보낸다.
- 밑그림 `proj.bg = { src, ar, x, z, w, op }`(없으면 키가 없다): 줄인 그림의 data URL(png·jpeg·webp, `BGMAX` 이하), 세로/가로 비, 그림 왼쪽 위의 방 좌표, 그림 가로의 실제 mm, 불투명도. 소수를 유지한다(`real`). 축척·위치는 `bgScale`·`bgMove`. 공유 링크(`encodeShare`)에서는 뺀다.
- 집 목록은 `store.houses = [{ id, name, floors: [{ id, name }], level }]`이다. `store.houseId`가 현재 집이고 각 집의 level이 마지막으로 본 층 id다. 층 id는 전체에서 고유하다. `initHouses`가 예전 배치를 첫 집 1층에 넣는다. 배치 전인 방과 가구 설계는 공용이고 다른 집·층에 이미 배치한 방은 `placeRoom`이 새 id로 복사한다.
- 집에 배치한 방만 `proj.home = { x, z, level }`이 있다. 방 원점의 집 좌표(mm, 음수 허용)이며 방 복제·단독 파일·공유 링크에서는 뺀다. `housePlan(store, level)`은 지정한 층(기본은 현재 층)에 배치한 방을 층의 왼쪽 위 기준으로 옮기고 정확히 WT 간격으로 마주 보는 구간을 바닥과 안쪽 벽 하나로 잇는다. 연결문은 한쪽 방의 일반 문으로 저장하고 집에서만 공통 벽으로 옮긴다. 집 도면은 표시·통로·내보내기용이며 저장하거나 방 하나로 sanitize하지 않는다.
- 없앤 공유 벽 `store.openWalls = [{ a, b, dir, at, s0, s1 }]`은 집 좌표의 벽 중심선과 구간으로 기록한다. a는 왼쪽·위쪽 방 id, b는 반대편 방 id다. `housePlan`은 열린 구간의 바닥과 join을 남기고 벽과 문·창문만 생략한다. `openWallsOf`는 현재 실제로 맞닿은 구간만 반환한다. `updateLevelWalls`는 다른 층의 설정을 유지한다. `editedWalls`가 분할·병합 시 이웃 방과의 연결을 옮긴다.
- 저장: localStorage `funmodel-v2`. 저장본 형식 `VER` = 9(3: blocks·bg, 4: room.parts와 개구부 at·절대 pos, 안쪽 벽 walls, 5: 기성품 생성기·부품 profile과 집 배치 위치 home, 6: 없앤 공유 벽 openWalls, 7: 여러 집과 층, 8: 부품 보관함 kits, 9: 부품의 묶음 표시 g. 예전 앱이 새 필드를 지운 채 덮어쓰지 않게 올렸다. 없는 필드는 기본값이라 v 없음·2·3·4·5·6·7·8도 그대로 읽는다). 형식은 `dumpStore`(쓰기)·`readStore`(읽기, v1도 같은 경로)이고 이것이 곧 전체 백업 파일이다. 예전 `funmodel-v1`(방마다 목록)은 처음 열 때 읽어 합치고 원본은 그대로 둔다. 둘 다 없으면(`fresh`) 예시 방 위에 첫 화면 `<dialog id="start">`(방 치수로 시작 / 예시 둘러보기)를 띄우고, 닫힐 때까지 `flush`가 저장하지 않는다(`locked`와 따로).
- 버전: 저장본의 `v`가 `VER`보다 크면(더 새 앱이 씀) 예시로 시작하고 `flush`가 저장하지 않는다(`locked`). 불러온 파일이면 거절한다. 저장본을 못 읽으면 예시로 덮어쓰기 전에 원문을 `funmodel-v2-bad`에 옮긴다.
- 탭 간 저장은 편집한 탭만 한다. 주 저장본의 `rev`는 탭별 저장 순번이다. 편집이 끝나면 즉시 버전과 데이터를 IndexedDB `funmodel-v2-edits`에 기록하기 시작한다(WebKit은 pagehide에서 시작한 기록을 취소할 수 있다). 400ms 동안 변경을 모은 뒤 같은 readwrite 트랜잭션에서 기준본과 대조해 주 저장본에 반영한다. 다시 열 때도 보류본을 확인한다. IndexedDB가 제한되면 localStorage의 탭·순번별 키에 보관한다. 충돌 사본은 내보내기에서 전체 백업으로 내려받아 새로 고침 뒤 합칠 수 있다. 방·가구 단독 JSON에도 `v`를 쓰고, 무버전 파일도 읽는다.
- 편집을 기록하는 도중 페이지를 떠나면 같은 순번의 보류본을 localStorage에도 쓴다. 큰 방은 미리 IndexedDB에 기준 원문을 보관한다. localStorage에 전체 사본이 들어가지 않으면 이 원문에서 바뀐 값만 남겨 다음에 열 때 복원한다. 열려 있는 탭이나 미복원 보류본이 참조하는 원문은 보존한다.
- 전체 백업 불러오기는 `mergeStore`: 지우지 않고 더한다. 가구는 `adopt`, 방과 부품 묶음은 내용이 같으면 건너뛰고 id만 겹치면 새 id. 원판 설정은 그대로 두고, 되돌리기 기록은 비운다.
- 공유 링크: `#room=` 뒤에 base64url(deflate-raw(JSON `{ v, ...방 }`)). 방의 library에는 놓인 가구의 정의만 싣는다. `encodeShare(proj)`·`decodeShare(str)`(비동기, 더 새 버전이면 `{ newer: true }`, 못 읽으면 null, 풀린 크기 2MB에서 끊음)가 model.js에 있다.
- 부품 보관함 `store.kits = [{ id, name, kind: 'custom', parts }]`: 따로 저장한 부품(판재 묶음)이다. 모양이 직접 만든 가구와 같아 `partsOf`·재단 목록·내보내기가 그대로 통한다. 가구 목록처럼 저장본 최상위에 하나만 있고 모든 가구가 함께 쓴다(묶음이 없으면 저장본에 키가 없고 `readStore`도 키를 안 만든다. 화면은 시작할 때 빈 배열로 채운다). `kitOf(name, parts)`가 고른 부품의 상대 위치만 남기고(x·z는 감싸는 상자의 모서리, y는 가장 낮은 부품이 0), `kitParts(kit, parts)`가 새 id의 사본을 있는 부품 위에 올린다. `hw`·`role`·`profile`은 `part()`가 그대로 남긴다. 검증은 `kitList`. 방 백업·가구만 내보낸 파일·공유 링크에는 들어가지 않는다. 화면에서는 '내 부품'이라 부르고, 그것을 이루는 낱개(코드의 part)는 '판재'라 부른다. 만드는 길은 둘이다: 부품 단계(`ui.mode === 'part'`)의 [＋ 새 부품](`ACT.newKit`), 가구 단계 '부품' 탭의 [내 부품에 저장](`saveKit`, 고른 판재나 가구 전체. 방의 되돌리기 기록에는 들지 않는다). 어느 가구에서든 카드를 눌러 넣고(`useKit`), 넣은 것은 사본이라 부품을 고쳐도 따라 바뀌지 않는다. 새 판재와 내 부품은 모두 `intoDef`로 들어가며, 치수로 만든 가구면 같은 `commit` 안에서 직접 편집으로 바꾼다.
- 부품의 묶음 `g`(선택 표시, 같은 문자열끼리 한 묶음): `kitParts`가 넣을 때마다 새 값을 주고(부품 하나짜리는 없음) `kitOf`는 뺀다. 화면에서 누르면 묶음을 통째로 고르는 데만 쓰고 재단·간섭·도면과는 무관하다. [묶기]·[묶음 풀기](`ACT.group`)로 붙이고 뗀다.
- 원판 설정 `store.cut = { L, W, kerf }`(판재 배치용, `cutOpts`가 범위를 맞춘다)은 공구 설정이라 저장본 최상위에 있다. 방 백업(.json)에는 들어가지 않고 되돌리기 대상도 아니다.

### 간섭 판정 (`checker`, `conflicts`)
가구마다 `'벽 밖' | '천장 넘음' | '문 막음' | '겹침' | null`(앞에 있는 것이 먼저). '벽 밖' = 감싸는 상자를 넘거나, 부품의 바닥 그림자가 바깥 칸(`cells(room).out`, 감싸는 상자 안의 방 아닌 곳)과 겹침(맞붙은 조각의 이음매는 통과). `openZones`의 방 밖도 같은 기준. 감싸는 사각형이 아니라 부품 단위의 기운 상자(OBB 분리축)로 본다(책상 밑 의자는 통과). 윗면이 바닥에서 30mm 이하(러그)면 겹침에서 빠진다. 기둥(`blocks`)과 안쪽 벽의 모든 조각(유리·개구부 윗벽 포함)은 가짜 모양(`blockShape`, id 자리는 null, `fixed`)으로 같은 목록에 넣어 실제 높이·두께로 검사한다. 문 아래의 빈 공간은 통과한다. 방 문의 열림 부채꼴과는 견주지 않는다(구조는 원래 그 자리에 있다). 안쪽으로 열리는 문은 열림 부채꼴(`doorZone`)과 부품의 바닥 그림자를 견준다.

가구 자신의 문·서랍이 열리는 공간은 `openZones(proj, it)`가 따로 본다. `role` 부품의 부채꼴·서랍 사각형을 부품 높이로 늘린 뒤 부품·가구 회전을 적용한다. 방 바닥·천장·둘레를 넘거나 다른 가구·기둥·안쪽 벽의 실제 상자와 겹치면 막힌다. 고른 가구에만 바닥 선과 "열림 막힘" 표시로 보여 주고, `conflicts`와 경고 색에는 넣지 않는다. 책상 서랍 앞의 의자처럼 일부러 둔 배치가 흔해서다.

통로 보기는 `walk(proj)`(`{ none, area, doors, starts }`): 둘레 벽의 문 가운데에서 300mm 들어간 칸부터 사람 폭 600mm로 걸어서 닿지 않는 바닥. 50mm 격자에서 방 밖·격자 밖, 기둥·안쪽 벽(`fixed`, 문 자리는 뚫림), 머리 높이 1800mm 아래에 걸친 가구 부품의 바닥 그림자(러그 제외)를 막힌 칸으로 보고, 사람은 정사각형(중심에서 5칸)으로 부풀려 번진다(flood fill). 너비 600mm 이상, 높이 1800mm 이상인 문만 통로로 쓰며, 창과 작은 문은 막힌 벽으로 처리한다. 안쪽 벽의 문은 시작점이 아니라 지나가는 자리이고, 둘레 벽에 문이 없으면 칠하지 않는다. 화면은 #hud의 [통로 보기](`ui.walk`, 저장 안 함)를 켰을 때만 계산하고(방 객체가 바뀔 때만, 끄는 동안은 안 함) `conflicts`·경고 개수에는 넣지 않는다(열림 공간과 같은 이유).

### 화면 흐름 (app.js)
- 모든 변경은 `commit(fn)`: 되돌리기용으로 `proj`를 JSON 스냅숏 → `fn`이 `proj`를 직접 고침 → `refresh()` = `sanitize` → 장면 `rebuild()` → `renderPanel()` → `save()`로 보류본 기록과 주 저장본 반영을 예약한다. 방을 바꾸거나 집 모드를 드나들면 되돌리기 기록은 비워진다.
- 집 모드는 집·층 목록을 복제하고 방 목록·각 방 객체·openings 배열을 얕게 복사한다. 현재 집과 방, 선택한 방(ui.roomId), 없앤 벽도 기록한다. 집·층 선택을 바꾸면 기록은 비운다. 위치는 home 객체를 교체하고 연결문은 openings에 추가한다. 모양 편집·분할·병합은 `reshapeRoom`·`splitRoom`·`mergeRooms`에서 집 좌표를 유지한 새 방을 만들어 sanitize한다. `draft.projects`로 미리 보고 적용할 때만 한 번에 방 목록을 교체한다.
- 오류 안내는 `index.html` 머리의 인라인 일반 스크립트다(app.js가 못 열려도 떠야 해서 모듈보다 먼저, 예전 문법으로). 확장·다른 출처 오류는 거른다. app.js는 `window.fmBar(msg, head, keep)`로 같은 막대를 쓴다.
- 아티팩트: `scripts/artifact.mjs`가 원본을 `dist/artifact`로 복사하며 `<html data-artifact="공개 주소">`, 문서 안 아이콘(`#i-이름`), `data-theme` 테마 규칙을 바꾸고 검색용 설명(`claude:search`, 600자 안)과 썸네일(`thumb.png`) 링크를 넣는다. 바꿀 자리를 못 찾으면 멈춘다. app.js는 이 속성(`site`)이 있고 `file://`이 아니면(`boxed`) `download()`를 `claude.use('downloads')`(`saver`)로 넘기고(`.dae`·`.glb`·`.dxf`는 허용 확장자가 아니라 `M.zip`에 담는다), 인쇄·웹 공유를 감추고, 공유 링크를 공개 주소로 만든다. 새 파일(`src/`, `vendor/`)을 더하면 스크립트의 복사 목록에도 넣는다.
- 한 파일: `scripts/single.mjs`가 `artifact.mjs`를 먼저 돌린 뒤 그 사본을 `dist/FunModel.html`로 합친다. 아티팩트 CSP가 `data:`·`blob:` 모듈을 막아 모듈마다 인라인 `<script type="module">`로 넣고 줄 머리의 정적 import·export만 `$m[이름]`으로 바꾼다(동적 import·default export는 못 바꾼다). 새 모듈은 `MODULES`에 의존 순서대로 넣는다. 못 바꾼 import·없는 이름·남은 상대 주소가 있으면 멈춘다. `file://`로 열면 `boxed`가 거짓이라 막힌 기능을 웹처럼 쓰고, `site`(공유 링크 주소)는 그대로다.
- `alert`·`prompt`·`confirm`은 아티팩트에서 막히므로 쓰지 않는다. 묻는 것은 `ask(title, hint, ok, value)`(Promise, `#menu` 대화상자), 알림은 `toast`다.
- 이벤트 연결은 속성으로 한다. `data-a="이름"` 클릭 → `ACT[이름](dataset)`. 입력 `data-f="범위.키"` 변경 → `apply` → `SET[범위](k, v, raw)`. `ui.` 범위는 화면 상태만 바꾸고 commit하지 않는다.
- 패널은 매번 HTML 문자열을 `innerHTML`로 새로 그린다. 사용자 문자열은 반드시 `esc()`를 거친다.
- 가구 검색(`ui.q`, 입력 `.q`)은 예외로 다시 그리지 않는다. `#pbody`의 `input` 이벤트에서 `[data-n]`(소문자 이름)의 `hidden`만 바꾸고(`filterQ`), 비게 된 `.grp`(분류 묶음)도 숨긴다. `renderPanel`도 그린 뒤 `filterQ`를 부른다. 분류는 `ui.cat`(기본 '전체', 칩은 `tabs(..., 'chips')`).
- 헤더: 방 이름 버튼(`rooms`: 방 목록·새 방·복제·삭제)과 `내보내기`(`exports`: 내보내기·백업). 둘 다 `<dialog id="menu">` 하나에 내용만 바꿔 띄운다. 방 삭제는 확인 없이 지우고 `toast(msg, undo)`의 [되돌리기](8초)로 되살린다.
- 모드 `ui.mode`: `part`(부품) / `design`(가구) / `room`(방) / `house`(집, 평면에서 방 단위로 끌기). 헤더의 이름은 그 단계에서 만드는 것이다.
- 부품 단계는 가구 단계의 설계 화면(`designPanel`·`buildDesign`)을 그대로 쓴다. `curDef()`가 가구 대신 `store.kits`의 `ui.kitId`를 돌려주고(`isPart`, 둘을 묶어 `isDesign`), 탭은 [판재 | 재단 목록]이다. 이때 `snapshot`·`travel`은 방 대신 `store.kits`를 되돌리고 `refresh`가 `kitList`로 범위를 맞춘다. 부품 단계를 드나들면 되돌리기 기록을 비운다. 마지막 판재는 지우지 못한다(`kitList`가 빈 부품을 버린다). [가구에 넣기](`toDef` → `putKit`)는 넣을 가구를 고르게 한다. 보기 `ui.view`: `3d` / `plan`(정사영, 회전 잠금). 장면은 변경 때마다 통째로 다시 만들고, 그리기는 `invalidate()`로 필요할 때만 한다.
- 공유 링크로 열면 보기 상태(`viewing`, 모듈 최상위 await로 풀고 시작)다. 받은 방이 `proj`지만 store에는 넣지 않는다: `setProj`는 store를 건드리지 않고 `flush`·`commit`·되돌리기·끌기·고르기·키보드가 막힌다. `body.viewing`이 패널과 헤더의 `.edit` 버튼을 숨기고 `#shared` 막대를 보인다. [내 방으로 복사]는 파일에서 방을 불러올 때와 같은 `addProject`를 쓴다.
- 평면도는 `planSVG`(치수 포함) 하나를 PNG(이미지로 읽어 캔버스에)와 인쇄(`#print`에 넣고 `window.print()`)가 같이 쓴다.
- 선택 `ui.sel = { type: 'item' | 'open' | 'block' | 'part' | 'wall', id }`. 안쪽 벽(`wall`, '벽·문·기둥' 탭의 [＋ 안쪽 벽]·목록, 입력은 `wall.*`), 기둥과 방 조각(`part`, '방' 탭 목록에서 고름. `selPiece`는 조각이 둘 이상일 때만, 입력은 `piece.*`)은 끌지 않고 패널의 치수 입력으로만 옮긴다. 조각을 지워 하나가 남으면 `ACT.del`이 그 치수를 `room.w`·`room.d`에 넣는다. 문·창문의 벽 선택 값은 `segs(room, walls)` 순번이고, 안쪽 벽의 면은 `안쪽 벽 1 · 오른쪽으로`처럼 열리는 쪽으로 부른다. 안쪽 벽은 3D에서 늘 보이고(wall 없음) 고르면 조각마다 테두리.
- 밑그림 점 찍기 `ui.pick = { kind: 'scale' | 'origin', pts }`: 평면 보기로 바꾸고 #hud에 안내와 [취소]. 그동안 캔버스 탭은 바닥(y = 0) 교점만 받고 가구를 고르거나 끌지 않는다. Esc·취소(`desel`)·모드·방 전환(`go`)·bg가 없어지면(`refresh`) 끝난다. 밑그림 텍스처는 `src` 하나만 캐시하고(`bgTex`) 그림이 바뀔 때 dispose한다.
- 터치는 "이미 고른 가구만 끌린다", 마우스는 바로 끈다(화면 돌리기와 구분). 설계 화면의 부품은 TransformControls로 옮기거나 돌린다.
- 설계 화면의 선택은 `ui.partIds`(여러 개)다. 화면에서 누르면 `pickParts`가 묶음(`g`)을 통째로 고르고, Shift·Ctrl·⌘ 클릭이나 #hud의 [여러 개 선택](`ui.multi`)이면 더하거나 뺀다. 패널 목록(`ACT.pickPart`)은 묶음이어도 그 부품 하나만 고른다. `pickedParts()`는 치수로 만든 가구에서도 고른 것(묶음 저장용), `selParts()`는 직접 만든 가구에서 고칠 수 있는 것, `selPart()`는 하나만 골랐을 때(치수 입력)다. 여럿이면 고른 메시를 `pivot`(감싸는 상자 가운데) 아래에 두고 손잡이를 `pivot`에 단다. 이동은 모두 같은 mm만큼, 회전은 `pivot` 기준으로 부품마다 자리와 각도를 다시 읽는다. 긴 부품 목록(`.list.scroll`)은 목록 안에서 스크롤하고 `renderPanel`이 위치를 지킨다.
- 헤더의 모드 순서는 작업 순서다: 부품(`part`) → 가구(`design`) → 방(`room`) → 집(`house`). 앞 단계에서 만든 것을 다음 단계의 카드 선반에서 꺼내 쓴다. 선반은 `<h3>내 ○○</h3>` 옆의 [＋ 새 ○○]와 `.cards`로 이루어진다: 가구 단계 '부품' 탭의 내 부품(`useKit`, 최근 것이 앞), 방 단계 '가구' 탭의 내 가구(`add`, 방금 고치던 `ui.defId`가 앞), 집의 내 방(`houseAdd`, 방금 고치던 `proj`가 앞, 다른 집·층의 방은 복사해서 놓는다). 카드의 연필은 그것을 만든 단계로 간다(부품 → 부품, 가구 → 가구, 방 → 방). 방 카드의 그림은 `roomThumb`(방 모양과 가구 자리)다. 다음 단계로 바로 놓는 버튼은 부품의 [가구에 넣기], 가구의 [방에 놓기], 방 단계 '방' 탭의 [집에 놓기](`ACT.toHouse`)다.
- 설계 패널의 탭은 직접 만든 가구가 [부품 | 재단 목록], 치수로 만든 가구가 [부품 | 치수 | 재단 목록]이다. `ui.dtab`의 `edit`는 그 가구를 고치는 탭(부품 또는 치수), `kits`는 치수로 만든 가구의 부품 탭이다. 가구 목록 화면은 따로 없다: 가구는 가구 단계의 선택 상자에서 고르고, 가구만 든 파일은 [내보내기]의 [가구만 저장]과 새 가구 화면의 [가구 파일 불러오기]로 다룬다. 패널의 안내문은 한두 문장만 두고 자세한 설명은 [사용 방법](`ACT.help`)에 모은다.

## 관례
- 주석·UI 문구·테스트 이름은 한국어. 코드는 촘촘한 한 줄 스타일이다. 주변 코드에 맞춘다.
- `vendor/`는 three.js 0.187.0 사본(WebGL 모듈·코어 + OrbitControls, TransformControls)이다. 공식 npm 배포의 두 빌드 파일을 esbuild 0.28.2(`--minify --format=esm --legal-comments=inline --supported:template-literal=false`)로 압축했고, WebGL 모듈의 상대 코어 참조만 `./three.core.min.js`로 바꿨다. 다른 three 기능을 쓰려면 같은 버전의 파일을 여기에 더해야 한다.
