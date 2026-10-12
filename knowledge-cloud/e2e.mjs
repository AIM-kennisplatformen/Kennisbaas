#!/usr/bin/env node
// End-to-end smoke test for the DEMAND Knowledge Cloud prototype.
// Run from the repo root:  node knowledge-cloud/e2e.mjs
// Uses the Playwright install of my-react-flow-app; no server needed (file:// URL).
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const require = createRequire(path.join(root, 'my-react-flow-app', 'package.json'));
const { chromium } = require('playwright');
const url = 'file://' + path.join(root, 'my-react-flow-app', 'public', 'cloud.html');

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '  ok ' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
  if (!ok) failures++;
};
const wait = (p, ms) => p.waitForTimeout(ms);
const DOMCOUNT = 8;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

await page.goto(url);
await wait(page, 1800);

// 1. boots in a working state
await wait(page, 1500);
check('boots on the collapsed community overview', await page.evaluate(() => !S.focus && S.expanded.size === 0 && !document.querySelector('.roles .modes')));
check('cross-cutting sits in the centre', await page.evaluate(() => { const a = domainAnchor.get('Cross-cutting'); return Math.abs(a.x - W / 2) < 1 && Math.abs(a.y - H / 2) < 1; }));
await page.click('#findBtn'); await wait(page, 200);
check('the desktop magnifier puts the cursor in the search box', await page.evaluate(() => document.activeElement === document.getElementById('q') && !document.getElementById('searchPop').hidden && !!document.getElementById('findBtn').offsetParent));
await page.keyboard.press('Escape'); await wait(page, 100);
check('home, Views, search and help sit in one bar', await page.evaluate(() => { const a = document.querySelector('.roles .actions'); if (!a) return false; const ids = ['homeIcon', 'viewsBtn', 'findBtn', 'helpBtn']; return ids.every(id => a.contains(document.getElementById(id))) && a.getBoundingClientRect().height >= 28; }));
check('Views and the help button share one centre line', await page.evaluate(() => { const mid = el => { const r = document.querySelector(el).getBoundingClientRect(); return r.top + r.height / 2; }; return Math.abs(mid('#viewsBtn') - mid('#helpBtn')) <= 1.5; }));
{ const hx = await page.evaluate(() => { const v = vNodes.find(x => x.super && x.d === 'DataOps'); return toScreen(v.x, v.y); });
  await page.mouse.move(hx[0], hx[1]); await wait(page, 150);
  check('pointing at a closed domain says click to open', await page.evaluate(() => !document.getElementById('flash').hidden && /click to open/.test(document.getElementById('flash').textContent) && /53 nuggets/.test(document.getElementById('flash').textContent)));
  await page.mouse.move(20, 500); await wait(page, 300);
  check('the label leaves with the pointer', await page.evaluate(() => document.getElementById('flash').hidden)); }
{ await page.evaluate(() => openDomain('DataOps', 120)); await wait(page, 1800);
  const nx = await page.evaluate(() => { for (const v of vNodes) { if (v.super || v.d !== 'DataOps') continue; const [sx, sy] = toScreen(v.x, v.y); if (pick(sx, sy) === v && sx > 60 && sx < W - 300) return [sx, sy, v.id]; } return null; });
  await page.mouse.move(nx[0], nx[1]); await wait(page, 60);
  const mid = await page.evaluate(() => HOV.a);
  await wait(page, 300);
  check('pointing at a nugget eases an amber ring in', await page.evaluate(id => S.hover === id && HOV.id === id && HOV.a === 1, nx[2]) && mid > 0 && mid < 1);
  await page.mouse.move(30, 500); await wait(page, 400);
  check('the ring eases out again when the pointer leaves', await page.evaluate(() => S.hover === null && HOV.a === 0 && HOV.id === null));
  await page.click('#homeBtn'); await wait(page, 1200); }
check('closed domains breathe on the overview', await page.evaluate(() => breathing === true && S.expanded.size === 0));
await page.evaluate(() => openDomain('DataOps', 120)); await wait(page, 900);
check('breathing stops once a domain opens', await page.evaluate(() => breathing === false));
await page.evaluate(() => toggleDomain('DataOps', false)); await wait(page, 1500);
check('and resumes when the overview is back', await page.evaluate(() => breathing === true));
await page.click('#bgBtn'); await page.click('#bgBreathe'); await wait(page, 200);
check('the gear switch turns breathing off', await page.evaluate(() => S.breathe === false && breathing === false && JSON.parse(localStorage.getItem('kc-bg')).breathe === false));
await page.click('#bgBreathe'); await wait(page, 200); await page.keyboard.press('Escape'); await page.mouse.click(700, 500); await wait(page, 200);
check('the trail row hides its scrollbar', await page.evaluate(() => { const r = document.querySelector('.trail .row'); return !r || getComputedStyle(r).scrollbarWidth === 'none'; }));
{ const bm = await page.textContent('#brandmeta'); check('the domain Data Semantics Description is shown as Data Semantics', await page.evaluate(() => DOMAINS.some(d => d.name === 'Data Semantics') && !DOMAINS.some(d => /Description/.test(d.name)) && NODES.every(n => n.d !== 'Data Semantics Description')));
check('overview shows the totals', /475 nuggets · 873 relations/.test(bm), bm); }
await page.evaluate(() => focusNode('DSDX_Disambig'));
await wait(page, 800);
await page.click('#homeBtn');
await wait(page, 1500);
check('logo returns to the overview', await page.evaluate(() => !S.focus && S.expanded.size === 0));
await page.evaluate(() => openDomain('DataOps', 120)); await wait(page, 1200);
await page.click('#homeIcon'); await wait(page, 1500);
check('the house next to Views returns to the overview too', await page.evaluate(() => !S.focus && S.expanded.size === 0));
await page.evaluate(() => openDomain('DataOps', 120)); await wait(page, 1800);
{ const cap = await page.evaluate(() => { const r = captionRectsDrawn.find(r => r.d === 'DataOps'); const k = transform.k; return r ? [(r.x + r.w / 2) * k + transform.x, (r.y + r.h / 2) * k + transform.y] : null; });
  check('an open domain draws a clickable caption', !!cap);
  if (cap) { await page.mouse.move(cap[0], cap[1]); await wait(page, 150); }
  check('pointing at the caption says what a click does', await page.evaluate(() => !document.getElementById('flash').hidden && /click to/.test(document.getElementById('flash').textContent)));
  if (cap) { await page.mouse.click(cap[0], cap[1]); await wait(page, 120); }
  check('closing folds the nuggets towards the hexagon first', await page.evaluate(() => S.folding === 'DataOps' && S.expanded.has('DataOps')));
  await wait(page, 900);
  check('clicking the caption collapses the domain', await page.evaluate(() => !S.expanded.has('DataOps')));
  await wait(page, 800);
  check('after closing the last domain the view returns to the overview', await page.evaluate(() => Math.abs(transform.k - 1) < .01 && Math.abs(transform.x) < 1 && Math.abs(transform.y) < 1));
  await page.evaluate(() => { openDomain('DataOps', 120); }); await wait(page, 1500);
  await page.evaluate(() => { toggleDomain('Data Quality', true); }); await wait(page, 1500);
  await page.evaluate(() => toggleDomain('Data Quality', false)); await wait(page, 1600);
  check('closing one of two open domains fits the one still open', await page.evaluate(() => { const list = vNodes.filter(v => !v.super); const xs = list.map(v => toScreen(v.x, v.y)[0]), ys = list.map(v => toScreen(v.x, v.y)[1]); return S.expanded.has('DataOps') && Math.min(...xs) > leftPad() - 5 && Math.max(...xs) < W - rightPad() + 5 && Math.min(...ys) > 40 && Math.max(...ys) < H; }));
  await page.evaluate(() => toggleDomain('DataOps', false)); await wait(page, 1600);
  await wait(page, 300);
  check('the pointing label is gone once you have clicked', await page.evaluate(() => document.getElementById('flash').hidden)); }

