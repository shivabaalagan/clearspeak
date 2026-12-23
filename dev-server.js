import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import './lib/runtime.js';

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 3000);
const apiRoutes = new Map([
  ['/api/auth/login', './api/auth/login.js'],
  ['/api/auth/student-login', './api/auth/student-login.js'],
  ['/api/auth/session', './api/auth/session.js'],
  ['/api/auth/logout', './api/auth/logout.js'],
  ['/api/course', './api/course.js'],
  ['/api/admin/state', './api/admin/state.js'],
  ['/api/admin/settings', './api/admin/settings.js'],
  ['/api/admin/lessons', './api/admin/lessons.js'],
  ['/api/admin/publish', './api/admin/publish.js'],
  ['/api/admin/attendance', './api/admin/attendance.js'],
  ['/api/admin/students', './api/admin/students.js'],
  ['/api/student', './api/student.js']
]);
const staticFiles = new Map([
  ...['tutor.js','tutor.css','workspace.css','coach.js','coach-worker.js'].map(file=>['/'+file,[file,file.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8']]),
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/privacy.html', ['privacy.html', 'text/html; charset=utf-8']],
  ['/backend-client.js', ['backend-client.js', 'text/javascript; charset=utf-8']]
]);

const aiFiles=['transformers.min.js','ort-wasm-simd-threaded.jsep.mjs','ort-wasm-simd-threaded.jsep.wasm','apache-2.0.txt','onnxruntime-license.txt',
 ...['config.json','generation_config.json','tokenizer.json','tokenizer_config.json','onnx/encoder_model_quantized.onnx','onnx/decoder_model_merged_quantized.onnx'].map(f=>'Xenova/grammar-synthesis-small/'+f)];
for(const file of aiFiles){
 const mime={wasm:'application/wasm',mjs:'text/javascript',js:'text/javascript',json:'application/json',txt:'text/plain'}[file.split('.').at(-1)]||'application/octet-stream';
 staticFiles.set('/coach-v1/'+file,['public/coach-v1/'+file,mime]);
}
const securityHeaders = JSON.parse(await readFile(join(root,'vercel.json'),'utf8')).headers[0].headers;
const server = createServer(async (req, res) => {
  for (const item of securityHeaders) res.setHeader(item.key,item.value);
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=()');
  const url = new URL(req.url || '/', 'http://localhost');
  const route = apiRoutes.get(url.pathname);
  if (route) {
    try {
      const { default: handler } = await import(route);
      await handler(req, res);
    } catch (error) {
      console.error('API handler failed:', error.message);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: 'The request could not be completed.' }));
      }
    }
    return;
  }

  const asset = staticFiles.get(url.pathname);
  if (!asset || req.method !== 'GET') {
    res.statusCode = 404;
    res.end('Not found');
    return;
  }
  try {
    const content = await readFile(join(root, asset[0]));
    res.statusCode = 200;
    res.setHeader('Content-Type', asset[1]);
    res.setHeader('Cache-Control', url.pathname.startsWith('/coach-v1/')?'public, max-age=86400':'no-store');
    res.end(content);
  } catch {
    res.statusCode = 500;
    res.end('Could not load the app.');
  }
});

server.listen(port, process.env.HOST || '127.0.0.1', () => console.log(`ClearSpeak is running at http://localhost:${port}`));
