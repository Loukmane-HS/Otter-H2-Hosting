// Path of the model in your repository, relative to this file
const MODEL_URL = 'otter_h2_0.6M.onnx';
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
importScripts(ORT + 'ort.webgpu.min.js');
const base = new URL('./', self.location.href).href;
ort.env.wasm.wasmPaths = ORT;
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

let session, backend, model;

async function create(ep) {
  session = await ort.InferenceSession.create(model, {
    executionProviders: [ep], executionMode: 'sequential', enableMemPattern: false
  });
  backend = ep;
}

async function load(wantGpu) {
  if (!model) {
    const r = await fetch(new URL(MODEL_URL, base));
    if (!r.ok) throw new Error('Model download failed (' + r.status + ')');
    model = new Uint8Array(await r.arrayBuffer());
  }
  if (session) { await session.release(); session = null; }
  if (wantGpu && navigator.gpu && await navigator.gpu.requestAdapter()) {
    try { await create('webgpu'); return; } catch (e) { console.warn(e); }
  }
  await create('wasm');
}

onmessage = async ({data: m}) => {
  try {
    if (m.type === 'load') {
      await load(m.gpu);
      postMessage({type: 'ready', backend});
      return;
    }
    const {w, h, rgba} = m, n = w * h;
    const x = new Float32Array(3 * n);
    for (let i = 0; i < n; i++)
      for (let c = 0; c < 3; c++) x[c * n + i] = rgba[4 * i + c] / 255;
    const t = performance.now();
    const out = await session.run({image: new ort.Tensor('float32', x, [1, 3, h, w])});
    const y = await out[session.outputNames[0]].getData();
    const ms = performance.now() - t;
    const res = new Uint8ClampedArray(4 * n);
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 3; c++) res[4 * i + c] = y[c * n + i] * 255;
      res[4 * i + 3] = 255;
    }
    postMessage({type: 'done', w, h, rgba: res, ms, backend}, [res.buffer]);
  } catch (e) {
    postMessage({type: 'error', stage: m.type, backend, message: String(e && e.message || e)});
  }
};
