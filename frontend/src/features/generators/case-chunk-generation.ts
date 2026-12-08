import {generateWithNvidia} from "./stream";
import type {GeneratorBatchRequest} from "./stream";
import {hasCompleteGeneratedCase,onlyNewScenarioCandidates,parseGeneratedCases,isSameTestCase}
 from "../../lib/legacy/qa-workspace.mjs";
import type {GeneratedCase} from "../../lib/legacy/qa-workspace.mjs";
import type {CasePlan,CasePart} from "./case-source-plan";
import type {TfDossier,TfFact} from "./tf-dossier";
import {factChipLabel} from "./tf-dossier";
import {createFactIndex,retrieveFacts} from "./fact-retrieval";
import type {FactIndex} from "./fact-retrieval";
import {CASE_PART_CONCURRENCY} from "./case-source-plan";
import type {AiWaitCallback} from "../../lib/ai-retry";

export type CasePartResult={raw:string;cases:GeneratedCase[]};
export type CasePartsCheckpoint={
 signature:string;complete:Record<string,CasePartResult>;
 failures:Record<string,string>;rawFailures?:Record<string,string>;
};
export type CasePartProgress={
 complete:number;total:number;failed:number;active:string[];
 status:Record<string,"complete"|"processing"|"failed"|"pending">;
};
type Request=(mode:"teste",task:string,requirements:string,
 onChunk:(text:string)=>void,signal?:AbortSignal,onWait?:AiWaitCallback,
 batch?:GeneratorBatchRequest)=>Promise<{text:string;truncated:boolean}>;
const label=(part:CasePart)=>part.targets?.length?
 part.label+" · grupo "+(part.index+1)+"/"+part.total:
 part.label+" · parte "+(part.index+1)+"/"+part.total;
const message=(error:unknown)=>error instanceof Error?error.message:String(error);
const noCases=/^\s*\[Sem cen[áa]rios (?:novos |adicionais )?(?:verific[áa]veis |documentados )?(?:nesta parte|para esta parte|documentados|adicionais)[^\]\n]*\]\s*$/i;
const noTargetCases=/\[SEM COBERTURA\]\s*T-\d+/i;
const MAX_FACTS_PER_PART=60;
const MAX_FACTS_PER_TARGET=8;
const MAX_LEDGER_CASES=80;
/** Fase 1 RAG — cada parte recebe o ledger de evidência: fatos verificáveis
 * (os da própria fonte, com fallback para o índice geral), casos já
 * cadastrados, requisitos aprovados e as restrições do QA. Cortes sempre
 * anunciados, nunca silenciosos. */
function factsBlock(dossier:TfDossier,sourceId:string){
 const own=dossier.bySource.get(sourceId)??[];
 const lines=["FATOS DESTA PARTE — cite na seção Evidências pelo ID exatamente como listado."];
 const shown=own.slice(0,MAX_FACTS_PER_PART);
 for(const fact of shown)lines.push("["+fact.id+"] "+fact.quote);
 if(own.length>shown.length)lines.push(own.length-shown.length+
  " fato(s) desta fonte não listados aqui; cite apenas os IDs exibidos.");
 if(!shown.length){
  lines.push("Esta fonte não gerou fato verificável. Fatos gerais da TF:");
  for(const fact of dossier.facts.slice(0,MAX_FACTS_PER_PART))
   lines.push("["+fact.id+"] "+fact.quote);
  if(dossier.facts.length>MAX_FACTS_PER_PART)lines.push(
   (dossier.facts.length-MAX_FACTS_PER_PART)+" fato(s) gerais restantes não exibidos.");
 }
 if(dossier.truncated>0)lines.push(dossier.truncated+
  " fato(s) excederam o limite de 400 e ficaram fora do dossiê.");
 return lines.join("\n");
}
/** Fase 2 RAG — cada grupo de alvos recebe os fatos recuperados para a sua
 * intenção, com orçamento e origem. O modelo gera um caso por alvo e é
 * instruído a declarar [SEM COBERTURA] quando o lastro não existir. */
