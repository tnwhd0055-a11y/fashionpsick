// SIK 사이트 빌드 — 커밋 전에 한 번 돌린다 (pre-commit 훅이 자동으로 돌림)
//   node tools/build.mjs
// 하는 일
//  1) .jsx 화면들을 미리 컴파일해 app.js 하나로 (브라우저에서 Babel 655KB 를 받아 컴파일하던 걸 없앤다)
//  2) React 운영용 빌드를 vendor/ 에 복사 (unpkg 개발용 빌드 대신)
//  3) 검색엔진용 정적 페이지: / · /products/<id>/ · /shop/<분류>/ · /about/
//     각 페이지에 고유 제목·설명·canonical·OG·구조화 데이터(JSON-LD)와 본문을 미리 넣어둔다.
//     사람이 열면 같은 앱이 떠서 그 화면을 그대로 보여준다.
//  4) sitemap.xml · robots.txt
// 상품 정보의 원본은 data.js 하나다. 상품을 고치면 이 스크립트만 다시 돌리면 된다.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'tools', 'package.json'));
const Babel = require('@babel/standalone');
const r = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); // PC·GitHub 줄바꿈 차이로 버전 번호가 달라지지 않게
const w = (p, s) => { fs.mkdirSync(path.dirname(path.join(ROOT, p)), { recursive: true }); fs.writeFileSync(path.join(ROOT, p), s); };

// ── 1) JSX → app.js (브라우저 Babel 과 같은 설정: react + env) ──
const JSX = ['kit-shared.jsx', 'screen-home.jsx', 'screen-collection.jsx', 'screen-product.jsx', 'screen-about.jsx',
  'screen-intro.jsx', 'screen-shop.jsx', 'screen-legal.jsx', 'screen-community.jsx', 'app-shell.jsx'];
const parts = JSX.map((f) => {
  const out = Babel.transform(r(f), { presets: ['react', 'env'], sourceType: 'script', filename: f, compact: true, comments: false }).code;
  return `/* ${f} */\n${out}`;
});

// ── 1-1) 사진 사본: assets/ 원본은 그대로 두고, 화면 크기에 맞춘 webp 를 assets/w/ 에 만든다.
//  이름에 원본 내용의 지문이 들어가서, 사진을 바꾸면 이름도 바뀐다 → 브라우저가 오래 저장해도 안전.
const sharp = require('sharp');
const { createHash } = await import('node:crypto');
const sha = (b) => createHash('sha1').update(b).digest('hex');
const WIDTHS = [200, 400, 640, 900, 1300];
const IMGS = {};
{
  const dir = path.join(ROOT, 'assets', 'w'); fs.mkdirSync(dir, { recursive: true });
  const keep = new Set();
  const files = fs.readdirSync(path.join(ROOT, 'assets')).filter((f) => /\.(jpe?g|png)$/i.test(f) && !/^(logo|icon|product-shell)/.test(f)).sort();
  for (const f of files) {
    const buf = fs.readFileSync(path.join(ROOT, 'assets', f));
    const m = await sharp(buf).metadata();
    const base = `${f.replace(/\.\w+$/, '')}-${sha(buf).slice(0, 8)}`;
    const W = /^hero-desktop/.test(f) ? [...WIDTHS, 2200] : WIDTHS; // 화면을 꽉 채우는 사진만 더 크게
    const ws = [...new Set([...W.filter((x) => x < m.width), Math.min(m.width, W.at(-1))])];
    for (const x of ws) {
      const name = `${base}.${x}.webp`; keep.add(name);
      if (!fs.existsSync(path.join(dir, name))) await sharp(buf).resize({ width: x }).webp({ quality: 80 }).toFile(path.join(dir, name));
    }
    IMGS[`assets/${f}`] = [`assets/w/${base}`, ws, m.width, m.height];
  }
  for (const f of fs.readdirSync(dir)) if (!keep.has(f)) fs.unlinkSync(path.join(dir, f)); // 안 쓰는 사본 (원본에서 언제든 다시 만들어짐)
}
// 화면(app.js)과 정적 페이지가 같은 함수를 쓴다 — 같은 파일을 고르게 해서 두 번 받지 않도록
const PIC_JS = `window.SIK_IMGS=${JSON.stringify(IMGS)};
window.SIK_SIZES={tile:"(max-width:820px) 48vw, 400px",main:"(max-width:760px) calc(100vw - 96px), 600px",full:"(max-width:760px) 100vw, 760px"};
window.SIK_PIC=function(src,size){var m=window.SIK_IMGS[src];if(!m)return{src:src};return{sizes:window.SIK_SIZES[size]||size,srcSet:m[1].map(function(w){return m[0]+"."+w+".webp "+w+"w"}).join(", "),src:src,width:m[2],height:m[3]}};
window.SIK_BG=function(src,w){var m=window.SIK_IMGS[src];if(!m)return src;var p=m[1].filter(function(x){return x>=w})[0]||m[1][m[1].length-1];return m[0]+"."+p+".webp"};
`;
const pw = {}; vm.runInNewContext(PIC_JS, { window: pw });

