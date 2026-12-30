// Bounded, fixed official HTML routes only. Never accepts arbitrary URLs.
const MAX=800000;
export const RIETI_ROOT="https://concorsi.asl.rieti.it/";
export const ROMA6_ROOT="https://www.aslroma6.it/uoc-formazione-e-comunicazione";
const ROMA6_PLAN="https://www.aslroma6.it/formazione-e-comunicazione/formazione-ecm-e-non-ecm/piano-formativo-";
export function resolveLazioExtractor(body){
 if(!body||typeof body!=="object"||Array.isArray(body))throw Error("bad_request");
 const keys=Object.keys(body);
 if(body.source==="rieti_seleco"&&keys.every(k=>["source","profileId"].includes(k))){
  if(!Object.hasOwn(body,"profileId"))return {source:body.source,url:RIETI_ROOT,kind:"rieti_listing"};
  if(typeof body.profileId!=="string"||! /^[1-9]\d{0,8}$/.test(body.profileId))throw Error("bad_profile");
  return {source:body.source,url:RIETI_ROOT+"azione.php?name=selezioni&cid="+body.profileId,kind:"rieti_detail"};
 }
 const fixed={
  san_camillo_concorsi:"https://www.scamilloforlanini.rm.it/concorsi",
  san_camillo_comparative:"https://www.scamilloforlanini.rm.it/avvisi-procedure-comparative-e-sponsorizzazioni"
 };
 if(Object.hasOwn(fixed,body.source)&&keys.length===1)
  return {source:body.source,url:fixed[body.source],kind:"san_camillo_listing"};
 if(body.source==="asl_latina_feed"&&keys.every(k=>["source","page"].includes(k))&&
    Number.isInteger(body.page)&&body.page>=0&&body.page<8)
  return {source:body.source,page:body.page,url:"https://www.ausl.latina.it/concorsi/289-2026?format=feed&type=rss"+(body.page?"&limitstart="+(body.page*10):""),kind:"latina_rss"};
 if(body.source==="roma6_training"&&keys.length===2&&typeof body.year==="string"&&/^20\d{2}$/.test(body.year))
  return {source:body.source,year:body.year,landingUrl:ROMA6_ROOT,planUrl:ROMA6_PLAN+body.year};
 throw Error("unsupported_source");
}
async function read(url,kind,fetchImpl){
 const c=new AbortController(),timer=setTimeout(()=>c.abort(),18000);
 try{
  const r=await fetchImpl(url,{method:"GET",redirect:"error",signal:c.signal,size:MAX,headers:{
   Accept:kind==="latina_rss"?"application/rss+xml, application/xml, text/xml":"text/html,application/xhtml+xml;q=0.9","Accept-Language":"it-IT,it;q=0.9","User-Agent":"Mozilla/5.0 (compatible; PsiGo/1.0; +https://psigo.it)"
  }});
  if(!r.ok||r.url!==url)throw Error("official_response_"+r.status);
  const contentType=r.headers.get("content-type")||"";
  const typeOk=kind==="latina_rss"?/application\/(?:rss\+xml|xml)|text\/xml/i.test(contentType):/text\/html|application\/xhtml\+xml/i.test(contentType);
  if(!typeOk||Number(r.headers.get("content-length")||0)>MAX)throw Error("official_content_type_or_size");
  const html=await r.text();
  if(Buffer.byteLength(html,"utf8")>MAX)throw Error("unexpected_html");
  if(kind==="latina_rss"){
   if(!/<rss\b/i.test(html)||!/concors/i.test(html))throw Error("source_identity_unverified");
   return html;
  }
  if(!/<html\b/i.test(html))throw Error("unexpected_html");
  if(kind==="san_camillo_listing"){
   if(!/data-folder-id=/i.test(html)||!/lfr-description-column/i.test(html))throw Error("source_identity_unverified");
   return html;
  }
  const marker=kind==="rieti_listing"?/<!-- Elenco profili attivi-->/i:kind==="rieti_detail"?/<title>[^<]*Selezioni e\s+Concorsi[^<]*Rieti/i:kind==="roma6_landing"?/UOC Formazione e Comunicazione/i:/id=["']mytablet["']/i;
  if(!marker.test(html))throw Error("source_identity_unverified");
  return html;
 }finally{clearTimeout(timer);}
}
export async function fetchLazioExtractor(route,fetchImpl){
 if(route.source==="san_camillo_concorsi"||route.source==="san_camillo_comparative")
  return {ok:true,source:route.source,url:route.url,html:await read(route.url,route.kind,fetchImpl)};
 if(route.source==="asl_latina_feed")
  return {ok:true,source:route.source,page:route.page,url:route.url,content:await read(route.url,route.kind,fetchImpl)};
 if(route.source==="rieti_seleco")return {ok:true,source:route.source,url:route.url,html:await read(route.url,route.kind,fetchImpl)};
 if(route.source==="roma6_training"){
  const [landingHtml,planHtml]=await Promise.all([read(route.landingUrl,"roma6_landing",fetchImpl),read(route.planUrl,"roma6_plan",fetchImpl)]);
  return {ok:true,source:route.source,year:route.year,landingUrl:route.landingUrl,planUrl:route.planUrl,landingHtml,planHtml};
 }
 throw Error("unsupported_source");
}
