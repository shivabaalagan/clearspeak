const apiRequest = async (path, options = {}) => {
  const headers = { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}) };
  const method = String(options.method || 'GET').toUpperCase();
  let retryRateLimit = method === 'GET' || path === '/api/auth/student-login' || (path === '/api/student' && method === 'POST');
  if (path === '/api/auth/login') {
    try { retryRateLimit = (JSON.parse(options.body || '{}').action || 'login') === 'login'; } catch { retryRateLimit = false; }
  }
  let response;
  for (let attempt = 0; ; attempt += 1) {
    response = await fetch(path, { ...options, headers, credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(30000) });
    if (response.status !== 429 || !retryRateLimit || attempt >= 3) break;
    if (attempt === 0 && typeof window.toast === 'function') window.toast('The service is busy. This request will retry automatically.');
    await response.body?.cancel().catch(() => {});
    const retryAfter = Number(response.headers.get('Retry-After'));
    const backoff = Math.min(30000, 1500 * (2 ** attempt));
    const minimum = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 0;
    const waitMs = Math.min(120000, Math.max(minimum, backoff)) + Math.random() * 750;
    await new Promise(resolve => setTimeout(resolve, waitMs));
  }
  const data = await response.json().catch(() => ({}));
  if (response.status===401 && (state.isAdmin || state.isStudent)) {
    lockScreen('Your session has expired. Please sign in again.');
  }
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
};

const escapeRosterText = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
let currentRoster = [];
let selectedAttendanceDate = '';
let studentProfile = null;
let recoveryAccessToken = '';


