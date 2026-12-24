const http = require('node:http'), fs = require('node:fs'), crypto = require('node:crypto')
const qr = require("qrcode")
const files = {'/':['index.html','text/html'], '/style.css':['style.css','text/css'], '/app.js':['app.js','application/javascript']}
const server = http.createServer((req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('Permissions-Policy','microphone=(), camera=(self)')
  res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'")
  if(req.url==='/frame')return frame(req,res).catch(()=>res.destroy())
  if(req.url==='/pair')return pair(req,res).catch(()=>{res.writeHead(400);res.end()})
  if(!Object.hasOwn(files,req.url)){res.writeHead(404);return res.end()}
  const [file,type]=files[req.url]
  res.setHeader('Content-Type',type+'; charset=utf-8')
  res.end(fs.readFileSync(__dirname+'/'+file))
})
const invites=new Map(), clients=new Map()
const token=()=>crypto.randomBytes(24).toString('base64url')
function release(client){
  clients.delete(client.id)
  client.socket?.terminate();client.peer?.socket?.terminate();client.wake?.()
  client.frame=null;client.peer && (client.peer.frame=null)
  if(client.key)invites.delete(client.key)
  if(client.peer){
    client.peer.events=[{end:true}]
    client.peer.peer=null
  }
}
setInterval(()=>{
  for(const client of clients.values()){
    if(Date.now()-client.last>60000)release(client)
    else if(client.key && Date.now()>client.expires){
      invites.delete(client.key)
      client.key=null
      client.events=[{expired:true}]
    }
  }
},5000).unref()

async function pair(req,res){
  res.setHeader('Content-Type','application/json')
  const reply=(data,code=200)=>{res.writeHead(code);res.end(JSON.stringify(data))}
  const origin=req.headers.origin
  if(req.method!=='POST'||req.headers['content-type']!=='application/json'||
     !['https://'+req.headers.host,'http://'+req.headers.host].includes(origin))return reply({},403)
  let raw=''
  req.setEncoding('utf8')
  for await(const part of req){
    raw+=part
    if(raw.length>65536)return reply({},413)
  }
  const data=JSON.parse(raw)
  if(data.create||data.join){
    if(clients.size>=400)return reply({},503)
    const client={id:token(),last:Date.now(),events:[]}
    if(data.create){
      const key=client.key=token(), link=origin+'/#'+key
      client.expires=Date.now()+300000
      invites.set(key,client)
      clients.set(client.id,client)
      const svg=await qr.toString(link,{type:'svg',margin:4,width:420,color:{dark:'#102c2a'}})
      return reply({id:client.id,link,qr:'data:image/svg+xml;base64,'+Buffer.from(svg).toString('base64')})
    }
    client.camera=true
    const viewer=invites.get(data.join)
    if(!viewer||Date.now()>=viewer.expires)return reply({invalid:true})
    invites.delete(data.join)
    viewer.key=null
    viewer.peer=client
    client.peer=viewer
    clients.set(client.id,client)
    viewer.events.push({paired:true})
    return reply({id:client.id,paired:true})
  }
  const client=clients.get(data.id)
  if(!client)return reply({events:[{end:true}]})
  client.last=Date.now()
  if(data.close)release(client)
  else if(data.signal){
    if(!client.peer || client.peer.events.length>=64)return reply({},409)
    client.peer.events.push({signal:data.signal})
  }else if(data.poll)return reply({events:client.events.splice(0)})
  reply({})
}
server.listen(process.env.PORT||3000,process.env.HOST||'0.0.0.0',()=>console.log('LensLink running on port',server.address().port))

// One bounded encrypted frame per viewer. A read consumes it.
async function frame(req,res){
  const done=code=>{res.writeHead(code);res.end()}
  if(req.method!=='POST'||!['https://'+req.headers.host,'http://'+req.headers.host].includes(req.headers.origin))return done(403)
  const client=clients.get(req.headers['x-session'])
  if(!client?.peer)return done(410)
  if(client.camera){
    const parts=[]
    let size=0
    for await(const part of req){
      size+=part.length
      if(size>524288)return done(413)
      parts.push(part)
    }
    if(!client.peer||!clients.has(client.id)||size<29)return done(400)
    deliver(client.peer,Buffer.concat(parts))
    return done(204)
  }
  if(client.wake)return done(409)
  if(!client.frame)await new Promise(resolve=>{
    const timer=setTimeout(resolve,3000)
    client.wake=()=>{clearTimeout(timer);resolve()}
    res.once('close',client.wake)
  })
  client.wake=null
  if(!client.frame)return done(204)
  res.setHeader('Content-Type','application/octet-stream')
  res.end(client.frame)
  client.frame=null
}

// Keep at most two frames in flight and replace unsent frames with the newest.
function deliver(viewer,packet){
  viewer.frame=packet
  if(viewer.wake)return viewer.wake()
  flush(viewer)
}
function flush(viewer){
  const socket=viewer.socket
  if(!viewer.frame||socket?.readyState!==1||socket.pending>=2)return
  socket.pending++
  socket.send(viewer.frame)
  viewer.frame=null
}
const {WebSocketServer}=require('ws')
const pipes=new WebSocketServer({server,path:'/stream',maxPayload:524288,perMessageDeflate:false})
pipes.on('connection',(socket,req)=>{
  socket.on('error',()=>socket.terminate())
  if(!['https://'+req.headers.host,'http://'+req.headers.host].includes(req.headers.origin)||pipes.clients.size>450)return socket.terminate()
  let client
  const timer=setTimeout(()=>socket.terminate(),5000)
  socket.on('close',()=>{
    clearTimeout(timer)
    if(client?.socket===socket)client.socket=null
  })
  socket.on('message',(buf,binary)=>{
    if(!client){
      if(binary||buf.length!==32)return socket.terminate()
      const candidate=clients.get(buf.toString())
      if(!candidate?.peer||candidate.socket)return socket.terminate()
      client=candidate
      clearTimeout(timer)
      client.socket=socket
      socket.pending=0
      socket.send('ready')
      if(!client.camera)flush(client)
      return
    }
    if(!client.peer||client.socket!==socket)return socket.terminate()
    if(client.camera&&binary&&buf.length>=29){
      deliver(client.peer,buf)
      socket.send('ok')
    }else if(!client.camera&&!binary&&buf.toString()==='ok'&&socket.pending>0){
      socket.pending--
      flush(client)
    }else socket.terminate()
  })
})
