const $ = id => document.getElementById(id);
let worker, bitmap, ready = false, busy = false, result = false, job = 0, timer;
const say = t => $('status').textContent = t;
const name = b => b === 'webgpu' ? 'WebGPU' : 'CPU (WASM)';
function buttons() {
  $('run').disabled = !(ready && bitmap && !busy);
  $('save').disabled = !result || busy;
  for (const id of ['size', 'gpu', 'cam', 'pick']) {
    $(id).disabled = busy;
  }
}

function start() {
  ready = false; busy = false;
  if (worker) worker.terminate();
  worker = new Worker('worker.js');
  worker.onmessage = onMessage;
  worker.onerror = e => fail('The engine failed to start. Reload the page. ' + (e.message || ''));
  say('Loading model… (the first time may take a while)');
  worker.postMessage({type: 'load', gpu: $('gpu').checked});
  buttons();
}
function fail(t) { clearInterval(timer); busy = false; say(t); buttons(); }

function onMessage({data: m}) {
  if (m.type === 'ready') {
    ready = true;
    say('Ready. Running on ' + name(m.backend));
  } else if (m.type === 'done') {
    clearInterval(timer); busy = false; result = true;
    $('after').getContext('2d').putImageData(new ImageData(m.rgba, m.w, m.h), 0, 0);
    showAfter(true);
    say(`Done in ${(m.ms / 1000).toFixed(1)} s, ${m.w}×${m.h}, on ${name(m.backend)}`);
  } else {
    if (m.stage === 'run' && m.backend === 'webgpu') {
      $('gpu').checked = false; start();
      worker.addEventListener('message', e => { if (e.data.type === 'ready') { say('WebGPU failed, switched to CPU. Tap “Restore photo” again.'); } });
      return;
    }
    if (m.stage === 'run') { start(); worker.addEventListener('message', e => { if (e.data.type === 'ready') say('Processing failed, probably out of memory. Choose a smaller size and try again.'); }); return; }
    fail('Could not load the model: ' + m.message);
  }
  buttons();
}

function showAfter(on) {
  for (const id of ['after', 'bar', 'tagA', 'cut']) $(id).hidden = !on;
}

// Downscale in steps to approximate INTER_AREA from the original script
function draw() {
  const max = +$('size').value;
  const s = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * s)), h = Math.max(1, Math.round(bitmap.height * s));
  let src = bitmap, sw = bitmap.width, sh = bitmap.height;
  while (sw / 2 >= w && sh / 2 >= h) {
    const c = document.createElement('canvas');
    c.width = sw = Math.round(sw / 2); c.height = sh = Math.round(sh / 2);
    c.getContext('2d').drawImage(src, 0, 0, sw, sh);
    src = c;
  }
  for (const id of ['before', 'after']) { $(id).width = w; $(id).height = h; }
  const g = $('before').getContext('2d', {willReadFrequently: true});
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, w, h);
  result = false; showAfter(false); buttons();
}

async function open(input) {
  const f = input.files[0];
  input.value = '';
  if (!f) return;
  const mine = ++job;
  try {
    const b = await createImageBitmap(f, {imageOrientation: 'from-image'});
    if (mine !== job) return;
    bitmap = b;
  } catch { say('This format is not supported. Try a JPG or PNG.'); return; }
  $('empty').hidden = true; $('view').hidden = false;
  draw();
  if (ready) say('Tap “Restore photo”.');
}
$('cam').onchange = e => open(e.target);
$('pick').onchange = e => open(e.target);
$('size').onchange = () => bitmap && draw();
$('gpu').onchange = start;
$('cut').oninput = e => $('stage').style.setProperty('--cut', e.target.value + '%');

$('run').onclick = () => {
  const {width: w, height: h} = $('before');
  const rgba = $('before').getContext('2d').getImageData(0, 0, w, h).data;
  busy = true; buttons();
  const t = Date.now();
  const tick = () => say(`Restoring… ${Math.round((Date.now() - t) / 1000)} s. Keep this page open.`);
  tick(); timer = setInterval(tick, 1000);
  worker.postMessage({type: 'run', w, h, rgba}, [rgba.buffer]);
};

const downloads = window.claude ? window.claude.use('downloads') : null;
$('save').onclick = () => $('after').toBlob(async blob => {
  const filename = 'otter_restored.png';
  if (downloads) {
    const d = await downloads;
    if (!d) return say('Saving is not available here. Take a screenshot instead.');
    try { await d.save({filename, data: blob}); } catch { say('Not saved.'); }
  } else {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
}, 'image/png');

start();
