// Real HTTP/PDF/OCR regression, entirely on localhost with synthetic data.
// No production credentials, no external downloads, no catalog writes.
import test from "node:test";
import assert from "node:assert/strict";
import {spawn,execFileSync} from "node:child_process";
import {once} from "node:events";
import {createServer} from "node:net";
import {randomBytes} from "node:crypto";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import pdfParse from "pdf-parse";

async function fixtures(dir){
 try {execFileSync("/usr/bin/python3",["-c","from reportlab.pdfgen import canvas\nfrom reportlab.lib.pagesizes import A4\nfrom PIL import Image, ImageDraw, ImageFont\nfrom pathlib import Path\nimport sys\ndir=Path(sys.argv[1])\nlines=[\"PSIGO TEST DI FORMAZIONE\",\"Programma didattico\",\"Modulo 1: Valutazione clinica\",\"Modulo 2: Discussione di casi clinici\",\"Docenti e contenuti formativi\",\"Attestato di partecipazione\"]\nc=canvas.Canvas(str(dir/\"native.pdf\"),pagesize=A4)\nc.setFont(\"Helvetica\",23)\nfor i,line in enumerate(lines):\n    c.drawString(45,770-i*34,line)\nc.save()\nim=Image.new(\"L\",(1190,1684),255)\nd=ImageDraw.Draw(im)\nfont=ImageFont.truetype(\"/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf\",46)\nfor i,line in enumerate(lines):\n    d.text((90,125+i*68),line,fill=0,font=font)\nc=canvas.Canvas(str(dir/\"scan.pdf\"),pagesize=A4)\nc.drawInlineImage(im.convert(\"RGB\"),0,0,width=A4[0],height=A4[1])\nc.save()\n",dir],{timeout:10000,stdio:"pipe"});}
 catch(e){if(process.env.PSIGO_REQUIRE_LAYOUT_OCR==="1")throw e;return null;}
 return {native:await readFile(join(dir,"native.pdf")),image:await readFile(join(dir,"scan.pdf"))};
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
 const generated=await fixtures(dir);
 if(!generated){t.skip("Local fixture generator unavailable");return;}
 const {native,image}=generated;
 // Independently check the document using a dedicated byte array, then
 // exercise the real HTTP/base64 path with a small PDF (pooled Buffer).
 assert.ok(native.length<4096,"Native fixture must exercise the small-buffer path");
 const direct=await pdfParse(Uint8Array.from(native));
 assert.equal(direct.numpages,1);
 assert.match(direct.text,/Modulo 1/);
 const body={pdf_base64:native.toString("base64")};
 assert.equal((await parse(body,"wrong")).status,401);
 assert.equal((await parse({...body,includeLayout:"true"})).status,400);
 const legacy=await parse(body),structured=await parse({...body,includeLayout:true});
 assert.equal(legacy.status,200,"Legacy parse failed: "+JSON.stringify(legacy)+" "+startup);assert.equal(structured.status,200,"Layout parse failed: "+JSON.stringify(structured)+" "+startup);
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
 const scan={pdf_base64:image.toString("base64")};
 const noOcr=await parse(scan);assert.equal(noOcr.status,200);assert.equal(noOcr.text,"");
 const recognized=await parse({...scan,ocr:"chunk",startPage:1,pageLimit:1,quality:"high",includeLayout:true});
 assert.equal(recognized.status,200);assert.equal(recognized.ocr.status,"chunk_completed");
 assert.equal(recognized.ocr.complete,true);assert.equal(recognized.ocr.pagesProcessed,1);
 assert.equal(normalize(recognized.structuredText),recognized.text);
 assert.match(recognized.structuredText,/Modulo 1:[^\r\n]*\r?\n\s*Modulo 2:/i);
 t.diagnostic("Real pdf-parse native PDF and real Poppler/Tesseract raster PDF succeeded");
});
