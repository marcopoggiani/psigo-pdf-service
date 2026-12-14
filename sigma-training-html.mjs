// Fixed public Sigma Formazione acquisition. Never logs or returns cookies.
// No login, no enrollment submission, no arbitrary URLs or client cookies.
const ROOT="https://formazione.sigmapaghe.com/";
const BYTES=450000;
const LIMIT_MS=12500;
const PROVIDERS=Object.freeze({
 ats_brescia:{code:"30",label:"ATS BRESCIA"},
 ats_pavia:{code:"162",label:"ATS PAVIA"},
 asst_brianza:{code:"155",label:"ASST BRIANZA"}
});
const SAFE_COOKIES=new Set(["Regio1","Azien1","Lingua","cookiesession1","WFRM004_state"]);
const clean=s=>String(s||"").replace(/<!--[\s\S]*?-->/g,"");
export function resolveSigmaTraining(body){
 if(!body||typeof body!=="object"||Array.isArray(body)||!Object.hasOwn(PROVIDERS,body.provider))throw Error("bad_provider");
 const keys=Object.keys(body);
 const p=PROVIDERS[body.provider];
 const selectUrl=ROOT+"wfrm001.pgm?task=setCook&Azien1="+p.code+"&Regio1=3";
 if(keys.length===1)return {kind:"catalogue",provider:body.provider,...p,selectUrl,url:ROOT+"wfrm004.pgm?smurfid="};
 if(keys.length!==3||!keys.every(k=>["provider","courseId","edition"].includes(k))||
   typeof body.courseId!=="string"||!new RegExp("^20[0-9]{2}"+p.code.padStart(3,"0")+"[0-9]{8}$").test(body.courseId)||
   typeof body.edition!=="string"||!/^(?!000)[0-9]{3}$/.test(body.edition))throw Error("bad_course_identity");
 const url=ROOT+"WFRM004.pgm?TASK=disp&idcors="+body.courseId+"&seqedi="+body.edition+"&codfis=&smurfid=";
 return {kind:"detail",provider:body.provider,...p,selectUrl,url,courseId:body.courseId,edition:body.edition};
}
function absorb(headers,jar){
 const values=headers.raw?.()["set-cookie"]||headers.getSetCookie?.()||[];
 for(const value of values){
  const pair=String(value).split(";")[0];const match=pair.match(/^([A-Za-z0-9_]+)=([\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]{0,800})$/);
  if(match&&SAFE_COOKIES.has(match[1])){if(match[2])jar.set(match[1],match[2]);else jar.delete(match[1]);}
 }
}
function providerMatches(html,route){
 const header=clean(html).match(/<div\s+id=["']header-inner["'][^>]*>[\s\S]*?<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
 if(!header||!new RegExp('/websmart/enti/ente_'+route.code+'/immagini/LogoFOR\\.png','i').test(header))return false;
 const label=header.replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim().toUpperCase();
 return label===route.label;
}
async function read(url,jar,fetchImpl){
 const ctl=new AbortController();const timeout=setTimeout(()=>ctl.abort(),LIMIT_MS);
 try{
  const cookies=[...jar].map(([key,v])=>key+"="+v).join("; ");
  const headers={Accept:"text/html,application/xhtml+xml;q=0.9","Accept-Language":"it-IT,it;q=0.9","User-Agent":"Mozilla/5.0 (compatible; PsiGo/1.0; +https://psigo.it)"};
  if(cookies)headers.Cookie=cookies;
  const r=await fetchImpl(url,{method:"GET",redirect:"error",signal:ctl.signal,size:BYTES,headers});
  if(!r.ok||r.url!==url)throw Error("official_response_"+r.status);
  if(!/text\/html|application\/xhtml\+xml/i.test(r.headers.get("content-type")||"")||Number(r.headers.get("content-length")||0)>BYTES)throw Error("official_content_type_or_size");
  const buffer=await r.arrayBuffer();
  if(buffer.byteLength>BYTES)throw Error("official_body_too_large");
  const charset=/charset\s*=\s*(?:iso-8859-1|windows-1252)/i.test(r.headers.get("content-type")||"")?"windows-1252":"utf-8";
  const html=new TextDecoder(charset).decode(buffer);
  if(!/<html\b/i.test(html)||Buffer.byteLength(html,"utf8")>BYTES*2)throw Error("unexpected_html");
  absorb(r.headers,jar);
  return html;
 }finally{clearTimeout(timeout);}
}
export async function fetchSigmaTraining(route,fetchImpl){
 // A new server-side anonymous provider selection for each request.
 const jar=new Map();
 const home=await read(route.selectUrl,jar,fetchImpl);
 if(!providerMatches(home,route)||jar.get("Regio1")!=="3"||jar.get("Azien1")!==route.code)throw Error("provider_selection_unverified");
 const html=await read(route.url,jar,fetchImpl);
 if(!providerMatches(html,route))throw Error("catalogue_provider_unverified");
 const markup=clean(html);
 if(route.kind==="catalogue"){
  if(!/<legend>\s*Catalogo corsi\s*<\/legend>/i.test(markup)||!/<input\b(?=[^>]*\bname=["']ww_fAPISCR["'])(?=[^>]*\bchecked\b)[^>]*>/i.test(markup))throw Error("catalogue_filter_unverified");
 }else{
  const ids=[...markup.matchAll(/<td\b[^>]*>\s*Id corso:\s*<\/td>\s*<td\b[^>]*>\s*(\d+)\s*<\/td>/gi)].map(m=>m[1]);
  if(ids.length!==1||ids[0]!==route.courseId||!/<legend>\s*Info Edizione\s*<\/legend>/i.test(markup))throw Error("course_identity_unverified");
 }
 return {ok:true,provider:route.provider,kind:route.kind,url:route.url,html,...(route.kind==="detail"?{courseId:route.courseId,edition:route.edition}:{})};
}
