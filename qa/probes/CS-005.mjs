function pipeline({all,style,text,label}) {
  const gates = all('.gate,[data-gate],li,article');
  const colors = gates.map(el=>[el,...el.querySelectorAll('svg,path,span,div')].flatMap(e=>{
    const css=style(e);
    return [css.color,css.stroke,css.backgroundColor,css.borderTopColor];
  }));
  const has = pattern => colors.map(list=>list.some(c=>pattern.test(c)));
  const run = all('button').find(el=>/run/i.test(label(el)));
  return { text:text(), green:has(/127, 176, 105|34, 202, 85|0, 128, 0/), red:has(/192, 86, 79|255, 0, 0/),
    accent:has(/18, 72, 252/).some(Boolean), disabled:run?.disabled,
    resetDisabled:all('button').find(el=>/reset/i.test(label(el)))?.disabled,
    rows:new Set(gates.map(el=>Math.round(el.getBoundingClientRect().top))).size,
    fits:document.documentElement.scrollWidth<=innerWidth, icons:gates.filter(el=>el.querySelector('svg')).length,
    paint:gates.map(el=>[el.matches('.active,[aria-current=true]'),style(el).backgroundColor,style(el).borderColor,style(el).color,style(el).opacity,style(el).boxShadow,style(el).transform]) };
}
export default async function gates({visit,check,data}) {
  const run = /run contribution|^run$/i;
  await visit(async ({read,sleep,click,logs,theme})=>{
    await theme();
    const idle = await read(pipeline);
    check(idle.icons===5 && data.gates?.every(g=>idle.text.toLowerCase().includes(g.name.toLowerCase())), 'Render all five named gates with inline SVG icons.');
    check(idle.fits && idle.rows>0 && idle.rows<=2, 'Fit the narrow pipeline into at most two rows without horizontal overflow.');
    check((await logs()).length, 'Log info on theme handshake.');
    check(await click(run), 'Provide an enabled Run contribution button.');
    await sleep(415);
    const mid = await read(pipeline);
    check(mid.disabled && mid.resetDisabled, 'Disable run and reset buttons while running.');
    check(mid.accent, 'Use the current theme accent for the active gate.');
    check(mid.green[0] && !mid.green.slice(1).some(Boolean), 'Light visible gates green in order at 250 millisecond intervals.');
    await sleep(1200);
    const end = await read(pipeline);
    check(end.green.length===5 && end.green.every(Boolean), 'Finish a normal run with all five visible gates green.');
    check(/\bMERGED\b/.test(end.text), 'Show a MERGED badge at the end of a normal run.');
    check(await click(/reset/i), 'Enable Reset after completion.');
    await sleep(300);
    const reset = await read(pipeline);
    check(JSON.stringify(reset.paint)===JSON.stringify(idle.paint) && !/MERGED|REJECTED/.test(reset.text), 'Reset all gates to idle and clear the result badge.');
    check(await click(/tamper/i), 'Provide a working Tamper toggle.');
    await click(run);
    await sleep(310);
    check(!(await read(pipeline)).text.includes('REJECTED'), 'Wait for the sandbox step before rejecting a tampered run.');
    await sleep(1200);
    const fail = await read(pipeline);
    check(fail.red[1] && fail.green[0] && !fail.green.slice(1).some(Boolean) && !fail.red.slice(2).some(Boolean), 'Fail the sandbox gate in red and keep every later gate dim.');
    check((fail.text.match(/\bREJECTED\b/g)||[]).length===1 && !fail.text.includes('MERGED'), 'End tampered runs with exactly one REJECTED badge and no MERGED badge.');
  });
  await visit(async ({read,click})=>{
    await click(run);
    check((await read(pipeline)).text.includes('MERGED'), 'Finish immediately without staggering gates under reduced motion.');
  },{reduced:true});
}
