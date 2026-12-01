import type { VerifiedFact } from "../generators/semantic-context";
import type { DraftRequirement } from "../../lib/legacy/qa-requirements.mjs";

/** Only these NVIDIA classifications may become a registered requirement.
 * Everything else (context, metadata, narrative, results) stays as evidence
 * for review and is never silently promoted to RF/RNF/RN/CA.
 */
export const REQUIREMENT_CATEGORIES = ["rf", "rnf", "rn", "ca"] as const;
export type RequirementCategory = typeof REQUIREMENT_CATEGORIES[number];

const CATEGORY_SET = new Set<string>(REQUIREMENT_CATEGORIES);
const TYPE_BY_CATEGORY: Record<RequirementCategory, string> = {
  rf: "RF", rnf: "RNF", rn: "RN", ca: "CA"
};

export function isRequirementCategory(value: string): value is RequirementCategory {
  return CATEGORY_SET.has(value);
}

export type ExistingRequirement = {
  codigo?: string; descricao?: string; estado?: string;
};
export type ExtractedRequirement = DraftRequirement & {
  category: RequirementCategory;
  quote: string;
  provenance: string;
};

const tidy = (value: string) => String(value ?? "").replace(/\r\n?/g, "\n").trim();
const key = (value: string) => tidy(value).normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

function titleFrom(quote: string) {
  const text = tidy(quote).replace(/\s+/g, " ")
    .replace(/^(?:RF|RNF|RN|CA)\s*[-:]?\s*\d{1,4}\s*[:.)\-]?\s*/i, "")
    .split(/(?<=[.!?])\s+/)[0].replace(/[:;.]\s*$/, "").trim();
  return (text.length >= 3 ? text.slice(0, 110) : "Requisito a revisar");
}

/** Builds reviewable drafts exclusively from literal, source-verified quotes.
 * The original quote is preserved as description and provenance; no local
 * inference may add behaviour, codes or acceptance criteria.
 */
export function draftsFromVerifiedFacts(facts: VerifiedFact[], {
  existing = []
}: { existing?: ExistingRequirement[] } = {}) {
  const requirements = facts.filter(
    (fact): fact is VerifiedFact & { category: RequirementCategory } =>
      isRequirementCategory(fact.category)
  );
  const discarded = facts.filter(fact => !isRequirementCategory(fact.category));
  const used = new Set(existing.map(item => String(item.codigo ?? "").toUpperCase()).filter(Boolean));
  const explicit = new Map<string, string>();
  const normalized = new Map<string, string>();
  for (const fact of requirements) {
    normalized.set(key(fact.quote), key(fact.quote));
    for (const match of fact.quote.matchAll(/\b(RF|RNF|RN|CA)[-\s]?(\d{1,4})\b/gi)) {
      const code = match[1].toUpperCase() + "-" + String(Number(match[2])).padStart(3, "0");
      used.add(code);
      explicit.set(key(fact.quote), code);
    }
  }
  const active = new Set(existing.filter(item => item.estado !== "arquivado")
    .map(item => key(item.descricao ?? "")));
  const seen = new Set<string>();
  const seenCodes = new Set<string>();
  const knownCodes = new Set(existing.map(item => String(item.codigo ?? "").toUpperCase()));
  const next = (type: string) => {
    let number = 1;
    while (used.has(type + "-" + String(number).padStart(3, "0"))) number++;
    const code = type + "-" + String(number).padStart(3, "0");
    used.add(code);
    return code;
  };
  const drafts: ExtractedRequirement[] = [];
  for (const fact of requirements) {
    const type = TYPE_BY_CATEGORY[fact.category];
    const quote = tidy(fact.quote).slice(0, 4000);
    const fingerprint = key(quote);
    const code = explicit.get(fingerprint) ?? next(type);
    seenCodes.add(code);
    const duplicate = knownCodes.has(code) || active.has(fingerprint) || seen.has(fingerprint);
    seen.add(fingerprint);
    drafts.push({
      category: fact.category,
      quote,
      provenance: "[" + fact.source + "-L" + fact.line + "; " + fact.category + "] " + quote,
      codigo: code,
      tipo: type,
      titulo: titleFrom(quote),
      descricao: quote,
      criterios_aceite: "",
      origem_trecho: ("[" + fact.source + "-L" + fact.line + "; " + fact.category + "] " + quote).slice(0, 1200),
      estado: "rascunho",
      ordem: drafts.length + 1,
      suggested: false,
      duplicate,
      selected: !duplicate
    });
  }
  return { drafts, discarded };
}
