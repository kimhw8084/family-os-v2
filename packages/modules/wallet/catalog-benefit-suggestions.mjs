/**
 * Extract only a narrowly stated recurring statement-credit cap from the pinned
 * community catalog. The result is a review hint, never an account term.
 */
export function parseCatalogBenefitTermSuggestion(description) {
  if (typeof description !== "string" || description.length > 500) return null;
  const text = description.normalize("NFKC").replace(/\s+/g, " ").trim();
  const amounts = [...text.matchAll(/\$\s?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)/g)];
  const candidates = [];
  for (const amount of amounts) {
    const start = Math.max(text.lastIndexOf(".", amount.index), text.lastIndexOf("!", amount.index), text.lastIndexOf("?", amount.index), text.lastIndexOf(";", amount.index)) + 1;
    const boundaries = [".", "!", "?", ";"].map((mark) => text.indexOf(mark, amount.index + amount[0].length)).filter((index) => index >= 0);
    const end = boundaries.length > 0 ? Math.min(...boundaries) : text.length;
    const rawSentence = text.slice(start, end);
    const sentence = rawSentence.trim();
    const localIndex = amount.index - start - (rawSentence.length - rawSentence.trimStart().length);
    if (!/\bstatement credits?\b/i.test(sentence) || localIndex < 0) continue;

    const cadenceNames = new Set();
    const afterAmount = sentence.slice(localIndex + amount[0].length);
    const directCadence = /^\s*(?:(?:per|each|every)\s+)?(calendar\s+year|month(?:ly)?|quarter(?:ly)?|semi[ -]?annual(?:ly)?)(?=\b|\s|$)/i.exec(afterAmount);
    if (directCadence) cadenceNames.add(mapCadence(directCadence[1]));

    const creditCadence = /^\s*(?:in\s+)?statement credits?\s+(?:per|each|every)\s+(calendar\s+year|month|quarter)\b/i.exec(afterAmount);
    if (creditCadence) cadenceNames.add(mapCadence(creditCadence[1]));

    const statementCreditsAfterAmount = /\bstatement credits?\b/i.test(afterAmount);
    const beforeAmount = sentence.slice(0, localIndex);
    const recurringBeforeAmount = /\b(?:per|each|every)\s+(calendar\s+year|month|quarter)\b[^.;]{0,80}$/i.exec(beforeAmount);
    if (statementCreditsAfterAmount && recurringBeforeAmount) cadenceNames.add(mapCadence(recurringBeforeAmount[1]));

    if (cadenceNames.size !== 1) continue;
    const amountText = amount[1].replaceAll(",", "");
    const [whole, fraction = ""] = amountText.split(".");
    const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
    if (minor <= 0n || minor > BigInt(Number.MAX_SAFE_INTEGER)) continue;
    candidates.push({ cap: `${(minor / 100n).toString()}.${(minor % 100n).toString().padStart(2, "0")}`, cadence: [...cadenceNames][0], capMinor: Number(minor), amountIndex: amount.index });
  }

  if (candidates.length !== 1) return null;
  const selected = candidates[0];
  const otherAmounts = amounts.filter((amount) => amount.index !== selected.amountIndex);
  if (otherAmounts.some((amount) => {
    if (amount.index > selected.amountIndex) return true;
    const toCandidate = text.slice(amount.index + amount[0].length, selected.amountIndex);
    const comma = toCandidate.indexOf(",");
    const heading = toCandidate.slice(0, comma);
    return comma < 0 || comma > 50 || /[.!?;]/.test(heading) || !/\bcredit\b/i.test(heading);
  })) return null;
  const { amountIndex: _amountIndex, ...suggestion } = selected;
  return { ...suggestion, source: "explicit_recurring_statement_credit_in_public_snapshot" };
}

function mapCadence(value) {
  const normalized = value.toLowerCase().replaceAll(" ", "");
  if (normalized.includes("calendar")) return "calendar_annual";
  if (normalized.includes("quarter")) return "quarterly";
  if (normalized.includes("semi")) return "semiannual";
  return "monthly";
}