const safe = escapeRosterText;
const send = (path,body,method='POST') => apiRequest(path,{method,body:JSON.stringify(body)});
let dirtyAttendance={},tasks=[],adminData=null;
const navigate=go;
window.go = function(screen) {
  if (!state.isAdmin && !(state.isStudent && (screen==='student-task' || (screen==='tests' && state.assignedQuiz)))) return;
  if (screen==='student-task') state.assignedQuiz=null;
  navigate(screen);
};
function lockScreen(message='Use the email registered with your college.') {
  window.ClearSpeakCoach?.reset();
  stopChallenge(); stopListeningAudio(); recognition?.abort();
  state.isAdmin=state.isStudent=false;selectedAttendanceDate='';state.attempts.beginner=0;challengeId=null;
  $('.app').hidden=$('.app').inert=true;
  $('#launchGate').classList.remove('hidden');
  $('#entryHint').textContent=message;
  onlyUnlinked=false;$('#unlinkedFilter').setAttribute('aria-pressed','false');
  $('#unlinkedFilter').textContent='Show missing emails';
  currentRoster=[];studentProfile=null;adminData=null;tasks=[];dirtyAttendance={};
  Object.assign(state,{sessions:[],attendance:{},assignedQuiz:null,previewKey:null});
  for (const id of ['rosterBody','studentTaskList','workList','studentIdentity','adminSchedulePreview','quizContent']) $('#'+id).replaceChildren();
  for(const el of $$('.app textarea,.app input'))el.value='';
  for(const id of ['setupSummary','setupAction','unlinkedTotal','provisionStatus','importStatus','studentIdentity','learnerProgress','adminStatus','welcomeClass','homeClass','classNotice','learnerSchedule','todayTopic'])$('#'+id).textContent='';
}
function workspaceLabel(){
 return state.college===state.className?state.className:state.college+' · '+state.className;
}
function updateRoleUI(){
  const admin=state.isAdmin;
  if(!admin&&!state.isStudent)return lockScreen();
  $('.app').classList.toggle('student-view',!admin);
  for(const b of $$('[data-screen]')) b.hidden=admin?b.id==='studentTaskNav':b.id!=='studentTaskNav';
  $('#studentLoginBtn').hidden=admin;$('#adminLoginBtn').hidden=!admin;
  $('#studentLoginBtn').textContent='Sign out';$('#adminLoginBtn').textContent='Sign out';
  $('.avatar').textContent=admin?'AD':studentProfile.name.slice(0,2).toUpperCase();
  $('#accent').value=state.accent;
  $('#launchGate').classList.add('hidden');
  $('.app').inert=$('.app').hidden=false;
  $('#returnTasks').hidden=admin;
  $('#provision').hidden=!admin||!adminData?.canProvision;
  $('.brand small').textContent=workspaceLabel();
}
async function signOut() {
  lockScreen('Signing out…');
  try { await send('/api/auth/logout',{}); location.replace('/'); }
  catch { $('#entryHint').textContent='Sign-out could not be confirmed. Reconnect and retry before leaving this computer.';$('#retryLogout').hidden=false; }
}
$('#studentLoginBtn').onclick=$('#adminLoginBtn').onclick=$('#retryLogout').onclick=signOut;
function describeLesson(){
  const [unit,number]=$('#topicSelectAdmin').value.split('-');
  const title=scheduleModules.find(m=>m.id===unit)?.lessons[Number(number)];
  return {unit:unit==='MNC'?'MNC Foundations':'Unit '+unit,title};
}
const examples={
 'Unit I':['The test bench will be offline on Thursday from ten until noon. Priya will move the morning checks to Lab Two. Bring your checklist and send your findings to the project lead by four.','Listen for the change, the time and the person responsible. Summarise what your team should do.'],
 'Unit II':['The pilot reduced average response time from eight hours to five. The number of unresolved cases doubled after the rollout. Before expanding the pilot, the team will review ten open cases.','Summarise the trade-off in your own words. Include a figure and the next action.'],
 'Unit III':['Your engineering team completed a safety review. A faulty sensor delayed the final demonstration. The replacement will arrive on Wednesday. The client needs a revised timeline.','Write a professional update for the intended reader. Include the delay, the next step and a deadline.'],
 'Unit IV':['Your team works across two time zones. A colleague missed a meeting because the invitation did not specify a time zone. The team needs to agree on a new time.','Explain what went wrong and write a respectful response that prevents it from happening again.'],
 'Unit V':['You have one minute to speak to visiting engineers about a project you worked on. Describe your role, a challenge and the outcome.','Speak aloud, then submit your transcript or main points. Give one specific example.'],
 'MNC Foundations':['Our company designs software in Chennai, tests it in Singapore and supports customers in London. Today the teams must agree on a release plan and a deadline.','Explain how the topic applies to this company. Write two sentences you could use in a team meeting.']
};
function prefillLesson() {
 const {unit,title}=describeLesson();
 const assessment=$('#assignmentKind').value;
 const [sample,question]=examples[unit]||examples['MNC Foundations'];
 $('#lessonMaterial').value=assessment?'':sample;
 $('#lessonPrompt').value=assessment==='briefing'?'List the action items, people responsible and deadlines from the briefing.':assessment?'Answer all ten questions. Each correct answer earns one mark.':'Focus on “'+title+'”. '+question;
 for (const id of ['lessonMaterial','lessonPrompt']) $('#'+id).closest('.field').hidden=!!assessment && !(assessment==='briefing' && id==='lessonPrompt');
}
$('#topicSelectAdmin').onchange=$('#assignmentKind').onchange=prefillLesson;
function recordSummary(){
 const marks=Object.values(state.attendance),present=marks.filter(s=>s==='Present').length,absent=marks.filter(s=>s==='Absent').length;
 $('#recordSummary').innerHTML=[present+' present',absent+' absent',(currentRoster.length-present-absent)+' unmarked'].map(t=>'<span>'+t+'</span>').join('');
 $('#homeAttendance').textContent=present+' / '+currentRoster.length+' present';
 $('#attendanceFor').textContent=selectedAttendanceDate;
 $('#saveAttendance').disabled=!Object.keys(dirtyAttendance).length;
 $('#saveAttendance').textContent=Object.keys(dirtyAttendance).length?'Save changes ('+Object.keys(dirtyAttendance).length+')':'No unsaved marks';
}
let onlyUnlinked=false;
$('#unlinkedFilter').onclick=e=>{
 onlyUnlinked=!onlyUnlinked;
 e.currentTarget.setAttribute('aria-pressed',String(onlyUnlinked));
 e.currentTarget.textContent=onlyUnlinked?'Show all learners':'Show missing emails';
 filterStudents();
};
function filterStudents(){
 const filter=$('#filterRoster').value.trim().toLowerCase();
 for(const tr of $$('#rosterBody tr'))tr.hidden=!tr.cells[0].textContent.toLowerCase().includes(filter)||(onlyUnlinked&&Boolean(currentRoster[tr.sectionRowIndex]?.email));
}
$('#filterRoster').oninput=filterStudents;
function renderRoster(){
 if(!state.isAdmin)return;
 $('#rosterBody').innerHTML=currentRoster.map(s=>{
  const reg=safe(s.registerNumber),status=state.attendance[s.registerNumber];
  return '<tr><td><b>'+reg+'</b><div>'+safe(s.name)+'</div></td><td><div class="roster-email-editor"><input type="email" aria-label="Login email for '+reg+'" placeholder="College email" value="'+safe(s.email)+'"><button data-link="'+reg+'">Save email</button></div></td><td>'+safe(state.className)+'</td><td><div class="toggle-group">'+['Present','Absent'].map(label=>'<button data-register="'+reg+'" aria-pressed="'+(label===status)+'" class="'+(status===label?'chosen-'+label.toLowerCase():'')+'">'+label+'</button>').join('')+'</div></td></tr>';
 }).join('') || '<tr><td colspan="4">Add your first learners above to begin taking attendance.</td></tr>';
 filterStudents();recordSummary();
}
$('#rosterBody').onclick=async event=>{
 const b=event.target.closest('button');
 if(!b)return;
 const reg=b.dataset.register;
 if(reg){
  state.attendance[reg]=b.textContent;
  if(adminData.attendance[reg]===b.textContent)delete dirtyAttendance[reg];else dirtyAttendance[reg]=b.textContent;
  for(const x of b.parentElement.children){x.className=x===b?'chosen-'+x.textContent.toLowerCase():'';x.setAttribute('aria-pressed',x===b);}
  recordSummary();return;
 }
 const row=currentRoster.find(s=>s.registerNumber===b.dataset.link),input=b.previousElementSibling;
 if(!row||!input.reportValidity())return;
 const email=input.value.trim().toLowerCase();
 if(row.email===email)return;
 if(!confirm('Link '+row.name+' ('+row.registerNumber+') to '+(email||'no email')+'? Changing the email changes who can access this student record.'))return;
 b.disabled=input.disabled=true;
 try{await send('/api/admin/students',{registerNumber:row.registerNumber,email},'PATCH');row.email=email;renderMetrics();filterStudents();toast('Roster updated. Sign-in requires a verified account.');}
 catch(error){toast(error.message)}finally{b.disabled=input.disabled=false}
};
function renderMetrics(){
 const linked=currentRoster.filter(s=>s.email).length,percent=Math.round(100*linked/(currentRoster.length||1));
 $('.stat-number').style.setProperty('--linked',percent+'%');$('#progressNum').textContent=percent;$('#progressBar').style.width=percent+'%';
 $('#linkedTotal').textContent=linked+' of '+currentRoster.length+' learners';
 $('#lessonTotal').textContent=state.sessions.filter(s=>s.published).length+' published';
 const missing=currentRoster.length-linked;
 const today=state.sessions.filter(row=>row.date===adminData.today);
 const scheduled=today.filter(row=>row.published).length;
 $('#unlinkedTotal').textContent=missing+' of '+currentRoster.length+' missing an email';
 $('#setupSummary').textContent=linked+' of '+currentRoster.length+' emails linked · '+scheduled+' published for today · '+(today.length-scheduled)+' drafts · Course '+(state.courseStarted?'running':'paused');
 const steps=[];
 if(!currentRoster.length)steps.push('Add your class in Attendance.');
 else if(missing)steps.push('Use Attendance to link the missing college emails.');
 if(linked)steps.push('Each linked learner also needs a verified Supabase account.');
 if(!today.length)steps.push('Choose a topic and time in the planner below.');
 else if(!state.courseStarted||today.length>scheduled)steps.push('Check the draft schedule before publishing.');
 else steps.push('Lessons open at the scheduled time in India.');
 $('#setupAction').textContent=steps.join(' ');
 $('#workCount').textContent='Submitted work · '+adminData.submissions.length;
 $('#workList').innerHTML=adminData.submissions.map(r=>{
  const student=currentRoster.find(s=>s.id===r.studentId),lesson=state.sessions.find(s=>s.id===r.lessonId);
  const result=r.score===null?r.response:r.score+'/10 · Attempt '+r.attempts;
  return '<div class="work-row"><b>'+safe(student?.name||'Inactive student')+' · '+safe(student?.registerNumber||'')+'</b> — '+safe(lesson?.title||'Lesson')+'<br>'+safe(result)+'</div>';
 }).join('')||'<p>No work submitted on this date.</p>';
}
async function loadAdminState(date=selectedAttendanceDate){
 const data=await apiRequest('/api/admin/state'+(date?'?date='+encodeURIComponent(date):''));
 const sameDay=selectedAttendanceDate===data.attendanceDate;
 adminData=data;studentProfile=null;
 if(!sameDay)dirtyAttendance={};
 Object.assign(state,data.settings,{sessions:data.sessions,attendance:{...data.attendance,...dirtyAttendance},isAdmin:true,isStudent:false,previewKey:data.previewKey});
 currentRoster=data.roster;selectedAttendanceDate=data.attendanceDate;
 $('#recordDate').value=$('#attendanceDate').textContent=selectedAttendanceDate;
 $('#recordDate').max=data.today;
 updateAdmin();updateRoleUI();renderRoster();renderMetrics();
 $('#adminStatus').textContent=workspaceLabel();
 $('#pauseCourse').hidden=!state.courseStarted;
 $('#practiceLevel').textContent=state.level+' practice';
 for(const button of $$('#levelSwitch button'))button.classList.toggle('active',button.dataset.level===state.level);
 if(!$('#lessonPrompt').value)prefillLesson();
}
$('#adminSchedulePreview').addEventListener('click',async e=>{
 const id=e.target.dataset.removeSession;
 if(!id||!confirm('Remove this lesson? Lessons with submitted work will be kept.'))return;
 try{await apiRequest('/api/admin/lessons?id='+encodeURIComponent(id),{method:'DELETE'});await loadAdminState();toast('Lesson removed.')}catch(error){toast(error.message)}
});

