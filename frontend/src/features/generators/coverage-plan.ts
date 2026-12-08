import type {CasePart,CasePlan,CasePartTarget} from "./case-source-plan";
import type {TfDossier,TfFact} from "./tf-dossier";
import {caseEvidenceIds} from "./case-grounding";
import type {GeneratedCase} from "../../lib/legacy/qa-workspace.mjs";

/** Fase 2 RAG — planejador de cobertura.
 * Transforma fatos verificáveis em alvos de teste antes de chamar a IA.
 * Um alvo só existe se tiver ao menos um fato; requisito em rascunho não
 * gera alvo; caso existente que já cobre o alvo é marcado, não apagado.
 * Sem número mínimo de casos: a quantidade segue os fatos e critérios.
 */
export type CoverageType="principal"|"alternativo"|"negativo"|"limite"|
 "permissao"|"persistencia"|"integracao"|"regressao";
export type CoverageTarget=CasePartTarget&{
 type:CoverageType;priority:"alta"|"media"|"baixa";
};
export type CoverageGap={
 kind:"requirement_without_fact"|"fact_without_target";detail:string;
};
export type CoveragePlan={
 targets:CoverageTarget[];gaps:CoverageGap[];warnings:string[];
 signature:string;truncated:number;
};
export type CoverageExistingCase=Pick<GeneratedCase,"titulo"|"passos"|"esperado">&{
 status?:string;
};
export type CoverageAssignment={
 covered:CoverageTarget[];pending:CoverageTarget[];
 assigned:Map<string,number[]>;duplicates:number[];
};

export const COVERAGE_TARGET_LIMIT=48;
export const TARGETS_PER_REQUEST=6;
const MAX_CRITERIA_PER_REQUIREMENT=6;
const MAX_GAP_DETAILS=30;
const MAX_FACTS_PER_TARGET=8;
const MIN_INTENT_LENGTH=12;
const NUMBER=/\d+(?:[.,]\d+)?%?/g;
const PRIORITY_ORDER:Record<CoverageTarget["priority"],number>=
 {alta:0,media:1,baixa:2};

const normalize=(value:string)=>String(value??"").toLowerCase()
 .normalize("NFD").replace(/[\u0300-\u036f]/g,"")
 .replace(/[^\p{L}\p{N}%]+/gu," ").trim();
const wordsOf=(value:string)=>new Set(
 (normalize(value).match(/[a-z]{4,}/g)??[]));
const numbersOf=(value:string)=>new Set((String(value??"").match(NUMBER)??[])
 .map(number=>number.replace("%","").replace(",",".")));
const overlapRatio=(left:Set<string>,right:Set<string>)=>{
 if(!left.size||!right.size)return 0;
 let shared=0;
 for(const word of left)if(right.has(word))shared++;
 return shared/Math.min(left.size,right.size);
};
const hash=(value:string)=>{
 let result=2166136261;
 for(const char of value)result=Math.imul(result^char.charCodeAt(0),16777619);
 return (result>>>0).toString(16);
};

export function inferCoverageType(text:string):CoverageType{
 const value=normalize(text);
 if(/permiss|perfil|acesso|autoriz|restri|usuario/.test(value))return "permissao";
 if(/integr|webhook|sincron|import|export|comunica|retorno/.test(value))
  return "integracao";
 if(/persist|salv|gravar|fechar|reabrir|recarreg|reiniciar/.test(value))
  return "persistencia";
 if(/regress|anterior|continua|permanece/.test(value))return "regressao";
 if(/\blimites?\b|\bminimos?\b|\bmaximos?\b|\bate\b|\bacima\b|\babaixo\b|\bentre\b|\d+(?:[.,]\d+)?%/
  .test(value))return "limite";
 if(/nao|nunca|impede|bloque|proib|exceto|salvo|inval|erro|falha|rejeit/.test(value))
  return "negativo";
 if(/alternativ|opcional|outro|tambem|caso contrario/.test(value))
  return "alternativo";
 return "principal";
}

/** Splits acceptance criteria into independently testable intentions.
 * A single paragraph with two sentences becomes two targets; a label or a
 * fragment shorter than the minimum is not turned into a case. */
