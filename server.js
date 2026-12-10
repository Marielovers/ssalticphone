'use strict';
const http=require('node:http'), fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const PORT=Number(process.env.PORT)||3000, ROOT=path.join(__dirname,'public');
function body(req){return new Promise((resolve,reject)=>{let n=0,buf=[];req.on('data',c=>{n+=c.length;if(n>3000000){reject(Error('데이터가 너무 큽니다.'));req.destroy();}else buf.push(c)});req.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(buf).toString()||'{}'))}catch{reject(Error('잘못된 요청'))}});req.on('error',reject);});}
function json(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));}
function createRoom(code){
const members=new Map(), clients=new Map(), polling=new Map();
let revision=0, previewRevision=0;
let host=null, phase='lobby', settings={mode:'normal',prompt:60,auction:45,draw:180,guess:60,rounds:0}, order=[], chains=[], round=0, deadline=0, paused=false, remain=0, drafts=new Map(), done=new Set(), timer=null, auctionChoices=new Map(), allocation=[], reveal={chain:0,step:0};
const id=()=>crypto.randomBytes(24).toString('hex');
const type=()=>phase==='auction'?'auction':round===0?'prompt':round%2?'draw':'guess';
const chainFor=i=>allocation.length&&round>=1?allocation[(i-(round-1)%order.length+order.length)%order.length]:(i-round%order.length+order.length)%order.length;
const active=()=>phase==='play'||phase==='auction';
function shuffle(arr){for(let i=arr.length-1;i>0;i--){let j=crypto.randomInt(i+1);[arr[i],arr[j]]=[arr[j],arr[i]];}return arr;}
const count=()=>settings.rounds||order.length;
const online=m=>clients.has(m.token)||(polling.get(m.token)||0)>Date.now()-15000;
const publicPlayers=()=>[...members.values()].map(m=>({id:m.id,name:m.name,role:m.role,online:online(m),ready:done.has(m.id),host:m.id===host}));
function state(m){
 const result={room:code,phase,settings,round,rounds:phase==='lobby'?settings.rounds||[...members.values()].filter(x=>x.role==='player'&&online(x)).length:count(),type:type(),deadline,paused,remain,now:Date.now(),players:publicPlayers(),me:{id:m.id,name:m.name,role:m.role,host:m.id===host},reveal};
 if(phase==='auction'&&m.role==='player'&&order.includes(m.id)){result.topics=chains.map((c,i)=>({id:i,text:c.entries[0].value}));result.choice=auctionChoices.get(m.id)??null;result.ready=done.has(m.id);}
 if(phase==='play'&&m.role==='player'&&order.includes(m.id)){let c=chains[chainFor(order.indexOf(m.id))];result.task=round?c.entries[round-1]||null:null;result.draft=drafts.get(m.id)||'';result.ready=done.has(m.id);}
 if(phase==='play'&&m.role==='spectator'&&type()==='draw')result.previews=order.map(pid=>({id:pid,name:membersById(pid)?.name||'참가자',image:drafts.get(pid)||'',ready:done.has(pid)}));
 if(phase==='results'){const c=chains[reveal.chain];result.result={total:chains.length,owner:c.owner,entries:c.entries.slice(0,reveal.step+1),length:c.entries.length};}
 return result;
}
function membersById(pid){return [...members.values()].find(m=>m.id===pid)}
function send(res,event,data){if(!res.destroyed)res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);}
function broadcast(){revision++;for(const [token,res] of clients){const m=members.get(token);if(m)send(res,'state',state(m));}}
function preview(m,value){if(type()!=='draw')return;previewRevision++;for(const [token,res] of clients){if(members.get(token)?.role==='spectator')send(res,'preview',{id:m.id,image:value,ready:done.has(m.id),round});}}
let lastActive=Date.now(), hostAway=0;
function transferHost(){let next=[...members.values()].find(x=>online(x)&&x.role==='player')||[...members.values()].find(online);if(next){host=next.id;hostAway=0;return true;}return false;}
function tick(){let now=Date.now(),changed=false;for(const [token,last] of polling)if(now-last>=15000){polling.delete(token);changed=true;}let any=[...members.values()].some(online);if(any)lastActive=now;let h=membersById(host);if(!host&&any)changed=transferHost()||changed;else if(h&&online(h))hostAway=0;else if(!hostAway)hostAway=now;else if(now-hostAway>60000&&any)changed=transferHost()||changed;if(changed)broadcast();return now-lastActive>300000;}
function dispose(){clearTimer();for(const res of clients.values())res.end();clients.clear();}

