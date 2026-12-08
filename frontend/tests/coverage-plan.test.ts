import {describe,it,expect} from "vitest";
import type {Task,Scenario} from "../src/lib/contracts";
import {planScenarioSources} from "../src/features/generators/case-source-plan";
import type {CaseRequirement} from "../src/features/generators/case-source-plan";
import {buildTfDossier} from "../src/features/generators/tf-dossier";
import {buildCoveragePlan,buildTargetPlan,coverageForCases,
 splitCriteria,inferCoverageType,COVERAGE_TARGET_LIMIT}
 from "../src/features/generators/coverage-plan";

const task=(patch:Partial<Task>={}):Task=>({
 id:"22222222-2222-4222-8222-222222222222",
 titulo:"Troca com nota emitida",codigo:"67866",sistema:"Vendas",versao:"12.08",
 tipo_teste:"BUILD",
 descricao:"O cliente não consegue trocar o item após a emissão da nota fiscal.",
 explicacao:"Antes, a troca era liberada mesmo com a nota emitida.",
 causa:"A regra de bloqueio não era aplicada no fechamento.",
 correcao:"Agora o sistema impede a troca quando a nota já foi emitida.",
 conclusao:"Bloqueio aplicado com sucesso.",
 observacoes:"O limite é de 3 dias úteis.\nSomente usuários com perfil gerente podem liberar a exceção.",
 ambiente:"Homologação",base_teste:"",...patch
}) as Task;
const requirement=(patch:Partial<CaseRequirement>={}):CaseRequirement=>({
 id:"r1",codigo:"RF-09",titulo:"Prazo de troca",
 descricao:"A troca deve ocorrer em até 3 dias úteis após a compra.",
 criterios_aceite:"O sistema bloqueia a troca após a nota. A troca é liberada em até 3 dias úteis.",
 estado:"aprovado",...patch
});
const scenario=(patch:Partial<Scenario>={}):Scenario=>({
 id:"c1",tarefa_id:"22222222-2222-4222-8222-222222222222",
 user_id:"11111111-1111-4111-8111-111111111111",ordem:1,
 titulo:"Bloquear troca com nota emitida",
 passos:"1. Abrir o pedido.\n2. Solicitar a troca com a nota emitida.",
 esperado:"O sistema bloqueia a troca e libera em até 3 dias úteis.",
 obtido:"",observacoes:"",status:"aprovado",...patch
}) as Scenario;

