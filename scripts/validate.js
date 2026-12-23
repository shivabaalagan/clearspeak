import {mkdirSync,copyFileSync,readFileSync} from 'node:fs';
import {Script} from 'node:vm';
import assert from 'node:assert/strict';
const source=f=>readFileSync(f,'utf8');
const page=source('index.html');
assert.match(page,/<body>[\s\S]+id="launchGate"[\s\S]+<\/body>\s*<\/html>\s*$/);
const ids=[...page.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);
assert.equal(ids.length,new Set(ids).size,'Repeated page ID');
for(const file of ['tutor.css','workspace.css','tutor.js','backend-client.js','coach.js']){
 assert.ok(page.includes('"/'+file+'"'));
 assert.ok(source(file).length>1000);
}
const browserCode=source('tutor.js')+'\n'+source('backend-client.js');
new Script(browserCode+'\n'+source('coach.js'));
assert.match(source('coach-worker.js'),/allowRemoteModels\s*=\s*false/);
assert.doesNotMatch(browserCode+page,/SUPABASE_SERVICE_ROLE|sb_secret_|CLEAR_SPEAK_SESSION_SECRET/);
for(const match of browserCode.matchAll(/(?:\$|querySelector)\(['"]#([\w-]+)['"]\)/g)){
 if(!['scheduleExpand'].includes(match[1]))assert.ok(ids.includes(match[1]),'Missing element '+match[1]);
}
console.log('ClearSpeak page, scripts and assets verified.');

// Keep source, migrations and environment files outside the public directory.
mkdirSync('public',{recursive:true});
for(const file of ['index.html','privacy.html','tutor.js','backend-client.js','tutor.css','workspace.css','coach.js','coach-worker.js']){
 copyFileSync(file,'public/'+file);
}
