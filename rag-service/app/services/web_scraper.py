import re
import logging
from typing import Dict, Any, List, Tuple
from urllib.parse import urljoin, urlparse
import requests
from bs4 import BeautifulSoup, Tag

logger = logging.getLogger(__name__)

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) CampusGPT-NSTU-Indexer/1.0"
}


def classify_nstu_url(url: str, title: str = "") -> str:
    """Assigns a clean, human-readable category based on URL and title."""
    u = url.lower()
    t = title.lower()
    if "convocation.nstu.edu.bd" in u or "/convocation" in u:
        return "Convocation"
    if "researchcell.nstu.ac.bd" in u or "/research" in u:
        return "Research Cell"
    if "/services/policies/" in u or "leave_policies" in u or "policy" in t or "নীতিমালা" in t:
        return "Policies"
    if "viewrulesandregulations" in u or "act" in t or "rules" in t:
        return "Rules & Regulations"
    if "viewnotice" in u or "/notices/" in u or "notice" in t or "বিজ্ঞপ্তি" in t or "নোটিশ" in t:
        return "Notices"
    if "viewformsanddownloads" in u or "forms_and_downloads" in u:
        return "Forms & Rules"
    if "viewpressrelease" in u:
        return "Press Releases"
    if "viewtender" in u or "/tender/" in u:
        return "Tenders"
    if "viewnocandgo" in u or "noc-and-go" in u:
        return "NOC & GO"
    if "/departments/" in u or "/faculty/" in u or "/institue/" in u or "/academic" in u or "scholarship" in u:
        return "Academics & Departments"
    if "/offices/" in u or "vicechancellor" in u or "treasurer" in u or "regentboard" in u:
        return "Administration & Offices"
    if "library" in u or "medical" in u or "halls" in u or "daycare" in u or "auditorium" in u or "academicbuilding" in u:
        return "Campus Facilities"
    return "University Info"


def _table_to_text(table: Tag) -> str:
    """Converts an HTML table into readable pipe-delimited rows."""
    rows_out = []
    for tr in table.find_all("tr"):
        cells = [
            " ".join(td.get_text(" ", strip=True).split())
            for td in tr.find_all(["th", "td"])
        ]
        cells = [c for c in cells if c]
        if cells:
            rows_out.append(" | ".join(cells))
    return "\n".join(rows_out)


def extract_clean_html(html: str, url: str) -> Dict[str, Any]:
    """
    Extracts structured title, clean main body text, internal links, and PDF links
    (with human-readable titles from surrounding DOM elements) from an HTML page.
    """
    soup = BeautifulSoup(html, "lxml")

    # Extract raw title
    page_title = ""
    if soup.title and soup.title.string:
        page_title = " ".join(soup.title.string.split())

    # Collect all links BEFORE decomposing nav/footer so navigation discovery is complete
    internal_links: List[str] = []
    pdf_links: List[Dict[str, str]] = []
    seen_pdfs = set()

    for a in soup.find_all("a", href=True):
        href = a["href"].strip()
        if not href or href.startswith(("#", "javascript:", "mailto:", "tel:")):
            continue
        full_url = urljoin(url, href).split("#")[0]
        if not full_url.startswith("http"):
            continue

        if ".pdf" in full_url.lower():
            if full_url not in seen_pdfs:
                seen_pdfs.add(full_url)
                link_text = " ".join(a.get_text(" ", strip=True).split())
                parent = (
                    a.find_parent("tr")
                    or a.find_parent("div", class_=lambda c: c and any(k in str(c).lower() for k in ("card", "item", "row", "list", "notice")))
                    or a.parent
                )
                context_text = " ".join(parent.get_text(" ", strip=True).split()) if parent else link_text
                # Clean common button words from title
                clean_label = re.sub(r'\b(PDF Preview|Download|Preview|PDF|View|Click Here)\b', '', context_text, flags=re.IGNORECASE)
                clean_label = " ".join(clean_label.split())
                if not clean_label or len(clean_label) < 3:
                    clean_label = link_text or full_url.rsplit("/", 1)[-1]
                pdf_links.append({
                    "url": full_url,
                    "title": clean_label[:180],
                    "link_text": link_text
                })
        else:
            internal_links.append(full_url)

    # Remove boilerplate tags for clean RAG text
    for tag in soup(["script", "style", "noscript", "svg", "iframe"]):
        tag.decompose()
    for tag in soup.find_all(["nav", "footer"]):
        tag.decompose()

    # For nstu.edu.bd, remove repetitive top-header mega-menu if present
    for cls in ("navbar", "footer", "breadcrumb", "cookie-banner", "sidebar-skin", "control-sidebar"):
        for el in soup.find_all(class_=lambda c: c and cls in str(c).lower()):
            el.decompose()

    main_node = soup.find("main") or soup.find("article") or soup.body or soup

    # Replace tables with formatted text blocks so row relationships stay intact
    for table in main_node.find_all("table"):
        formatted = _table_to_text(table)
        if formatted:
            table.replace_with(soup.new_string(f"\n{formatted}\n"))

    # Also capture primary heading if page_title is generic
    h1_text = ""
    for heading in main_node.find_all(["h1", "h2"]):
        cand = " ".join(heading.get_text(" ", strip=True).split())
        if cand and not cand.isdigit() and len(cand) > 2:
            h1_text = cand
            break
    if h1_text and (not page_title or page_title in ("NSTU Official Website", "NSTU Research Cell")):
        display_title = h1_text
    else:
        display_title = page_title or h1_text or url

    lines = []
    seen_lines = set()
    for raw_line in main_node.get_text("\n", strip=True).splitlines():
        line = " ".join(raw_line.split())
        if not line:
            continue
        # Skip single-character UI artifacts
        if line in ("❮", "❯", "×", "|", "•"):
            continue
        # Avoid consecutive exact duplicates
        if lines and lines[-1] == line:
            continue
        lines.append(line)

    body_text = "\n".join(lines)
    # Prepend canonical title and source URL so every first chunk has clear context
    full_text = f"Title: {display_title}\nSource URL: {url}\n\n{body_text}".strip()

    return {
        "url": url,
        "title": display_title[:200],
        "category": classify_nstu_url(url, display_title),
        "text": full_text,
        "char_count": len(body_text),
        "internal_links": list(dict.fromkeys(internal_links)),
        "pdf_links": pdf_links
    }


def fetch_and_parse_url(url: str, timeout: int = 20) -> Dict[str, Any]:
    """Fetches a URL and parses its clean HTML content and discovered links."""
    resp = requests.get(url, timeout=timeout, headers=HEADERS)
    resp.raise_for_status()
    content_type = resp.headers.get("content-type", "").lower()
    if "application/pdf" in content_type or url.lower().endswith(".pdf"):
        return {"is_pdf": True, "url": url, "content": resp.content}
    resp.encoding = resp.apparent_encoding or "utf-8"
    parsed = extract_clean_html(resp.text, url)
    parsed["is_pdf"] = False
    return parsed
