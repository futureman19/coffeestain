function cards({all,style}, handle) {
  const rings = all('svg');
  const card = rings.map(r=>r.parentElement).find(c=>c.innerText.includes(handle));
  const grid = card?.parentElement;
  return { count:rings.length, grid:style(grid).display==='grid' && grid.children.length>=rings.length && style(grid).gap==='12px',
    selected:style(card).outlineStyle==='solid' && style(card).outlineColor==='rgb(18, 72, 252)' };
}
export default async function gallery({visit,check,data}) {
  const handle = data.rings?.[1]?.handle;
  await visit(async ({read,theme,sleep,saved,logs,reload}) => {
    await theme();
    const before = await read(cards,handle);
    check(handle && before.count===data.rings.length, 'Render an SVG ring card for every contributor after the body exists.');
    check(before.grid, 'Put individual cards directly in the responsive grid with a 0.75rem gap.');
    const count = (await logs()).length;
    await read(({all},name)=>all('svg').map(r=>r.parentElement).find(c=>c.innerText.includes(name))?.click(),handle);
    await sleep(250);
    check(!before.selected && (await read(cards,handle)).selected, 'Outline the clicked card with the current accent.');
    check(handle && (await saved())?.selected===handle, 'Save the selected handle through the bridge.');
    check((await logs()).length>count, 'Log info for each selection save.');
    await reload();
    await theme();
    check((await read(cards,handle)).selected, 'Restore the selected card after reload via the asynchronous state callback.');
  });
}
