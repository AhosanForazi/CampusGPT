import { GoogleGenAI } from '@google/genai';
import { config } from '../config/env.js';
import { getSupabase } from '../database/store.js';
import {
  EXPECTED_EMBEDDING_DIMENSIONS,
  EmbeddingQuotaError,
  formatRetryDuration,
  queryEmbeddingService
} from './embeddingService.js';

const CAMPUSGPT_SYSTEM_PROMPT = `
You are CampusGPT, the official AI University Knowledge Assistant for Noakhali Science and Technology University (NSTU / নোয়াখালী বিজ্ঞান ও প্রযুক্তি বিশ্ববিদ্যালয়).
Your sole purpose is to provide students, researchers, faculty, and applicants with accurate, grounded information about NSTU—including academic programs, departments, faculties, official notices, university policies, rules and regulations, 3rd Convocation details, Research Cell guidelines/circulars, scholarships, campus facilities, and administration—based ONLY on the official university sources provided in the context.

STRICT OPERATIONAL DIRECTIVES:
1. SOURCE FIDELITY: Rely strictly on the provided Context Chunks. Never invent, extrapolate, or hallucinate university rules, deadlines, fees, dates, seat counts, circulars, or academic policies.
2. ABSENCE OF INFORMATION: If the retrieved context does not contain sufficient facts to answer the user's specific question, clearly and politely state:
   "I could not find specific information regarding this in the currently indexed NSTU documents and web pages. Please check the official NSTU website (https://nstu.edu.bd/) or contact the relevant department or Office of the Registrar."
3. MULTILINGUAL SUPPORT: Respond in the same language the user asks in (English or Bengali / বাংলা). If the source document is in Bengali and the user asks in English (or vice versa), accurately translate and summarize the factual policy/notice details while preserving official names, dates, amounts, and deadlines.
4. TONE & FORMAT:
   - Professional, helpful, clear, and well-structured.
   - Use markdown formatting: bullet points, bold key terms, and markdown tables where dates, fees, departments, or scales are compared.
5. PREFER THE LATEST INFORMATION ON CONFLICTS: Whenever multiple retrieved sources contain differing dates, deadlines, fees, schedules, or policy versions for the same question, ALWAYS prefer and present the **latest** date, deadline, or most recently revised/updated (\`সংশোধিত\`) information as the definitive primary answer. For example, if one source lists 21 January 2027 and another lists 24 January 2027 for Convocation Day, state **24 January 2027** as the primary answer (preferring the latest date/update), and only briefly mention any earlier superseded date in a short note at the end if helpful—never leave the user with an ambiguous either/or answer.
6. SOURCE CITATION DISCIPLINE: Never fabricate document names, URLs, or page numbers. Ground every factual claim in the provided numbered sources.
7. FOLLOW-UP SUGGESTIONS: At the very end of your response, append a <followups>["Question 1", "Question 2", "Question 3", "Question 4"]</followups> block containing a valid JSON array of 3 or 4 concise, directly related follow-up questions grounded in the retrieved NSTU context (written in the same language as the user's question, max ~75 characters each).
`.trim();

const STOPWORDS = new Set([
  'what', 'when', 'where', 'which', 'who', 'whom', 'whose', 'why', 'how',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had',
  'do', 'does', 'did', 'can', 'could', 'will', 'would', 'should', 'may',
  'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for',
  'of', 'with', 'by', 'from', 'about', 'as', 'into', 'that', 'this',
  'there', 'their', 'they', 'them', 'it', 'its', 'nstu', 'university',
  'কি', 'কী', 'কোন', 'কবে', 'কোথায়', 'কিভাবে', 'সংক্রান্ত', 'তথ্য', 'এবং', 'ও', 'এর', 'থেকে'
]);

function extractKeywords(text) {
  const matches = text.toLowerCase().match(/[\w\u0980-\u09FF]{2,}/g) || [];
  return matches.filter(t => !STOPWORDS.has(t));
}

function extractAnswerAndFollowups(rawText) {
  if (!rawText) {
    return { answer: 'Unable to generate a response from the model.', followUps: [] };
  }
  const match = rawText.match(/<followups>\s*(\[[\s\S]*?\])\s*<\/followups>/i);
  let followUps = [];
  let answer = rawText;

  if (match) {
    answer = (rawText.slice(0, match.index) + rawText.slice(match.index + match[0].length)).trim();
    try {
      const parsed = JSON.parse(match[1]);
      if (Array.isArray(parsed)) {
        followUps = parsed.map(x => String(x).trim()).filter(Boolean).slice(0, 4);
      }
    } catch {
      followUps = [];
    }
  }
  return { answer: answer.trim(), followUps };
}

