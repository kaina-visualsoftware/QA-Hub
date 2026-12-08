import {describe,expect,it} from "vitest";
import {createFactIndex,retrieveFacts} from "../src/features/generators/fact-retrieval";
import type {RetrievalCase} from "./fixtures/retrieval-synonyms";
import {
  retrievalCases,retrievalFacts,retrievalParaphrases
} from "./fixtures/retrieval-synonyms";

/** Phase 5 decision gate: measure how much of the labeled supporting facts the
 * lexical index finds when the query uses synonyms/inflections. Recall@8 is
 * the same budget used by the per-target prompt. */
function evaluate(cases:RetrievalCase[],limit=8){
  const index=createFactIndex(retrievalFacts);
  let hits=0,total=0,reciprocal=0;
  const misses:Array<{id:string;query:string;relevant:string[];found:string[]}>=[];
  for(const item of cases){
    const found=retrieveFacts(index,item.query,{limit}).map(fact=>fact.id);
    const matched=item.relevant.filter(id=>found.includes(id));
    hits+=matched.length;total+=item.relevant.length;
    const first=item.relevant
      .map(id=>found.indexOf(id))
      .filter(position=>position>=0)
      .sort((left,right)=>left-right)[0];
    if(first!==undefined)reciprocal+=1/(first+1);
    if(matched.length<item.relevant.length){
      misses.push({id:item.id,query:item.query,relevant:item.relevant,found});
    }
  }
  return {
    recall:hits/total,precisionAtK:hits/(cases.length*limit),
    mrr:reciprocal/cases.length,misses
  };
}

describe("Fase 5 — gate de recall da busca lexical",()=>{
  it("mantém recall@8 acima de 90% com sinônimos e flexões",()=>{
    const labeled=evaluate(retrievalCases);
    const paraphrases=evaluate(retrievalParaphrases);
    const combined=evaluate([...retrievalCases,...retrievalParaphrases]);
    console.info("retrieval recall@8",{
      labeled:Number(labeled.recall.toFixed(3)),
      paraphrases:Number(paraphrases.recall.toFixed(3)),
      combined:Number(combined.recall.toFixed(3)),
      mrr:Number(combined.mrr.toFixed(3)),
      misses:combined.misses.length
    });
    expect(labeled.recall).toBeGreaterThanOrEqual(0.9);
    expect(paraphrases.recall).toBeGreaterThanOrEqual(0.9);
    expect(combined.recall).toBeGreaterThanOrEqual(0.9);
  });
});
