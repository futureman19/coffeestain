// Use real wall time and a second, short token island to exercise completion.
function timer({all,text,style}) {
  const content = [text(),...all('svg text').map(e=>e.textContent)].join(' ');
  const match = content.match(/\b(\d+):([0-5]\d)\b/);
  const rings = all('circle,path,.ring,[role=progressbar],div').filter(el=>{
    const s=style(el), box=el.getBoundingClientRect();
    return Math.min(box.width,box.height)>30 && (s.backgroundImage.includes('conic-gradient') ||
      (s.stroke!=='none' && s.stroke!=='transparent' && parseFloat(s.strokeWidth)>0 && Number(s.strokeOpacity)>0));
  });
  const css = rings.map(el=>style(el));
  return { content, seconds:match ? Number(match[1])*60+Number(match[2]) : null,
    buttons:all('button').map(b=>b.innerText.toLowerCase().trim()),
    paint:css.map(s=>s.stroke+s.backgroundImage).join(),
    progress:css.map(s=>s.strokeDashoffset+s.strokeDasharray+s.backgroundImage).join(),
    pulses:document.getAnimations().filter(a=>a.effect.getTiming().iterations===2).length };
}
export default async function brew({visit,check,data,bytes}) {
  const duration = data.duration_seconds ?? 240;
  check(bytes<=16384, 'Keep the entire timer file within 16 KB.');
  check(duration===240 && data.done_label==='bloom', 'Embed the supplied duration and done label in the tokens JSON script.');
  await visit(async ({read,click,sleep,theme,reload,saved})=>{
    const initial = await read(timer);
    check(initial.seconds===duration, 'Show the default duration as minutes and two digit seconds.');
    check(initial.paint, 'Draw a visible circular countdown ring.');
    check(initial.buttons.includes('start') && initial.buttons.includes('reset'), 'Use real Start and Reset buttons.');
    await theme();
    const themed = await read(timer);
    check(themed.paint!==initial.paint && themed.paint.includes('18, 72, 252'), 'Apply the theme accent to the progress ring when the theme changes.');
    await click(/start/i);
    await sleep(1400);
    const running = await read(timer);
    check(running.buttons.includes('pause') && !running.buttons.includes('start'), 'Change Start to Pause while running.');
    check(running.seconds===duration-1, 'Count down one second per second after Start.');
    check(running.progress && running.progress!==themed.progress, 'Deplete the ring as the countdown advances.');
    await click(/pause/i);
    const paused = await read(timer);
    await sleep(1150);
    check(paused.buttons.includes('start') && !paused.buttons.includes('pause'), 'Change Pause back to Start when paused.');
    check(paused.seconds>0 && paused.seconds===running.seconds && (await read(timer)).seconds===paused.seconds, 'Freeze the remaining time when paused.');
    check(await saved(), 'Save elapsed time and running status through the bridge.');
    await reload();
    const restored = await read(timer);
    check(restored.seconds>0 && restored.seconds<duration && restored.seconds===paused.seconds && restored.buttons.includes('start'), 'Restore paused time and the Start label after reload.');
    await click(/start/i);
    await sleep(1200);
    const before = await read(timer);
    await reload();
    const resumed = await read(timer);
    await sleep(1300);
    const later = await read(timer);
    check(resumed.buttons.includes('pause') && resumed.seconds>0 && resumed.seconds<=before.seconds && later.seconds>0 && later.seconds<resumed.seconds,
      'Restore a running timer with Pause visible and resume ticking after reload.');
    await click(/reset/i); await sleep(1100);
    const reset = await read(timer);
    check(reset.seconds===duration && reset.buttons.includes('start') && reset.progress===initial.progress, 'Reset to a stopped full ring with the initial time and Start label.');
  });
  for (const reduced of [false,true]) {
    await visit(async ({read,click,sleep,logs})=>{
      await click(/start/i);
      let pulses = 0;
      for (let i=0; i<24; i++) {
        await sleep(100);
        pulses = Math.max(pulses,(await read(timer)).pulses);
      }
      check((await read(timer)).content.toLowerCase().includes('bloom'), reduced ? 'Show bloom at completion under reduced motion.' : 'Finish at the token duration and display bloom.');
      if (reduced) check(!pulses,'Disable the finish pulses under reduced motion.');
      else {
        check(pulses,'Pulse the ring twice at completion.');
        check((await logs()).filter(l=>l==='[info] brew complete').length===1, 'Log brew complete at info level exactly once when finished.');
      }
    },{reduced,tokens:{...data,duration_seconds:2}});
  }
}
