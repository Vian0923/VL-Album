// VL Album · Cloudflare Workers + D1. Deploy one copy and one new D1 per edition.
const EDITION = 'demo';
const UI_HASH = '9b9eaa9583bd815d0c9eef87e3e9b3b09d363ad98d7e36229af9b5d0690af4e2';
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS vl_identity(singleton INTEGER PRIMARY KEY CHECK(singleton=1), edition TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS vl_ui(version TEXT, path TEXT, part INTEGER, text TEXT NOT NULL, PRIMARY KEY(version,path,part))",
  "CREATE TABLE IF NOT EXISTS vl_head(singleton INTEGER PRIMARY KEY CHECK(singleton=1), rev INTEGER NOT NULL, header TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS vl_media(id TEXT PRIMARY KEY, op TEXT NOT NULL, size INTEGER NOT NULL, live INTEGER NOT NULL DEFAULT 0, touched INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS vl_pending ON vl_media(live,touched)",
  "CREATE TABLE IF NOT EXISTS vl_parts(id TEXT REFERENCES vl_media(id) ON DELETE CASCADE, part INTEGER, hash TEXT NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY(id,part))",
  "CREATE TABLE IF NOT EXISTS vl_receipts(op TEXT PRIMARY KEY, rev INTEGER NOT NULL, hash TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS vl_proposals(op TEXT PRIMARY KEY, base INTEGER, header TEXT, keep TEXT, hash TEXT)",
  "CREATE TABLE IF NOT EXISTS vl_limits(id TEXT PRIMARY KEY, hits INTEGER, until INTEGER)",
  "CREATE TRIGGER IF NOT EXISTS vl_publish BEFORE INSERT ON vl_proposals BEGIN\n SELECT CASE WHEN NEW.base != (SELECT rev FROM vl_head WHERE singleton=1) THEN RAISE(ABORT,'VL_CONFLICT') END;\n SELECT CASE WHEN NEW.base>0 AND (\n   json_extract(NEW.header,'$.id') != (SELECT json_extract(header,'$.id') FROM vl_head WHERE singleton=1)\n   OR json_extract(NEW.header,'$.salt') != (SELECT json_extract(header,'$.salt') FROM vl_head WHERE singleton=1)\n ) THEN RAISE(ABORT,'VL_BOOK') END;\n SELECT CASE WHEN EXISTS(\n   SELECT 1 FROM json_each(NEW.keep) k LEFT JOIN vl_media m ON m.id=k.value\n   WHERE m.id IS NULL OR (m.live=0 AND (\n      m.op!=NEW.op OR m.size!=(SELECT COALESCE(SUM(length(bytes)),0) FROM vl_parts WHERE id=m.id)\n   ))\n ) THEN RAISE(ABORT,'VL_INCOMPLETE') END;\n DELETE FROM vl_media WHERE live=1 AND id NOT IN (SELECT value FROM json_each(NEW.keep));\n UPDATE vl_media SET live=1 WHERE op=NEW.op AND live=0 AND id IN (SELECT value FROM json_each(NEW.keep));\n UPDATE vl_head SET rev=NEW.base+1,header=NEW.header WHERE singleton=1;\n INSERT INTO vl_receipts VALUES(NEW.op,NEW.base+1,NEW.hash);\n SELECT RAISE(IGNORE);\nEND"
];
const BLOCK = 192 * 1024;
const MAX_FILE = 96 * 1024 * 1024;
const idPattern = /^[0-9a-f]{32}$/;
const emptyHead = {format:'vl-album',version:1,state:'empty'};
const textEncoder = new TextEncoder();
const cookieName = '__Host-vl';
const headers = {'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','X-Frame-Options':'DENY'};
let initialized = false;
class ClientError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function fail(status, message) { throw new ClientError(status, message); }
function response(data, type='application/json; charset=utf-8', status=200, extra={}) {
  return new Response(type.startsWith('application/json') ? JSON.stringify(data) : data, {status, headers:{...headers,'Content-Type':type,...extra}});
}
function redirect(to, cookie) {
  return new Response(null,{status:303,headers:{...headers,Location:to,...(cookie?{'Set-Cookie':cookie}:{})}});
}
function hex(buffer) {return [...new Uint8Array(buffer)].map(v=>v.toString(16).padStart(2,'0')).join('');}
async function hash(bytes) {return hex(await crypto.subtle.digest('SHA-256',bytes));}
function equalHex(a,b) {
  if(a.length!==b.length) return false;
  let diff=0;
  for(let i=0;i<a.length;i++) diff |= a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
}
async function mac(secret,message) {
  const key=await crypto.subtle.importKey('raw',textEncoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return hex(await crypto.subtle.sign('HMAC',key,textEncoder.encode(message)));
}
function hostAllowed(host,env) {
  return host.endsWith('.workers.dev') || ['localhost','127.0.0.1','[::1]'].includes(host) || (typeof env.DEMO_TEST_HOST==='string' && host===env.DEMO_TEST_HOST.trim().toLowerCase());
}
async function bodyBytes(req,max) {
  if(Number(req.headers.get('Content-Length'))>max) fail(413,'文件超过本次请求的上限。');
  if(!req.body) fail(400,'缺少文件内容。');
  const reader=req.body.getReader(),chunks=[]; let size=0;
  for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();fail(413,'请求过大。')}chunks.push(value)}
  const bytes=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
  return bytes;
}
async function openDatabase(env) {
  const db=env.DB.withSession('first-primary');
  if(!initialized){
    await db.batch(SCHEMA.map(sql=>db.prepare(sql)));
    await db.batch([
      db.prepare('INSERT OR IGNORE INTO vl_identity VALUES(1,?)').bind(EDITION),
      db.prepare('INSERT OR IGNORE INTO vl_head VALUES(1,0,?)').bind(JSON.stringify(emptyHead))
    ]);
  }
  const identity=await db.prepare('SELECT edition FROM vl_identity WHERE singleton=1').first('edition');
  if(identity!==EDITION) fail(503,'当前 D1 属于另一版本。请为本册绑定独立的新数据库。');
  initialized=true;
  return db;
}
async function session(req,env,url) {
  const cookie=(req.headers.get('Cookie')||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(cookieName+'='));
  if(!cookie)return null;
  const match=/^(owner|reader)\.(\d{10})\.([a-f0-9]{64})$/.exec(cookie.slice(cookieName.length+1));
  if(!match||Number(match[2])<=Date.now()/1000)return null;
  const secret=match[1]==='owner'?env.OWNER_PASSWORD:env.VISITOR_PASSWORD;
  const signature=await mac(secret,[EDITION,url.origin,match[1],match[2]].join('|'));
  return equalHex(signature,match[3]) ? match[1] : null;
}
async function authenticate(req,env,url,db) {
  const form=new URLSearchParams(new TextDecoder().decode(await bodyBytes(req,2048)));
  const password=form.get('password')||'';
  const window=Math.floor(Date.now()/900000),ip=req.headers.get('CF-Connecting-IP')||'local';
  const limiter=await mac(env.OWNER_PASSWORD,'attempt|'+window+'|'+ip);
  const counter=await db.prepare('INSERT INTO vl_limits VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET hits=hits+1 RETURNING hits')
    .bind(limiter,(window+1)*900000).first('hits');
  if(counter>15) return portal('连续尝试过多，请稍后再试。',429);
  const actual=await hash(textEncoder.encode(password));
  const owner=equalHex(actual,await hash(textEncoder.encode(env.OWNER_PASSWORD)));
  const reader=equalHex(actual,await hash(textEncoder.encode(env.VISITOR_PASSWORD)));
  if(!owner&&!reader)return portal('访问口令不正确。',401);
  const role=owner?'owner':'reader',expiry=Math.floor(Date.now()/1000)+12*3600;
  const signature=await mac(owner?env.OWNER_PASSWORD:env.VISITOR_PASSWORD,[EDITION,url.origin,role,expiry].join('|'));
  await db.batch([db.prepare('DELETE FROM vl_limits WHERE id=?').bind(limiter),db.prepare('DELETE FROM vl_limits WHERE until<?').bind(Date.now())]);
  return redirect('/',cookieName+'='+role+'.'+expiry+'.'+signature+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=43200');
}
const style='*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-content:center;background:#faf3e5;color:#454b45;font:16px/1.65 system-ui,sans-serif}main{width:min(91vw,395px);margin:1.6em auto;padding:1.5em;background:#fffdf5;border:1px solid #d7d8c9;box-shadow:0 4px 16px #80644914}h1{font:2em Georgia,serif;color:#526b53;margin:.35em 0}input,button{font:inherit;width:100%;padding:.65em;border:1px solid #a4b399;border-radius:5px}input{background:#fffdf5;margin:.45em 0 1em}button{background:#526b53;color:#fffdf5;cursor:pointer}p{margin:.65em 0}small{color:#617060}.book{margin:-3.2em auto 1.1em;width:142px;height:181px;border-radius:3px 8px 8px 3px;background:repeating-linear-gradient(0deg,#aec69a 0 1px,#b6cba5 1px 3px);border-left:10px solid #e4c99e;box-shadow:2px 3px #d3c9af,3px 5px 10px #80644920;display:grid;place-content:center;text-align:center;color:#5c704e}.book b{font:italic 3em Georgia,serif}.book i{font:10px Georgia;letter-spacing:2px}.edition{font:12px Georgia;letter-spacing:2px;color:#657c66}a{color:#526b53}';
function shell(contents,status=200) {
  return response('<!doctype html><html lang="zh-CN"><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>VL Album</title><style>'+style+'</style><main>'+contents+'</main></html>','text/html; charset=utf-8',status,{'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"});
}
function portal(message='',status=200) {
  return shell('<div class="book"><b>VL</b><i>PRIVATE ALBUM</i></div><div class=edition>'+(EDITION==='demo'?'DEMO ALBUM':'PRIVATE ALBUM')+'</div><h1>VL Album</h1><p>只属于我们的相册</p><form method=post action="/session"><label>网站访问口令<input name=password type=password autocomplete=current-password required maxlength=256></label><button>进入相册</button></form><p role=status>'+message+'</p><small>站主使用管理口令进入，翻阅时再输入相册解密密码。</small>',status);
}
function installPage() {
  return shell('<h1>装订相册网页</h1><p>首次启用时，请选择交付包里的 <b>album-ui.vlui</b>。这里仅安装网页。</p><input type=file id=f accept=".vlui"><button id=b>校验并安装</button><p id=m role=status></p><script>document.querySelector("#b").onclick=async()=>{const f=document.querySelector("#f").files[0],m=document.querySelector("#m");if(!f){m.textContent="请先选择网页包。";return}try{const r=await fetch("/install",{method:"POST",body:f});const j=await r.json();if(!r.ok)throw Error(j.error);location.replace("/")}catch(e){m.textContent=e.message}}</script>');
}
async function installUI(req,db) {
  const bytes=await bodyBytes(req,4*1024*1024);
  if(await hash(bytes)!==UI_HASH)fail(400,'网页包校验失败。请选取随本版提供的 album-ui.vlui。');
  const assets=JSON.parse(new TextDecoder().decode(bytes));
  const inserts=[];
  for(const path of ['index','offline']){
    const value=assets[path];
    for(let offset=0,i=0;offset<value.length;offset+=131072,i++){
      inserts.push(db.prepare('INSERT OR REPLACE INTO vl_ui VALUES(?,?,?,?)').bind(UI_HASH,path,i,value.slice(offset,offset+131072)));
    }
  }
  await db.batch(inserts);
  return response({ok:true});
}
async function showUI(db,path,role) {
  const result=await db.prepare('SELECT text FROM vl_ui WHERE version=? AND path=? ORDER BY part').bind(UI_HASH,path).all();
  if(!result.results.length)return role==='owner'?installPage():shell('<h1>VL Album</h1><p>站主正在装订这本相册。</p><a href="/login">切换身份</a>',503);
  return response(result.results.map(row=>row.text).join(''),'text/html; charset=utf-8');
}
function checkHeader(h) {
  if(!h||h.format!=='vl-album'||h.version!==1||h.state!=='sealed'||!idPattern.test(h.id)||h.kdf!=='PBKDF2-SHA256'||h.rounds!==600000||typeof h.salt!=='string'||!/^[A-Za-z0-9+/]{22}==$/.test(h.salt)||typeof h.index!=='string'||h.index.length<40||h.index.length>900000||!/^[A-Za-z0-9+/]+={0,2}$/.test(h.index))fail(400,'馆藏封条格式或大小不受支持。');
}
async function stage(req,db,op,id,part,size) {
  if(!Number.isSafeInteger(size)||size<28||size>MAX_FILE||part<0||part>=Math.ceil(size/BLOCK))fail(400,'暂存文件尺寸异常。');
  const bytes=await bodyBytes(req,BLOCK);
  if(bytes.length!==Math.min(BLOCK,size-part*BLOCK))fail(400,'文件块不完整。');
  const digest=await hash(bytes),now=Date.now();
  if(part===0)await db.batch([
    db.prepare('DELETE FROM vl_media WHERE live=0 AND touched<?').bind(now-86400000),
    db.prepare('INSERT OR IGNORE INTO vl_media VALUES(?,?,?,0,?)').bind(id,op,size,now)
  ]);
  const bind=db.prepare('INSERT OR IGNORE INTO vl_parts SELECT id,?,?,? FROM vl_media WHERE id=? AND op=? AND size=? AND live=0')
    .bind(part,digest,bytes.buffer,id,op,size);
  const result=await db.batch([bind,db.prepare('SELECT p.hash FROM vl_parts p JOIN vl_media m ON p.id=m.id WHERE p.id=? AND p.part=? AND m.op=? AND m.size=? AND m.live=0').bind(id,part,op,size)]);
  if(result[1].results[0]?.hash!==digest)fail(409,'文件块与本次暂存不匹配。');
  return response({part});
}
async function publish(req,db) {
  const bytes=await bodyBytes(req,1450000),digest=await hash(bytes);
  let m;try{m=JSON.parse(new TextDecoder().decode(bytes))}catch{fail(400,'提交目录无效。')}
  if(!m||!idPattern.test(m.op)||!Number.isSafeInteger(m.base)||m.base<0||!Array.isArray(m.keep)||m.keep.length>12000||m.keep.some(id=>typeof id!=='string'||!idPattern.test(id))||new Set(m.keep).size!==m.keep.length)fail(400,'版本或资源清单无效。');
  checkHeader(m.header);
  const receipt=()=>db.prepare('SELECT hash,rev FROM vl_receipts WHERE op=?').bind(m.op).first();
  const prior=await receipt();
  if(!prior){
    try{await db.prepare('INSERT INTO vl_proposals VALUES(?,?,?,?,?)').bind(m.op,m.base,JSON.stringify(m.header),JSON.stringify(m.keep),digest).run()}
    catch(e){const existing=await receipt();if(!existing){const message=String(e.cause?.message||e.message);if(/VL_CONFLICT|VL_BOOK/.test(message))fail(409,'另一台设备已更新或相册不匹配，请重新解锁核对。');if(/VL_INCOMPLETE/.test(message))fail(422,'图片暂存不完整，原馆藏保留。');throw e}}
  }
  const saved=prior||await receipt();
  if(saved?.hash!==digest)fail(409,'提交编号冲突。');
  return response({op:m.op,rev:saved.rev});
}
async function route(req,env) {
  const url=new URL(req.url),path=url.pathname;
  if(!hostAllowed(url.hostname,env))fail(404,'该入口未启用。');
  if(!env.DB||[env.OWNER_PASSWORD,env.VISITOR_PASSWORD].some(v=>typeof v!=='string'||v.length<16||v.length>256)||env.OWNER_PASSWORD===env.VISITOR_PASSWORD)fail(503,'尚未配置本册独立的 D1、访客口令与管理口令。');
  if(req.method==='POST'&&req.headers.get('Origin')!==url.origin)fail(403,'请求来源与当前相册入口不一致。');
  if(req.method==='GET'&&path==='/login')return portal();
  if(req.method==='POST'&&path==='/session')return authenticate(req,env,url,await openDatabase(env));
  if(req.method==='POST'&&path==='/logout')return redirect('/login',cookieName+'=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0');
  const role=await session(req,env,url);
  if(!role){if(req.method==='GET'&&(path==='/'||path==='/index.html'))return portal();fail(401,'网站访问已锁定，请重新进入相册。')}
  if(req.method==='POST'&&role!=='owner')fail(403,'当前为访客，只能翻阅和备份。');
  const db=await openDatabase(env);
  if(req.method==='GET'){
    if(path==='/'||path==='/index.html')return showUI(db,'index',role);
    if(path==='/vl-offline.html')return showUI(db,'offline',role);
    if(path==='/api/session')return response({role,edition:EDITION});
    if(path==='/api/head'){const row=await db.prepare('SELECT rev,header FROM vl_head WHERE singleton=1').first();return response({rev:row.rev,header:JSON.parse(row.header)})}
    const m=/^\/api\/media\/([a-f0-9]{32})(?:\/(\d{1,3}))?$/.exec(path);
    if(m){const meta=await db.prepare('SELECT size FROM vl_media WHERE id=? AND live=1').bind(m[1]).first();if(!meta)fail(404,'找不到这张照片的密文。');
      if(m[2]===undefined)return response({size:meta.size,block:BLOCK});
      const bytes=await db.prepare('SELECT bytes FROM vl_parts JOIN vl_media USING(id) WHERE id=? AND part=? AND live=1').bind(m[1],Number(m[2])).first('bytes');
      if(!bytes)fail(404,'这个文件块已不可用。');return response(new Uint8Array(bytes),'application/octet-stream');
    }
  }
  if(req.method==='POST'){
    if(path==='/install')return installUI(req,db);
    if(path==='/api/commit')return publish(req,db);
    const m=/^\/api\/stage\/([a-f0-9]{32})\/([a-f0-9]{32})\/(\d{1,3})$/.exec(path);
    if(m)return stage(req,db,m[1],m[2],Number(m[3]),Number(url.searchParams.get('size')));
  }
  fail(404,'该资源不存在。');
}
export default {async fetch(req,env){try{return await route(req,env)}catch(e){return response({error:e instanceof ClientError?e.message:'Cloudflare 未完成本次操作，请核对数据库额度、绑定及网络后重试。'},'application/json; charset=utf-8',e.status||503)}}};