function targetsBlock(part:CasePart,dossier:TfDossier,index:FactIndex|null){
 const lines=["COBERTURA PLANEJADA — gere UM caso por alvo listado, na ordem, sem repetir casos já cadastrados."];
 for(const target of part.targets??[]){
  const facts=index?retrieveFacts(index,target.intent,{
   limit:40,boostIds:target.factIds,requirementIds:target.requirementIds,
   category:target.type,strict:true
  }):target.factIds.map(id=>dossier.factsById.get(id))
   .filter((fact):fact is TfFact=>Boolean(fact));
  lines.push("","[ALVO "+target.id+" · "+target.type+" · prioridade "+
   target.priority+"]",target.intent,
   "Fatos deste alvo — cite somente estes IDs neste caso:");
  if(!facts.length){
   lines.push("(sem fato recuperado: responda [SEM COBERTURA] "+target.id+")");
   continue;
  }
  for(const fact of facts.slice(0,MAX_FACTS_PER_TARGET))
   lines.push("["+fact.id+"] "+fact.quote+"  (origem: "+factChipLabel(fact)+")");
  if(facts.length>MAX_FACTS_PER_TARGET)lines.push(
   (facts.length-MAX_FACTS_PER_TARGET)+
   " fato(s) relevantes deste alvo não listados aqui; cite apenas os IDs exibidos.");
 }
 lines.push("","UNIVERSO DE EVIDÊNCIAS — use somente os IDs listados no bloco do "+
  "alvo correspondente. Se um alvo não tiver lastro suficiente, escreva exatamente "+
  "[SEM COBERTURA] T-00X e não invente o caso.");
 return lines.join("\n");
}
function existingLedger(existing:GeneratedCase[]){
 const lines=["CASOS JÁ CADASTRADOS — não repita nem varie estes casos."];
 if(!existing.length)lines.push("Nenhum caso já cadastrado para esta TF.");
 const shown=existing.slice(0,MAX_LEDGER_CASES);
 shown.forEach((item,index)=>lines.push("[Caso "+(index+1)+"] "+item.titulo));
 if(existing.length>shown.length)lines.push(existing.length-shown.length+
  " caso(s) já cadastrados não listados aqui.");
 return lines.join("\n");
}
function requirementsLedger(dossier:TfDossier){
 const approved=(dossier.requirements??[]).filter(r=>!r.estado||r.estado==="aprovado");
 const lines=["REQUISITOS APROVADOS — base dos casos; não invente outros códigos."];
 if(!approved.length)lines.push("Nenhum requisito aprovado selecionado.");
 for(const req of approved){
  lines.push("["+(req.codigo||req.id)+"] "+req.titulo);
  if(req.descricao)lines.push("  Regra: "+req.descricao);
  if(req.criterios_aceite)lines.push("  Critério: "+req.criterios_aceite);
 }
 return lines.join("\n");
}
function restrictionsBlock(dossier:TfDossier){
 return ["RESTRIÇÕES DO QA — siga; não as transforme em fatos nem em requisitos.",
  dossier.restrictions.trim()||"Nenhuma restrição adicional informada."].join("\n");
}
export function caseCheckpoint(plan:CasePlan,prior?:CasePartsCheckpoint|null):CasePartsCheckpoint{
 if(prior?.signature===plan.signature)return {
  signature:prior.signature,complete:{...prior.complete},failures:{...prior.failures},
  rawFailures:{...(prior.rawFailures??{})}
 };
 return {signature:plan.signature,complete:{},failures:{},rawFailures:{}};
}
export function casePartStatus(plan:CasePlan,cp:CasePartsCheckpoint,active:string[]=[]):CasePartProgress{
 const act=new Set(active);
 const status=Object.fromEntries(plan.parts.map(part=>[
  part.id,cp.complete[part.id]?"complete":act.has(part.id)?"processing":
   cp.failures[part.id]?"failed":"pending"
 ])) as CasePartProgress["status"];
 return {complete:Object.keys(cp.complete).length,total:plan.parts.length,
  failed:Object.keys(cp.failures).length,active,status};
}
export function caseResult(plan:CasePlan,cp:CasePartsCheckpoint,existing:GeneratedCase[]=[]){
 const chunks=plan.parts.flatMap(part=>cp.complete[part.id]?.cases??[]);
 // Deduplicate across independent source parts too: the same verification
 // may be generated again with different wording by another block.
 const seen=[...existing];
 const distinct=onlyNewScenarioCandidates(chunks,existing)
  .filter(item=>{
   if(/^cen[áa]rio\s*\d+$/i.test(item.titulo.trim()))return false;
   if(seen.some(previous=>isSameTestCase(item,previous)))return false;
   seen.push(item);return true;
  });
 const text=plan.parts.map(part=>cp.complete[part.id]?.raw.trim()??"")
  .filter(Boolean).join("\n\n---\n\n");
 return {cases:distinct,text,
  complete:Object.keys(cp.complete).length,
  failed:plan.parts.filter(p=>!cp.complete[p.id]).length,
  allDone:plan.parts.every(p=>Boolean(cp.complete[p.id]))
 };
}
/** Calls NVIDIA only. Two independent source blocks may run concurrently;
 * each request consumes the server's shared 15/min quota. Finished blocks
 * stay in-memory and are not resent when resumed.
 */
