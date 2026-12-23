import {adminContext,json,methodNotAllowed,readJson,supabaseRest,reportError} from '../../lib/runtime.js';

export default async function handler(req,res) {
  if (req.method !== 'POST') return methodNotAllowed(res,['POST']);
  const admin = await adminContext(req,res);
  if (!admin) return;
  try {
    const {running=true} = await readJson(req);
    if (typeof running !== 'boolean') return json(res,400,{error:'Choose publish or pause.'});
    await supabaseRest('rpc/publish_course',{method:'POST',token:admin.accessToken,body:{running}});
    return json(res,200,{courseStarted:running});
  } catch (error) {
    return reportError(res,error,'Could not update the course. Check that a lesson has been added.');
  }
}
