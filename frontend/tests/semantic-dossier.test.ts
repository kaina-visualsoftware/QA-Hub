import {describe,it,expect} from "vitest";
import type {Task} from "../src/lib/contracts";
import {planScenarioSources} from "../src/features/generators/case-source-plan";
import type {CaseRequirement} from "../src/features/generators/case-source-plan";
import {buildTfDossier,renderDossier,factChipLabel} from "../src/features/generators/tf-dossier";
import {buildTestSemanticText,needsTestSemanticExtraction,
 semanticDossierInput,TEST_SEMANTIC_TASK_LIMIT} from "../src/features/generators/semantic-dossier";
import type {SemanticCoverage,VerifiedFact} from "../src/features/generators/semantic-context";

const baseTask=(patch:Partial<Task>={}):Task=>({
 id:"22222222-2222-4222-8222-222222222222",
 titulo:"Troca com nota emitida",codigo:"67866",sistema:"Vendas",versao:"12.08",
 tipo_teste:"BUILD",
 descricao:"O cliente não consegue trocar o item após a emissão da nota fiscal.",
 explicacao:"Antes, a troca era liberada mesmo com a nota emitida.",
 causa:"A regra de bloqueio não era aplicada no fechamento.",
 correcao:"Agora o sistema impede a troca quando a nota já foi emitida.",
 conclusao:"Bloqueio aplicado com sucesso.",observacoes:"",
 ambiente:"Homologação",base_teste:"",...patch
}) as Task;
const requirement=(patch:Partial<CaseRequirement>={}):CaseRequirement=>({
 id:"r1",codigo:"RF-09",titulo:"Prazo de troca",
 descricao:"A troca deve ocorrer em até 3 dias úteis após a compra.",
 criterios_aceite:"O sistema libera a troca dentro do prazo.",estado:"aprovado",...patch
});
const coverage=(patch:Partial<SemanticCoverage>={}):SemanticCoverage=>({
 totalChunks:1,analyzedChunks:1,failedChunks:0,totalFacts:1,unverifiedQuotes:0,
 requirementIds:[],coveredIds:[],missingIds:[],budgetOmissions:0,selectedFacts:1,...patch
});
const verified=(quote:string,patch:Partial<VerifiedFact>={}):VerifiedFact=>({
 category:"regra",quote,summary:"",chunkId:"TF-001",source:"TF",line:1,...patch
});

describe("Fase 3 RAG — texto semântico do modo teste",()=>{
 it("monta o texto com TF, requisitos, anexos e documentos, sem casos existentes nem instruções",()=>{
  const req=requirement();
  const plan=planScenarioSources({task:baseTask(),requirements:[req],
   files:[{id:"f1",tipo_fonte:"arquivo",nome_arquivo:"log.txt",
    texto_extraido:"Erro 500 ao concluir a troca."}],
   documents:[{id:"d1",titulo:"Manual",conteudo:"O bloqueio ocorre após a nota."}],
   scenarios:[{id:"c1",tarefa_id:"t1",user_id:"u1",ordem:1,titulo:"Caso antigo",
    passos:"Passo",esperado:"Resultado",obtido:"Obtido",observacoes:"Obs",status:"aprovado"}],
   instructions:"Cobrir apenas o fluxo principal."});
  const text=buildTestSemanticText(plan);
  expect(text.sources).toBe(4);
  expect(text.task).toContain("## FONTE: Detalhamento da TF");
  expect(text.task).toContain("## FONTE: Anexo: log.txt");
  expect(text.task).toContain("## FONTE: Documento: Manual");
  expect(text.task).not.toContain("Caso antigo");
  expect(text.task).not.toContain("Cobrir apenas o fluxo principal");
  expect(text.requirements).toContain("## FONTE: Requisito RF-09");
  expect(text.requirements).toContain("3 dias úteis");
  expect(text.task).not.toContain("3 dias úteis");
 });
 it("ativa a análise por tamanho ou quantidade de fontes, sem esconder o motivo",()=>{
  expect(needsTestSemanticExtraction({task:"x".repeat(30001),requirements:"",sources:1}))
   .toBe(true);
  expect(needsTestSemanticExtraction({task:"x",requirements:"y".repeat(20001),sources:1}))
   .toBe(true);
  expect(needsTestSemanticExtraction({task:"x",requirements:"",sources:4})).toBe(true);
  expect(needsTestSemanticExtraction({task:"x",requirements:"y",sources:3})).toBe(false);
 });
 it("preserva a TF longa inteira no texto semântico, sem cortar no orçamento antigo",()=>{
  const lines=Array.from({length:900},(_,index)=>
   "Regra "+index+": o sistema deve registrar o evento de auditoria número "+index+".");
  const plan=planScenarioSources({task:baseTask({descricao:lines.join("\n")})});
  const text=buildTestSemanticText(plan);
  expect(text.task.length).toBeGreaterThan(TEST_SEMANTIC_TASK_LIMIT);
  expect(text.task).toContain("Regra 899:");
  expect(needsTestSemanticExtraction(text)).toBe(true);
 });
});

