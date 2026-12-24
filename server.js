const http = require('node:http'), fs = require('node:fs'), crypto = require('node:crypto')
const {WebSocketServer} = require('ws'), qr = require('qrcode')
const files = {'/':['index.html','text/html'], '/style.css':['style.css','text/css'], '/app.js':['app.js','application/javascript']}
const server = http.createServer((req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('Permissions-Policy','microphone=(), camera=(self)')
  res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'")
  if(!Object.hasOwn(files,req.url)){res.writeHead(404);return res.end()}
  const [file,type]=files[req.url]
  res.setHeader('Content-Type',type+'; charset=utf-8')
  res.end(fs.readFileSync(__dirname+'/'+file))
})
const sockets = new WebSocketServer({server,maxPayload:65536,path:'/pair'})
const rooms = new Map()
const send = (s,data)=>{if(s?.readyState===1)s.send(JSON.stringify(data))}
sockets.on('connection',(s,req)=>{
  const origin=req.headers.origin
  if(!['https://'+req.headers.host,'http://'+req.headers.host].includes(origin)||sockets.clients.size>400)return s.close()
  let room, timer=setTimeout(()=>s.close(),15000)
  s.alive=true
  s.on('pong',()=>s.alive=true)
  s.on('error',()=>s.terminate())
  s.on('close',()=>{
    clearTimeout(timer)
    if(!room)return
    rooms.delete(room.key)
    const peer=room.pc===s?room.phone:room.pc
    send(peer,{end:true})
    peer?.close()
  })
  s.on('message',async raw=>{
    try{
      const data=JSON.parse(raw)
      if(!room){
        if(data.create){
          const key=crypto.randomBytes(24).toString('base64url')
          room={key,pc:s}
          rooms.set(key,room)
          clearTimeout(timer)
          timer=setTimeout(()=>{if(!room.phone){rooms.delete(key);send(s,{expired:true});s.close()}},300000)
          const link=origin+'/#'+key
          send(s,{link,qr:await qr.toDataURL(link,{width:420,margin:4,color:{dark:'#102c2a'}})})
        } else {
          const match=rooms.get(data.join)
          if(!match||match.phone||match.pc.readyState!==1){send(s,{invalid:true});return s.close()}
          clearTimeout(timer)
          room=match
          rooms.delete(room.key)
          room.phone=s
          send(room.pc,{paired:true})
          send(s,{paired:true})
        }
      } else if(room.phone && data.signal){
        send(s===room.pc?room.phone:room.pc,{signal:data.signal})
      }
    }catch{s.close()}
  })
})
setInterval(()=>{for(const s of sockets.clients){
  if(!s.alive)s.terminate()
  else {s.alive=false;s.ping()}
}},25000)
server.listen(process.env.PORT||3000,process.env.HOST||'0.0.0.0',()=>console.log('LensLink running on port',server.address().port))
