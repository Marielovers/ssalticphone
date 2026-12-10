// GIF89a encoder: fixed 256-color RGB palette, reset LZW before code width grows.
window.makeReplayGIF=async function(images){
 const W=240,H=180, out=[], bytes=(...v)=>out.push(...v), word=v=>bytes(v&255,v>>8&255), str=s=>{for(const c of s)bytes(c.charCodeAt(0));};
 str('GIF89a');word(W);word(H);bytes(0xf7,0,0);
 for(let i=0;i<256;i++)bytes(Math.round((i>>5)*255/7),Math.round(((i>>2)&7)*255/7),Math.round((i&3)*255/3));
 // Play once, then hold final frame. Total replay duration ~4.8s.
 const cv=document.createElement('canvas');cv.width=W;cv.height=H;const ctx=cv.getContext('2d',{willReadFrequently:true});
 const delay=Math.max(4,Math.floor(360/Math.max(1,images.length-1)));
 for(let n=0;n<images.length;n++){
  const im=new Image();im.src=images[n];try{await im.decode();}catch{continue;}
  ctx.fillStyle='white';ctx.fillRect(0,0,W,H);ctx.drawImage(im,0,0,W,H);let data=ctx.getImageData(0,0,W,H).data;
  bytes(0x21,0xf9,4,4);word(n===images.length-1?120:delay);bytes(0,0,0x2c);word(0);word(0);word(W);word(H);bytes(0,8);
  let packed=[],acc=0,bits=0;const code=v=>{acc|=v<<bits;bits+=9;while(bits>=8){packed.push(acc&255);acc>>>=8;bits-=8;}};
  code(256);for(let i=0,j=0;i<data.length;i+=4,j++){if(j&&j%250===0)code(256);code((data[i]&224)|((data[i+1]&224)>>3)|(data[i+2]>>6));}code(257);if(bits)packed.push(acc&255);
  for(let i=0;i<packed.length;i+=255){let chunk=packed.slice(i,i+255);bytes(chunk.length,...chunk);}bytes(0);
 }
 bytes(0x3b);return new Blob([Uint8Array.from(out)],{type:'image/gif'});
};
