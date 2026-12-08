import {normalizeNarrative} from './qa-narrative.mjs';
// Shared, side-effect free helpers for TF-oriented QA workflows.
// The same parser powers the generator preview and the regression tests.
export const TASK_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const text = value => String(value ?? '').trim();
const clean = value => text(value).replace(/\r/g, '').replace(/[\t ]+$/gm, '').replace(/\n{3,}/g, '\n\n');
const normalized = value => text(value).normalize('NFKC').replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
export const scenarioIdentity = item => [item.titulo,item.passos,item.esperado].map(normalized).join('\u241f');

// A paraphrase of the same test still costs the tester the same execution.
// Compare actions, conditions and expected outcome, not only exact strings.
const STOPWORDS=new Set(['a','as','o','os','de','do','da','dos','das','um','uma','uns','umas',
 'para','no','na','nos','nas','com','e','ou','que','se','ao','aos','em','por','pelo','pela',
 'quando','entao','foi','ser','sao','esta','este','essa','esse','isso','apenas','somente',
 'deve','devem','pode','podem','seu','sua','seus','suas','nao','já','ja','passo','etapa','step',
 'caso','cenario','sistema','usuario','tela']);
const SYNONYMS={
 abrir:'acessar',acessar:'acessar',entrar:'acessar',
 remover:'remover',excluir:'remover',apagar:'remover',deletar:'remover',
 removido:'remover',excluido:'remover',deletado:'remover',deixa:'remover',deixar:'remover',
 conferir:'verificar',checar:'verificar',validar:'verificar',conferida:'verificar',
 exibir:'mostrar',apresentar:'mostrar',apresenta:'mostrar',apresentada:'mostrar',
 exibe:'mostrar',exibida:'mostrar',listar:'mostrar',aparecer:'mostrar',
 calcular:'recalcular',recalcular:'recalcular',calculado:'recalcular',recalculado:'recalcular',
 atualizado:'recalcular',atualizada:'recalcular',atualizar:'recalcular',
 salvar:'salvar',gravar:'salvar',consultar:'buscar',pesquisar:'buscar',
 selecionar:'escolher',alterar:'editar',modificar:'editar',
 solicitar:'solicitar',gerar:'gerar',impedir:'bloquear',impedido:'bloquear',
 bloqueia:'bloquear',bloqueado:'bloquear',bloquear:'bloquear',
 inserir:'adicionar',incluir:'adicionar',incluido:'adicionar',adicionar:'adicionar',
 cadastrar:'adicionar',cadastrado:'adicionar',cadastro:'adicionar',
 preencher:'preencher',informar:'preencher',digitar:'preencher',
 clicar:'clicar',acionar:'clicar',pressionar:'clicar',
 confirmar:'confirmar',confirmacao:'confirmar',confirmado:'confirmar',
 aviso:'mensagem',notificacao:'mensagem',alerta:'mensagem',item:'registro',
 dado:'registro',informacao:'registro'
};
// Only limits, percentages and money distinguish two otherwise equivalent
// cases. Identifiers, versions, order numbers and step numbering are data,
// not different business rules, so they must not keep a duplicate alive.
const LIMIT_CONTEXT=/(?:limite|maxim[oa]|minim[oa]|acima|abaixo|ate|maior|menor|entre|mais de|menos de|superior|inferior|faixa|quantidade|qtd|percentual|taxa|desconto|juros|prazo|dias?|horas?|meses?|anos?|peso|altura|largura|valor)/;
const NEGATIVE_OUTCOME=/(erro|falh|bloque|imped|negad|recus|rejeit|proibid|desabilit|inativ|ocult|invali|incorret|impossibilit)/;
const POSITIVE_OUTCOME=/(sucesso|confirm|cadastr|inclu|salv|grav|exib|mostr|apresent|permit|aceit|calcul|atualiz|recalcul|remov|exclu|delet|constar|habilit|autoriz|aprov|visive|ativo)/;
// Same action on a different module/entity is a different test: "excluir
// pedido" and "excluir cliente" must never collapse into one case.
const ENTITY_GROUPS=[
 ['pedido','solicitacao','ordem'],
 ['cliente','usuario','conta','pessoa','colaborador','funcionario'],
 ['empresa','fornecedor','filial','loja','unidade'],
 ['produto','mercadoria','sku','estoque'],
 ['nota','fatura','boleto','documento','contrato'],
 ['pagamento','transacao','lancamento','financeiro'],
 ['relatorio','arquivo','exportacao','importacao'],
 ['email','outlook'],
 ['sms','whatsapp'],
 ['desconto','acrescimo','juros','imposto','frete','preco','valor']
];
function caseText(value){
 return String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'')
  .toLocaleLowerCase('pt-BR')
  .replace(/^\s*(?:passo|etapa|step)\s*\d{1,3}\s*[.):\-–—]?\s+/gm,'')
  .replace(/^\s*\d{1,3}\s*[.):\-–—]\s+/gm,'')
  .replace(/^\s*cenario\s*\d+\s*[-–—:.]?\s*/g,'')
  .replace(/\s+/g,' ').trim();
}
function singularToken(token){
 return token.length>3&&token.endsWith('s')&&!token.endsWith('ss')
  ?token.slice(0,-1):token;
}
function testTokens(value){
 return caseText(value).replace(/[^a-z0-9%.,-]+/g,' ').split(/\s+/)
  .map(token=>token.replace(/^[.,-]+|[.,-]+$/g,'').replace(/-/g,'').trim())
  .filter(token=>token.length>1&&!STOPWORDS.has(token))
  .map(token=>SYNONYMS[token]??singularToken(token));
}
function testNumbers(value){
 // Step numbering and identifier-like values are not business limits.
 const text=caseText(value);
 const found=[];
 const re=/\d+(?:[.,]\d+)?/g;
 let match;
 while((match=re.exec(text))){
  const before=text.slice(Math.max(0,match.index-30),match.index);
  const after=text.slice(re.lastIndex,re.lastIndex+10);
  if(/^\s*%/.test(after)||/r\$\s*$/.test(before)||
   LIMIT_CONTEXT.test(before)||LIMIT_CONTEXT.test(after))
   found.push(match[0].replace(',','.'));
 }
 return [...new Set(found)].sort().join('\u241f');
}
function titleNumbers(value){
 // Order matters: "Bloco 1 caso 2" and "Bloco 2 caso 1" are different rules.
 return (caseText(value).match(/\d+(?:[.,]\d+)?/g)??[]).join('\u241f');
}
function gramsOf(tokens){
 const text=' '+tokens.join(' ')+' ';
 const set=new Set();
 for(let index=0;index<text.length-2;index++)set.add(text.slice(index,index+3));
 return set;
}
function textProfile(value){
 const tokens=testTokens(value);
 return {tokens,grams:gramsOf(tokens)};
}
function outcomePolarity(value){
 const tokens=testTokens(value).join(' ');
 if(NEGATIVE_OUTCOME.test(tokens))return -1;
 if(POSITIVE_OUTCOME.test(tokens))return 1;
 return 0;
}
function entityGroups(value){
 const tokens=new Set(testTokens(value));
 const groups=new Set();
 ENTITY_GROUPS.forEach((group,index)=>{
  if(group.some(word=>tokens.has(word)))groups.add(index);
 });
 return groups;
}
function caseProfile(item){
 return {
  identity:scenarioIdentity(item),
  titled:Boolean(String(item?.titulo??'').trim()),
  title:textProfile(item?.titulo),
  steps:textProfile(item?.passos),
  expected:textProfile(item?.esperado),
  numbers:testNumbers(String(item?.passos??'')+' '+String(item?.esperado??'')),
  titleNumbers:titleNumbers(item?.titulo),
  polarity:outcomePolarity(item?.esperado),
  entities:entityGroups(item?.titulo),
  // Without a title, the entities mentioned in the steps are the only signal
  // that separates "excluir pedido" from "excluir cliente".
  stepEntities:entityGroups([item?.passos,item?.esperado].join(' '))
 };
}
function profileSimilarity(left,right){
 const intersection=(a,b)=>{let shared=0;for(const value of a)if(b.has(value))shared++;return shared;};
 const leftTokens=new Set(left.tokens),rightTokens=new Set(right.tokens);
 const sharedTokens=leftTokens.size&&rightTokens.size
  ?intersection(leftTokens,rightTokens):0;
 const tokens=sharedTokens
  ?sharedTokens/(leftTokens.size+rightTokens.size-sharedTokens):0;
 const sharedGrams=left.grams.size&&right.grams.size
  ?intersection(left.grams,right.grams):0;
 const grams=sharedGrams?2*sharedGrams/(left.grams.size+right.grams.size):0;
 return Math.max(tokens,grams);
}
function profilesDifferByEntity(left,right){
 if(!left.entities.size||!right.entities.size)return false;
 for(const group of left.entities)if(right.entities.has(group))return false;
 return true;
}
function stepEntitiesDiffer(left,right){
 if(!left.size||!right.size)return false;
 // Unlike titles, steps can mention more than one module. Without a title,
 // any entity present on only one side is evidence of a different test.
 return left.size!==right.size||[...left].some(group=>!right.has(group));
}
function sameProfile(left,right){
 if(!left||!right)return false;
 if(!left.titled||!right.titled){
   // A missing title is not evidence of equivalence with a titled case.
   if(left.titled!==right.titled)return false;
   if(left.identity===right.identity)return true;
   if(stepEntitiesDiffer(left.stepEntities,right.stepEntities))return false;
   if(left.numbers!==right.numbers)return false;
   if(left.polarity&&right.polarity&&left.polarity!==right.polarity)return false;
   const steps=profileSimilarity(left.steps,right.steps);
   const expected=profileSimilarity(left.expected,right.expected);
   if(steps>=0.9&&expected>=0.7)return true;
   if(steps>=0.78&&expected>=0.5)return true;
   if(steps>=0.65&&expected>=0.55)return true;
   return steps>=0.55&&expected>=0.4&&(steps+expected)/2>=0.55;
 }
 if(left.identity===right.identity)return true;
 // "Regra 1" and "Regra 2" are different rules even when the steps are the
 // same template: a number in the title is part of the case identity.
 if(left.titleNumbers!==right.titleNumbers)return false;
 if(profilesDifferByEntity(left,right))return false;
 if(left.numbers!==right.numbers)return false;
 // Success versus blocked/error is a different verification even when the
 // steps are identical; the tester must run both.
 if(left.polarity&&right.polarity&&left.polarity!==right.polarity)return false;
 const title=profileSimilarity(left.title,right.title);
 const steps=profileSimilarity(left.steps,right.steps);
 const expected=profileSimilarity(left.expected,right.expected);
 const average=(title+steps+expected)/3;
 if(title>=0.92&&((steps>=0.5&&expected>=0.2)||expected>=0.7))return true;
 if(steps>=0.9&&expected>=0.7)return true;
 if(steps>=0.8&&title>=0.6&&expected>=0.2)return true;
 if(steps>=0.78&&expected>=0.5&&title>=0.45)return true;
 if(steps>=0.65&&expected>=0.55&&title>=0.35)return true;
 if(title>=0.8&&expected>=0.65&&steps>=0.4)return true;
 if(average>=0.52&&steps>=0.55&&expected>=0.4&&title>=0.4)return true;
 return false;
}
/** True when two suggestions describe the same verification, even if the
 * steps, title or expected result were reworded. Distinct limits, entities
 * and opposite outcomes are always preserved as independent cases. */
