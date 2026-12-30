import test from "node:test";
import assert from "node:assert/strict";
import {resolveLazioExtractor,fetchLazioExtractor,RIETI_ROOT,ROMA6_ROOT} from "./lazio-extractor-html.mjs";
test("fixed official routes reject arbitrary URL and malformed inputs",()=>{
 assert.equal(resolveLazioExtractor({source:"rieti_seleco"}).url,RIETI_ROOT);
 assert.equal(resolveLazioExtractor({source:"rieti_seleco",profileId:"337"}).url,RIETI_ROOT+"azione.php?name=selezioni&cid=337");
 assert.equal(resolveLazioExtractor({source:"roma6_training",year:"2026"}).landingUrl,ROMA6_ROOT);
 for(const b of [{source:"rieti_seleco",url:"https://evil.invalid"},{source:"rieti_seleco",profileId:"337&url=evil"},{source:"roma6_training",year:"2026/../../"},{source:"roma6_training",year:"2026",url:"evil"},{}])assert.throws(()=>resolveLazioExtractor(b));
});
const mock=(url,body)=>({ok:true,status:200,url,headers:new Headers({"content-type":"text/html"}),text:async()=>body});
test("Roma 6 reads canonical and plan in one bounded request, preserves verified scope",async()=>{
 const route=resolveLazioExtractor({source:"roma6_training",year:"2026"}),calls=[];
 const r=await fetchLazioExtractor(route,async(url,opts)=>{calls.push(url);assert.equal(opts.redirect,"error");assert.equal(opts.size,800000);return mock(url,url===ROMA6_ROOT?"<html>UOC Formazione e Comunicazione</html>":"<html><table id='mytablet'></table></html>")});
 assert.equal(r.planUrl,route.planUrl);assert.deepEqual(calls,[route.landingUrl,route.planUrl]);assert.equal(r.ok,true);
});
test("rejects incorrect source, redirect, oversize and upstream error",async()=>{
 const route=resolveLazioExtractor({source:"rieti_seleco"});
 await assert.rejects(fetchLazioExtractor(route,async u=>mock(u,"<html>not a catalogue</html>")),/source_identity/);
 await assert.rejects(fetchLazioExtractor(route,async()=>mock("https://evil.invalid","<html><!-- Elenco profili attivi--></html>")));
 await assert.rejects(fetchLazioExtractor(route,async u=>mock(u,"<html><!-- Elenco profili attivi-->"+ "x".repeat(800000)+"</html>")),/unexpected_html/);
 await assert.rejects(fetchLazioExtractor(route,async u=>({...mock(u,""),ok:false,status:503})),/official_response_503/);
});

test("San Camillo and Latina expose only fixed public routes",()=>{
 assert.equal(resolveLazioExtractor({source:"san_camillo_concorsi"}).url,"https://www.scamilloforlanini.rm.it/concorsi");
 assert.equal(resolveLazioExtractor({source:"san_camillo_comparative"}).kind,"san_camillo_listing");
 const r=resolveLazioExtractor({source:"asl_latina_feed",page:7});
 assert.equal(r.url,"https://www.ausl.latina.it/concorsi/289-2026?format=feed&type=rss&limitstart=70");
 for(const body of [{source:"san_camillo_concorsi",url:"https://evil.invalid"},{source:"asl_latina_feed",page:8},{source:"asl_latina_feed",page:-1},{source:"asl_latina_feed",page:"0"},{source:"asl_latina_feed",page:0,url:"https://evil.invalid"}])assert.throws(()=>resolveLazioExtractor(body));
});
test("fixed public source markers and media types are checked",async()=>{
 const route=resolveLazioExtractor({source:"san_camillo_concorsi"});
 const ok=await fetchLazioExtractor(route,async u=>mock(u,"<html><div data-folder-id='1' class='lfr-description-column'></div></html>"));
 assert.equal(ok.url,route.url);
 await assert.rejects(fetchLazioExtractor(route,async u=>mock(u,"<html>login</html>")),/source_identity/);
 const rss=resolveLazioExtractor({source:"asl_latina_feed",page:0});
 const response=u=>({ok:true,status:200,url:u,headers:new Headers({"content-type":"application/rss+xml"}),text:async()=>"<rss><channel><title>Concorsi</title></channel></rss>"});
 const feed=await fetchLazioExtractor(rss,async u=>response(u));
 assert.match(feed.content,/<rss>/);
 await assert.rejects(fetchLazioExtractor(rss,async u=>({...response(u),text:async()=>"<html>login</html>"})),/source_identity/);
});