async function perform(button,action){
 if(button.disabled)return;
 button.disabled=true;
 try{await action()}catch(error){toast(error.message)}finally{button.disabled=false}
}
$('#saveAttendance').onclick=e=>perform(e.currentTarget,async()=>{
 const attendance={...dirtyAttendance},date=selectedAttendanceDate;
 await send('/api/admin/attendance',{date,attendance},'PUT');
 if(selectedAttendanceDate===date){
  Object.assign(adminData.attendance,attendance);
  for(const [reg,value] of Object.entries(attendance)){
   if(state.attendance[reg]===value)delete dirtyAttendance[reg];else dirtyAttendance[reg]=state.attendance[reg];
  }
  recordSummary();
 }
 toast('Attendance saved for '+date+'.');
}).finally(recordSummary);
$('#recordDate').onchange=async e=>{
 if(Object.keys(dirtyAttendance).length){e.target.value=selectedAttendanceDate;return toast('Save your attendance changes before switching dates.')}
 try{await loadAdminState(e.target.value)}catch(error){e.target.value=selectedAttendanceDate;toast(error.message)}
};
$('#reloadRecords').onclick=e=>perform(e.currentTarget,()=>loadAdminState());
function downloadRecords(template){
 if(!template && Object.keys(dirtyAttendance).length)return toast('Save attendance before downloading it.');
 const rows=[template?['registerNumber','name','email']:['registerNumber','name','date','status'],
 ...currentRoster.map(s=>template?[s.registerNumber,s.name,s.email]:[s.registerNumber,s.name,selectedAttendanceDate,state.attendance[s.registerNumber]])];
 const csv=rows.map(row=>row.map(cell=>'"'+String(cell).replace(/^\s*[=+\-@\t\r]/,"'$&").replaceAll('"','""')+'"').join(',')).join('\r\n');
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));
 a.download=template?'roster-template.csv':'attendance-'+selectedAttendanceDate+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