function criteriaPieces(text:string):string[]{
 const seen=new Set<string>();
 const result:string[]=[];
 for(const line of String(text??"").replace(/\r/g,"").split(/\n+/)){
  for(const piece of line.split(/(?<=[.;!?])\s+(?=[A-ZÀ-Ý])/)){
   // Remove list markers ("1.", "2)", "-", "•") without eating a meaningful
   // leading number such as "3 dias úteis".
   const value=piece.replace(/^\s*(?:\d+[.)]|[-*•])\s+/,"").trim();
   const key=normalize(value);
   if(value.length<MIN_INTENT_LENGTH||!key||seen.has(key))continue;
   seen.add(key);result.push(value);
  }
 }
 return result;
}
export function splitCriteria(text:string):string[]{
 return criteriaPieces(text).slice(0,MAX_CRITERIA_PER_REQUIREMENT);
}

function rankFacts(facts:TfFact[],query:string):TfFact[]{
 const queryWords=wordsOf(query);
 return facts.map((fact,index)=>({fact,index,
  score:overlapRatio(queryWords,wordsOf(fact.quote))}))
  .sort((left,right)=>right.score-left.score||left.index-right.index)
  .slice(0,MAX_FACTS_PER_TARGET).map(item=>item.fact);
}
const uniqueFacts=(facts:TfFact[])=>{
 const seen=new Set<string>();
 return facts.filter(fact=>{
  if(seen.has(fact.id))return false;
  seen.add(fact.id);return true;
 });
};

type ExistingProfile={
 label:string;status?:string;words:Set<string>;numbers:Set<string>;
};
function profileExisting(existing:CoverageExistingCase[]):ExistingProfile[]{
 return existing.map((item,index)=>({
  label:"Caso existente "+(index+1)+": "+item.titulo,
  status:item.status,
  words:wordsOf([item.titulo,item.passos,item.esperado].join(" ")),
  numbers:numbersOf([item.titulo,item.passos,item.esperado].join(" "))
 }));
}
function bestExistingCase(target:CoverageTarget,dossier:TfDossier,
 existing:ExistingProfile[]):string|undefined{
 const factText=target.factIds.map(id=>dossier.factsById.get(id)?.quote??"")
  .join(" ");
 const targetNumbers=numbersOf(target.intent+" "+factText);
 const targetWords=wordsOf(target.intent);
 const factWords=wordsOf(factText);
 let best="";let bestScore=0;
 for(const item of existing){
  if(item.status==="reprovado"||item.status==="bloqueado")continue;
  // A condition/limit absent from the existing case is genuinely new.
  let missing=false;
  for(const number of targetNumbers)if(!item.numbers.has(number)){missing=true;break;}
  if(missing)continue;
  const score=overlapRatio(targetWords,item.words)*0.65+
   overlapRatio(factWords,item.words)*0.35;
  if(score<0.45||score<=bestScore)continue;
  best=item.label;bestScore=score;
 }
 return best||undefined;
}

function coverageSignature(targets:CoverageTarget[]):string{
 return hash(targets.map(target=>[
  target.id,target.type,target.intent,target.factIds.join(","),
  target.requirementIds.join(",")
 ].join("\0")).join("\x01"));
}

