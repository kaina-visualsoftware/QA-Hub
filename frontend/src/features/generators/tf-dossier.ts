import type {CasePlan,CaseRequirement,CaseSource} from "./case-source-plan";

/** Fase 1 RAG — dossiê factual da TF.
 * Cada fato é uma linha verificável de uma fonte real, com ID estável,
 * origem e linha. Instruções do QA viram restrições, nunca fatos.
 * Nenhuma fonte é descartada em silêncio: cortes viram `warnings`.
 */
export type TfFactOrigin={
 source:"TF"|"REQ"|"existing"|"file"|"document"|"evidence";
 sourceId:string;label:string;line:number;
};
export type TfFact={
 id:string;source:TfFactOrigin["source"];sourceId:string;line:number;
 category:string;quote:string;canonicalKey:string;
 entities:string[];numbers:string[];requirementIds:string[];
 approved:boolean;origins:TfFactOrigin[];
 /** "semantic" means an exact quote selected by AI and verified against the
  * source; deterministic facts are extracted locally, line by line. */
 extraction?:"deterministic"|"semantic";
};
/** A verified semantic quote already mapped back to its real case source.
 * `buildTfDossier` merges it with the deterministic facts by canonical text. */
export type SemanticDossierFact={
 category:string;quote:string;sourceId:string;label:string;line:number;
 approved:boolean;requirementIds:string[];
};
export type SemanticDossierInput={
 facts:SemanticDossierFact[];
 totalChunks:number;analyzedChunks:number;failedChunks:number;
 unverifiedQuotes:number;budgetOmissions:number;unlocated:number;
 reviewNote:string;
 /** The analysis exists but was not fully reviewed/approved; facts are
  * intentionally empty and the dossier must say so. */
 pendingReview?:boolean;
};
export type TfDossier={
 facts:TfFact[];
 factsById:Map<string,TfFact>;
 bySource:Map<string,TfFact[]>;
 warnings:string[];
 restrictions:string;
 truncated:number;
 requirements?:CaseRequirement[];
 semanticFacts?:number;
};