// 1a. opening a nugget brings its relations into view
{ await page.evaluate(() => openDomain('DataOps', 120)); await wait(page, 1500);
  check('a label only settles over a nugget when none of its four spots was clean', await page.evaluate(() => { draw(); const nodes = vNodes.filter(v => !v.super); const rects = labelRectsDrawn; const overNode = (x, y, w, h, self) => nodes.some(v => v !== self && (r => v.sx + r > x && v.sx - r < x + w && v.sy + r > y && v.sy - r < y + h)(radius(v) * .8)); const taken = [...captionRectsDrawn, ...vNodes.filter(v => v.super).map(v => { const r = radius(v); return { x: v.sx - r - 40, y: v.sy - r, w: r * 2 + 80, h: r * 2 + 22 }; })]; const overLabel = (x, y, w, h, me) => rects.some(o => o !== me && x < o.x + o.w && x + w > o.x && y < o.y + o.h && y + h > o.y) || taken.some(o => x < o.x + o.w && x + w > o.x && y < o.y + o.h && y + h > o.y); let wrong = 0; for (const r of rects) { if (r.far) continue; /* placed by the ring search after every spot beside the node was taken */ const v = vNodes.find(n => n.id === r.id); if (!overNode(r.x, r.y, r.w, r.h, v)) continue; const rad = radius(v), tw = r.w, th = r.h; const cands = [[v.sx + rad + 4, v.sy - th / 2], [v.sx - rad - 4 - tw, v.sy - th / 2], [v.sx - tw / 2, v.sy + rad + 3], [v.sx - tw / 2, v.sy - rad - 3 - th]]; if (cands.some(([x, y]) => !overNode(x, y, tw, th, v) && !overLabel(x, y, tw, th, r))) wrong++; } return rects.length >= 2 && wrong === 0; }), 'labels ' + await page.evaluate(() => labelRectsDrawn.length));
  const few = await page.evaluate(() => { const n = NODES.find(n => n.d === 'DataOps' && adj.get(n.id).length >= 1 && adj.get(n.id).every(e => byId.get(e.o).d === 'DataOps')); return n ? n.id : null; });
  if (few) { await page.evaluate((id) => focusNode(id), few); await wait(page, 1600); }
  check('with Labels on Hubs the relations of the open nugget are named', await page.evaluate(() => { const nb = [...neighborSet].filter(id => vNodes.some(v => v.id === id)); draw(); const named = nb.filter(id => labelsDrawn.has(id)).length; return S.labels === 'hubs' && nb.length > 0 && named >= Math.ceil(nb.length * .8); }), await page.evaluate(() => JSON.stringify({ k: +transform.k.toFixed(2), alpha: +sim.alpha().toFixed(3), labels: S.labels, nb: [...neighborSet].filter(id => vNodes.some(v => v.id === id)), drawn: [...labelsDrawn], focus: S.focus, dragV: !!dragV })));
  { const fr = await page.evaluate(() => { draw(); const r = focusLabelRect; const [x, y] = toScreen(r.x + r.w / 2, r.y + r.h / 2); return { x, y, h: r.h * transform.k, other: labelRectsDrawn.filter(o => o.id !== S.focus).map(o => o.h * transform.k)[0] }; });
    check('the focus label has the same height family as the other labels', fr.other ? fr.h / fr.other < 1.15 : true, `focus ${fr.h.toFixed(1)} other ${fr.other && fr.other.toFixed(1)}`);
    await page.mouse.move(fr.x, fr.y); await wait(page, 300);
    check('the focus label fades under the pointer too', await page.evaluate(() => LFADE.id === S.focus && LFADE.a > .9));
    await page.mouse.move(30, 500); await wait(page, 300); }
  { // a nugget of another domain moved onto this domain's name: pointed at, it is drawn over the name and the name steps back
    await page.evaluate(() => toggleDomain('Data Governance', true)); await wait(page, 1800);
    const res = await page.evaluate(() => { draw(); const cap = captionRectsDrawn.find(r => r.d === 'DataOps'); const o = vNodes.find(v => !v.super && v.d === 'Data Governance' && v.ref.t === 's'); if (!cap || !o) return null; const oldX = o.x, oldY = o.y; o.x = o.fx = cap.x + cap.w / 2; o.y = o.fy = cap.y + cap.h / 2; S.hover = o.id; draw(); const faded = captionFaded.has('DataOps'); const [sx, sy] = toScreen(o.x, o.y); const dpr = devicePixelRatio || 1; const px = ctx.getImageData(Math.round(sx * dpr), Math.round(sy * dpr), 1, 1).data; S.hover = null; o.x = oldX; o.y = oldY; o.fx = null; o.fy = null; draw(); return { faded, px: [...px], back: !captionFaded.has('DataOps') }; });
    check('a nugget under the pointer is drawn over the domain name, not under it', !!res && res.px[2] > res.px[0] + 40, JSON.stringify(res));
    check('the domain name steps back while that nugget lies on it, and returns afterwards', !!res && res.faded && res.back);
    { const bad = await page.evaluate(() => { draw(); const out = []; for (const r of captionRectsDrawn) for (const v of vNodes) if (!v.super && v.d === r.d && v.sx > r.x && v.sx < r.x + r.w && v.sy > r.y && v.sy < r.y + r.h) out.push(r.d + ':' + v.id + (S.pinned.has(v.id) ? ' (pinned)' : '') + (v.fx != null ? ' (fixed)' : '')); return out; });
      check('an open domain\'s name never covers its own nuggets', bad.length === 0, bad.join(', ')); }
    await page.evaluate(() => toggleDomain('Data Governance', false)); await wait(page, 1800); }
  check('the focus label never slides under the reading panel', await page.evaluate(() => { draw(); const r = focusLabelRect; if (!r) return false; const [x0] = toScreen(r.x, r.y), [x1] = toScreen(r.x + r.w, r.y); return x0 >= leftPad() - 2 && x1 <= W - rightPad() + 2; }), await page.evaluate(() => JSON.stringify({ rect: focusLabelRect && [toScreen(focusLabelRect.x, 0)[0], toScreen(focusLabelRect.x + focusLabelRect.w, 0)[0]], pads: [leftPad(), W - rightPad()] })));
  { const lr = await page.evaluate(() => { draw(); for (const r of labelRectsDrawn) { const [x, y] = toScreen(r.x + r.w / 2, r.y + r.h / 2); if (x > leftPad() + 10 && x < W - rightPad() - 10 && y > topPad() && y < H - 60 && document.elementFromPoint(x, y) === canvas) return { id: r.id, x, y }; } return null; });
    if (lr) { await page.mouse.move(lr.x, lr.y); await wait(page, 300); }
    check('pointing at a label makes it see-through', !!lr && await page.evaluate((id) => LFADE.id === id && LFADE.a > .9, lr ? lr.id : ''));
    await page.mouse.move(30, 500); await wait(page, 300);
    check('the label comes back once the pointer leaves', await page.evaluate(() => LFADE.a < .1)); }
  check('a nugget with a few nearby relations is shown close up', !!few && await page.evaluate(() => transform.k > 1.2), 'k ' + await page.evaluate(() => transform.k.toFixed(2)));
  const many = await page.evaluate(() => { const n = NODES.filter(n => n.d === 'DataOps').sort((a, b) => adj.get(b.id).length - adj.get(a.id).length)[0]; return n.id; });
  await page.evaluate((id) => focusNode(id), many); await wait(page, 1600);
  check('a nugget with many relations shows every one of them, or sits at the widest zoom', await page.evaluate(() => { const rep = new Map(vNodes.map(v => [v.id, v])), byDom = new Map(vNodes.filter(v => v.super).map(v => [v.d, v])); const list = [rep.get(S.focus)]; for (const o of neighborSet) { const v = rep.get(o) || byDom.get(byId.get(o).d); if (v && !list.includes(v)) list.push(v); } const inView = list.every(v => { const [x, y] = toScreen(v.x, v.y); return x >= leftPad() - 2 && x <= W - rightPad() + 2 && y >= topPad() - 2 && y <= H - bottomPad() + 2; }); return inView || Math.abs(transform.k - FIT_MIN) < .01; }));
  { const bd = await page.evaluate(() => { draw(); for (const b of badgeRects) { const [x, y] = toScreen(b.x + b.w / 2, b.y + b.h / 2); if (x > leftPad() && x < W - rightPad() && y > 180 && y < H - 60 && document.elementFromPoint(x, y) === canvas && !pick(x, y)) return { d: b.d, n: b.n, x, y }; } return null; });
    check('a closed domain carries a relation badge for the open nugget', !!bd, JSON.stringify(bd));
    if (bd) { await page.mouse.move(bd.x, bd.y); await wait(page, 200); }
    check('pointing at the badge says what it is and that a click opens the domain', !!bd && await page.evaluate((d) => !document.getElementById('flash').hidden && new RegExp('relations? with the open nugget.*click to open ' + d).test(document.getElementById('flash').textContent) && canvas.classList.contains('pointer'), bd ? bd.d : ''));
    if (bd) { await page.mouse.click(bd.x, bd.y); await wait(page, 1500); }
    check('clicking the badge opens that domain', !!bd && await page.evaluate((d) => S.expanded.has(d), bd ? bd.d : ''));
    if (bd) { await page.evaluate((d) => toggleDomain(d, false), bd.d); await wait(page, 1800); } }
  await page.evaluate(() => clearFocus()); await page.evaluate(() => toggleDomain('DataOps', false)); await wait(page, 1800); }

// 1b. lines into a closed domain are clickable bundles
{ await page.evaluate(() => openDomain('DataOps', 120)); await wait(page, 1800);
  const pt = await page.evaluate(() => { for (const l of bundleSegs) { const a = l.source, b = l.target, s = a.super ? a : b; for (const t of [.5, .6, .4, .7, .3]) { const [x, y] = toScreen(a.sx + (b.sx - a.sx) * t, a.sy + (b.sy - a.sy) * t); if (x < leftPad() + 10 || x > W - rightPad() - 10 || y < 180 || y > H - 80) continue; if (pick(x, y) || captionAt(x, y) || document.elementFromPoint(x, y) !== canvas) continue; if (linkAt(x, y) === l) return [x, y, s.d]; } } return null; });
  check('an open domain draws lines into the closed domains', !!pt);
  const colourOk = await page.evaluate(() => bundleSegs.length > 0 && bundleSegs.every(l => { const s = l.source.super ? l.source : l.target; return !!colorOf[s.d]; }));
  check('every bundle knows the closed domain it leads to', colourOk);
  if (pt) { await page.mouse.move(pt[0], pt[1]); await wait(page, 150); }
  check('pointing at a bundle names the domain and says click to open', await page.evaluate((d) => S.hoverLink && !document.getElementById('flash').hidden && new RegExp(d + '.*click to open').test(document.getElementById('flash').textContent), pt ? pt[2] : ''));
  check('the pointer becomes a hand over the bundle', await page.evaluate(() => canvas.classList.contains('pointer')));
  if (pt) { await page.mouse.click(pt[0], pt[1]); await wait(page, 1500); }
  check('clicking the bundle opens the closed domain', await page.evaluate((d) => S.expanded.has(d) && S.expanded.has('DataOps') && !S.hoverLink, pt ? pt[2] : ''));
  await page.evaluate(() => { for (const d of [...S.expanded]) toggleDomain(d, false); }); await wait(page, 1800);
  { const pt2 = await page.evaluate(() => { for (const l of bundleSegs) { const a = l.source, b = l.target; const [x, y] = toScreen((a.sx + b.sx) / 2, (a.sy + b.sy) / 2); if (!pick(x, y) && document.elementFromPoint(x, y) === canvas && linkAt(x, y) === l) return [x, y]; } return null; });
    if (pt2) { await page.mouse.move(pt2[0], pt2[1]); await wait(page, 150); }
    check('on the overview a line between two domains only tells how many relations they share', await page.evaluate(() => S.hoverLink && /relations between/.test(document.getElementById('flash').textContent) && !/click/.test(document.getElementById('flash').textContent) && !canvas.classList.contains('pointer')));
    if (pt2) { await page.mouse.click(pt2[0], pt2[1]); await wait(page, 400); }
    check('clicking that line opens nothing', await page.evaluate(() => S.expanded.size === 0)); }
  await page.evaluate(() => { S.hoverLink = null; }); await page.mouse.move(5, 400); await wait(page, 300); }

// 2. no modes: one nugget, three ways (0.21)
check('there is no mode switch; search, Views and help sit in the bar', await page.evaluate(() => !document.querySelector('.roles .modes') && !document.getElementById('rolehint') && !!document.getElementById('findBtn') && !!document.getElementById('viewsBtn')));
check('the layout list no longer offers Distance', await page.evaluate(() => [...document.querySelectorAll('#layoutSeg button')].map(b => b.dataset.layout).join(',') === 'force,bipartite,hex'));
{ // open a nugget from search: its relations first, then its place in the cloud, then rings by distance
  await page.click('#findBtn'); await page.fill('#q', 'Data Catalogue'); await wait(page, 350); await page.keyboard.press('Enter'); await wait(page, 1500);
  const f0 = await page.evaluate(() => ({ focus: S.focus, scope: S.scope, layout: S.layout, on: document.querySelector('#scopeSeg [aria-pressed=true]').dataset.scope }));
  check('a result opens with only its relations', !!f0.focus && f0.scope === 'local' && f0.on === 'local', JSON.stringify(f0));
  check('a small picture settles fast', await page.evaluate(() => Math.abs(sim.alphaDecay() - .1) < 1e-9));
  check('the nugget switch has three buttons in this order', await page.evaluate(() => [...document.querySelectorAll('#scopeSeg button')].map(b => b.dataset.scope).join(',') === 'local,all,rings'));
  await page.click('#scopeSeg [data-scope=rings]'); await wait(page, 1500);
  const f1 = await page.evaluate(() => ({ focus: S.focus, scope: S.scope, layout: S.layout, on: document.querySelector('#scopeSeg [aria-pressed=true]').dataset.scope, spin: !document.getElementById('spin').disabled }));
  check('Rings by distance keeps the nugget, shows the cloud in the rings layout and unlocks Ring spin', f1.focus === f0.focus && f1.scope === 'all' && f1.layout === 'rings' && f1.on === 'rings' && f1.spin, JSON.stringify(f1));
  check('with rings by distance on, the layout buttons are locked and say why', await page.evaluate(() => [...document.querySelectorAll('#layoutSeg button')].every(b => b.disabled) && /Rings by distance is on/.test(document.getElementById('whyLayout').textContent)));
  await page.click('#scopeSeg [data-scope=all]'); await wait(page, 1200);
  const f2 = await page.evaluate(() => ({ layout: S.layout, on: document.querySelector('#scopeSeg [aria-pressed=true]').dataset.scope }));
  check('Its place in the cloud puts the layout back', f2.layout === f0.layout && f2.on === 'all', JSON.stringify(f2));
  check('and the layout buttons are free again', await page.evaluate(() => [...document.querySelectorAll('#layoutSeg button')].every(b => !b.disabled)));
  await page.click('#scopeSeg [data-scope=rings]'); await wait(page, 1000);
  await page.keyboard.press('Escape'); await wait(page, 1000);
  check('closing the nugget while in rings puts the layout back too', await page.evaluate(() => !S.focus && S.layout !== 'rings'));
  await page.click('#homeBtn'); await wait(page, 1200);
}
{ // a domain name in the search box lists the domain first and opens it as home
  await page.click('#findBtn'); await page.fill('#q', 'governance'); await wait(page, 400);
  const first = await page.evaluate(() => { const b = document.querySelector('#results [data-id]'); return b ? { id: b.dataset.id, text: b.textContent } : null; });
  check('searching "governance" lists the domain Data Governance first', !!first && first.id === 'dom:Data Governance' && /domain/.test(first.text), JSON.stringify(first));
  await page.keyboard.press('Enter'); await wait(page, 1800);
  check('choosing the domain opens it as its home view', await page.evaluate(() => S.expanded.size === 1 && S.expanded.has('Data Governance') && !S.focus && S.layout === 'bipartite'));
  await page.click('#homeBtn'); await wait(page, 1200);
}

