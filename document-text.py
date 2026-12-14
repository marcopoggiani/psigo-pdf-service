"""Bounded text-only Word conversion. Never run Office, macros, or external relationships."""
import os
import resource
import subprocess
import sys
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

MAX_INPUT = 6 * 1024 * 1024
MAX_XML = 4 * 1024 * 1024
MAX_EXPANDED = 24 * 1024 * 1024
MAX_TEXT = 300_000
WORD = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
CT = "{http://schemas.openxmlformats.org/package/2006/content-types}"
DOC_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"

def read_xml(archive, name):
    info = archive.getinfo(name)
    if info.file_size > MAX_XML:
        raise ValueError("xml limit")
    with archive.open(info) as src:
        data = src.read(MAX_XML + 1)
    if len(data) > MAX_XML:
        raise ValueError("xml limit")
    data = data.decode("utf-8-sig", errors="strict")
    if "<!DOCTYPE" in data.upper() or "<!ENTITY" in data.upper():
        raise ValueError("xml declaration prohibited")
    return ET.fromstring(data)

def paragraph(node):
    # Exclude deleted text, field instructions, hidden runs and revisions.
    parts = []
    def walk(el):
        if el.tag in (WORD+"del", WORD+"moveFrom", WORD+"instrText"):
            return
        if el.tag == WORD+"r":
            props = el.find(WORD+"rPr")
            if props is not None and (props.find(WORD+"vanish") is not None or props.find(WORD+"webHidden") is not None):
                return
        if el.tag == WORD+"t":
            parts.append(el.text or "")
        elif el.tag == WORD+"tab":
            parts.append("\t")
        elif el.tag in (WORD+"br", WORD+"cr"):
            parts.append("\n")
        else:
            for child in el:
                walk(child)
    walk(node)
    return "".join(parts).strip()

def blocks(node):
    for el in node:
        if el.tag == WORD+"p":
            yield paragraph(el)
        elif el.tag == WORD+"tbl":
            for row in el.findall(WORD+"tr"):
                yield "\t".join(" / ".join(x for x in blocks(cell) if x) for cell in row.findall(WORD+"tc"))
        elif el.tag in (WORD+"sdt", WORD+"sdtContent", WORD+"customXml", WORD+"ins"):
            yield from blocks(el)

def docx(path):
    with zipfile.ZipFile(path, "r") as archive:
        entries = archive.infolist()
        names = [i.filename for i in entries]
        if len(entries) > 512 or len(set(names)) != len(names) or sum(i.file_size for i in entries) > MAX_EXPANDED:
            raise ValueError("archive limit")
        if any(i.flag_bits & 1 or i.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED) or
               i.filename.startswith(("/", "\\")) or ".." in i.filename.replace("\\","/").split("/") or
               "vbaproject" in i.filename.lower() for i in entries):
            raise ValueError("unsupported archive")
        content_types = read_xml(archive, "[Content_Types].xml")
        if content_types.tag != CT+"Types" or not any(
            x.get("PartName") == "/word/document.xml" and x.get("ContentType") == DOC_TYPE
            for x in content_types.findall(CT+"Override")
        ):
            raise ValueError("not a Word document")
        root = read_xml(archive, "word/document.xml")
        if root.tag != WORD+"document":
            raise ValueError("invalid document")
        body = root.find(WORD+"body")
        if body is None:
            raise ValueError("missing body")
        # No relationship traversal, embedded object expansion, image OCR, or external access.
        text = "\n".join(s for s in blocks(body) if s)
        if len(text) > MAX_TEXT:
            raise ValueError("text limit")
        return text

def doc(path):
    # Fixed text-only executables; fall back only on antiword's specific
    # documented small-stream limitation, not on arbitrary malformed files.
    env={"PATH":"/usr/bin:/bin","LANG":"C.UTF-8","LC_ALL":"C.UTF-8","HOME":str(path.parent),"ANTIWORDHOME":"/usr/share/antiword"}
    def convert(command, stem):
        output=path.parent / (stem+".txt")
        errors=path.parent / (stem+".err")
        with output.open("xb") as out, errors.open("xb") as err:
            result=subprocess.run(command,stdin=subprocess.DEVNULL,stdout=out,stderr=err,
                                  timeout=6,env=env,cwd=path.parent,check=False)
        return result.returncode,output.read_bytes(),errors.read_bytes()[:4096]
    code,raw,err=convert(["/usr/bin/antiword","-t","-w","0","-m","UTF-8.txt",str(path)],"legacy-output")
    if code != 0:
        if b"text stream of this file is too small to handle" not in err:
            raise ValueError("legacy conversion failed")
        code,raw,_=convert(["/usr/bin/catdoc","-a","-w","-d","utf-8",str(path)],"legacy-short-output")
        if code != 0:
            raise ValueError("legacy conversion failed")
    text=raw.decode("utf-8",errors="strict").replace("\\x1c","\\t").replace("\\x1e","\\n").replace("\\x0c","\\n").strip()
    if not text or any(ord(c)<32 and c not in "\\n\\r\\t" for c in text) or len(text)>MAX_TEXT:
        raise ValueError("legacy conversion failed")
    return text

def main():
    # Bound memory, CPU and files of both this process and inherited child.
    resource.setrlimit(resource.RLIMIT_AS, (128*1024*1024, 128*1024*1024))
    resource.setrlimit(resource.RLIMIT_CPU, (9, 10))
    resource.setrlimit(resource.RLIMIT_FSIZE, (1024*1024, 1024*1024))
    if len(sys.argv) != 3 or sys.argv[1] not in ("doc", "docx"):
        raise ValueError("invalid arguments")
    path = Path(sys.argv[2]).resolve()
    if path.stat().st_size > MAX_INPUT:
        raise ValueError("input limit")
    text = doc(path) if sys.argv[1] == "doc" else docx(path)
    if not text.strip():
        raise ValueError("empty text")
    sys.stdout.buffer.write(text.encode("utf-8"))

if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        # Emit a bounded stage only; never document content or paths.
        safe = str(exc) if isinstance(exc, ValueError) and str(exc) in ('legacy conversion failed','empty text','text limit') else type(exc).__name__
        sys.stderr.write('word_extract_stage:'+safe+'\\n')
        sys.exit(2)