export function isSameTestCase(left,right){
 if(!left||!right)return false;
 return sameProfile(caseProfile(left),caseProfile(right));
}

export function taskToGeneratorText(task) {
  const parts = [
    ['Código',task.codigo],['Título',task.titulo],['Tipo de teste',task.tipo_teste],
    ['Sistema / módulo',task.sistema],['Versão',task.versao],
    ['O que foi testado',task.descricao],['Como funciona',task.explicacao],
    ['Problema e causa',task.causa],['O que foi alterado',task.correcao]
  ];
  // Do not automatically send client identifiers, test databases, conclusions,
  // observations or environment secrets to an external model.
  return parts.filter(([,value])=>text(value)).map(([label,value])=>label+': '+text(value)).join('\n\n');
}

/** Display and store sequential numbered steps on separate lines.
 * Numbers inside versions (12.08.07), IPs and unnumbered prose are preserved.
 * Never infer or renumber test actions; this only adds missing separators.
 */
export function formatNumberedCaseSteps(value) {
  return String(value??'').replace(/\r\n?/g,'\n').split('\n').map(line=>{
    const markers=[...line.matchAll(/(?:^|(?<=[ \t]))(\d{1,3})[.)][ \t]+(?=\S)/g)];
    if(markers.length<2)return line;
    const prefix=line.slice(0,markers[0].index).trim();
    if(prefix&&!/^passos(?:\s+de\s+teste)?\s*:\s*$/i.test(prefix))return line;
    let previous=Number(markers[0][1]);
    const separators=[];
    for(const marker of markers.slice(1)){
      const number=Number(marker[1]);
      if(number!==previous+1)continue;
      separators.push(marker.index);
      previous=number;
    }
    let formatted=line;
    for(const index of separators.reverse())
      formatted=formatted.slice(0,index).trimEnd()+'\n'+formatted.slice(index).trimStart();
    return formatted;
  }).join('\n');
}

