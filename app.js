'use strict'
const $=s=>document.querySelector(s), video=$('video'), monitor=$('#monitor'), panel=$('#panel')
const key=location.hash.slice(1), phone=!!key, zoom=$('input[type=range]'), badge=$('#badge')
const start=$('#start'), snap=$('#snap'), light=$('#light'), flip=$('#flip')
let pc,stream,ended=false,back=true,lit=false,link,deadline,disconnectTimer,joinTimer
const notice=t=>$('#notice').textContent=t
const status=t=>{badge.textContent=t;badge.classList.toggle('live',t.startsWith('Live'))}
const message=(t,p)=>{$('#message').textContent=t;$('#hint').textContent=p}
let session
const remote=$('#remote')
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function exchange(s){
  const pair=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},false,['deriveKey'])
  const pub=await crypto.subtle.exportKey('jwk',pair.publicKey)
  if(session===s&&!ended)send({signal:{pub}})
  return pair.privateKey
}
async function setKey(s,pub){
  const publicKey=await crypto.subtle.importKey('jwk',pub,{name:'ECDH',namedCurve:'P-256'},false,[])
  s.secret=await crypto.subtle.deriveKey({name:'ECDH',public:publicKey},await s.privateKey,
    {name:'AES-GCM',length:256},false,[phone?'encrypt':'decrypt'])
  if(s.pending&&s===session)relay()
}
function relay(){
  const s=session
  if(ended||s.relay)return
  s.pending=true
  if(!s.secret||(phone&&!stream))return
  s.relay=true
  clearTimeout(joinTimer);clearTimeout(disconnectTimer)
  send({signal:{relay:true}})
  pc?.close()
  status('Connecting')
  if(!phone){video.srcObject=null;snap.disabled=true}
  notice('Using encrypted internet relay. Mobile data charges may apply.')
  pump(s).catch(()=>{if(s===session&&!ended)end('Internet relay interrupted')})
}
// The HTTPS path remains usable during setup and if a proxy blocks sockets.
function openPipe(s){
  if(!window.WebSocket)return
  let ws
  try{ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/stream')}catch{return}
  s.pipe=ws
  ws.binaryType='arraybuffer'
  const timeout=setTimeout(()=>ws.close(),4000)
  ws.onopen=()=>ws.send(s.id)
  ws.onclose=()=>{clearTimeout(timeout);s.fast=false;s.packet=null;s.wake?.()}
  ws.onmessage=e=>{
    if(s!==session||ended)return
    if(e.data==='ready'){
      clearTimeout(timeout)
      s.fast=true;s.sent=[];s.lastPacket=Date.now()
    }else if(e.data==='ok')s.sent.shift()
    else if(!phone){
      if(s.packet)ws.send('ok')
      s.packet=new Uint8Array(e.data)
      s.lastPacket=Date.now()
      s.wake?.()
    }
  }
}
async function nextFrame(s,options){
  if(s.fast){
    if(!s.packet)await new Promise(resolve=>{
      const timer=setTimeout(resolve,1500)
      s.wake=()=>{clearTimeout(timer);resolve()}
    })
    s.wake=null
    if(!s.packet){
      if(Date.now()-s.lastPacket>4500)s.pipe.close()
      return
    }
    const packet=s.packet
    s.packet=null
    if(s.pipe.readyState===1)s.pipe.send('ok')
    return packet
  }
  const result=await fetch('/frame',{...options,signal:AbortSignal.timeout(12000)})
  if(result.status===204)return
  if(!result.ok)throw Error('Download failed')
  return new Uint8Array(await result.arrayBuffer())
}
async function pump(s){
  openPipe(s)
  $('#quality').hidden=!phone
  const active=()=>session===s&&!ended
  const canvas=document.createElement('canvas')
  const options={method:'POST',headers:{'X-Session':s.id},cache:'no-store'}
  let last=Date.now(),first=true
  while(active()){
    const begin=Date.now()
    if(begin-last>20000)throw Error('Stalled')
    if(phone){
      if(video.readyState<2||!video.videoWidth){await wait(100);continue}
      if(s.fast&&(s.sent.length>=2||s.pipe.bufferedAmount>65536)){
        if(begin-s.sent[0]>3500)s.pipe.close()
        await wait(12);continue
      }
      const scale=Math.min(1,(detail?960:640)/Math.max(video.videoWidth,video.videoHeight))
      const w=Math.round(video.videoWidth*scale),h=Math.round(video.videoHeight*scale)
      if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
      canvas.getContext('2d').drawImage(video,0,0,w,h)
      const jpg=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',detail?.79:.6))
      const iv=crypto.getRandomValues(new Uint8Array(12))
      const frame=await crypto.subtle.encrypt({name:'AES-GCM',iv},s.secret,await jpg.arrayBuffer())
      if(!active())return
      const packet=new Blob([iv,frame])
      if(s.fast&&s.pipe.readyState===1){
        s.pipe.send(packet)
        s.sent.push(Date.now())
      }else{
        const result=await fetch('/frame',{...options,body:packet,signal:AbortSignal.timeout(12000)})
        if(!result.ok)throw Error('Upload failed')
      }
      await wait(Math.max(0,(detail?110:66)-(Date.now()-begin)))
    }else{
      const data=await nextFrame(s,options)
      if(!data)continue
      const jpg=await crypto.subtle.decrypt({name:'AES-GCM',iv:data.slice(0,12)},s.secret,data.slice(12))
      const image=await createImageBitmap(new Blob([jpg],{type:'image/jpeg'}))
      if(!active()){image.close();return}
      if(remote.width!==image.width||remote.height!==image.height){remote.width=image.width;remote.height=image.height}
      remote.getContext('2d').drawImage(image,0,0)
      image.close()
      remote.hidden=false
      monitor.classList.add('playing')
      snap.disabled=zoom.disabled=false
    }
    last=Date.now()
    if(active())s.frames=(s.frames||0)+1
    if(first&&active()){first=false;status('Live · Relay')}
  }
}
async function request(body){
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),15000)
  try{
    const response=await fetch('/pair',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(body),signal:controller.signal,keepalive:!!body.close})
    if(!response.ok)throw Error('Pairing unavailable')
    return await response.json()
  }finally{clearTimeout(timer)}
}
function send(data){
  const current=session
  current.outgoing=current.outgoing.then(async()=>{
    if(!ended&&current===session)await request({id:current.id,...data})
  }).catch(()=>{if(current===session)end('Pairing connection lost')})
}
async function run(current){
  const active=()=>current===session&&!ended
  try{
    const first=await request(phone?{join:key}:{create:true})
    current.id=first.id
    if(!active())return
    await receive(first)
    while(active()){
      await new Promise(resolve=>setTimeout(resolve,current.relay||pc?.connectionState==='connected'?1800:350))
      if(!active())return
      const {events}=await request({id:current.id,poll:true})
      for(const event of events){
        if(!active())return
        await receive(event)
      }
    }
  }catch{if(active())end('Pairing server unavailable')}
}

