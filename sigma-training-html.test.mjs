import {test} from "node:test";
import assert from "node:assert/strict";
import {resolveSigmaTraining,fetchSigmaTraining} from "./sigma-training-html.mjs";
const html=(code, label, body)=>'<html><div id="header-inner"><h1><img src="/websmart/enti/ente_'+code+'/immagini/LogoFOR.png"><span>'+label+'</span></h1></div>'+body+'</html>';
const selection=html("162","ATS PAVIA","");
const listing=html("162","ATS PAVIA",'<legend>Catalogo corsi</legend><input name="ww_fAPISCR" checked>');
const detail=html("162","ATS PAVIA",'<td class="label">Id corso:</td><td>202616200000090</td><legend>Info Edizione</legend>');
const response=(url,text,cookies=[],status=200)=>({ok:status===200,status,url,headers:{get(k){return k==="content-type"?"text/html; charset=ISO-8859-1":null},raw(){return {"set-cookie":cookies}}},arrayBuffer:async()=>Buffer.from(text)});
const providerCookies=["Regio1=3; Path=/","Azien1=162; Path=/","cookiesession1=PUBLIC_FIXTURE; Path=/","unrelated=secret; Path=/"];
const route=resolveSigmaTraining({provider:"ats_pavia"});
test("bounded public routes only; reject cross-provider reference, login, URL, edition and bad keys",()=>{
 assert.equal(route.url,"https://formazione.sigmapaghe.com/wfrm004.pgm?smurfid=");
 assert.match(resolveSigmaTraining({provider:"ats_pavia",courseId:"202616200000090",edition:"001"}).url,/idcors=202616200000090/);
 for(const body of [{provider:"foo"},{provider:"ats_pavia",url:"https://evil.invalid"},{provider:"ats_pavia",courseId:"202603000000097",edition:"001"},{provider:"ats_pavia",courseId:"202616200000090",edition:"000"},{provider:"ats_pavia",courseId:"202616200000090",edition:"1"},{provider:"ats_pavia",page:"1"},{provider:"__proto__"}])assert.throws(()=>resolveSigmaTraining(body));
});
test("isolated public selection and correct catalogue; cookies never returned",async()=>{
 const calls=[];const out=await fetchSigmaTraining(route,async(url,o)=>{calls.push([url,o]);return response(url,calls.length===1?selection:listing,calls.length===1?providerCookies:[])});
 assert.equal(out.ok,true);assert.equal(calls.length,2);
 assert.equal(calls[0][1].headers.Cookie,undefined);assert.equal(calls[1][1].redirect,"error");
 assert.match(calls[1][1].headers.Cookie,/Azien1=162/);assert.doesNotMatch(calls[1][1].headers.Cookie,/unrelated/);
 assert.equal(out.html,listing);assert.ok(!JSON.stringify(out).includes("PUBLIC_FIXTURE"));
});
test("reject failed response, wrong selection, wrong provider, absent open filter",async()=>{
 for(const r of [
  async(url)=>response(url,selection,providerCookies,503),
  async(url)=>response(url,selection,["Regio1=3","Azien1=30"]),
  async(url)=>response(url,listing.replace("ATS PAVIA","ASST PAVIA"),providerCookies),
  async(url)=>response(url,url===route.selectUrl?selection:listing.replace(" checked",""),providerCookies),
 ])await assert.rejects(()=>fetchSigmaTraining(route,r));
});
test("detail identity must agree with requested course; no arbitrary redirect",async()=>{
 const r=resolveSigmaTraining({provider:"ats_pavia",courseId:"202616200000090",edition:"001"});
 const out=await fetchSigmaTraining(r,async(url)=>response(url,url===r.selectUrl?selection:detail,providerCookies));
 assert.equal(out.courseId,r.courseId);
 await assert.rejects(()=>fetchSigmaTraining(r,async(url)=>response(url,url===r.selectUrl?selection:detail.replace("202616200000090","202616200000091"),providerCookies)),/course_identity/);
 await assert.rejects(()=>fetchSigmaTraining(r,async(url)=>response("https://evil.invalid/",selection,providerCookies)),/official_response/);
});
