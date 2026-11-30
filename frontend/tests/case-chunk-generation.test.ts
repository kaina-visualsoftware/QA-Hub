import {describe,expect,it} from "vitest";
import {generateCasesBySource} from "../src/features/generators/case-chunk-generation";
import type {CasePlan} from "../src/features/generators/case-source-plan";

function markdownCases(part:number,count:number){
 return Array.from({length:count},(_,index)=>{
  const number=index+1;
  return [
   "## Cenário "+number+" — Bloco "+part+" caso "+number,
   "### Cenário",
   "Validar a regra "+part+"."+number+".",
   "### Tipo de teste",
   "Funcional",
   "### Requisito coberto",
   "RF-"+part+"-"+number,
   "### Origem na TF",
   "Parte "+part,
   "### Passos",
   "1. Executar a ação "+part+"."+number+".",
   "### Resultado esperado",
   "A regra "+part+"."+number+" é aplicada corretamente."
  ].join("\n");
 }).join("\n\n");
}

function planFor(total:number):CasePlan{
 const partCount=Math.ceil(total/4);
 const parts=Array.from({length:partCount},(_,index)=>({
  id:"task:"+index,label:"Bloco "+(index+1),kind:"task" as const,
  index,total:partCount,line:index*10+1,text:"Conteúdo original da parte "+(index+1)
 }));
 return {signature:"regression-"+total,parts,sources:[],warnings:[],
  sourceCount:partCount,chars:total*100,overview:"TF de regressão"};
}

describe("anexação de casos gerados por partes",()=>{
 for(const total of [10,20,40]){
  it("preserva os "+total+" casos, mesmo quando cada resposta reinicia source_index em 1",async()=>{
   const plan=planFor(total);
   let calls=0;
   const request=async(_mode:"teste",task:string)=>{
    calls++;
    const part=Number(task.match(/FONTE: Bloco (\d+)/)?.[1]??0);
    const count=Math.min(4,total-(part-1)*4);
    return {text:markdownCases(part,count),truncated:false};
   };
   const result=await generateCasesBySource(plan,{request});
   expect(result.cases).toHaveLength(total);
   expect(new Set(result.cases.map(item=>item.source_index)).size).toBe(total);
   expect(result.cases.every(item=>String(item.source_index).length<=120)).toBe(true);
   expect(result.allDone).toBe(true);
   expect(calls).toBe(plan.parts.length);

   // Retomar um checkpoint completo não chama a IA novamente e conserva as
   // mesmas chaves de origem, garantindo idempotência em tentativas repetidas.
   const resumed=await generateCasesBySource(plan,{
    checkpoint:result.checkpoint,
    request:async()=>{throw new Error("Não deveria solicitar novamente.");}
   });
   expect(resumed.cases.map(item=>item.source_index))
    .toEqual(result.cases.map(item=>item.source_index));
   expect(resumed.cases).toHaveLength(total);
  });
 }
});
