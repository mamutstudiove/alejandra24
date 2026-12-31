import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';

const GIFTS = Object.freeze({
  sabanas:'Sábanas para cama queen',
  snoopy:'Llavero con bolsito mini de Snoopy',
  perfume:'Perfume cítrico o fresco',
  pinzas:'Pinzas para el cabello',
  accesorios:'Accesorios dorados',
  pijamas:'Pijamas',
  cartera:'Cartera',
  lienzo:'Lienzo y pinturas acrílicas',
  clue:'Juego de cartas Clue',
  matcha:'Matcha',
  protector:'Protector solar Farmatodo',
  espejo:'Espejo redondo',
  powerbank:'Power bank MagSafe',
  rawayana:'Camisa de Rawayana',
  vela:'Vela de Bath & Body Works Venezuela',
  fvf:'Camisa blanca de la FVF',
  hoodies:'Hoodies de dama',
});
const ids = Object.keys(GIFTS);
const prefix = 'cumple:alejandra:2027:regalo:';
const key = id => prefix + id;
const hash = value => createHash('sha256').update(value).digest('hex');
const equal = (a,b) => typeof a === 'string' && typeof b === 'string' && timingSafeEqual(Buffer.from(hash(a),'hex'), Buffer.from(hash(b),'hex'));
const canReserve = id => typeof id === 'string' && Object.hasOwn(GIFTS,id);
const validToken = token => typeof token === 'string' && /^[0-9a-f]{64}$/.test(token);

async function redis(command) {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) throw new Error('Database not configured');
  const response = await fetch(url.replace(/\/$/,''), {
    method:'POST',
    headers:{'Authorization':'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify(command),
    signal:AbortSignal.timeout(9000)
  });
  if (!response.ok) throw new Error('Database HTTP error');
  const data = await response.json();
  if ('error' in data) throw new Error('Database command error');
  return data.result;
}
function parseRecord(raw) {
  if (typeof raw !== 'string') return null;
  try { return JSON.parse(raw); } catch { return null; }
}
function respond(res,status,data) {
  res.statusCode=status;
  res.setHeader('Content-Type','application/json; charset=utf-8');
  res.setHeader('Cache-Control','no-store, max-age=0');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.end(JSON.stringify(data));
}
async function requestBody(req) {
  const contentType=req.headers['content-type'] || '';
  if (!contentType.toLowerCase().startsWith('application/json')) return null;
  if (req.body && typeof req.body==='object' && !Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body==='string' || Buffer.isBuffer(req.body)) {
    if (Buffer.byteLength(req.body)>4096) return null;
    try {return JSON.parse(req.body.toString());} catch {return null;}
  }
  let body='';
  for await(const chunk of req) {
    body += chunk;
    if (Buffer.byteLength(body)>4096) return null;
  }
  try{return JSON.parse(body);}catch{return null;}
}
const compareDelete = 'if redis.call("GET",KEYS[1]) == ARGV[1] then return redis.call("DEL",KEYS[1]) else return 0 end';
export default async function handler(req,res) {
  try {
    if(req.method==='GET') {
      const raw=await redis(['MGET',...ids.map(key)]);
      if(!Array.isArray(raw)) throw new Error('Unexpected reply');
      return respond(res,200,{reserved:ids.filter((id,i)=>raw[i]!==null)});
    }
    if(req.method!=='POST'){
      res.setHeader('Allow','GET, POST');
      return respond(res,405,{error:'Método no permitido.'});
    }
    const body=await requestBody(req);
    if(!body || typeof body!=='object') return respond(res,400,{error:'Solicitud inválida.'});
    const {action,id,token}=body;
    if(action==='admin-list'||action==='admin-release'){
      const configured = process.env.REGALOS_ADMIN_CLAVE;
      if(!configured || configured.length<20) return respond(res,503,{error:'El acceso privado aún no está configurado.'});
      const supplied = String(req.headers.authorization||'').replace(/^Bearer /,'');
      if(!equal(supplied,configured)) return respond(res,401,{error:'Clave incorrecta.'});
      if(action==='admin-list'){
        const raw=await redis(['MGET',...ids.map(key)]);
        return respond(res,200,{gifts:ids.map((id,i)=>{const r=parseRecord(raw[i]);return {id,title:GIFTS[id],reserved:raw[i]!==null,name:r?.name||'',at:r?.at||'',version:r?.version||''};})});
      }
      if(!canReserve(id)||typeof body.version!=='string')return respond(res,400,{error:'Regalo inválido.'});
      const existing=await redis(['GET',key(id)]);
      if(existing===null)return respond(res,200,{ok:true});
      if(parseRecord(existing)?.version!==body.version)return respond(res,409,{error:'Esta reserva cambió. Actualiza la lista.'});
      const removed=await redis(['EVAL',compareDelete,1,key(id),existing]);
      return removed===1 ? respond(res,200,{ok:true}) : respond(res,409,{error:'Esta reserva cambió. Actualiza la lista.'});
    }
    if(action==='mine'){
      const tokens=body.tokens && typeof body.tokens==='object' ? body.tokens : {};
      const candidateIds=ids.filter(id=>validToken(tokens[id]));
      if(!candidateIds.length)return respond(res,200,{mine:[]});
      const raw=await redis(['MGET',...candidateIds.map(key)]);
      return respond(res,200,{mine:candidateIds.filter((id,i)=>equal(parseRecord(raw[i])?.tokenHash,hash(tokens[id])))});
    }
    if(!canReserve(id)||!validToken(token))return respond(res,400,{error:'Datos inválidos. Vuelve a intentarlo.'});
    if(action==='reserve'){
      const name=typeof body.name==='string'?body.name.trim().replace(/\s+/g,' '):'';
      if(name.length<2||name.length>100||!/\p{L}/u.test(name))return respond(res,400,{error:'Escribe tu nombre y apellido.'});
      const record=JSON.stringify({name,tokenHash:hash(token),at:new Date().toISOString(),version:randomUUID()});
      // SET NX prevents two guests from reserving the same gift, even simultaneously.
      const result=await redis(['SET',key(id),record,'NX']);
      if(result==='OK')return respond(res,200,{ok:true,reserved:true});
      const r=parseRecord(await redis(['GET',key(id)]));
      if(r && equal(r.tokenHash,hash(token)))return respond(res,200,{ok:true,reserved:true});
      return respond(res,409,{error:'¡Te ganaron! Otra persona ya reservó este regalo.'});
    }
    if(action==='release'){
      const existing=await redis(['GET',key(id)]);
      if(existing===null)return respond(res,200,{ok:true,reserved:false});
      if(!equal(parseRecord(existing)?.tokenHash,hash(token)))return respond(res,403,{error:'No puedes liberar la reserva de otra persona.'});
      const removed=await redis(['EVAL',compareDelete,1,key(id),existing]);
      return removed===1 ? respond(res,200,{ok:true,reserved:false}) : respond(res,409,{error:'La reserva cambió. Actualiza la lista.'});
    }
    return respond(res,400,{error:'Acción inválida.'});
  }catch{
    // Do not log credentials, names, tokens or response bodies.
    return respond(res,503,{error:'No pudimos conectar con la lista de regalos. Intenta de nuevo en un momento.'});
  }
}
