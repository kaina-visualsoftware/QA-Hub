import type {GeneratedCase} from "../../lib/legacy/qa-workspace.mjs";
import type {CaseGroundingIssue} from "../../lib/legacy/qa-workspace.mjs";
import type {TfDossier,TfFact} from "./tf-dossier";

/** Fase 1 RAG — contrato de evidência dos casos gerados.
 * Um caso só é considerado lastrado quando cita fatos existentes do dossiê
 * e nenhum número/caminho do caso foge desses fatos. Problemas ficam
 * visíveis e desmarcados por padrão; nunca um caso é descartado em silêncio.
 */
export type GroundingResult={
 ok:boolean;evidenceIds:string[];issues:CaseGroundingIssue[];
};

const EVIDENCE_ID=/(?<![A-Za-z])F-?\s*(\d+)/gi;
const STEP_PREFIX=/^[ \t]*\d+\.[ \t]*/gm;
const NUMBER_TOKEN=/\d+(?:[.,]\d+)?%?/g;
const ENTITY_TOKEN=/[A-ZÀ-Ý][\wÀ-ÿ]+(?:[ \t]*(?:>>|>|\/)[ \t]*[A-ZÀ-Ý][\wÀ-ÿ]+)+/g;
const RELEVANCE_THRESHOLD=0.25;

export function parseEvidenceRefs(text:string):string[]{
 const ids:string[]=[];const seen=new Set<string>();
 for(const match of String(text??"").matchAll(EVIDENCE_ID)){
  const id="F-"+match[1].padStart(3,"0");
  if(!seen.has(id)){seen.add(id);ids.push(id);}
 }
 return ids;
}

/** Recovers evidence from the folded "Evidências:" block in `observacoes`
 * when the structured field is absent (older cases, manual edits). */
function refsFromObservacoes(text:string):string[]{
 const lines=String(text??"").split(/\r?\n/);
 const start=lines.findIndex(line=>
  /^\s*#{0,3}\s*Evid[eê]ncias?\s*[:：]?\s*$/i.test(line));
 if(start<0)return [];
 const collected:string[]=[];
 for(let index=start+1;index<lines.length;index++){
  const line=lines[index];
  if(!line.trim()||/:\s*$/.test(line.trim()))break;
  collected.push(line);
 }
 return parseEvidenceRefs(collected.join(" "));
}

export function caseEvidenceIds(item:Pick<GeneratedCase,"evidencias"|"observacoes">):string[]{
 if(item.evidencias?.length)return item.evidencias;
 return refsFromObservacoes(item.observacoes);
}

const numberCore=(value:string)=>value.replace(/%$/,"").replace(",",".");
const wordsOf=(value:string)=>new Set(
 (value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"")
  .match(/[a-z]{4,}/g)??[]));

export function groundGeneratedCase(
 item:GeneratedCase,facts:TfFact[]
):GroundingResult{
 const evidenceIds=caseEvidenceIds(item);
 const issues:CaseGroundingIssue[]=[];
 if(!evidenceIds.length){
  issues.push({kind:"missing_evidence",
   detail:"Caso sem seção de Evidências: nenhum fato da TF é citado."});
  return {ok:false,evidenceIds,issues};
 }
 const byId=new Map(facts.map(fact=>[fact.id,fact]));
 const cited:TfFact[]=[];
 for(const id of evidenceIds){
  const fact=byId.get(id);
  if(fact)cited.push(fact);
  else issues.push({kind:"unknown_evidence",
   detail:"Fato "+id+" não existe no dossiê enviado."});
 }
 if(!cited.length)return {ok:false,evidenceIds,issues};
 const corpus=cited.map(fact=>fact.quote).join("\n");
 const caseText=[item.titulo,item.passos,item.esperado].join("\n");
 const stepFree=caseText.replace(STEP_PREFIX," ");
 const factNumbers=new Set((corpus.match(NUMBER_TOKEN)??[])
  .map(numberCore));
 for(const token of stepFree.match(NUMBER_TOKEN)??[]){
  if(!factNumbers.has(numberCore(token)))
   issues.push({kind:"ungrounded_numbers",
    detail:"Número sem lastro nos fatos citados: "+token+"."});
 }
 const factEntities=new Set(corpus.match(ENTITY_TOKEN)??[]);
 for(const entity of caseText.match(ENTITY_TOKEN)??[]){
  if(!factEntities.has(entity))
   issues.push({kind:"ungrounded_entities",
    detail:"Caminho/entidade sem lastro nos fatos citados: "+entity+"."});
 }
 const caseWords=wordsOf(stepFree);
 const factWords=wordsOf(corpus);
 let shared=0;
 for(const word of caseWords)if(factWords.has(word))shared++;
 const ratio=caseWords.size?shared/caseWords.size:1;
 if(ratio<RELEVANCE_THRESHOLD)
  issues.push({kind:"low_relevance",
   detail:"Baixa relação lexical ("+Math.round(ratio*100)+
    "%) com os fatos citados; o caso parece não tratar destes fatos."});
 return {ok:issues.length===0,evidenceIds,issues};
}

/** Annotates without deleting: problematic cases stay visible and become
 * deselected by default so the QA decides, never the pipeline. */
export function annotateGroundedCases(
 cases:GeneratedCase[],dossier:TfDossier
):GeneratedCase[]{
 return cases.map(item=>{
  const result=groundGeneratedCase(item,dossier.facts);
  return {...item,grounding:result.issues,
   selected:result.issues.length?false:item.selected!==false};
 });
}
