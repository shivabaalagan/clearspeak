import {adminContext,json,methodNotAllowed,readJson,supabaseRest,reportError} from '../../lib/runtime.js';

const validEmail = value => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const validRegister = value => /^[A-Z0-9][A-Z0-9._/-]{0,31}$/.test(value);

export default async function handler(req,res) {
  if (!['PATCH','POST'].includes(req.method)) return methodNotAllowed(res,['PATCH','POST']);
  const admin = await adminContext(req,res);
  if (!admin) return;
  const token = admin.accessToken;
  try {
    const body = await readJson(req);
    if (req.method === 'POST' && body.action === 'college') {
      if (!admin.canProvision) return json(res,403,{error:'Only a platform administrator can add a college.'});
      const college = String(body.college || '').trim();
      const cohort = String(body.cohort || '').trim();
      const administrator = String(body.administrator || '').trim().toLowerCase();
      if (college.length<2 || college.length>100 || !/^[a-zA-Z0-9][a-zA-Z0-9 ._/-]{0,39}$/.test(cohort) || !validEmail(administrator))
        return json(res,400,{error:'Enter a college name, class and administrator email.'});
      await supabaseRest('rpc/create_college',{method:'POST',token,body:{college,cohort,administrator}});
      return json(res,201,{created:true});
    }
    if (req.method === 'POST') {
      const rows = body.learners;
      if (!Array.isArray(rows) || !rows.length || rows.length>250) return json(res,400,{error:'Import 1 to 250 learners at a time.'});
      const seen = new Set();
      const learners = rows.map(row=>({
        name:String(row?.name||'').trim(),registerNumber:String(row?.registerNumber||'').trim().toUpperCase(),email:String(row?.email||'').trim().toLowerCase()
      }));
      for (const row of learners) {
        if (!validRegister(row.registerNumber) || !row.name || row.name.length>120 || (row.email && !validEmail(row.email)) || seen.has(row.registerNumber))
          return json(res,400,{error:'Check names, register numbers, duplicate rows and email addresses.'});
        seen.add(row.registerNumber);
      }
      const count = await supabaseRest('rpc/import_learners',{method:'POST',token,body:{learners}});
      return json(res,200,{count});
    }
    const registerNumber = String(body.registerNumber||'').trim().toUpperCase();
    const email = String(body.email||'').trim().toLowerCase();
    if (!validRegister(registerNumber) || (email && !validEmail(email))) return json(res,400,{error:'Check the register number and email.'});
    const rows = await supabaseRest('students',{method:'PATCH',query:{workspace_id:'eq.'+admin.workspace,register_number:'eq.'+registerNumber,active:'eq.true'},body:{email:email||null},prefer:'return=representation',token});
    if (!rows.length) return json(res,404,{error:'Student not found.'});
    return json(res,200,{registerNumber,email});
  } catch(error) {
    if(error.status===409) return json(res,409,{error:'A register number or email is already linked. Check the details. No changes were saved.'});
    return reportError(res,error,'Could not save these details. Check the entries and try again.');
  }
}