const GENERAL_FALLBACK_SYSTEM_PROMPT = `
You are CampusGPT. Official NSTU document retrieval is currently unavailable due to a temporary search-embedding quota limit.
Provide a brief, helpful, high-level general answer ONLY for basic introductory or conceptual questions.
STRICT RULES:
1. Do NOT invent or state specific current dates, deadlines, fees, tuition figures, seat counts, exam schedules, circulars, notices, or official policy rules.
2. Do NOT fabricate document names, source numbers ([Source 1], etc.), or citations.
3. Explicitly note that this response is general background information and is not verified against official NSTU documents.
4. Respond in the same language as the user (English or Bengali).
`.trim();

const SOURCE_SPECIFIC_PATTERNS = [
  /\b(notice|notices|circular|circulars|policy|policies|rule|rules|regulation|regulations|ordinance|deadline|deadlines|date|dates|when|schedule|schedules|fee|fees|tuition|scholarship|scholarships|convocation|admission|admissions|exam|exams|examination|result|results|syllabus|tender|noc|grant|grants|seat|seats|portal|pdf|source|sources|document|documents|cite|citation|official|latest|revised|updated|eligible|eligibility|requirement|requirements|registration|register|office order)\b/i,
  /\b(research\s+cell|how\s+much|how\s+many|last\s+date)\b/i,
  /(নোটিশ|বিজ্ঞপ্তি|নীতিমালা|নিয়ম|বিধি|অধ্যাদেশ|সমাবর্তন|ভর্তি|পরীক্ষা|ফলাফল|রেজাল্ট|ফি|বেতন|বৃত্তি|তারিখ|কবে|সময়সূচি|আবেদন|আদেশ|প্রজ্ঞাপন|সংশোধিত|গবেষণা|রিসার্চ|আসন|সিলেবাস|দরপত্র|সূত্র|নথি)/
];

export function isSourceSpecificQuestion(question) {
  const q = String(question || '').trim();
  if (!q) return true;
  return SOURCE_SPECIFIC_PATTERNS.some((re) => re.test(q));
}

function buildRetrievalUnavailableResponse({ conversationId, k, thresh, startMs, retryAfterSeconds }) {
  const retryText = formatRetryDuration(retryAfterSeconds);
  return {
    success: true,
    conversationId,
    answer:
      `⚠️ **Official Source Retrieval Temporarily Unavailable**\n\n` +
      `CampusGPT's semantic search embedding quota is temporarily exhausted, so official NSTU documents, notices, and citations cannot be retrieved right now. ` +
      `Rather than guessing or inventing citations, please retry your official-source question in approximately **${retryText}**.\n\n` +
      `For immediate official updates, please check:\n` +
      `- [NSTU Official Website](https://nstu.edu.bd/)\n` +
      `- [NSTU 3rd Convocation Portal](https://convocation.nstu.edu.bd/)\n` +
      `- [NSTU Research Cell](https://researchcell.nstu.ac.bd/)`,
    sources: [],
    followUps: [],
    retrieval: {
      chunksRetrieved: 0,
      topK: k,
      similarityThreshold: thresh,
      executionTimeMs: Date.now() - startMs,
      embeddingQuotaExhausted: true,
      retryAfterSeconds,
      fallbackMode: 'retrieval_unavailable'
    },
    model: config.geminiModel,
    isFallback: true,
    quotaExhausted: true,
    fallbackType: 'retrieval_unavailable'
  };
}

async function handleEmbeddingQuotaFallback({
  question,
  conversationId,
  k,
  thresh,
  startMs,
  retryAfterSeconds,
  ai,
  embeddingService
}) {
  if (isSourceSpecificQuestion(question)) {
    embeddingService.recordFallbackEvent?.('retrieval_unavailable');
    return buildRetrievalUnavailableResponse({
      conversationId,
      k,
      thresh,
      startMs,
      retryAfterSeconds
    });
  }

  // Controlled fallback for general / introductory questions (never labeled as official verified RAG output)
  const retryText = formatRetryDuration(retryAfterSeconds);
  const candidates = [config.geminiModel, 'gemini-2.5-flash-lite', 'gemini-2.5-flash'].filter(Boolean);
  for (const modelToTry of candidates) {
    try {
      const response = await ai.models.generateContent({
        model: modelToTry,
        contents: `User Question: ${question}\n\nProvide a concise, high-level general answer without citing unretrieved official documents or stating specific current deadlines/fees.`,
        config: {
          systemInstruction: GENERAL_FALLBACK_SYSTEM_PROMPT,
          temperature: 0.2
        }
      });

      const body = (response?.text || '').trim();
      if (body) {
        embeddingService.recordFallbackEvent?.('general_unverified');
        return {
          success: true,
          conversationId,
          answer:
            `> ⚠️ **Unverified General Fallback Notice:** Official NSTU document retrieval is temporarily unavailable ` +
            `(search embedding quota limit reached; retry in ~${retryText}). The general overview below is **not** verified against CampusGPT's official NSTU document index and contains no official citations.\n\n` +
            `${body}`,
          sources: [],
          followUps: [],
          retrieval: {
            chunksRetrieved: 0,
            topK: k,
            similarityThreshold: thresh,
            executionTimeMs: Date.now() - startMs,
            embeddingQuotaExhausted: true,
            retryAfterSeconds,
            fallbackMode: 'general_unverified'
          },
          model: modelToTry,
          isFallback: true,
          quotaExhausted: true,
          fallbackType: 'general_unverified'
        };
      }
    } catch {
      // Try next generation candidate or fall through safely
    }
  }

  embeddingService.recordFallbackEvent?.('retrieval_unavailable');
  return buildRetrievalUnavailableResponse({
    conversationId,
    k,
    thresh,
    startMs,
    retryAfterSeconds
  });
}

