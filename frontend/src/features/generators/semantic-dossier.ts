import type {CasePlan,CaseRequirement,CaseSource} from "./case-source-plan";
import type {SemanticCoverage,VerifiedFact} from "./semantic-context";
import type {SemanticDossierFact,SemanticDossierInput} from "./tf-dossier";
import {canonicalFactKey} from "./tf-dossier";

/** Fase 3 RAG — ponte entre a análise semântica e o dossiê.
 * A extração semântica lê a TF e os anexos em blocos; cada citação já foi
 * conferida contra o texto do bloco. Aqui ela volta para a fonte real, ganha
 * linha e proveniência e só então é fundida aos fatos determinísticos.
 * Nenhuma citação sem correspondência textual entra no dossiê.
 */
export type TestSemanticText={task:string;requirements:string;sources:number};
export const TEST_SEMANTIC_TASK_LIMIT=30000;
export const TEST_SEMANTIC_REQUIREMENT_LIMIT=20000;
export const TEST_SEMANTIC_SOURCE_LIMIT=3;
const HEADER=/^\s*## FONTE:[^\n]*\n/;

const eligible=(source:CaseSource,kind:"TF"|"REQ")=>
 source.id!=="existing"&&source.id!=="instructions"&&
 (kind==="REQ"?source.kind==="requirement":source.kind!=="requirement");

/** Builds the semantic source text from the same sources used by test mode.
 * Existing cases are references, not new factual targets; QA instructions are
 * restrictions, never facts. Every included source keeps an explicit header.
 */
export function buildTestSemanticText(plan:CasePlan):TestSemanticText{
 const taskSources=plan.sources.filter(source=>eligible(source,"TF"));
 const requirementSources=plan.sources.filter(source=>eligible(source,"REQ"));
 const join=(sources:CaseSource[])=>sources.map(source=>
  "## FONTE: "+source.label+"\n"+source.text).join("\n\n");
 return {task:join(taskSources),requirements:join(requirementSources),
  sources:taskSources.length+requirementSources.length};
}
export function needsTestSemanticExtraction(text:TestSemanticText):boolean{
 return text.task.length>TEST_SEMANTIC_TASK_LIMIT||
  text.requirements.length>TEST_SEMANTIC_REQUIREMENT_LIMIT||
  text.sources>TEST_SEMANTIC_SOURCE_LIMIT;
}

/** Maps verified quotes back to their real sources. A quote that is not an
 * exact substring of the source it came from is counted as unlocated and
 * never becomes a fact. Duplicates from TF and REQ stay as separate entries
 * so buildTfDossier can merge both origins under one canonical fact.
 */
export function semanticDossierInput({
 plan,requirements=[],facts,coverage,reviewNote="",pendingReview=false
}:{
 plan:CasePlan;requirements?:CaseRequirement[];facts:VerifiedFact[];
 coverage:SemanticCoverage;reviewNote?:string;pendingReview?:boolean;
}):SemanticDossierInput{
 const reqBySource=new Map(requirements.map(req=>["req:"+req.id,req]));
 const seen=new Set<string>();
 const items:SemanticDossierFact[]=[];
 let unlocated=0;
 for(const fact of facts){
  const quote=fact.quote.replace(HEADER,"").trim();
  if(!quote){unlocated++;continue;}
  const key=canonicalFactKey(quote);
  if(!key){unlocated++;continue;}
  const hit=plan.sources.filter(source=>eligible(source,fact.source))
   .map(source=>({source,index:source.text.indexOf(quote)}))
   .find(item=>item.index>=0);
  if(!hit){unlocated++;continue;}
  const fingerprint=hit.source.id+"\u241f"+key;
  if(seen.has(fingerprint))continue;
  seen.add(fingerprint);
  const req=reqBySource.get(hit.source.id);
  const approved=req?(!req.estado||req.estado==="aprovado"):true;
  const requirementIds=req?.codigo?[req.codigo]:[];
  const label=hit.source.kind==="task"?"TF":req?.codigo||hit.source.label;
  items.push({category:fact.category,quote,sourceId:hit.source.id,label,
   line:hit.source.text.slice(0,hit.index).split("\n").length,
   approved,requirementIds});
 }
 return {facts:items,totalChunks:coverage.totalChunks,
  analyzedChunks:coverage.analyzedChunks,failedChunks:coverage.failedChunks,
  unverifiedQuotes:coverage.unverifiedQuotes,
  budgetOmissions:coverage.budgetOmissions,unlocated,reviewNote,pendingReview};
}
