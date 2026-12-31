// 아티팩트용 사본(scripts/artifact.mjs)을 HTML 파일 하나로 합친다: npm run build:single → dist/FunModel.html(썸네일만 따로다: dist/artifact/thumb.png)
// 아티팩트의 CSP가 data:·blob: 모듈을 막아서, 모듈마다 인라인 <script type="module">로 넣고 import·export만 공용 객체($m)로 바꾼다. 나머지 코드는 그대로다
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import './artifact.mjs';

const root = fileURLToPath(new URL('../dist/', import.meta.url)), read = f => readFileSync(root + 'artifact/' + f, 'utf8');
const fail = msg => { throw new Error(msg); };
const swap = (s, from, to) => (s.includes(from) ? s.replace(from, () => to) : fail('바꿀 자리를 찾지 못했습니다: ' + from)); // 함수로 넘겨야 코드 속 $&가 치환 문법으로 읽히지 않는다

const MODULES = { // import에 적힌 이름 → 파일. 쓰이는 것이 먼저다(인라인 모듈은 적힌 순서대로 실행된다)
  './three.core.min.js': 'vendor/three.core.min.js', three: 'vendor/three.module.min.js',
  'three/addons/controls/OrbitControls.js': 'vendor/controls/OrbitControls.js', 'three/addons/controls/TransformControls.js': 'vendor/controls/TransformControls.js',
  './model.js': 'src/model.js', './catalog.js': 'src/catalog.js', './app.js': 'src/app.js',
};
const done = {}; // 이름 → 내보낸 이름들
const pairs = list => list.split(',').map(s => s.trim()).filter(Boolean).map(s => s.split(/\s+as\s+/)).map(([a, b = a]) => [a, b]);
async function inline(spec, file) {
  const out = []; // [내보내는 이름, 값]
  const from = (names, src) => { // names: 가져오는 이름들
    if (!done[src]) fail(`${file}: 목록에 없거나 순서가 늦은 모듈입니다: ${src}`);
    for (const n of names) if (!done[src].includes(n)) fail(`${file}: ${src}에 ${n}이(가) 없습니다`);
    return `$m[${JSON.stringify(src)}]`;
  };
  let code = read(file)
    .replace(/(?<=^|[;}]|\*\/)import\s*\*\s*as\s+(\w+)\s*from\s*["']([^"']+)["'];?/gm, (_, name, src) => `const ${name} = ${from([], src)};`)
    .replace(/(?<=^|[;}]|\*\/)import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["'];?/gm, (_, list, src) => { const ps = pairs(list); return `const { ${ps.map(([a, b]) => (a === b ? a : `${a}: ${b}`)).join(', ')} } = ${from(ps.map(p => p[0]), src)};`; })
    .replace(/(?<=^|[;}]|\*\/)export\s*\{([^}]*)\}\s*(?:from\s*["']([^"']+)["'])?;?/gm, (_, list, src) => { const ps = pairs(list), m = src && from(ps.map(p => p[0]), src); for (const [a, b] of ps) out.push([b, m ? `${m}.${a}` : a]); return ''; });
  if (/^export /m.test(code)) { // 선언에 붙은 export(src/). 이름은 실제로 불러서 얻는다: 한 줄에 여러 개를 선언해도 빠지지 않게
    code = code.replace(/^export (?=const |let |class |function|async )/gm, '');
    for (const n of Object.keys(await import(new URL('../dist/artifact/' + file, import.meta.url)))) out.push([n, n]);
  }
  done[spec] = out.map(p => p[0]);
  if (out.length) code += `\n$m[${JSON.stringify(spec)}] = { ${out.map(([n, v]) => (n === v ? n : `${n}: ${v}`)).join(', ')} };`;
  try { new Script(`(async () => {${code}\n})`); } catch (e) { fail(`${file}: ${e.message}`); } // 바꾸지 못한 import·export가 남으면 여기서 문법 오류로 멈춘다
  if (/<\/script|<!--/i.test(code)) fail(file + ': HTML 안에 넣을 수 없는 문자열이 있습니다');
  return `<script type="module">// ${file}\n${code}\n</script>`;
}

let html = read('index.html');
html = swap(html, '<link rel="stylesheet" href="style.css">', `<style>\n${read('style.css')}</style>`);
html = swap(html, 'src="logo.svg"', `src="data:image/svg+xml;base64,${Buffer.from(read('logo.svg')).toString('base64')}"`);
html = swap(html, html.match(/<script type="importmap">.*<\/script>\n/)?.[0] ?? 'importmap', `<!-- three.js\n${read('vendor/LICENSE.txt')}-->\n<script>var $m = {};</script>\n`);
const app = '<script type="module" src="src/app.js"></script>', rest = swap(swap(html, app, ''), '<link rel="artifact-thumbnail" href="thumb.png">', '').match(/\s(?:src|href)="(?!#|data:|https:)[^"]*"/);
if (rest) fail('파일 밖을 가리키는 주소가 남았습니다:' + rest[0]);
const scripts = [];
for (const [spec, file] of Object.entries(MODULES)) scripts.push(await inline(spec, file));
html = swap(html, app, scripts.join('\n'));
writeFileSync(root + 'FunModel.html', html);
console.log(`dist/FunModel.html에 합쳤습니다(${(Buffer.byteLength(html) / 1e6).toFixed(1)} MB)`);
