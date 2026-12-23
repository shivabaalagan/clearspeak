import {json,methodNotAllowed} from '../lib/runtime.js';

// The sign-in page has no dependency on a college or its publication state.
export default function handler(req,res) {
  if (req.method !== 'GET') return methodNotAllowed(res,['GET']);
  return json(res,200,{courseStarted:false,sessions:[]});
}
