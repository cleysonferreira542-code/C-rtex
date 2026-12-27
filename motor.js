/* CORTEX - motor da IA. Roda um modelo pequeno dentro do navegador, com trava de processador. */
import { Wllama, LoggerWithoutDebug } from './wllama.js';

const MODELOS = {
  leve: { nome: 'Leve', mb: 491, url: 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf' },
  melhor: { nome: 'Mais esperta', mb: 1120, url: 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf' },
};
const NUCLEOS = Math.max(1, navigator.hardwareConcurrency || 2);

// relógio num worker: o navegador não atrasa ele quando a janela está minimizada
const relogio = new Worker(URL.createObjectURL(new Blob(['onmessage=e=>setTimeout(()=>postMessage(e.data[0]),e.data[1])'], { type: 'text/javascript' })));
const espera = new Map(); let nEsp = 0;
relogio.onmessage = e => { espera.get(e.data)?.(); espera.delete(e.data); };
const dorme = ms => new Promise(r => { espera.set(++nEsp, r); relogio.postMessage([nEsp, ms]); });

let w = null, ligado = '', limite = 25, nThreads = 1, ligando = null, usos = [];
const aviso = new Set(); const conta = o => { M.situacao = { ...M.situacao, ...o }; aviso.forEach(f => f(M.situacao)); };

/* A TRAVA: o modelo recebe só os núcleos permitidos. Se nem um núcleo cabe no limite
   (PC com 2 núcleos em 25%), ele descansa entre um passo e outro até a média caber. */
const nucleosPara = p => Math.max(1, Math.min(8, Math.floor(NUCLEOS * p / 100)));
function trava(wl) {
  const px = wl.proxy, orig = px.wllamaAction.bind(px);
  px.wllamaAction = async (nome, corpo) => {
    if (nome !== 'get_result') return orig(nome, corpo);
    const t0 = performance.now(), r = await orig(nome, corpo), dt = performance.now() - t0;
    const descanso = dt * (nThreads / (NUCLEOS * limite / 100) - 1);
    usos.push([performance.now(), dt * nThreads]); if (usos.length > 4000) usos.splice(0, 2000);
    if (descanso > 1) await dorme(descanso);
    return r;
  };
}
const usoAgora = () => { const a = performance.now(), j = 10000; return Math.min(100, Math.round(usos.filter(u => u[0] > a - j).reduce((s, u) => s + u[1], 0) / j / NUCLEOS * 100)); };

async function liga(modelo = 'leve', pct = 25) {
  const quer = modelo + ':' + nucleosPara(pct); limite = pct;
  while (ligando) await ligando.catch(() => 0);
  if (w && ligado === quer) return;
  ligando = (async () => {
    await parar(); const velho = w; w = null; ligado = ''; if (velho) await velho.exit().catch(() => 0);
    conta({ fase: 'baixando', pct: 0, erro: '' });
    const n = new Wllama({ default: new URL('./wllama.wasm', import.meta.url).href }, { logger: { ...LoggerWithoutDebug, log() {}, warn() {} }, suppressNativeLog: true, allowOffline: true });
    try {
      nThreads = window.crossOriginIsolated ? nucleosPara(pct) : 1;
      await n.loadModelFromUrl(M.modelos[modelo].url, { n_ctx: 4096, n_batch: 128, n_ubatch: 128, n_threads: nThreads, n_gpu_layers: 0, n_parallel: 1, warmup: false,
        progressCallback: ({ loaded, total }) => conta(loaded < total ? { fase: 'baixando', pct: Math.round(loaded / total * 100) } : { fase: 'abrindo', pct: 100 }) });
      trava(n); w = n; ligado = quer; conta({ fase: 'pronto', pct: 100, modelo, nucleos: nThreads, de: NUCLEOS });
    } catch (e) { await n.exit().catch(() => 0); conta({ fase: 'erro', erro: String(e?.message || e) }); throw e; }
  })();
  try { await ligando; } finally { ligando = null; }
}
async function desliga() { while (ligando) await ligando.catch(() => 0); await parar(); const v = w; w = null; ligado = ''; if (v) await v.exit().catch(() => 0); conta({ fase: 'desligado' }); }

/* Uma conversa por vez. Quem está testando passa na frente do treino: o pedaço do treino volta para a fila. */
let atual = null, fila = Promise.resolve();
async function parar() { atual?.c.abort(); await fila.catch(() => 0); }
function pergunta(mensagens, o = {}) {
  if (o.urgente && atual && !atual.urgente) atual.c.abort();
  const vez = fila.then(async () => {
    if (!w) throw new Error('A IA não está ligada.');
    const c = new AbortController(); atual = { c, urgente: !!o.urgente };
    const para = () => c.abort(); if (o.sinal?.aborted) c.abort(); o.sinal?.addEventListener('abort', para);
    let t = '';
    try {
      await w.createChatCompletion({ messages: mensagens, stream: true, max_tokens: o.max || 300, temperature: o.temp ?? .3, top_p: .9, top_k: 40, repeat_penalty: 1.12, abortSignal: c.signal,
        onData: x => { const d = x.choices?.[0]?.delta?.content; if (d) { t += d.replace(/[\u0000-\u0008\u000b-\u001f]/g, ''); o.aoEscrever?.(t); } } });
      return t.trim();
    } finally { o.sinal?.removeEventListener('abort', para); atual = null; }
  });
  fila = vez.catch(() => 0); return vez;
}
const M = window.Motor = { modelos: MODELOS, NUCLEOS, nucleosPara, liga, desliga, parar, pergunta, dorme, usoAgora, aviso, situacao: { fase: 'desligado' }, get pronto() { return !!w; }, set limite(v) { limite = v; } };
window.dispatchEvent(new Event('motor'));
