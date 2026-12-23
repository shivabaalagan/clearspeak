import {createHash} from 'node:crypto';

// Pwned Passwords range protocol. Keep passwords and full digests out of logs and requests.
export async function isCompromised(password) {
  const digest=createHash('sha1').update(password,'utf8').digest('hex').toUpperCase();
  const result=await fetch('https://api.pwnedpasswords.com/range/'+digest.slice(0,5),{
    headers:{'Add-Padding':'true','User-Agent':'ClearSpeak-Password-Check'},
    redirect:'error',signal:AbortSignal.timeout(7000)
  });
  if (!result.ok) throw new Error('Password check unavailable');
  const rows=(await result.text()).trim().split(/\r?\n/);
  if (!rows.length || !rows.every(line=>/^[0-9A-F]{35}:\d+$/i.test(line))) throw new Error('Password check unavailable');
  return rows.some(line=>line.slice(0,35).toUpperCase()===digest.slice(5) && Number(line.slice(36))>0);
}
