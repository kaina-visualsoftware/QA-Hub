import {describe,it,expect} from "vitest";
import type {TfFact} from "../src/features/generators/tf-dossier";
import {createFactIndex,retrieveFacts,tokenize}
 from "../src/features/generators/fact-retrieval";

const fact=(id:string,quote:string,patch:Partial<TfFact>={}):TfFact=>({
 id,source:"TF",sourceId:"task",line:1,category:"regra",
 quote,canonicalKey:quote.toLowerCase(),entities:[],numbers:[],
 requirementIds:[],approved:true,
 origins:[{source:"TF",sourceId:"task",label:"TF",line:1}],...patch
});

describe("Fase 2 RAG — retrieval lexical",()=>{
 it("tokeniza sem acento, sem stopwords e mantém números",()=>{
  expect(tokenize("A troca NÃO é permitida após 3 dias úteis."))
   .toEqual(["troca","nao","permitida","apos","dias","uteis"]);
  expect(tokenize("Desconto de 15,5% no pedido."))
   .toEqual(["desconto","15","pedido"]);
 });

 it("ordena por relevância lexical e respeita o limite",()=>{
  const index=createFactIndex([
   fact("F-1","O sistema bloqueia a troca quando a nota fiscal foi emitida."),
   fact("F-2","O sistema permite alterar o cadastro do cliente."),
   fact("F-3","A troca é liberada em até 3 dias úteis após a compra.")
  ]);
  const result=retrieveFacts(index,"troca com nota emitida",{limit:2});
  expect(result).toHaveLength(2);
  expect(result[0].id).toBe("F-1");
  expect(result.map(item=>item.id)).not.toContain("F-2");
 });

 it("sempre inclui os fatos do alvo mesmo sem termo em comum",()=>{
  const index=createFactIndex([
   fact("F-1","Regra de fechamento contábil do período."),
   fact("F-2","O pedido não pode ser cancelado após o faturamento.")
  ]);
  const result=retrieveFacts(index,"validar integração bancária",{
   limit:2,boostIds:["F-1"],strict:true
  });
  expect(result.map(item=>item.id)).toContain("F-1");
 });

 it("modo estrito não adiciona fatos irrelevantes ao alvo",()=>{
  const index=createFactIndex([
   fact("F-1","O sistema bloqueia a troca após a nota."),
   fact("F-2","O cadastro do cliente aceita telefone internacional."),
   fact("F-3","O relatório financeiro é exportado em CSV.")
  ]);
  expect(retrieveFacts(index,"bloqueio da troca",{limit:8,strict:true})
   .map(item=>item.id)).toEqual(["F-1"]);
 });

 it("dá boost a fatos do requisito do alvo",()=>{
  const index=createFactIndex([
   fact("F-1","O prazo de troca é de 3 dias úteis.",{requirementIds:["RF-09"]}),
   fact("F-2","A troca depende de aprovação do gerente.")
  ]);
  const result=retrieveFacts(index,"prazo de troca",{
   limit:1,requirementIds:["RF-09"]
  });
  expect(result[0].id).toBe("F-1");
 });

 it("diversifica fontes antes de repetir uma delas",()=>{
  const facts=Array.from({length:6},(_,index)=>
   fact("A-"+index,"A troca exige conferência do item "+index+".",
    {sourceId:"file:a"}));
  facts.push(fact("B-1","A troca exige conferência do gerente.",
   {sourceId:"file:b"}));
  facts.push(fact("C-1","A troca exige conferência do financeiro.",
   {sourceId:"file:c"}));
  const result=retrieveFacts(createFactIndex(facts),"troca exige conferência",{
   limit:6
  });
  const sources=new Set(result.map(item=>item.sourceId));
  expect(sources).toEqual(new Set(["file:a","file:b","file:c"]));
  expect(result.filter(item=>item.sourceId==="file:a").length)
   .toBeLessThan(result.length);
 });

 it("é determinístico: mesma entrada, mesma saída",()=>{
  const facts=[
   fact("F-2","A troca é liberada em 3 dias."),
   fact("F-1","A troca é bloqueada após a nota.")
  ];
  const index=createFactIndex(facts);
  const first=retrieveFacts(index,"troca nota",{limit:2}).map(item=>item.id);
  const second=retrieveFacts(createFactIndex(facts),"troca nota",{limit:2})
   .map(item=>item.id);
  expect(first).toEqual(second);
 });

 it("com query vazia devolve o orçamento na ordem original",()=>{
  const index=createFactIndex([
   fact("F-1","Primeira regra documentada."),
   fact("F-2","Segunda regra documentada.")
  ]);
  expect(retrieveFacts(index,"",{limit:10}).map(item=>item.id))
   .toEqual(["F-1","F-2"]);
 });

 it("nunca devolve mais do que o orçamento, mesmo com todos os fatos elegíveis",()=>{
  const facts=Array.from({length:30},(_,index)=>
   fact("F-"+index,"Regra de validação número "+index+" do pedido."));
  expect(retrieveFacts(createFactIndex(facts),"regra pedido",{limit:8}))
   .toHaveLength(8);
 });
});
