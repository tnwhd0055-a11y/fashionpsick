// SIK 속도 측정 — 사이트를 고친 뒤 느려지지 않았는지 재는 자. 최적화할 때 이 파일은 고치지 않는다.
//   node tools/speed.mjs [주소] [횟수]     예: node tools/speed.mjs https://sikseoul.com 3
// 휴대폰(390x844, 3배 화면) · 느린 4G(1.6Mbps, 지연 150ms) · CPU 4배 느리게, 캐시 없는 첫 방문. 가운데 값을 쓴다.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const BASE = (process.argv[2] || 'https://sikseoul.com').replace(/\/$/, ''), N = +(process.argv[3] || 3);
const PAGES = ['/', '/products/blackpoint-necklace/', '/shop/accessories/'];
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find((p) => fs.existsSync(p));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sikspeed-')), port = 9400 + (process.pid % 500);
const ch = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ver; for (let i = 0; i < 50 && !ver; i++) { try { ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch { await sleep(200); } }
const ws = new WebSocket(ver.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
let id = 0; const wait = new Map(), subs = new Set();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { const w = wait.get(d.id); wait.delete(d.id); d.error ? w[1](new Error(d.error.message)) : w[0](d.result); } else subs.forEach((f) => f(d)); };
const send = (method, params = {}, sessionId) => new Promise((a, b) => { wait.set(++id, [a, b]); ws.send(JSON.stringify({ id, method, params, sessionId })); });
// pic = 화면에 실제로 큰 사진(화면의 8% 이상)이 처음 보인 시각. LCP 는 화면을 꽉 채운 배경 사진을 세지 않아서 따로 잰다.
const OBS = `window.__m={cls:0,pic:0,url:''};new PerformanceObserver(l=>{for(const e of l.getEntries())if(!e.hadRecentInput)__m.cls+=e.value}).observe({type:'layout-shift',buffered:true});
performance.setResourceTimingBufferSize(1000);
const __t=setInterval(()=>{if(!document.body)return;for(const x of [.25,.5,.75])for(const y of [.3,.5,.7]){for(const el of document.elementsFromPoint(innerWidth*x,innerHeight*y)){const c=getComputedStyle(el);if(c.opacity==='0')continue;const u=el.tagName==='IMG'?(el.currentSrc||el.src):(c.backgroundImage.match(/url\\("([^"]+)"/)||[])[1];if(!u)continue;const r=el.getBoundingClientRect();if(r.width*r.height<innerWidth*innerHeight*.08)break;const e=performance.getEntriesByName(u)[0];if(el.tagName==='IMG'?el.complete&&el.naturalWidth:e&&e.responseEnd){__m.pic=performance.now();__m.url=u;clearInterval(__t);return}break}}},50);`;
async function run(url) {
  const { browserContextId } = await send('Target.createBrowserContext');
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId: s } = await send('Target.attachToTarget', { targetId, flatten: true });
  let bytes = 0, reqs = 0, last = Date.now(), open = 0; const big = new Map(), names = new Map();
  const f = (d) => { if (d.sessionId !== s) return; const p = d.params;
    if (d.method === 'Network.requestWillBeSent') { reqs++; open++; names.set(p.requestId, p.request.url); last = Date.now(); }
    if (d.method === 'Network.dataReceived') bytes += p.encodedDataLength;
    if (d.method === 'Network.loadingFinished') { open--; big.set(names.get(p.requestId), p.encodedDataLength); last = Date.now(); }
    if (d.method === 'Network.loadingFailed') { open--; last = Date.now(); } };
  subs.add(f);
  for (const [m, p] of [['Page.enable'], ['Network.enable'], ['Network.setCacheDisabled', { cacheDisabled: true }],
    ['Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true }], ['Emulation.setTouchEmulationEnabled', { enabled: true }],
    ['Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 }],
    ['Emulation.setCPUThrottlingRate', { rate: 4 }], ['Page.addScriptToEvaluateOnNewDocument', { source: OBS }]]) await send(m, p, s);
  await send('Page.navigate', { url }, s);
  const t0 = Date.now(); while (Date.now() - t0 < 20000 && (Date.now() - t0 < 3000 || open > 0 || Date.now() - last < 1000)) await sleep(200);
  const { result } = await send('Runtime.evaluate', { returnByValue: true, expression: `({...__m,fcp:performance.getEntriesByName('first-contentful-paint')[0]?.startTime||0})` }, s);
  subs.delete(f); await send('Target.disposeBrowserContext', { browserContextId });
  return { ...result.value, bytes, reqs, big: [...big].sort((a, b) => b[1] - a[1]).slice(0, 4) };
}
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const sec = (a, k) => (med(a.map((x) => x[k])) / 1000).toFixed(2);
const out = await Promise.all(PAGES.map(async (p) => {
  const r = []; for (let i = 0; i < N; i++) r.push(await run(BASE + p));
  return `${p}\n  첫 글자·그림 ${sec(r, 'fcp')}초 · 큰 사진 보임 ${sec(r, 'pic')}초 (${r.map((x) => (x.pic / 1000).toFixed(2)).join(', ')}) · 밀림 ${med(r.map((x) => x.cls)).toFixed(3)} · ${(med(r.map((x) => x.bytes)) / 1024).toFixed(0)}KB · 요청 ${med(r.map((x) => x.reqs))}개\n  사진: ${r[0].url.split('/').pop()}\n  큰 파일: ${r[0].big.map(([u, b]) => `${String(u).split('/').pop().slice(0, 50)} ${(b / 1024).toFixed(0)}KB`).join(' · ')}`;
}));
console.log(out.join('\n'));
ws.close(); ch.kill(); await sleep(500); try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
process.exit(0);
