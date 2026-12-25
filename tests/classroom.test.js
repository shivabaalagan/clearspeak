// Exercise the actual handlers offline. The Supabase stub is not a substitute for database policy tests.
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {randomUUID} from 'node:crypto';
import {todayInIndia} from '../lib/runtime.js';
process.env.SUPABASE_URL='https://example.invalid';
process.env.SUPABASE_PUBLISHABLE_KEY='offline';
process.env.CLEAR_SPEAK_SESSION_SECRET=randomUUID();
const now=todayInIndia(),teacher={id:randomUUID(),email:'teacher@example.invalid'},learner={id:randomUUID(),email:'learner@example.invalid'};
const course={college_name:'Sample College',workspace_id:randomUUID(),class_name:'ENG-1',syllabus_code:'23ENP101',accent:'en-GB',course_started:true,level:'Beginner'};
const people=[{id:randomUUID(),full_name:'Alex Sample',register_number:'TEST1',workspace_id:course.workspace_id,email:learner.email}];
const lessons=[{id:randomUUID(),published:true,title:'Active listening',unit:'Unit I',lesson_time:'00:00',lesson_date:now},{id:randomUUID(),published:true,title:'Beginner test',unit:'Assessment',assessment:'beginner',lesson_time:'00:10',lesson_date:now}];
let attendance=[],submissions=[];
const accounts=Array.from({length:70},(_,i)=>({id:randomUUID(),email:'a'+i+'@example.invalid',register_number:'X'+i,workspace_id:course.workspace_id,full_name:'Test '+i}));
const localFetch=globalThis.fetch;
after(()=>{globalThis.fetch=localFetch});
globalThis.fetch=async(target,opt)=>{
 if(typeof target==='string' && target.startsWith('https://api.pwnedpasswords.com/range/')){
  assert.match(target,/range\/[A-F0-9]{5}$/);
  assert.equal(opt.headers['Add-Padding'],'true');
  return new Response(createHash('sha1').update('known test input').digest('hex').slice(5).toUpperCase()+':30');
 }
 assert.equal(target.hostname,'example.invalid');
 const method=opt.method, path=target.pathname.split('/').at(-1), body=JSON.parse(opt.body||'{}');
 const ok=value=>Response.json(value);
 const admin=opt.headers.Authorization==='Bearer admin';
 const account=accounts.find(a=>opt.headers.Authorization==='Bearer '+a.id || (path==='token' && body.email===a.email));
 if(path==='token' && account)return ok({access_token:account.id,refresh_token:randomUUID(),user:account});
 if(path==='token')return ok({access_token:body.email===teacher.email?'admin':'student',refresh_token:randomUUID(),user:body.email===teacher.email?teacher:learner});
 if(path==='user')return ok(admin?teacher:learner);
 if(path==='logout')return ok({});
 if(path==='course_settings')return ok(target.searchParams.get('workspace_id')==='eq.'+course.workspace_id?[course]:[]);
 if(path==='admin_allowlist')return ok(admin?[{...teacher,workspace_id:course.workspace_id,can_provision:true}]:[]);
 if(path==='create_college')return ok({});
 if(path==='students' && account)return ok([account]);
 if(path==='students')return ok(target.searchParams.has('email')&&admin?[]:people);
 if(path==='attendance_entries'){if(method==='POST')attendance=body;return ok(attendance.filter(row=>admin||row.student_id===(account||people[0]).id))}
 if(path==='student_task_submissions')return ok(admin?submissions:submissions.filter(row=>row.student_id===(account||people[0]).id));
 if(path==='schedule_entries'){
  if(method==='POST'){const lesson={...body,id:randomUUID()};lessons.push(lesson);return ok([lesson])}
  return ok(lessons.filter(l=>['lesson_time','lesson_date','published'].every(key=>!target.searchParams.has(key)||target.searchParams.get(key)==='eq.'+l[key])));
 }
 if(path==='submit_lesson'){
  submissions.push({student_id:(account||people[0]).id,schedule_entry_id:body.lesson,response:body.answer,completed_at:new Date().toISOString(),attempt_count:1,score:null});return ok({completed:true})
 }
 if(path==='publish_course'){course.course_started=body.running;lessons.forEach(l=>l.published=true);return ok({})}
 return new Response('{"error":"unsupported mock call"}',{status:400})
};

