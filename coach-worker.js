// Inference runs on the student's own CPU. Only versioned, same-origin files can load.
let tutor;
const model='Xenova/grammar-synthesis-small';
const progress=new Map();
const report=message=>self.postMessage(message);
async function start(){
 const {pipeline,env}=await import('/coach-v1/transformers.min.js');
 const base=self.location.origin+'/coach-v1/';
 env.allowRemoteModels=false;
 env.allowLocalModels=true;
 env.localModelPath=base;
 env.useBrowserCache=false;
 const wasm=env.backends.onnx.wasm;
 wasm.numThreads=1;
 wasm.proxy=false;
 wasm.wasmPaths=base;
 const onProgress=event=>{
  if(event.status!=='progress'||!event.file?.endsWith('.onnx'))return;
  progress.set(event.file,Number(event.loaded)||0);
  const bytes=[...progress.values()].reduce((a,b)=>a+b,0);
  const mb=Math.floor(bytes/1e6);
  if(mb!==onProgress.last){onProgress.last=mb;report({type:'progress',mb})}
 };
 tutor=await pipeline('text2text-generation',model,{device:'wasm',dtype:'q8',local_files_only:true,progress_callback:onProgress});
}
self.onmessage=async({data})=>{
 try{
  if(data.type==='load'){
   for(let attempt=0;!tutor;attempt++){
    try{await start()}
    catch(error){
     if(attempt>=2)throw error;
     report({type:'retry'});
     progress.clear();
     await new Promise(resolve=>setTimeout(resolve,2000*(attempt+1)));
    }
   }
   report({type:'ready'});return;
  }
  if(data.type!=='review'||!tutor||typeof data.value!=='string'||data.value.length>500)return;
  const result=await tutor(data.value,{do_sample:false,num_beams:1,max_new_tokens:Math.min(196,Math.max(30,Math.ceil(data.value.length*.7)))});
  const output=result[0]?.generated_text?.trim();
  if(!output)throw Error('No result');
  report({type:'answer',output});
 }catch(error){
  // Never include lesson text or a learner's response in diagnostics.
  report({type:'error',stage:tutor?'review':'load',cause:error?.name||'Error'});
 }
};
