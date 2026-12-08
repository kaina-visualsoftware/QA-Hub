import {describe,it,expect} from "vitest";
import type {Task,Scenario} from "../src/lib/contracts";
import {planScenarioSources} from "../src/features/generators/case-source-plan";
import type {CaseRequirement} from "../src/features/generators/case-source-plan";
import {buildTfDossier,renderDossier,factChipLabel} from "../src/features/generators/tf-dossier";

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
const scenario=(patch:Partial<Scenario>={}):Scenario=>({
 id:"c1",tarefa_id:"22222222-2222-4222-8222-222222222222",
 user_id:"11111111-1111-4111-8111-111111111111",ordem:1,
 titulo:"Troca liberada sem nota",passos:"1. Abrir o pedido.\n2. Solicitar a troca.",
 esperado:"A troca é liberada pelo sistema.",obtido:"Sistema bloqueou a troca",
 observacoes:"Bloqueio indevido conferido na homologação",status:"reprovado",...patch
}) as Scenario;

describe("Fase 1 RAG — dossiê factual da TF",()=>{
 it("extrai fatos determinísticos com ID, origem e linha verificáveis",()=>{
  const plan=planScenarioSources({task:baseTask()});
  const dossier=buildTfDossier({plan});
  expect(dossier.facts.length).toBeGreaterThan(3);
  expect(dossier.facts[0].id).toMatch(/^F-\d{3}$/);
  const fact=dossier.facts.find(item=>item.quote.includes("não consegue trocar"));
  expect(fact).toBeTruthy();
  expect(fact!.origins[0].source).toBe("TF");
  expect(fact!.line).toBeGreaterThanOrEqual(1);
  const taskSource=plan.sources.find(source=>source.id==="task")!;
  expect(taskSource.text).toContain(fact!.quote);
 });
 it("mantém as instruções do QA como restrição, nunca como fato",()=>{
  const plan=planScenarioSources({task:baseTask(),
   instructions:"Cobrir somente o fluxo de troca com nota."});
  const dossier=buildTfDossier({plan});
  expect(dossier.restrictions).toContain("Cobrir somente o fluxo de troca com nota.");
  expect(dossier.facts.every(fact=>!fact.quote.includes("Cobrir somente o fluxo"))).toBe(true);
 });
 it("une o mesmo fato da TF e do requisito em um fato com duas origens",()=>{
  const sentence="A troca deve ocorrer em até 3 dias úteis após a compra.";
  const req=requirement({descricao:sentence});
  const plan=planScenarioSources({task:baseTask({descricao:sentence}),requirements:[req]});
  const dossier=buildTfDossier({plan,requirements:[req]});
  const merged=dossier.facts.filter(fact=>fact.quote.includes("3 dias úteis"));
  expect(merged).toHaveLength(1);
  expect(merged[0].origins.map(origin=>origin.source)).toEqual(["TF","REQ"]);
  expect(merged[0].requirementIds).toContain("RF-09");
  expect(dossier.bySource.get("task")).toContain(merged[0]);
  expect(dossier.bySource.get("req:r1")).toContain(merged[0]);
  expect(factChipLabel(merged[0])).toContain("RF-09");
 });
 it("marca requisito em rascunho como a confirmar, com aviso visível",()=>{
  const draft=requirement({estado:"rascunho"});
  const plan=planScenarioSources({task:baseTask(),requirements:[draft]});
  const dossier=buildTfDossier({plan,requirements:[draft]});
  const fact=dossier.facts.find(item=>item.requirementIds.includes("RF-09"));
  expect(fact?.approved).toBe(false);
  expect(dossier.warnings.some(warning=>warning.includes("rascunho"))).toBe(true);
  expect(renderDossier(dossier)).toContain("a confirmar");
 });
 it("considera obtido e observações dos cenários existentes como evidência real",()=>{
  const plan=planScenarioSources({task:baseTask(),scenarios:[scenario()]});
  const dossier=buildTfDossier({plan});
  expect(plan.sources.find(source=>source.id==="existing")!.text)
   .toContain("Sistema bloqueou a troca");
  const fact=dossier.facts.find(item=>item.quote.includes("Sistema bloqueou a troca"));
  expect(fact).toBeTruthy();
  expect(fact!.origins[0].label).toBe("Caso existente 1");
  expect(dossier.facts.some(item=>item.quote.includes("Bloqueio indevido conferido"))).toBe(true);
 });
 it("limita a 800 fatos com aviso explícito, sem descarte silencioso",()=>{
  const lines=Array.from({length:600},(_,index)=>
   "Regra "+index+": o sistema deve aplicar o desconto de "+index+" por cento na linha "+index+".");
  const plan=planScenarioSources({task:baseTask({descricao:lines.join("\n")})});
  const dossier=buildTfDossier({plan});
  expect(dossier.facts.length).toBeLessThanOrEqual(800);
  expect(dossier.truncated).toBeGreaterThan(0);
  expect(dossier.warnings.some(warning=>warning.includes("800"))).toBe(true);
 });
 it("ignora ruído de navegação e mantém fatos funcionais da fonte",()=>{
  const plan=planScenarioSources({task:baseTask({descricao:[
   "Pesquisar...",
   "Tarefa #153718",
   "07/12/2026 09:14:16",
   "https://exemplo.invalid/arquivo",
   "O sistema separa as configurações de cobrança por empresa."
  ].join("\\n")})});
  const dossier=buildTfDossier({plan});
  expect(dossier.facts.some(fact=>fact.quote==="Pesquisar...")).toBe(false);
  expect(dossier.facts.some(fact=>fact.quote==="Tarefa #153718")).toBe(false);
  expect(dossier.facts.some(fact=>fact.quote.includes("separa as configurações de cobrança"))).toBe(true);
 });
 it("render respeita o orçamento de caracteres informando o corte",()=>{
  const lines=Array.from({length:600},(_,index)=>
   "Regra "+index+": o sistema deve aplicar o desconto de "+index+" por cento na linha "+index+".");
  const plan=planScenarioSources({task:baseTask({descricao:lines.join("\n")})});
  const dossier=buildTfDossier({plan});
  const rendered=renderDossier(dossier,3000);
  expect(rendered.length).toBeLessThanOrEqual(3100);
  expect(rendered).toContain("fora do limite");
  const full=renderDossier(dossier);
  expect(full).toContain("[F-001");
  expect(full).toContain("DOSSIÊ FACTUAL");
 });
 it("é determinístico: mesma entrada produz a mesma sequência de fatos",()=>{
  const plan=planScenarioSources({task:baseTask(),scenarios:[scenario()]});
  const first=buildTfDossier({plan});
  const second=buildTfDossier({plan});
  expect(second.facts.map(fact=>fact.id+","+fact.quote))
   .toEqual(first.facts.map(fact=>fact.id+","+fact.quote));
 });
 it("avisa quando uma fonte não produz nenhum fato verificável",()=>{
  const plan=planScenarioSources({task:baseTask(),
   documents:[{id:"d1",titulo:"Nota interna",conteudo:"OK"}]});
  const dossier=buildTfDossier({plan});
  expect(dossier.facts.some(fact=>fact.sourceId==="doc:d1")).toBe(false);
  expect(dossier.warnings.some(warning=>
   warning.includes("Nota interna")&&warning.includes("sem fato"))).toBe(true);
 });
});