const call=async(path,{method='GET',body,cookie=''}={})=>{
 const {default:handler}=await import('../api/'+path+'.js');
 const req={method,url:'/api/'+path,headers:{'content-type':'application/json',cookie},body};
 const headers={};
 const res={setHeader(key,value){headers[key]=value},end(value){this.value=JSON.parse(value);this.writableEnded=true}};
 await handler(req,res);
 return {status:res.statusCode,data:res.value,headers,cookie:(headers['Set-Cookie']||[]).map(c=>c.split(';')[0]).join('; ')};
};
const login=(email,admin=false)=>call('auth/'+(admin?'':'student-')+'login',{method:'POST',body:{email,password:'fixture input'}});
test('anonymous visitors see no class records',async()=>{
 for(const path of ['admin/state','student'])assert.equal((await call(path)).status,401);
 assert.deepEqual((await call('course')).data.sessions,[]);
 assert.equal((await call('auth/session')).data.authenticated,false);
});
test('the two login forms reject the wrong role',async()=>{
 assert.equal((await login(teacher.email)).status,403);
 assert.equal((await login(learner.email,true)).status,403);
});
test('admin -> workspace -> attendance -> lesson -> student submission -> review',async()=>{
 const a=await login(teacher.email,true),s=await login(learner.email);
 for (const response of [a,s]){
  assert.equal(response.status,200);
  assert.equal(response.headers['Set-Cookie'].length,3);
  for(const header of response.headers['Set-Cookie'])assert.match(header,/HttpOnly; SameSite=Strict/);
 }
 const admin=(path,method='GET',body)=>call('admin/'+path,{cookie:a.cookie,method,body});
 const student=(path='student',method='GET',body)=>call(path,{cookie:s.cookie,method,body});
 assert.equal((await student('auth/session')).data.role,'student');
 assert.equal((await call('auth/session',{cookie:a.cookie})).data.role,'admin');
 assert.equal((await admin('state')).data.canProvision,true);
 assert.equal((await student('admin/state')).status,403);
 assert.equal((await student('admin/students','POST',{action:'college'})).status,403);
 assert.equal((await student('admin/attendance','PUT',{})).status,403);
 assert.equal((await admin('students','POST',{action:'college',college:'Other College',cohort:'G-1',administrator:'new@example.invalid'})).status,201);
 assert.equal((await admin('students','POST',{learners:[{name:'Test',registerNumber:'X'},{name:'Test',registerNumber:'x'}]})).status,400);
 assert.equal((await admin('attendance','PUT',{date:now,attendance:{TEST1:'Present'}})).status,200);
 assert.equal((await student()).data.attendance,'Present');
 assert.equal((await admin('lessons','POST',{date:now,time:'00:00',unit:'Unit I',title:'Same time'})).status,409);
 assert.equal((await admin('lessons','POST',{date:now,time:'00:01',unit:'Unit I',title:'Lesson'})).status,201);
 assert.equal((await admin('publish','POST',{running:false})).status,200);
 assert.equal((await student()).data.tasks.length,0);
 assert.equal((await admin('publish','POST',{running:true})).status,200);
 const task=(await student()).data.tasks[0];
 assert.equal((await student('student','POST',{taskId:task.id,response:''})).status,400);
 assert.equal((await student('student','POST',{taskId:task.id,response:'My answer.'})).status,201);
 assert.equal((await student()).data.tasks[0].completed,true);
 assert.equal((await admin('state')).data.submissions[0].response,'My answer.');
 assert.ok((await student('auth/logout','POST',{})).headers['Set-Cookie'].every(v=>v.includes('Max-Age=0')));
});
test('70 concurrent simulated students keep their own signed sessions',async()=>{
 const sessions=await Promise.all(accounts.map(a=>login(a.email)));
 assert.equal(new Set(sessions.map(s=>s.cookie)).size,70);
 const results=await Promise.all(sessions.map(s=>call('student',{cookie:s.cookie})));
 results.forEach(({data,status},i)=>{
  assert.equal(status,200);
  assert.equal(data.student.registerNumber,'X'+i);
  assert.equal(data.attendance,'Not marked');
  assert.ok(data.tasks.every(task=>!task.completed));
  assert.ok(!data.roster && !data.previewKey);
 });
 const saved=await Promise.all(sessions.map((s,i)=>call('student',{cookie:s.cookie,method:'POST',body:{
   taskId:results[i].data.tasks[0].id,response:'My separate answer '+i
 }})));
 assert.ok(saved.every(s=>s.status===201));
 const refreshed=await Promise.all(sessions.map(s=>call('student',{cookie:s.cookie})));
 refreshed.forEach(({data},i)=>{
   assert.equal(data.tasks[0].response,'My separate answer '+i);
   assert.equal(data.tasks[0].completed,true);
 });
 const a=await login(teacher.email,true);
 const review=await call('admin/state',{cookie:a.cookie});
 assert.equal(new Set(review.data.submissions.filter(x=>x.response.startsWith('My separate answer ')).map(x=>x.studentId)).size,70);
});
test('new passwords are checked with a padded range lookup',async()=>{
 const {isCompromised}=await import('../lib/passwords.js');
 assert.equal(await isCompromised('known test input'),true);
 assert.equal(await isCompromised('other test input'),false);
});