export function buildCoveragePlan({
 dossier,existing=[]
}:{dossier:TfDossier;existing?:CoverageExistingCase[]}):CoveragePlan{
 const warnings=[...dossier.warnings];
 const gaps:CoverageGap[]=[];
 const requirements=dossier.requirements??[];
 const approvedRequirements=requirements.filter(req=>
  !req.estado||req.estado==="aprovado");
 const draftRequirements=requirements.filter(req=>
  req.estado&&req.estado!=="aprovado");
 if(draftRequirements.length)warnings.push(draftRequirements.length+
  " requisito(s) não aprovado(s) não geraram alvo de cobertura; os fatos "+
  "derivados deles permanecem marcados como \"a confirmar\".");
 const approvedFacts=dossier.facts.filter(fact=>fact.approved);
 const used=new Set<string>();
 const drafts:Array<Omit<CoverageTarget,"id">>=[];

 const add=(target:Omit<CoverageTarget,"id">)=>{
  const facts=uniqueFacts(target.factIds.map(id=>dossier.factsById.get(id))
   .filter((fact):fact is TfFact=>Boolean(fact)));
  if(!facts.length)return false;
  drafts.push({...target,factIds:facts.map(fact=>fact.id)});
  for(const fact of facts)used.add(fact.id);
  return true;
 };

 // 1. Each approved requirement criterion becomes a target backed by facts.
 for(const requirement of approvedRequirements){
  const code=requirement.codigo||requirement.id;
  const facts=approvedFacts.filter(fact=>fact.requirementIds.includes(code));
  if(!facts.length){
   gaps.push({kind:"requirement_without_fact",
    detail:"Requisito "+code+" não possui fato verificável no dossiê."});
   continue;
  }
  const allCriteria=criteriaPieces(requirement.criterios_aceite);
  const criteria=allCriteria.slice(0,MAX_CRITERIA_PER_REQUIREMENT);
  if(allCriteria.length>criteria.length)warnings.push("Requisito "+code+": "+
   (allCriteria.length-criteria.length)+" critério(s) além do limite de "+
   MAX_CRITERIA_PER_REQUIREMENT+" não geraram alvo; divida o requisito para "+
   "cobrir o restante.");
  if(!criteria.length)
   criteria.push((requirement.titulo||requirement.descricao||code).trim());
  for(const criterion of criteria){
   const chosen=rankFacts(facts,criterion);
   add({intent:criterion,type:inferCoverageType(criterion),
    factIds:chosen.map(fact=>fact.id),requirementIds:[code],priority:"alta"});
  }
 }

 // 2. Main flow from the correction/after facts; the description is the
 // fallback when the TF does not explicitly document the implemented change.
 const taskFacts=approvedFacts.filter(fact=>fact.source==="TF"&&
  !fact.requirementIds.length);
 const correction=taskFacts.filter(fact=>
  /agora|a partir de|passa a|passou a|correcao|corrigid|implementad|alteracao implementada/i
   .test(normalize(fact.quote)));
 const mainFacts=correction.length?correction:taskFacts;
 if(mainFacts.length){
  // Prefer a positive flow statement for the main target. When the only
  // correction is a blocking rule, its inferred type is used so the same
  // fact does not become a duplicate "principal" + "negativo" target.
  const preferred=mainFacts.filter(fact=>
   inferCoverageType(fact.quote)==="principal");
  const pool=preferred.length?preferred:mainFacts;
  const chosen=rankFacts(pool,pool[0].quote);
  add({intent:chosen[0].quote,type:inferCoverageType(chosen[0].quote),
   factIds:chosen.map(fact=>fact.id),requirementIds:[],priority:"alta"});
 }

 // 3. Negation, limit, permission, persistence, integration and regression
 // become their own targets only when the source actually documents them.
 const signalOrder:CoverageType[]=["negativo","limite","permissao",
  "persistencia","integracao","regressao","alternativo"];
 const candidates=approvedFacts.filter(fact=>fact.source!=="existing"&&
  !fact.requirementIds.length);
 const groups=new Map<CoverageType,TfFact[]>();
 for(const fact of candidates){
  const type=inferCoverageType(fact.quote);
  if(type==="principal")continue;
  const list=groups.get(type)??[];
  list.push(fact);groups.set(type,list);
 }
 for(const type of signalOrder){
  const facts=groups.get(type)??[];
  if(!facts.length)continue;
  const chosen=rankFacts(facts,facts[0].quote);
  add({intent:chosen[0].quote,type,
   factIds:chosen.map(fact=>fact.id),requirementIds:[],
   priority:type==="negativo"||type==="limite"?"alta":"media"});
 }

 // 4. Documents, attachments and evidence metadata contribute at least one
 // target each, so a long document is not silently reduced to its signals.
 const documentSourceIds=[...new Set(approvedFacts.filter(fact=>
  (fact.source==="document"||fact.source==="file"||fact.source==="evidence")&&
  !used.has(fact.id)).map(fact=>fact.sourceId))];
 const documentSources=documentSourceIds.slice(0,6);
 if(documentSourceIds.length>documentSources.length)warnings.push(
  (documentSourceIds.length-documentSources.length)+" fonte(s) de documento/anexo "+
  "não geraram alvo próprio além das 6 primeiras; os fatos com número, entidade "+
  "ou regra continuam listados como lacuna.");
 for(const sourceId of documentSources){
  const facts=approvedFacts.filter(fact=>fact.sourceId===sourceId&&
   !used.has(fact.id));
  if(!facts.length)continue;
  const chosen=rankFacts(facts,facts[0].quote);
  add({intent:chosen[0].quote,type:inferCoverageType(chosen[0].quote),
   factIds:chosen.map(fact=>fact.id),requirementIds:[],priority:"media"});
 }

 // 5. Merge duplicated intentions and cap the plan with an explicit warning.
 const merged=new Map<string,Omit<CoverageTarget,"id">>();
 for(const target of drafts){
  const key=normalize(target.intent)+"|"+target.type;
  const previous=merged.get(key);
  if(!previous){merged.set(key,target);continue;}
  previous.factIds=[...new Set([...previous.factIds,...target.factIds])];
  previous.requirementIds=[...new Set([
   ...previous.requirementIds,...target.requirementIds])];
  if(PRIORITY_ORDER[target.priority]<PRIORITY_ORDER[previous.priority])
   previous.priority=target.priority;
 }
 const unique=[...merged.values()].sort((left,right)=>
  PRIORITY_ORDER[left.priority]-PRIORITY_ORDER[right.priority]);
 const truncated=Math.max(0,unique.length-COVERAGE_TARGET_LIMIT);
 if(truncated)warnings.push(truncated+" alvo(s) excederam o limite de "+
  COVERAGE_TARGET_LIMIT+" e não entraram na geração; os fatos correspondentes "+
  "aparecem como lacuna no painel de cobertura.");
 const targets=unique.slice(0,COVERAGE_TARGET_LIMIT).map((target,index)=>({
  ...target,id:"T-"+String(index+1).padStart(3,"0")
 }));

 // 6. Attach additional facts to the closest compatible target before
 // reporting gaps. Requirement identity is authoritative; otherwise require
 // at least two shared terms and 25% coverage of the target intent. This
 // avoids both orphaning relevant evidence and attaching by one generic word.
 const assignedFacts=new Set(targets.flatMap(target=>target.factIds));
 for(const fact of approvedFacts){
  if(fact.source==="existing"||assignedFacts.has(fact.id))continue;
  const factWords=wordsOf(fact.quote);
  let best:CoverageTarget|undefined,bestScore=0;
  for(const target of targets){
   if(target.factIds.length>=MAX_FACTS_PER_TARGET)continue;
   const sameRequirement=fact.requirementIds.some(code=>
    target.requirementIds.includes(code));
   const targetWords=wordsOf(target.intent);
   let shared=0;
   for(const word of targetWords)if(factWords.has(word))shared++;
   const score=targetWords.size?shared/targetWords.size:0;
   if(sameRequirement){best=target;bestScore=2;break;}
   if(shared>=2&&score>=0.25&&score>bestScore){
    best=target;bestScore=score;
   }
  }
  if(best){best.factIds.push(fact.id);assignedFacts.add(fact.id);}
 }

 // 7. Existing cases are references, never new targets.
 const profiles=profileExisting(existing);
 for(const target of targets){
  const match=bestExistingCase(target,dossier,profiles);
  if(match)target.alreadyCoveredBy=match;
 }

 // 8. Facts that did not reach any target stay visible as gaps.
 const referenced=new Set(targets.flatMap(target=>target.factIds));
 const uncovered=approvedFacts.filter(fact=>fact.source!=="existing"&&
  !referenced.has(fact.id)&&(fact.requirementIds.length>0||
  fact.numbers.length>0||fact.entities.length>0||
  /nao|deve|bloque|impede|permiss|salv|gravar|integr|limite/i
   .test(normalize(fact.quote))));
 for(const fact of uncovered.slice(0,MAX_GAP_DETAILS))
  gaps.push({kind:"fact_without_target",
   detail:"["+fact.id+"] "+fact.quote.slice(0,180)});
 if(uncovered.length>MAX_GAP_DETAILS)warnings.push(
  (uncovered.length-MAX_GAP_DETAILS)+" fato(s) sem alvo além dos "+
  MAX_GAP_DETAILS+" exibidos; amplie os critérios ou divida a TF.");
 if(!targets.length)warnings.push(
  "O dossiê não gerou alvos de cobertura; a geração usa o chunking por fonte como fallback.");

 return {targets,gaps,warnings,truncated,
  signature:coverageSignature(targets)};
}

