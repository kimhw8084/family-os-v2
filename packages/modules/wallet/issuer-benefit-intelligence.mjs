import { createHash } from "node:crypto";

export const ISSUER_BENEFIT_INTELLIGENCE_VERSION = "issuer-benefit-intelligence@3";

// Community-provided URLs never expand this allowlist. Issuer-disclosed
// co-brand product pages are included only when the card snapshot cites them.
const ISSUER_HOSTS = Object.freeze({
  amex: ["americanexpress.com", "amex.com", "schwab.com"],
  chase: ["chase.com", "chasecdn.com"],
  barclays: ["barclaycardus.com", "wyndhamrewardscreditcard.com", "boh.com"],
  "us-bank": ["usbank.com", "skypassvisa.com", "aaa.com"],
  synchrony: ["synchrony.com", "synchronybankterms.com", "syf.com", "carecredit.com", "verizon.com", "ss7.vzw.com", "cathaypacific.com"],
  "capital-one": ["capitalone.com"],
  "bank-of-america": ["bankofamerica.com"],
  citi: ["citi.com", "citibank.com", "aa.com"],
  "wells-fargo": ["wellsfargo.com", "wf.com"],
  comenity: ["comenity.net", "breadfinancial.com", "aaa.com", "playstation.com"],
  "first-electronic-bank": ["cardless.com", "latam.com", "booking.com"],
  "credit-one-bank": ["creditonebank.com"],
  "navy-federal": ["navyfederal.org"],
  fnbo: ["fnbo.com", "jalusacardsupport.com", "anacardusa.com", "firstbankcard.com"],
  td: ["td.com", "tdbank.com"],
  usaa: ["usaa.com"],
  discover: ["discover.com"],
  bmo: ["bmo.com"],
  "first-bank-trust": ["bestwestern.com", "imprint.co"],
  "affinity-fcu": ["affinityfcu.com"],
  penfed: ["penfed.org"],
  ubs: ["ubs.com"],
  citizens: ["citizensbank.com"],
  "harvard-fcu": ["harvardfcu.org", "harvardcard.com"],
  icbc: ["icbc-us.com"],
  truist: ["truist.com"],
  "aod-fcu": ["aodfcu.com"],
  "coastal-community-bank": ["aven.com", "robinhood.com"],
  column: ["bilt.com", "biltrewards.com"],
  "fifth-third": ["53.com"],
  hsbc: ["us.hsbc.com"],
  "capital-bank": [],
  pnc: ["pnc.com"],
  sofi: ["sofi.com"],
  alliant: ["alliantcreditunion.org"],
  becu: ["becu.org"],
  cfna: ["cfna.com", "firestonecompleteautocare.com"],
  "city-national-bank": ["cnb.com"],
  "merrick-bank": ["ollocard.com"],
  "lead-bank": ["nibbles.com", "revolut.com"],
  "goldman-sachs": ["apple.com"],
  "cross-river-bank": ["upgrade.com"],
  elan: ["fidelity.com"],
  "first-tech-fcu": ["firsttechfed.com"],
  regions: ["regions.com"],
  "stanford-fcu": ["sfcu.org"],
  "evolve-bank-trust": ["step.com"],
  webbank: ["gemini.com"],
  wescom: ["wescom.org"],
});
const KNOWN_REFERRAL_HOSTS = new Set(["cards.barclaycardus.com", "www.wyndhamrewardscreditcard.com"]);
// Product-scoped issuer or co-brand pages linked from the corresponding
// official product page. Community URLs cannot extend source acquisition.
const ISSUER_TERM_SOURCE_OVERRIDES = Object.freeze({
  "us-synchrony-cathay-pacific": Object.freeze([
    "https://credit.syf.com/essimages/cs/groups/ess_webasset/dualcard/@cathay/en/html/ess011383.html",
  ]),
  "us-synchrony-verizon-visa": Object.freeze([
    "https://www.verizon.com/support/verizon-visa-card-rewards-legal/",
    "https://www.verizon.com/support/verizon-visa-card-faqs/",
  ]),
  "us-barclays-hawaiian-airlines-world-elite": Object.freeze([
    "https://www.boh.com/personal/credit-card/benefits",
  ]),
  "us-first-ana-card-usa-plus": Object.freeze([
    "https://www.anacardusa.com/en/benefits/",
  ]),
});
const STOP_WORDS = new Set(["the", "and", "with", "for", "from", "your", "you", "are", "this", "that", "card", "credit", "benefit", "benefits", "annual", "year", "per", "up", "to", "on", "at", "in", "of", "a", "an", "is", "be", "will", "may", "can", "when", "if", "each", "all", "or", "plus", "statement", "fee", "reward"]);
const MAX_SOURCE_CHARS = 2_000_000;
const MAX_BENEFITS = 40;
const MAX_EVIDENCE_PER_FIELD = 5;
export const MAX_DISCOVERED_ISSUER_TERM_SOURCES = 8;
const CURATED_BENEFIT_HEADING_ALIASES = Object.freeze({
  "us-chase-sapphire-reserve": Object.freeze({
    "edit-hotel-credit": [/\bthe edit\b.*\bcredit\b|\bcredit\b.*\bthe edit\b/i],
    "lounge-network": [/\b(?:chase sapphire lounge|priority pass lounge)\b/i],
    "dining-credit": [/\b(?:sapphire exclusive tables|dining credit)\b/i],
    "primary-rental-cdw": [/\bauto rental collision damage waiver\b/i],
  }),
  "us-amex-platinum": Object.freeze({
    "hotel-fine-hotels": [/\bfine hotels \+ resorts\b/i, /\bhotel collection\b/i],
    "global-entry-tsa": [/\bfee credit for global entry or tsa precheck\b/i],
  }),
  "us-capital-one-venture-x": Object.freeze({
    "priority-pass": [/\bpriority pass.{0,8}lounges?\b/i],
    "capital-one-lounges": [/\bcapital one lounges?\b/i],
  }),
  "us-synchrony-cathay-pacific": Object.freeze({
    "business-class-lounge-redemption": [/\bcathay business class lounge access redemption\b/i],
    "redemption-discount": [/\b10% redemption discount on hotel(?: stays?)? and experiences\b/i],
    "flight-discount": [/\bsave up to 15% on eligible flights\b/i],
    "status-points": [/\bstatus points\b/i],
  }),
  "us-synchrony-verizon-visa": Object.freeze({
    "auto-pay-savings": [/\bnew enrollees? to verizon'?s auto pay for (?:wireless|fios) bills\b/i, /\bauto pay and paper[- ]free billing is required for verizon bill discount\b/i],
    "device-financing": [/\bdevice financing offer for verizon visa card\b/i, /\binterest[- ]free financing with 36 equal monthly payments\b/i],
  }),
  "us-first-ana-card-usa-plus": Object.freeze({
    "extra-flight-bonus-miles": [/\badditional flight bonus miles\b/i, /\b25% flight bonus miles\b/i],
    "first-purchase-bonus": [/\bearn 5,000 bonus miles after your first purchase\b/i],
    "ana-partner-discounts": [/\bdiscount benefits at ana partner hotels and group retail stores\b/i],
  }),
});

function cleanText(value, maximum = 2000) {
  if (typeof value !== "string") return "";
  return value.normalize("NFKC").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ").trim().slice(0, maximum);
}

function validHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.hash && !url.search && !url.port ? url : null;
  } catch { return null; }
}

