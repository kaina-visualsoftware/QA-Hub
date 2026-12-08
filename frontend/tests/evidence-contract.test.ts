import {describe,it,expect} from "vitest";
import {
 parseGeneratedCases,hasCompleteGeneratedCase,validateReviewedCases
} from "../src/lib/legacy/qa-workspace.mjs";
import {caseAsMarkdown,applyCaseRevision} from "../src/features/generators/targeted-revision";

const markdown=[
 "## Cenário 01 — Bloquear troca com nota emitida",
 "### Cenário","Impedir a troca depois da emissão da nota.",
 "### Evidências","[F-001, F-007]",
 "### Passos","1. Abrir o pedido.\n2. Solicitar a troca.",
 "### Resultado esperado","- O sistema bloqueia a troca."
].join("\n");

describe("Fase 1 RAG — seção Evidências no parser de casos",()=>{
 it("extrai a lista de fatos citados e preserva no texto de origem",()=>{
  const [parsed]=parseGeneratedCases(markdown);
  expect(parsed.evidencias).toEqual(["F-001","F-007"]);
  expect(parsed.observacoes).toContain("Evidências");
  expect(parsed.observacoes).toContain("F-001");
  expect(hasCompleteGeneratedCase(parsed)).toBe(true);
 });
 it("é tolerante: ausência da seção não quebra o caso",()=>{
  const without=[
   "## Cenário 02 — Sem seção de evidências",
   "### Passos","1. Abrir o pedido.",
   "### Resultado esperado","- O pedido abre."
  ].join("\n");
  const [parsed]=parseGeneratedCases(without);
  expect(parsed.evidencias).toEqual([]);
  expect(parsed.observacoes).not.toContain("Evidências");
 });
 it("trata [SEM COBERTURA] como ausência de lastro, sem inventar IDs",()=>{
  const uncovered=[
   "## Cenário 03 — Caso sem suporte",
   "### Evidências","[SEM COBERTURA]",
   "### Passos","1. Abrir o pedido.",
   "### Resultado esperado","- O pedido abre."
  ].join("\n");
  const [parsed]=parseGeneratedCases(uncovered);
  expect(parsed.evidencias).toEqual([]);
  expect(parsed.observacoes).toContain("SEM COBERTURA");
 });
 it("não envia campos estruturados ao salvar: evidências ficam no texto de origem",()=>{
  const [parsed]=parseGeneratedCases(markdown);
  const saved=validateReviewedCases([parsed])[0] as Record<string,unknown>;
  expect(saved).not.toHaveProperty("evidencias");
  expect(String(saved.observacoes)).toContain("Evidências");
 });
 it("ida e volta pela revisão de um caso preserva as evidências",()=>{
  const [parsed]=parseGeneratedCases(markdown);
  const roundtrip=parseGeneratedCases(caseAsMarkdown(parsed));
  expect(roundtrip).toHaveLength(1);
  expect(roundtrip[0].evidencias).toEqual(["F-001","F-007"]);
  const revised=applyCaseRevision(parsed,caseAsMarkdown({
   ...parsed,titulo:"Bloquear troca com nota emitida"
  }));
  expect(revised.evidencias).toEqual(["F-001","F-007"]);
  expect(revised.titulo).toBe("Bloquear troca com nota emitida");
 });
});
