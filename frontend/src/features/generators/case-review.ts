import { markScenarioDuplicates } from "../../lib/legacy/qa-workspace.mjs";
import type { GeneratedCase } from "../../lib/legacy/qa-workspace.mjs";

export type ReviewCase = GeneratedCase & { caseIndex: number };

/** Split marked candidates into the visible review list and the repeated
 * cases hidden by default. Restoring a repeat must preserve the selection
 * the user explicitly chose for the original case. */
export function buildCaseReview(
  cases: GeneratedCase[],
  existing: Pick<GeneratedCase, "titulo" | "passos" | "esperado">[],
  keptDuplicates: ReadonlySet<number>
): { available: ReviewCase[]; hidden: ReviewCase[] } {
  const available: ReviewCase[] = [];
  const hidden: ReviewCase[] = [];
  markScenarioDuplicates(cases, existing).forEach((item, caseIndex) => {
    const row = { ...item, caseIndex };
    if (item.duplicate && !keptDuplicates.has(caseIndex)) {
      hidden.push(row);
      return;
    }
    available.push({
      ...row,
      selected: item.duplicate ? cases[caseIndex]?.selected !== false : item.selected
    });
  });
  return { available, hidden };
}

/** Feedback after the atomic attach RPC, including cases the server already had. */
export function attachResultMessage(
  inserted: number,
  skipped: number,
  warnings: readonly string[] = []
): string {
  const warningText = warnings.length ? " Atenção: " + warnings.join(" | ") : "";
  return inserted > 0
    ? inserted + " cenário(s) anexado(s) à TF. Todos começam não executados." +
      (skipped > 0 ? " " + skipped + " já existia(m) e não foi(ram) duplicado(s)." : "") +
      warningText
    : "Nenhum cenário novo foi anexado: " + skipped +
      " já existia(m) na TF. Revise os casos repetidos antes de tentar novamente." +
      warningText;
}