export function isIssuerBenefitSourceUrl(value, issuerId) {
  const url = typeof value === "string" ? validHttpsUrl(value) : null;
  const allowed = typeof issuerId === "string" ? ISSUER_HOSTS[issuerId] ?? [] : [];
  return Boolean(url && allowed.some((host) => url.hostname === host || url.hostname.endsWith("." + host)));
}

function normalizedSourceCandidate(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  if (url.hash) {
    // Fragments are never sent to the server. A root-page fragment may be an
    // application route, so keep that URL out of server-side acquisition.
    if (url.pathname === "/") return null;
    url.hash = "";
  }
  if (url.search) {
    // Pinned product pages on these hosts use only this referral parameter.
    // Drop it before persistence/fetch so tracking identifiers never become
    // part of source identity or evidence URLs. Unknown parameters fail closed.
    if (!KNOWN_REFERRAL_HOSTS.has(url.hostname) ||
        url.pathname === "/" || [...url.searchParams.keys()].length === 0 ||
        [...url.searchParams.keys()].some((key) => key.toLocaleLowerCase("en-US") !== "referrerid")) return null;
    url.search = "";
  }
  return url;
}

export function issuerBenefitSourceCandidates(product, { limit = 5 } = {}) {
  if (!product || typeof product.issuerId !== "string" || !Array.isArray(product.sources)) return [];
  if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new RangeError("issuer_source_limit_invalid");
  const allowed = ISSUER_HOSTS[product.issuerId] ?? [];
  const seen = new Set();
  const result = [];
  const curated = ISSUER_TERM_SOURCE_OVERRIDES[product.id] ?? [];
  for (const candidate of [...curated, product.officialUrl, ...product.sources]) {
    const url = typeof candidate === "string" ? normalizedSourceCandidate(candidate) : null;
    if (!url || !allowed.some((host) => url.hostname === host || url.hostname.endsWith("." + host))) continue;
    const normalized = url.toString();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
    if (result.length >= limit) break;
  }
  return result;
}