function clearTimer(){if(timer)clearTimeout(timer);timer=null;}
function schedule(){clearTimer();if(active()&&!paused&&deadline)timer=setTimeout(advance,Math.max(0,deadline-Date.now()));}
function beginRound(){drafts=new Map();done=new Set(order.filter(pid=>membersById(pid)?.left));paused=false;remain=0;let seconds=settings[type()];deadline=seconds?Date.now()+seconds*1000:0;schedule();broadcast();}
function beginAuction(){phase='auction';drafts=new Map();done=new Set(order.filter(pid=>membersById(pid)?.left));auctionChoices=new Map();paused=false;remain=0;deadline=settings.auction?Date.now()+settings.auction*1000:0;schedule();broadcast();}
function finishAuction(){clearTimer();allocation=Array(order.length).fill(-1);let free=new Set(order.map((_,i)=>i));for(let i=0;i<chains.length;i++){let candidates=order.map((pid,j)=>auctionChoices.get(pid)===i?j:-1).filter(j=>j>=0);if(candidates.length){let winner=candidates[crypto.randomInt(candidates.length)];allocation[winner]=i;free.delete(i);}}let rest=shuffle([...free]);allocation=allocation.map(i=>i===-1?rest.pop():i);phase='play';round=1;beginRound();}
function advance(){if(phase==='auction'){finishAuction();return;}if(phase!=='play')return;clearTimer();order.forEach((pid,i)=>{let c=chains[chainFor(i)];c.entries.push({type:type()==='draw'?'draw':'text',value:drafts.get(pid)||'',name:membersById(pid)?.name||'참가자'});});if(round===0&&settings.mode==='auction'){beginAuction();return;}if(++round>=count()){phase='results';round=count()-1;deadline=0;paused=false;reveal={chain:0,step:0};broadcast();}else beginRound();}
function start(){order=[...members.values()].filter(m=>m.role==='player'&&online(m)).map(m=>m.id);if(order.length<2)throw Error('참가자가 2명 이상 필요합니다.');for(const m of members.values())if(m.role==='player'&&!order.includes(m.id))m.role='spectator';chains=order.map(pid=>({owner:membersById(pid).name,entries:[]}));round=0;allocation=[];auctionChoices=new Map();phase='play';beginRound();}
function requireHost(m){if(m.id!==host)throw Error('방장만 사용할 수 있습니다.');}
function integer(v,min,max){if(!Number.isInteger(v)||v<min||v>max)throw Error(`설정 범위: ${min}~${max}`);return v;}
function action(m,a){switch(a.action){
 case 'role':if(phase!=='lobby')throw Error('대기실에서만 변경 가능합니다.');if(!['player','spectator'].includes(a.role))throw Error('역할 오류');if(a.role==='player'&&[...members.values()].filter(x=>x.role==='player').length>=32&&m.role!=='player')throw Error('최대 32명');m.role=a.role;break;
 case 'settings':requireHost(m);if(phase!=='lobby')throw Error('게임 중에는 변경할 수 없습니다.');{let next={mode:a.mode??'normal',auction:integer(a.auction??45,0,86400),prompt:integer(a.prompt,0,86400),draw:integer(a.draw,0,86400),guess:integer(a.guess,0,86400),rounds:integer(a.rounds,0,64)};if(!['normal','auction'].includes(next.mode))throw Error('게임 모드 오류');if(next.rounds===1)throw Error('라운드는 2 이상 또는 자동(0)');settings=next;}break;
 case 'start':requireHost(m);if(phase!=='lobby')throw Error('이미 시작했습니다.');start();return;
 case 'choose':if(phase!=='auction'||m.role!=='player'||!order.includes(m.id)||done.has(m.id))throw Error('현재 선택할 수 없습니다.');auctionChoices.set(m.id,integer(a.topic,0,chains.length-1));done.add(m.id);if(order.every(p=>done.has(p))){finishAuction();return;}break;
 case 'draft':case 'submit':if(phase!=='play'||m.role!=='player'||!order.includes(m.id)||a.round!==round||done.has(m.id))throw Error('현재 제출할 수 없습니다.');if(typeof a.value!=='string')throw Error('잘못된 데이터');if(type()==='draw'){if(a.value&&!/^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+/=]+$/.test(a.value))throw Error('이미지 형식 오류');if(a.value.length>2500000)throw Error('그림 용량 초과');}else if(a.value.length>500)throw Error('500자 이내로 입력하세요.');if(type()==='draw'){let bytes=0;for(const c of chains)for(const e of c.entries)if(e.type==='draw')bytes+=e.value.length;for(const [pid,v] of drafts)if(pid!==m.id)bytes+=v.length;if(bytes+a.value.length>24000000)throw Error('방의 그림 저장 한도에 도달했습니다. 그림 용량을 줄이거나 게임을 종료하세요.');}drafts.set(m.id,a.value);if(a.action==='submit'){done.add(m.id);if(order.every(p=>done.has(p))){advance();return;}preview(m,a.value);broadcast();}else preview(m,a.value);return;
 case 'pause':requireHost(m);if(!active())throw Error('진행 중이 아닙니다.');if(paused){paused=false;deadline=remain?Date.now()+remain:0;remain=0;schedule();}else{remain=deadline?Math.max(1,deadline-Date.now()):0;paused=true;deadline=0;clearTimer();}break;
 case 'addTime':requireHost(m);if(!active())throw Error('진행 중이 아닙니다.');{const ms=integer(a.seconds,1,86400)*1000;if(paused)remain+=ms;else{deadline=(deadline||Date.now())+ms;schedule();}}break;
 case 'advance':requireHost(m);if(!active())throw Error('진행 중이 아닙니다.');advance();return;
 case 'reveal':requireHost(m);if(phase!=='results')throw Error('결과가 없습니다.');if(a.direction==='next'){if(reveal.step<chains[reveal.chain].entries.length-1)reveal.step++;else if(reveal.chain<chains.length-1){reveal.chain++;reveal.step=0;}}else if(a.direction==='prev'){if(reveal.step>0)reveal.step--;else if(reveal.chain>0){reveal.chain--;reveal.step=chains[reveal.chain].entries.length-1;}}break;
 case 'reset':requireHost(m);clearTimer();phase='lobby';deadline=0;paused=false;round=0;order=[];chains=[];allocation=[];auctionChoices.clear();drafts.clear();done.clear();for(const [t,x] of members)if(!online(x)&&x.id!==host)members.delete(t);break;
 default:throw Error('알 수 없는 명령');}broadcast();}