describe("Fase 3 RAG — ponte das citações verificadas para o dossiê",()=>{
 it("localiza a citação na fonte real, calcula a linha e preserva a proveniência",()=>{
  const req=requirement();
  const plan=planScenarioSources({task:baseTask(),requirements:[req]});
  const quote="A troca deve ocorrer em até 3 dias úteis após a compra.";
  const input=semanticDossierInput({plan,requirements:[req],
   facts:[verified(quote,{source:"REQ",chunkId:"REQ-001"})],
   coverage:coverage()});
  expect(input.unlocated).toBe(0);
  expect(input.facts).toHaveLength(1);
  expect(input.facts[0].sourceId).toBe("req:r1");
  expect(input.facts[0].label).toBe("RF-09");
  expect(input.facts[0].requirementIds).toEqual(["RF-09"]);
  expect(input.facts[0].approved).toBe(true);
  expect(input.facts[0].line).toBe(3);
  const source=plan.sources.find(item=>item.id==="req:r1")!;
  expect(source.text.split("\n")[input.facts[0].line-1]).toContain("3 dias úteis");
 });
 it("nunca aceita citação que não coincide exatamente com a fonte",()=>{
  const plan=planScenarioSources({task:baseTask()});
  const input=semanticDossierInput({plan,
   facts:[verified("O cliente consegue trocar após a nota.")],
   coverage:coverage()});
  expect(input.facts).toHaveLength(0);
  expect(input.unlocated).toBe(1);
 });
 it("remove cabeçalho de fonte da citação e deduplica a mesma fonte",()=>{
  const plan=planScenarioSources({task:baseTask()});
  const quote="O cliente não consegue trocar o item após a emissão da nota fiscal.";
  const input=semanticDossierInput({plan,
   facts:[verified("## FONTE: Detalhamento da TF\n"+quote),
    verified(quote,{category:"contexto"})],
   coverage:coverage()});
  expect(input.facts).toHaveLength(1);
  expect(input.facts[0].quote).toBe(quote);
 });
});