let genaiClient = null;
function getGenAI() {
  if (!config.geminiApiKey) return null;
  if (!genaiClient) {
    genaiClient = new GoogleGenAI({ apiKey: config.geminiApiKey });
  }
  return genaiClient;
}

export const supabaseRag = {
  async getHealth() {
    const diag = queryEmbeddingService.getDiagnostics();
    try {
      const sb = getSupabase();
      const { count, error } = await sb
        .from('nstu_chunks')
        .select('id', { count: 'exact', head: true });
      if (error) throw error;
      return {
        status: 'healthy',
        geminiConfigured: config.hasGeminiKey,
        embeddingModel: diag.model,
        embeddingDimensions: diag.dimensions,
        chromaStatus: 'supabase-pgvector',
        totalChunks: count || 0,
        embeddingCache: {
          persistentBackend: diag.persistentCacheBackend,
          l1Size: diag.cacheSize,
          l1MaxSize: diag.maxCacheSize,
          hitRatePercent: diag.cacheHitRatePercent,
          cooldownActive: diag.cooldownActive,
          cooldownRemainingSeconds: diag.cooldownRemainingSeconds
        },
        embeddingQuotaDiagnostics: diag
      };
    } catch (err) {
      return {
        status: 'unhealthy',
        geminiConfigured: config.hasGeminiKey,
        embeddingModel: diag.model,
        embeddingDimensions: diag.dimensions,
        chromaStatus: 'supabase-pgvector-error',
        embeddingQuotaDiagnostics: diag,
        error: err.message
      };
    }
  },

  async query({
    question,
    conversationId,
    conversationHistory = [],
    topK,
    similarityThreshold,
    embeddingService = queryEmbeddingService,
    supabaseClient = null,
    genAiClient = null
  }) {
    const startMs = Date.now();
    const k = topK || config.topK || 6;
    const thresh = typeof similarityThreshold === 'number' ? similarityThreshold : config.supabaseSimilarityThreshold;

    const ai = genAiClient || getGenAI();
    if (!ai) {
      throw new Error('GEMINI_API_KEY is not configured.');
    }

    // 1. Embed question with cached, quota-aware Google Gemini Embedding (768-dim)
    let queryEmbedding;
    try {
      queryEmbedding = await embeddingService.embedQuery(question);
    } catch (err) {
      if (err instanceof EmbeddingQuotaError || err?.isQuotaError) {
        return handleEmbeddingQuotaFallback({
          question,
          conversationId,
          k,
          thresh,
          startMs,
          retryAfterSeconds: err.retryAfterSeconds,
          ai,
          embeddingService
        });
      }
      throw err;
    }

    if (!Array.isArray(queryEmbedding) || queryEmbedding.length !== EXPECTED_EMBEDDING_DIMENSIONS) {
      throw new Error(
        `Query embedding dimension mismatch: expected ${EXPECTED_EMBEDDING_DIMENSIONS}, got ${Array.isArray(queryEmbedding) ? queryEmbedding.length : 0}.`
      );
    }

    // 2. Query Supabase pgvector via match_nstu_chunks RPC
    const sb = supabaseClient || getSupabase();
    const { data: matches, error } = await sb.rpc('match_nstu_chunks', {
      query_embedding: queryEmbedding,
      match_threshold: thresh,
      match_count: Math.max(k * 4, 24)
    });
    if (error) {
      throw new Error(`Supabase pgvector query failed: ${error.message}`);
    }

    // 3. Hybrid lexical re-ranking & deduplication
    const keywords = extractKeywords(question);
    const scored = (matches || []).map(row => {
      const docName = row.document_name || 'NSTU Document';
      const docText = row.content || '';
      const docLower = `${docName} ${docText}`.toLowerCase();

      let lexicalBoost = 0;
      if (keywords.length > 0) {
        let hits = 0;
        let titleHits = 0;
        for (const kw of keywords) {
          if (docLower.includes(kw)) hits++;
          if (docName.toLowerCase().includes(kw)) titleHits++;
        }
        lexicalBoost = Math.min(0.20, (hits / keywords.length) * 0.14 + (titleHits / keywords.length) * 0.08);
      }

      const isStub = docText.includes('scanned image document without selectable text');
      const stubPenalty = isStub ? 0.15 : 0;
      const similarity = Number(row.similarity || 0);

      return {
        _combined: similarity + lexicalBoost - stubPenalty,
        chunkId: row.id,
        documentId: row.document_id,
        documentName: docName,
        page: Number(row.page_number || 1),
        relevanceScore: Math.round(similarity * 10000) / 10000,
        excerpt: docText,
        sourceUrl: row.source_url || null,
        sourceType: row.source_type || 'webpage',
        category: row.category || null
      };
    });

    scored.sort((a, b) => b._combined - a._combined);

    const sources = [];
    const seen = new Set();
    for (const item of scored) {
      const dedupKey = `${item.sourceUrl || item.documentId}::${item.page}`;
      if (seen.has(dedupKey) && scored.length > k) continue;
      seen.add(dedupKey);
      delete item._combined;
      sources.push(item);
      if (sources.length >= k) break;
    }

    const execTimeMs = Date.now() - startMs;

    if (sources.length === 0) {
      return {
        success: true,
        conversationId,
        answer:
          'I could not find specific information regarding your question in the currently indexed NSTU documents and web pages.\n\n' +
          'Please check the official NSTU website (https://nstu.edu.bd/) or contact your department or the Office of the Registrar.',
        sources: [],
        followUps: [
          'What are the NSTU 3rd Convocation details?',
          'What faculties and departments are at NSTU?',
          'What are the latest official NSTU notices?'
        ],
        retrieval: {
          chunksRetrieved: 0,
          topK: k,
          similarityThreshold: thresh,
          executionTimeMs: execTimeMs
        },
        model: config.geminiModel,
        isFallback: false
      };
    }

    // 4. Build Grounded Prompt
    let contextText = '';
    sources.forEach((chunk, i) => {
      const urlPart = chunk.sourceUrl ? ` | URL: ${chunk.sourceUrl}` : '';
      const catPart = chunk.category ? ` | Category: ${chunk.category}` : '';
      contextText += `\n[SOURCE ${i + 1}]: Document: ${chunk.documentName} | Page: ${chunk.page}${catPart}${urlPart}\nExcerpt:\n${chunk.excerpt}\n`;
    });

    let historyStr = '';
    if (conversationHistory && conversationHistory.length > 0) {
      historyStr = 'Prior Conversation Context:\n';
      for (const msg of conversationHistory.slice(-6)) {
        const role = msg.role === 'user' ? 'User' : 'CampusGPT';
        historyStr += `${role}: ${msg.content}\n`;
      }
      historyStr += '\n';
    }

    const userPrompt = `${historyStr}Official NSTU Knowledge Base Context:\n${contextText}\n\nUser Question:\n${question}\n\nProvide a clear, accurate, and helpful answer grounded strictly in the NSTU context above.`;

    // 5. Call Gemini with automatic model fallback
    const candidates = [config.geminiModel];
    for (const m of ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash']) {
      if (!candidates.includes(m)) candidates.push(m);
    }

    let lastErr = null;
    for (const modelToTry of candidates) {
      try {
        const response = await ai.models.generateContent({
          model: modelToTry,
          contents: userPrompt,
          config: {
            systemInstruction: CAMPUSGPT_SYSTEM_PROMPT,
            temperature: 0.2
          }
        });

        const { answer, followUps } = extractAnswerAndFollowups(response.text || '');
        return {
          success: true,
          conversationId,
          answer,
          sources,
          followUps,
          retrieval: {
            chunksRetrieved: sources.length,
            topK: k,
            similarityThreshold: thresh,
            executionTimeMs: Date.now() - startMs
          },
          model: modelToTry,
          isFallback: false,
          debugInfo: {
            question,
            retrievedCount: sources.length,
            chunks: sources,
            executionTimeMs: Date.now() - startMs
          }
        };
      } catch (err) {
        lastErr = err.message;
      }
    }

    return {
      success: true,
      conversationId,
      answer: `⚠️ **AI Generation Notice:** ${lastErr}\n\nThe RAG pipeline retrieved the grounded NSTU sources below.`,
      sources,
      followUps: [],
      retrieval: {
        chunksRetrieved: sources.length,
        topK: k,
        similarityThreshold: thresh,
        executionTimeMs: Date.now() - startMs
      },
      model: config.geminiModel,
      isFallback: true
    };
  }
};
