// Real HTTP/PDF/OCR regression, entirely on localhost with synthetic data.
// No production credentials, no external downloads, no catalog writes.
import test from "node:test";
import assert from "node:assert/strict";
import {spawn,execFileSync} from "node:child_process";
import {once} from "node:events";
import {createServer} from "node:net";
import {randomBytes} from "node:crypto";
import {mkdtemp,readFile,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {deflateSync} from "node:zlib";

function pdf(objects) {
 const chunks=[Buffer.from("%PDF-1.4\n% synthetic regression fixture\n")];
 const offsets=[0];let length=chunks[0].length;
 for(let i=0;i<objects.length;i++){
  const body=Buffer.concat([Buffer.from((i+1)+" 0 obj\n"),Buffer.from(objects[i]),Buffer.from("\nendobj\n")]);
  offsets.push(length);chunks.push(body);length+=body.length;
 }
 chunks.push(Buffer.from("xref\n0 "+offsets.length+"\n0000000000 65535 f \n"+offsets.slice(1).map(n=>String(n).padStart(10,"0")+" 00000 n \n").join("")+"trailer\n<< /Size "+offsets.length+" /Root 1 0 R >>\nstartxref\n"+length+"\n%%EOF\n"));
 return Buffer.concat(chunks);
}
function stream(dictionary,data){
 const b=Buffer.from(data);
 return Buffer.concat([Buffer.from("<< "+dictionary+" /Length "+b.length+" >>\nstream\n"),b,Buffer.from("\nendstream")]);
}
const catalog="<< /Type /Catalog /Pages 2 0 R >>";
const pages="<< /Type /Pages /Kids [3 0 R] /Count 1 >>";
const lines=["PSIGO TEST DI FORMAZIONE","Programma didattico","Modulo 1: Valutazione clinica","Modulo 2: Discussione di casi clinici","Docenti e contenuti formativi","Attestato di partecipazione"];
function textPdf(){
 const content="BT /F1 23 Tf 34 TL 45 770 Td "+lines.map((l,i)=>(i?"T* ":"")+"("+l+") Tj").join("\n")+" ET";
 return pdf([catalog,pages,"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",stream("",content)]);
}
async function scannedPdf(dir,native){
 const path=join(dir,"text.pdf"),out=join(dir,"scan");
 await writeFile(path,native);
 execFileSync("pdftoppm",["-singlefile","-r","150","-gray",path,out],{timeout:10000});
 const bitmap=await readFile(out+".pgm");
 const header=bitmap.subarray(0,100).toString("ascii").match(/^P5\s+(\d+)\s+(\d+)\s+255\r?\n/);
 assert.ok(header,"Expected binary PGM from Poppler");
 const w=Number(header[1]),h=Number(header[2]),pixels=bitmap.subarray(header[0].length);
 assert.equal(pixels.length,w*h);
 return pdf([catalog,pages,"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>",
 stream("/Type /XObject /Subtype /Image /Width "+w+" /Height "+h+" /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode",deflateSync(pixels)),stream("","q 595 0 0 842 0 0 cm /Im1 Do Q")]);
}
async function freePort(){
 const s=createServer();s.listen(0,"127.0.0.1");await once(s,"listening");
 const port=s.address().port;await new Promise((resolve,reject)=>s.close(e=>e?reject(e):resolve()));return port;
}
const normalize=s=>s.replace(/\s+/g," ").trim();
test("real /parse HTTP: native PDF and image-only PDF preserve layout without legacy regressions", {timeout:110000}, async t=>{
 const secret=randomBytes(24).toString("hex"),port=await freePort(),base="http://127.0.0.1:"+port;
 const child=spawn(process.execPath,["server.js"],{env:{...process.env,PORT:String(port),PDF_SERVICE_SECRET:secret},stdio:["ignore","pipe","pipe"]});
 let startup="";
 child.stdout.on("data",b=>{startup=(startup+b.toString()).slice(-2000)});
 child.stderr.on("data",b=>{startup=(startup+b.toString()).slice(-2000)});
 const dir=await mkdtemp(join(tmpdir(),"psigo-layout-test-"));
 t.after(async()=>{if(child.exitCode===null){child.kill();await once(child,"exit");}await rm(dir,{recursive:true,force:true})});
 let ready=false;
 for(let i=0;i<80;i++){try{ready=(await fetch(base+"/",{signal:AbortSignal.timeout(500)})).ok}catch{}if(ready)break;await new Promise(r=>setTimeout(r,100))}
 assert.ok(ready,"Service did not start: "+startup);
 async function parse(body,key=secret){
  const res=await fetch(base+"/parse",{method:"POST",headers:{"Content-Type":"application/json","x-psigo-secret":key},body:JSON.stringify(body),signal:AbortSignal.timeout(65000)});
  return {status:res.status,...await res.json()};
 }
 const native=textPdf(),body={pdf_base64:native.toString("base64")};
 assert.equal((await parse(body,"wrong")).status,401);
 assert.equal((await parse({...body,includeLayout:"true"})).status,400);
 const legacy=await parse(body),structured=await parse({...body,includeLayout:true});
 assert.equal(legacy.status,200);assert.equal(structured.status,200);
 assert.equal(legacy.structuredText,undefined);assert.equal(legacy.text,structured.text);
 assert.equal(normalize(structured.structuredText),structured.text);
 assert.match(structured.structuredText,/Modulo 1:[^\r\n]*\r?\n\s*Modulo 2:/i);
 const embedded=await parse({...body,ocr:"chunk",startPage:1,pageLimit:1,includeLayout:true});
 assert.equal(embedded.ocr.status,"embedded_complete");assert.equal(embedded.ocr.complete,true);
 assert.equal(embedded.ocr.endPage,1);assert.match(embedded.pdfSha256,/^[a-f0-9]{64}$/);
 assert.equal(normalize(embedded.structuredText),embedded.text);
 let binaries=true;
 try{execFileSync("pdftoppm",["-v"],{stdio:"pipe"});const languages=execFileSync("tesseract",["--list-langs"],{encoding:"utf8"});binaries=/^ita$/m.test(languages)&&/^eng$/m.test(languages)}catch{binaries=false}
 if(!binaries){assert.notEqual(process.env.PSIGO_REQUIRE_LAYOUT_OCR,"1","CI requires Italian/English OCR binaries");t.diagnostic("Raster OCR not run: binaries unavailable");return;}
 const image=await scannedPdf(dir,native),scan={pdf_base64:image.toString("base64")};
 const noOcr=await parse(scan);assert.equal(noOcr.status,200);assert.equal(noOcr.text,"");
 const recognized=await parse({...scan,ocr:"chunk",startPage:1,pageLimit:1,quality:"high",includeLayout:true});
 assert.equal(recognized.status,200);assert.equal(recognized.ocr.status,"chunk_completed");
 assert.equal(recognized.ocr.complete,true);assert.equal(recognized.ocr.pagesProcessed,1);
 assert.equal(normalize(recognized.structuredText),recognized.text);
 assert.match(recognized.structuredText,/Modulo 1:[^\r\n]*\r?\n\s*Modulo 2:/i);
 t.diagnostic("Real pdf-parse native PDF and real Poppler/Tesseract raster PDF succeeded");
});