/** Discover only benefit/offer terms explicitly linked from an allowlisted issuer page. */
export function issuerBenefitLinkedTermCandidates(html, baseUrl, issuerId, { limit = MAX_DISCOVERED_ISSUER_TERM_SOURCES } = {}) {
  const base = typeof baseUrl === "string" ? normalizedSourceCandidate(baseUrl) : null;
  if (!base || !isIssuerBenefitSourceUrl(base.toString(), issuerId) ||
      typeof html !== "string" || html.length > MAX_SOURCE_CHARS * 4 ||
      !Number.isInteger(limit) || limit < 1 || limit > MAX_DISCOVERED_ISSUER_TERM_SOURCES) return [];
  const safeHtml = html.replace(/<!--([\s\S]*?)-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
  const termLinkCue = /\b(?:benefit(?:s)?\s+(?:guide|terms?|and conditions)|guide\s+to\s+benefits|card\s+benefits?|(?:view|see|explore|learn more about)\s+(?:your\s+)?(?:card\s+)?benefits?|cardmember\s+(?:agreement|terms?)|rewards?\s+(?:program\s+)?terms?(?:\s+and\s+conditions)?|rewards?\s+and\s+benefits|terms?\s+(?:and|&)\s+conditions|terms?\s+apply|(?:offer|program)\s+terms?|summary\s+of\s+credit\s+terms|rates?\s+(?:and|&)\s+fees|pricing\s+(?:and|&)\s+terms|fine\s+print)\b/i;
  const urlCue = /(?:benefits?[-_/]?(?:guide|terms?|conditions?)|(?:cardmember|rewards?)[-_/]?(?:agreement|terms?)|terms?[-_/](?:benefit|reward|card)|summary[-_/](?:of[-_/])?credit[-_/]terms|rates?[-_/]and[-_/]fees|offer[-_/]terms)/i;
  const decode = (value) => value.replace(/&amp;|&#0*38;|&#x0*26;/gi, "&")
    .replace(/&quot;|&#0*34;/gi, '"').replace(/&#0*39;|&#x0*27;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">");
  const results = [];
  const seen = new Set();
  const expression = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi;
  for (const match of safeHtml.matchAll(expression)) {
    const rawHref = decode(match[1] ?? match[2] ?? match[3] ?? "").trim();
    const label = cleanText(decode((match[4] ?? "").replace(/<[^>]*>/g, " ")), 240);
    if (!rawHref || (!termLinkCue.test(label) && !urlCue.test(rawHref))) continue;
    let resolved;
    try { resolved = new URL(rawHref, base).toString(); } catch { continue; }
    const candidate = normalizedSourceCandidate(resolved);
    if (!candidate || !isIssuerBenefitSourceUrl(candidate.toString(), issuerId)) continue;
    // A cited issuer page may link within its own host, or to another exact
    // issuer host explicitly listed above. Do not crawl arbitrary subdomains.
    const exactAllowedHost = (ISSUER_HOSTS[issuerId] ?? []).some((host) => host === candidate.hostname ||
      host === candidate.hostname.replace(/^www\./i, ""));
    if (candidate.hostname !== base.hostname && !exactAllowedHost) continue;
    let decodedPath;
    try { decodedPath = decodeURIComponent(candidate.pathname); } catch { continue; }
    if (/(?:^|\D)(?:\d[ /-]?){8,34}(?:$|\D)/.test(decodedPath)) continue;
    const url = candidate.toString();
    if (seen.has(url)) continue;
    seen.add(url);
    results.push({ url, label: label || "Official benefit terms" });
    if (results.length >= limit) break;
  }
  return results;
}

export function htmlToIssuerText(html) {
  if (typeof html !== "string" || html.length > MAX_SOURCE_CHARS * 4) throw new RangeError("issuer_document_too_large");
  const text = html
    .replace(/<(script|style|noscript|svg|template|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "\n")
    .replace(/<h([1-6])\b[^>]*>/gi, "\n\uE000$1")
    .replace(/<\/h[1-6]\s*>/gi, "\n")
    .replace(/<(?:br|hr)\b[^>]*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|section|article|main|dd|dt|ul|ol|table)\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&quot;|&#34;/gi, '"').replace(/&apos;|&#39;/gi, "'")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">");
  const seenLines = new Set();
  const cleanLines = [];
  for (const line of text.split(/\r?\n/).map((value) => cleanText(value, 1800)).filter(Boolean)) {
    if (seenLines.has(line)) continue;
    seenLines.add(line);
    cleanLines.push(line);
  }
  const clean = cleanLines.join("\n");
  if (clean.length > MAX_SOURCE_CHARS) throw new RangeError("issuer_text_too_large");
  return clean;
}

function words(value) {
  return [...new Set(cleanText(value, 1200).toLocaleLowerCase("en-US")
    .replace(/[®™©]/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/)
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word)))];
}

function benefitEvidenceBlocks(lines, benefit, productId, allBenefits = [benefit]) {
  const title = cleanText(benefit?.title, 200);
  if (!title || words(title).length === 0) return [];
  const rows = lines.map((raw) => ({
    markedHeading: raw.startsWith("\uE000"),
    headingLevel: raw.startsWith("\uE000") ? Number(raw[1]) : 6,
    text: cleanText(raw.replace(/^\uE000[1-6]/, ""), 1800),
  }));
  const hasSemanticHeadings = rows.some((row) => row.markedHeading);
  const heading = (row) => row.markedHeading || (!hasSemanticHeadings &&
    row.text.length <= 180 && !/[.!?]$/.test(row.text) && words(row.text).length <= 20);
  const normalizeTitle = (value) => cleanText(value, 500).toLocaleLowerCase("en-US").replace(/[®™©]/g, "")
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
  const titleMatchesFor = (row, candidateBenefit) => {
    const normalized = row.text.toLocaleLowerCase("en-US");
    const titleNormalized = normalizeTitle(candidateBenefit?.title ?? "");
    if (!titleNormalized) return false;
    if (normalizeTitle(normalized).includes(titleNormalized)) return true;
    const aliases = CURATED_BENEFIT_HEADING_ALIASES[productId]?.[candidateBenefit?.id] ?? [];
    return aliases.some((pattern) => pattern.test(row.text));
  };
  const titleMatches = (row) => titleMatchesFor(row, benefit);
  const isProductBenefitLabel = (row) => allBenefits.some((candidate) => titleMatchesFor(row, candidate));
  const headings = rows.map((row, index) => heading(row) || (!row.markedHeading && isProductBenefitLabel(row))
    ? index : -1).filter((index) => index >= 0);
  const blocks = [];
  for (const index of headings) {
    const row = rows[index];
    if (!titleMatches(row)) continue;
    const nextHeading = headings.find((candidate) => candidate > index &&
      (!rows[candidate].markedHeading || rows[candidate].headingLevel <= row.headingLevel)) ?? rows.length;
    const childHeading = row.markedHeading ? headings.find((candidate) => candidate > index && candidate < nextHeading &&
      rows[candidate].markedHeading && rows[candidate].headingLevel > row.headingLevel) : null;
    const sectionEnd = childHeading ?? nextHeading;
    const titleOnlyRow = !row.markedHeading && normalizeTitle(row.text) === normalizeTitle(title);
    const section = rows.slice(index + (row.markedHeading || titleOnlyRow ? 1 : 0), Math.min(sectionEnd, index + 25))
      .filter((item) => !item.markedHeading)
      .flatMap((item) => item.text.length > 180 && isProductBenefitLabel(item)
        ? item.text.split(/(?<=[.!?])\s+(?=[A-Z0-9$])/).map((sentence) => cleanText(sentence, 500))
          .filter((sentence) => titleMatchesFor({ ...item, text: sentence }, benefit))
        : [item.text])
      .filter(Boolean);
    for (const passage of section) {
      const clean = cleanText(passage, 1800);
      if (clean && !blocks.includes(clean)) blocks.push(clean);
      if (blocks.length >= 40) break;
    }
    if (blocks.length >= 40) break;
  }
  // A benefit title in prose is its own evidence boundary even when the page also
  // has unrelated semantic headings. Keep only the exact-title sentence.
  if (blocks.length === 0) {
    for (const row of rows) {
      if (row.text.length <= 180 || !titleMatches(row)) continue;
      const matchingSentences = row.text.split(/(?<=[.!?])\s+(?=[A-Z0-9$])/)
        .map((sentence) => cleanText(sentence, 500))
        .filter((sentence) => sentence.length <= 500 && titleMatches({ ...row, text: sentence }));
      for (const sentence of matchingSentences) {
        if (!blocks.includes(sentence)) blocks.push(sentence);
        if (blocks.length >= 8) break;
      }
      if (blocks.length >= 8) break;
    }
  }
  return blocks;
}

function evidenceRef(sourceUrl, contentSha256, capturedAt, quote) {
  const cleanQuote = cleanText(quote, 500);
  const withoutDates = cleanQuote.replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ").replace(/\b\d{1,2}\/\d{1,2}\/20\d{2}\b/g, " ");
  const containsLongNumericIdentifier = (withoutDates.match(/(?:\d[ -]?){8,34}/g) ?? [])
    .some((candidate) => candidate.replace(/\D/g, "").length >= 8);
  return { sourceUrl, contentSha256, capturedAt, quote: containsLongNumericIdentifier ? null : cleanQuote,
    quoteOmitted: containsLongNumericIdentifier ? "long_numeric_identifier_guard" : null };
}

function valueField(candidates, evidenceByCandidate, { normalize = (value) => value, limit = MAX_EVIDENCE_PER_FIELD } = {}) {
  const values = [...new Set(candidates.map(normalize).filter((value) => value !== null && value !== undefined && value !== ""))];
  const support = [];
  const seen = new Set();
  candidates.forEach((raw, index) => {
    const value = normalize(raw);
    if (!values.includes(value)) return;
    for (const evidence of evidenceByCandidate[index] ?? []) {
      const key = value + "\u0000" + evidence.quote;
      if (seen.has(key)) continue;
      seen.add(key);
      support.push({ value, ...evidence });
      if (support.length >= limit) return;
    }
  });
  return values.length === 0
    ? { state: "unknown", value: null, candidates: [], evidence: [], reason: "No exact matching term was found in the current public source text." }
    : values.length === 1
      ? { state: "observed_unconfirmed", value: values[0], candidates: values, evidence: support, reason: "Public issuer text candidate; verify product version and personalized account terms." }
      : { state: "disputed", value: null, candidates: values, evidence: support, reason: "Conflicting values appear in the matched source passages; owner review is required." };
}

function explicitDate(value) {
  const text = String(value ?? "");
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(text);
  const us = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/.exec(text);
  if (iso) return Number.isFinite(Date.parse(iso[0] + "T00:00:00Z")) ? iso[0] : null;
  if (us) {
    const date = new Date(Date.UTC(Number(us[3]), Number(us[1]) - 1, Number(us[2])));
    if (date.getUTCFullYear() !== Number(us[3]) || date.getUTCMonth() !== Number(us[1]) - 1 || date.getUTCDate() !== Number(us[2])) return null;
    return date.toISOString().slice(0, 10);
  }
  return null;
}

function isDateOnly(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(value + "T00:00:00.000Z");
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

function amountCandidates(block, inheritedKind = "unknown") {
  const classified = amountKind(block);
  const kind = inheritedKind === "insurance_limit" ? inheritedKind : classified === "unknown" ? inheritedKind : classified;
  if (!new Set(["statement_credit", "fee_reimbursement", "closed_loop_cash", "service_discount"]).has(kind)) return [];
  return [...block.matchAll(/(?:up to\s*)?\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?![\d,])/gi)].flatMap((match) => {
    const [whole, fraction = ""] = match[1].replaceAll(",", "").split(".");
    const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
    return minor > 0n && minor <= BigInt(Number.MAX_SAFE_INTEGER) ? [minor.toString()] : [];
  });
}

function amountKind(block) {
  const text = block.toLocaleLowerCase("en-US");
  if (/\b(?:insurance|coverage limit|maximum coverage|covered loss|per (?:trip|occurrence|claim)|reimbursement limit)\b/.test(text)) return "insurance_limit";
  if (/\b(?:estimated|annual|yearly|retail) value\b|\bvalue (?:of|with|up to)\b|\bworth\s+\$/.test(text)) return "estimated_value";
  if (/\b(?:miles?|points?|reward units?)\b/.test(text) && !/\b(?:statement|fee) credit\b/.test(text)) return "reward_units";
  if (/\buber cash\b|\b(?:cash|wallet) balance\b/.test(text)) return "closed_loop_cash";
  if (/\b(?:statement credits?|fee credits?|application fee credits?|credits? applied|receive\w*[^.]{0,100}\bcredits?)\b/.test(text)) return "statement_credit";
  if (/\b(?:reimburse\w*|reimbursement)\b/.test(text)) return "fee_reimbursement";
  if ((/\$\s*\d[\d,.]*\s*(?:\/\s*(?:month|mo)\b|off\b)|\b(?:monthly )?bill discount\b/.test(text)) && /\b(?:off|discount)\b/.test(text)) return "service_discount";
  return "unknown";
}

function cadenceCandidate(block) {
  const text = block.toLocaleLowerCase("en-US");
  const matches = [];
  if (/\b(?:per|each|every)\s+(?:calendar\s+)?month|monthly\b|\/\s*(?:month|mo)\b/.test(text)) matches.push("monthly");
  if (/\b(?:per|each|every)\s+quarter|quarterly\b/.test(text)) matches.push("quarterly");
  if (/\b(?:per|each|every)\s+six months|semi[- ]annual(?:ly)?\b/.test(text)) matches.push("semiannual");
  if (/\b(?:per|each|every)\s+(?:calendar\s+)?year|\bannually\b/.test(text)) matches.push("calendar_annual");
  if (/\b(?:per|each)\s+(?:cardmember|account)\s+anniversary\s+year|\bevery\s+account\s+anniversary\s+year\b|\baccount\s+anniversary\b/.test(text)) matches.push("anniversary");
  const years = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  for (const match of text.matchAll(/\bevery\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+years?\b/g)) {
    matches.push(`every_${years[match[1]] ?? Number(match[1])}_years`);
  }
  const month = /\b(?:in|each)\s+(january|february|march|april|may|june|july|august|september|october|november|december)\b/.exec(text);
  if (month) {
    const monthIndex = "january february march april may june july august september october november december".split(" ").indexOf(month[1]) + 1;
    if (monthIndex > 0) matches.push("calendar_month_" + String(monthIndex).padStart(2, "0"));
  }
  if (/\b(?:per|each|every)\s+(?:eligible\s+)?(?:prepaid\s+)?(?:purchase|stay|booking|reservation|transaction|trip)\b/.test(text)) matches.push("per_event");
  return [...new Set(matches)];
}

function fieldEvidence(blocks, sourceUrl, contentSha256, capturedAt, predicate) {
  const candidates = [];
  const evidence = [];
  for (const block of blocks) {
    for (const value of predicate(block)) {
      candidates.push(value);
      evidence.push([evidenceRef(sourceUrl, contentSha256, capturedAt, block)]);
    }
  }
  return valueField(candidates, evidence);
}

function sentenceCandidates(blocks, predicate) {
  return blocks.filter((block) => predicate.test(block)).map((block) => cleanText(block, 500));
}

function evidenceField(items, sourceUrl, contentSha256, capturedAt) {
  const unique = [...new Set(items)].slice(0, MAX_EVIDENCE_PER_FIELD);
  return unique.length === 0
    ? { state: "unknown", value: null, candidates: [], evidence: [], reason: "No exact matching clause was found in the current public source text." }
    : { state: "observed_unconfirmed", value: unique, candidates: unique,
      evidence: unique.map((quote) => evidenceRef(sourceUrl, contentSha256, capturedAt, quote)),
      reason: "Exact source clauses are retained for review; personal eligibility and applicability are unverified." };
}

function minorUnitsFromDecimal(value) {
  const [whole, fraction = ""] = String(value).replaceAll(",", "").split(".");
  const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  return minor > 0n && minor <= BigInt(Number.MAX_SAFE_INTEGER) ? minor.toString() : null;
}

function rewardRateCandidates(sentences) {
  const values = [];
  const unitRate = /\b(\d{1,6}(?:,\d{3})*(?:\.\d{1,4})?)\s*x?\s+(Asia Miles|Status Points|Verizon Dollars|points?|miles?)\s+(?:for\s+)?(?:every|each|per)\s+(?:US\$|\$|USD\s*)(\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)(?:\s*(?:U\.?S\.?\s*)?(?:dollars?|USD))?\b/i;
  const dollarRate = /\b(\d{1,6}(?:,\d{3})*(?:\.\d{1,4})?)\s*x?\s+(Asia Miles|Status Points|Verizon Dollars|points?|miles?)\s+(?:for\s+)?(?:every|each|per)\s+(?:U\.?S\.?\s+)?(?:dollar|USD)\b/i;
  const percentRate = /\b(\d{1,3}(?:\.\d{1,2})?)%\s+(?:in\s+)?(Verizon Dollars|cash back|cashback)\s+(?:for|on)\b/i;
  for (const sentence of sentences) {
    const match = unitRate.exec(sentence) ?? dollarRate.exec(sentence);
    if (match) {
      const spend = match[3] ?? "1";
      const spendMinor = minorUnitsFromDecimal(spend);
      if (spendMinor) {
        const cadences = cadenceCandidate(sentence);
        const cap = /\b(?:up to\s+a\s+)?(?:maximum|max(?:imum)?\s+of)\s+(\d[\d,]*)\s+(?:Asia Miles|Status Points|Verizon Dollars|points?|miles?)\s+(?:per|each)\s+(calendar\s+year|year|month|quarter)\b/i.exec(sentence);
        values.push({
          basis: "units_per_spend",
          unit: cleanText(match[2], 40),
          rewardUnits: match[1].replaceAll(",", ""),
          spendMinor,
          spendCurrency: "USD",
          cadence: /\b(?:each|every)\s+monthly\s+billing cycle\b|\bper month\b|\bmonthly\b/i.test(sentence) ? "monthly"
            : cadences.length === 1 ? cadences[0] : null,
          ...(cap ? { capUnits: cap[1].replaceAll(",", ""), capCadence: cap[2].toLocaleLowerCase("en-US").includes("year") ? "calendar_annual" : cap[2].toLocaleLowerCase("en-US") } : {}),
          scope: cleanText(sentence, 500),
        });
      }
    }
    const percent = percentRate.exec(sentence);
    if (percent) {
      const percentBps = minorUnitsFromDecimal(percent[1]);
      if (percentBps) {
        const cadences = cadenceCandidate(sentence);
        values.push({
          basis: "percent_of_purchase",
          unit: cleanText(percent[2], 40),
          percentBps,
          cadence: cadences.length === 1 ? cadences[0] : null,
          scope: cleanText(sentence, 500),
        });
      }
    }
  }
  return values.filter((value, index, all) => all.findIndex((candidate) => JSON.stringify(candidate) === JSON.stringify(value)) === index);
}

function structuredArrayField(values, sourceUrl, contentSha256, capturedAt, fieldName) {
  const unique = values.filter((value, index, all) => all.findIndex((candidate) => JSON.stringify(candidate) === JSON.stringify(value)) === index);
  return unique.length === 0
    ? { state: "unknown", value: null, candidates: [], evidence: [], reason: `No exact ${fieldName} was found in the matched issuer passage.` }
    : { state: "observed_unconfirmed", value: unique, candidates: unique,
      evidence: unique.map((value) => ({ value, ...evidenceRef(sourceUrl, contentSha256, capturedAt, value.scope ?? "") })),
      reason: "Structured reward rate candidate from an official passage; product applicability and personalized account terms remain unverified." };
}

function effectiveDateField(blocks, kind, sourceUrl, contentSha256, capturedAt) {
  const predicate = kind === "from"
    ? /\b(?:effective\s+(?:as\s+of|beginning|date|on|from)|available\s+beginning|introduced\s+on)\b/i
    : /\b(?:effective\s+through|ends?\s+on|expires?\s+(?:on|after)|valid\s+through)\b/i;
  const matches = [];
  for (const block of blocks) {
    const trigger = predicate.exec(block);
    if (!trigger) continue;
    const tail = block.slice(trigger.index + trigger[0].length);
    const date = explicitDate(tail);
    if (date) matches.push({ date, quote: block });
  }
  return valueField(matches.map((item) => item.date), matches.map((item) => [evidenceRef(sourceUrl, contentSha256, capturedAt, item.quote)]));
}

function contextualAmountKind(text, benefit) {
  const catalogContext = `${benefit?.title ?? ""} ${benefit?.category ?? ""} ${benefit?.description ?? ""}`.toLocaleLowerCase("en-US");
  if (/\$\s*\d/.test(text) && (benefit?.category === "insurance" || /\binsurance\b/.test(catalogContext))) return "insurance_limit";
  const explicit = amountKind(text);
  if (explicit !== "unknown") return explicit;
  if (!/\$\s*\d/.test(text)) return "unknown";
  if (/\bstatement credits?\b|\bfee credits?\b|\bapplication fee credits?\b|\bcredit applied\b|\breimburse\w*\b/.test(catalogContext)) return "statement_credit";
  if (/\buber cash\b|\bclosed[- ]loop cash\b/.test(catalogContext)) return "closed_loop_cash";
  return "unknown";
}

function summarizeBenefitBlocks(blocks, sourceUrl, contentSha256, capturedAt, benefit) {
  const sentences = blocks.flatMap((block) => block.split(/(?<=[.!?])\s+(?=[A-Z0-9$])/).map((part) => cleanText(part, 1800)).filter(Boolean));
  const amountParts = sentences.flatMap((sentence) => sentence.split(/\s+(?:plus|and|or)\s+|[,;]/i)
    .map((part) => cleanText(part, 900)).filter(Boolean)
    .map((part) => ({ text: part, inheritedKind: contextualAmountKind(sentence, benefit) })));
  const amountKinds = fieldEvidence(sentences, sourceUrl, contentSha256, capturedAt, (block) => {
    const kind = contextualAmountKind(block, benefit);
    return kind === "unknown" ? [] : [kind];
  });
  const amountCandidateValues = [];
  const amountCandidateEvidence = [];
  for (const part of amountParts) for (const value of amountCandidates(part.text, part.inheritedKind)) {
    amountCandidateValues.push(value);
    amountCandidateEvidence.push([evidenceRef(sourceUrl, contentSha256, capturedAt, part.text)]);
  }
  const amount = valueField(amountCandidateValues, amountCandidateEvidence);
  const amountScheduleValues = [];
  const amountScheduleEvidence = [];
  const scheduleParts = amountParts.filter((part) => new Set(["statement_credit", "fee_reimbursement", "closed_loop_cash", "service_discount"]).has(part.inheritedKind) &&
    /\$\s*\d/.test(part.text));
  const explicitScheduleCadences = scheduleParts.flatMap((part) => cadenceCandidate(part.text));
  const sectionCadences = [...new Set(sentences.filter((sentence) =>
    !/\b(?:renew(?:al)?|expire\w*|expiration|end date|valid through|redeem by|use by)\b/i.test(sentence))
    .flatMap((sentence) => cadenceCandidate(sentence)))];
  const oneUnambiguousSectionCadence = explicitScheduleCadences.length === 0 && sectionCadences.length === 1
    ? sectionCadences[0] : null;
  for (const sentence of sentences) {
    const parts = sentence.split(/\s+(?:plus|and|or)\s+|[,;]/i).map((part) => cleanText(part, 900)).filter(Boolean);
    const sentenceAmounts = [...sentence.matchAll(/(?:up to\s*)?\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?![\d,])/gi)];
    for (const part of parts) {
      const kind = contextualAmountKind(part, benefit) === "unknown" ? contextualAmountKind(sentence, benefit) : contextualAmountKind(part, benefit);
      if (!new Set(["statement_credit", "fee_reimbursement", "closed_loop_cash", "service_discount"]).has(kind)) continue;
      const matches = [...part.matchAll(/(?:up to\s*)?\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?![\d,])/gi)];
      for (const match of matches) {
        const [whole, fraction = ""] = match[1].replaceAll(",", "").split(".");
        const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
        if (minor <= 0n || minor > BigInt(Number.MAX_SAFE_INTEGER)) continue;
        const frequencies = cadenceCandidate(part);
        const sentenceFrequencies = frequencies.length === 0 ? cadenceCandidate(sentence) : frequencies;
        const cadence = sentenceFrequencies.length === 1 ? sentenceFrequencies[0] : oneUnambiguousSectionCadence;
        const absoluteIndex = sentence.indexOf(part) + match.index;
        const isAlternative = sentenceAmounts.some((candidate) => {
          if (candidate.index === absoluteIndex) return false;
          const between = candidate.index > absoluteIndex
            ? sentence.slice(absoluteIndex + match[0].length, candidate.index)
            : sentence.slice(candidate.index + candidate[0].length, absoluteIndex);
          return /\bor\b/i.test(between);
        });
        const tail = sentence.slice(absoluteIndex + match[0].length);
        const scope = /\boff\s+([^,.;]{1,140})/i.exec(tail)?.[1] ??
          /\bdepending on\s+([^.;]{1,140})/i.exec(tail)?.[1];
        const schedule = { amountMinor: minor.toString(), currency: "USD", kind, cadence,
          ...(scope ? { scope: cleanText(scope, 140) } : {}),
          ...(isAlternative ? { alternative: true } : {}) };
        const key = JSON.stringify(schedule);
        if (!amountScheduleValues.some((item) => JSON.stringify(item) === key)) {
          amountScheduleValues.push(schedule);
          amountScheduleEvidence.push([evidenceRef(sourceUrl, contentSha256, capturedAt, part)]);
        }
      }
    }
  }
  const amountSchedule = amountScheduleValues.length === 0
    ? { state: "unknown", value: null, candidates: [], evidence: [], reason: "No exact monetary credit or cash schedule was found in the matched passage." }
    : { state: "observed_unconfirmed", value: amountScheduleValues, candidates: amountScheduleValues,
      evidence: amountScheduleValues.map((schedule, index) => ({ value: schedule, ...amountScheduleEvidence[index][0] })),
      reason: "Separate source-stated monetary components are retained as a candidate schedule; account applicability remains unverified." };
  const coverageLimitValues = [];
  const coverageLimitEvidence = [];
  for (const sentence of sentences) {
    if (contextualAmountKind(sentence, benefit) !== "insurance_limit") continue;
    for (const match of sentence.matchAll(/(?:up to\s*)?\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?![\d,])/gi)) {
      const [whole, fraction = ""] = match[1].replaceAll(",", "").split(".");
      const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
      if (minor <= 0n || minor > BigInt(Number.MAX_SAFE_INTEGER)) continue;
      const following = sentence.slice(match.index + match[0].length).split("$")[0].match(/^\s*(?:per|a|an|each|\/)[^,.;)]{0,100}/i)?.[0] ?? "";
      const tail = following.match(/\bfor up to \d+ days?\b/i)?.[0] ?? "";
      const unit = following.match(/^\s*(?:per\s+(?:covered\s+)?[\w-]+|(?:a|an|each)\s+[\w-]+|\/\s*[\w-]+)/i)?.[0] ?? "";
      const scope = cleanText(`${unit}${unit && tail ? " " : ""}${tail}`, 120).replace(/\s+(?:and|or)\s*$/i, "");
      const limit = { amountMinor: minor.toString(), currency: "USD", scope: scope || "source scope not stated" };
      if (!coverageLimitValues.some((item) => JSON.stringify(item) === JSON.stringify(limit))) {
        coverageLimitValues.push(limit);
        coverageLimitEvidence.push(evidenceRef(sourceUrl, contentSha256, capturedAt, sentence));
      }
    }
  }
  const coverageLimits = coverageLimitValues.length === 0
    ? { state: "unknown", value: null, candidates: [], evidence: [], reason: "No exact monetary insurance limit was found." }
    : { state: "observed_unconfirmed", value: coverageLimitValues, candidates: coverageLimitValues,
      evidence: coverageLimitEvidence.map((item, index) => ({ value: coverageLimitValues[index], ...item })),
      reason: "Coverage limit amounts are separate from recurring benefit credits and remain subject to policy exclusions." };
  // Renewal and expiry language describes lifecycle, not an allowance reset.
  // Keep it in its dedicated clause fields instead of disputing a monthly or
  // quarterly schedule with an account-anniversary expiry sentence.
  const cadenceSentences = sentences.filter((sentence) =>
    !/\b(?:renew(?:al)?|expire\w*|expiration|end date|valid through|redeem by|use by)\b/i.test(sentence));
  const cadence = fieldEvidence(cadenceSentences, sourceUrl, contentSha256, capturedAt, cadenceCandidate);
  const enrollment = fieldEvidence(sentences, sourceUrl, contentSha256, capturedAt, (block) => {
    const text = block.toLocaleLowerCase("en-US");
    if (/\b(?:no|without)\s+(?:prior\s+)?(?:registration|enrollment|activation)\s+(?:is\s+)?required\b|\bautomatically\s+enrolled\b/.test(text)) return ["not_required"];
    if (/\b(?:must|need to|requires?)\b.{0,100}\b(?:register|enroll|activate|apply)\b|\b(?:registration|enrollment|activation|application)\b.{0,100}\brequired\b/.test(text)) return ["required"];
    return [];
  });
  const merchantConstraints = sentenceCandidates(sentences, /\b(?:participating|eligible merchants?|at participating|book(?:ed|ing)? through|made through|using [A-Z].{0,90} card|account or line|eligible (?:Fios )?service|device purchases?.{0,80}active (?:phone )?lines?)\b/i);
  const eligibility = sentenceCandidates(sentences, /\b(?:primary cardmembers?|eligible cardmembers?|eligible accounts?|cardmembers? in good standing|U\.S\.\s*(?:consumers?|residents?)|business cardmembers?|authorized users?|additional cardmembers?|new enrollees?|Verizon (?:Wireless )?Account (?:Owners?|Managers?)|eligible purchases?)\b/i);
  const exclusions = sentenceCandidates(sentences, /\b(?:not eligible|does not (?:qualify|include|apply)|excluding|excluded|exclusions?|cannot be combined|cash advances?|balance transfers?)\b/i);
  const renewal = sentenceCandidates(sentences, /\b(?:renew(?:al)?|anniversary|account year|cardmember year|each year|automatically renew)\b/i);
  const expiration = sentenceCandidates(sentences, /\b(?:expires?|expiration|end date|valid through|redeem by|use by)\b/i);
  const rewardRate = structuredArrayField(rewardRateCandidates(sentences), sourceUrl, contentSha256, capturedAt, "reward rate");
  return {
    amountKind: amountKinds,
    amountSchedule,
    rewardRate,
    amountMinor: amount,
    coverageLimits,
    currency: amount.state === "unknown"
      ? { state: "unknown", value: null, candidates: [], evidence: [], reason: "No currency is inferred from an issuer text amount." }
      : { state: "observed_unconfirmed", value: "USD", candidates: ["USD"], evidence: amount.evidence, reason: "Dollar symbol in source text; account posting currency remains unverified." },
    cadence,
    enrollmentRequirement: enrollment,
    merchantConstraints: evidenceField(merchantConstraints, sourceUrl, contentSha256, capturedAt),
    eligibility: evidenceField(eligibility, sourceUrl, contentSha256, capturedAt),
    exclusions: evidenceField(exclusions, sourceUrl, contentSha256, capturedAt),
    renewal: evidenceField(renewal, sourceUrl, contentSha256, capturedAt),
    expiration: evidenceField(expiration, sourceUrl, contentSha256, capturedAt),
    // Resolve each effective date within its sentence. A clause such as
    // “expires on account anniversary” must not borrow the next date in the
    // same source paragraph when its own date is unstated.
    effectiveFrom: effectiveDateField(sentences, "from", sourceUrl, contentSha256, capturedAt),
    effectiveTo: effectiveDateField(sentences, "to", sourceUrl, contentSha256, capturedAt),
    applicability: { state: "unknown", value: null, candidates: [], evidence: [], reason: "Public product text cannot establish personalized account or household eligibility." },
  };
}

