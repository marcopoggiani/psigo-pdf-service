import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ocrPdfIfNeeded } from "./ocr.mjs";

test("old callers never activate OCR", async () => {
  const result = await ocrPdfIfNeeded(Buffer.from("%PDF-"), { text:"testo ufficiale", pages:1 });
  assert.equal(result.text, "testo ufficiale");
  assert.equal(result.ocr.status, "not_requested");
});
test("PDF with embedded text skips OCR", async () => {
  const text = "Avviso ufficiale per dirigente psicologo ".repeat(5);
  const result = await ocrPdfIfNeeded(Buffer.from("%PDF-"), { text, pages:1, mode:"auto" });
  assert.equal(result.ocr.status, "not_needed");
  assert.equal(result.text, text.trim());
});
test("too many scanned pages are never partially interpreted", async () => {
  const result = await ocrPdfIfNeeded(Buffer.from("%PDF-"), { text:"", pages:7, mode:"auto" });
  assert.equal(result.ocr.status, "limits_exceeded");
  assert.equal(result.text, "");
});
test("optional image-only PDF fixture is recognized in Italian", {skip: !process.env.PSIGO_OCR_TEST_PDF}, async () => {
  const source = await readFile(process.env.PSIGO_OCR_TEST_PDF);
  const result = await ocrPdfIfNeeded(source, {text:"",pages:1,mode:"auto"});
  assert.equal(result.ocr.status, "completed");
  assert.match(result.text, /psicologo/i);
  assert.match(result.text, /novembre\s+2026/i);
});


test("opt-in layout preserves original lines without changing legacy text or OCR status", async () => {
  const text = "Programma didattico\r\nModulo 1: Valutazione clinica\nModulo 2: Discussione di casi clinici\n";
  const old = await ocrPdfIfNeeded(Buffer.from("%PDF-"), {text,pages:1});
  const result = await ocrPdfIfNeeded(Buffer.from("%PDF-"), {text,pages:1,includeLayout:true});
  assert.equal(old.text, text.replace(/\s+/g," ").trim());
  assert.equal(old.structuredText,undefined);
  assert.equal(result.text,old.text);
  assert.equal(result.structuredText,text.trim());
  assert.equal(result.ocr.status,old.ocr.status);
});
test("embedded complete checkpoint preserves layout and all pagination metadata", async () => {
  const text=("La formazione clinica nei contesti della salute\nData: 20 dicembre 2026\nProgramma\nModulo 1: Valutazione clinica\n").repeat(15);
  for (const mode of ["auto","extended","smart","chunk"]) {
    const input={text,pages:2,mode,startPage:1,pageLimit:2};
    const old=await ocrPdfIfNeeded(Buffer.from("%PDF-"),input);
    const next=await ocrPdfIfNeeded(Buffer.from("%PDF-"),{...input,includeLayout:true});
    assert.equal(next.text,old.text);
    assert.deepEqual(next.ocr,old.ocr);
    assert.equal(next.structuredText,text.trim());
    assert.equal(old.structuredText,undefined);
  }
});
test("no invented layout for single-line, oversized, invalid or partial documents", async () => {
  const pdf=Buffer.from("%PDF-");
  assert.equal((await ocrPdfIfNeeded(pdf,{text:"Programma senza interruzioni",includeLayout:true})).structuredText,undefined);
  assert.equal((await ocrPdfIfNeeded(pdf,{text:"a\n".repeat(100000),includeLayout:true})).structuredText,undefined);
  assert.equal((await ocrPdfIfNeeded(pdf,{text:"titolo\nprogramma",pages:31,mode:"chunk",includeLayout:true})).structuredText,undefined);
  assert.equal((await ocrPdfIfNeeded(pdf,{text:"titolo\nprogramma",pages:1,mode:"chunk",startPage:2,includeLayout:true})).structuredText,undefined);
});
