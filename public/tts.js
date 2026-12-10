'use strict';
// Local browser narration. No TTS API key or extra server requests.
(()=>{
 const synth=window.speechSynthesis, supported=!!(synth&&window.SpeechSynthesisUtterance);
 let enabled=true, chain=null, step=null, utterance=null;
 try{enabled=localStorage.getItem('relay-tts')!=='0'}catch{}
 function stop(){if(supported){try{synth.cancel()}catch{}}utterance=null;}
 function read(text){if(!supported||typeof text!=='string'||!text.trim())return false;stop();try{
   const u=new window.SpeechSynthesisUtterance(text.trim());u.lang='ko-KR';u.rate=1.05;
   const voices=synth.getVoices();const korean=voices.find(v=>v.lang.toLowerCase().replace('_','-')==='ko-kr'&&v.localService)||voices.find(v=>v.lang.toLowerCase().startsWith('ko'));
   if(korean)u.voice=korean;utterance=u;u.onend=u.onerror=()=>{if(utterance===u)utterance=null;};synth.speak(u);return true;
 }catch{return false}}
 function sync(c,s,entry){if(chain===c&&step===s)return;if(chain!==c||step!==null&&s<step)stop();chain=c;step=s;if(enabled&&entry?.type==='text'&&entry.value?.trim())read(entry.value);}
 function leave(){if(chain!==null){stop();chain=null;step=null;}}
 function toggle(){enabled=!enabled;try{localStorage.setItem('relay-tts',enabled?'1':'0')}catch{}if(!enabled)stop();return enabled;}
 window.relayTTS={supported,get enabled(){return supported&&enabled},read,sync,leave,toggle};
})();