describe("Fase 3 RAG — fusão determinística + semântica no dossiê",()=>{
 it("soma a citação verificada sem duplicar o fato determinístico igual",()=>{
  const plan=planScenarioSources({task:baseTask()});
  const quote="O cliente não consegue trocar o item após a emissão da nota fiscal.";
  const input=semanticDossierInput({plan,facts:[verified(quote)],
   coverage:coverage()});
  const dossier=buildTfDossier({plan,semantic:input});
  const matches=dossier.facts.filter(fact=>fact.quote===quote);
  expect(matches).toHaveLength(1);
  expect(matches[0].extraction).toBe("deterministic");
  expect(matches[0].origins.length).toBe(1);
  expect(dossier.semanticFacts).toBe(0);
 });
 it("marca um fato exclusivamente semântico como IA verificada no dossiê e nos chips",()=>{
  const plan=planScenarioSources({task:baseTask()});
  const quote="O cliente não consegue trocar o item após a emissão da nota fiscal.\n\n"+
   "Funcionamento atual: Antes, a troca era liberada mesmo com a nota emitida.";
  const input=semanticDossierInput({plan,facts:[verified(quote)],
   coverage:coverage()});
  expect(input.facts).toHaveLength(1);
  const dossier=buildTfDossier({plan,semantic:input});
  const fact=dossier.facts.find(item=>item.quote===quote)!;
  expect(fact.extraction).toBe("semantic");
  expect(dossier.semanticFacts).toBe(1);
  expect(renderDossier(dossier)).toContain("citação verificada por IA");
  expect(factChipLabel(fact)).toContain("IA verificada");
 });
 it("mantém os fatos determinísticos quando a análise semântica falha",()=>{
  const plan=planScenarioSources({task:baseTask()});
  const before=buildTfDossier({plan});
  const failed=semanticDossierInput({plan,facts:[],coverage:coverage({
   totalChunks:3,analyzedChunks:1,failedChunks:2,unverifiedQuotes:4,
   selectedFacts:0,budgetOmissions:2})});
  const after=buildTfDossier({plan,semantic:failed});
  expect(after.facts.map(fact=>fact.id+fact.quote))
   .toEqual(before.facts.map(fact=>fact.id+fact.quote));
  expect(after.warnings.some(warning=>warning.includes("2 de 3 bloco(s)")))
   .toBe(true);
  expect(after.warnings.some(warning=>warning.includes("4 citação(ões)")))
   .toBe(true);
  expect(after.warnings.some(warning=>warning.includes("2 fato(s) semânticos")))
   .toBe(true);
 });
 it("avisa quando a análise semântica não foi aprovada e não inclui citações",()=>{
  const plan=planScenarioSources({task:baseTask()});
  const quote="O cliente não consegue trocar o item após a emissão da nota fiscal.";
  const input=semanticDossierInput({plan,facts:[verified(quote)],
   coverage:coverage(),pendingReview:true});
  const dossier=buildTfDossier({plan,semantic:input});
  expect(dossier.facts.some(fact=>fact.extraction==="semantic")).toBe(false);
  expect(dossier.warnings.some(warning=>
   warning.includes("não foi concluída e aprovada"))).toBe(true);
 });
 it("avisa bloco analisado sem citação verificável sem contar duas vezes",()=>{
  const plan=planScenarioSources({task:baseTask()});
  const input=semanticDossierInput({plan,facts:[],coverage:coverage({
   totalChunks:2,analyzedChunks:2,failedChunks:2,selectedFacts:0})});
  const dossier=buildTfDossier({plan,semantic:input});
  expect(dossier.warnings.some(warning=>
   warning.includes("2 bloco(s) analisados não retornaram"))).toBe(true);
  expect(dossier.warnings.some(warning=>warning.includes("bloco(s) do texto não foram")))
   .toBe(false);
 });
 it("ignora e avisa citação que aponta para fonte fora do plano",()=>{
  const plan=planScenarioSources({task:baseTask()});
  const input=semanticDossierInput({plan,facts:[],coverage:coverage()});
  input.facts.push({category:"regra",quote:"Trecho de uma fonte removida.",
   sourceId:"doc:removido",label:"Documento removido",line:1,approved:true,
   requirementIds:[]});
  const dossier=buildTfDossier({plan,semantic:input});
  expect(dossier.facts.length).toBeGreaterThan(0);
  expect(dossier.facts.some(fact=>fact.sourceId==="doc:removido")).toBe(false);
  expect(dossier.warnings.some(warning=>warning.includes("fonte fora do plano")))
   .toBe(true);
 });
});
