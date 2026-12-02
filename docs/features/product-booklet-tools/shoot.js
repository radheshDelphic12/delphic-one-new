// usage: node shoot.js plan.json outDir   plan = [{org:'delphic', path:'/x', file:'a.png', wait:1500, full:false, click:'text'}]
const { chromium } = require('playwright-core');
const fs = require('fs');
const BASE = process.env.BASE || 'http://localhost:5173';
const API = 'http://localhost:4000/api/v1';
const EXE = require('path').join(process.env.LOCALAPPDATA, 'ms-playwright', 'chromium-1255', 'chrome-win64', 'chrome.exe');
const plan = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const out = process.argv[3]; fs.mkdirSync(out, { recursive: true });
(async () => {
  const lr = await (await fetch(API + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: process.env.E, password: process.env.P }) })).json();
  const d = lr.data; const memberships = d.memberships || [];
  const orgId = (slug) => memberships.find((m) => m.org.slug === slug)?.org_id;
  const browser = await chromium.launch({ executablePath: EXE, headless: true });
  const tokens = {};
  async function tok(slug) {
    if (tokens[slug]) return tokens[slug];
    const r = await (await fetch(API + '/auth/switch-org', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + d.access_token }, body: JSON.stringify({ org_id: orgId(slug) }) })).json();
    return (tokens[slug] = { a: r.data.access_token, r: r.data.refresh_token, o: orgId(slug) });
  }
  const ctxs = {};
  async function page(slug) {
    if (ctxs[slug]) return ctxs[slug];
    const t = await tok(slug);
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
    await ctx.addInitScript((t) => { try { sessionStorage.setItem('access_token', t.a); sessionStorage.setItem('refresh_token', t.r); sessionStorage.setItem('active_org_id', t.o); localStorage.setItem('access_token', t.a); localStorage.setItem('refresh_token', t.r); localStorage.setItem('active_org_id', t.o); } catch (e) {} }, t);
    const p = await ctx.newPage(); return (ctxs[slug] = p);
  }
  for (const s of plan) {
    try {
      const p = await page(s.org);
      await p.goto(BASE + s.path, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {});
      if (s.run) { await new (Object.getPrototypeOf(async function(){}).constructor)('p', s.run)(p).catch((e)=>console.log('run err', e.message.split(String.fromCharCode(10))[0])); }
      if (s.click) { await p.waitForTimeout(2500); await p.getByRole('tab', { name: s.click }).first().click({ timeout: 4000 }).catch(async () => { await p.getByText(s.click, { exact: true }).first().click({ timeout: 4000 }).catch(() => console.log('noclick', s.click)); }); await p.waitForTimeout(2500); }
      await p.waitForTimeout(s.wait || 3500);
      if (s.scroll) { await p.evaluate((y) => { const m = document.querySelector('main') || document.scrollingElement; (m.scrollTop !== undefined) && (m.scrollTop = y); window.scrollTo(0, y); }, s.scroll); await p.waitForTimeout(600); }
      await p.evaluate(() => { document.querySelectorAll('div,section').forEach((el) => { if (el.children.length < 6 && /^Group admin view - you are working in/.test((el.textContent || '').trim()) && el.textContent.length < 200) el.style.display = 'none'; }); }).catch(()=>{});
      await p.waitForTimeout(300);
      await p.screenshot({ path: out + '/' + s.file, fullPage: !!s.full });
      console.log('ok', s.file, p.url().replace(BASE, ''));
    } catch (e) { console.log('FAIL', s.file, e.message.split('\n')[0]); }
  }
  await browser.close();
})();