const app = '/* 자동 생성 파일 — 직접 고치지 말고 .jsx 를 고친 뒤 node tools/build.mjs */\n' + PIC_JS + parts.join('\n');
w('app.js', app);

// ── 2) React 운영용 ──
for (const [from, to] of [['react/umd/react.production.min.js', 'vendor/react.production.min.js'], ['react-dom/umd/react-dom.production.min.js', 'vendor/react-dom.production.min.js']]) {
  w(to, r(path.join('tools', 'node_modules', from)));
}

const VER = sha(app + ['data.js', 'shop.js', 'shop-config.js', '_ds_bundle.js', 'vendor/react.production.min.js', 'vendor/react-dom.production.min.js'].map(r).join('')).slice(0, 8);

// 디자인 CSS 를 페이지 안에 넣는다 (styles.css → tokens 8개 → 구글 글꼴 순서로 차례차례 받느라 첫 화면이 늦었다). 원본은 그대로 tokens/*.css
const CSS = [...r('styles.css').matchAll(/@import "\.\/(tokens\/[^"]+)"/g)].map((m) => r(m[1])).join('\n')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/@import url\([^)]*\);/g, '').replace(/@font-face\s*\{[^}]*Pretendard[^}]*\}/g, '').replace(/\s*\n\s*/g, '\n').trim();

// ── 3) data.js 읽기 (브라우저 흉내) ──
const win = {};
vm.runInNewContext(r('data.js'), { window: win, location: { hostname: 'sikseoul.com' } });
const P = win.SIK_DATA.products, SEO = win.SIK_SEO, BIZ = win.SIK_BIZ, SITE = win.SIK_SITE, URL = win.SIK_URL;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const abs = (p) => SITE + (p.startsWith('/') ? p : '/' + p);
const won = (n) => n.toLocaleString('ko-KR') + '원';
const clip = (s, n = 155) => (s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s);

// 이미지 크기 (width/height 를 적어두면 화면이 덜 밀린다)
const dims = {};
async function dim(src) {
  if (!(src in dims)) {
    try { const m = await sharp(path.join(ROOT, src)).metadata(); dims[src] = ` width="${m.width}" height="${m.height}"`; } catch { dims[src] = ''; }
  }
  return dims[src];
}
const srcset = (src, size) => { const p = pw.SIK_PIC(src, size); return p.srcSet ? ` sizes="${esc(p.sizes)}" srcset="${esc(p.srcSet)}"` : ''; };
const img = async (src, alt, lazy = true, size = 'tile') => `<img${srcset(src, size)} src="${esc(src)}" alt="${esc(alt)}"${await dim(src)}${lazy ? ' loading="lazy"' : ' fetchpriority="high"'} />`;