$('#exportAttendance').onclick=()=>downloadRecords(false);
$('#rosterTemplate').onclick=()=>downloadRecords(true);
function parseRoster(text){
 const lines=text.trim().split(/\r?\n/).filter(line=>line.trim());
 const learners=[];
 for(const line of lines){
  const delimiter=line.includes('\t')?'\t':',';
  const fields=[''];let quoted=false;
  for(let i=0;i<line.length;i++){
   if(line[i]==='"'){
    if(quoted&&line[i+1]==='"'){fields[fields.length-1]+='"';i++}else quoted=!quoted;
   } else if(!quoted&&line[i]===delimiter)fields.push('');
   else fields[fields.length-1]+=line[i];
  }
  const [registerNumber,name,email='']=fields.map(x=>x.trim());
  if(/^register ?number$/i.test(registerNumber))continue;
  if(quoted||fields.length>3||!name||!registerNumber)throw new Error('Each row needs a register number and full name. The email can be blank.');
  learners.push({registerNumber,name,email});
 }
 return learners;
}
$('#rosterFile').onchange=async event=>{
 const picker=event.currentTarget,file=picker.files[0],admin=adminData;
 if(!file||!state.isAdmin)return;
 const box=$('#newLearners');
 try{
  if(!/\.(csv|tsv)$/i.test(file.name)||file.size>256*1024)throw new Error('Use a CSV or TSV file up to 256 KB.');
  const raw=await file.text();
  if(!state.isAdmin||adminData!==admin||file!==picker.files[0])return;
  const rows=parseRoster(raw);
  if(!rows.length||rows.length>250)throw new Error('Choose 1 to 250 rows at a time.');
  if(box.value.trim()&&!confirm('Replace the rows in the preview with the selected file?')){picker.value='';return}
  box.value=raw;
  $('#importStatus').textContent=rows.length+' rows ready to review. Check names and email addresses before saving.';
 }catch(error){picker.value='';$('#importStatus').textContent=error.message}
};
$('#importRoster').onsubmit=e=>{
 e.preventDefault();const form=e.currentTarget;
 perform(form.querySelector('button'),async()=>{
  const learners=parseRoster($('#newLearners').value);
  if(!learners.length||!confirm('Save '+learners.length+' roster rows to '+state.college+' · '+state.className+'?'))return;
  const result=await send('/api/admin/students',{learners});
  form.reset();$('#importStatus').textContent=result.count+' rows saved. A verified account is required for each login.';
  await loadAdminState();
 });
};
$('#createCollege').onsubmit=e=>{
 e.preventDefault();const form=e.currentTarget;
 perform(form.querySelector('button'),async()=>{
  const college=$('#college').value.trim(),cohort=$('#cohort').value.trim(),administrator=$('#firstAdmin').value.trim();
  if(!confirm('Appoint '+administrator+' as the administrator of '+college+' · '+cohort+'?'))return;
  await send('/api/admin/students',{action:'college',college,cohort,administrator});
  $('#provisionStatus').textContent=college+' · '+cohort+' created. '+administrator+' can sign in with a verified account. Your current workspace stays separate.';
  form.reset();
 });
};
$('#saveSettings').onclick=e=>perform(e.currentTarget,async()=>{
 await send('/api/admin/settings',{syllabus:$('#syllabusSelect').value,accent:$('#accentAdmin').value,level:$('#levelAdmin').value},'PUT');
 await loadAdminState();toast('Class settings saved.');
});
$('#addLesson').onclick=e=>perform(e.currentTarget,async()=>{
 const date=$('#startDate').value,time=$('#classTime').value,kind=$('#assignmentKind').value;
 const briefing=kind==='briefing',assessment=briefing?'':kind;
 const material=briefing?'Listen at normal speed. Take notes on the project meeting, team updates and delivery plan. The briefing repeats so that you can check your notes.':assessment?'':$('#lessonMaterial').value.trim(),prompt=assessment?'':$('#lessonPrompt').value.trim();
 if(!date||!time||(!assessment&&(!material||!prompt)))return toast('Choose a date and time and complete the lesson and instructions.');
 const selected=describeLesson();
 if(briefing){selected.unit='Listening challenge';selected.title='Five-minute project briefing'}
 if(assessment){selected.unit='Assessment';selected.title=$('#assignmentKind').selectedOptions[0].textContent.split(' · ')[0]}
 await send('/api/admin/lessons',{date,time,assessment,material,prompt,...selected});
 await loadAdminState();$('#startDate').value=date;$('#classTime').value=time;
 toast('Draft saved. Publish the schedule to release it at the selected time.');
});
function toggleCourse(button,running){
 perform(button,async()=>{
  if(!running&&!confirm('Pause access to all lessons in this class? Saved work will be kept.'))return;
  await send('/api/admin/publish',{running});
  await loadAdminState();toast(running?'Schedule published. Lessons open at their assigned times.':'Course paused.');
 });
}
$('#startCourse').onclick=e=>toggleCourse(e.currentTarget,true);
$('#pauseCourse').onclick=e=>toggleCourse(e.currentTarget,false);
function renderStudentTasks(data){
 window.ClearSpeakCoach?.cancel();
 stopChallenge();stopListeningAudio();recognition?.abort();
 $('#studentIdentity').textContent=data.student.name+' · '+data.student.registerNumber;
 $('#learnerProgress').textContent=data.today+' IST · '+tasks.filter(t=>t.completed).length+' of '+tasks.length+' submitted · Attendance — '+data.attendance;
 const list=$('#studentTaskList');
 if(!tasks.length){
  list.innerHTML='<div class="activity-card"><h2>'+(data.courseStarted?'No lessons open right now':'Waiting for your administrator')+'</h2><p>Tasks appear here on their scheduled day and time in India. Refresh when your teacher starts the lesson.</p></div>';
  return;
 }
 const drafts=new Map($$('[data-task-response]').map(x=>[x.dataset.taskResponse,x.value]));
 list.replaceChildren();
 for(const task of tasks){
  const article=document.createElement('article');
  article.className='activity-card task-card'+(task.completed?' completed':'');
  article.innerHTML='<div class="panel-head"><div><div class="eyebrow">'+safe(task.unit)+' · '+safe(task.time)+' IST</div><h2>'+safe(task.title)+'</h2></div><span class="status">'+(task.completed?'Submitted':'Open')+'</span></div>';
  list.append(article);
  const add=(tag,text,cls='')=>{const el=document.createElement(tag);el.className=cls;el.textContent=text;article.append(el);return el};
  if(task.assessment){
   const max=task.assessment==='beginner'?3:1;
   add('p',(task.completed?'Congratulations! Your latest score is '+task.score+'/10. ':'10 questions · 10 marks. ')+'Attempts used — '+task.attempts+' of '+max+'.');
   if(task.attempts<max)add('button',task.completed?'Try again':'Start test','action').onclick=()=>{
    state.assignedQuiz=task;go('tests');startQuiz(task.assessment);
   };
   continue;
  }
  const [sample,instructions]=examples[task.unit]||examples['MNC Foundations'];
  const text=task.material||sample;
  const material=add('div',text,'task-material');
  const controls=add('div','','button-row');
  if(task.unit==='Listening challenge'){
   const play=add('button','Start 5-minute challenge','action');
   const timer=add('span','05:00','timer');controls.append(play,timer);
   play.onclick=()=>runChallenge(play,timer,task.id);
  }else{
  const play=add('button','▶ Listen','action'),stop=add('button','Stop','action secondary');
  const pace=add('select','','pill-select');pace.setAttribute('aria-label','Playback speed');
  for(const [name,speed] of [['Slow',.72],['Medium',.9],['Normal',1]])pace.add(new Option(name,speed));
  const idx=curriculum[0].lessons.indexOf(task.title);
  pace.selectedIndex=task.unit==='Unit I'&&idx>=0?Math.min(2,idx):['Beginner','Medium','Advanced'].indexOf(state.level);
  controls.append(play,stop,pace);
  play.onclick=()=>{
    stopChallenge();recognition?.abort();
    const u=speak(text,Number(pace.value));
    if(!u)return;
    play.textContent='Playing…';
    u.onend=u.onerror=()=>{play.textContent='▶ Listen';material.textContent=text};
    if(state.level==='Beginner')u.onboundary=e=>{
      if(!e.charLength)return;
      const word=document.createElement('mark');word.textContent=text.slice(e.charIndex,e.charIndex+e.charLength);
      material.replaceChildren(text.slice(0,e.charIndex),word,text.slice(e.charIndex+e.charLength));
    };
  };
  stop.onclick=()=>{stopListeningAudio();play.textContent='▶ Listen';material.textContent=text};
  }
  add('p',task.prompt||instructions);
  const label=add('label','Your response'),input=add('textarea','','textarea');
  input.id=label.htmlFor='answer-'+task.id;input.dataset.taskResponse=task.id;
  input.maxLength=5000;input.value=task.completed?task.response:drafts.get(task.id)||'';
  input.disabled=task.completed;
  if(task.completed){add('p','Your work has been saved.','feedback');continue}
  const actions=add('div','','button-row');
  const mic=add('button','Speak','action secondary'),check=add('button','Review draft','action secondary'),submit=add('button','Submit response','action');
  actions.append(mic,check,submit);
  window.ClearSpeakCoach?.mount(article,input);
  const feedback=add('p','Only you and your college administrators can read this response.','feedback');
  feedback.setAttribute('role','status');
  mic.onclick=()=>{
   if(mic.dataset.recording){recognition?.stop();return}
   const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
   if(!Speech){feedback.textContent='Speech recognition is unavailable here. Type your response instead.';return}
   stopChallenge();stopListeningAudio();recognition?.abort();
   const rec=recognition=new Speech();rec.lang=state.accent;
   rec.onresult=e=>{input.value=(input.value+' '+e.results[0][0].transcript).trim().slice(0,5000);input.dispatchEvent(new Event('input'));feedback.textContent='Check your transcript before submitting.'};
   rec.onerror=()=>{feedback.textContent='Could not hear your response. Check microphone access or type it.'};
   rec.onend=()=>{delete mic.dataset.recording;mic.textContent='Speak';submit.disabled=false};
   try{rec.start();mic.dataset.recording='true';mic.textContent='Stop recording';submit.disabled=true;feedback.textContent='Listening…'}catch{rec.onend();rec.onerror()}
  };
  check.onclick=()=>{
   const reply=input.value.trim(),tips=[];
   if(reply.split(/\s+/).length<8)tips.push('Add a complete sentence with a specific detail.');
   if(!/^[A-Z]/.test(reply))tips.push('Start with a capital letter.');
   if(!/[.!?]$/.test(reply))tips.push('Check the final punctuation.');
   if(!/\b(because|by|before|after|so|will|next|then)\b|\d/i.test(reply))tips.push('Include a reason, deadline or next step.');
   feedback.textContent=tips.join(' ')||'Your draft has a clear structure. Read it aloud and check that it answers the prompt.';
  };
  submit.onclick=()=>perform(submit,async()=>{
    const response=input.value.trim();if(!response)return toast('Speak or type your answer first.');
    await send('/api/student',{taskId:task.id,response});await loadStudentState();toast('Response saved. Well done!');
  });
 }
}
async function finishAssignedQuiz(){
 const task=state.assignedQuiz;
 if(!task||state.answers.includes(null))return;
 const button=$('#quizSubmit');
 await perform(button,async()=>{
  const result=await send('/api/student',{taskId:task.id,response:state.answers.join(','),previousAttempts:task.attempts});
  button.style.display='none';$('#quizProgress').style.width='100%';$('#quizCounter').textContent='Complete';
  $('#quizContent').innerHTML='<h2>Congratulations!</h2><p>'+Number(result.score)+' / 10 marks · Attempt '+Number(result.attempts)+'</p><q>Every clear sentence is a step towards confident communication.</q>';
  await loadStudentState();
 });
}
$('#returnTasks').onclick=()=>go('student-task');
async function loadStudentState(){
 const data=await apiRequest('/api/student');
 studentProfile=data.student;tasks=data.tasks;
 Object.assign(state,{className:data.className,college:data.college,syllabus:data.syllabus,accent:data.accent,level:data.level,courseStarted:data.courseStarted,isAdmin:false,isStudent:true});
 updateRoleUI();renderStudentTasks(data);
}
$('#refreshTasks').onclick=e=>perform(e.currentTarget,async()=>{recognition?.abort();stopListeningAudio();await loadStudentState()});
let adminLoginInFlight = false;
document.querySelector('#loginForm').onsubmit = async event => {
  event.preventDefault();
  if (adminLoginInFlight) return;

  adminLoginInFlight = true;
  const form = event.currentTarget;
  const submitButton = form.querySelector('button[type="submit"]');
  const originalLabel = submitButton?.textContent || 'Sign in';
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = 'Signing in…';
    submitButton.setAttribute('aria-busy', 'true');
  }

  const email = document.querySelector('#username').value.trim();
  const password = document.querySelector('#password').value;
  try {
    await apiRequest('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    document.querySelector('#loginModal').classList.remove('open');
    document.querySelector('#password').value = '';
    await loadAdminState();
    go('admin');
    toast('Administrator access enabled.');
  } catch (error) {
    toast(error.message);
  } finally {
    adminLoginInFlight = false;
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = originalLabel;
      submitButton.removeAttribute('aria-busy');
    }
  }
};

