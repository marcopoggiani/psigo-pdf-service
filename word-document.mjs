import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {fetchPublicPdf,publicPdfUrl} from "./safe-pdf-fetch.mjs";

export const MAX_WORD_BYTES=6*1024*1024;
const OLE=Buffer.from("d0cf11e0a1b11ae1","hex");
const ZIP=Buffer.from("504b0304","hex");
const run=promisify(execFile);
const script=fileURLToPath(new URL("./document-text.py",import.meta.url));
export function detectWordFormat(buffer){
  if(!Buffer.isBuffer(buffer)||buffer.length<8||buffer.length>MAX_WORD_BYTES)return null;
  if(buffer.subarray(0,8).equals(OLE))return "doc";
  if(buffer.subarray(0,4).equals(ZIP))return "docx";
  return null;
}
export function normalizeWordInput(body){
  if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).some(k=>!["url","document_base64"].includes(k)))throw Error("invalid_document_request");
  const url=Object.hasOwn(body,"url"),inline=Object.hasOwn(body,"document_base64");
  if(url===inline)throw Error("invalid_document_request");
  if(url){
    if(typeof body.url!=="string"||body.url.length>2048)throw Error("invalid_document_url");
    let parsed;
    try{parsed=publicPdfUrl(body.url);}catch{throw Error("invalid_document_url");}
    if(parsed.protocol!=="https:")throw Error("invalid_document_url");
    return {url:parsed.href};
  }
  const value=body.document_base64;
  if(typeof value!=="string"||value.length<12||value.length>Math.ceil(MAX_WORD_BYTES/3)*4||value.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(value))throw Error("invalid_inline_document");
  const buffer=Buffer.from(value,"base64");
  if(buffer.length>MAX_WORD_BYTES||buffer.toString("base64")!==value||!detectWordFormat(buffer))throw Error("invalid_inline_document");
  return {buffer};
}
export async function extractWordText(buffer){
  const format=detectWordFormat(buffer);
  if(!format)throw Error("unsupported_document_format");
  const directory=await mkdtemp(join(tmpdir(),"psigo-word-"));
  try{
    const path=join(directory,"source."+format);
    await writeFile(path,buffer,{flag:"wx",mode:0o600});
    let stdout;
    try{
      ({stdout}=await run("python3",["-I","-B",script,format,path],{
        cwd:directory,env:{PATH:process.env.PATH||"/usr/bin:/bin",LANG:"C.UTF-8",LC_ALL:"C.UTF-8",HOME:directory},
        timeout:13000,killSignal:"SIGKILL",maxBuffer:1024*1024,encoding:"utf8"
      }));
    }catch{throw Error("word_extraction_failed");}
    const text=stdout.trim();
    if(!text||text.length>300000)throw Error("word_extraction_failed");
    return {format,text,sha256:createHash("sha256").update(buffer).digest("hex")};
  }finally{await rm(directory,{recursive:true,force:true});}
}

export async function parseWordRequest(body,{fetchImpl,extract=extractWordText,fetcher=fetchPublicPdf}={}){
  const input=normalizeWordInput(body);
  let buffer=input.buffer,fetchMode="trusted_inline_base64",contentType=null,finalUrl=null;
  if(input.url){
    const fetched=await fetcher(input.url,{"User-Agent":"PsiGo/1.0 (+https://psigo.it)","Accept":"application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/octet-stream;q=0.8"},{fetchImpl,timeoutMs:15000,maxBytes:MAX_WORD_BYTES,maxRedirects:2});
    if(!fetched.ok)throw Error("document_fetch_failed");
    ({buffer,contentType,finalUrl}=fetched);
    fetchMode="public_dns_pinned";
  }
  const extracted=await extract(buffer);
  return {ok:true,text:extracted.text,pages:null,info:{format:extracted.format,scope:extracted.format==="docx"?"main_document_body":"legacy_text",ocr:false,page_count_verified:false},sha256:extracted.sha256,fetch:{mode:fetchMode,contentType,finalUrl}};
}
