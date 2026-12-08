import {describe,it,expect} from "vitest";
import {parseEvidenceRefs,groundGeneratedCase,annotateGroundedCases}
 from "../src/features/generators/case-grounding";
import type {TfFact} from "../src/features/generators/tf-dossier";
import type {TfDossier} from "../src/features/generators/tf-dossier";
import type {GeneratedCase} from "../src/lib/legacy/qa-workspace.mjs";

const fact=(id:string,quote:string,patch:Partial<TfFact>={}):TfFact=>({
 id,source:"TF",sourceId:"task",line:1,category:"regra",quote,
 canonicalKey:quote.toLowerCase(),entities:[],numbers:[],requirementIds:[],
 approved:true,origins:[{source:"TF",sourceId:"task",label:"TF:1",line:1}],...patch
});
const dossierOf=(facts:TfFact[]):TfDossier=>({
 facts,factsById:new Map(facts.map(item=>[item.id,item])),
 bySource:new Map([["task",facts]]),warnings:[],restrictions:"",truncated:0
});
const caseOf=(patch:Partial<GeneratedCase>={}):GeneratedCase=>({
 source_index:1,titulo:"Validar bloqueio de troca",passos:"1. Abrir o pedido.",
 esperado:"O sistema bloqueia a troca.",observacoes:"",selected:true,...patch
});
const SUPPORTED=
 "O sistema bloqueia a troca em até 3 dias úteis com desconto de 20% no pedido 12345.";

describe("Fase 1 RAG — parser de Evidências",()=>{
 it("extrai IDs normalizados de uma lista entre colchetes",()=>{
  expect(parseEvidenceRefs("[F-001, F-007]")).toEqual(["F-001","F-007"]);
  expect(parseEvidenceRefs("F-1 e F-12")).toEqual(["F-001","F-012"]);
 });
 it("tolera prosa misturada e trata SEM COBERTURA como ausência de lastro",()=>{
  expect(parseEvidenceRefs("Fatos: F-003 e F-004 conforme a fonte."))
   .toEqual(["F-003","F-004"]);
  expect(parseEvidenceRefs("[SEM COBERTURA]")).toEqual([]);
  expect(parseEvidenceRefs("")).toEqual([]);
 });
});
describe("Fase 1 RAG — grounding de casos gerados",()=>{
 it("reprova caso sem seção de evidências",()=>{
  const result=groundGeneratedCase(caseOf({evidencias:[]}),
   [fact("F-001",SUPPORTED)]);
  expect(result.issues.map(issue=>issue.kind)).toContain("missing_evidence");
  expect(result.ok).toBe(false);
 });
 it("reprova IDs de fatos inexistentes no conjunto enviado",()=>{
  const result=groundGeneratedCase(caseOf({evidencias:["F-001","F-099"]}),
   [fact("F-001",SUPPORTED)]);
  expect(result.issues.some(issue=>issue.kind==="unknown_evidence"&&
   issue.detail.includes("F-099"))).toBe(true);
  expect(result.evidenceIds).toEqual(["F-001","F-099"]);
 });
 it("aceita caso cujos números e entidades aparecem nos fatos citados",()=>{
  const result=groundGeneratedCase(caseOf({
   titulo:"Bloquear troca em até 3 dias com desconto de 20%",
   passos:"1. Abrir o pedido 12345.\n2. Aplicar desconto de 20%.\n3. Confirmar.",
   esperado:"O sistema bloqueia a troca em até 3 dias úteis.",
   evidencias:["F-001"]
  }),[fact("F-001",SUPPORTED)]);
  expect(result.issues).toEqual([]);
  expect(result.ok).toBe(true);
 });
 it("marca número sem lastro nos fatos citados",()=>{
  const result=groundGeneratedCase(caseOf({
   passos:"1. Aplicar desconto de 45%.\n2. Confirmar.",
   evidencias:["F-001"]
  }),[fact("F-001",SUPPORTED)]);
  expect(result.issues.some(issue=>issue.kind==="ungrounded_numbers"&&
   issue.detail.includes("45%"))).toBe(true);
 });
 it("marca caminho de tela sem lastro nos fatos citados",()=>{
  const result=groundGeneratedCase(caseOf({
   passos:"1. Acesse **Financeiro >> Estornos**.\n2. Confirme.",
   evidencias:["F-001"]
  }),[fact("F-001",SUPPORTED)]);
  expect(result.issues.some(issue=>issue.kind==="ungrounded_entities"&&
   issue.detail.includes("Financeiro >> Estornos"))).toBe(true);
 });
 it("sinaliza baixa relação lexical com os fatos citados",()=>{
  const result=groundGeneratedCase(caseOf({
   titulo:"Configurar sincronização remota do terminal",
   passos:"1. Conectar o terminal remoto via docking station.\n2. Iniciar a sincronização.",
   esperado:"A sincronização remota do terminal conclui.",
   evidencias:["F-001"]
  }),[fact("F-001",SUPPORTED)]);
  expect(result.issues.map(issue=>issue.kind)).toContain("low_relevance");
 });
 it("recupera evidências do texto de observações quando o campo estruturado falta",()=>{
  const result=groundGeneratedCase(caseOf({
   evidencias:undefined,
   observacoes:"Evidências:\n[F-002]\n\nOrigem na TF:\nCorreção"
  }),[fact("F-002",SUPPORTED)]);
  expect(result.evidenceIds).toEqual(["F-002"]);
  expect(result.issues.map(issue=>issue.kind)).not.toContain("missing_evidence");
 });
 it("anota sem apagar: casos problemáticos ficam visíveis e desmarcados",()=>{
  const dossier=dossierOf([fact("F-001",SUPPORTED)]);
  const clean=caseOf({titulo:"Bloquear troca em até 3 dias",
   evidencias:["F-001"]});
  const broken=caseOf({source_index:2,titulo:"Validar estorno remoto",
   passos:"1. Abrir **Financeiro >> Estornos**.",evidencias:[]});
  const output=annotateGroundedCases([clean,broken],dossier);
  expect(output).toHaveLength(2);
  expect(output[0].selected).not.toBe(false);
  expect(output[0].grounding).toEqual([]);
  expect(output[1].selected).toBe(false);
  expect(output[1].grounding?.length).toBeGreaterThan(0);
  expect(output[1].titulo).toBe("Validar estorno remoto");
 });
});