function openRecoveryForm(sourceEmail, sourceModal) {
  document.querySelector('#recoveryEmail').value = document.querySelector(sourceEmail).value.trim();
  document.querySelector(sourceModal).classList.remove('open');
  document.querySelector('#recoveryModal').classList.add('open');
}

document.querySelector('#adminForgotPassword').onclick = () => openRecoveryForm('#username', '#loginModal');
document.querySelector('#studentForgotPassword').onclick = () => openRecoveryForm('#studentEmail', '#studentLoginModal');
document.querySelector('#cancelRecovery').onclick = () => document.querySelector('#recoveryModal').classList.remove('open');
document.querySelector('#recoveryModal').onclick = event => { if (event.target.id === 'recoveryModal') event.currentTarget.classList.remove('open'); };
document.querySelector('#recoveryForm').onsubmit = async event => {
  event.preventDefault();
  const button = document.querySelector('#sendRecovery');
  button.disabled = true;
  try {
    await apiRequest('/api/auth/login', { method: 'POST', body: JSON.stringify({ action: 'recover', email: document.querySelector('#recoveryEmail').value.trim() }) });
    document.querySelector('#recoveryModal').classList.remove('open');
    toast('If that email has an account, a password reset link has been sent.');
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
  }
};

function openPasswordResetFromUrl() {
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  const query = new URLSearchParams(window.location.search);
  const authType = fragment.get('type') || query.get('type');
  const isRecoveryCallback = authType === 'recovery' || query.get('auth') === 'recovery';
  const hasLinkError = Boolean(
    fragment.get('error') || fragment.get('error_code') || fragment.get('error_description')
    || query.get('error') || query.get('error_code') || query.get('error_description')
  );

  const clearCallbackTokens = () => {
    const cleanUrl = new URL(window.location.href);
    ['auth', 'access_token', 'refresh_token', 'expires_in', 'token_type', 'type', 'error', 'error_code', 'error_description']
      .forEach(key => cleanUrl.searchParams.delete(key));
    cleanUrl.hash = '';
    window.history.replaceState({}, document.title, `${cleanUrl.pathname}${cleanUrl.search}`);
  };

  if (hasLinkError && (isRecoveryCallback || authType === 'invite')) {
    clearCallbackTokens();
    const message = isRecoveryCallback
      ? 'That reset link has expired or was already used. Request one new link, then open the newest email once.'
      : 'That account link has expired or was already used. Ask an administrator for a new link.';
    toast(message);
    if (isRecoveryCallback) document.querySelector('#recoveryModal')?.classList.add('open');
    return;
  }

  if (!['recovery', 'invite'].includes(authType)) return;
  recoveryAccessToken = fragment.get('access_token') || query.get('access_token') || '';
  clearCallbackTokens();
  if (!recoveryAccessToken) {
    toast('That reset link has expired or was already used. Request one new link, then open the newest email once.');
    if (authType === 'recovery') document.querySelector('#recoveryModal')?.classList.add('open');
    return;
  }

  document.querySelector('#passwordResetModal').classList.add('open');
}