export const DOSSIER_FACT_LIMIT=800;
const MIN_FACT_LENGTH=12;
const MAX_FACTS_PER_RENDER=800;
const LABEL_PREFIX=/^[^:\n]{1,60}:\s+/;
const NON_FACT_LINE=/^(?:pesquisar(?:\.{3}|…)?|n[ºo°.]?\s*tarefa(?:\s*#?\d+)?|tarefa\s*#?\d+|relacionadas?|m[oó]dulo\s*\/\s*menu|https?:\/\/\S+|v\.\d[\d.]*|(?:\d{1,2}\/){2}\d{2,4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?|[\w .-]+\.(?:png|jpe?g|pdf|docx?|xlsx?))$/i;
const NUMBER_TOKEN=/\d+(?:[.,]\d+)?%?/g;
const ENTITY_TOKEN=/[A-ZÀ-Ý][\wÀ-ÿ]+(?:[ \t]*(?:>>|>|\/)[ \t]*[A-ZÀ-Ý][\wÀ-ÿ]+)+/g;

const canonical=(value:string)=>value.toLowerCase()
 .normalize("NFD").replace(/[\u0300-\u036f]/g,"")
 .replace(/[^\p{L}\p{N}%]+/gu," ").trim();
/** Shared with semantic-dossier.ts so both extractions merge by the same key. */
export const canonicalFactKey=(value:string)=>canonical(value);
const originKind=(kind:CaseSource["kind"]):TfFactOrigin["source"]=>
 kind==="task"?"TF":kind==="requirement"?"REQ":kind==="existing"?"existing":
 kind==="document"?"document":kind==="evidence"?"evidence":"file";
const categoryOf=(kind:CaseSource["kind"]):string=>
 kind==="task"?"regra":kind==="requirement"?"requisito":
 kind==="existing"?"caso existente":kind==="document"?"documento":
 kind==="evidence"?"evidência":"anexo";
const tokens=(value:string,regex:RegExp)=>value.match(regex)??[];

export function buildTfDossier({
 plan,requirements=[],semantic
}:{plan:CasePlan;requirements?:CaseRequirement[];semantic?:SemanticDossierInput}):TfDossier{
 const warnings=[...plan.warnings];
 const instructions=plan.sources.find(source=>source.id==="instructions")?.text??"";
 const restrictions=[instructions,semantic?.reviewNote??""].filter(Boolean).join("\n\n");
 const reqBySource=new Map<string,CaseRequirement>();
 for(const req of requirements)reqBySource.set("req:"+req.id,req);
 type Draft=Omit<TfFact,"id">;
 const drafts:Draft[]=[];
 const byKey=new Map<string,Draft>();
 const producedSources=new Set<string>();
 for(const source of plan.sources){
  // QA instructions are restrictions on coverage, never factual evidence.
  if(source.id==="instructions")continue;
  const req=reqBySource.get(source.id);
  const codigo=req?.codigo||(/^Código:\s*(\S+)/m.exec(source.text)?.[1])||"";
  const approved=req?.estado?req.estado==="aprovado":true;
  const kind=originKind(source.kind);
  let caseLabel="";
  let lineNo=0;
  for(const rawLine of source.text.split("\n")){
   lineNo++;
   const heading=/^Caso existente (\d+):/.exec(rawLine);
   if(heading)caseLabel="Caso existente "+heading[1];
   const value=rawLine.replace(LABEL_PREFIX,"").trim();
   // Trailing-colon lines are labels/headers, not verifiable statements.
   if(!value||/:\s*$/.test(value)||value.length<MIN_FACT_LENGTH||
    NON_FACT_LINE.test(value))continue;
   const key=canonical(value);
   if(!key)continue;
   const label=source.kind==="existing"&&caseLabel?caseLabel:
    source.kind==="task"?"TF":source.kind==="requirement"&&codigo?codigo:source.label;
   const origin:TfFactOrigin={source:kind,sourceId:source.id,label,line:lineNo};
   producedSources.add(source.id);
   const merged=byKey.get(key);
   if(merged){
    if(!merged.origins.some(item=>item.sourceId===source.id))merged.origins.push(origin);
    if(source.kind==="requirement"&&codigo&&!merged.requirementIds.includes(codigo))
     merged.requirementIds.push(codigo);
    merged.approved=merged.approved&&approved;
    continue;
   }
   const draft:Draft={
    source:kind,sourceId:source.id,line:lineNo,category:categoryOf(source.kind),
    quote:value,canonicalKey:key,entities:tokens(value,ENTITY_TOKEN),
    numbers:tokens(value,NUMBER_TOKEN),
    requirementIds:source.kind==="requirement"&&codigo?[codigo]:[],
    approved,origins:[origin],extraction:"deterministic"
   };
   drafts.push(draft);byKey.set(key,draft);
  }
 }
 // Fase 3 — merge verified semantic quotes into the same dossier. They use
 // the same canonical key as local facts, so an exact repetition becomes an
 // extra origin instead of a duplicate. A semantic failure simply leaves the
 // deterministic facts untouched.
 if(semantic){
  const sourceById=new Map(plan.sources.map(source=>[source.id,source]));
  let missingSources=0;
  for(const item of semantic.facts){
   const source=sourceById.get(item.sourceId);
   if(!source){missingSources++;continue;}
   const key=canonicalFactKey(item.quote);
   if(!key)continue;
   const kind=originKind(source.kind);
   const origin:TfFactOrigin={source:kind,sourceId:source.id,
    label:item.label,line:item.line};
   producedSources.add(source.id);
   const merged=byKey.get(key);
   if(merged){
    if(!merged.origins.some(existing=>existing.sourceId===source.id))
     merged.origins.push(origin);
    for(const code of item.requirementIds)
     if(!merged.requirementIds.includes(code))merged.requirementIds.push(code);
    merged.approved=merged.approved&&item.approved;
    continue;
   }
   const draft:Draft={source:kind,sourceId:source.id,line:item.line,
    category:item.category,quote:item.quote,canonicalKey:key,
    entities:tokens(item.quote,ENTITY_TOKEN),numbers:tokens(item.quote,NUMBER_TOKEN),
    requirementIds:[...item.requirementIds],approved:item.approved,
    origins:[origin],extraction:"semantic"};
   drafts.push(draft);byKey.set(key,draft);
  }
  if(missingSources)warnings.push(missingSources+
   " fato(s) semânticos apontam para uma fonte fora do plano e foram ignorados.");
 }
 const truncated=Math.max(0,drafts.length-DOSSIER_FACT_LIMIT);
 if(truncated)warnings.push(truncated+" fato(s) além do limite de "+
  DOSSIER_FACT_LIMIT+" não entraram no dossiê; revise ou divida as fontes "+
  "para reduzir conteúdo, sem remover fontes manualmente.");
 const facts=drafts.slice(0,DOSSIER_FACT_LIMIT).map((draft,index)=>
  ({...draft,id:"F-"+String(index+1).padStart(3,"0")}));
 // Sources that produced no verifiable fact stay visible as warnings.
 for(const source of plan.sources){
  if(source.id==="instructions")continue;
  if(!producedSources.has(source.id))
   warnings.push(source.label+" sem fato verificável extraído; revise o conteúdo desta fonte.");
 }
 for(const req of requirements){
  if(req.estado&&req.estado!=="aprovado"&&
   facts.some(fact=>fact.requirementIds.includes(req.codigo)))
   warnings.push("Requisito "+(req.codigo||req.id)+" ("+req.estado+
    ") não está aprovado: fatos derivados ficam marcados como \"a confirmar\".");
 }
 if(semantic){
  const unanalyzed=Math.max(0,semantic.totalChunks-semantic.analyzedChunks);
  // failedChunks counts both unanalyzed blocks and analyzed blocks with no
  // usable quote; subtract the former so the two warnings do not double-count.
  const emptyAnalyzed=Math.max(0,semantic.failedChunks-unanalyzed);
  if(semantic.pendingReview)warnings.push(
   "A análise semântica não foi concluída e aprovada; o dossiê usa somente os "+
   "fatos determinísticos e nenhuma citação da IA foi adicionada.");
  if(unanalyzed>0)warnings.push(unanalyzed+" de "+semantic.totalChunks+
   " bloco(s) do texto não foram analisados pela IA; a cobertura semântica está "+
   "incompleta e os fatos determinísticos continuam disponíveis.");
  if(emptyAnalyzed>0)warnings.push(emptyAnalyzed+
   " bloco(s) analisados não retornaram citação verificável; nenhum fato foi "+
   "inventado para eles.");
  if(semantic.unverifiedQuotes>0)warnings.push(semantic.unverifiedQuotes+
   " citação(ões) da IA foram rejeitadas por não coincidirem exatamente com a "+
   "fonte; nenhuma foi usada.");
  if(semantic.unlocated>0)warnings.push(semantic.unlocated+
   " citação(ões) semânticas não foram localizadas na fonte original e foram ignoradas.");
  if(semantic.budgetOmissions>0)warnings.push(semantic.budgetOmissions+
   " fato(s) semânticos ficaram fora do orçamento do contexto; a matriz exibida "+
   "já informa o corte.");
 }
 const factsById=new Map(facts.map(fact=>[fact.id,fact]));
 const bySource=new Map<string,TfFact[]>();
 for(const fact of facts)for(const origin of fact.origins){
  const list=bySource.get(origin.sourceId)??[];
  if(!list.includes(fact))list.push(fact);
  bySource.set(origin.sourceId,list);
 }
 return {facts,factsById,bySource,warnings,restrictions,truncated,requirements,
  semanticFacts:facts.filter(fact=>fact.extraction==="semantic").length};
}

/** Compact, budget-bounded rendering used as revision context.
 * The cut is always announced — no silent character omission. */
export function renderDossier(dossier:TfDossier,budget=30000):string{
 const header="DOSSIÊ FACTUAL — cite os fatos pelo ID na seção Evidências de cada caso.";
 const footerOf=(cut:number)=>{
  const parts:string[]=[];
  if(cut>0)parts.push("… "+cut+" fato(s) fora do limite deste dossiê ("+
   budget+" caracteres).");
  if(dossier.truncated>0)parts.push(dossier.truncated+
   " fato(s) excederam o limite de "+DOSSIER_FACT_LIMIT+" e ficaram fora do dossiê.");
  return parts.join("\n");
 };
 const factLines=dossier.facts.slice(0,MAX_FACTS_PER_RENDER).map(fact=>{
  const origins=fact.origins.map(origin=>origin.label).join(" · ");
  const semantic=fact.extraction==="semantic"?" — citação verificada por IA":"";
  const flag=fact.approved?"":" — a confirmar (requisito não aprovado)";
  return "["+fact.id+"] "+fact.quote+"  (origem: "+origins+")"+semantic+flag;
 });
 let bodyLength=0,end=0;
 while(end<factLines.length){
  const cut=factLines.length-(end+1);
  const footer=footerOf(cut);
  const add=factLines[end].length+(end>0?1:0);
  const total=header.length+1+bodyLength+add+(footer?footer.length+1:0);
  if(total>budget)break;
  bodyLength+=add;end++;
 }
 const footer=footerOf(factLines.length-end);
 const rendered=[header,...factLines.slice(0,end),footer]
  .filter(Boolean).join("\n");
 return rendered.length>budget?rendered.slice(0,budget):rendered;
}

/** Dense UI chip: the human-readable origins of one fact. */
export function factChipLabel(fact:TfFact):string{
 const label=fact.origins.map(origin=>origin.label).join(" · ");
 return fact.extraction==="semantic"?label+" · IA verificada":label;
}
