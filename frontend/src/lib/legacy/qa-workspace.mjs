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
 'quando','entao','que','foi','ser','sao','esta','este','essa','esse','isso',' pelo','pela',
 'apenas','somente','deve','devem','pode','podem','seu','sua','seus','suas','nao','já','ja']);
const SYNONYMS={
 abrir:'acessar',acessar:'acessar',entrar:'acessar',
 remover:'remover',excluir:'remover',apagar:'remover',deletar:'remover',
 conferir:'verificar',checar:'verificar',validar:'verificar',conferida:'verificar',
 exibir:'mostrar',apresentar:'mostrar',listar:'mostrar',
 calcular:'calcular',recalcular:'calcular',atualizado:'calcular',atualizada:'calcular',
 atualizar:'calcular',recalculado:'calcular',recalculada:'calcular',
 salvar:'salvar',gravar:'salvar',consultar:'buscar',pesquisar:'buscar',
 selecionar:'escolher',alterar:'editar',modificar:'editar',confirmar:'confirmar',
 solicitar:'solicitar',gerar:'gerar',impedir:'bloquear',bloquear:'bloquear'
};
function testTokens(value){
 return String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'')
  .toLocaleLowerCase('pt-BR').replace(/[^a-z0-9%.,-]+/g,' ').split(/\s+/)
  .map(token=>token.replace(/^[.,-]+|[.,-]+$/g,'').trim())
  .filter(token=>token.length>1&&!STOPWORDS.has(token))
  .map(token=>SYNONYMS[token]??token);
}
function testNumbers(value){
 // Step numbering is presentation, not a business value or limit.
 const withoutSteps=String(value??'').replace(/^\s*\d{1,3}[.)]\s*/gm,'');
 return (withoutSteps.match(/\d+(?:[.,]\d+)?%?/g)??[]).sort().join('\u241f');
}
function tokenSimilarity(left,right){
 const a=new Set(left),b=new Set(right);
 if(!a.size||!b.size)return 0;
 let shared=0;
 for(const token of a)if(b.has(token))shared++;
 return shared/(a.size+b.size-shared);
}
/** True when two suggestions describe the same verification, even if the
 * steps, title or expected result were reworded. Distinct numbers/limits are
 * always preserved as independent cases. */
export function isSameTestCase(left,right){
 if(!left||!right)return false;
 if(!String(left.titulo??'').trim()||!String(right.titulo??'').trim())return false;
 if(scenarioIdentity(left)===scenarioIdentity(right))return true;
 const numbersLeft=testNumbers(String(left.passos??'')+' '+String(left.esperado??''));
 const numbersRight=testNumbers(String(right.passos??'')+' '+String(right.esperado??''));
 if(numbersLeft!==numbersRight)return false;
 const title=tokenSimilarity(testTokens(left.titulo),testTokens(right.titulo));
 const steps=tokenSimilarity(testTokens(left.passos),testTokens(right.passos));
 const expected=tokenSimilarity(testTokens(left.esperado),testTokens(right.esperado));
 // A materially different outcome is a different test, even with the same
 // title and steps (e.g. success versus blocked, or distinct limits).
 if(expected<0.5)return false;
 // A repeated title alone is not enough: the same title may cover genuinely
 // different limits, preconditions or outcomes that the tester must check.
 if(title>=0.92&&(steps>=0.35||expected>=0.75))return true;
 if(!steps||!expected)return false;
 if(steps>=0.8&&expected>=0.6)return true;
 return steps>=0.65&&expected>=0.75&&title>=0.25;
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
    const markers=[...line.matchAll(/(^|[ \t]+)(\d{1,3})[.)][ \t]+(?=\S)/g)];
    if(markers.length<2)return line;
    const prefix=line.slice(0,markers[0].index).trim();
    if(prefix&&!/^passos(?:\s+de\s+teste)?\s*:\s*$/i.test(prefix))return line;
    let previous=Number(markers[0][2]);
    const separators=[];
    for(const marker of markers.slice(1)){
      const number=Number(marker[2]);
      if(number!==previous+1)continue;
      separators.push(marker.index);
      previous=number;
    }
    let formatted=line;
    for(const index of separators.reverse())
      formatted=formatted.slice(0,index)+'\n'+formatted.slice(index).trimStart();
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
    const rawTitle = headers[index][1].replace(/^\s*\d+\s*(?:[—–:-]\s*)?/, '').replace(/^[—–:-]\s*/, '').trim();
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
    const additional=[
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
      observacoes:observations, selected:true
    });
  }
  return result;
}

export function markScenarioDuplicates(candidates,existing=[]) {
  const seen=[...existing];
  return candidates.map(item=>{
    // Compare against stored cases AND earlier candidates: the same scenario
    // reworded in another source part must not cost another test execution.
    const duplicate = seen.some(previous=>isSameTestCase(item,previous));
    seen.push(item);
    return {...item,duplicate,selected:item.selected!==false&&!duplicate};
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