document.querySelector('#passwordResetForm').onsubmit = async event => {
  event.preventDefault();
  const password = document.querySelector('#newPassword').value;
  const confirmation = document.querySelector('#confirmNewPassword').value;
  if (password.length < 12) return toast('Choose a password with at least 12 characters.');
  if (password !== confirmation) return toast('The passwords do not match.');
  const button = document.querySelector('#saveNewPassword');
  button.disabled = true;
  try {
    await apiRequest('/api/auth/login', { method: 'POST', body: JSON.stringify({ action: 'update-password', accessToken: recoveryAccessToken, password }) });
    recoveryAccessToken = '';
    document.querySelector('#newPassword').value = '';
    document.querySelector('#confirmNewPassword').value = '';
    document.querySelector('#passwordResetModal').classList.remove('open');
    toast('Password updated. Sign in with your new password.');
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
  }
};

let studentLoginInFlight = false;
document.querySelector('#studentLoginForm').onsubmit = async event => {
  event.preventDefault();
  if (studentLoginInFlight) return;
  studentLoginInFlight = true;
  const submitButton = event.currentTarget.querySelector('button[type="submit"]');
  const originalLabel = submitButton?.textContent || 'Student sign in';
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = 'Signing in…';
    submitButton.setAttribute('aria-busy', 'true');
  }
  const email = document.querySelector('#studentEmail').value.trim();
  const password = document.querySelector('#studentPassword').value;
  try {
    await apiRequest('/api/auth/student-login', { method: 'POST', body: JSON.stringify({ email, password }) });
    document.querySelector('#studentLoginModal').classList.remove('open');
    document.querySelector('#studentPassword').value = '';
    await loadStudentState();
    go('student-task');
    toast(`Welcome, ${studentProfile?.name || 'student'}.`);
  } catch (error) { toast(error.message); }
  finally {
    studentLoginInFlight = false;
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = originalLabel;
      submitButton.removeAttribute('aria-busy');
    }
  }
};