describe("Fase 2 RAG — planejador de cobertura",()=>{
 it("gera um alvo por critério de aceite aprovado, sempre com fato",()=>{
  const req=requirement();
  const plan=planScenarioSources({task:task(),requirements:[req]});
  const dossier=buildTfDossier({plan,requirements:[req]});
  const coverage=buildCoveragePlan({dossier});
  const targets=coverage.targets.filter(target=>target.requirementIds.includes("RF-09"));
  expect(targets).toHaveLength(2);
  expect(targets.every(target=>target.factIds.length>0)).toBe(true);
  expect(targets.every(target=>target.priority==="alta")).toBe(true);
  expect(targets.map(target=>target.intent).join(" ")).toContain("bloqueia a troca");
 });
 it("não cria alvo a partir de requisito em rascunho",()=>{
  const draft=requirement({estado:"rascunho"});
  const plan=planScenarioSources({task:task({observacoes:""}),requirements:[draft]});
  const dossier=buildTfDossier({plan,requirements:[draft]});
  const coverage=buildCoveragePlan({dossier});
  expect(coverage.targets.some(target=>target.requirementIds.includes("RF-09"))).toBe(false);
  expect(coverage.warnings.some(warning=>warning.includes("não aprovado"))).toBe(true);
 });
 it("deriva alvos próprios para negação, limite e permissão",()=>{
  const plan=planScenarioSources({task:task()});
  const dossier=buildTfDossier({plan});
  const coverage=buildCoveragePlan({dossier});
  const types=new Set(coverage.targets.map(target=>target.type));
  expect(types.has("negativo")).toBe(true);
  expect(types.has("limite")).toBe(true);
  expect(types.has("permissao")).toBe(true);
  expect(coverage.targets.every(target=>target.factIds.length>0)).toBe(true);
 });
 it("mantém alvos por sinal mesmo quando o principal usa o mesmo fato",()=>{
  const plan=planScenarioSources({task:task({descricao:"",explicacao:"",causa:"",
   correcao:"Agora o sistema impede a troca após a nota emitida.",
   conclusao:"",observacoes:"O limite é de 3 dias úteis para a troca."})});
  const dossier=buildTfDossier({plan});
  const coverage=buildCoveragePlan({dossier});
  const types=coverage.targets.map(target=>target.type);
  expect(types).toContain("negativo");
  expect(types).toContain("limite");
  const negative=coverage.targets.filter(target=>target.type==="negativo"&&
   target.intent.includes("impede a troca"));
  expect(negative).toHaveLength(1);
 });
 it("associa fatos adicionais ao alvo compatível antes de marcá-los como lacuna",()=>{
  const sourceFact="O sistema mantém as configurações de WhatsApp por empresa, de forma independente.";
  const plan=planScenarioSources({task:task({
   descricao:sourceFact,explicacao:"",causa:"",
   correcao:"Agora o sistema separa as configurações do MyCobrador por empresa.",
   conclusao:"",observacoes:""
  })});
  const dossier=buildTfDossier({plan});
  const coverage=buildCoveragePlan({dossier});
  const fact=dossier.facts.find(item=>item.quote===sourceFact)!;
  const target=coverage.targets.find(item=>item.intent.includes("separa as configurações"))!;
  expect(target.factIds).toContain(fact.id);
  expect(coverage.gaps.some(gap=>gap.detail.includes(fact.id))).toBe(false);
 });
 it("marca alvo já coberto por caso existente sem apagá-lo",()=>{
  const req=requirement();
  const plan=planScenarioSources({task:task(),requirements:[req]});
  const dossier=buildTfDossier({plan,requirements:[req]});
  const coverage=buildCoveragePlan({dossier,existing:[scenario()]});
  const covered=coverage.targets.filter(target=>target.alreadyCoveredBy);
  expect(covered.length).toBeGreaterThan(0);
  expect(covered[0].alreadyCoveredBy).toContain("Caso existente 1");
  expect(covered[0].factIds.length).toBeGreaterThan(0);
 });
 it("não considera coberto um caso reprovado ou com número diferente",()=>{
  const req=requirement({criterios_aceite:"A troca é liberada em até 3 dias úteis."});
  const plan=planScenarioSources({task:task({observacoes:""}),requirements:[req]});
  const dossier=buildTfDossier({plan,requirements:[req]});
  const failed=buildCoveragePlan({dossier,existing:[scenario({status:"reprovado"})]});
  expect(failed.targets.every(target=>!target.alreadyCoveredBy)).toBe(true);
  const different=buildCoveragePlan({dossier,existing:[scenario({
   esperado:"O sistema bloqueia a troca."})]});
  const target=different.targets.find(item=>item.intent.includes("3 dias"));
  expect(target?.alreadyCoveredBy).toBeUndefined();
 });
 it("agrupa alvos em partes estáveis para reutilizar checkpoint e progresso",()=>{
  const req=requirement();
  const source=planScenarioSources({task:task(),requirements:[req]});
  const dossier=buildTfDossier({plan:source,requirements:[req]});
  const coverage=buildCoveragePlan({dossier});
  const pending=coverage.targets.filter(target=>!target.alreadyCoveredBy);
  const targetPlan=buildTargetPlan(source,coverage,dossier,{perRequest:2});
  expect(targetPlan.parts.length).toBe(Math.ceil(pending.length/2));
  expect(targetPlan.parts[0].targets).toHaveLength(Math.min(2,pending.length));
  expect(targetPlan.parts[0].text).toContain("[F-");
  expect(targetPlan.signature).toContain("|coverage:");
  expect(targetPlan.parts.every(part=>part.targets!.every(target=>
   target.factIds.length>0))).toBe(true);
 });
 it("mantém o plano de fontes quando todos os alvos já estão cobertos",()=>{
  const source=planScenarioSources({task:task()});
  const dossier=buildTfDossier({plan:source});
  const target={
   id:"T-001",intent:"Cobrir a troca com nota emitida.",type:"principal" as const,
   factIds:[dossier.facts[0].id],requirementIds:[],priority:"alta" as const,
   alreadyCoveredBy:"Caso existente 1: Bloquear troca com nota"
  };
  const plan=buildTargetPlan(source,{targets:[target],gaps:[],warnings:[],
   signature:"coverage",truncated:0},dossier);
  expect(plan.parts).toBe(source.parts);
  expect(plan.signature).toBe(source.signature);
 });
 it("anuncia critérios além do limite por requisito",()=>{
  const many=requirement({criterios_aceite:Array.from({length:8},(_,index)=>
   "Critério verificável número "+(index+1)+" do requisito.").join(" ")});
  const plan=planScenarioSources({task:task({observacoes:""}),requirements:[many]});
  const dossier=buildTfDossier({plan,requirements:[many]});
  const coverage=buildCoveragePlan({dossier});
  expect(coverage.targets.filter(target=>target.requirementIds.includes("RF-09")))
   .toHaveLength(6);
  expect(coverage.warnings.some(warning=>warning.includes("critério(s) além")))
   .toBe(true);
 });
 it("limita o total de alvos com aviso explícito",()=>{
  const requirements=Array.from({length:10},(_,index)=>({
   id:"r"+index,codigo:"RF-"+String(index+1).padStart(2,"0"),
   titulo:"Requisito "+index,descricao:"Regra "+index,
   criterios_aceite:Array.from({length:6},(_,criterion)=>
    "Critério "+index+"-"+criterion+" do requisito com fato verificável.").join(" "),
   estado:"aprovado"
  }));
  const plan=planScenarioSources({task:task({observacoes:""}),requirements});
  const dossier=buildTfDossier({plan,requirements});
  const coverage=buildCoveragePlan({dossier});
  expect(coverage.targets.length).toBe(COVERAGE_TARGET_LIMIT);
  expect(coverage.truncated).toBeGreaterThan(0);
  expect(coverage.warnings.some(warning=>warning.includes(String(COVERAGE_TARGET_LIMIT)))).toBe(true);
 });
 it("lista fatos sem alvo como lacuna visível",()=>{
  const lines=Array.from({length:20},(_,index)=>
   "Regra "+index+": o sistema deve aplicar desconto de "+index+"% no pedido.");
  const plan=planScenarioSources({task:task({descricao:lines.join("\n"),correcao:"",
   explicacao:"",causa:"",conclusao:"",observacoes:""})});
  const dossier=buildTfDossier({plan});
  const coverage=buildCoveragePlan({dossier});
  expect(coverage.gaps.some(gap=>gap.kind==="fact_without_target")).toBe(true);
 });
 it("associa casos novos aos alvos pelas evidências e mantém pendentes",()=>{
  const req=requirement();
  const plan=planScenarioSources({task:task(),requirements:[req]});
  const dossier=buildTfDossier({plan,requirements:[req]});
  const coverage=buildCoveragePlan({dossier});
  const target=coverage.targets.find(item=>!item.alreadyCoveredBy)!;
  const result=coverageForCases(coverage.targets,[{
   titulo:target.intent,passos:"1. Abrir o pedido.\n2. Confirmar.",
   esperado:"O comportamento documentado acontece.",evidencias:[target.factIds[0]]
  }]);
  expect(result.covered.some(item=>item.id===target.id)).toBe(true);
  expect(result.pending.length).toBeLessThan(coverage.targets.length);
  expect(result.assigned.get(target.id)).toEqual([0]);
 });
 it("conta segundo caso para o mesmo alvo como duplicata",()=>{
  const req=requirement();
  const plan=planScenarioSources({task:task(),requirements:[req]});
  const dossier=buildTfDossier({plan,requirements:[req]});
  const coverage=buildCoveragePlan({dossier});
  const target=coverage.targets.find(item=>!item.alreadyCoveredBy)!;
  const item={titulo:target.intent,passos:"1. Abrir o pedido.\n2. Confirmar.",
   esperado:"O comportamento documentado acontece.",evidencias:[target.factIds[0]]};
  const result=coverageForCases(coverage.targets,[item,{...item,
   titulo:target.intent+" (variação)"}]);
  expect(result.duplicates).toEqual([1]);
  expect(result.assigned.get(target.id)).toEqual([0,1]);
 });
 it("separa critérios e infere o tipo de cada intenção",()=>{
  expect(splitCriteria("O sistema bloqueia a troca. A troca é liberada em até 3 dias."))
   .toHaveLength(2);
  expect(splitCriteria("Curto.")).toHaveLength(0);
  expect(splitCriteria("3 dias úteis é o prazo mínimo para a troca.")[0])
   .toContain("3 dias");
  expect(splitCriteria("1. O sistema bloqueia a troca.\n2. A troca é liberada em até 3 dias."))
   .toEqual(["O sistema bloqueia a troca.","A troca é liberada em até 3 dias."]);
  expect(inferCoverageType("O sistema atende ao fluxo principal.")).toBe("principal");
  expect(inferCoverageType("Somente usuários com perfil gerente podem liberar."))
   .toBe("permissao");
  expect(inferCoverageType("O desconto máximo é de 50% no pedido.")).toBe("limite");
  expect(inferCoverageType("O sistema não permite excluir o pedido.")).toBe("negativo");
  expect(inferCoverageType("Após salvar, reabrir a tela mantém o valor."))
   .toBe("persistencia");
 });
});
