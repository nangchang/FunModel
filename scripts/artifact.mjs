// 아티팩트(claude.ai에 올리는 페이지)용 사본을 dist/artifact에 만든다: npm run build:artifact
// 원본은 그대로 두고, 격리된 화면에서 달라져야 하는 것만 바꾼다. 바꿀 자리를 못 찾으면 멈춘다(원본이 바뀌었는데 조용히 빠지지 않게)
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SITE = 'https://nangchang.github.io/FunModel/'; // 공유 링크를 열 공개 주소. 아티팩트 주소는 #room=을 넘겨주지 않는다
const root = fileURLToPath(new URL('..', import.meta.url)), out = root + 'dist/artifact/';
const read = f => readFileSync(root + f, 'utf8');
const swap = (s, from, to) => { const r = s.replace(from, to); if (r === s) throw new Error('바꿀 자리를 찾지 못했습니다: ' + from); return r; };
const icons = s => swap(s, /href="icons\.svg#/g, 'href="#i-'); // 아이콘은 문서 안에 넣는다. id가 화면 요소(#fit 등)와 겹치지 않게 i-를 붙인다

let html = icons(read('index.html'));
html = swap(html, '<html lang="ko">', `<html lang="ko" data-artifact="${SITE}">`);
html = swap(html, '</title>', `</title>
<meta name="claude:search" content="방 치수대로 가구를 놓아 보는 3D 방 꾸미기·가구 설계 도구. 방과 집의 평면을 만들고, 가구를 mm 단위로 설계해 배치하며, 겹침과 통로를 확인하고, 재단 목록과 평면도를 저장한다. 3D room planner, floor plan and furniture design tool.">`);
html = swap(html, /<link rel="(?:manifest|icon|apple-touch-icon)"[^>]*>\n/g, '');
html = swap(html, '<body>', '<body>\n' + swap(swap(read('icons.svg'), '<svg ', '<svg hidden '), / id="/g, ' id="i-').trim());

// 보는 사람이 고른 테마(<html data-theme>)가 시스템 설정보다 먼저다
let css = read('style.css');
const dark = css.match(/@media \(prefers-color-scheme: dark\) \{\n  :root \{([^}]+)\}\n\}/);
if (!dark) throw new Error('style.css의 어두운 테마를 찾지 못했습니다');
css = css.replace(dark[0], () => `@media (prefers-color-scheme: dark) {\n  :root:not([data-theme=light]) {${dark[1]}}\n}\n:root[data-theme=dark] {${dark[1]} color-scheme: dark; }\n:root[data-theme=light] { color-scheme: light; }`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out + 'src', { recursive: true });
writeFileSync(out + 'index.html', html);
writeFileSync(out + 'style.css', css);
writeFileSync(out + 'src/app.js', icons(read('src/app.js')));
for (const f of ['src/model.js', 'src/catalog.js', 'logo.svg', 'vendor/three.module.min.js', 'vendor/three.core.min.js', 'vendor/controls/OrbitControls.js', 'vendor/controls/TransformControls.js']) cpSync(root + f, out + f);
cpSync(root + 'vendor/LICENSE', out + 'vendor/LICENSE.txt');
console.log('dist/artifact에 만들었습니다');
