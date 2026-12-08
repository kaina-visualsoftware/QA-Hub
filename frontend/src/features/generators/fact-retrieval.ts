import type {TfFact} from "./tf-dossier";

/** Fase 2 RAG — recuperação lexical determinística por alvo.
 * Índice em memória (BM25 simplificado) sobre o texto e os metadados do
 * fato. Sem embeddings, sem persistência e sem novo fornecedor: a mesma
 * entrada produz sempre o mesmo ranking. O orçamento é explícito e a
 * diversidade evita que uma fonte longa domine a requisição.
 * Fase 5 (gate): stemming leve e sinônimos de ERP ampliam apenas a consulta;
 * os fatos permanecem literais e nenhum texto é enviado a outro serviço.
 */
export type FactIndex={
 facts:TfFact[];
 docs:Array<{fact:TfFact;terms:Map<string,number>;length:number}>;
 df:Map<string,number>;
 avgLength:number;
};
export type RetrievalOptions={
 limit?:number;boostIds?:string[];requirementIds?:string[];
 category?:string;strict?:boolean;
};

const STOPWORDS=new Set([
 "para","com","sem","uma","dos","das","que","por","como","mais","pelo",
 "pela","nos","nas","aos","de","da","do","em","no","na","os","as","um",
 "e","ou","se","ao","ser","sao","foi","tem","ter","seu","sua","seus",
 "suas","the","and","of","to","in","is","on","for"
]);
const NUMBER=/\d+(?:[.,]\d+)?/g;

export function tokenize(value:string):string[]{
 const normalized=String(value??"").toLowerCase()
  .normalize("NFD").replace(/[\u0300-\u036f]/g,"");
 return (normalized.match(/[a-z0-9]{2,}/g)??[])
  .filter(token=>!STOPWORDS.has(token)&&(token.length>=3||/\d/.test(token)));
}
/** Conservative Portuguese stemmer for retrieval only. It removes one common
 * inflection at a time and keeps the public `tokenize` output unchanged, so
 * "cancelamento", "cancelada" and "cancelar" share a term without rewriting
 * the fact text. It is not a linguistic stemmer and never feeds the prompt. */
const SUFFIXES=[
 "mente","mentos","mento","coes","cao","ao","dades","dade","agens","agem",
 "ados","ado","adas","ada","idos","ido","idas","ida",
 "ando","endo","indo","aram","eram","iram","ou","am","em","ar","er","ir",
 "es","s"
];
function stem(token:string):string{
 let value=token;
 for(const suffix of SUFFIXES){
  if(value.length-suffix.length>=4&&value.endsWith(suffix)){
   value=value.slice(0,-suffix.length);break;
  }
 }
 if(value.length>=5&&/[aeo]$/.test(value))value=value.slice(0,-1);
 return value;
}
/** Everyday ERP synonyms. Groups are normalized by the same tokenizer and
 * stemmer used by the index; only the query is expanded, so the stored facts
 * remain literal. Overlapping terms merge only their own expansion sets. */
