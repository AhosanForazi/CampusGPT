# CampusGPT — Noakhali Science and Technology University (NSTU) AI Assistant

> A full-stack, production-structured University Knowledge AI Assistant built for **Noakhali Science and Technology University (NSTU)** using React, Node.js, Python FastAPI, Multilingual Sentence Transformers, ChromaDB, and Google Gemini.

---

## 1. Project Overview

**CampusGPT** answers NSTU-related questions by grounding its responses strictly in official university web pages, policies, notices, rules & regulations, convocation announcements, and Research Cell documents.

Core RAG workflow:
1. **User Question** (in English or বাংলা) is submitted via the web interface or REST API.
2. **Multilingual Dense Embeddings** are generated locally using `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2`.
3. **Vector Search** queries persistent ChromaDB using cosine similarity.
4. **Relevant Chunks** with exact document titles, categories, page numbers, and source URLs are retrieved.
5. **Context-Grounded Prompt** is sent to Google Gemini with strict anti-hallucination guardrails.
6. **Grounded Answer & Citations** are returned with clickable source cards linking back to official NSTU pages and PDFs.

---

## 2. Indexed Official Knowledge Sources

The crawler and ingestion pipeline (`rag-service/ingest_nstu.py`) extracts, cleans, chunks, embeds, and indexes data across:
- **`https://nstu.edu.bd/`**: University overview, faculties, 31 departments, institutes, offices, academic calendar & programs, scholarships, all 13+ official university policies, official notices & attached PDFs, rules & regulations, forms & downloads, library/medical/hall facilities, press releases, tenders, and NOC & GO summaries.
- **`https://convocation.nstu.edu.bd/`**: 3rd Convocation dates, graduate eligibility, fee structure, registration guidelines, and notices.
- **`https://researchcell.nstu.ac.bd/`**: Research Cell mission, grant application instructions, FAQs, circulars, contact details, and the Research Cell Project Principle PDF.

---

## 3. Architecture Diagram

```mermaid
flowchart TD
    User([Student / Faculty / Applicant]) <--> UI[React + Vite Frontend\nTailwind CSS • Lucide Icons]

    subgraph NodeBackend [Node.js / Express API Server :5000]
        Router[REST API Routes]
        ChatCtrl[Chat Controller]
        DocCtrl[Document & URL Controller]
        SQLite[(SQLite DB\nChat History & Knowledge Index)]
        Router --> ChatCtrl
        Router --> DocCtrl
        ChatCtrl <--> SQLite
        DocCtrl <--> SQLite
    end

    subgraph PythonRAG [Python FastAPI RAG Microservice :8000]
        RAGRouter[FastAPI Endpoints]
        WebScraper[BeautifulSoup Web & Policy Crawler]
        PDFExtractor[PyMuPDF Page Extractor]
        Chunker[Bilingual Text Chunker\nEnglish & Bengali]
        STModel[Multilingual Sentence Transformer\nparaphrase-multilingual-MiniLM-L12-v2]
        ChromaStore[(ChromaDB\nPersistent Vector Store)]
        GeminiClient[Google GenAI SDK\nGemini 3.5 Flash Lite]

        WebScraper --> Chunker
        PDFExtractor --> Chunker
        Chunker --> STModel --> ChromaStore
        RAGRouter --> STModel --> ChromaStore --> GeminiClient
    end

    subgraph NSTUSources [Official NSTU Websites & PDFs]
        NSTU[nstu.edu.bd\nPolicies, Notices, Depts, Rules]
        Conv[convocation.nstu.edu.bd\n3rd Convocation Portal]
        Research[researchcell.nstu.ac.bd\nResearch Cell & Circulars]
    end

    UI <-->|HTTP / REST| NodeBackend
    NodeBackend <-->|Axios Proxy| PythonRAG
    NSTUSources -.->|Crawl & Embed| WebScraper
    NSTUSources -.->|PDF Extraction| PDFExtractor
```

---

## 4. Technology Stack

- **Frontend**: React 18, Vite, TypeScript, Tailwind CSS, Lucide React, React Markdown + Remark GFM
- **Backend API**: Node.js, Express.js (ES Modules), `node:sqlite`, Multer, Axios
- **RAG Engine**: Python 3.12, FastAPI, Uvicorn, BeautifulSoup4 + lxml, PyMuPDF (`pymupdf`), Sentence Transformers (`paraphrase-multilingual-MiniLM-L12-v2`), ChromaDB, Google GenAI SDK (`google-genai`)

---

## 5. Setup & Running Locally (Windows PowerShell)

### 1. Environment Configuration
Copy `.env.example` to `.env` and add your Gemini API key:
```powershell
Copy-Item .env.example .env
```
Key variables in `.env`:
```env
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-3.5-flash-lite
EMBEDDING_MODEL=sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2
PORT=5000
RAG_SERVICE_URL=http://localhost:8000
CHROMA_DB_PATH=./data/chroma
SQLITE_DB_PATH=./data/database/campusgpt.db
TOP_K=6
SIMILARITY_THRESHOLD=0.25
```

### 2. Install Dependencies
```powershell
uv venv .venv --python 3.12
uv pip install --python .venv\Scripts\python.exe -r rag-service/requirements.txt
npm install --prefix backend
npm install --prefix frontend
```

### 3. Crawl & Index Official NSTU Data (Optional Refresh)
To re-crawl and re-embed all pages, policies, notices, and PDFs from `nstu.edu.bd`, `convocation.nstu.edu.bd`, and `researchcell.nstu.ac.bd`:
```powershell
npm run ingest:nstu
```

### 4. Start All Services
Run everything concurrently:
```powershell
npm run dev:all
```
Or run in 3 separate terminals:
- **Terminal 1 (RAG Service - Port 8000):** `npm run rag`
- **Terminal 2 (Node Backend - Port 5000):** `npm run server`
- **Terminal 3 (React Frontend - Port 5173):** `npm run frontend`

Open **[http://localhost:5173](http://localhost:5173)** in your browser.

---

## 6. Testing

```powershell
# Test Python RAG retrieval & multilingual grounding
npm run test:rag

# Test full Node + SQLite + FastAPI + Gemini pipeline
npm run test:e2e
```
