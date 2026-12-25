// Fetch only fixed public model files at build time. No inference service or API key.
import {copyFileSync,existsSync,mkdirSync,writeFileSync,statSync,readFileSync} from 'node:fs';
import {dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

const model='Xenova/grammar-synthesis-small';
const revision='573e5a3a5a75113ec8e1250ea29233923301deff';
const root='public/coach-v1';
const runtime='node_modules/@huggingface/transformers';
const assets=['config.json','generation_config.json','tokenizer.json','tokenizer_config.json',
 'onnx/encoder_model_quantized.onnx','onnx/decoder_model_merged_quantized.onnx'];
const weights=new Map([
 ['encoder_model_quantized.onnx','a9f454c3ea9d9e9851ba37b2c682db5feeb27bd5262ebce30dbbd59ade488862'],
 ['decoder_model_merged_quantized.onnx','8be07aa351fca1375062fd7d04d5caeeab74f77942be937951c36ef83e42eacc']
]);
const destination=root+'/'+model;
mkdirSync(destination+'/onnx',{recursive:true});
const version=JSON.parse(readFileSync(runtime+'/package.json','utf8')).version;
if(version!=='3.8.1')throw Error('Unexpected runtime version');
for (const file of ['transformers.min.js','ort-wasm-simd-threaded.jsep.mjs','ort-wasm-simd-threaded.jsep.wasm']){
 copyFileSync(runtime+'/dist/'+file,root+'/'+file);
}
if (existsSync(runtime+'/LICENSE'))copyFileSync(runtime+'/LICENSE',root+'/transformers-license.txt');
async function download(url,path,kind){
 for(let attempt=1;attempt<=3;attempt++){
  try {
   const res=await fetch(url,{signal:AbortSignal.timeout(75000)});
   if(!res.ok)throw Error('HTTP '+res.status);
   const bytes=Buffer.from(await res.arrayBuffer());
   if(kind==='onnx' && createHash('sha256').update(bytes).digest('hex')!==weights.get(path.split('/').at(-1)))throw Error('Invalid model asset');
   if(kind==='json')JSON.parse(bytes.toString());
   if(kind==='license'&&bytes.length<800)throw Error('Missing license');
   mkdirSync(dirname(path),{recursive:true});
   writeFileSync(path,bytes);
   console.log(path,statSync(path).size,createHash('sha256').update(bytes).digest('hex'));
   return;
  }catch(error){
   console.warn('Asset attempt',attempt,path,error.message.slice(0,90));
   if(attempt===3)throw Error('Failed to prepare '+path);
   await delay(1200*attempt);
  }
 }
}
await Promise.all([
 ...assets.map(file=>download('https://huggingface.co/'+model+'/resolve/'+revision+'/'+file,destination+'/'+file,file.endsWith('onnx')?'onnx':'json')),
 download('https://www.apache.org/licenses/LICENSE-2.0.txt',root+'/apache-2.0.txt','license'),
 download('https://raw.githubusercontent.com/microsoft/onnxruntime/v1.22.0/LICENSE',root+'/onnxruntime-license.txt','license')
]);
console.log('On-device grammar model ready.');
