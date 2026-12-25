// Run page startup and both roles against a tiny DOM stand-in. Layout and media need real browser checks.
import {test} from 'node:test';
import vm from 'node:vm';
import fs from 'node:fs';
test('the page controller can enter and leave both workspaces',async()=>{
const html=fs.readFileSync('index.html','utf8');
const nodes=new Map();
class Elem {
 value='';textContent='';hidden=false;dataset={};style={setProperty(){}};classList={toggle(){},remove(){},add(){},contains(){return false}};
 constructor(id){this.id=id;if(id==='topicSelectAdmin')this.value='MNC-0';if(id==='topicSelect')this.value='0'}
 querySelector(s){return element(s)}
 setAttribute(){}removeAttribute(){}add(){}remove(){}addEventListener(){}replaceChildren(){}append(){}closest(){return new Elem()}querySelectorAll(){return []}
}
const element=s=>{
 if(/^#[a-zA-Z0-9_-]+$/.test(s)&&!html.includes('id="'+s.substring(1)+'"')){
   if(s==='#scheduleExpand')return null;
   throw Error('Missing selector '+s);
 }
 if(!nodes.has(s))nodes.set(s,new Elem(s.slice(1)));return nodes.get(s);
};
const document={querySelector:element,querySelectorAll:()=>[],addEventListener(){},createElement:s=>new Elem(s),body:new Elem()};
const today='2026-12-23';
const sandbox={console,document,URLSearchParams,URL,AbortSignal,Option:Elem,location:{search:'',hash:''},scrollTo(){},addEventListener(){},setTimeout(){},clearTimeout(){},clearInterval(){},MutationObserver:class {observe(){}},fetch:async path=>Response.json(path.includes('admin')?{attendanceDate:today,today,settings:{college:'Sample',className:'Students',syllabus:'23ENP101',accent:'en-GB',level:'Beginner',courseStarted:false,startDate:today,classTime:'09:00'},canProvision:true,attendance:{},roster:[],sessions:[],submissions:[]}:path==='/api/student'?{student:{name:'Test learner',registerNumber:'A1'},tasks:[{title:'Test',unit:'Unit I',time:'00:00',id:'x',response:'',assessment:null},{title:'Quiz',unit:'Assessment',time:'00:01',id:'y',assessment:'beginner',attempts:0},{title:'Briefing',unit:'Listening challenge',id:'z',time:'00:02'}],today,attendance:'Not marked',level:'Beginner'}:{authenticated:false})};
sandbox.window=sandbox;vm.createContext(sandbox);
for(const file of ['tutor.js','backend-client.js'])vm.runInContext(fs.readFileSync(file,'utf8'),sandbox,{filename:file});
await vm.runInContext(`(async()=>{
 await loadAdminState();
 const imported=parseRoster('registerNumber,name,email\\nE001,"Doe, Alex",alex@example.invalid\\nE002\\tSam');
 if(imported.length!==2||imported[0].name!=='Doe, Alex'||imported[1].email!=='')throw Error('Roster import failed');
 if(!$('#setupSummary').textContent.includes('emails linked'))throw Error('Missing readiness summary');
 for(const s of ['admin','home','attendance','lessons','practice','listening','reading','tests'])go(s);
 lockScreen();
 await loadStudentState();go('student-task');
 state.assignedQuiz=tasks[1];go('tests');startQuiz('beginner');
 go('student-task');lockScreen();
})()`,sandbox);
});