export async function generateCasesBySource(plan:CasePlan,{
 checkpoint,existing=[],dossier,signal,onCheckpoint=()=>{},onProgress=()=>{},
 onPreview=()=>{},onWait=()=>{},request=generateWithNvidia
}:{
 checkpoint?:CasePartsCheckpoint|null;
 existing?:GeneratedCase[];dossier?:TfDossier;signal?:AbortSignal;
 onCheckpoint?:(checkpoint:CasePartsCheckpoint)=>void;
 onProgress?:(progress:CasePartProgress)=>void;
 onPreview?:(preview:string)=>void;
 onWait?:AiWaitCallback;request?:Request
}={}){
 const cp=caseCheckpoint(plan,checkpoint);
 const remaining=plan.parts.filter(p=>!cp.complete[p.id]);
 const active=new Set<string>();let cursor=0;
 const targetMode=Boolean(dossier&&plan.parts.some(part=>part.targets?.length));
 const factIndex=targetMode&&dossier?createFactIndex(dossier.facts):null;
 const abort=()=>new DOMException("Geração cancelada.", "AbortError");
 const emit=()=>{
  onCheckpoint({signature:cp.signature,complete:{...cp.complete},failures:{...cp.failures},rawFailures:{...(cp.rawFailures??{})}});
  onProgress(casePartStatus(plan,cp,[...active]));
 };
 emit();
 const worker=async()=>{
  while(cursor<remaining.length){
   if(signal?.aborted)throw abort();
   const part=remaining[cursor++];
   active.add(part.id);delete cp.failures[part.id];delete cp.rawFailures?.[part.id];emit();
   const batch:GeneratorBatchRequest={
    version:2,index:plan.parts.indexOf(part),total:plan.parts.length,
    stage:"source",continuation:0,previousTail:""
   };
   let incoming="";
   try{
    const sections=["INFORMAÇÕES GERAIS DA TF",plan.overview];
    if(dossier&&part.targets?.length){
     // Fase 2 RAG — a unit is a group of coverage targets, not a raw chunk.
     sections.push(targetsBlock(part,dossier,factIndex),
      existingLedger(existing),requirementsLedger(dossier),
      restrictionsBlock(dossier));
    }else{
     if(dossier)sections.push(
      factsBlock(dossier,part.id.replace(/:\d+$/,"")),
      existingLedger(existing),
      requirementsLedger(dossier),
      restrictionsBlock(dossier));
     sections.push("FONTE: "+label(part),"LINHA INICIAL: "+part.line,
      "CONTEÚDO ORIGINAL DESTA PARTE:",part.text);
    }
    const task=sections.join("\n");
    const response=await request("teste",task,"",
     text=>{incoming+=text;onPreview(label(part)+": "+incoming.slice(-800));},
     signal,onWait,batch);
    if(response.truncated)throw Error("O provedor interrompeu a resposta deste bloco.");
    const raw=response.text.trim();
    const parsed=parseGeneratedCases(raw);
    const usable=onlyNewScenarioCandidates(parsed,existing)
     .filter(item=>hasCompleteGeneratedCase(item)&&
      !/^cen[áa]rio\s*\d+$/i.test(item.titulo.trim()))
     // source_index restarts at 1 in every AI response. Namespace it with the
     // deterministic source-part ID so the database idempotency key is unique
     // across parts and remains stable when a checkpoint is resumed.
     .map(item=>({...item,source_index:part.id+":"+String(item.source_index)}));
    if(part.targets?.length&&!usable.length){
     const declaredNoCoverage=noCases.test(raw)||noTargetCases.test(raw);
     throw Error(declaredNoCoverage?
      "A IA declarou que não encontrou lastro suficiente para gerar casos neste grupo. Revise os fatos associados aos alvos e tente novamente; o grupo permanece pendente.":
      "A resposta da IA não trouxe nenhum caso completo no formato esperado para este grupo. A resposta foi preservada e o grupo permanece pendente para nova tentativa.");
    }
    if(!usable.length&&!noCases.test(raw)&&!noTargetCases.test(raw))
     throw Error("A NVIDIA não retornou cenários completos com títulos descritivos para "+
      (part.targets?.length?"este grupo de alvos":"esta parte")+".");
    cp.complete[part.id]={raw,cases:usable};
   }catch(err){
    if(signal?.aborted)throw abort();
    if(incoming.trim())(cp.rawFailures??={})[part.id]=incoming.slice(0,12000);
    cp.failures[part.id]=message(err).slice(0,500);
   }finally{
    active.delete(part.id);emit();
   }
  }
 };
 const workers=Array.from({length:Math.min(CASE_PART_CONCURRENCY,remaining.length)},()=>worker());
 const settled=await Promise.allSettled(workers);
 if(signal?.aborted||settled.some(r=>r.status==="rejected"))
  throw abort();
 const result=caseResult(plan,cp,existing);
 if(result.complete===0&&result.failed>0){
  const details=Object.entries(cp.failures).map(([id,reason])=>id+": "+reason).join(" | ");
  throw Error("Nenhuma parte foi concluída. "+(details||"Revise os erros")+
   " Retome os blocos pendentes após corrigir a causa.");
 }
 return {...result,checkpoint:cp};
}
