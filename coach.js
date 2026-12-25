// Local writing coach. No network messages contain student text.
(() => {
 'use strict';
 const limit=500;
 let worker=null,ready=false,pending=null,expiry;
 const all=selector=>[...document.querySelectorAll(selector)];
 const welcome='Reviews up to 500 characters on this device. The first use downloads about 120 MB.';
 const newNode=(tag,cls,text)=>{
  const el=document.createElement(tag);
  el.className=cls;
  if(text!==undefined)el.textContent=text;
  if(tag==='button')el.type='button';
  return el;
 };
 const normalize=value=>value.replace(/\s+/g,' ').trim();
 // Keep the actor, objects, time and modal verbs intact. Prefer missing an edit to
 // silently replacing a learner's vocabulary. Allow articles and common inflections.
 const families=['am is are be being been was were','do does did done doing','have has had having',
  'send sends sent sending','go goes went gone going','write writes wrote written writing',
  'take takes took taken taking','make makes made making','see sees saw seen seeing',
  'give gives gave given giving','speak speaks spoke spoken speaking','meet meets met meeting',
  'come comes came coming','say says said saying','tell tells told telling',
  'get gets got gotten getting','begin begins began begun beginning','read reads reading',
  'bring brings brought bringing','leave leaves left leaving','know knows knew known knowing'];
 const canonical=new Map();
 for(const group of families)for(const word of group.split(' '))canonical.set(word,group.split(' ')[0]);
 function sameTerms(a,b){
  const terms=s=>(s.toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu)||[])
   .filter(w=>!['a','an','the'].includes(w)).map(w=>canonical.get(w)||w);
  const x=terms(a),y=terms(b);
  const forms=w=>[w,w.replace(/(?:es|s|ed|ing)$/,''),w.replace(/(?:d|s)$/,''),w.replace(/(?:ies|ied)$/,'y'),w.replace(/ing$/,'e')];
  return x.length===y.length && x.every((w,i)=>w===y[i]||
   forms(w).some(base=>base.length>=3&&forms(y[i]).includes(base)));
 }
 function compare(source,output){
  const left=normalize(source),right=normalize(output);
  const numbers=text=>text.match(/\d+(?:[.:/]\d+)*/g)?.join(' ')||'';
  const negatives=text=>(text.toLowerCase().match(/\b(?:not|never|no|cannot)\b|n['’]t\b/g)||[]).length;
  if(!right||right.length>800||right.length>left.length*2+16||right.length<left.length*.58||
     !sameTerms(left,right)||numbers(left)!==numbers(right)||negatives(left)!==negatives(right)||/(\b\w+\b)(?:\s+\1){3,}/i.test(right))return 'uncertain';
  return left===right?'same':'changed';
 }
 function highlight(original,revision){
  const tokenize=s=>s.match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?|[^\s]/gu)||[];
  const before=tokenize(original);
  const words=tokenize(revision);
  const dp=Array.from({length:before.length+1},()=>new Uint16Array(words.length+1));
  for(let i=1;i<=before.length;i++){
   for(let j=1;j<=words.length;j++){
    dp[i][j]=before[i-1]===words[j-1]?1+dp[i-1][j-1]:Math.max(dp[i-1][j],dp[i][j-1]);
   }
  }
  let i=before.length,j=words.length;
  const matched=new Set();
  while(i&&j){
   if(before[i-1]===words[j-1]){matched.add(--j);i--}
   else if(dp[i-1][j]>dp[i][j-1])i--;else j--;
  }
  const frag=document.createDocumentFragment();
  let pos=0;
  words.forEach((word,index)=>{
   const start=revision.indexOf(word,pos);
   frag.append(revision.slice(pos,start),matched.has(index)?word:newNode('mark','',word));
   pos=start+word.length;
  });
  return frag;
 }
 function clearWorker(){
  worker?.terminate();worker=null;ready=false;
  for(const e of all('.coach-note'))e.textContent=welcome;
  clearTimeout(expiry);
 }
 function finish(message,reset=false){
  const job=pending;
  pending=null;
  if(reset)clearWorker();
  if(job){
   clearTimeout(job.timer);
   job.status.textContent=message;
   job.start.disabled=false;
   job.cancel.hidden=true;
   job.box.removeAttribute('aria-busy');
  }
  if(ready){
   clearTimeout(expiry);
   expiry=setTimeout(clearWorker,5*60*1000);
  }
 }
 function cancel(){if(pending)finish('Review cancelled. Your draft is unchanged.',true)}
 function fail(){
  finish(ready?'AI review could not finish. Try a shorter sentence. Your draft is unchanged.':
    'The model could not load. Check your connection and try a current browser with WebAssembly. Quick feedback and typing still work.',true);
 }
 function handle(event){
  if(!pending||event.target!==worker)return;
  const job=pending;
  const data=event.data;
  if(job.input.value!==job.draft||!job.input.isConnected){
   finish('Draft changed. Start a new review.',true);return;
  }
  if(data.type==='error'){fail();return}
  if(data.type==='retry'){
   job.status.textContent='The download was interrupted. Retrying automatically…';return;
  }
  if(data.type==='progress'){
   job.status.textContent='Preparing the language model · '+data.mb+' MB loaded';
   return;
  }
  if(data.type==='ready'){
   ready=true;
   for(const e of all('.coach-note'))e.textContent='Ready on this device · Up to 500 characters per review.';
   job.status.textContent='Reviewing your English on this device…';
   worker.postMessage({type:'review',value:job.draft.trim()});
   return;
  }
  if(data.type!=='answer'||typeof data.output!=='string'){fail();return}
  const result=compare(job.draft,data.output);
  if(result==='uncertain'){
   finish('The suggested change might alter your meaning. Check the facts and try one sentence at a time.');return;
  }
  if(result==='same'){
   finish('The model suggested no changes. Check the meaning, tone and any details before submitting.');return;
  }
  job.example.textContent='';
  job.example.append(highlight(job.draft,data.output));
  job.result.hidden=false;
  job.listen.onclick=()=>{if(job.input.value===job.draft){stopChallenge();recognition?.abort();speak(data.output,.9)}};
  finish('Compare the highlighted wording. Check names, numbers and meaning before revising your draft.');
 }
 function mount(parent,input){
  if(!parent||!input)return;
  const box=newNode('section','coach-panel');
  const row=newNode('div','coach-row');
  const start=newNode('button','coach-start','✦ Review with AI');
  const cancelButton=newNode('button','coach-link','Cancel');
  const note=newNode('small','coach-note',ready?'Ready on this device · Up to 500 characters per review.':welcome);
  const status=newNode('p','coach-status');
  status.setAttribute('role','status');
  const result=newNode('div','coach-result');
  const example=newNode('p','coach-example');
  const listen=newNode('button','coach-link','Listen to suggestion');
  result.append(newNode('strong','','AI suggestion'),example,listen);
  result.hidden=cancelButton.hidden=true;
  row.append(start,cancelButton,note);
  box.append(row,status,result);parent.append(box);
  cancelButton.onclick=cancel;
  input.addEventListener('input',()=>{
   if(pending?.box===box)cancel();
   result.hidden=true;example.replaceChildren();listen.onclick=null;status.textContent='';
  });
  start.onclick=()=>{
   const draft=input.value;
   const value=draft.trim();
   if(pending){status.textContent='Finish or cancel the current review first.';return}
   result.hidden=true;example.replaceChildren();listen.onclick=null;
   if(!/[a-z]/i.test(value)){status.textContent='Write or speak a short English sentence first.';input.focus();return}
   if(value.length>limit){status.textContent='Try a shorter passage of up to 500 characters. Your full answer is still here.';return}
   if(!window.Worker||!window.WebAssembly){status.textContent='This browser cannot run the local AI. You can still use quick feedback.';return}
   clearTimeout(expiry);
   box.setAttribute('aria-busy','true');start.disabled=true;cancelButton.hidden=false;
   const timer=setTimeout(fail,ready?90000:360000);
   pending={box,input,draft,status,result,example,listen,start,cancel:cancelButton,timer};
   status.textContent='Preparing the language model…';
   try{
    if(!worker){
     worker=new Worker('/coach-worker.js',{type:'module',name:'ClearSpeak grammar'});
     worker.onmessage=handle;
     worker.onerror=e=>{e.preventDefault();if(e.target===worker)fail()};
     worker.onmessageerror=()=>{if(worker)fail()};
    }
    if(ready)handle({target:worker,data:{type:'ready'}});
    else worker.postMessage({type:'load'});
   }catch{fail()}
  };
 }
 function reset(){
  cancel();clearWorker();
  for(const n of all('.coach-example,.coach-status'))n.replaceChildren();
  for(const n of all('.coach-result')){n.hidden=true;n.querySelector('button').onclick=null}
  for(const n of all('.coach-note'))n.textContent=welcome;
 }
 window.ClearSpeakCoach={mount,reset,cancel};
 for(const host of all('[data-coach-for]'))mount(host,document.getElementById(host.dataset.coachFor));
 window.addEventListener('pagehide',reset);
})();