$('#help').onclick=()=>$('dialog').showModal()
function panelText(title,description,label,action){
  panel.replaceChildren()
  for(const [tag,value] of [['h2',title],['p',description],['button',label]]){
    const el=document.createElement(tag);el.textContent=value;panel.append(el)
    if(tag==='button')el.onclick=action
  }
}
function end(reason='Session ended'){
  if(ended)return
  ended=true
  session?.pipe?.close();$("#quality").hidden=true
  remote.hidden=true;remote.width=1;remote.height=1
  clearTimeout(disconnectTimer);clearTimeout(joinTimer);clearInterval(deadline)
  stream?.getTracks().forEach(t=>t.stop())
  pc?.close();if(session?.id)request({id:session.id,close:true}).catch(()=>{});video.srcObject=null
  monitor.classList.remove('playing')
  start.hidden=light.hidden=flip.hidden=true
  snap.disabled=zoom.disabled=true
  status('Offline');notice('')
  message(reason,'Pair again with a fresh code on the computer.')
  panelText(reason,phone?'Scan a new code from the computer.':'Your captures stay in this tab until you close or reload it.',phone?'Open viewer':'New pairing',()=>phone?location.replace('/'):connect())
}
function live(){
  if(ended||session.relay||!pc||pc.connectionState!=='connected'||video.readyState<2)return
  clearTimeout(joinTimer);status('Live');notice('')
  monitor.classList.add('playing')
  if(!phone){snap.disabled=zoom.disabled=false}
}
video.onplaying=live
function setup(){
  pc=new RTCPeerConnection({iceServers:[]})
  const peer=pc
  peer.onicecandidate=e=>{if(e.candidate&&peer===pc)send({signal:{candidate:e.candidate}})}
  peer.ontrack=e=>{
    video.srcObject=e.streams[0]
    try{if('jitterBufferTarget' in e.receiver)e.receiver.jitterBufferTarget=0}catch{}
  }
  peer.onconnectionstatechange=()=>{
    if(ended||peer!==pc||session.relay)return
    if(peer.connectionState==='connected'){clearTimeout(disconnectTimer);live()}
    if(peer.connectionState==='failed')relay()
    if(peer.connectionState==='disconnected'){
      status('Reconnecting');snap.disabled=true
      disconnectTimer=setTimeout(relay,3500)
    }
  }
}
async function signal(data){
  const peer=pc
  if(data.pub)return setKey(session,data.pub)
  if(data.relay)return relay()
  if(session.relay)return
  if(!peer)return relay()
  if(data.description){
    if(!phone){
      message('Camera started','Trying a direct connection, then the internet relay.')
      joinTimer=setTimeout(relay,5500)
    }
    await peer.setRemoteDescription(data.description)
    if(!phone){
      await peer.setLocalDescription(await peer.createAnswer())
      send({signal:{description:peer.localDescription}})
    }
  }else if(data.candidate)await peer.addIceCandidate(data.candidate)
}
async function camera(){
  if(!navigator.mediaDevices?.getUserMedia)throw Error('Open the HTTPS link in Chrome or Safari.')
  const source=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:back?'environment':'user'},width:{ideal:1920},height:{ideal:1080}},audio:false})
  if(ended){source.getTracks().forEach(t=>t.stop());throw Error('Closed')}
  stream=source
  const track=stream.getVideoTracks()[0]
  track.onended=()=>end('Camera stopped')
  video.srcObject=stream
  lit=false;light.textContent='Light off'
  light.hidden=!track.getCapabilities?.().torch
  return track
}
start.onclick=async()=>{
  start.disabled=true
  try{
    const track=await camera()
    start.hidden=true;flip.hidden=false
    monitor.classList.add('playing')
    status('Connecting')
    if(session.pending||!pc)return relay()
    pc.addTrack(track,stream)
    await pc.setLocalDescription(await pc.createOffer())
    send({signal:{description:pc.localDescription}})
    joinTimer=setTimeout(relay,4000)
  }catch(e){
    if(stream)return relay()
    message('Camera unavailable',e.name==='NotAllowedError'?'Allow camera access in your browser settings, then try again.':e.message)
  }finally{start.disabled=false}
}
flip.onclick=async()=>{
  flip.disabled=true;back=!back
  stream.getTracks().forEach(t=>t.stop())
  try{const track=await camera();if(!session.relay)await pc.getSenders()[0].replaceTrack(track)}
  catch{end('Could not switch cameras')}
  finally{flip.disabled=false}
}
light.onclick=async()=>{
  try{
    await stream.getVideoTracks()[0].applyConstraints({advanced:[{torch:!lit}]})
    lit=!lit;light.textContent=lit?'Light on':'Light off'
  }catch{notice('The camera light is unavailable.')}
}
function paired(){
  clearInterval(deadline);notice("")
  session.privateKey=exchange(session)
  session.privateKey.catch(()=>end('Use a modern browser with HTTPS'))
  if(window.RTCPeerConnection)setup()
  else session.pending=true
  status('Paired')
  panelText(phone?'Share this camera':'Phone paired',phone?'The computer can view and capture images while you share. Keep this page open.':'Keep the phone page open. Use Zoom for a closer look and Capture to save a frame to this tab.','Disconnect',()=>end())
  if(phone){
    message('Camera is off','Only share with your own PC. If needed, encrypted images will travel via the server using mobile data or Wi-Fi.')
    start.hidden=false
  }else message('Phone connected','Tap Start camera on your phone and allow camera access.')
}
function connect(){
  ended=false;stream=pc=null;zoom.value=1;zoom.oninput()
  if(!phone){
    status('Waiting for phone')
    message('Ready to connect','Scan the QR code to see your phone’s camera here.')
    panel.replaceChildren(...template.cloneNode(true).childNodes)
  }
  if(location.protocol==='file:')return end('Start the Node server first')
  if(!window.isSecureContext)return end('Open LensLink over HTTPS')
  session={outgoing:Promise.resolve()}
  run(session)
}
async function receive(d){
    try{
      if(d.link){
        link=d.link
        const image=$('#qr')
        image.onerror=()=>{image.hidden=true;notice('QR image unavailable. Use Copy pairing link instead.')}
        image.src=d.qr;image.hidden=false
        $('#linkField').value=link;$('#linkField').hidden=false
        const copy=$('#copy');copy.disabled=false
        copy.onclick=async()=>{
          try{await navigator.clipboard.writeText(link);copy.textContent='Copied';setTimeout(()=>copy.textContent='Copy pairing link',1800)}
          catch{prompt('Copy this private link',link)}
        }
        const until=Date.now()+300000
        function tick(){
          const n=Math.max(0,Math.ceil((until-Date.now())/1000))
          $('#expiry').textContent='Code expires in '+Math.floor(n/60)+':'+String(n%60).padStart(2,'0')
        }
        tick();deadline=setInterval(tick,1000)
        if(location.hostname==='localhost'||location.hostname==='127.0.0.1')notice('Local test only. Use a public HTTPS address on the PC for phone pairing.')
      }else if(d.paired)paired()
      else if(d.signal)await signal(d.signal).catch(()=>{if(d.signal.pub)end('Encryption setup failed');else relay()})
      else end(d.expired?'Code expired':d.invalid?'Code expired or already used':'Session ended')
    }catch{end('Unable to connect')}
}
let mirrored=false,detail=false
$('#mirror').onclick=()=>{
  mirrored=!mirrored
  $('#mirror').setAttribute('aria-pressed',String(mirrored))
  $('#mirror').textContent=mirrored?'Mirror on':'Mirror off'
  zoom.oninput()
}
$('#quality').onclick=()=>{
  detail=!detail
  $('#quality').textContent=detail?'Detail mode':'Speed mode'
}
zoom.oninput=()=>{remote.style.transform=video.style.transform='scale('+zoom.value+') scaleX('+(mirrored?-1:1)+')';$('output').value=(+zoom.value).toFixed(1)+'×'}
snap.onclick=()=>{
  const source=session.relay?remote:video
  const w=source.videoWidth||source.width,h=source.videoHeight||source.height,z=+zoom.value
  if(!w||!h)return
  const c=document.createElement('canvas')
  c.width=Math.round(w/z);c.height=Math.round(h/z)
  const ctx=c.getContext('2d')
  if(mirrored){ctx.translate(c.width,0);ctx.scale(-1,1)}
  ctx.drawImage(source,(w-c.width)/2,(h-c.height)/2,c.width,c.height,0,0,c.width,c.height)
  c.toBlob(blob=>{
    if(!blob)return notice('Capture failed. Try again.')
    const item=document.createElement('article'),img=new Image(),a=document.createElement('a'),remove=document.createElement('button')
    img.src=a.href=URL.createObjectURL(blob);img.alt='Captured frame'
    a.download='LensLink-'+Date.now()+'.jpg';a.textContent='Download JPG'
    remove.textContent='Delete'
    remove.onclick=()=>{URL.revokeObjectURL(img.src);item.remove();count()}
    item.append(img,a,remove);$('#gallery').prepend(item);count()
    notice('Photo captured. Download it below before leaving this page.')
  },'image/jpeg',.96)
}
function count(){
  const n=document.querySelectorAll('article').length
  $('#count').textContent=n;$('#placeholder').hidden=n>0
  if(!n)notice('')
}
$('#full').onclick=async()=>{
  try{if(document.fullscreenElement)await document.exitFullscreen();else await monitor.requestFullscreen()}
  catch{notice('Full screen is unavailable in this browser.')}
}
const template=panel.cloneNode(true)
if(phone){
  document.body.className='phone';$('#title').textContent='Phone camera'
  $('#photos').hidden=$('#zoomLabel').hidden=snap.hidden=true
  panel.replaceChildren();status('Pairing');message('Connecting…','Checking the pairing code.')
  history.replaceState(null,'','/')
}
window.addEventListener('pagehide',()=>end())
connect()
