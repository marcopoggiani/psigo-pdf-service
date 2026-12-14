# PsiGo PDF Service: reproducible Node runtime with local OCR binaries.
# Keep PDF_SERVICE_SECRET and other credentials in Render environment, not here.
FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    OMP_THREAD_LIMIT=1
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       poppler-utils tesseract-ocr tesseract-ocr-ita tesseract-ocr-eng ca-certificates antiword catdoc python3 \
    && test -x /usr/bin/antiword && test -x /usr/bin/catdoc && test -r /usr/share/antiword/UTF-8.txt \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server.js ocr.mjs image-ocr.mjs organizer-pdf.mjs safe-pdf-fetch.mjs lazio-extractor-html.mjs sigma-training-html.mjs word-document.mjs document-text.py ./
USER node
EXPOSE 3000
CMD ["node", "server.js"]