const ORG = {
  '@type': 'Organization', '@id': SITE + '/#org', name: 'SIK', alternateName: ['식', 'sikseoul', BIZ.company], url: SITE + '/',
  logo: abs(win.SIK_LOGO.lockupLight || win.SIK_LOGO.light),
  sameAs: [win.SIK_INSTAGRAM, win.SIK_SMARTSTORE.replace('://m.', '://'), win.SIK_KAKAO_CHAT.replace(/\/chat$/, '')],
  contactPoint: { '@type': 'ContactPoint', telephone: '+82-' + BIZ.tel.replace(/^0/, ''), contactType: 'customer service', areaServed: 'KR', availableLanguage: 'Korean' },
};
const ld = (obj) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...obj }).replace(/</g, '\\u003c')}</script>`;

function head({ title, desc, url, image, type = 'website', extra = '', noindex = false }) {
  return [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(clip(desc))}" />`,
    `<link rel="canonical" href="${esc(abs(url))}" />`,
    noindex ? '<meta name="robots" content="noindex, follow" />' : '',
    `<meta property="og:type" content="${type}" />`,
    `<meta property="og:site_name" content="SIK" />`,
    `<meta property="og:locale" content="ko_KR" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(clip(desc, 110))}" />`,
    `<meta property="og:url" content="${esc(abs(url))}" />`,
    `<meta property="og:image" content="${esc(abs(image))}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<link rel="icon" href="/${esc(win.SIK_LOGO.light)}" />`,
    extra,
  ].filter(Boolean).join('\n');
}

const NAV = win.SIK_NAV;
const navHtml = () => `<nav class="pre-nav" aria-label="메뉴"><a href="/"><img src="${esc(win.SIK_LOGO.light)}" alt="SIK" width="66" height="22" /></a>${
  NAV.map((n) => `<a href="${URL({ screen: 'collection', category: n.key })}">${esc(n.label)}</a>`).join('')}<a href="/about/">ABOUT</a></nav>`;
const footHtml = () => `<footer class="pre-foot"><p>상호 ${esc(BIZ.company)} · 대표 ${esc(BIZ.owner)} · 사업자등록번호 ${esc(BIZ.bizNo)}<br />${esc(BIZ.address)} · 고객센터 ${esc(BIZ.tel)}</p>
<p><a href="${esc(win.SIK_INSTAGRAM)}">Instagram @fashionpsick</a> · <a href="${esc(win.SIK_KAKAO_CHAT)}">카카오톡 문의</a> · <a href="/#terms">이용약관</a> · <a href="/#privacy">개인정보처리방침</a></p></footer>`;
const card = async (p, i, all, eager = 0) => `<li><a href="${URL({ screen: 'product', productId: p.id })}">${await img(p.image, p.name, i >= eager)}<strong>${esc(p.name)}</strong><br /><span class="pre-price">${won(p.price)}${p.compareAt ? `<s>${won(p.compareAt)}</s>` : ''}</span>${p.soldOut ? ' · 일시 품절' : ''}</a></li>`;

const TPL = r('tools/page.html');
const pages = []; // sitemap
function page(file, url, h, body, { index = true, after = '' } = {}) {
  w(file, TPL.replace('{{CSS}}', () => CSS).replace('{{AFTER}}', () => after).replace('{{HEAD}}', h).replace('{{BODY}}', `<div class="pre">${navHtml()}${body}${footHtml()}</div>`).replaceAll('{{VER}}', VER));
  if (index) pages.push(url);
}