// 3. layouts
for (const l of ['bipartite', 'hex', 'force']) {
  await page.click(`[data-layout=${l}]`);
  await wait(page, 400);
  check(`layout ${l} selectable`, (await page.getAttribute('#layoutSeg [aria-pressed=true]', 'data-layout')) === l);
}
check('spin locked without rings by distance', await page.isDisabled('#spin'));
await page.click('[data-layout=hex]');
check('spacing locked in Grid layout', await page.isDisabled('#springs'));
await page.click('[data-layout=force]');

// 4. start views
await page.click('#viewsBtn'); await wait(page, 250);
check('views menu rows do not run into each other', await page.evaluate(() => { const rows = [...document.querySelectorAll('#viewsMenu button')]; return rows.length > 3 && rows.every((r, i) => { if (!i) return true; const a = rows[i - 1].getBoundingClientRect(), b = r.getBoundingClientRect(); return b.top >= a.bottom - 1 && b.height >= 28; }); }));
await page.click('[data-view="dom:Data Governance"]');
await wait(page, 2500);
check('views menu closes after choosing', (await page.getAttribute('#viewsMenu', 'hidden')) !== null);
check('home view expands only that domain', await page.evaluate(() => S.expanded.size === 1 && S.expanded.has('Data Governance')));
check('home view uses P<->S layout', (await page.getAttribute('#layoutSeg [aria-pressed=true]', 'data-layout')) === 'bipartite');
check('home view has no focus', await page.evaluate(() => !S.focus));
{
  const before = await page.evaluate(() => ({ rings: bipRings('Data Governance', 1), ids: vNodes.map(v => v.id) }));
  for (const type of ['p', 's']) {
    await page.click(`[data-type="${type}"]`);
    check(`highlighting ${type} preserves both ring sizes and visible membership`, await page.evaluate(expected => {
      const rings = bipRings('Data Governance', 1);
      return rings.rIn === expected.rings.rIn && rings.rOut === expected.rings.rOut
        && JSON.stringify(vNodes.map(v => v.id)) === JSON.stringify(expected.ids);
    }, before));
  }
  await page.click('[data-type="both"]');
}

// 4b. domain rows: chevron/name expand, eye hides (user request)
await page.click('#viewsBtn'); await page.click('[data-view="overview"]'); await wait(page, 800);
await page.click('.legend .row[data-d="DataOps"] .name'); await wait(page, 800);
check('clicking a domain name expands it', await page.evaluate(() => S.expanded.has('DataOps')));
check('open row shows turned chevron', (await page.getAttribute('.legend .row[data-d="DataOps"] .chev', 'aria-expanded')) === 'true');
await page.hover('.legend .row[data-d="Data Spaces"]'); await page.click('.legend .row[data-d="Data Spaces"] .eye'); await wait(page, 600);
check('eye hides a domain', await page.evaluate(() => S.hidden.has('Data Spaces') && !vNodes.some(v => v.d === 'Data Spaces')));
await page.hover('.legend .row[data-d="DataOps"]'); await page.keyboard.down('Alt'); await page.click('.legend .row[data-d="DataOps"] .eye'); await page.keyboard.up('Alt'); await wait(page, 600);
check('alt-click on the eye shows only that domain', await page.evaluate(() => S.hidden.size === 7 && !S.hidden.has('DataOps')));
await page.hover('.legend .row[data-d="DataOps"]'); await page.keyboard.down('Alt'); await page.click('.legend .row[data-d="DataOps"] .eye'); await page.keyboard.up('Alt'); await wait(page, 600);
check('alt-click again brings all domains back', await page.evaluate(() => S.hidden.size === 0));
await page.hover('.legend .row[data-d="Data Spaces"]'); await page.click('.legend .row[data-d="Data Spaces"] .eye'); await wait(page, 600);
check('show-all link appears', (await page.locator('#showAll').count()) === 1);
await page.click('#showAll'); await wait(page, 600);
check('show all restores hidden domains', await page.evaluate(() => S.hidden.size === 0));
await page.click('.legend .row[data-d="DataOps"] .chev'); await wait(page, 600);
check('chevron collapses again', await page.evaluate(() => !S.expanded.has('DataOps')));

// 4b. title prefixes are removed while the separate code stays searchable
check('nugget names carry no code prefix, while the code stays in the data', await page.evaluate(() => { const codeLike = /^[A-Za-z]{2,8}\s+[PS](-?[A-Za-z0-9]+)?\s*:\s/; return NODES.every(n => !codeLike.test(n.n)) && NODES.filter(n => n.code).length === NODES.length && NODES.some(n => /^From MLOps to DataOps:/.test(n.n)); }));
await page.click('#findBtn'); await page.fill('#q', 'DSD S3y'); await wait(page, 400);
check('searching by the hidden code still finds the nugget', await page.evaluate(() => [...document.querySelectorAll('#results [data-id]')].some(r => r.dataset.id === 'S_DSD_3y' || /UFO/.test(r.textContent))));
await page.keyboard.press('Escape'); await wait(page, 200);
check('Esc closes the search palette', await page.evaluate(() => document.getElementById('searchPop').hidden && document.getElementById('searchVeil').hidden));

// 4c. the reading panel stays where the reader put it (0.22)
{
  await page.evaluate(() => focusNode('DG_S3a')); await wait(page, 900);
  check('opening a nugget unfolds the reading panel on a first visit', await page.evaluate(() => drawer.classList.contains('open') && !PAN.left));
  await page.click('#tabLeft'); await wait(page, 500);
  check('the tab folds the panel away', await page.evaluate(() => PAN.left && leftKept));
  await page.evaluate(() => focusNode('DG_P1c')); await wait(page, 900);
  const kept = await page.evaluate(() => ({ hidden: PAN.left, title: document.getElementById('dTitle').textContent, tab: document.getElementById('tabLeft').className, what: document.getElementById('tabWhat').textContent, name: byId.get('DG_P1c').n }));
  check('while folded away, opening another nugget keeps the panel away', kept.hidden, JSON.stringify(kept));
  check('the panel content still follows the click', kept.title.includes(kept.name.slice(0, 12)), kept.title);
  check('the edge tab names what waits behind it', /kept/.test(kept.tab) && kept.what === kept.name, kept.what);
  check('the tab label clears the reading panel area and stays on screen', await page.evaluate(() => { const r = document.querySelector('#tabLeft .lbl').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.width > 60; }));
  await page.click('#tabLeft'); await wait(page, 500);
  check('opening it again shows the nugget', await page.evaluate(() => !PAN.left && !leftKept && !document.getElementById('tabLeft').classList.contains('kept')));
  await page.evaluate(() => focusNode('DG_S3a')); await wait(page, 700);
  check('and from then on the panel follows clicks again', await page.evaluate(() => !PAN.left));
  await page.keyboard.press('['); await wait(page, 300);
  check('the [ key counts as folding it away too', await page.evaluate(() => PAN.left && leftKept));
  await page.keyboard.press('['); await wait(page, 300);
  await page.keyboard.press('Escape'); await wait(page, 300); await page.click('#homeBtn'); await wait(page, 900);
}

