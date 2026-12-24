'use strict'
const $=s=>document.querySelector(s), video=$('video'), monitor=$('#monitor'), panel=$('#panel')
const key=location.hash.slice(1), phone=!!key, zoom=$('input[type=range]'), badge=$('#badge')
const start=$('#start'), snap=$('#snap'), light=$('#light'), flip=$('#flip')
let pc,stream,ended=false,back=true,lit=false,link,deadline,disconnectTimer,joinTimer
const notice=t=>$('#notice').textContent=t
const status=t=>{badge.textContent=t;badge.classList.toggle('live',t==='Live')}
const message=(t,p)=>{$('#message').textContent=t;$('#hint').textContent=p}
let session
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
      await new Promise(resolve=>setTimeout(resolve,pc?.connectionState==='connected'?2500:650))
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
  if(ended||!pc||pc.connectionState!=='connected'||video.readyState<2)return
  clearTimeout(joinTimer);status('Live');notice('')
  monitor.classList.add('playing')
  if(!phone){snap.disabled=zoom.disabled=false}
}
video.onplaying=live
function setup(){
  pc=new RTCPeerConnection({iceServers:[]})
  const peer=pc
  peer.onicecandidate=e=>{if(e.candidate&&peer===pc)send({signal:{candidate:e.candidate}})}
  peer.ontrack=e=>{video.srcObject=e.streams[0]}
  peer.onconnectionstatechange=()=>{
    if(ended||peer!==pc)return
    if(peer.connectionState==='connected'){clearTimeout(disconnectTimer);live()}
    if(peer.connectionState==='failed')end('Check your Wi-Fi connection')
    if(peer.connectionState==='disconnected'){
      status('Reconnecting');snap.disabled=true
      disconnectTimer=setTimeout(()=>end('Connection lost'),10000)
    }
  }
}
async function signal(data){
  const peer=pc
  if(data.description){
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
    pc.addTrack(track,stream)
    await pc.setLocalDescription(await pc.createOffer())
    send({signal:{description:pc.localDescription}})
    joinTimer=setTimeout(()=>end('Use the same Wi-Fi on both devices'),30000)
  }catch(e){
    if(stream)return end('Camera connection failed')
    message('Camera unavailable',e.name==='NotAllowedError'?'Allow camera access in your browser settings, then try again.':e.message)
  }finally{start.disabled=false}
}
flip.onclick=async()=>{
  flip.disabled=true;back=!back
  stream.getTracks().forEach(t=>t.stop())
  try{await pc.getSenders()[0].replaceTrack(await camera())}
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
  clearInterval(deadline);notice("");setup()
  status('Paired')
  panelText(phone?'Share this camera':'Phone paired',phone?'The computer can view and capture images while you share. Keep this page open.':'Keep the phone page open. Use Zoom for a closer look and Capture to save a frame to this tab.','Disconnect',()=>end())
  if(phone){
    message('Camera is off','Only start if you scanned the code on your own computer.')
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
      else if(d.signal)await signal(d.signal)
      else end(d.expired?'Code expired':d.invalid?'Code expired or already used':'Session ended')
    }catch{end('Unable to connect')}
}
zoom.oninput=()=>{video.style.transform='scale('+zoom.value+')';$('output').value=(+zoom.value).toFixed(1)+'×'}
snap.onclick=()=>{
  const w=video.videoWidth,h=video.videoHeight,z=+zoom.value
  if(!w||!h)return
  const c=document.createElement('canvas')
  c.width=Math.round(w/z);c.height=Math.round(h/z)
  c.getContext('2d').drawImage(video,(w-c.width)/2,(h-c.height)/2,c.width,c.height,0,0,c.width,c.height)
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