/** Converts the coverage plan into a CasePlan of target groups. The existing
 * generator, checkpoint, progress and dedupe pipeline are reused unchanged;
 * only the unit of work changes from a source part to a group of targets. */
export function buildTargetPlan(plan:CasePlan,coverage:CoveragePlan,
 dossier:TfDossier,{perRequest=TARGETS_PER_REQUEST}:{perRequest?:number}={}):CasePlan{
 const size=Math.max(1,Math.min(12,Math.floor(perRequest)));
 const pending=coverage.targets.filter(target=>!target.alreadyCoveredBy);
 const warnings=[...plan.warnings];
 for(const warning of coverage.warnings)
  if(!warnings.includes(warning))warnings.push(warning);
 // Nothing pending means every target is already covered by a saved case:
 // keep the source plan untouched instead of producing a zero-part plan.
 if(!pending.length)return {...plan,warnings};
 const batches:CoverageTarget[][]=[];
 for(let index=0;index<pending.length;index+=size)
  batches.push(pending.slice(index,index+size));
 const parts:CasePart[]=batches.map((targets,index)=>{
  const text=targets.map(target=>{
   const facts=target.factIds.map(id=>dossier.factsById.get(id))
    .filter((fact):fact is TfFact=>Boolean(fact));
   return ["["+target.id+"] "+target.intent,
    ...facts.map(fact=>"  ["+fact.id+"] "+fact.quote)].join("\n");
  }).join("\n");
  return {id:"target:"+targets.map(target=>target.id).join("+"),
   label:targets.length===1?"Alvo "+targets[0].id:
    "Alvos "+targets[0].id+" a "+targets[targets.length-1].id,
   kind:"task" as const,index,total:batches.length,line:1,text,targets};
 });
 return {...plan,parts,signature:plan.signature+"|coverage:"+
  coverage.signature+"|pending:"+pending.map(target=>target.id).join(","),
  warnings,chars:parts.reduce((sum,part)=>sum+part.text.length,0)};
}