/** Extract source-linked candidates. Capture time is never treated as an effective date. */
export function extractIssuerBenefitIntelligence({
  sourceText, sourceUrl, issuerId, productId, benefits, capturedAt, contentSha256 = null, discoveredFromUrl = null,
}) {
  const url = validHttpsUrl(sourceUrl);
  const discoveredFrom = discoveredFromUrl === null ? null
    : typeof discoveredFromUrl === "string" ? normalizedSourceCandidate(discoveredFromUrl) : null;
  if (!url || typeof issuerId !== "string" || !isIssuerBenefitSourceUrl(url.toString(), issuerId) || typeof productId !== "string" ||
      (discoveredFromUrl !== null && (!discoveredFrom || !isIssuerBenefitSourceUrl(discoveredFrom.toString(), issuerId))) ||
      typeof capturedAt !== "string" || !Number.isFinite(Date.parse(capturedAt)) ||
      !Array.isArray(benefits) || benefits.length > MAX_BENEFITS) throw new TypeError("issuer_snapshot_input_invalid");
  const normalized = typeof sourceText === "string" ? sourceText.normalize("NFKC") : "";
  if (!normalized.trim()) throw new RangeError("issuer_text_empty");
  if (normalized.length > MAX_SOURCE_CHARS) throw new RangeError("issuer_text_size_invalid");
  const normalizedTextSha256 = createHash("sha256").update(normalized, "utf8").digest("hex");
  const sha256 = contentSha256 ?? normalizedTextSha256;
  if (typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256)) throw new TypeError("issuer_content_hash_invalid");
  const lines = normalized.split(/\r?\n/).map((line) => cleanText(line, 1800)).filter(Boolean);
  const candidates = benefits.flatMap((benefit) => {
    if (!benefit || typeof benefit.id !== "string" || typeof benefit.title !== "string") return [];
      const blocks = benefitEvidenceBlocks(lines, benefit, productId, benefits);
    return [{
      benefitId: cleanText(benefit.id, 100),
      title: cleanText(benefit.title, 200),
      state: blocks.length ? "source_match_unconfirmed" : "no_source_match",
      matchedPassageCount: blocks.length,
      terms: summarizeBenefitBlocks(blocks, url.toString(), sha256, capturedAt, benefit),
    }];
  });
  return Object.freeze({
    version: ISSUER_BENEFIT_INTELLIGENCE_VERSION,
    issuerId,
    productId,
    source: { url: url.toString(), contentSha256: sha256, normalizedTextSha256, capturedAt, sourceAsOf: null,
      discoveredFromUrl: discoveredFrom?.toString() ?? null,
      effectiveDatePolicy: "explicit_source_dates_only", mediaType: "text/plain" },
    candidates,
    coverage: {
      status: "partial",
      matchedBenefits: candidates.filter((candidate) => candidate.matchedPassageCount > 0).length,
      totalCatalogBenefits: candidates.length,
      note: "A matched public passage is not a complete issuer benefit catalog or personalized account term.",
    },
  });
}