const missingCaseValue=/^(?:a confirmar|a definir|a preencher|não informado|nao informado|não especificado|nao especificado|não documentado|nao documentado|sem informação|sem informacao|sem dados|sem passos|não disponível|nao disponivel|pendente|tbd|todo|n\/?a|n\/?d|\.{2,}|[-–—_*]+|passos?\s*:|resultado esperado\s*:)$/iu;
function hasMeaningfulCaseValue(value){
  return formatNumberedCaseSteps(String(value??'').replace(/[\u200b-\u200d\ufeff]/g,''))
    .split(/\r?\n/).map(line=>line.trim()
      .replace(/^(?:\d{1,3}[.)]|[-*•])\s*/u,'')
      .replace(/^\[([\s\S]*?)\]$/u,'$1').trim())
    .some(line=>line.length>0&&!missingCaseValue.test(line));
}
/** Reject suggestions with no usable steps or expected result, including AI
 * placeholders. Leave the raw AI document untouched for traceability. */
export function hasCompleteGeneratedCase(item){
  return Boolean(item&&String(item.titulo??'').trim().length>=3&&
    hasMeaningfulCaseValue(item.passos)&&hasMeaningfulCaseValue(item.esperado));
}

/** Build the copy-ready format used to paste a single case into external test sites. */
export function formatGeneratedCaseForCopy(item, scenarioNumber = 1) {
  const number = String(Math.max(1, Number(scenarioNumber) || 1)).padStart(2, '0');
  const title = text(item?.titulo) || 'Caso sem título';
  let stepNumber = 0;
  const steps = formatNumberedCaseSteps(item?.passos)
    .split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    .map(line => {
      const numbered = line.match(/^\d+[.)]\s+(.*)$/);
      if (numbered) return (++stepNumber) + '. ' + numbered[1];
      if (/^[-*•]\s+/.test(line)) return '   ' + line;
      if (stepNumber === 0) return (++stepNumber) + '. ' + line;
      return '   ' + line;
    });
  const expected = text(item?.esperado);
  return [
    'CENÁRIO ' + number + ' - ' + title,
    '',
    'Passos',
    ...steps,
    '',
    'Resultado esperado',
    expected
  ].join('\n').trim();
}

