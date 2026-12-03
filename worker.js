// VL Album · new installations and in-place upgrades of Demo albums.
import { UI_HASH } from './ui-release.js';
import bundledUI from './releases/0.4.0/album-ui.vlui';
// Keep the Demo identity so its existing database and signed sessions remain valid.
const EDITION = 'demo';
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
const textEncoder = new TextEncoder();
const cookieName = '__Host-vl';
const headers = {'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','X-Frame-Options':'DENY'};
const initializedBindings = new WeakSet();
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
  if(!initializedBindings.has(env.DB)){
    const {results} = await db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' AND name != 'd1_migrations'"
    ).all();
    const names = new Set(results.map(row => row.name));
    const uiTables = [
      db.prepare('CREATE TABLE IF NOT EXISTS vl_ui_current(singleton INTEGER PRIMARY KEY CHECK(singleton=1), version TEXT NOT NULL)'),
      db.prepare('CREATE TABLE IF NOT EXISTS vl_ui_releases(version TEXT PRIMARY KEY)')
    ];
    if (names.size === 0) {
      // One transaction. Concurrent first opens cannot replace the head or the edition.
      await db.batch([
        ...SCHEMA.map(sql => db.prepare(sql)),
        db.prepare('INSERT OR IGNORE INTO vl_identity VALUES(1,?)').bind(EDITION),
        db.prepare('INSERT OR IGNORE INTO vl_head VALUES(1,0,?)').bind('{"format":"vl-album","version":1,"state":"empty"}'),
        ...uiTables
      ]);
    } else {
      const required = ['vl_identity','vl_ui','vl_head','vl_media','vl_parts','vl_receipts','vl_proposals','vl_limits'];
      if (required.some(name => !names.has(name))) fail(503,'当前 DB 已有其他数据或相册表不完整，请核对绑定。');
      const state = await db.prepare('SELECT edition,rev,header FROM vl_identity JOIN vl_head USING(singleton) WHERE singleton=1').first();
      const trigger = await db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name='vl_publish'").first();
      if (state?.edition !== EDITION || !Number.isSafeInteger(state.rev) || state.rev < 0 || !trigger)
        fail(503,'当前 DB 并非完整的通用版或 Demo 馆藏，请核对绑定。');
      const h = JSON.parse(state.header);
      if (h?.format !== 'vl-album' || h.version !== 1 || h.state !== (state.rev === 0 ? 'empty' : 'sealed'))
        fail(503,'馆藏封条不完整，请核对原数据库。');
      await db.batch(uiTables);
    }
    initializedBindings.add(env.DB);
  }
  return db;
}
function validWebsitePassword(value) {
  return typeof value === 'string' && value.length >= 16 && value.length <= 256;
}
function visitorAccess(env) {
  const password = env.VISITOR_PASSWORD;
  if (password === undefined || (typeof password === 'string' && password.trim() === '')) {
    // Legacy protected or unknown settings must never fall back to a public entrance.
    return env.VISITOR_ENTRY === undefined || env.VISITOR_ENTRY === 'button' ? 'button' : 'closed';
  }
  return validWebsitePassword(password) && password !== env.OWNER_PASSWORD ? 'password' : 'closed';
}
function signSession(role,expiry,env,url,access) {
  const message=[EDITION,url.origin,role,expiry].join('|');
  // Keep owner signatures compatible. Readers are signed by the owner's secret,
  // with a separate message format bound to the current visitor access policy.
  const signed=role==='owner' ? message :
    JSON.stringify(['vl-album-reader-v1',message,access,access==='password'?env.VISITOR_PASSWORD:null]);
  return mac(env.OWNER_PASSWORD,signed);
}
async function session(req,env,url,access) {
  const cookie=(req.headers.get('Cookie')||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(cookieName+'='));
  if(!cookie)return null;
  const match=/^(owner|reader)\.(\d{10})\.([a-f0-9]{64})$/.exec(cookie.slice(cookieName.length+1));
  if(!match||Number(match[2])<=Date.now()/1000||(match[1]==='reader'&&access==='closed'))return null;
  const signature=await signSession(match[1],match[2],env,url,access);
  return equalHex(signature,match[3]) ? match[1] : null;
}
async function issueSession(role,env,url,access) {
  const expiry=Math.floor(Date.now()/1000)+12*3600;
  const signature=await signSession(role,expiry,env,url,access);
  return redirect('/',cookieName+'='+role+'.'+expiry+'.'+signature+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=43200');
}
async function authenticate(req,env,url,db,access) {
  const form=new URLSearchParams(new TextDecoder().decode(await bodyBytes(req,2048)));
  const password=form.get('password')||'';
  const window=Math.floor(Date.now()/900000),ip=req.headers.get('CF-Connecting-IP')||'local';
  const limiter=await mac(env.OWNER_PASSWORD,'attempt|'+window+'|'+ip);
  const actual=await hash(textEncoder.encode(password));
  const owner=equalHex(actual,await hash(textEncoder.encode(env.OWNER_PASSWORD)));
  const reader=access==='password'&&equalHex(actual,await hash(textEncoder.encode(env.VISITOR_PASSWORD)));
  // One statement checks the limit and applies this login's effect on the failure count.
  const counter=await db.prepare(`
    INSERT INTO vl_limits(id,hits,until) VALUES(?,?,?)
    ON CONFLICT(id) DO UPDATE SET hits=CASE WHEN ? THEN 0 ELSE hits+excluded.hits END
    WHERE hits<15 RETURNING hits
  `).bind(limiter,owner||reader ? 0 : 1,(window+1)*900000,owner ? 1 : 0).first('hits');
  if(counter===null) return portal(access,'连续尝试过多，请稍后再试。',429);
  if(!owner&&!reader)return portal(access,'访问口令不正确。',401);
  await db.prepare('DELETE FROM vl_limits WHERE until<?').bind(Date.now()).run();
  return issueSession(owner?'owner':'reader',env,url,access);
}
const style='*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-content:center;background:#faf3e5;color:#454b45;font:16px/1.65 system-ui,sans-serif}main{width:min(91vw,395px);margin:1.6em auto;padding:1.5em;background:#fffdf5;border:1px solid #d7d8c9;box-shadow:0 4px 16px #80644914}h1{font:2em Georgia,serif;color:#526b53;margin:.35em 0}input,button{font:inherit;width:100%;padding:.65em;border:1px solid #a4b399;border-radius:5px}input{background:#fffdf5;margin:.45em 0 1em}button{background:#526b53;color:#fffdf5;cursor:pointer}p{margin:.65em 0}small{color:#617060}.book{margin:-3.2em auto 1.1em;width:142px;height:181px;border-radius:3px 8px 8px 3px;background:repeating-linear-gradient(0deg,#aec69a 0 1px,#b6cba5 1px 3px);border-left:10px solid #e4c99e;box-shadow:2px 3px #d3c9af,3px 5px 10px #80644920;display:grid;place-content:center;text-align:center;color:#5c704e}.book b{font:italic 3em Georgia,serif}.book i{font:10px Georgia;letter-spacing:2px}.edition{font:12px Georgia;letter-spacing:2px;color:#657c66}a{color:#526b53}';
function shell(contents,status=200) {
  return response('<!doctype html><html lang="zh-CN"><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>VL Album</title><style>'+style+'</style><main>'+contents+'</main></html>','text/html; charset=utf-8',status,{'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"});
}
function portal(access,message='',status=200) {
  const direct=access==='button', protectedGuest=access==='password';
  const guestButton=direct
    ? '<form method=post action="/visitor"><button style="background:transparent;color:#526b53">访客入口</button></form>'
    : '';
  const guestNote=direct ? '访客无需网站口令，可翻阅与备份。' :
    protectedGuest ? '访客使用访客网站口令，可翻阅与备份。' : '访客入口暂未开放。';
  return shell('<div class="book"><b>VL</b><i>PRIVATE ALBUM</i></div><div class=edition>VL ALBUM</div><h1>VL Album</h1><p>只属于我们的相册</p><form method=post action="/session"><label>'+(protectedGuest?'网站访问口令':'主人口令')+'<input name=password type=password autocomplete=current-password required maxlength=256></label><button>'+(protectedGuest?'进入相册':'主人入口')+'</button></form><p role=status>'+message+'</p>'+guestButton+'<small>主人可整理馆藏。'+guestNote+'访问馆藏仍需相册解密密码。</small>',status);
}
const LEGACY_UI = '9b9eaa9583bd815d0c9eef87e3e9b3b09d363ad98d7e36229af9b5d0690af4e2';
const activeSQL = 'COALESCE((SELECT version FROM vl_ui_current WHERE singleton=1),?)';
const uiPaths = ['index','offline'];

async function activeUI(db) {
  return db.prepare('SELECT ' + activeSQL + ' AS version').bind(LEGACY_UI).first('version');
}
async function verifiedUI(db,version) {
  const {results} = await db.prepare(
    'SELECT path,part,text FROM vl_ui WHERE version=? ORDER BY path,part'
  ).bind(version).all();
  const pair = {};
  for (const path of uiPaths) {
    const rows = results.filter(row => row.path === path);
    if (!rows.length || rows.some((row,i) => row.part !== i)) fail(409,'网页包尚未完整安装。');
    pair[path] = rows.map(row => row.text).join('');
  }
  if (await hash(textEncoder.encode(JSON.stringify(pair))) !== version)
    fail(409,'已暂存网页未通过回读校验，请重新上传。');
}
async function installUI(req,db) {
  const bytes = req ? await bodyBytes(req,4*1024*1024) : textEncoder.encode(bundledUI);
  if (await hash(bytes) !== UI_HASH) fail(400,'文件与本版 Worker 的网页包不匹配。');
  const assets = JSON.parse(new TextDecoder().decode(bytes));
  const writes = [];
  for (const path of uiPaths) {
    const value = assets[path];
    for (let part=0, offset=0; offset<value.length; part++) {
      let end = Math.min(value.length,offset + 131072);
      if (end < value.length && /[\uD800-\uDBFF]/.test(value[end-1])) end--;
      writes.push(db.prepare('INSERT OR REPLACE INTO vl_ui VALUES(?,?,?,?)')
        .bind(UI_HASH,path,part,value.slice(offset,end)));
      offset = end;
    }
  }
  await db.batch(writes);
  await verifiedUI(db,UI_HASH);
  await db.prepare('INSERT OR IGNORE INTO vl_ui_releases VALUES(?)').bind(UI_HASH).run();
  return req ? response({ok:true,version:UI_HASH}) : redirect('/ui');
}
async function activateUI(req,db) {
  const fields = new URLSearchParams(new TextDecoder().decode(await bodyBytes(req,512)));
  const target = fields.get('version'), expected = fields.get('active');
  const digest = /^[a-f0-9]{64}$/;
  if (!digest.test(target) || !digest.test(expected)) fail(400,'网页版本无效。');
  if (target !== LEGACY_UI && !await db.prepare('SELECT version FROM vl_ui_releases WHERE version=?').bind(target).first())
    fail(409,'请先校验并暂存此版本。');
  await verifiedUI(db,target);
  const result = await db.prepare(
    'INSERT INTO vl_ui_current(singleton,version) SELECT 1,? WHERE '+activeSQL+'=? ' +
    'ON CONFLICT(singleton) DO UPDATE SET version=excluded.version RETURNING version'
  ).bind(target,LEGACY_UI,expected).first();
  if (!result) fail(409,'网页版本已在另一页面切换，请刷新后核对。');
  return redirect('/ui');
}
async function uiManager(db) {
  const active = await activeUI(db);
  const {results} = await db.prepare(
    'SELECT version FROM vl_ui_releases UNION SELECT version FROM vl_ui WHERE version=?'
  ).bind(LEGACY_UI).all();
  const label = version => version === LEGACY_UI ? '原版 0.3.0' :
    version === UI_HASH ? '本次新版 · '+version.slice(0,12) : version.slice(0,12);
  const switches = results.filter(({version}) => /^[a-f0-9]{64}$/.test(version) && version !== active)
    .map(({version}) => '<form method="post" action="/ui/activate"><input type="hidden" name="active" value="'+active+
      '"><input type="hidden" name="version" value="'+version+'"><button>切换到 '+label(version)+'</button></form>').join('');
  const hasActive = results.some(row => row.version === active);
  const bundled = results.some(row => row.version === UI_HASH) ? '' :
    '<form method="post" action="/ui/stage"><button>暂存随附网页</button></form>';
  return shell('<h1>网页版本</h1><p>'+(hasActive ? '正在使用 '+label(active) : '尚未启用网页')+'。</p>'+bundled+
    '<p>也可以选择 <b>album-ui.vlui</b>。校验完成后，点击下方的「切换到」启用。</p>'+
    '<input type="file" id="f" accept=".vlui"><button id="b">校验并暂存</button><p id="m" role="status"></p>'+switches+
    '<p><a href="/">返回相册</a></p><script>const b=document.querySelector("#b"),m=document.querySelector("#m");'+
    'b.onclick=async()=>{const f=document.querySelector("#f").files[0];if(!f){m.textContent="请先选择网页包。";return}'+
    'b.disabled=true;m.textContent="正在校验并暂存…";try{const r=await fetch("/install",{method:"POST",body:f});'+
    'if(!r.ok)throw Error((await r.json()).error);location.reload()}catch(e){m.textContent=e.message;b.disabled=false}}</script>');
}
async function showUI(db,path,role) {
  const {results} = await db.prepare('SELECT text FROM vl_ui WHERE version='+activeSQL+' AND path=? ORDER BY part')
    .bind(LEGACY_UI,path).all();
  if (!results.length) return shell('<h1>VL Album</h1><p>还未安装当前网页。</p>'+
    (role === 'owner' ? '<a href="/ui">安装相册网页</a>' : '请等待主人装订相册。<a href="/login">切换身份</a>'),role === 'owner' ? 200 : 503);
  return response(results.map(row=>row.text).join(''),'text/html; charset=utf-8');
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
async function publish(req,db,metadataOnly=false) {
  const bytes=await bodyBytes(req,1450000),digest=await hash(bytes);
  let m;try{m=JSON.parse(new TextDecoder().decode(bytes))}catch{fail(400,'提交目录无效。')}
  if(!m||!idPattern.test(m.op)||!Number.isSafeInteger(m.base)||m.base<0)fail(400,'提交版本无效。');
  if(metadataOnly){
    if(m.base===0 || Object.hasOwn(m,'keep'))fail(400,'专题保存只更新现有馆藏目录。');
  }else if(!Array.isArray(m.keep)||m.keep.length>12000||m.keep.some(id=>typeof id!=='string'||!idPattern.test(id))||new Set(m.keep).size!==m.keep.length)fail(400,'资源清单无效。');
  checkHeader(m.header);
  const receipt=()=>db.prepare('SELECT hash,rev FROM vl_receipts WHERE op=?').bind(m.op).first();
  const prior=await receipt();
  if(!prior){
    try{
      const header=JSON.stringify(m.header);
      if(metadataOnly){
        // The same SQLite statement snapshots ALL live media and invokes vl_publish.
        // No client-provided keep list or staged media participates in a cover edit.
        await db.prepare('INSERT INTO vl_proposals SELECT ?,?,?,json_group_array(id),? FROM vl_media WHERE live=1')
          .bind(m.op,m.base,header,digest).run();
      }else{
        await db.prepare('INSERT INTO vl_proposals VALUES(?,?,?,?,?)').bind(m.op,m.base,header,JSON.stringify(m.keep),digest).run();
      }
    }
    catch(e){const existing=await receipt();if(!existing){const message=String(e.cause?.message||e.message);if(/VL_CONFLICT|VL_BOOK/.test(message))fail(409,'另一台设备已更新或相册不匹配，请重新解锁核对。');if(/VL_INCOMPLETE/.test(message))fail(422,'图片暂存不完整，原馆藏保留。');throw e}}
  }
  const saved=prior||await receipt();
  if(saved?.hash!==digest)fail(409,'提交编号冲突。');
  return response({op:m.op,rev:saved.rev});
}
async function route(req,env) {
  const url=new URL(req.url),path=url.pathname;
  // Cloudflare routes only configured hostnames here. Cookies and writes are origin-bound.
  if(!env.DB||!validWebsitePassword(env.OWNER_PASSWORD))fail(503,'尚未配置本册独立的 D1 与主人网站口令。');
  if(req.method==='POST'&&req.headers.get('Origin')!==url.origin)fail(403,'请求来源与当前相册入口不一致。');
  const access=visitorAccess(env);
  if(req.method==='GET'&&path==='/login')return portal(access);
  if(req.method==='POST'&&path==='/session')return authenticate(req,env,url,await openDatabase(env),access);
  if(req.method==='POST'&&path==='/visitor'&&access==='button')return issueSession('reader',env,url,access);
  if(req.method==='POST'&&path==='/logout')return redirect('/login',cookieName+'=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0');
  const role=await session(req,env,url,access);
  if(!role){if(req.method==='GET'&&(path==='/'||path==='/index.html'))return portal(access);fail(401,'网站访问已锁定，请重新进入相册。')}
  if(req.method==='POST'&&role!=='owner')fail(403,'当前为访客，只能翻阅和备份。');
  const db=await openDatabase(env);
  if(req.method==='GET'){
    if(path==='/'||path==='/index.html')return showUI(db,'index',role);
    if(path==='/ui'){if(role!=='owner')fail(403,'仅主人可管理网页。');return uiManager(db)}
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
    if(path==='/ui/activate')return activateUI(req,db);
    if(path==='/api/catalog')return publish(req,db,true);
    if(path==='/ui/stage')return installUI(null,db);
    if(path==='/install')return installUI(req,db);
    if(path==='/api/commit')return publish(req,db);
    const m=/^\/api\/stage\/([a-f0-9]{32})\/([a-f0-9]{32})\/(\d{1,3})$/.exec(path);
    if(m)return stage(req,db,m[1],m[2],Number(m[3]),Number(url.searchParams.get('size')));
  }
  fail(404,'该资源不存在。');
}
export default {async fetch(req,env){try{return await route(req,env)}catch(e){return response({error:e instanceof ClientError?e.message:'Cloudflare 未完成本次操作，请核对数据库额度、绑定及网络后重试。'},'application/json; charset=utf-8',e.status||503)}}};
