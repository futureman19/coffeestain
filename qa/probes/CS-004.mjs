function chain({all,style}) {
  const nodes = all('button,[role=button],.node,.epoch');
  const animated = document.getAnimations().some(a=>a.effect.getTiming().duration===3000 && a.effect.getTiming().iterations===Infinity);
  return { nodes:nodes.map(n=>n.innerText || n.textContent), animated,
    links:all('.link,.connector,line,.chain-link,path').length,
    accent:nodes.some(n=>[n,...n.querySelectorAll('*')].some(e=>{
      const s = style(e);
      return [s.color,s.borderColor,s.stroke,s.backgroundColor].includes('rgb(18, 72, 252)');
    })) };
}
export default async function anchor({visit,check,data}) {
  const first = data.epochs?.[0] || {};
  const next = {...first,epoch:1,prev:first.hash,txid:'b'.repeat(64),hash:'a'.repeat(64),block:123456,count:17};
  const pair = {...data,epochs:[first,next]};
  const choose = async (read,index) => read(({all},i)=>{
    const el = all('button,[role=button],.node,.epoch')[i];
    el?.click(); return !!el;
  },index);
  await visit(async ({read,theme,logs})=>{
    check(await choose(read,0), 'Render a clickable node for epoch zero.');
    await theme();
    const result = await read(chain);
    const content = await read(({text})=>text());
    check(result.nodes.some(n=>n.includes(first.hash?.slice(0,8))), 'Show the first eight hash characters beneath each epoch number.');
    check([first.txid,first.hash,first.block,first.anchored_at,first.count,'CSN1','genesis'].every(s=>content.includes(s)), 'Open full transaction and manifest details including genesis information on selection.');
    check(result.accent, 'Apply the new theme accent to the selected epoch.');
    check((await logs()).length, 'Log info on theme handshake.');
    check(content.includes('/verify') && content.includes('OP_RETURN'), 'Show the verification footer.');
  });
  await visit(async ({read,sleep})=>{
    const result = await read(chain);
    check(result.nodes.length===2 && result.links, 'Join adjacent epoch nodes with chain links.');
    check(result.animated, 'Animate a traveling pulse along links on a three second loop.');
    await choose(read,0); await sleep(100);
    const before = await read(({text})=>text());
    await choose(read,1); await sleep(150);
    const after = await read(({text})=>text());
    check(before.includes(first.txid) && !before.includes(next.txid) && [next.txid,next.prev,next.hash].every(v=>after.includes(v)), 'Switch the details and previous hash when another epoch is clicked.');
  },{tokens:pair});
  await visit(async ({read})=>check(!(await read(chain)).animated,'Stop the chain pulse under reduced motion.'),{tokens:pair,reduced:true});
}
