/* CORTEX - caixa isolada onde o código do projeto roda. O site abre esta página sem acesso à conta,
   aos arquivos guardados nem ao PC (iframe com sandbox, sem allow-same-origin).
   O Python é o Pyodide 314.0.8, licença MPL-2.0: https://github.com/pyodide/pyodide */
const casa = new URL('.', document.currentScript.src).href;
const manda = (tipo, d) => parent.postMessage({ caixa: 1, tipo, d }, '*');
const PY = `
let py, casa, linhas = [], saida = [], t = 0;
const solta = () => { if (saida.length) { postMessage(['saida', saida.join('\\n')]); saida = []; } t = performance.now(); };
const poe = x => { saida.push(x); if (performance.now() - t > 100 || saida.length > 200) solta(); };
onmessage = async e => {
  const { arq, arquivos, entrada } = e.data; casa = e.data.casa; linhas = entrada || [];
  try {
    if (!py) { postMessage(['fase', 'Abrindo o Python...']); const m = await import(casa + 'pyodide.mjs'); py = await m.loadPyodide({ indexURL: casa, stdLibURL: casa + 'python_stdlib.zip' });
      py.setStdout({ batched: poe }); py.setStderr({ batched: poe }); py.setStdin({ stdin: () => { solta(); const l = linhas.shift(); if (l === undefined) return null; poe('> ' + l); return l; } }); }
    await py.runPythonAsync("import shutil, os; os.chdir('/'); shutil.rmtree('/projeto', ignore_errors=True)"); // começa limpo: nada de outra rodada ou de outro projeto
    for (const [x, t] of Object.entries(arquivos)) { const p = '/projeto/' + x, d = p.slice(0, p.lastIndexOf('/')); py.FS.mkdirTree(d); py.FS.writeFile(p, t); }
    postMessage(['fase', '']);
    py.globals.set('_arq', '/projeto/' + arq);
    await py.runPythonAsync(\`
import sys, os
for _n in [k for k, m in list(sys.modules.items()) if str(getattr(m, '__file__', '') or '').startswith('/projeto')]: del sys.modules[_n]
os.chdir('/projeto')
sys.path[:] = [os.path.dirname(_arq), '/projeto'] + [p for p in sys.path if not p.startswith('/projeto')]
\`);
    const g = py.toPy({ __name__: '__main__', __file__: '/projeto/' + arq });
    try { await py.runPythonAsync(arquivos[arq], { globals: g, filename: arq }); } finally { g.destroy(); }
    solta(); const guardou = {}; // o que o programa aprendeu volta para o projeto
    for (const p of ['memorias', 'personalidade']) { let l = []; try { l = py.FS.readdir('/projeto/' + p); } catch { continue; }
      for (const n of l) if (/\\.(md|json|jsonl|txt)$/.test(n)) { const t = py.FS.readFile('/projeto/' + p + '/' + n, { encoding: 'utf8' }); if (t !== arquivos[p + '/' + n]) guardou[p + '/' + n] = t; } }
    postMessage(['fim', { ok: 1, guardou }]);
  } catch (x) {
    solta(); const m = String(x.message || x), ls = m.trim().split('\\n'), esc = arq.replace(/[.*+?^$()|[\\]{}\\\\]/g, '\\\\$&'), a = [...m.matchAll(new RegExp('File "[^"]*' + esc + '", line (\\\\d+)', 'g'))].at(-1);
    let f = ls.at(-1); if (/^ModuleNotFoundError/.test(f)) f += '\\nEsse módulo não vem no Python do navegador. Ele pode funcionar depois, no servidor.'; if (/^EOFError/.test(f)) f = 'O código pediu uma resposta com input() e não tinha mais nenhuma.';
    postMessage(['fim', { ok: 0, erro: f, linha: a ? +a[1] : 0 }]);
  }
};`;
const JS = `
const f = v => typeof v === 'string' ? v : v instanceof Error ? v.name + ': ' + v.message : (() => { try { return JSON.stringify(v, null, 1) ?? String(v); } catch { return String(v); } })();
let n = 0; const p = (...a) => { if (n++ < 2000) postMessage(['saida', a.map(f).join(' ')]); };
for (const k of ['log', 'info', 'warn', 'error', 'debug', 'table']) console[k] = p;
const ruim = (x, linha) => postMessage(['fim', { ok: 0, erro: f(x), linha: linha || +(String(x?.stack || '').match(/blob:[^\\s)]*:(\\d+):\\d+/) || [])[1] || 0 }]);
addEventListener('unhandledrejection', e => { e.preventDefault(); ruim(e.reason); });
onmessage = async e => { try { await import(e.data.url); setTimeout(() => postMessage(['fim', { ok: 1 }]), 0); } catch (x) { ruim(x); } };`;
let w = null, qual = '';
function trabalhador(tipo) {
  if (w && qual === tipo && tipo === 'py') return w; w?.terminate(); qual = tipo;
  w = tipo === 'py' ? new Worker('data:text/javascript;charset=utf-8,' + encodeURIComponent(PY), { type: 'module' }) : new Worker(URL.createObjectURL(new Blob([JS], { type: 'text/javascript' })));
  w.onmessage = e => manda(...e.data); w.onerror = e => { e.preventDefault(); manda('fim', { ok: 0, erro: e.message || 'O código parou com erro.', linha: e.lineno || 0 }); }; return w;
}
// os import './outro.js' viram endereços internos, sem sair do projeto
function modulo(x, A, feitos = {}) {
  if (feitos[x]) return feitos[x]; if (A[x] == null) throw new Error('Não achei o arquivo ' + x); feitos[x] = 'data:text/javascript,';
  const t = A[x].replace(/(\bfrom\s*|\bimport\s*\(?\s*)(['"])(\.{1,2}\/[^'"]+)\2/g, (_, a, q, r) => { const p = x.split('/').slice(0, -1); for (const s of r.split('/')) if (s === '..') p.pop(); else if (s !== '.') p.push(s); return a + q + modulo(p.join('/'), A, feitos) + q; });
  return feitos[x] = URL.createObjectURL(new Blob([t], { type: 'text/javascript' }));
}
addEventListener('message', e => {
  if (e.source !== parent) return; const { tipo, arq, arquivos, entrada, html } = e.data;
  if (tipo === 'html') { document.open(); document.write(html); document.close(); return; }
  try { if (tipo === 'py') trabalhador('py').postMessage({ arq, arquivos, entrada, casa }); else trabalhador('js').postMessage({ url: modulo(arq, arquivos) }); } catch (x) { manda('fim', { ok: 0, erro: x.message, linha: 0 }); }
});
manda('pronta');