// 홈
{
  const heroA = P.find((p) => p.id === 'blackpoint-necklace') || P[0];
  // 인트로 사진: 자바스크립트가 뜨기 전에 먼저 보여준다 (screen-intro.jsx 가 뜨면 이어받고 지워진다)
  const mob = pw.SIK_BG('assets/hero-mobile.jpg', 1300), desk = pw.SIK_BG('assets/hero-desktop-alt.jpg', 9999);
  const after = `<div id="pre-intro" aria-hidden="true"></div>`;
  const body = `<main><h1>${esc(SEO.home.h1)}</h1><p>${esc(SEO.home.desc)}</p>
<h2>NEW IN</h2><ul class="pre-grid">${(await Promise.all(P.map((p, i, a) => card(p, i, a)))).join('')}</ul></main>`;
  const extra = [
    `<link rel="preload" as="image" href="${mob}" media="(max-width: 700px)" fetchpriority="high" />`,
    `<link rel="preload" as="image" href="${desk}" media="(min-width: 700.02px)" fetchpriority="high" />`,
    `<style>:root{--intro-mobile:url("/${mob}");--intro-desktop:url("/${desk}")}
#pre-intro{display:none}
html.sik-pre-intro{overflow:hidden}html.sik-pre-intro .pre{display:none}
html.sik-pre-intro #pre-intro{display:block;position:fixed;inset:0;z-index:9001;pointer-events:none;overflow:hidden;background:#111}
#pre-intro::before{content:"";position:absolute;inset:0;background:var(--intro-desktop) center/cover no-repeat;transform:scale(1.06)}
@media (max-width:700px){#pre-intro::before{background-image:var(--intro-mobile)}}
#pre-intro::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(17,17,17,.34) 0%,rgba(17,17,17,0) 22%,rgba(17,17,17,0) 62%,rgba(17,17,17,.46) 100%)}</style>`,
    `<script>(function(){var h=document.documentElement;window.SIK_PRE_INTRO_OFF=function(){h.classList.remove("sik-pre-intro")};try{if(!location.hash&&!/[?&](nointro=1|pay=return)/.test(location.search)&&!sessionStorage.getItem("sik:intro-seen")){h.classList.add("sik-pre-intro");setTimeout(window.SIK_PRE_INTRO_OFF,15000)}}catch(e){}})()</script>`,
    ld({ '@graph': [ORG, { '@type': 'WebSite', '@id': SITE + '/#site', url: SITE + '/', name: 'SIK', inLanguage: 'ko-KR', publisher: { '@id': SITE + '/#org' } }] }),
  ].join('\n');
  page('index.html', '/', head({ title: SEO.home.title, desc: SEO.home.desc, url: '/', image: heroA.image, extra }), body, { after });
}

// 상품
for (const p of P) {
  const url = URL({ screen: 'product', productId: p.id });
  const s = SEO.product(p);
  const gallery = p.gallery || (p.colors ? p.colors.flatMap((c) => c.gallery) : [p.image]);
  const crumbs = [['홈', '/'], [SEO.cat(p.cat === 'Tops' ? 'Tops' : p.id === 'western-belt' ? 'Belt' : 'Accessories').h1, URL({ screen: 'collection', category: p.cat === 'Tops' ? 'Tops' : p.id === 'western-belt' ? 'Belt' : 'Accessories' })], [p.name, url]];
  const specRows = (p.spec || []).filter(([k]) => k !== '제조국').map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('');
  const related = P.filter((x) => x.id !== p.id && x.cat === p.cat).concat(P.filter((x) => x.id !== p.id && x.cat !== p.cat)).slice(0, 4);
  const body = `<main>
<p><a href="/">홈</a> › <a href="${crumbs[1][1]}">${esc(crumbs[1][0])}</a></p>
<div class="pre-hero">${await img(gallery[0], p.name, false, 'main')}</div>
<h1>${esc(p.name)}</h1>
<p>${esc(p.subtitle || '')}</p>
<p class="pre-price"><strong>${won(p.price)}</strong>${p.compareAt ? `<s>${won(p.compareAt)}</s>` : ''}${p.soldOut ? ' · 일시 품절' : ''}</p>
${p.blurb ? `<p>${esc(p.blurb)}</p>` : ''}
${specRows ? `<h2>상품 정보</h2><table>${specRows}</table>` : ''}
<h2>다른 상품</h2><ul class="pre-grid">${(await Promise.all(related.map((p, i, a) => card(p, i, a)))).join('')}</ul>
</main>`;
  const product = {
    '@type': 'Product', '@id': abs(url) + '#product', name: p.name, description: s.desc, sku: p.id,
    image: gallery.slice(0, 5).map(abs), brand: { '@type': 'Brand', name: 'SIK' },
    ...(p.swatches && p.swatches.length ? { color: p.swatches.map((x) => x.label).join(' / ') } : {}),
    offers: {
      '@type': 'Offer', url: abs(url), priceCurrency: 'KRW', price: p.price, itemCondition: 'https://schema.org/NewCondition',
      availability: p.soldOut ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock', seller: { '@id': SITE + '/#org' },
    },
  };
  const bc = { '@type': 'BreadcrumbList', itemListElement: crumbs.map(([name, u], i) => ({ '@type': 'ListItem', position: i + 1, name, item: abs(u) })) };
  const extra = `<link rel="preload" as="image" href="${esc(gallery[0])}"${srcset(gallery[0], 'main').replace(' sizes=', ' imagesizes=').replace(' srcset=', ' imagesrcset=')} fetchpriority="high" />\n` + ld({ '@graph': [product, bc, ORG] });
  page(url.slice(1) + 'index.html', url, head({ title: s.title, desc: s.desc, url, image: p.image, type: 'product', extra }), body);
}

