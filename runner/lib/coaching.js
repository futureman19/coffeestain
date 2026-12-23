export const example = `<!doctype html><button disabled>Taps: 0</button>
<script src="/sdk.js"></script><script>
const sdk=window.__stain, button=document.querySelector('button');
let taps=0, logged=false;
sdk.onTheme(({theme,tokens})=>{
  button.style.colorScheme=theme;
  button.style.borderColor=tokens['--accent'];
  if(!logged){ logged=true; sdk.log('info','counter ready'); }
});
sdk.requestTheme();
function show(state){
  taps=Number.isSafeInteger(state?.taps)?state.taps:0;
  button.textContent='Taps: '+taps;
  button.disabled=false;
}
const restored=new Promise(resolve=>{
  sdk.onState(state=>{show(state);resolve();});
  sdk.loadState();
});
restored.then(()=>button.addEventListener('click',()=>{
  show({taps:taps+1}); sdk.saveState({taps});
}));
</script>`;

export const guide = `Bridge guide: register onTheme before requestTheme; apply each response, log once at the requested event. Wrap the initial load in a Promise: loadState() itself returns nothing; onState gets the first and later replies. Use saveState for changes. End the batch with DONE on its own line.
Example shows shape, not content. Do not output the counter. Follow the ticket instead.
${example}`;

export function oneRepair({ id, ast, sandbox, probe }) {
  let observed, expected;
  if (!ast.pass) {
    const violation = ast.violations[0];
    observed = JSON.stringify(violation).slice(0, 400);
    expected = violation.rule === 'no-inline-handlers' ? 'Use addEventListener, not on* assignments.' : 'Remove this AST violation.';
  } else if (!sandbox.pass) {
    if (!sandbox.handshake) {
      observed = 'theme handshake=false';
      expected = 'Load <script src="/sdk.js"></script> before widget code and request the theme.';
    } else {
      const key = ['exceptions', 'consoleErrors', 'logErrors', 'egress_attempts'].find(k => sandbox[k]?.length);
      observed = key ? `${key}: ${JSON.stringify(sandbox[key][0]).slice(0, 300)}` : 'sandbox pass=false';
      expected = key ? `No ${key}.` : 'Complete the sandbox run.';
    }
  } else {
    const index = probe.checks.findIndex(c => !c.ok);
    observed = probe.observed ?? `check ${index+1}/${probe.checks.length}=false`;
    expected = probe.failures[0];
  }
  return `${id}: Observed: ${observed}. Expected: ${expected}`;
}