document.querySelector('#studentGateLoginBtn').onclick = () => document.querySelector('#studentLoginModal').classList.add('open');
document.querySelector('#cancelStudentLogin').onclick = () => document.querySelector('#studentLoginModal').classList.remove('open');
document.querySelector('#studentLoginModal').onclick = event => { if (event.target.id === 'studentLoginModal') event.currentTarget.classList.remove('open'); };

$('#cancelReset').onclick=()=>{recoveryAccessToken='';$('#passwordResetForm').reset();$('#passwordResetModal').classList.remove('open')};
const dialogs=$$('.modal-backdrop');
for(const el of dialogs){
 el.setAttribute('role','dialog');el.setAttribute('aria-modal','true');el.setAttribute('aria-label',el.querySelector('h2').textContent);
}
const dialogObserver=new MutationObserver(()=>{
 const active=dialogs.find(el=>el.classList.contains('open'));
 $('#launchGate').inert=!!active;
 $('.app').inert=!!active||$('.app').hidden;
 if(active)active.querySelector('input')?.focus();
});
for(const dialog of dialogs) dialogObserver.observe(dialog,{attributes:true,attributeFilter:['class']});
document.addEventListener('keydown',event=>{
 if(event.key==='Escape')dialogs.find(el=>el.classList.contains('open'))?.querySelector('[id^=cancel]')?.click();
});
async function restoreBackendSession(){
 const buttons=[$('#studentGateLoginBtn'),$('#gateLoginBtn')];
 buttons.forEach(b=>b.disabled=true);
 try{
  const session=await apiRequest('/api/auth/session');
  if(session.authenticated&&session.role==='admin'){await loadAdminState();go('home')}
  else if(session.authenticated&&session.role==='student'){await loadStudentState();go('student-task')}
 }catch{lockScreen('Could not restore your session. Check your connection and sign in again.')}
 finally{buttons.forEach(b=>b.disabled=false)}
}
openPasswordResetFromUrl();
if(!recoveryAccessToken)restoreBackendSession();
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});

