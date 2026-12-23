import { sandbox } from '../../qa/sandbox-run.mjs';

// A separate, unscored visit after containment. Never send candidate DOM text
// to the model: accept only bounded numeric values and booleans from the frame.
export async function observe(widget, { id, checks }) {
  const index = checks.findIndex(c => !c.ok);
  const verdict = `check ${index + 1}/${checks.length}=false`;
  if (!['CS-001', 'CS-003', 'CS-006'].includes(id)) return verdict;
  const readings = [];
  await sandbox({ widget, name: 'observation', drive: async ({ evaluate, sleep }) => {
    async function snapshot(phase) {
      const fields = {
        'CS-001': { heightPx: 'document.body.scrollHeight', widthPx: 'document.body.scrollWidth',
          animations: 'document.getAnimations().length', rings: 'document.querySelectorAll(".ring,circle").length',
          transparent: 'getComputedStyle(document.body).backgroundColor==="rgba(0, 0, 0, 0)"' },
        'CS-003': { circles: 'document.querySelectorAll("svg circle").length',
          radius: 'arc?.r.baseVal.value', offset: 'arc && parseFloat(getComputedStyle(arc).strokeDashoffset)',
          ready: 'document.body.textContent.includes("READY TO SHIP") && [...document.querySelectorAll("svg text")].some(t=>t.textContent.includes("READY TO SHIP"))' },
        'CS-006': { seconds: 'time ? Number(time[1])*60+Number(time[2]) : null',
          buttons: 'document.querySelectorAll("button").length', paintedArcs: 'arcs.length' },
      }[id];
      const values = await evaluate(`(()=>{
        const time=document.body.innerText.match(/\\b(\\d+):([0-5]\\d)\\b/);
        const arcs=[...document.querySelectorAll('circle,path,.ring,div,[role=progressbar]')].filter(el=>{
          const css=getComputedStyle(el), r=el.getBoundingClientRect();
          return Math.min(r.width,r.height)>30 && (css.backgroundImage.includes('conic-gradient') ||
            (css.stroke!=='none' && css.stroke!=='transparent' && parseFloat(css.strokeWidth)>0 && Number(css.strokeOpacity)>0));
        });
        const arc=[...document.querySelectorAll('svg circle')].find(c=>getComputedStyle(c).strokeDasharray!=='none');
        return [${Object.values(fields).join(',')}];
      })()`);
      readings.push(phase + ': ' + Object.keys(fields).map((key, i) => {
        const v = values?.[i];
        return `${key}=${typeof v === 'boolean' || Number.isFinite(v) ? v : 'missing'}`;
      }).join(', '));
    }
    await snapshot('load');
    if (id === 'CS-006' && await evaluate(`(()=>{
      const b=[...document.querySelectorAll('button')].find(el=>/start/i.test(el.innerText));
      if (!b || b.disabled) return false;
      b.click(); return true;
    })()`)) {
      await sleep(1400);
      await snapshot('1.4s after Start');
    }
  }});
  return `${verdict}; separate sample ${readings.join('; ')}`;
}