export function parseGeneratedCases(markdown) {
  const raw = String(markdown ?? '').replace(/\r\n?/g, '\n');
  const headers = [...raw.matchAll(/^##[ \t]+Cen[aá]rio\b([^\n]*)$/gim)];
  const result = [];
  for (let index=0; index<headers.length; index++) {
    const start = headers[index].index + headers[index][0].length;
    const untilNextHeading = raw.slice(start).search(/^##[ \t]+/m);
    const end = untilNextHeading<0 ? raw.length : start + untilNextHeading;
    const segment = raw.slice(start,end);
    // Trim first so "## Cenário — Título" (no number) does not keep the dash.
    const rawTitle = headers[index][1].trim().replace(/^\d+\s*(?:[—–:-]\s*)?/, '').replace(/^[—–:-]\s*/, '').trim();
    const headerTitle=clean(rawTitle).replace(/\*\*/g,'').slice(0,240);
    const blocks = [...segment.matchAll(/^###[ \t]+([^\n]+)\n([\s\S]*?)(?=^###[ \t]+|$(?![\s\S]))/gm)];
    const fields = new Map(blocks.map(match=>[
      normalized(match[1]).replace(/\*/g,'').normalize('NFD')
        .replace(/[\u0300-\u036f]/g,'').replace(/[：:]+$/u,'').trim(),
      clean(match[2].replace(/\n---\s*$/,''))
    ]));
    const steps = formatNumberedCaseSteps(
      fields.get('passos') || fields.get('passo a passo') ||
      fields.get('passos para reproduzir') || fields.get('passos para reproducao') ||
      fields.get('passos de teste') || fields.get('passos para execucao') || ''
    );
    const expected = fields.get('resultado esperado') ||
      fields.get('resultados esperados') || fields.get('resultado esperado do teste') ||
      fields.get('comportamento esperado') || '';
    const objective = fields.get('cenario') || fields.get('objetivo') || '';
    // Recover a descriptive title from the AI's own objective, not from a
    // local interpretation of the original TF. Generic numbering is rejected
    // downstream if no descriptive content was supplied.
    const title=/^cen[áa]rio\s*\d+$/i.test(headerTitle)||!headerTitle?
      clean(objective).replace(/\*\*/g,'').slice(0,240)||headerTitle||
      'Cenário '+(index+1):headerTitle;
    const prerequisites = fields.get('pre-requisitos') || fields.get('precondicoes') || '';
    // Fase 1 RAG — evidence contract: IDs cited by the model are normalized
    // here and folded into the origin text so nothing is lost on save.
    const evidenceRaw = fields.get('evidencias') || '';
    const evidenceIds = [];
    if (evidenceRaw) {
      const seenEvidence = new Set();
      for (const match of evidenceRaw.matchAll(/(?<![A-Za-z])F-?\s*(\d+)/gi)) {
        const id = 'F-' + match[1].padStart(3, '0');
        if (!seenEvidence.has(id)) { seenEvidence.add(id); evidenceIds.push(id); }
      }
    }
    const additional=[
      ...(evidenceRaw?[['Evidências',evidenceRaw]]:[]),
      ['Objetivo',objective],
      ['Tipo de teste',fields.get('tipo de teste')||''],
      ['Prioridade',fields.get('prioridade')||''],
      ['Pré-condições',prerequisites],
      ['Massa de dados',fields.get('massa de dados')||fields.get('dados de teste')||''],
      ['Requisito/regra coberto',fields.get('requisito coberto')||fields.get('requisitos cobertos')||''],
      ['Origem na TF',fields.get('origem na tf')||fields.get('referencia na tf')||''],
      ['A confirmar',fields.get('pendencias a confirmar')||fields.get('pendencias')||'']
    ];
    const observations=additional.filter(([,v])=>v).map(([label,content])=>
      label+':\n'+content).join('\n\n');
    result.push({
      source_index:index+1, titulo:title, passos:steps, esperado:expected,
      observacoes:observations, selected:true, evidencias:evidenceIds
    });
  }
  return result;
}

export function markScenarioDuplicates(candidates,existing=[]) {
  // Profile each case once: the review list re-renders while the user edits,
  // and comparing token sets pairwise would rebuild them thousands of times.
  const seen=existing.map(item=>({profile:caseProfile(item),item,stored:true}));
  return candidates.map(item=>{
    // Compare against stored cases AND earlier candidates: the same
    // scenario reworded in another source part must not cost another test
    // execution.
    const profile=caseProfile(item);
    const match=seen.find(previous=>sameProfile(profile,previous.profile));
    seen.push({profile,item,stored:false});
    return {...item,duplicate:Boolean(match),
      duplicateOf:match?{titulo:text(match.item?.titulo),
        source_index:match.item?.source_index??null,stored:match.stored}:null,
      selected:item.selected!==false&&!match};
  });
}

/** Keep only new cases, including removing repeats inside the same AI response. */
export function onlyNewScenarioCandidates(candidates,existing=[]) {
  return markScenarioDuplicates(candidates.filter(hasCompleteGeneratedCase),existing)
    .filter(item=>!item.duplicate);
}

export function validateReviewedCases(items) {
  if (!Array.isArray(items) || items.length>100) throw new Error('Selecione no máximo 100 casos por operação.');
  return items.map((item,index)=>{
    const titulo=text(item.titulo),passos=normalizeNarrative(clean(item.passos)),esperado=normalizeNarrative(clean(item.esperado));
    if (titulo.length<3||titulo.length>240) throw new Error('O título do caso '+(index+1)+' deve ter 3 a 240 caracteres.');
    if (!passos||!esperado) throw new Error('Informe passos e resultado esperado no caso '+(index+1)+'.');
    if (passos.length>20000||esperado.length>20000) throw new Error('O caso '+(index+1)+' ultrapassa o limite de texto.');
    const notes=normalizeNarrative(clean(item.observacoes));
    if(notes.length>20000)throw new Error('Observações do caso '+(index+1)+' acima do limite, revise antes de salvar.');
    return {source_index:String(item.source_index||index+1),titulo,passos,esperado,
      observacoes:notes};
  });
}

export async function attachReviewedCases(client,{taskId,generationId,items}) {
  if (!TASK_UUID.test(taskId)||!TASK_UUID.test(generationId)) throw new Error('Vínculo ou geração inválidos.');
  const payload = validateReviewedCases(items);
  if (!payload.length) throw new Error('Selecione ao menos um caso.');
  const {data,error}=await client.rpc('qa_attach_generated_cases',{
    p_tarefa_id:taskId,p_geracao_id:generationId,p_itens:payload
  });
  if (error) throw error;
  return data;
}