/** Resolve source versions only when their effective dates are explicit and non-overlapping. */
export function resolveIssuerBenefitField(versions, asOf, { freshnessDays = 45 } = {}) {
  if (!isDateOnly(asOf) || !Array.isArray(versions) ||
      !Number.isInteger(freshnessDays) || freshnessDays < 1 || freshnessDays > 366) {
    return { state: "unknown", value: null, reason: "Invalid terms resolution input." };
  }
  const relevant = versions.filter((version) => version && (!version.effectiveFrom || isDateOnly(version.effectiveFrom)) &&
    (!version.effectiveTo || isDateOnly(version.effectiveTo)) && (version.effectiveFrom || version.effectiveTo) &&
    (!version.effectiveFrom || version.effectiveFrom <= asOf) && (!version.effectiveTo || version.effectiveTo >= asOf));
  if (relevant.length === 0) return { state: "unknown", value: null, reason: "No explicitly effective source version covers this date." };
  if (relevant.length > 1) return { state: "disputed", value: null, reason: "Multiple explicitly effective source versions overlap." };
  const current = relevant[0];
  const field = current.field ?? { state: current.status === "disputed" ? "disputed" : "observed_unconfirmed", value: current.value };
  if (field.state === "disputed" || current.status === "disputed") return { state: "disputed", value: null, reason: "The selected source version contains conflicting terms." };
  if (field.state !== "observed_unconfirmed") return { state: "unknown", value: null, reason: "This source version has no usable value." };
  const captured = Date.parse(current.capturedAt ?? current.provenance?.capturedAt);
  const target = Date.parse(asOf + "T23:59:59.999Z");
  const ageDays = Math.floor((target - captured) / 86_400_000);
  if (!Number.isFinite(captured) || ageDays < 0 || ageDays > freshnessDays) {
    return { state: "stale", value: null, reason: "The explicitly effective terms evidence is outside the freshness window." };
  }
  return { state: "observed_unconfirmed", value: field.value,
    reason: "Sourced candidate only; owner account eligibility and term confirmation remain outstanding." };
}