/** Matches generated cases back to targets using the evidence IDs they cite
 * plus lexical relation. Cases for an already-covered target are counted as
 * duplicates, never silently discarded. */
export function coverageForCases(
 targets:CoverageTarget[],
 cases:(Pick<GeneratedCase,"titulo"|"passos"|"esperado">&
  Partial<Pick<GeneratedCase,"evidencias"|"observacoes">>)[]
):CoverageAssignment{
 const assigned=new Map<string,number[]>();
 const duplicates:number[]=[];
 cases.forEach((item,index)=>{
  const text=[item.titulo,item.passos,item.esperado].join(" ");
  const evidence=new Set(caseEvidenceIds({
   evidencias:item.evidencias,observacoes:item.observacoes??""
  }));
  let bestId="";let bestScore=0;
  for(const target of targets){
   const evidenceScore=target.factIds.length?
    Math.min(1,target.factIds.filter(id=>evidence.has(id)).length/
     Math.min(target.factIds.length,4)):0;
   const lexical=overlapRatio(wordsOf(text),wordsOf(target.intent));
   const score=evidenceScore*0.65+lexical*0.35;
   if(score>bestScore){bestScore=score;bestId=target.id;}
  }
  if(!bestId||bestScore<0.3)return;
  const target=targets.find(value=>value.id===bestId);
  if(!target)return;
  if(target.alreadyCoveredBy||assigned.has(bestId))duplicates.push(index);
  const list=assigned.get(bestId)??[];
  list.push(index);assigned.set(bestId,list);
 });
 const covered=targets.filter(target=>Boolean(target.alreadyCoveredBy)||
  assigned.has(target.id));
 const pending=targets.filter(target=>!target.alreadyCoveredBy&&
  !assigned.has(target.id));
 return {covered,pending,assigned,duplicates};
}
