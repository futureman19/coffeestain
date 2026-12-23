function snapshot({all,text,style}) {
  const ring = all('svg circle,svg path,.ring')[0];
  const paint = style(ring?.querySelector('circle,path') || ring);
  return { text:text(), ring:[paint.stroke,paint.backgroundColor,paint.borderTopWidth!=='0px'?paint.borderTopColor:'',paint.filter].join('/'),
    clear:style(document.body).backgroundColor === 'rgba(0, 0, 0, 0)',
    fits:document.body.scrollWidth <= innerWidth && document.body.scrollHeight <= 41,
    moving:document.getAnimations().some(a=>a.playState==='running') };
}
export default async function ticker({visit,check,data}) {
  const entries = Array.isArray(data.stains) ? data.stains : [];
  const shown = s => entries.filter(e => s.text.includes(e.handle));
  await visit(async ({read,sleep,hover,theme,logs}) => {
    const first = await read(snapshot);
    check(shown(first).length === 1, 'Show exactly one contributor immediately on load.');
    check(first.clear, 'Keep the ticker background transparent.');
    check(first.fits, 'Fit the entry within the ticker width and 2.5rem height without clipping.');
    check(shown(first).some(e => first.text.includes(e.slot_path) && first.text.includes(e.model)), 'Include the slot path and model alongside the handle.');
    check((await logs()).length === 1, 'Log info on the first theme receipt.');
    await hover(true);
    await sleep(4600);
    check((await read(snapshot)).text === first.text, 'Pause rotation and stop adding entries while hovered.');
    await hover(false);
    await sleep(3700);
    let fade = false;
    for (let i=0; i<10; i++) {
      fade ||= await read(({all,style}) => all('body *').some(el => {
        const opacity = Number(style(el).opacity);
        return opacity > 0 && opacity < 1 && el.getAnimations().some(a=>a.effect.getKeyframes().some(k=>'opacity' in k));
      }));
      await sleep(110);
    }
    const next = await read(snapshot);
    check(shown(next).length === 1 && shown(next)[0] === entries[1], 'Resume on leave and rotate to only the next entry after four seconds.');
    check(fade, 'Cross-fade the outgoing and incoming entries.');
    await theme();
    check((await logs()).length <= 1, 'Log the theme receipt only once.');
    const recolored = await read(snapshot);
    check(recolored.ring !== next.ring && /18, 72, 252|34, 202, 85|color\(/.test(recolored.ring), 'Apply the supplied theme colors to the ring.');
  });
  await visit(async ({read,sleep}) => {
    const start = await read(snapshot);
    const saturation = await read(({all,style}) => {
      const canvas = document.createElement('canvas').getContext('2d');
      return all('circle,.ring').filter(el=>!el.querySelector('circle')).map(el=>{
        const css = style(el);
        canvas.fillStyle = css.stroke==='none' ? css.backgroundColor : css.stroke;
        canvas.fillRect(0,0,1,1);
        const rgb = canvas.getImageData(0,0,1,1).data.slice(0,3);
        const max = Math.max(...rgb), min = Math.min(...rgb);
        return (max-min)/(255-Math.abs(max+min-255)) || 0;
      });
    });
    check(saturation.length===entries.length && entries.some((entry,i)=>saturation[i]>0) &&
      entries.every((entry,i)=>entries.every((other,j)=>entry.size_score<=other.size_score || saturation[i]>saturation[j])),
      'Increase ring saturation with score instead of rotating the hue.');
    await sleep(4600);
    const end = await read(snapshot);
    check(entries.length > 1 && shown(start).length === entries.length && start.text === end.text && !end.moving,
      'Show all entries as a static list without rotation under reduced motion.');
  },{reduced:true});
}
