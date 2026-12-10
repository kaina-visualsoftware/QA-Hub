import {describe,it,expect,vi} from "vitest";
import type {Task,Scenario} from "../src/lib/contracts";
import {planScenarioSources} from "../src/features/generators/case-source-plan";
import type {CaseRequirement} from "../src/features/generators/case-source-plan";
import {buildTfDossier} from "../src/features/generators/tf-dossier";
import {buildCoveragePlan,buildTargetPlan} from "../src/features/generators/coverage-plan";
import {generateCasesBySource,casePartStatus,caseCheckpoint} from "../src/features/generators/case-chunk-generation";

import {parseGeneratedCases} from "../src/lib/legacy/qa-workspace.mjs";
import type {GeneratorBatchRequest} from "../src/features/generators/stream";
const task=(description:string)=>({
 id:"22222222-2222-4222-8222-222222222222",titulo:"Validar persistência de preços",
 codigo:"67866",descricao:description,sistema:"Vendas",
 explicacao:"A tela lista os produtos.",correcao:"Persistir valor ao salvar.",
 tipo_teste:"BUILD"
}) as Task;
const buildCase=(name:string)=>[
 "## Cenário 01 — "+name,
 "### Cenário","Conferir "+name,
 "### Passos","1. Abrir o pedido.\n2. Alterar o preço.",
 "### Resultado esperado","- O preço é persistido após salvar."
].join("\n");
describe("geração de cenários por fontes",()=>{
 it.each([10000,80000])("mantém todo o texto da TF em partes para %i caracteres",length=>{
  const desc="Regras distintas de preço e persistência.\n".repeat(Math.ceil(length/42)).slice(0,length);
  const plan=planScenarioSources({task:task(desc)});
  const fromTask=plan.parts.filter(p=>p.kind==="task").map(p=>p.text).join("");
  expect(fromTask).toContain(desc);
  expect(plan.parts.length).toBeGreaterThan(1);
  expect(plan.parts.every(p=>p.text.length<=4200)).toBe(true);
  expect(plan.parts.length).toBeLessThan(130);
 });
 it("inclui anexos e requisitos registrados depois da criação",()=>{
  const plan=planScenarioSources({
   task:task("Validar o pedido."),
   requirements:[{id:"r1",codigo:"RF-15",titulo:"Valor unitário",
    descricao:"Conferir preço",criterios_aceite:"Retornar preço gravado",estado:"aprovado"}],
   files:[{id:"f1",tipo_fonte:"arquivo",nome_arquivo:"regras.txt",
    texto_extraido:"Após salvar, manter casas decimais e a ordem dos itens."},
    {id:"f2",tipo_fonte:"arquivo",nome_arquivo:"imagem-sem-texto.png",
     texto_extraido:""}],
   documents:[{id:"d1",titulo:"Relatório de correção",
    conteudo:"Aplicada validação de valor total dos itens."}],
   evidence:[{id:"e1",tipo:"print",resumo:"A grade exibe preços incorretos"}],
   evidenceFiles:[{id:"ef1",nome_original:"comprovante.png",mime_type:"image/png",
     descricao:"O total gravado aparece após reabrir a tela"}]
  });
  expect(plan.parts.map(p=>p.text).join(" ")).toContain("manter casas decimais");
  expect(plan.parts.map(p=>p.text).join(" ")).toContain("Retornar preço gravado");
  expect(plan.parts.map(p=>p.text).join(" ")).toContain("valor total dos itens");
  expect(plan.warnings[0]).toContain("imagem-sem-texto.png");
  expect(plan.warnings.some(w=>w.includes("comprovante.png"))).toBe(true);
  expect(plan.parts.map(p=>p.text).join(" ")).toContain("O total gravado aparece");
  expect(plan.sources.some(s=>s.label==="Anexo: regras.txt")).toBe(true);
 });
 it("gera títulos descritivos até com cabeçalho numérico sem descrição",()=>{
  const value="## Cenário 01\n### Cenário\nValidar total na grade após salvar\n"+
   "### Passos\n1. Abrir pedido.\n### Resultado esperado\n- Total salvo.";
  expect(parseGeneratedCases(value)[0].titulo).toBe("Validar total na grade após salvar");
 });
 it("respeita duas solicitações simultâneas e mantém as partes concluídas na retomada",async()=>{
  const plan=planScenarioSources({task:task("Regras de negócio:\n"+"Regra diferente e verificável.\n".repeat(350))});
  expect(plan.parts.length).toBeGreaterThan(2);
  let active=0,maxActive=0,failIndex=1,firstRun=true;
  const history:number[]=[];
  const mock=vi.fn(async(_mode:string,_task:string,_req:string,
   onChunk:(text:string)=>void,_signal?:AbortSignal,_wait?:unknown,
   batch?:GeneratorBatchRequest)=>{
   const index=batch!.index;history.push(index);active++;
   maxActive=Math.max(maxActive,active);
   try{
    await Promise.resolve();
    if(firstRun&&index===failIndex)throw Error("503 temporário");
    const reply=index===0?buildCase("Persistir preço após salvar"):
     index===2?buildCase("Preservar preço no pedido alternativo"):
     "[Sem cenários nesta parte]";
    onChunk(reply);
    return {text:reply,truncated:false};
   }finally{active--;}
  });
  let checkpoint=caseCheckpoint(plan);
  const initial=await generateCasesBySource(plan,{request:mock as never,
   onCheckpoint:cp=>{checkpoint=cp;}});
  expect(maxActive).toBeLessThanOrEqual(2);
  expect(maxActive).toBeGreaterThan(1);
  expect(initial.failed).toBe(1);
  expect(initial.cases.every(c=>c.titulo&&!/^Cenário \d+$/.test(c.titulo))).toBe(true);
  expect(casePartStatus(plan,checkpoint).failed).toBe(1);
  firstRun=false;const prev=[...history];const retried=await generateCasesBySource(plan,{
   checkpoint,request:mock as never,onCheckpoint:cp=>{checkpoint=cp;}
  });
  expect(history.slice(prev.length)).toEqual([failIndex]);
  expect(retried.failed).toBe(0);
  expect(retried.allDone).toBe(true);
 });
});
describe("Fase 1 RAG — pedido por partes com dossiê e ledger",()=>{
 const scenarioFixture:Scenario={
  id:"c1",tarefa_id:"22222222-2222-4222-8222-222222222222",
  user_id:"11111111-1111-4111-8111-111111111111",ordem:1,
  titulo:"Validar desconto total",passos:"1. Abrir o pedido.",
  esperado:"O desconto é aplicado no total.",obtido:"Total divergente",
  observacoes:"Conferir casas decimais",status:"reprovado"};
 const req:CaseRequirement={id:"r1",codigo:"RF-31",titulo:"Desconto total",
  descricao:"O desconto total deve limitar a 50% do pedido.",
  criterios_aceite:"Pedido com desconto acima de 50% é bloqueado.",estado:"aprovado"};
 it("envia fatos, ledger de casos, requisitos e restrições em cada parte",async()=>{
  const plan=planScenarioSources({
   task:task("Regras de desconto:\nAplicar desconto de 10% no pedido.\n".repeat(60)),
   requirements:[req],scenarios:[scenarioFixture],
   instructions:"Cobrir também o fluxo de estorno."});
  const dossier=buildTfDossier({plan,requirements:[req]});
  const captured:string[]=[];
  const mock=vi.fn(async(_mode:string,full:string,_req:string,
   onChunk:(text:string)=>void)=>{
   captured.push(full);
   const reply="[Sem cenários nesta parte]";
   onChunk(reply);
   return {text:reply,truncated:false};
  });
  await generateCasesBySource(plan,{dossier,request:mock as never,
   existing:[{source_index:"c1",titulo:"Validar desconto total",
    passos:"1. Abrir o pedido.",esperado:"O desconto é aplicado no total.",
    observacoes:"",selected:false}]});
  expect(captured.length).toBeGreaterThan(0);
  for(const full of captured){
   expect(full).toContain("FATOS DESTA PARTE");
   expect(full).toContain("[F-0");
   expect(full).toContain("CASOS JÁ CADASTRADOS");
   expect(full).toContain("Validar desconto total");
   expect(full).toContain("REQUISITOS APROVADOS");
   expect(full).toContain("RF-31");
   expect(full).toContain("RESTRIÇÕES DO QA");
   expect(full).toContain("estorno");
   expect(full).not.toContain("COBERTURA PLANEJADA");
  }
  expect(captured.some(full=>full.includes("[F-001"))).toBe(true);
 });
 it("inclui obtido e observações dos cenários existentes na fonte de casos",()=>{
  const plan=planScenarioSources({task:task("Validar o desconto."),
   scenarios:[scenarioFixture]});
  const existing=plan.sources.find(source=>source.id==="existing");
  expect(existing?.text).toContain("Total divergente");
  expect(existing?.text).toContain("Conferir casas decimais");
 });
});
describe("Fase 2 RAG — geração por alvo com checklist de cobertura",()=>{
 const req:CaseRequirement={id:"r2",codigo:"RF-41",titulo:"Bloqueio de troca",
  descricao:"A troca deve ser bloqueada após a nota fiscal.",
  criterios_aceite:"O sistema bloqueia a troca após a nota emitida. "+
   "A troca é liberada em até 3 dias úteis.",estado:"aprovado"};
 const setup=(existing:Array<{titulo:string;passos:string;esperado:string;
  status?:string}>=[])=>{
  const sourcePlan=planScenarioSources({task:task(
   "O cliente não consegue trocar o item após a emissão da nota fiscal.\n"+
   "Agora o sistema impede a troca quando a nota já foi emitida.\n"+
   "O limite é de 3 dias úteis para solicitar a troca.\n"),requirements:[req]});
  const dossier=buildTfDossier({plan:sourcePlan,requirements:[req]});
  const coverage=buildCoveragePlan({dossier,existing});
  const targetPlan=buildTargetPlan(sourcePlan,coverage,dossier,{perRequest:2});
  return {sourcePlan,dossier,coverage,targetPlan};
 };
 it("monta o pedido por alvo com fatos recuperados e fallback declarado",async()=>{
  const {dossier,targetPlan}=setup();
  expect(targetPlan.parts.length).toBeGreaterThan(0);
  expect(targetPlan.parts.every(part=>part.targets?.length&&
   part.targets.every(target=>target.factIds.length>0))).toBe(true);
  const captured:string[]=[];
  const mock=vi.fn(async(_mode:string,full:string,_req:string,
   onChunk:(text:string)=>void)=>{
   captured.push(full);
   const target=/\[ALVO (T-\d+)/.exec(full)?.[1]??"T-000";
   const fact=/\[(F-\d+)\]/.exec(full)?.[1];
   const reply=fact?
    buildCase("Cobrir "+target)+"\n### Evidências\n["+fact+"] TF":
    "[SEM COBERTURA] "+target;
   onChunk(reply);
   return {text:reply,truncated:false};
  });
  const result=await generateCasesBySource(targetPlan,{dossier,
   request:mock as never});
  expect(captured.length).toBe(targetPlan.parts.length);
  for(const full of captured){
   expect(full).toContain("COBERTURA PLANEJADA");
   expect(full).toContain("[ALVO T-");
   expect(full).toContain("Fatos deste alvo");
   expect(full).toContain("UNIVERSO DE EVIDÊNCIAS");
   expect(full).toContain("[SEM COBERTURA]");
   expect(full).toContain("CASOS JÁ CADASTRADOS");
   expect(full).toContain("REQUISITOS APROVADOS");
   expect(full).toContain("RF-41");
  }
  expect(result.allDone).toBe(true);
  expect(result.failed).toBe(0);
  expect(result.cases.length).toBeGreaterThan(0);
  expect(result.cases.every(item=>Boolean(item.evidencias?.length))).toBe(true);
  expect(result.cases.every(item=>String(item.source_index).startsWith("target:")))
   .toBe(true);
 });
 it("retoma apenas o grupo de alvos que falhou",async()=>{
  const {dossier,targetPlan}=setup();
  expect(targetPlan.parts.length).toBeGreaterThan(1);
  let fail=true;const seen:number[]=[];
  const mock=vi.fn(async(_mode:string,_full:string,_req:string,
   onChunk:(text:string)=>void,_signal?:AbortSignal,_wait?:unknown,
   batch?:GeneratorBatchRequest)=>{
   seen.push(batch!.index);
   const target=targetPlan.parts[batch!.index].targets![0].id;
   if(fail&&batch!.index===1)throw Error("503 temporário");
   const reply=buildCase("Validar "+target);
   onChunk(reply);
   return {text:reply,truncated:false};
  });
  let checkpoint=caseCheckpoint(targetPlan);
  const first=await generateCasesBySource(targetPlan,{dossier,
   request:mock as never,onCheckpoint:cp=>{checkpoint=cp;}});
  expect(first.failed).toBe(1);
  expect(casePartStatus(targetPlan,checkpoint).failed).toBe(1);
  fail=false;const previous=seen.length;
  const resumed=await generateCasesBySource(targetPlan,{dossier,checkpoint,
   request:mock as never,onCheckpoint:cp=>{checkpoint=cp;}});
  expect(seen.length).toBe(previous+1);
  expect(resumed.failed).toBe(0);
  expect(resumed.allDone).toBe(true);
 });
 it("não reenvia alvo já coberto por caso existente",()=>{
  const {sourcePlan,dossier,coverage}=setup();
  const covered=coverage.targets.find(target=>target.factIds.length>0)!;
  const existing=[{titulo:covered.intent,passos:"1. Abrir o pedido.\n2. Confirmar.",
   esperado:"O comportamento documentado acontece.",status:"aprovado"}];
  const withExisting=buildCoveragePlan({dossier,existing});
  const marked=withExisting.targets.filter(target=>target.alreadyCoveredBy);
  expect(marked.length).toBeGreaterThan(0);
  const plan2=buildTargetPlan(sourcePlan,withExisting,dossier,{perRequest:2});
  const sent=new Set(plan2.parts.flatMap(part=>
   part.targets!.map(target=>target.id)));
  for(const target of marked)expect(sent.has(target.id)).toBe(false);
 });
});
