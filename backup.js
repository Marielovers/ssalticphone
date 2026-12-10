'use strict';
// Server-only storage. S3 Signature V4 (R2 region auto), with no npm dependencies.
const crypto=require('node:crypto'),fs=require('node:fs/promises'),path=require('node:path'),zlib=require('node:zlib'),{promisify}=require('node:util');
const gzip=promisify(zlib.gzip),gunzip=promisify(zlib.gunzip);
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const hmac=(key,v)=>crypto.createHmac('sha256',key).update(v).digest();
const enc=s=>encodeURIComponent(s).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function parallel(items,fn){let arr=[...items],i=0;let results=await Promise.allSettled(Array.from({length:Math.min(4,arr.length)},async()=>{while(i<arr.length){let x=arr[i++];await fn(x);}}));let failure=results.find(x=>x.status==='rejected');if(failure)throw failure.reason;}
const prefix='ssalticphone/v1/';
const configKeys=['R2_ACCOUNT_ID','R2_BUCKET','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY'];
function makeStorage(env=process.env){
 if(env.BACKUP_LOCAL_DIR){if(env.RENDER==='true')throw Error('Render에서는 BACKUP_LOCAL_DIR 대신 R2를 사용하세요.');let dir=path.resolve(env.BACKUP_LOCAL_DIR);return {kind:'local',async put(k,b){let p=path.join(dir,k);await fs.mkdir(path.dirname(p),{recursive:true});let tmp=p+'.'+crypto.randomUUID()+'.tmp';await fs.writeFile(tmp,b,{mode:0o600});await fs.rename(tmp,p)},async get(k){try{return await fs.readFile(path.join(dir,k))}catch(e){if(e.code==='ENOENT')return null;throw e}},async del(k){await fs.rm(path.join(dir,k),{force:true})},async list(p){let out=[];async function walk(d){let es;try{es=await fs.readdir(d,{withFileTypes:true})}catch(e){if(e.code==='ENOENT')return;throw e}for(let e of es){let f=path.join(d,e.name);if(e.isDirectory())await walk(f);else if(!e.name.endsWith('.tmp'))out.push(path.relative(dir,f).split(path.sep).join('/'))}}await walk(dir);return out.filter(k=>k.startsWith(p))}};}
 if(!configKeys.some(k=>env[k]))return null;
 if(!configKeys.every(k=>env[k]))throw Error('R2 환경 변수 4개를 모두 설정하세요.');
 const account=env.R2_ACCOUNT_ID,bucket=env.R2_BUCKET,access=env.R2_ACCESS_KEY_ID,secret=env.R2_SECRET_ACCESS_KEY;
 if(!/^[a-f0-9]{32}$/i.test(account)||!/^[a-z0-9][a-z0-9-]{1,62}$/.test(bucket))throw Error('R2 계정 ID 또는 버킷 이름 형식 오류');
 let host=account+'.r2.cloudflarestorage.com';
 async function send(method,key='',params={},payload=Buffer.alloc(0)){
  let uri='/'+enc(bucket)+(key?'/'+key.split('/').map(enc).join('/'):'');let query=Object.entries(params).map(([k,v])=>[enc(k),enc(v)]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0).map(x=>x.join('=')).join('&');
  let stamp=new Date().toISOString().replace(/[:-]|\.\d{3}/g,''),day=stamp.slice(0,8),digest=hash(payload),scope=day+'/auto/s3/aws4_request',signed='host;x-amz-content-sha256;x-amz-date';
  let canonical=[method,uri,query,`host:${host}\nx-amz-content-sha256:${digest}\nx-amz-date:${stamp}\n`,signed,digest].join('\n');
  let keySign=hmac(hmac(hmac(hmac('AWS4'+secret,day),'auto'),'s3'),'aws4_request');let signature=hmac(keySign,['AWS4-HMAC-SHA256',stamp,scope,hash(canonical)].join('\n')).toString('hex');
  let headers={'x-amz-content-sha256':digest,'x-amz-date':stamp,authorization:`AWS4-HMAC-SHA256 Credential=${access}/${scope}, SignedHeaders=${signed}, Signature=${signature}`};
  for(let i=0;i<3;i++){try{let r=await fetch('https://'+host+uri+(query?'?'+query:''),{method,headers,...(method==='PUT'?{body:payload}:{}),signal:AbortSignal.timeout(12000),redirect:'error'});if(r.status===404&&method==='GET'&&key)return null;if(!r.ok){let e=Error('R2 '+method+' HTTP '+r.status);e.retry=r.status===429||r.status>=500;throw e}return Buffer.from(await r.arrayBuffer());}catch(e){if(i===2||e.retry===false)throw e;await sleep(350*(i+1));}}
 }
 const xml=s=>s.replace(/&(?:amp|lt|gt|quot|apos);/g,v=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"})[v]);
 return {kind:'R2',put:(k,b)=>send('PUT',k,{},b),get:k=>send('GET',k),del:k=>send('DELETE',k),async list(p){let out=[],cursor='';do{let b=await send('GET','',{'list-type':'2',prefix:p,...(cursor?{'continuation-token':cursor}:{})});let s=b.toString();for(let m of s.matchAll(/<Key>([^<]*)<\/Key>/g))out.push(xml(m[1]));cursor=xml(s.match(/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/)?.[1]||'');}while(cursor);return out;}};
}
function makeBackup(storage){
 if(!storage)return null;
 const root=code=>prefix+code+'/', manifest=code=>root(code)+'state.json.gz', asset=(code,h)=>root(code)+'assets/'+h;
 const known=new Map();
 async function save(code,snapshot){let cache=known.get(code)||new Set();known.set(code,cache);let pending=new Map();
  // Metadata is written last: a successful manifest always references already written images.
  let metadata=JSON.stringify(snapshot,(k,v)=>{if(typeof v==='string'&&v.startsWith('data:image/')){let h=hash(v);if(!cache.has(h))pending.set(h,v);return {$image:h}}return v});
  await parallel(pending,async ([h,v])=>{await storage.put(asset(code,h),Buffer.from(v));cache.add(h)});
  await storage.put(manifest(code),await gzip(metadata,{level:3}));
 }
 async function load(code){let b=await storage.get(manifest(code));if(!b)return null;let raw=JSON.parse((await gunzip(b)).toString()),refs=new Set(),images=new Map();
  function collect(v){if(v&&typeof v==='object'){if(typeof v.$image==='string'){if(!/^[a-f0-9]{64}$/.test(v.$image))throw Error('백업 이미지 참조 오류');refs.add(v.$image);}else for(let x of Object.values(v))collect(x);}}collect(raw);
  await parallel(refs,async h=>{let b=await storage.get(asset(code,h));if(!b||hash(b)!==h)throw Error('백업 이미지 누락 또는 손상');images.set(h,b.toString());});
  known.set(code,refs);return JSON.parse(JSON.stringify(raw),(k,v)=>v&&typeof v==='object'&&typeof v.$image==='string'?images.get(v.$image):v);
 }
 async function listRooms(){let keys=await storage.list(prefix),codes=new Set();for(let k of keys){let m=k.match(/^ssalticphone\/v1\/([A-F0-9]{10})\/state\.json\.gz$/);if(m)codes.add(m[1]);}return [...codes];}
 async function remove(code){await storage.del(manifest(code));known.delete(code);await parallel(await storage.list(root(code)+'assets/'),k=>storage.del(k));}
 return {kind:storage.kind,save,load,listRooms,remove};
}
module.exports={makeStorage,makeBackup};
