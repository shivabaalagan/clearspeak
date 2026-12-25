import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

// Test browser state and privacy boundaries. Inference itself is checked in the deployed browser.
function mountCoach(){
 const elements=new Map(),workers=[];
 class Element{
  constructor(){this.children=[];this.handlers={};this.textContent='';this.isConnected=true}
  set className(v){elements.set(v,this)}
  append(...items){this.children.push(...items)}
  replaceChildren(){this.children=[]}
  addEventListener(type,handler){this.handlers[type]=handler}
  setAttribute(){}removeAttribute(){}focus(){}
  querySelector(){return elements.get('coach-link')}
 }
 class Worker{
  constructor(path){assert.equal(path,'/coach-worker.js');this.requests=[];workers.push(this)}
  terminate(){this.stopped=true}
  postMessage(data){this.requests.push(data)}
  emit(data){this.onmessage({target:this,data})}
 }
 const document={createElement:()=>new Element(),createDocumentFragment:()=>new Element(),
  querySelectorAll:sel=>elements.has(sel.slice(1))?[elements.get(sel.slice(1))]:[]};
 const sandbox={document,addEventListener(){},Worker,WebAssembly,setTimeout(){return 1},clearTimeout(){}};
 sandbox.window=sandbox;
 runInNewContext(readFileSync('coach.js','utf8'),sandbox);
 const input=new Element();
 const coach=sandbox.ClearSpeakCoach;
 coach.mount(new Element(),input);
 return {coach,input,workers,get:cls=>elements.get('coach-'+cls)};
}

test('local coach never starts without a draft or silently changes one',()=>{
 const {coach,input,workers,get}=mountCoach();
 const button=get('start');
 input.value='';button.onclick();assert.equal(workers.length,0);
 input.value='a'.repeat(501);button.onclick();assert.equal(workers.length,0);
 input.value='She send a report yesterday.';button.onclick();
 const w=workers[0];assert.equal(w.requests.length,1);assert.equal(w.requests[0].type,'load');
 w.emit({type:'ready'});
 assert.deepEqual(Object.keys(w.requests[1]),['type','value']);
 assert.equal(w.requests[1].value,input.value);
 w.emit({type:'answer',output:'She sent a report yesterday.'});
 assert.equal(get('result').hidden,false);
 assert.equal(input.value,'She send a report yesterday.');
 coach.reset();assert.ok(w.stopped);assert.equal(get('result').hidden,true);
});
test('conflicting facts, edits in flight and unavailable AI keep the learner in control',()=>{
 const {coach,input,workers,get}=mountCoach();
 input.value='They meet at 3 pm.';get('start').onclick();
 const w=workers[0];w.emit({type:'ready'});
 w.emit({type:'answer',output:'They meet at 4 pm.'});
 assert.equal(get('result').hidden,true);assert.match(get('status').textContent,/alter your meaning/);
 get('start').onclick();input.value='Another sentence.';input.handlers.input();
 assert.ok(w.stopped);w.emit({type:'answer',output:'A stale reply.'});assert.equal(get('result').hidden,true);
 get('start').onclick();workers[1].emit({type:'error'});
 assert.match(get('status').textContent,/could not load/);assert.equal(get('start').disabled,false);
 assert.equal(input.value,'Another sentence.');coach.reset();
});
test('inference cannot contact an outside service and receives no account details',()=>{
 const worker=readFileSync('coach-worker.js','utf8');
 assert.match(worker,/allowRemoteModels=false/);
 assert.match(worker,/local_files_only:true/);
 assert.doesNotMatch(worker,/https?:|access_token|student_id|register_number|supabase/i);
 const policy=JSON.parse(readFileSync('vercel.json','utf8')).headers[0].headers.find(h=>h.key==='Content-Security-Policy').value;
 assert.match(policy,/connect-src 'self'(;|$)/);assert.match(policy,/worker-src 'self';/);
 const frontend=readFileSync('coach.js','utf8');
 assert.doesNotMatch(frontend,/localStorage|sessionStorage|fetch\(|innerHTML|apiRequest/);
});

test('a grammar review withholds invented objects, names, dates and negative statements',()=>{
 const {input,workers,get}=mountCoach();
 for(const [source,reply] of [
  ['She send the report to her manager yesterday.','She sent word to her manager yesterday.'],
  ['Call Priya tomorrow.','Call Anita tomorrow.'],
  ['They will present on Friday.','They will present on Monday.'],
  ['I can deliver.','I cannot deliver.']
 ]){
  input.value=source;get('start').onclick();
  const w=workers.at(-1);if(!w.requests.some(x=>x.type==='review'))w.emit({type:'ready'});
  w.emit({type:'answer',output:reply});
  assert.match(get('status').textContent,/alter your meaning/);assert.equal(get('result').hidden,true);
 }
});
test('the review accepts an agreement edit and recovers when a download fails',async()=>{
 const {input,workers,get}=mountCoach();
 input.value='We is ready for the meeting.';get('start').onclick();
 const w=workers[0];
 w.emit({type:'retry'});assert.match(get('status').textContent,/Retrying/);
 w.emit({type:'ready'});w.emit({type:'answer',output:'We are ready for the meeting.'});
 assert.equal(get('result').hidden,false);assert.equal(input.value,'We is ready for the meeting.');
 const events=[];
 const ctx={self:{postMessage:m=>events.push(m)},setTimeout:fn=>fn(),tries:0};
 runInNewContext(readFileSync('coach-worker.js','utf8')+'\nstart=async()=>{tries++; if(tries===1)throw Error(); tutor=true}',ctx);
 await ctx.self.onmessage({data:{type:'load'}});
 assert.deepEqual(events.map(x=>x.type),['retry','ready']);assert.equal(ctx.tries,2);
});
