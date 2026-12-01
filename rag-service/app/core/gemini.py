import re
import json
import logging
from typing import List, Dict, Any, Optional, Tuple
from google import genai
from google.genai import types
from app.core.config import settings

logger = logging.getLogger(__name__)

CAMPUSGPT_SYSTEM_PROMPT = """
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
5. PREFER THE LATEST INFORMATION ON CONFLICTS: Whenever multiple retrieved sources contain differing dates, deadlines, fees, schedules, or policy versions for the same question, ALWAYS prefer and present the **latest** date, deadline, or most recently revised/updated (`সংশোধিত`) information as the definitive primary answer. For example, if one source lists 21 January 2027 and another lists 24 January 2027 for Convocation Day, state **24 January 2027** as the primary answer (preferring the latest date/update), and only briefly mention any earlier superseded date in a short note at the end if helpful—never leave the user with an ambiguous either/or answer.
6. SOURCE CITATION DISCIPLINE: Never fabricate document names, URLs, or page numbers. Ground every factual claim in the provided numbered sources.
7. FOLLOW-UP SUGGESTIONS: At the very end of your response, append a <followups>["Question 1", "Question 2", "Question 3", "Question 4"]</followups> block containing a valid JSON array of 3 or 4 concise, directly related follow-up questions grounded in the retrieved NSTU context (written in the same language as the user's question, max ~75 characters each).
""".strip()


def _extract_answer_and_followups(raw_text: str) -> Tuple[str, List[str]]:
    """Extracts the <followups>[...]</followups> JSON array from the model response."""
    if not raw_text:
        return "Unable to generate a response from the model.", []

    match = re.search(r'<followups>\s*(\[.*?\])\s*</followups>', raw_text, flags=re.DOTALL | re.IGNORECASE)
    followups: List[str] = []
    clean_answer = raw_text

    if match:
        clean_answer = (raw_text[:match.start()] + raw_text[match.end():]).strip()
        try:
            parsed = json.loads(match.group(1))
            if isinstance(parsed, list):
                followups = [str(item).strip() for item in parsed if str(item).strip()][:4]
        except Exception:
            followups = []

    return clean_answer.strip(), followups


class GeminiService:
    def __init__(self):
        self._client = None

    @property
    def is_configured(self) -> bool:
        key = settings.GEMINI_API_KEY.strip()
        return bool(key and key != "YOUR_GEMINI_API_KEY_HERE")

    def get_client(self) -> Optional[genai.Client]:
        if not self.is_configured:
            return None
        if self._client is None:
            self._client = genai.Client(
                api_key=settings.GEMINI_API_KEY.strip(),
                http_options={'timeout': 30000}
            )
        return self._client

    def generate_grounded_answer(
        self,
        question: str,
        context_chunks: List[Dict[str, Any]],
        conversation_history: Optional[List[Dict[str, str]]] = None
    ) -> Dict[str, Any]:
        """Generates an answer using Google Gemini grounded in retrieved NSTU context chunks."""
        if not self.is_configured:
            logger.warning("Gemini API key is not configured in .env.")
            return {
                "answer": (
                    "⚠️ **Gemini API Key Required**\n\n"
                    "The RAG retrieval pipeline successfully retrieved relevant NSTU passages, "
                    "but no valid `GEMINI_API_KEY` was found in `.env`.\n\n"
                    "**To activate AI answer generation:**\n"
                    "1. Open `.env` in the project root.\n"
                    "2. Set `GEMINI_API_KEY=your_actual_key_here`.\n"
                    "3. Restart the RAG service.\n\n"
                    "Below are the retrieved excerpts from NSTU sources for your reference."
                ),
                "is_fallback": True,
                "model": settings.GEMINI_MODEL
            }

        client = self.get_client()

        context_text = ""
        for i, chunk in enumerate(context_chunks, 1):
            doc_name = chunk.get("documentName", "NSTU Document")
            page = chunk.get("page", 1)
            source_url = chunk.get("sourceUrl", "")
            category = chunk.get("category", "")
            text = chunk.get("excerpt", "")
            url_part = f" | URL: {source_url}" if source_url else ""
            cat_part = f" | Category: {category}" if category else ""
            context_text += f"\n[SOURCE {i}]: Document: {doc_name} | Page: {page}{cat_part}{url_part}\nExcerpt:\n{text}\n"

        history_str = ""
        if conversation_history:
            history_str = "Prior Conversation Context:\n"
            for msg in conversation_history[-6:]:
                role = "User" if msg.get("role") == "user" else "CampusGPT"
                history_str += f"{role}: {msg.get('content', '')}\n"
            history_str += "\n"

        user_prompt = f"""
{history_str}Official NSTU Knowledge Base Context:
{context_text}

User Question:
{question}

Provide a clear, accurate, and helpful answer grounded strictly in the NSTU context above.
""".strip()

        candidate_models = [settings.GEMINI_MODEL]
        fallback_models = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash']
        for m in fallback_models:
            if m not in candidate_models:
                candidate_models.append(m)

        last_error = None
        for model_to_try in candidate_models:
            try:
                logger.info(f"Generating content with Gemini model: {model_to_try}...")
                response = client.models.generate_content(
                    model=model_to_try,
                    contents=user_prompt,
                    config=types.GenerateContentConfig(
                        system_instruction=CAMPUSGPT_SYSTEM_PROMPT,
                        temperature=0.2,
                    )
                )

                answer_text, followups = _extract_answer_and_followups(response.text or "")
                return {
                    "answer": answer_text,
                    "followUps": followups,
                    "is_fallback": False,
                    "model": model_to_try
                }
            except Exception as e:
                logger.warning(f"Gemini generation with {model_to_try} failed: {e}. Trying fallback if available...")
                last_error = str(e)

        logger.error(f"All Gemini model candidates failed. Last error: {last_error}")
        return {
            "answer": (
                f"⚠️ **AI Generation Notice:** All Gemini model candidates encountered an issue: {last_error}\n\n"
                "The RAG retrieval pipeline successfully found the grounded NSTU sources below. "
                "Please verify your Google Gemini API key or quota in Google AI Studio."
            ),
            "is_fallback": True,
            "error": last_error,
            "model": settings.GEMINI_MODEL
        }


gemini_service = GeminiService()
