import type {GeneratedCase} from "../../lib/legacy/qa-workspace.mjs";

/** Fase 4 RAG — linter de linguagem humanizada.
 * O resultado é um aviso acionável: nenhum texto é reescrito, nenhum caso é
 * descartado e nenhum salvamento é bloqueado automaticamente. Fatos, números
 * e permissões continuam sob revisão humana.
 */
export type LanguageIssueCode =
 "technical_term"|"technical_density"|"long_sentence"|"acronym_density"|
 "uppercase"|"repeated_sentence";

export type LanguageIssue={
 code:LanguageIssueCode;message:string;excerpt?:string;
};
export type LanguageSection={label:string;text:string};
export type LanguageMetrics={
 words:number;sentences:number;averageWordsPerSentence:number;
 technicalTerms:Array<{term:string;count:number}>;technicalDensity:number;
 acronyms:string[];acronymDensity:number;uppercaseWords:string[];
 repeatedSentences:Array<{text:string;sections:string[];count:number}>;
};
export type LanguageCheck={ok:boolean;issues:LanguageIssue[];metrics:LanguageMetrics};

export const LANGUAGE_LIMITS={
 maxAverageWordsPerSentence:28,
 maxTechnicalDensity:2,
 maxAcronymDensity:8,
 maxUppercaseWords:3,
 minRepeatedWords:7
} as const;

type Limits=typeof LANGUAGE_LIMITS;
type LanguageOptions=Partial<Limits>&{ignoreUppercaseSections?:string[]};