// 분류
for (const n of NAV) {
  const list = win.SIK_FILTER(n.key);
  const url = URL({ screen: 'collection', category: n.key });
  const s = SEO.cat(n.key);
  const body = `<main><p><a href="/">홈</a></p><h1>${esc(s.h1)}</h1>${list.length ? `<ul class="pre-grid">${(await Promise.all(list.map((p, i, a) => card(p, i, a, 4)))).join('')}</ul>` : '<p>준비 중입니다.</p>'}</main>`;
  const items = { '@type': 'ItemList', itemListElement: list.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: abs(URL({ screen: 'product', productId: p.id })), name: p.name })) };
  page(url.slice(1) + 'index.html', url, head({ title: s.title, desc: s.desc, url, image: (list[0] || P[0]).image, noindex: !list.length, extra: list.length ? ld(items) : '' }), body, { index: !!list.length });
}

// 소개
{
  const body = `<main><h1>SIK 브랜드 소개</h1><p>${esc(SEO.about.desc)}</p><p>피식푸드에서 시작된 SIK은 짐웨어와 데일리룩의 경계를 지웁니다. 과한 장식 없이, 절제된 디자인으로 매일 착용할 수 있는 가벼움을 만듭니다.</p></main>`;
  page('about/index.html', '/about/', head({ title: SEO.about.title, desc: SEO.about.desc, url: '/about/', image: win.SIK_PRODUCT_IMG, extra: ld(ORG) }), body);
}

// ── 4) sitemap · robots ──
const today = new Date().toISOString().slice(0, 10);
w('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${
  pages.map((u) => `  <url><loc>${abs(u)}</loc></url>`).join('\n')}\n</urlset>\n`);
w('robots.txt', `User-agent: *\nAllow: /\nContent-Signal: search=yes, ai-input=yes, ai-train=no\n\nSitemap: ${SITE}/sitemap.xml\n`);

// ── 5) 저장 기간 (Cloudflare _headers) — 이름이나 ?v= 가 바뀌는 파일만 오래 저장한다
w('_headers', ['/assets/w/*', '/app.js', '/data.js', '/shop.js', '/shop-config.js', '/_ds_bundle.js', '/vendor/*']
  .map((p) => `${p}\n  Cache-Control: public, max-age=${p === '/assets/w/*' ? '31536000, immutable' : '2592000'}`).join('\n') + '\n');

console.log(`app.js ${(app.length / 1024).toFixed(0)}KB · 페이지 ${pages.length}개 + noindex ${NAV.length + P.length + 2 - pages.length}개 · v=${VER}`);
