function dial({all,style}) {
  const el = all('svg circle').find(c=>style(c).strokeDasharray!=='none');
  const css = style(el);
  return { text:all('svg text').map(t=>t.textContent).join(' '), stroke:css.stroke,
    round:css.strokeLinecap==='round', radius:el?.r.baseVal.value,
    dash:parseFloat(css.strokeDasharray), offset:parseFloat(css.strokeDashoffset),
    animating:!!el?.getAnimations().length };
}
export default async function progress({visit,check,data}) {
  const length = 2*Math.PI*42;
  const near = (actual,expected) => Math.abs(actual-expected)<1;
  await visit(async ({read,theme,sleep,logs}) => {
    await theme(); await sleep(600);
    const d = await read(dial);
    check(d.text.includes(`${data.merged}/${data.target}`), 'Show the supplied merged and target counts in the dial.');
    check(d.text.includes(data.app_name?.toUpperCase()), 'Show the uppercase app name below the count.');
    check(d.round && d.radius===42 && near(d.dash,length), 'Use a rounded radius 42 arc with a dash length equal to its circumference.');
    check(near(d.offset,length*(1-data.merged/data.target)), 'Set the dash offset from the supplied progress so zero shows an empty arc.');
    check(d.stroke==='rgb(18, 72, 252)', 'Use the theme accent for the incomplete progress stroke.');
    check(!d.text.includes('READY TO SHIP'), 'Hide the ready label until the target is reached.');
    check((await logs()).length, 'Log info on theme handshake.');
  });
  await visit(async ({read,sleep})=>{
    const start = await read(dial);
    await sleep(950);
    const end = await read(dial);
    check(start.animating && Math.abs(start.offset-end.offset)>1 && near(end.offset,length/2), 'Animate the dash offset on load to the supplied fraction over 0.8 seconds.');
  },{tokens:{...data,merged:6,target:12}});
  await visit(async ({read,theme})=>{
    const d = await read(dial);
    check(!d.animating && near(d.offset,0), 'Show full progress immediately under reduced motion.');
    await theme();
    const end = await read(dial);
    check(end.stroke==='rgb(34, 202, 85)' && end.text.includes('READY TO SHIP'), 'At completion turn the stroke green and show READY TO SHIP.');
  },{reduced:true,tokens:{...data,merged:12,target:12}});
}