const TECHNICAL_TERMS:Array<{term:string;pattern:string}>= [
 {term:"select",pattern:"\\bselect\\b"},
 {term:"insert",pattern:"\\binsert\\b"},
 {term:"update",pattern:"\\bupdate\\b"},
 {term:"delete",pattern:"\\bdelete\\b"},
 {term:"drop",pattern:"\\bdrop\\b"},
 {term:"truncate",pattern:"\\btruncate\\b"},
 {term:"trigger",pattern:"\\btrigger\\b"},
 {term:"payload",pattern:"\\bpayload\\b"},
 {term:"endpoint",pattern:"\\bendpoint\\b"},
 {term:"json",pattern:"\\bjson\\b"},
 {term:"xml",pattern:"\\bxml\\b"},
 {term:"sql",pattern:"\\bsql\\b"},
 {term:"stack trace",pattern:"\\bstack\\s+trace\\b"},
 {term:"banco de dados",pattern:"\\bbanco\\s+de\\s+dados\\b"},
 {term:"tabela",pattern:"\\btabela\\b"},
 {term:"schema",pattern:"\\bschema\\b"},
 {term:"api",pattern:"\\bapi\\b"},
 {term:"backend",pattern:"\\bbackend\\b"},
 {term:"frontend",pattern:"\\bfrontend\\b"},
 {term:"deploy",pattern:"\\bdeploy\\b"},
 {term:"log",pattern:"\\blog\\b"},
 {term:"query",pattern:"\\bquery\\b"},
 {term:"join",pattern:"\\bjoin\\b"},
 {term:"foreign key",pattern:"\\bforeign\\s+key\\b"},
 {term:"primary key",pattern:"\\bprimary\\s+key\\b"},
 {term:"commit",pattern:"\\bcommit\\b"},
 {term:"pull request",pattern:"\\bpull\\s+request\\b"},
 {term:"código-fonte",pattern:"\\bc[oó]digo-fonte\\b"},
 {term:"classe",pattern:"\\bclasse\\b"},
 {term:"regex",pattern:"\\bregex\\b"},
 {term:"script",pattern:"\\bscript\\b"},
 {term:"migração",pattern:"\\bmigra[cç][aã]o\\b"}
];
const SNAKE_CASE=/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g;
const CODE_DECLARATION=/\b(?:class|function|const|let|var)\s+[A-Za-z_$][\w$]*/g;
const WORD=/\b[\p{L}\p{N}][\p{L}\p{N}'’-]*\b/gu;
const ACRONYM=/\b[\p{Lu}]{2,6}\b/gu;
const UPPERCASE_WORD=/\b[\p{Lu}]{4,}\b/gu;
const ABBREVIATION=/\b(?:ex|etc|p\.\s*ex|n[ºo°]|vs|sr|sra|dr|dra|art|inc|cf|fig|p[aá]g)\./gi;

const IGNORED_UPPERCASE=new Set([
 "a","o","as","os","de","da","do","das","dos","e","ou","em","no","na","nos","nas",
 "para","por","com","sem","que","nao","sim","um","uma","se","ao","aos","ja",
 "antes","depois","agora","todos","todas","tarefa","justificativa","imagem","imagens",
 "titulo","objetivo","passos","resultado","esperado","evidencias","origem","tipo",
 "prioridade","pre","condicoes","massa","dados","requisito","coberto","cenario",
 "cenarios","comportamento","detalhado","caminho","acesso","ativada","desativada",
 "roteiro","testes","conferencia","tecnica","pontos","atencao","criterios","aceite",
 "status","aprovado","reprovado","ressalvas","observacoes","conclusao","bugs",
 "encontrados","executados","total","informado","nao"
]);
const ACRONYM_ALLOWLIST=new Set(["tf","rf","qa","erp","cpf","cnpj","id","pdf","url"]);
const KNOWN_LABELS=new Set([
 "titulo","objetivo","pre-requisitos","cenario","tipo de teste","prioridade",
 "pre-condicoes","massa de dados","requisito coberto","evidencias","origem na tf",
 "passos","resultado esperado","conferencia tecnica","pontos de atencao",
 "criterios de aceite","resultado dos testes","comportamento detalhado",
 "caminho de acesso","tarefa","justificativa"
]);

const normalizeLabel=(value:string)=>value.toLowerCase().normalize("NFD")
 .replace(/[\u0300-\u036f]/g,"").replace(/\s+/g," ").trim();
const formatNumber=(value:number)=>String(Math.round(value*10)/10).replace(".",",");

function countMatches(text:string,pattern:string):number{
 return (text.match(new RegExp(pattern,"gi"))??[]).length;
}

function plainText(text:string):string{
 return String(text??"")
  .replace(/\r\n?/g,"\n")
  .replace(/```[\s\S]*?```/g," ")
  .replace(/!\[[^\]]*\]\([^)]*\)/g," ")
  .replace(/\[([^\]]+)\]\([^)]*\)/g,"$1")
  .replace(/\[\/?[a-z][^\]]*\]/gi," ")
  .replace(/\[\*\]/g," ")
  .replace(/\[[^\]\n]{1,160}\]/g," ")
  .replace(/<[^>]+>/g," ")
  .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm,"")
  .replace(/[*~`>#]+/g," ")
  .replace(/[ \t]+/g," ")
  .replace(/\n{3,}/g,"\n\n")
  .trim();
}

function splitSentences(text:string):string[]{
 const lines=plainText(text).split("\n").map(line=>line.trim()).filter(Boolean);
 const out:string[]=[];
 for(const line of lines){
  const protectedLine=line.replace(ABBREVIATION,match=>match.replace(".","\u0000"));
  const parts=protectedLine.split(/(?<=[.!?])\s+(?=[\p{Lu}\p{N}"“(\[])/u);
  for(const part of parts){
   const value=part.replace(/\u0000/g,".").trim();
   if(value)out.push(value);
  }
 }
 return out;
}

function wordsOf(text:string):string[]{
 return plainText(text).match(WORD)??[];
}

function technicalTermsOf(text:string):Array<{term:string;count:number}>{
 const found=new Map<string,number>();
 const add=(term:string,count:number)=>{
  if(count)found.set(term,(found.get(term)??0)+count);
 };
 for(const item of TECHNICAL_TERMS)add(item.term,countMatches(text,item.pattern));
 const tables=text.match(new RegExp(SNAKE_CASE.source,"g"))??[];
 add("nome de tabela",tables.length);
 add("trecho de código",countMatches(text,CODE_DECLARATION.source));
 return [...found].map(([term,count])=>({term,count}))
  .sort((left,right)=>right.count-left.count||left.term.localeCompare(right.term));
}

function sectionHeading(line:string,firstHeading:boolean):{label:string;rest:string;titleText?:string}|null{
 const sizeHeading=/^\[size=(\d+)\]\[b\](.+?)\[\/b\]\[\/size\]$/i.exec(line);
 if(sizeHeading){
  const isTitle=sizeHeading[1]==="18"&&firstHeading;
  return {label:isTitle?"Título":sizeHeading[2].trim(),rest:"",
   titleText:isTitle?sizeHeading[2].trim():undefined};
 }
 const markdownHeading=/^(#{1,6})\s+(.+)$/.exec(line);
 if(markdownHeading){
  const isTitle=markdownHeading[1].length===1&&firstHeading;
  return {label:isTitle?"Título":markdownHeading[2].trim(),rest:"",
   titleText:isTitle?markdownHeading[2].trim():undefined};
 }
 const bbcodeBold=/^\[b\](.+?)\[\/b\]\s*:?\s*(.*)$/i.exec(line);
 if(bbcodeBold){
  const label=bbcodeBold[1].replace(/:\s*$/,"").trim();
  if(KNOWN_LABELS.has(normalizeLabel(label))||/:$/.test(bbcodeBold[1].trim()))
   return {label,rest:bbcodeBold[2]??""};
 }
 const boldLabel=/^\*\*(.+?)\*\*\s*:?\s*(.*)$/.exec(line);
 if(boldLabel){
  const label=boldLabel[1].replace(/:\s*$/,"").trim();
  if(KNOWN_LABELS.has(normalizeLabel(label))||/:$/.test(boldLabel[1].trim()))
   return {label,rest:boldLabel[2]??""};
 }
 const plainLabel=/^(TAREFA|JUSTIFICATIVA|Caminho de acesso|Comportamento detalhado)\s*:\s*(.*)$/i.exec(line);
 if(plainLabel)return {label:plainLabel[1],rest:plainLabel[2]??""};
 return null;
}

/** Splits a post or case into labelled sections without changing the text.
 * Markdown and BBCode headings are both understood, so the repetition check
 * works before and after the output format is chosen.
 */
export function splitLanguageSections(text:string):LanguageSection[]{
 const source=String(text??"").replace(/\r\n?/g,"\n");
 const sections:LanguageSection[]=[];
 let current={label:"Introdução",lines:[] as string[]};
 let sawHeading=false;
 const flush=()=>{
  const value=current.lines.join("\n").trim();
  if(value)sections.push({label:current.label,text:value});
 };
 for(const rawLine of source.split("\n")){
  const line=rawLine.trim();
  if(!line)continue;
  const heading=sectionHeading(line,!sawHeading);
  if(heading){
   flush();sawHeading=true;
   if(heading.titleText){
    sections.push({label:"Título",text:heading.titleText});
    current={label:"Introdução",lines:[]};
   }else{
    current={label:heading.label,lines:heading.rest.trim()?[heading.rest.trim()]:[]};
   }
  }else{
   current.lines.push(line);
  }
 }
 flush();
 return sections.length?sections:[{label:"Texto",text:source.trim()}];
}

function repeatedSentencesOf(sections:LanguageSection[],minWords:number){
 const byKey=new Map<string,{display:string;count:number;sections:Set<string>}>();
 for(const section of sections){
  for(const sentence of splitSentences(section.text)){
   const key=sentence.toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g,"").replace(/[^\p{L}\p{N}\s]/gu," ")
    .replace(/\s+/g," ").trim();
   if(key.split(" ").filter(Boolean).length<minWords)continue;
   const entry=byKey.get(key);
   if(entry){entry.count++;entry.sections.add(section.label);}
   else byKey.set(key,{display:sentence.trim(),count:1,
    sections:new Set([section.label])});
  }
 }
 return [...byKey.values()].filter(item=>item.count>1)
  .map(item=>({text:item.display,count:item.count,sections:[...item.sections]}))
  .sort((left,right)=>right.count-left.count||left.text.localeCompare(right.text));
}

export function checkLanguage(text:string,options:LanguageOptions={}):LanguageCheck{
 const {ignoreUppercaseSections=[],...limitOptions}=options;
 const limits={...LANGUAGE_LIMITS,...limitOptions};
 const ignoredUppercase=new Set(ignoreUppercaseSections.map(normalizeLabel));
 const plain=plainText(text);
 const words=wordsOf(plain);
 const sentences=splitSentences(plain);
 const sections=splitLanguageSections(text);
 const averageWordsPerSentence=sentences.length?
  words.length/sentences.length:0;
 const technicalTerms=technicalTermsOf(plain);
 const technicalCount=technicalTerms.reduce((sum,item)=>sum+item.count,0);
 const technicalDensity=words.length?technicalCount/words.length*100:0;
 const body=sections.filter(section=>
  !ignoredUppercase.has(normalizeLabel(section.label)))
  .map(section=>plainText(section.text)).join("\n");
 const bodyWords=wordsOf(body).length;
 const acronymTokens=body.match(ACRONYM)??[];
 const acronyms=[...new Set(acronymTokens.filter(token=>
  !IGNORED_UPPERCASE.has(normalizeLabel(token))))];
 const acronymDensity=bodyWords?acronymTokens.length/bodyWords*100:0;
 const uppercaseTokens=body.match(UPPERCASE_WORD)??[];
 const uppercaseWords=[...new Set(uppercaseTokens.filter(token=>
  !IGNORED_UPPERCASE.has(normalizeLabel(token))&&
  !ACRONYM_ALLOWLIST.has(normalizeLabel(token))))];
 const repeatedSentences=repeatedSentencesOf(sections,limits.minRepeatedWords);
 const issues:LanguageIssue[]=[];

 for(const item of technicalTerms){
  issues.push({code:"technical_term",excerpt:item.term,
   message:"Termo interno no texto: \""+item.term+"\" ("+item.count+
    "x). Prefira a linguagem da tela e do usuário."});
 }
 if(technicalDensity>limits.maxTechnicalDensity){
  issues.push({code:"technical_density",
   message:"Densidade técnica de "+formatNumber(technicalDensity)+
    " termos por 100 palavras (limite "+formatNumber(limits.maxTechnicalDensity)+
    "). Reduza jargão e mantenha o detalhe técnico apenas quando a TF pedir."});
 }
 const longSentences=sentences.filter(sentence=>
  wordsOf(sentence).length>limits.maxAverageWordsPerSentence);
 if(longSentences.length){
  issues.push({code:"long_sentence",excerpt:longSentences[0].slice(0,160),
   message:longSentences.length+" frase(s) acima de "+
    limits.maxAverageWordsPerSentence+" palavras. Divida em frases curtas."});
 }
 if(acronymDensity>limits.maxAcronymDensity){
  issues.push({code:"acronym_density",
   message:"Densidade de siglas de "+formatNumber(acronymDensity)+
    "% (limite "+formatNumber(limits.maxAcronymDensity)+"%)."});
 }
 if(uppercaseTokens.length>limits.maxUppercaseWords){
  issues.push({code:"uppercase",excerpt:uppercaseWords.slice(0,6).join(", "),
   message:"Uso de caixa alta no corpo: "+(uppercaseWords.slice(0,6).join(", ")||
    uppercaseTokens.slice(0,6).join(", "))+". Use caixa alta apenas em siglas."});
 }
 for(const repeated of repeatedSentences){
  const betweenSections=repeated.sections.length>1;
  issues.push({code:"repeated_sentence",excerpt:repeated.text.slice(0,160),
   message:(betweenSections?"Repetição entre seções: \"":"Repetição no texto: \"")+
    repeated.text.slice(0,160)+"\""+(betweenSections?
     " aparece em "+repeated.sections.join(" e ")+".":
     " aparece "+repeated.count+" vezes.")});
 }
 return {ok:issues.length===0,issues,metrics:{words:words.length,
  sentences:sentences.length,
  averageWordsPerSentence:Math.round(averageWordsPerSentence*10)/10,
  technicalTerms,technicalDensity:Math.round(technicalDensity*10)/10,
  acronyms,acronymDensity:Math.round(acronymDensity*10)/10,uppercaseWords,
  repeatedSentences}};
}

/** Post linter. The title is required to be uppercase, so it is excluded from
 * the uppercase metric; all other sections are checked normally.
 */
export function checkPostLanguage(markdown:string):LanguageCheck{
 return checkLanguage(markdown,{ignoreUppercaseSections:["Título"]});
}

/** Case linter. The title is included because test-case titles should read as
 * behavior, not as an all-caps heading.
 */
export function checkCaseLanguage(
 item:Pick<GeneratedCase,"titulo"|"passos"|"esperado">
):LanguageCheck{
 return checkLanguage([
  "## Título",item.titulo,
  "## Passos",item.passos,
  "## Resultado esperado",item.esperado
 ].join("\n"));
}

export function languageSummary(result:LanguageCheck):string{
 const metrics=result.metrics;
 return "Média de "+formatNumber(metrics.averageWordsPerSentence)+
  " palavras por frase; densidade técnica de "+
  formatNumber(metrics.technicalDensity)+" termo(s) por 100 palavras; "+
  metrics.repeatedSentences.length+" repetição(ões) entre seções.";
}
