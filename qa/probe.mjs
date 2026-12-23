// Run after containment, never instead of it. No candidate text enters feedback.
import { readFileSync, writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sandbox } from './sandbox-run.mjs';

export function tokensOf(html) {
  const island = /<script\b(?=[^>]*\bid=["']tokens["'])(?=[^>]*type=["']application\/json["'])[^>]*>([\s\S]*?)<\/script>/i.exec(html);
  let data;
  try { data = JSON.parse(island?.[1]); } catch { /* missing or invalid */ }
  return {
    data: data || {},
    replace(next) {
      if (!island) return html;
      const start = island.index + island[0].indexOf('>') + 1;
      return html.slice(0, start) + JSON.stringify(next).replaceAll('<', '\\u003c') + html.slice(start + island[1].length);
    },
  };
}
export const feedback = checks => checks.filter(c => !c.ok).map(c => c.message);

// Recreate helpers on each evaluation, including after a real frame reload.
function helpers() {
  const visible = el => el.checkVisibility({opacityProperty:true, visibilityProperty:true}) &&
    el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  const all = selector => Array.from(document.querySelectorAll(selector)).filter(visible);
  const text = () => document.body.innerText.trim();
  const style = el => el ? getComputedStyle(el) : {};
  const buttons = () => all('button, [role=button], label, input[type=button]');
  const label = el => [el.innerText, el.getAttribute('aria-label'), el.value].filter(Boolean).join(' ').trim();
  return { all, text, style, buttons, label, visible };
}

function tools({ evaluate, host, sleep, input }) {
  const read = (fn, arg) => evaluate(`(${fn})((${helpers})(),${JSON.stringify(arg)})`);
  const click = async pattern => {
    const clicked = await read(({buttons,label}, source) => {
      const el = buttons().find(b => new RegExp(source,'i').test(label(b)));
      if (!el || el.disabled) return false;
      (el.control || el).click(); return true;
    }, pattern.source);
    await sleep(60);
    return clicked;
  };
  const theme = async () => {
    await host(`send({type:'THEME_RESPONSE',payload:{theme:'light',tokens:{...TOKENS,'--accent':'#1248fc','--green':'#22ca55'}}})`);
    await sleep(350);
  };
  const reload = async () => {
    await host('window.__qa.loaded=false');
    await evaluate('location.reload()');
    for (let i=0; i<80; i++) {
      await sleep(50);
      if (await host('window.__qa.loaded')) { await sleep(180); return; }
    }
    throw Error('Frame reload timed out');
  };
  const hover = async on => {
    const [x,y] = await host('(()=>{const r=slot.getBoundingClientRect();return [r.left+40,r.top+18]})()');
    // Move off the ticker within the OOPIF before crossing the site boundary.
    await input({type:'mouseMoved', x, y:on?y:y+100});
    if (!on) await input({type:'mouseMoved',x:12,y:90});
    await sleep(60);
  };
  return { read, host, sleep, click, theme, reload, hover,
    logs: () => host(`window.__qa.logs.filter(l=>l.startsWith('[info]'))`),
    saved: async () => {
      const value = await host(`state.get('slot')`);
      try { return JSON.parse(value); } catch { return null; }
    },
  };
}

export async function probe(id, file) {
  if (!/^CS-00[1-6]$/.test(id)) throw Error('Expected CS-001 through CS-006');
  const { default: spec } = await import(`./probes/${id}.mjs`);
  const html = readFileSync(file, 'utf8');
  const { data, replace } = tokensOf(html);
  const checks = [];
  const check = (ok,message) => checks.push({ok:!!ok,message});
  const dir = mkdtempSync(join(process.env.QA_REPORTS || join(import.meta.dirname,'reports'), 'probe-'));
  let clean = true, index = 0;
  async function visit(drive, { reduced = false, tokens } = {}) {
    const widget = join(dir,'candidate.html');
    writeFileSync(widget, tokens ? replace(tokens) : html);
    const result = await sandbox({widget, name:`${id}-${++index}`, reduced, drive: async session => {
      const api = tools(session);
      if (reduced && !await api.read(() => matchMedia('(prefers-reduced-motion: reduce)').matches)) {
        throw Error('Reduced motion emulation failed');
      }
      await drive(api);
    }});
    clean &&= result.pass;
  }
  try {
    await spec({visit, check, data, bytes:Buffer.byteLength(html)});
    check(clean, 'Complete the theme handshake and run without browser errors on load and during interaction.');
    return { id, checks, failures:feedback(checks) };
  } finally { rmSync(dir,{recursive:true,force:true}); }
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  probe(process.argv[2],process.argv[3]).then(({failures}) => {
    for (const line of failures) console.log(line);
    process.exitCode = failures.length ? 1 : 0;
  }).catch(error => { console.error(error); process.exitCode = 2; });
}