const SYNONYM_GROUPS:string[][]=[
 ["cancelamento","cancelado","cancelada","cancelar","exclusao","excluir",
  "excluido","estorno","estornar","estornado","devolucao","devolver",
  "devolvido","anulacao","anular","anulado","desistencia","reembolso",
  "restituicao","restituir","apagar","remover","remocao","removido"],
 ["nota","fiscal","fiscais","fatura","faturado","faturada","faturamento",
  "faturar","nf","emissao","emitido","emitida","emitir"],
 ["cliente","clientes","comprador","compradores","consumidor","consumidores"],
 ["pedido","pedidos","venda","vendas","vender","compra","compras","comprar",
  "aquisicao","aquisicoes"],
 ["senha","senhas","credencial","credenciais"],
 ["email","e-mail","mail","correio","eletronico","eletronicos"],
 ["relatorio","relatorios","planilha","planilhas","extrato","relacao",
  "relacoes","exportar","exportado","exportacao","download","csv","pdf"],
 ["separacao","picking","expedicao"],
 ["estoque","estoques","mercadoria","mercadorias","produto","produtos",
  "item","itens","inventario"],
 ["desconto","descontos","abatimento","abatimentos","rebate"],
 ["aprovacao","aprovado","aprovar","autorizacao","autorizado","autorizar",
  "liberacao","liberado","liberar","permissao","permitido","permitir"],
 ["gerente","gerentes","supervisor","supervisores","gestor","gestores"],
 ["integracao","integrar","sincronizacao","sincronizar","sincronizado",
  "erp","externo"],
 ["titulo","titulos","financeiro","financeiros","conta","contas","receber",
  "recebimento"],
 ["boleto","boletos","cobranca","cobrancas"],
 ["multa","multas","juros","encargo","encargos","acrescimo","acrescimos"],
 ["reemitido","reemitir","reemissao","segunda","via"],
 ["acompanhar","acompanhamento","rastrear","rastreamento","consultar",
  "consulta","andamento","status","historico","historicos","etapa","etapas",
  "fase","fases"],
 ["portal","area","meus"],
 ["pagamento","pagamentos","pago","paga","pagar"],
 ["confirmacao","confirmado","confirmar"],
 ["entrega","entregas","entregue","comprovante","comprovantes","recibo",
  "recibos"],
 ["endereco","enderecos","logradouro"],
 ["credito","creditos","limite","limites","teto","tetos"],
 ["bloqueio","bloqueado","bloqueada","bloquear","impedir","impedido",
  "impedimento","proibir","proibido","suspenso","suspensa","suspender",
  "travado","travada","travar"],
 ["duplicado","duplicada","repetido","repetida","repetir"],
 ["periodo","periodos","data","datas","dia","dias","prazo","prazos"],
 ["total","totais","valor","valores","preco","precos","soma","somar"],
 ["cpf","cnpj","documento","documentos"],
 ["cadastro","cadastrar","registro","registrar"],
 ["acesso","acessar","entrar","entrada","entradas"],
 ["setor","setores","modulo","modulos"],
 ["mudar","mudou","alterar","alterado","alterada","alteracao","modificar",
  "modificado"],
 ["recalcular","recalculado","recalculo","refazer","refeito"],
 ["atualizar","atualizado","atualizada","atualizacao","baixa","baixar",
  "saida","movimento","movimentacao"],
 ["filtrar","filtro","filtros"],
 ["vendedor","vendedores"],
 ["anexar","anexado","anexada","anexo","anexos"],
 ["notificacao","notificacoes","notificar","aviso","avisos","alerta",
  "alertar"],
 ["finalizar","finalizado","finalizada","conclusao","concluir","concluido"],
 ["reserva","reservado","reservada","reservar"],
 ["complexidade","requisito","requisitos","regra","regras","minimo",
  "minima","caracteres","checar","conferir","verificar"],
 ["validade","valido","valida","validar","validacao"]
];
const SYNONYMS=new Map<string,Set<string>>();
for(const group of SYNONYM_GROUPS){
 const stems=[...new Set(group.flatMap(term=>tokenize(term).map(stem)))];
 for(const term of stems){
  const set=SYNONYMS.get(term)??new Set<string>();
  for(const other of stems)set.add(other);
  SYNONYMS.set(term,set);
 }
}
function indexTerms(fact:TfFact):string[]{
 return tokenize([fact.quote,fact.entities.join(" "),fact.requirementIds.join(" "),
  fact.category].join(" ")).map(stem);
}
function queryTermsOf(value:string):string[]{
 const expanded=new Set<string>();
 for(const token of tokenize(value)){
  const base=stem(token);expanded.add(base);
  for(const synonym of SYNONYMS.get(base)??[])expanded.add(synonym);
 }
 return [...expanded];
}
const normalizeNumber=(value:string)=>value.replace("%","").replace(",",".");

