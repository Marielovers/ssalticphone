'use strict';
const assert=require('node:assert/strict'), {spawn}=require('node:child_process'), {once}=require('node:events'), fs=require('node:fs/promises'), os=require('node:os'),path=require('node:path'),{setTimeout:sleep}=require('node:timers/promises');
(async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'auction-repeat-')),port=39472,base=`http://127.0.0.1:${port}`;let child,room;
 const env={...process.env,PORT:String(port),BACKUP_LOCAL_DIR:dir,START_COUNTDOWN_MS:'0',REVEAL_MS:'60000',OFFLINE_MS:'60000'};delete env.RENDER;
 async function boot(){child=spawn(process.execPath,['server.js'],{cwd:__dirname,env,stdio:'inherit'});for(let i=0;i<80;i++){try{if((await fetch(base+'/health')).ok)return}catch{}await sleep(100)}throw Error('startup timeout')}
 async function stop(){if(child&&child.exitCode===null&&child.signalCode===null){let p=once(child,'exit');child.kill('SIGKILL');await p;}}
 async function req(url,data,status=200){let r=await fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({room,...data})});let v=await r.json();assert.equal(r.status,status,JSON.stringify(v));return v;}
 const poll=async token=>(await req('/poll',{token,revision:-1,previewRevision:-1})).state,act=(token,action,extra={},status=200)=>req('/action',{token,action,...extra},status);
 try{await boot();let j=await req('/create',{name:'A'});room=j.room;let players=[j.token];for(let name of ['B','C'])players.push((await req('/join',{name,role:'player'})).token);let spectator=(await req('/join',{name:'S',role:'spectator'})).token;
 const [a,b,c]=players;await act(a,'settings',{mode:'auction',prompt:0,auction:0,draw:0,guess:0,rounds:5});await act(a,'start');
 for(let [i,p] of players.entries())await act(p,'submit',{round:0,value:'initial-'+i});
 let x=await poll(a);assert.equal(x.phase,'auction');assert.equal(x.round,1);assert.deepEqual(x.topics.map(t=>t.text),['initial-0','initial-1','initial-2']);
 for(let [i,p] of players.entries())await act(p,'choose',{round:1,topic:i});
 let img=['AAAA','BBBB','CCCC'].map(v=>'data:image/png;base64,'+v);for(let [i,p] of players.entries()){assert.equal((await poll(p)).task.value,'initial-'+i);await act(p,'submit',{round:1,value:img[i]});}
 for(let [i,p] of players.entries()){let v=await poll(p);assert.equal(v.type,'guess');assert.equal(v.task.value,img[(i+2)%3]);await act(p,'submit',{round:2,value:'guess-'+i});}
 x=await poll(a);assert.equal(x.phase,'auction');assert.equal(x.round,3);assert.deepEqual(x.topics.map(t=>t.text),['guess-1','guess-2','guess-0']);assert.equal((await poll(spectator)).topics,undefined);
 await act(a,'choose',{round:1,topic:0},400);await act(a,'choose',{round:3,topic:1});await act(a,'unsubmit',{round:3});await act(a,'choose',{round:3,topic:2});
 await stop();await boot();x=await poll(a);assert.equal(x.phase,'auction');assert.equal(x.round,3);assert.equal(x.choice,2);assert.equal(x.ready,true);await poll(b);await poll(c);
 await act(b,'choose',{round:3,topic:2});await act(c,'choose',{round:3,topic:0});let assigned=[];for(let p of players){let v=await poll(p);assert.equal(v.type,'draw');assert.equal(v.round,3);assigned.push(v.task.value);}assert.equal(new Set(assigned).size,3);assert.equal(assigned[2],'guess-1');assert.equal(assigned.filter(v=>v==='guess-0').length,1);
 for(let [i,p] of players.entries())await act(p,'submit',{round:3,value:img[i]});
 for(let [i,p] of players.entries()){let v=await poll(p);assert.equal(v.type,'guess');assert.equal(v.task.value,img[(i+2)%3]);await act(p,'submit',{round:4,value:'final-'+i});}
 x=await poll(a);assert.equal(x.phase,'results');await act(a,'reveal',{direction:'startResults'});for(let chain=0;chain<3;chain++){for(let step=1;step<5;step++)await act(a,'reveal',{direction:'next'});let r=(await poll(a)).result;assert.equal(r.length,5);let entries=r.entries;assert.equal(entries[0].value,'initial-'+chain);assert.equal(entries[1].value,img[chain]);assert.equal(entries[2].value,'guess-'+((chain+1)%3));let secondDrawer=assigned.indexOf(entries[2].value);assert.equal(entries[3].value,img[secondDrawer]);assert.equal(entries[4].value,'final-'+((secondDrawer+1)%3));if(chain<2)await act(a,'reveal',{direction:'nextChain',chain});}
 console.log('PASS: repeated auction, latest topics, unique assignment, stale choice rejection, cancel, backup recovery, final chain continuity');
 }finally{await stop();await fs.rm(dir,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});