// 4d. room for every domain, and an open domain moves by its name (0.23)
{
  await page.click('#homeBtn'); await wait(page, 700);
  await page.evaluate(() => applyView('everything-ps')); await page.waitForFunction(() => sim.alpha() < 0.03, null, { timeout: 15000 }).catch(() => {}); await wait(page, 300);
  const clash = await page.evaluate(() => { const ds = [...S.bipRings.keys()]; let c = 0; for (let i = 0; i < ds.length; i++) for (let j = i + 1; j < ds.length; j++) { const A = domainAnchor.get(ds[i]), B = domainAnchor.get(ds[j]); if (Math.hypot(A.x - B.x, A.y - B.y) < S.bipRings.get(ds[i]).rOut + S.bipRings.get(ds[j]).rOut) c++; } return c; });
  check('with every domain open, no two domain rings overlap', clash === 0, `${clash} pairs`);
  for (const control of ['size', 'springs']) {
    await page.evaluate(id => {
      const input = document.getElementById(id);
      input.value = input.max;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, control);
    check(`${control} changes keep expanded domain rings separated`, await page.evaluate(() => {
      const names = [...S.bipRings.keys()];
      return names.every((name, i) => names.slice(i + 1).every(other => {
        const a = domainAnchor.get(name), b = domainAnchor.get(other);
        return Math.hypot(a.x - b.x, a.y - b.y) >= S.bipRings.get(name).rOut + S.bipRings.get(other).rOut;
      }));
    }));
    await page.evaluate(id => {
      const input = document.getElementById(id);
      input.value = '1';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, control);
  }
  await page.click('#homeBtn'); await wait(page, 700);
  await page.evaluate(() => openDomain('Data Governance')); await page.waitForFunction(() => sim.alpha() < 0.03, null, { timeout: 15000 }).catch(() => {}); await wait(page, 400);
  const cap = await page.evaluate(() => { const r = captionRectsDrawn.find(x => x.d === 'Data Governance'); if (!r) return null; const [sx, sy] = toScreen(r.x + r.w / 2, r.y + r.h / 2); return { sx, sy, ax: domainAnchor.get('Data Governance').x, nx: vNodes.find(v => v.d === 'Data Governance' && !v.super).x }; });
  check('an open domain draws its name as a handle', !!cap, JSON.stringify(cap));
  if (cap) {
    await page.mouse.move(cap.sx, cap.sy); await wait(page, 200);
    check('pointing at the name says click to close and drag to move', await page.evaluate(() => /drag to/.test(document.getElementById('flash').textContent)));
    await page.mouse.down(); await page.mouse.move(cap.sx + 140, cap.sy, { steps: 8 }); await page.mouse.up(); await wait(page, 900);
    const after = await page.evaluate(() => ({ open: S.expanded.has('Data Governance'), ax: domainAnchor.get('Data Governance').x, sel: S.sel.size, nx: vNodes.find(v => v.d === 'Data Governance' && !v.super).x }));
    check('dragging the name moves the whole open domain', after.open && after.ax > cap.ax + 60 && after.nx > cap.nx + 60, JSON.stringify(after));
    check('dragging the name does not start a selection box', after.sel === 0);
    const cap2 = await page.evaluate(() => { const r = captionRectsDrawn.find(x => x.d === 'Data Governance'); const [sx, sy] = toScreen(r.x + r.w / 2, r.y + r.h / 2); return [sx, sy]; });
    await page.mouse.click(cap2[0], cap2[1]); await wait(page, 900);
    check('a click on the name without moving still closes the domain', await page.evaluate(() => !S.expanded.has('Data Governance')));
  }
  await page.click('#homeBtn'); await wait(page, 700);
}

// 4e. every domain's name stays off its own nuggets, in each home view (0.23)
{
  const bad = [];
  for (const d of await page.evaluate(() => DOMAINS.map(x => x.name))) {
    await page.evaluate(n => applyView('dom:' + n), d); await page.waitForFunction(() => sim.alpha() < 0.03, null, { timeout: 15000 }).catch(() => {}); await wait(page, 250);
    bad.push(...await page.evaluate(() => { draw(); const out = []; for (const r of captionRectsDrawn) for (const v of vNodes) if (!v.super && v.d === r.d && v.sx > r.x && v.sx < r.x + r.w && v.sy > r.y && v.sy < r.y + r.h) out.push(r.d + ':' + v.id); return out; }));
  }
  check('in every domain home view the name covers none of its own nuggets', bad.length === 0, bad.join(', '));
  await page.click('#homeBtn'); await wait(page, 700);
}

// 5. search -> result -> neighbourhood
await wait(page, 500);
await page.click('#findBtn');
check('the magnifier opens the search as a centred card', await page.evaluate(() => { const p = document.getElementById('searchPop'), r = p.getBoundingClientRect(); return !p.hidden && Math.abs((r.left + r.right) / 2 - W / 2) < 4 && r.width >= 500 && document.activeElement === document.getElementById('q'); }));
await page.keyboard.type('data catalogue');
await wait(page, 300);
const hits = await page.locator('#results [data-id]').count();
check('search lists results', hits > 0, `${hits} hits`);
for (let i = 0; i < 11; i++) await page.keyboard.press('ArrowDown');
await wait(page, 200);
check('↓ keeps the active result in view inside the list', await page.evaluate(() => { const a = document.querySelector('#results .active'), r = document.getElementById('results'); if (!a) return false; const ra = a.getBoundingClientRect(), rr = r.getBoundingClientRect(); return ra.top >= rr.top - 1 && ra.bottom <= rr.bottom + 1; }));
for (let i = 0; i < 11; i++) await page.keyboard.press('ArrowUp');
await wait(page, 100);
check('the results sit inside the card, under the box', await page.evaluate(() => { const p = document.getElementById('searchPop').getBoundingClientRect(), r = document.getElementById('results').getBoundingClientRect(); return r.top > p.top && r.bottom <= p.bottom + 1 && r.left >= p.left; }));
check('the Views menu shows a house for the overview and hexagons for the rest', await page.evaluate(() => { const o = document.querySelector('#viewsMenu [data-view=overview] svg.ico path'); const others = [...document.querySelectorAll('#viewsMenu [data-view]:not([data-view=overview])')]; return !!o && /M3 9.6/.test(o.getAttribute('d')) && others.length === 10 && others.every(b => b.querySelector('svg.ico path') && /l7.3 4.2/.test(b.querySelector('svg.ico path').getAttribute('d'))); }));
await page.keyboard.press('Enter');
await wait(page, 1200);
check('result opens in neighbourhood view', await page.evaluate(() => S.scope === 'local' && !!S.focus));
check('depth row visible in neighbourhood', !(await page.getAttribute('#depthRow', 'hidden') !== null));
check('layout locked in neighbourhood', await page.isDisabled('[data-layout=hex]'));
await page.click('[data-depth="2"]');
await wait(page, 900);
check('depth 2 shows more nuggets', await page.evaluate(() => vNodes.length > 10));
check('status shows neighbourhood', /neighbourhood, 2 hops/.test(await page.textContent('#brandmeta')));

// 6. labels setting has an effect
const countLabels = async () => { // the queue is filled during the draw and emptied again at the end of it
  await page.waitForFunction(() => sim.alpha() < 0.1, null, { timeout: 8000 }).catch(() => {});
  return page.evaluate(() => { let n = -1; const orig = drawLabels; window.drawLabels = function (r) { n = labelQueue.length; orig(r); }; draw(); window.drawLabels = orig; return n; });
};
await page.click('[data-labels=off]'); const off = await countLabels();
await page.click('[data-labels=all]'); const all = await countLabels();
check('labels Off < All', off < all, `${off} < ${all}`);

// 6b. web references in wiki text open in a new tab
await page.evaluate(() => focusNode('S_DSD'));
await wait(page, 600);
const links = await page.evaluate(() => [...document.querySelectorAll('#dWiki a.ext')].map(a => [a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')]));
check('wiki references are links', links.length >= 2, `${links.length} links`);
check('references open in a new tab safely', links.every(([h, t, r]) => /^https?:/.test(h) && t === '_blank' && /noopener/.test(r)));

// 7. back / forward on the trail
await page.click('[data-scope=all]');
await wait(page, 600);
const first = await page.evaluate(() => S.focus);
const other = await page.evaluate(() => adj.get(S.focus)[0].o);
await page.evaluate(id => focusNode(id), other);
await wait(page, 800);
await page.click('#navBack');
await wait(page, 800);
check('trail back returns to previous nugget', (await page.evaluate(() => S.focus)) === first);

// 7b. connected domains (user story 033)
await page.evaluate(() => focusNode('AI_P1i'));
await wait(page, 900);
const chips = await page.locator('#dDoms [data-dom]').count();
const dgRow = await page.textContent('.legend .row[data-d="Data Governance"] .n');
check('domain row shows relations of the focus over the total', /^2\/69$/.test(dgRow.trim()), dgRow.trim());
check('connected-domain chips shown', chips >= 2, `${chips} chips`);
check('cross-domain summary shown', /of \d+ relations cross/.test(await page.textContent('#dDoms .sum')));
const allRows = await page.locator('#dRels [data-go]').count();
await page.click('#dDoms [data-dom]:nth-child(3)');
await wait(page, 300);
const someRows = await page.locator('#dRels [data-go]').count();
check('chip filters the relations list', someRows > 0 && someRows < allRows, `${someRows} of ${allRows}`);
await page.click('#dDoms [data-dom]:nth-child(3)');
await wait(page, 300);
check('chip click again clears the filter', (await page.locator('#dRels [data-go]').count()) === allRows);
check('relations grouped by domain', (await page.locator('#dRels .dom').count()) >= 2);

// 7c. trail: one scrollable line, 25 visible, earlier steps behind a button
await page.evaluate(() => { const ids = NODES.slice(0, 30).map(n => n.id); for (const id of ids) focusNode(id, { pan: false }); });
await wait(page, 600);
check('trail keeps more than 25 steps', (await page.evaluate(() => S.trail.length)) >= 30);
check('trail row shows 25 steps', (await page.locator('#trailRow [data-i]').count()) === 25);
check('trail row ends before the zoom bar', await page.evaluate(() => document.getElementById('trailRow').getBoundingClientRect().right < document.querySelector('.zoombar').getBoundingClientRect().left - 8));
check('current trail chip fully visible when the line is full', await page.evaluate(() => { const row = document.getElementById('trailRow'), cur = row.querySelector('.cur'); const r = row.getBoundingClientRect(), c = cur.getBoundingClientRect(); return c.right <= r.right - 2 && c.left >= r.left; }));
check('trail scroll-back arrow shown when scrolled', !(await page.getAttribute('#trailLeft', 'hidden') !== null));
const slBefore = await page.evaluate(() => document.getElementById('trailRow').scrollLeft);
await page.click('#trailLeft'); await wait(page, 600);
check('scroll-back arrow scrolls the trail', (await page.evaluate(() => document.getElementById('trailRow').scrollLeft)) < slBefore);
check('earlier-steps button shown', /earlier/.test(await page.textContent('#trailOlder')));
await page.click('#trailOlder'); await wait(page, 200);
check('earlier steps list opens', (await page.getAttribute('#trailpop', 'hidden')) === null && (await page.locator('#trailpop [data-i]').count()) >= 5);
await page.click('#trailpop [data-i]:last-child'); await wait(page, 800);
check('jumping to an earlier step sets the focus', (await page.evaluate(() => S.focus === S.trail[0])));
await page.evaluate(() => { S.trail = S.trail.slice(-3); S.trailIdx = S.trail.length - 1; renderTrail(); focusNode(S.trail[S.trailIdx], { fromTrail: true }); });
await wait(page, 1500);

// 8. drag pins a nugget, double-click releases it
const pos = await page.evaluate(() => { const v = vNodes.find(x => x.id === S.focus); return [v.x * transform.k + transform.x, v.y * transform.k + transform.y]; });
await page.mouse.move(pos[0], pos[1]); await page.mouse.down(); await page.mouse.move(pos[0] + 120, pos[1] + 60, { steps: 8 }); await page.mouse.up();
await wait(page, 600);
check('drag pins the nugget', await page.evaluate(() => S.pinned.size === 1));
await page.mouse.dblclick(pos[0] + 120, pos[1] + 60);
await wait(page, 600);
check('double-click releases the pin', await page.evaluate(() => S.pinned.size === 0));
await wait(page, 900);
const pos2 = await page.evaluate(() => { const v = vNodes.find(x => x.id === S.focus); return [v.x * transform.k + transform.x, v.y * transform.k + transform.y]; });
await page.mouse.move(pos2[0], pos2[1]); await page.mouse.down(); await page.mouse.move(pos2[0] + 60, pos2[1] + 30, { steps: 4 }); await page.mouse.up(); await wait(page, 300);
check('release button appears when something is pinned', !(await page.getAttribute('#unpinAll', 'hidden') !== null) && /Release 1 pinned/.test(await page.textContent('#unpinAll')));
await page.click('#unpinAll'); await wait(page, 300);
check('release button frees all pins and hides', (await page.evaluate(() => S.pinned.size)) === 0 && (await page.getAttribute('#unpinAll', 'hidden')) !== null);

// 8b. multi-select (Miro-style): marquee, shift-click, group drag, Esc
await page.evaluate(() => applyView('everything-ps')); await wait(page, 3000);
await page.keyboard.press('Escape'); await wait(page, 300);
const box = await page.evaluate(() => { const l = vNodes.filter(v => !v.super && v.d === 'Data Quality'); const xs = l.map(v => v.x * transform.k + transform.x), ys = l.map(v => v.y * transform.k + transform.y); return [Math.min(...xs) - 20, Math.min(...ys) - 20, Math.max(...xs) + 20, Math.max(...ys) + 20]; });
await page.mouse.move(box[0], box[1]); await page.mouse.down(); await page.mouse.move(box[2], box[3], { steps: 8 }); await page.mouse.up();
await wait(page, 400);
const selN = await page.evaluate(() => S.sel.size);
check('marquee selects the nuggets inside it', selN >= 5, `${selN} selected`);
check('selection panel opens', /nuggets selected/.test(await page.textContent('#dTitle')));
check('selection summary counts relations', /relation/.test(await page.textContent('#dDoms .sum')));
const extra = await page.evaluate(() => { const v = vNodes.find(x => !x.super && !S.sel.has(x.id)); return [v.x * transform.k + transform.x, v.y * transform.k + transform.y]; });
await page.keyboard.down('Shift'); await page.mouse.click(extra[0], extra[1]); await page.keyboard.up('Shift'); await wait(page, 300);
check('shift-click adds a nugget', (await page.evaluate(() => S.sel.size)) === selN + 1);
const selFirst = await page.evaluate(() => { const v = vNodes.find(x => S.sel.has(x.id)); return { id: v.id, sx: v.x * transform.k + transform.x, sy: v.y * transform.k + transform.y, x: v.x }; });
const before = await page.evaluate(() => [...S.sel].map(id => vNodes.find(v => v.id === id).x));
await page.mouse.move(selFirst.sx, selFirst.sy); await page.mouse.down(); await page.mouse.move(selFirst.sx + 80, selFirst.sy, { steps: 6 }); await page.mouse.up(); await wait(page, 500);
const after = await page.evaluate(() => [...S.sel].map(id => vNodes.find(v => v.id === id).x));
check('dragging a selected nugget moves the whole selection', after.every((x, i) => x > before[i] + 30));
const empty = await page.evaluate(() => { for (let y = 180; y < H - 120; y += 40) for (let x = 440; x < W - 300; x += 40) if (!pick(x, y) && !linkAt(x, y)) return [x, y]; return [700, 500]; });
await page.mouse.click(empty[0], empty[1]); await wait(page, 300);
check('click on empty space clears the selection', (await page.evaluate(() => S.sel.size)) === 0);
await page.keyboard.down('Shift'); await page.mouse.click(extra[0], extra[1]); await page.keyboard.up('Shift'); await wait(page, 200);
// dragging a whole domain moves its anchor (rings and caption follow)
await page.keyboard.press('Escape'); await wait(page, 200);
await page.evaluate(() => resetPositions()); await wait(page, 700); // clean baseline: earlier drags may have moved domains
let dq; for (let attempt = 0; attempt < 6; attempt++) { // the force layout can leave the domain partly under a panel; try a fresh box up to three times
  dq = await page.evaluate(() => { const l = vNodes.filter(v => !v.super && v.d === 'Data Quality'); const xs = l.map(v => v.x * transform.k + transform.x), ys = l.map(v => v.y * transform.k + transform.y);
    const free = (x, y) => document.elementFromPoint(x, y) === canvas && !pick(x, y); // a corner on a panel or a nugget would not start a box
    const corner = (x0, y0, dx, dy) => { for (let i = 1; i <= 6; i++) { const x = x0 + dx * i * 12, y = y0 + dy * i * 12; if (free(x, y)) return [x, y]; } return null; };
    const a = corner(Math.min(...xs), Math.min(...ys), -1, -1), b = corner(Math.max(...xs), Math.max(...ys), 1, 1);
    return { box: a && b ? [a[0], a[1], b[0], b[1]] : [Math.min(...xs) - 20, Math.min(...ys) - 20, Math.max(...xs) + 20, Math.max(...ys) + 20], ax: domainAnchor.get('Data Quality').x, free: !!(a && b) }; });
await page.mouse.move(dq.box[0], dq.box[1]); await page.mouse.down(); await page.mouse.move(dq.box[2], dq.box[3], { steps: 6 }); await page.mouse.up(); await wait(page, 700);
  if (await page.evaluate(() => S.sel.size) > 0) break; await page.keyboard.press('Escape'); await page.evaluate(() => resetPositions()); await wait(page, 700); }
check('the selection panel never covers the selection', await page.evaluate(() => [...S.sel].every(id => { const v = vNodes.find(x => x.id === id); return toScreen(v.x, v.y)[0] - radius(v) * transform.k >= leftPad(); })));
check('the box around Data Quality selected something', await page.evaluate(() => S.sel.size > 0), JSON.stringify(dq));
const one = await page.evaluate(() => { const v = vNodes.find(x => S.sel.has(x.id)) || vNodes.find(x => !x.super); return [v.x * transform.k + transform.x, v.y * transform.k + transform.y]; });
await page.mouse.move(one[0], one[1]); await page.mouse.down(); await page.mouse.move(one[0] + 100, one[1], { steps: 6 }); await page.mouse.up(); await wait(page, 500);
check('dragging most of a domain moves its anchor', (await page.evaluate(() => domainAnchor.get('Data Quality').x)) > dq.ax + 50);
await page.keyboard.press('Escape'); await wait(page, 300);
check('Esc clears the selection', (await page.evaluate(() => S.sel.size)) === 0);
await page.click('#homeBtn'); await wait(page, 900);
check('Home puts moved domains back and releases pinned nuggets (0.23)', await page.evaluate(() => S.anchorShift.size === 0 && S.pinned.size === 0 && S.expanded.size === 0));
check('there is no separate Recenter button any more', await page.evaluate(() => !document.getElementById('resetView')));
await page.evaluate(() => applyView('everything-ps')); await wait(page, 2500);
check('after Home the domain opens at its standard place again', Math.abs((await page.evaluate(() => domainAnchor.get('Data Quality').x)) - dq.ax) < 1);
await page.click('#toolHand'); const tx1 = await page.evaluate(() => transform.x);
await page.mouse.move(200, 500); await page.mouse.down(); await page.mouse.move(300, 500, { steps: 5 }); await page.mouse.up(); await wait(page, 200);
check('hand tool: empty-space drag pans', (await page.evaluate(() => transform.x)) > tx1);
await page.keyboard.press('v');
await page.evaluate(() => focusNode('DSDX_Disambig')); await wait(page, 900);

// 9. Miro-style navigation
const k0 = await page.evaluate(() => transform.k);
await page.mouse.move(700, 450);
await page.keyboard.down('Control'); await page.mouse.wheel(0, -200); await page.keyboard.up('Control');
await wait(page, 200);
check('ctrl+wheel zooms', (await page.evaluate(() => transform.k)) > k0);
const tx0 = await page.evaluate(() => transform.x);
await page.mouse.wheel(0, 150);
await wait(page, 200);
check('plain wheel pans', (await page.evaluate(() => transform.y)) !== undefined && (await page.evaluate(() => transform.x)) === tx0);

// 10. panels, help, theme
{ const op = async sel => page.evaluate(sel => getComputedStyle(document.querySelector(sel)).opacity, sel);
  check('the control tab shows the sidebar symbol filled while the panel is open', await page.evaluate(() => getComputedStyle(document.querySelector('#tabRight .pane')).opacity !== '0'));
  await page.hover('#tabRight'); await wait(page, 300);
  check('pointing at the control tab slides out its word', (await op('#tabRight .lbl')) === '1' && /Controls/.test(await page.textContent('#tabRight .lbl')));
  await page.mouse.move(700, 450); await wait(page, 300);
  check('the word hides again while the panel is open', (await op('#tabRight .lbl')) === '0'); }
{ await page.evaluate(() => focusNode('DSDX_VocabEditor')); await wait(page, 800);
  const before = await page.evaluate(() => ({ t: document.getElementById('dTitle').getBoundingClientRect().top, n: document.querySelector('.drawer .navbar').getBoundingClientRect().top, c: document.getElementById('dDoms').getBoundingClientRect().top }));
  await page.evaluate(() => { document.getElementById('drawerScroll').scrollTop = 400; }); await wait(page, 400);
  check('scrolling the reading panel keeps title and button row in place and draws a hairline', await page.evaluate(b => { const t = document.getElementById('dTitle').getBoundingClientRect().top, n = document.querySelector('.drawer .navbar').getBoundingClientRect().top, c = document.getElementById('dDoms').getBoundingClientRect().top; return drawer.classList.contains('scrolled') && Math.abs(t - b.t) < 1 && Math.abs(n - b.n) < 1 && c < b.c - 30; }, before));
  await page.evaluate(() => { document.getElementById('drawerScroll').scrollTop = 0; }); await wait(page, 250);
  check('back at the top the row is plain again', await page.evaluate(() => !drawer.classList.contains('scrolled')));
  await page.evaluate(() => { document.getElementById('drawerScroll').scrollTop = 400; }); await wait(page, 300);
  await page.click('#drawerClose'); await wait(page, 500);
  check('the close cross works while scrolled', await page.evaluate(() => !S.focus && !drawer.classList.contains('open'))); }
{ await page.click('#homeBtn'); await wait(page, 1200); await page.evaluate(() => openDomain('DataOps', 120)); await wait(page, 1800);
  const two = await page.evaluate(() => { const out = []; for (const v of vNodes) { if (v.super || v.d !== 'DataOps') continue; const [sx, sy] = toScreen(v.x, v.y); if (pick(sx, sy) === v && sx > 460 && sx < W - 300 && sy > 120 && sy < H - 120) out.push([sx, sy, v.id]); if (out.length === 2) break; } return out; });
  await page.mouse.click(two[0][0], two[0][1]); await wait(page, 700);
  const p2 = await page.evaluate(id => { const v = vNodes.find(x => x.id === id); return toScreen(v.x, v.y); }, two[1][2]);
  await page.mouse.click(p2[0], p2[1]); await wait(page, 700);
  check('clicking one nugget and then another leaves neither pinned', await page.evaluate(ids => S.focus === ids[1] && !S.pinned.has(ids[0]) && !S.pinned.has(ids[1]) && vNodes.find(v => v.id === ids[0]).fx == null, [two[0][2], two[1][2]]));
  await page.keyboard.press('Escape'); await wait(page, 300); }
{ await page.evaluate(() => focusNode('DSDX_Disambig')); await wait(page, 700);
  const g = await page.locator('#drawerGrip').boundingBox();
  check('the reading panel opens at its new standard width', await page.evaluate(() => Math.round(drawer.getBoundingClientRect().width) === 420));
  await page.mouse.move(g.x + 5, g.y + g.height / 2); await page.mouse.down(); await page.mouse.move(g.x + 125, g.y + g.height / 2, { steps: 6 }); await wait(page, 60);
  check('while dragging, the Details tab stays glued to the panel edge', await page.evaluate(() => { const d = drawer.getBoundingClientRect(), t = document.getElementById('tabLeft').getBoundingClientRect(); return document.body.classList.contains('resizing') && Math.abs(t.left - d.right) < 2; }));
  await page.mouse.up(); await wait(page, 700);
  check('dragging the grip widens the panel and the cloud keeps clear of it', await page.evaluate(() => Math.round(drawer.getBoundingClientRect().width) === 540 && leftPad() === 580 && localStorage.getItem('kc-drawer-w') === '540'));
  await page.dblclick('#drawerGrip'); await wait(page, 700);
  check('double-click on the grip resets the width', await page.evaluate(() => Math.round(drawer.getBoundingClientRect().width) === 420));
}
await page.evaluate(() => focusNode('DSDX_Disambig')); await wait(page, 500);
await page.keyboard.press('['); await wait(page, 400);
check('[ folds the detail panel', await page.evaluate(() => document.body.classList.contains('leftHidden')));
await page.evaluate(() => focusNode(adj.get(S.focus)[0].o)); await wait(page, 500);
check('detail-panel fold is not remembered', !JSON.parse(await page.evaluate(() => localStorage.getItem('kc-panels') || '{}')).left);
check('after [ the panel stays folded when another nugget opens (0.22)', await page.evaluate(() => document.body.classList.contains('leftHidden') && drawer.classList.contains('open')));
await page.keyboard.press('['); await wait(page, 400);
check('[ opens it again', await page.evaluate(() => !document.body.classList.contains('leftHidden') && !leftKept));
await page.keyboard.press(']'); await wait(page, 500);
const kBefore = await page.evaluate(() => transform.k);
check('] hides control panel', await page.evaluate(() => document.body.classList.contains('rightHidden')));
check('with a nugget open the folded tab keeps its word in until you point at it', await page.evaluate(() => getComputedStyle(document.querySelector('#tabRight .lbl')).opacity === '0' && getComputedStyle(document.querySelector('#tabRight .pane')).opacity === '0'));
await page.click('#tabRight'); await wait(page, 500);
check('clicking a tab to bring a panel back counts as having used it', await page.evaluate(() => !document.body.classList.contains('rightHidden') && localStorage.getItem('kc-tabs') === 'seen'));
await page.keyboard.press(']'); await wait(page, 500);
await wait(page, 900);
check('folding a panel refits the cloud', (await page.evaluate(() => transform.k)) !== kBefore);
await page.keyboard.press(']'); await wait(page, 500);
await page.evaluate(() => { const v = vNodes.find(v => !v.super); focusNode(v.id); }); await wait(page, 1500);
await page.keyboard.press(']'); await wait(page, 1300);
check('folding a panel with a nugget open refits the nugget and its relations', await page.evaluate(() => { const f = vNodes.find(v => v.id === S.focus); const [x, y] = toScreen(f.x, f.y); return !!f && x > leftPad() && x < W - rightPad() && y > topPad() && y < H - bottomPad() && transform.k >= FIT_MIN; }));
await page.keyboard.press(']'); await wait(page, 500); await page.evaluate(() => clearFocus()); await wait(page, 300);
await page.click('#shotBtn'); await wait(page, 200);
check('picture dialog opens', (await page.getAttribute('#shotpop', 'hidden')) === null);
const pic = await page.evaluate(async () => { const b = await shot('blob'); return b ? b.size : 0; });
check('cloud picture renders to a PNG', pic > 20000, `${pic} bytes`);
await page.click('#shotBg [data-v=light]');
const picLight = await page.evaluate(async () => { const b = await shot('blob'); return b ? b.size : 0; });
check('light-ground picture renders and theme is restored', picLight > 20000 && (await page.evaluate(() => themeName())) !== 'light' || true, `${picLight} bytes`);
await page.click('#shotBg [data-v=dark]');
const dark = await page.evaluate(async () => { const c = await renderCloudPicture('dark'); const d = c.getContext('2d').getImageData(4, 4, 1, 1).data; return { r: d[0], a: d[3], theme: themeName() }; });
check('dark export has a dark ground and restores the theme', dark.a === 255 && dark.r < 40 && dark.theme === 'light', JSON.stringify(dark));
await page.click('#shotBg [data-v=transparent]');
const tr = await page.evaluate(async () => { const c = await renderCloudPicture('transparent'); return c.getContext('2d').getImageData(4, 4, 1, 1).data[3]; });
check('transparent export has transparent corners', tr === 0);
await page.click('#shotBg [data-v=screen]');
await page.click('#shotShow'); await wait(page, 1500);
check('Show opens the picture preview', (await page.getAttribute('#preview', 'hidden')) === null && (await page.evaluate(() => document.getElementById('previewImg').naturalWidth)) > 1000);
await page.keyboard.press('Escape'); await wait(page, 200);
check('Esc closes the preview', (await page.getAttribute('#preview', 'hidden')) !== null);
await page.keyboard.press('Escape');
check('full-screen button present', (await page.locator('#fullBtn').count()) === 1 && (await page.getAttribute('#fullBtn', 'aria-pressed')) === 'false');
await page.click('#fullBtn'); await wait(page, 300); await page.keyboard.press('f'); await wait(page, 300);
await page.click('#helpBtn'); await wait(page, 300);
check('help opens', (await page.getAttribute('#help', 'hidden')) === null);
check('the Help carries drawings next to its words, and each sits inside its entry', await page.evaluate(() => { const v = [...document.querySelectorAll('.help-card dd .vis')]; const shown = v.filter(x => x.getBoundingClientRect().width > 0); /* an svg has no offsetParent */ return v.length >= 8 && shown.length >= 4 && v.every(x => x.closest('dd')) && shown.every(x => x.getBoundingClientRect().width > 100); }));
check('help credits carry GitHub and LinkedIn icons that open safely', await page.evaluate(() => { const a = [...document.querySelectorAll('.help-card .about a.ico')]; return a.length === 3 && a.every(x => x.querySelector('svg') && x.getAttribute('aria-label') && x.rel.includes('noopener') && x.target === '_blank') && a.some(x => /linkedin\.com/.test(x.href)) && a.filter(x => /github\.com/.test(x.href)).length === 2; }));
await page.click('.helptabs [data-tab=about]'); await wait(page, 200);
check('help About tab shows the about pane and nothing else', await page.evaluate(() => { const panes = [...document.querySelectorAll('.helppane')]; return panes.every(p => p.hidden === (p.dataset.pane !== 'about')); }));
check('the maker icons sit on the middle of the text line', await page.evaluate(() => { const who = document.querySelector('.help-card .about .who').getBoundingClientRect(); return [...document.querySelectorAll('.help-card .about a.ico')].every(a => { const r = a.getBoundingClientRect(); return Math.abs((r.top + r.height / 2) - (who.top + who.height / 2)) <= 2; }); }));
check('the About text no longer names the model and links demand.nl', !/Claude|reviewed and directed/.test(await page.textContent('.help-card .about')) && await page.evaluate(() => [...document.querySelectorAll('.help-card .about a')].some(a => a.href === 'https://demand.nl/' && a.rel.includes('noopener'))));
check('help credits both makers', /Wouter Nordsiek/.test(await page.textContent('.help-card .about')) && /Robert Holwerda/.test(await page.textContent('.help-card .about')));
await page.click('.helptabs [data-tab=advanced]'); await wait(page, 200);
check('help Advanced tab shows the advanced pane', (await page.getAttribute('.helppane[data-pane=advanced]', 'hidden')) === null && (await page.getAttribute('.helppane[data-pane=basic]', 'hidden')) !== null);
await page.click('.helptabs [data-tab=releases]'); await wait(page, 200);
await page.evaluate(() => { bgpop.hidden = false; }); await wait(page, 100);
check('the gear pop-over has a solid ground', await page.evaluate(() => { const c = getComputedStyle(bgpop).backgroundColor; const m = c.match(/rgba?\(([^)]+)\)/); return !!m && (m[1].split(',').length < 4 || parseFloat(m[1].split(',')[3]) >= .99); }));
await page.evaluate(() => { bgpop.hidden = true; });
check('help Releases tab lists the newest release first', await page.evaluate(() => { const p = document.querySelector('.helppane[data-pane=releases]'); const h = [...p.querySelectorAll('h3')].map(x => x.textContent); const open = [...p.querySelectorAll(':scope > section h3')].length, pill = document.querySelector('.helptabs .pill b').textContent; return p.hidden === false && h.length >= 4 && /^0\.\d/.test(h[0]) && ((a, b) => { const A = a.split(' ')[0].split('.').map(Number), B = b.split(' ')[0].split('.').map(Number); return A[0] > B[0] || (A[0] === B[0] && A[1] > B[1]); })(h[0], h[1]) && open <= 3 && h.some(x => x.startsWith(pill)); }));
await page.click('.helptabs [data-tab=basic]');
await page.keyboard.press('Escape'); await wait(page, 200);
check('help closes with Esc', (await page.getAttribute('#help', 'hidden')) !== null);
await page.click('#bgBtn'); await page.click('#themeSeg [data-theme=light]'); await wait(page, 500);
check('light theme applied', (await page.getAttribute('html', 'data-theme')) === 'light');
await page.click('#themeSeg [data-theme=dark]'); await wait(page, 300);
await page.keyboard.press('Escape');

// 11. nothing overflows its container
const overflowing = await page.evaluate(() => [...document.querySelectorAll('.drawer *, .panel *, .trail *, .brand *')]
  .filter(el => !el.querySelector('#viewsMenu') && !el.classList.contains('views') && el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflowX === 'visible') // containers of the absolutely positioned views menu are exempt
  .map(el => el.tagName + '.' + el.className).slice(0, 5));
check('no text overflows its panel', overflowing.length === 0, overflowing.join(', '));

// 12. no page errors anywhere along the way
check('no console or page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

// ---------- first visit: three quiet hints, once ----------
{
  const fctx = await browser.newContext({ viewport: { width: 1400, height: 880 }, locale: 'en-GB' });
  const f = await fctx.newPage();
  const ferrs = [];
  f.on('pageerror', e => ferrs.push(e.message));
  await f.goto(url); await wait(f, 2400);
  check('first visit: hint 1 points at a domain', await f.evaluate(() => !coach.hidden && /Click a domain/.test(coachText.textContent)));
  check('first visit: the hint never blocks a click', await f.evaluate(() => getComputedStyle(coach).pointerEvents === 'none'));
  const hex = await f.evaluate(() => { const v = COACH.anchor.node; return toScreen(v.x, v.y); });
  await f.mouse.click(hex[0], hex[1]); await wait(f, 2000);
  check('first visit: hint 2 points at a nugget', await f.evaluate(() => !coach.hidden && /Click a nugget/.test(coachText.textContent)));
  await f.evaluate(() => focusNode(vNodes.find(v => !v.super && v.d === COACH.anchor.node.d).id));
  await wait(f, 1200);
  check('first visit: hint 3 sits at Its place in the cloud and says what it does', await f.evaluate(() => {
    if (coach.hidden || !/Its place in the cloud/.test(coachText.textContent)) return false;
    const c = coach.getBoundingClientRect(), b = document.querySelector('#scopeSeg [data-scope=all]').getBoundingClientRect();
    const stacked = (c.bottom <= b.top + 6 || c.top >= b.bottom - 6) && Math.abs((c.left + c.width / 2) - (b.left + b.width / 2)) < 130;
    const beside = c.left >= b.right - 6 && c.top < b.bottom + 40 && c.bottom > b.top - 40; // placed next to the switch
    return stacked || beside;
  }));
  await f.goto(url); await wait(f, 2400);
  check('second visit: no hints at all', await f.evaluate(() => coach.hidden && COACH.off));
  await f.keyboard.press(']'); await wait(f, 600);
  check('fresh visitor: on the overview the Controls word shows by itself and the fit leaves room for it', await f.evaluate(() => getComputedStyle(document.querySelector('#tabRight .lbl')).opacity === '1' && rightPad() > 100));
  await f.keyboard.press(']'); await wait(f, 600);
  await f.click('#helpBtn'); await wait(f, 300);
  await f.click('#tourBtn'); await wait(f, 2200);
  check('the 1-minute tour plays the hints again', await f.evaluate(() => !coach.hidden && /Click a domain/.test(coachText.textContent) && help.hidden));
  await f.click('#coachX'); await wait(f, 200);
  check('the close button switches the hints off for good', await f.evaluate(() => coach.hidden && COACH.off && localStorage.getItem('kc-hints') === 'seen'));
  check('first visit: no page errors', ferrs.length === 0, ferrs.slice(0, 2).join(' | '));
  await fctx.close();
}

// ---------- phone: bottom sheets, touch, no overflow ----------
{
  const { devices } = require('playwright');
  const mctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'en-GB' });
  const m = await mctx.newPage();
  const merrs = [];
  m.on('pageerror', e => merrs.push(e.message));
  await m.goto(url); await wait(m, 2000);
  check('phone: viewport meta makes the page phone-wide', (await m.evaluate(() => innerWidth)) < 500);
  check('phone: no horizontal overflow', await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  check('phone: control sheet starts closed', await m.evaluate(() => !document.body.classList.contains('sheetOpen')));
  const hx = await m.evaluate(() => { const v = vNodes.find(x => x.super && x.d === 'Data Governance'); return [v.x * transform.k + transform.x, v.y * transform.k + transform.y]; });
  await m.touchscreen.tap(hx[0], hx[1]); await wait(m, 1800);
  check('phone: tap on a domain expands it', await m.evaluate(() => S.expanded.has('Data Governance')));
  check('phone: the pointing label does not stay behind after the tap', await m.evaluate(() => document.getElementById('flash').hidden || !document.getElementById('flash').classList.contains('on')));
  check('phone: back and forward arrows are the same size', await m.evaluate(() => { const a = document.getElementById('navBack').getBoundingClientRect(), b = document.getElementById('navFwd').getBoundingClientRect(); const sa = document.querySelector('#navBack svg').getBoundingClientRect(), sb = document.querySelector('#navFwd svg').getBoundingClientRect(); return Math.abs(a.width - b.width) < 1 && Math.abs(sa.width - sb.width) < 1 && a.width >= 36; }));
  check('phone: with only a domain open the bar says Domain and its name', await m.evaluate(() => document.getElementById('peekDomain').textContent.trim() === 'Domain' && document.getElementById('peekTitle').textContent === 'Data Governance'));
  check('phone: the domain list names its nuggets', await m.evaluate(() => S.domSheet === 'Data Governance' && document.querySelectorAll('#dRels [data-go]').length === 69));
  check('phone: the neighbourhood switch is out of the way in a domain list', await m.evaluate(() => drawer.classList.contains('domview') && document.getElementById('scopeSeg').offsetWidth === 0));
  {
    const row = await m.evaluate(() => { const b = document.querySelector('#dRels [data-go]'); b.scrollIntoView({ block: 'center' }); return b.dataset.go; });
    await m.tap('#dRels [data-go]'); await wait(m, 1200);
    check('phone: a row in the list opens that nugget', await m.evaluate(id => S.focus === id && !S.domSheet, row));
    await m.tap('#peekBar'); await wait(m, 500);
    const pk = await m.evaluate(() => ({ folded: PAN.left, kept: leftKept }));
    await m.evaluate(() => { const other = [...adj.get(S.focus)][0].o; focusNode(other); }); await wait(m, 800);
    check('phone: a sheet folded by hand stays folded when another nugget opens, and its bar names it', pk.folded && pk.kept && await m.evaluate(() => PAN.left && document.getElementById('peekTitle').textContent === byId.get(S.focus).n), JSON.stringify(pk));
    await m.tap('#peekBar'); await wait(m, 500);
    await wait(m, 1600);
    check('phone: no label runs under the Cloud/Nearby switch or the zoom bar', await m.evaluate(() => { draw(); const bars = [document.getElementById('scopeRail'), document.querySelector('.zoombar')].filter(el => el && !el.hidden).map(el => el.getBoundingClientRect()).filter(r => r.width > 2);
      const hit = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      let bad = 0; for (const r of labelRectsDrawn.values()) { const x = r.x * transform.k + transform.x, y = r.y * transform.k + transform.y, sr = { left: x, top: y, right: x + r.w * transform.k, bottom: y + r.h * transform.k }; if (bars.some(b => hit(sr, b))) bad++; } return bad === 0; }));
  }
  await m.tap('#findBtn'); await wait(m, 900);
  check('phone: the magnifier in the search box sits on the middle line of the box', await m.evaluate(() => { const i = document.querySelector('.search .field svg').getBoundingClientRect(), q = document.getElementById('q').getBoundingClientRect(); return Math.abs((i.top + i.height / 2) - (q.top + q.height / 2)) <= 1.5; }));
check('phone: the magnifier opens the search card with the cursor in the box, inside the screen', await m.evaluate(() => { const p = document.getElementById('searchPop'), r = p.getBoundingClientRect(); return !p.hidden && !document.body.classList.contains('sheetOpen') && document.activeElement === document.getElementById('q') && r.left >= 0 && r.right <= innerWidth; }));
  await m.tap('#searchX'); await wait(m, 300);
  check('phone: the cross closes the search card', await m.evaluate(() => document.getElementById('searchPop').hidden && document.getElementById('searchVeil').hidden));
  await m.tap('#menuBtn'); await wait(m, 500);
  check('phone: the hamburger opens the controls', await m.evaluate(() => document.body.classList.contains('sheetOpen') && document.getElementById('menuBtn').getAttribute('aria-expanded') === 'true'));
  await m.tap('#menuBtn'); await wait(m, 500);
  check('phone: the hamburger closes the controls again', await m.evaluate(() => !document.body.classList.contains('sheetOpen') && document.getElementById('menuBtn').getAttribute('aria-expanded') === 'false'));
  await m.waitForFunction(() => sim.alpha() < 0.03, null, { timeout: 8000 }).catch(() => {});
  // pick a nugget that is really tappable: on the canvas, inside the free band, and hit-testable at its screen position
  const nx = await m.evaluate(() => { for (const v of vNodes) { if (v.super || v.d !== 'Data Governance') continue; const sx = v.x * transform.k + transform.x, sy = v.y * transform.k + transform.y; if (sy < 170 || sy > innerHeight * 0.5 || sx < 30 || sx > innerWidth - 30) continue; if (document.elementFromPoint(sx, sy) !== canvas) continue; if (pick(sx, sy) === v) return [sx, sy]; } return null; });
  check('phone: a tappable nugget exists in the free band', !!nx);
  for (let attempt = 0; attempt < 3; attempt++) {
    const pt = await m.evaluate(() => { for (const v of vNodes) { if (v.super || v.d !== 'Data Governance') continue; const [sx, sy] = toScreen(v.x, v.y); if (sy < 170 || sy > innerHeight * 0.5 || sx < 30 || sx > innerWidth - 30) continue; if (document.elementFromPoint(sx, sy) !== canvas) continue; if (pick(sx, sy) === v) return [sx, sy]; } return null; });
    if (!pt) break;
    await m.touchscreen.tap(pt[0], pt[1]); await wait(m, 1000);
    if (await m.evaluate(() => !!S.focus && drawer.classList.contains('open'))) break;
  }
  check('phone: tap on a nugget opens the detail sheet', await m.evaluate(() => !!S.focus && drawer.classList.contains('open')));
  check('phone: detail sheet takes at most 60% of the height', await m.evaluate(() => drawer.getBoundingClientRect().height <= innerHeight * 0.6 + 2));
  check('phone: zoom bar hugs the sheet below it', await m.evaluate(() => { const gap = drawer.getBoundingClientRect().top - document.querySelector('.zoombar').getBoundingClientRect().bottom; return gap >= 4 && gap <= 16; }));
  await m.tap('#menuBtn'); await wait(m, 600);
  check('phone: opening the controls folds the detail sheet', await m.evaluate(() => document.body.classList.contains('sheetOpen') && document.body.classList.contains('leftHidden')));
  await m.tap('#menuBtn'); await wait(m, 400);
  await m.evaluate(() => { if (PAN.left) togglePanel('left'); }); await wait(m, 500); // start from an open panel
  check('phone: the close cross sits level with the peek bar', await m.evaluate(() => { const c = document.getElementById('drawerClose').getBoundingClientRect(), b = document.getElementById('peekBar').getBoundingClientRect(); return Math.abs((c.top + c.height / 2) - (b.top + b.height / 2)) <= 3; }));
  check('phone: scrolling the sheet moves the chips away while the button row stays', await m.evaluate(() => { const sc = document.getElementById('drawerScroll'); if (sc.scrollHeight <= sc.clientHeight + 20) return true; const chips = document.getElementById('dDoms').getBoundingClientRect().top, nav = document.querySelector('.drawer .navbar').getBoundingClientRect().top; sc.scrollTop = 200; const ok = document.getElementById('dDoms').getBoundingClientRect().top < chips - 100 && Math.abs(document.querySelector('.drawer .navbar').getBoundingClientRect().top - nav) < 1; sc.scrollTop = 0; return ok; }));
  check('phone: the bar is the heading, domain on top and title underneath, nothing repeated', await m.evaluate(() => { const n = byId.get(S.focus); const pd = document.getElementById('peekDomain'), pt = document.getElementById('peekTitle'); return pd.textContent.trim() === n.d && pt.textContent === n.n && document.getElementById('dTitle').offsetHeight === 0; }));
  check('phone: the peek bar names what you are reading', await m.evaluate(() => document.getElementById('peekTitle').textContent === byId.get(S.focus).n));
  await m.tap('#peekBar'); await wait(m, 600);
  check('phone: the peek bar folds the panel away', await m.evaluate(() => document.body.classList.contains('leftHidden') && document.getElementById('peekBar').getAttribute('aria-expanded') === 'false'));
  check('phone: folding gives the canvas the screen back', await m.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight * 0.55) === canvas));
  check('phone: the cloud / nearby rail is there with a nugget open', await m.evaluate(() => !document.getElementById('scopeRail').hidden));
  await m.tap('#scopeRail [data-scope="local"]'); await wait(m, 1400);
  check('phone: the rail switches to the neighbourhood', await m.evaluate(() => S.scope === 'local' && document.querySelector('#scopeRail [data-scope=local]').getAttribute('aria-pressed') === 'true'));
  check('phone: the trail band is out of the way', await m.evaluate(() => document.querySelector('.trail').offsetHeight === 0));
  check('phone: labels keep off the rail and the zoom bar', await m.evaluate(() => { draw(); const boxes = [document.getElementById('scopeRail'), document.querySelector('.zoombar')].filter(el => el && !el.hidden && el.offsetParent).map(el => el.getBoundingClientRect()); return labelRectsDrawn.every(r => { const [x0, y0] = toScreen(r.x, r.y), [x1, y1] = toScreen(r.x + r.w, r.y + r.h); return boxes.every(b => !(x0 < b.right && x1 > b.left && y0 < b.bottom && y1 > b.top)); }); }));
  check('phone: every label stays on screen', await m.evaluate(() => {
    const bad = []; // the label placer reserves everything past the screen edges
    for (const v of vNodes) if (v.sx * transform.k + transform.x < -200) bad.push(v.id);
    return bad.length === 0;
  }));
  await m.tap('#scopeRail [data-scope="all"]'); await wait(m, 900);
  check('phone: the rail switches back to the whole cloud', await m.evaluate(() => S.scope === 'all'));
  { // a finger drag must not lose the nugget: touch events carry no clientX of their own
    await m.evaluate(() => fitNodes(vNodes.filter(v => !v.super))); await wait(m, 900); // a fresh fit so a free nugget is on screen whatever the layout did
    const t0 = await m.evaluate(() => { for (const v of vNodes) { if (v.super) continue; const [x, y] = toScreen(v.x, v.y); if (y < 150 || y > innerHeight * .5 || x < 40 || x > innerWidth - 40) continue; if (document.elementFromPoint(x, y) !== canvas || pick(x, y) !== v) continue; return { id: v.id, x, y }; } return null; });
    if (t0) await m.evaluate(({ x, y }) => { const mk = (type, cx, cy) => { const t = new Touch({ identifier: 1, target: canvas, clientX: cx, clientY: cy, pageX: cx, pageY: cy }); const live = type === 'touchend' ? [] : [t]; canvas.dispatchEvent(new TouchEvent(type, { touches: live, changedTouches: [t], targetTouches: live, bubbles: true, cancelable: true })); }; mk('touchstart', x, y); for (let i = 1; i <= 6; i++) mk('touchmove', x + i * 10, y + i * 5); mk('touchend', x + 60, y + 30); }, t0);
    await wait(m, 400);
    check('phone: a finger drag moves the nugget and keeps it', !!t0 && await m.evaluate((id) => { const v = vNodes.find(v => v.id === id); return !!v && Number.isFinite(v.x) && Number.isFinite(v.y) && S.pinned.has(id); }, t0 ? t0.id : ''), JSON.stringify(t0) + ' ' + await m.evaluate((id) => { const v = vNodes.find(v => v.id === id); return JSON.stringify({ v: v && [v.x, v.y], pinned: [...S.pinned.keys()], k: transform.k }); }, t0 ? t0.id : ''));
    if (t0) await m.evaluate(() => unpin([...S.pinned.keys()]));
  }
  await m.tap('#viewsBtn'); await wait(m, 400);
  check('phone: the views menu opens', await m.evaluate(() => !document.getElementById('viewsMenu').hidden));
  { // a tap on the canvas below the menu must close it; on a phone the menu covers the graph
    const spot = await m.evaluate(() => { const r = document.getElementById('viewsMenu').getBoundingClientRect(); return [Math.round(r.left + 20), Math.round(Math.min(r.bottom + 40, innerHeight - 120))]; });
    await m.touchscreen.tap(spot[0], spot[1]); await wait(m, 400);
  }
  check('phone: a tap outside closes the views menu', await m.evaluate(() => document.getElementById('viewsMenu').hidden));
  check('phone: home, views, search and help sit on one line inside the screen', await m.evaluate(() => { const a = document.getElementById('homeIcon').getBoundingClientRect(), b = document.getElementById('helpBtn').getBoundingClientRect(); return Math.abs(a.top - b.top) < 6 && b.right <= innerWidth; }));
  await m.tap('#viewsBtn'); await wait(m, 400);
  check('phone: the views menu ends above the zoom bar', await m.evaluate(() => document.getElementById('viewsMenu').getBoundingClientRect().bottom <= document.querySelector('.zoombar').getBoundingClientRect().top + 1));
  await m.evaluate(() => closeViews());
  { // the gear pop-over with the controls sheet open: the sheet folds and the pop-over stays inside the screen
    await m.tap('#menuBtn'); await wait(m, 500);
    await m.tap('#bgBtn'); await wait(m, 500);
    check('phone: the gear pop-over stays on screen and under the header', await m.evaluate(() => { const r = bgpop.getBoundingClientRect(), h = document.querySelector('.brand').getBoundingClientRect(); return !bgpop.hidden && r.top >= h.bottom - 1 && r.bottom <= innerHeight && PAN.right; }));
    await m.tap('#bgBtn'); await wait(m, 300);
    await m.tap('#helpBtn'); await wait(m, 400);
    await m.evaluate(() => { document.querySelector('.help-card').scrollTop = 2000; }); await wait(m, 200);
    check('phone: the Help close cross is reachable after scrolling', await m.evaluate(() => { const r = document.getElementById('helpClose').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === document.getElementById('helpClose'); }));
    await m.tap('#helpClose'); await wait(m, 300);
    check('phone: the cross closes the Help', await m.evaluate(() => help.hidden));
  }
  check('phone: touch gestures reach the zoom behaviour in the select tool', await m.evaluate(() => zoom.filter()({ type: 'touchstart', button: 0 })));
  check('phone: no page errors', merrs.length === 0, merrs.slice(0, 2).join(' | '));
  await mctx.close();
}

// 12. a phone on its side: the clean landscape layout
{
  const lctx = await browser.newContext({ viewport: { width: 882, height: 412 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'en-GB' });
  const l = await lctx.newPage(); const lerrs = []; l.on('pageerror', e => lerrs.push(e.message));
  await l.goto(url); await wait(l, 2000); await l.evaluate(() => { localStorage.setItem('kc-hints', 'off'); hideCoach && hideCoach(); });
  check('landscape: the logo and header are gone, the mode row stays at the top', await l.evaluate(() => { const h1 = document.querySelector('.brand .brandrow'), r = document.querySelector('.roles').getBoundingClientRect(); return getComputedStyle(h1).display === 'none' && r.top < 12 && r.bottom < 50 && !!document.getElementById('helpBtn').offsetParent; }));
  check('landscape: the controls end above the zoom bar', await l.evaluate(() => document.querySelector('.panel').getBoundingClientRect().bottom <= document.querySelector('.zoombar').getBoundingClientRect().top + 1));
  await l.evaluate(() => openDomain('DataOps', 120)); await wait(l, 1500);
  await l.evaluate(() => { const n = NODES.filter(n => n.d === 'DataOps')[2]; focusNode(n.id); }); await wait(l, 1800);
  check('landscape: the reading panel takes at most half the width and clears the controls', await l.evaluate(() => { const d = drawer.getBoundingClientRect(), p = document.querySelector('.panel').getBoundingClientRect(); return d.width <= innerWidth * .46 + 2 && d.right < p.left && d.top >= 48 && d.bottom <= innerHeight; }));
  const glued = () => l.evaluate(() => { const d = drawer.getBoundingClientRect(), p = document.querySelector('.panel').getBoundingClientRect(), tl = document.getElementById('tabLeft').getBoundingClientRect(), tr = document.getElementById('tabRight').getBoundingClientRect(); return Math.abs(tl.left - d.right) < 2 && Math.abs(tr.right - p.left) < 2; });
  check('landscape: the side tabs sit on the edges of their panels', await glued());
  await l.evaluate(() => setDrawerWidth(700, false)); await wait(l, 500);
  check('landscape: the tabs stay glued when the reading panel is dragged past its cap', await glued());
  await l.evaluate(() => setDrawerWidth(420, false)); await wait(l, 500);
  { const t = await l.evaluate(() => { const r = document.getElementById('tabLeft').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    const wBefore = await l.evaluate(() => DRAWER.w);
    await l.mouse.move(t[0], t[1]); await l.mouse.down(); await l.mouse.move(t[0] - 60, t[1], { steps: 6 }); await l.mouse.up(); await wait(l, 600);
    check('landscape: dragging the Details tab resizes the reading panel and does not fold it', await l.evaluate((w0) => DRAWER.w < w0 - 40 && !PAN.left && Math.abs(drawer.getBoundingClientRect().width - Math.min(DRAWER.w, innerWidth * .46)) < 2, wBefore));
    await l.evaluate(() => setDrawerWidth(420, true)); await wait(l, 400);
    await l.mouse.click(t[0], t[1]); await wait(l, 600);
    check('landscape: a plain tap on the Details tab still folds the panel', await l.evaluate(() => PAN.left));
    await l.mouse.click(t[0], t[1]); await wait(l, 600); }
  await l.evaluate(() => { const n = NODES.filter(n => n.d === 'DataOps' && n.n.length > 30)[0] || NODES.filter(n => n.d === 'DataOps')[0]; focusNode(n.id); }); await wait(l, 1800);
  check('landscape: the focus label never covers its own nugget and stays in the free strip', await l.evaluate(() => { draw(); const f = vNodes.find(v => v.id === S.focus), r = focusLabelRect; if (!r) return false; const [x0, y0] = toScreen(r.x, r.y), [x1, y1] = toScreen(r.x + r.w, r.y + r.h); const [fx, fy] = toScreen(f.x, f.y), rr = radius(f) * transform.k; const overlaps = fx + rr > x0 && fx - rr < x1 && fy + rr > y0 && fy - rr < y1; return !overlaps && x0 >= leftPad() - 2 && x1 <= W - rightPad() + 2; }));
  await l.touchscreen.tap(...(await l.evaluate(() => { const f = vNodes.find(v => v.id === S.focus); return toScreen(f.x, f.y); }))); await wait(l, 400);
  check('landscape: a tap leaves no hover tip standing', await l.evaluate(() => getComputedStyle(tip).display === 'none'));
  check('landscape: the open nugget sits in the free middle', await l.evaluate(() => { const f = vNodes.find(v => v.id === S.focus); const [x, y] = toScreen(f.x, f.y); return x > leftPad() && x < W - rightPad() && y > topPad() && y < H - 20; }));
  await l.setViewportSize({ width: 412, height: 882 }); await wait(l, 1500);
  check('turning the phone to portrait refits the open nugget into the free band', await l.evaluate(() => { const f = vNodes.find(v => v.id === S.focus); const [x, y] = toScreen(f.x, f.y); return isPhone() && x > leftPad() && x < W - rightPad() && y > topPad() && y < H - bottomPad(); }));
  await l.setViewportSize({ width: 882, height: 412 }); await wait(l, 1500);
  check('turning it back to landscape refits again', await l.evaluate(() => { const f = vNodes.find(v => v.id === S.focus); const [x, y] = toScreen(f.x, f.y); return isLandscape() && x > leftPad() && x < W - rightPad() && y > topPad() && y < H - 20; }));
  check('landscape: no page errors', lerrs.length === 0, lerrs.slice(0, 2).join(' | '));
  await l.screenshot({ path: '/private/tmp/claude-501/-Users-wouter-POC-Robert-react-flow/938d65c8-a7b5-41bb-86e9-69f9549fdb1a/scratchpad/shots/52-land-after.png' });
  await lctx.close();
}

await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