export function createFactIndex(facts:TfFact[]):FactIndex{
 const docs=facts.map(fact=>{
  const tokens=indexTerms(fact);
  const terms=new Map<string,number>();
  for(const token of tokens)terms.set(token,(terms.get(token)??0)+1);
  return {fact,terms,length:tokens.length||1};
 });
 const df=new Map<string,number>();
 for(const doc of docs)for(const term of doc.terms.keys())
  df.set(term,(df.get(term)??0)+1);
 return {facts,docs,df,avgLength:docs.length?
  docs.reduce((sum,doc)=>sum+doc.length,0)/docs.length:1};
}

/** Returns at most `limit` facts. Boosted facts (the target's own facts) are
 * always included first; the rest is ranked by BM25 and capped per source so
 * a single document cannot fill the whole budget. In `strict` mode only
 * boosted/relevant facts are returned (used by the per-target prompt, where
 * an unrelated filler would invite evidence outside the target). Otherwise
 * the deterministic fallback is the boosted order followed by the ranked
 * order — never the whole TF. */
export function retrieveFacts(index:FactIndex,query:string,{
 limit=10,boostIds=[],requirementIds=[],category,strict=false
}:RetrievalOptions={}):TfFact[]{
 const safeLimit=Math.max(1,Math.min(40,Math.floor(limit)));
 const queryTerms=queryTermsOf(query);
 const queryNumbers=new Set((query.match(NUMBER)??[]).map(normalizeNumber));
 const boosted=new Set(boostIds);
 const requirements=new Set(requirementIds);
 const k1=1.2,b=0.75;
 const ranked=index.docs.map(doc=>{
  let score=0;
  for(const term of queryTerms){
   const tf=doc.terms.get(term);
   if(!tf)continue;
   const df=index.df.get(term)??0;
   const idf=Math.log(1+(index.facts.length-df+0.5)/(df+0.5));
   score+=idf*(tf*(k1+1))/(tf+k1*(1-b+b*doc.length/index.avgLength));
  }
  if(boosted.has(doc.fact.id))score+=6;
  if(requirements.size&&doc.fact.requirementIds.some(code=>requirements.has(code)))
   score+=4;
  if(category&&doc.fact.category===category)score+=1;
  for(const number of doc.fact.numbers)
   if(queryNumbers.has(normalizeNumber(number)))score+=1.5;
  if(!doc.fact.approved)score-=1;
  return {fact:doc.fact,score};
 }).sort((left,right)=>right.score-left.score||left.fact.id.localeCompare(right.fact.id));
 const sourceCount=new Set(index.facts.map(fact=>fact.sourceId)).size;
 const perSource=sourceCount<=1?safeLimit:Math.max(1,Math.floor(safeLimit*0.6));
 const picked:TfFact[]=[];const seen=new Set<string>();
 const sourceUsed=new Map<string,number>();
 const push=(fact:TfFact,respectQuota:boolean)=>{
  if(seen.has(fact.id)||picked.length>=safeLimit)return false;
  const used=sourceUsed.get(fact.sourceId)??0;
  if(respectQuota&&used>=perSource)return false;
  seen.add(fact.id);picked.push(fact);
  sourceUsed.set(fact.sourceId,used+1);return true;
 };
 // Target facts are guaranteed even when the query has no shared term.
 for(const id of boostIds){
  const fact=index.facts.find(item=>item.id===id);
  if(fact)push(fact,false);
 }
 // Relevant facts, balanced by source.
 for(const item of ranked)if(item.score>0)push(item.fact,true);
 if(!strict){
  // Fill the remaining budget: first respecting the per-source quota so an
  // alternative source is never skipped, then unrestricted only if the
  // budget is still open. Then stop.
  for(const item of ranked)push(item.fact,true);
  for(const item of ranked)push(item.fact,false);
 }
 return picked;
}