async function handle(req,res,u,a){if(req.method==='POST'&&u.pathname==='/join'){let name=String(a.name||'').trim().slice(0,24);if(!name)throw Error('닉네임을 입력하세요.');if(members.size>=100)throw Error('방이 가득 찼습니다.');let role=phase==='lobby'&&a.role==='player'?'player':'spectator';if(role==='player'&&[...members.values()].filter(x=>x.role==='player').length>=32)throw Error('참가자 최대 32명');let token=id(),m={token,id:id().slice(0,12),name,role};members.set(token,m);if(!host)host=m.id;polling.set(token,Date.now());lastActive=Date.now();broadcast();json(res,200,{token,room:code});return;}
 if(req.method==='POST'&&u.pathname==='/poll'){let m=members.get(a.token);if(!m||m.left)return json(res,401,{error:'다시 입장하세요.'});let was=online(m);polling.set(m.token,Date.now());if(!was)broadcast();let pr=m.role==='spectator'?previewRevision:0;return json(res,200,{revision,previewRevision:pr,state:a.revision!==revision||a.previewRevision!==pr?state(m):null});}
 if(req.method==='GET'&&u.pathname==='/events'){let token=u.searchParams.get('token'),m=members.get(token);if(!m||m.left)return json(res,401,{error:'다시 입장하세요.'});let old=clients.get(token);clients.set(token,res);if(old)old.end();res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'});res.write(': connected\n\n');broadcast();let heartbeat=setInterval(()=>{if(!res.destroyed)res.write(': ping\n\n')},15000);res.on('close',()=>{clearInterval(heartbeat);if(clients.get(token)===res){clients.delete(token);broadcast();}});return;}
 if(req.method==='POST'&&u.pathname==='/action'){let m=members.get(a.token);if(!m||m.left)return json(res,401,{error:'다시 입장하세요.'});action(m,a);return json(res,200,{ok:true});}
 if(req.method==='POST'&&u.pathname==='/leave'){let m=members.get(a.token);if(!m||m.left)return json(res,401,{error:'다시 입장하세요.'});let wasHost=m.id===host;polling.delete(m.token);let connection=clients.get(m.token);clients.delete(m.token);connection?.end();if(phase==='lobby')members.delete(m.token);else m.left=true;if(wasHost){host=null;transferHost();}if(active()&&order.includes(m.id)){done.add(m.id);if(order.every(pid=>done.has(pid))){advance();return json(res,200,{ok:true});}}broadcast();return json(res,200,{ok:true});}
 return json(res,404,{error:'Not found'});}
return {handle,tick,dispose};
}
const rooms=new Map();const MAX_ROOMS=Math.max(1,Math.min(100,Number(process.env.MAX_ROOMS)||8));
setInterval(()=>{for(const [code,r] of rooms)if(r.tick()){rooms.delete(code);r.dispose();}},3000).unref();
function newCode(){let c;do{c=crypto.randomBytes(5).toString('hex').toUpperCase()}while(rooms.has(c));return c;}
const server=http.createServer(async(req,res)=>{try{let u=new URL(req.url,'http://localhost');if(req.method==='GET'&&u.pathname==='/health')return json(res,200,{ok:true});
 if(req.method==='POST'&&['/create','/join','/poll','/action','/leave'].includes(u.pathname)){let a=await body(req);if(u.pathname==='/create'){if(!String(a.name||'').trim())throw Error('닉네임을 입력하세요.');if(rooms.size>=MAX_ROOMS)throw Error('서버의 방이 가득 찼습니다. 잠시 후 다시 시도하세요.');let code=newCode(),r=createRoom(code);rooms.set(code,r);u.pathname='/join';return await r.handle(req,res,u,{...a,role:'player'});}let code=String(a.room||'').trim().toUpperCase(),r=rooms.get(code);if(!r)return json(res,404,{error:'방이 없거나 종료되었습니다.'});return await r.handle(req,res,u,a);}
 if(req.method==='GET'&&u.pathname==='/events'){let r=rooms.get(String(u.searchParams.get('room')||'').toUpperCase());if(!r)return json(res,404,{error:'방이 없거나 종료되었습니다.'});return await r.handle(req,res,u,{});}
 if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});const files={'/':'index.html','/app.js':'app.js','/style.css':'style.css'};let f=files[u.pathname];if(!f)return json(res,404,{error:'Not found'});let mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8'}[path.extname(f)];res.writeHead(200,{'Content-Type':mime,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});fs.createReadStream(path.join(ROOT,f)).pipe(res);
 }catch(e){if(!res.headersSent&&!res.destroyed)json(res,400,{error:e.message});else if(!res.destroyed)res.end();}});
server.listen(PORT,'0.0.0.0',()=>{console.log(`Draw Relay: http://localhost:${PORT}`);console.log('Same Wi-Fi:');for(const list of Object.values(require('node:os').networkInterfaces()))for(const n of list||[])if(n.family==='IPv4'&&!n.internal)console.log(`  http://${n.address}:${PORT}`);});
