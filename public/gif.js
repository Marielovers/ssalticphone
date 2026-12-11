// GIF89a, 640×480, fixed 256-color RGB palette, bounded 9-bit LZW dictionary.
window.makeReplayGIF=async function(images,options={}){
 const W=640,H=480,parts=[],head=[],bytes=(...v)=>head.push(...v),word=v=>bytes(v&255,v>>8&255),str=s=>{for(const c of s)bytes(c.charCodeAt(0));},flush=()=>{if(head.length){parts.push(Uint8Array.from(head));head.length=0;}};
 str('GIF89a');word(W);word(H);bytes(0xf7,0,0);
 for(let i=0;i<256;i++)bytes(Math.round((i>>5)*255/7),Math.round(((i>>2)&7)*255/7),Math.round((i&3)*255/3));flush();if(options.animation){bytes(0x21,0xff,11);str('NETSCAPE2.0');bytes(3,1,0,0,0);flush();}
 const cv=document.createElement('canvas');cv.width=W;cv.height=H;const ctx=cv.getContext('2d',{willReadFrequently:true});
 const delay=Math.max(4,Math.floor(360/Math.max(1,images.length-1)));
 for(let n=0;n<images.length;n++){
  const im=new Image();im.src=images[n];try{await im.decode();}catch{continue;}
  ctx.fillStyle='white';ctx.fillRect(0,0,W,H);ctx.drawImage(im,0,0,W,H);let data=ctx.getImageData(0,0,W,H).data;
  bytes(0x21,0xf9,4,4);word(options.animation?20:n===images.length-1?120:delay);bytes(0,0,0x2c);word(0);word(0);word(W);word(H);bytes(0,8);flush();
  const packed=new Uint8Array(Math.ceil(W*H*1.16)+64);let len=0,acc=0,bits=0;const code=v=>{acc|=v<<bits;bits+=9;while(bits>=8){packed[len++]=acc&255;acc>>>=8;bits-=8;}};
  const palette=i=>(data[i]&224)|((data[i+1]&224)>>3)|(data[i+2]>>6);
  let dictionary=new Map(),next=258,prefix=palette(0);code(256);
  for(let i=4;i<data.length;i+=4){let k=palette(i),key=prefix*256+k,found=dictionary.get(key);if(found!==undefined){prefix=found;continue;}code(prefix);if(next<511){dictionary.set(key,next++);}else{code(256);dictionary.clear();next=258;}prefix=k;}
  code(prefix);code(257);if(bits)packed[len++]=acc&255;
  const blocks=new Uint8Array(len+Math.ceil(len/255)+1);let off=0;for(let i=0;i<len;i+=255){let size=Math.min(255,len-i);blocks[off++]=size;blocks.set(packed.subarray(i,i+size),off);off+=size;}blocks[off]=0;parts.push(blocks);
  // Yield to the UI while generating a multi-frame replay.
  if(n%3===2)await new Promise(resolve=>setTimeout(resolve,0));
 }
 bytes(0x3b);flush();return new Blob(parts,{type:'image/gif'});
};
