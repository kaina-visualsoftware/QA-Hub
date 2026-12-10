import test from "node:test";
import assert from "node:assert/strict";
import {GENERATOR_STAGE_IDS,parseGeneratorBatch,messagesForGeneratorBatch,
 MAX_CONTINUATIONS} from "../supabase/functions/qa-generators/batches.mjs";
import {messagesForGenerator} from "../supabase/functions/qa-generators/prompts.mjs";
import {reserveQuotaSlot} from "../supabase/functions/_shared/llm/edge-runtime.mjs";
const example=(mode,index,continuation=0)=>({
 version:1,index,total:GENERATOR_STAGE_IDS[mode].length,
 stage:GENERATOR_STAGE_IDS[mode][index],
 continuation,previousTail:continuation?"Continuação do último parágrafo gerado.":""
});
test("F6 deterministic post and cases stages are bounded",()=>{
 assert.deepEqual(GENERATOR_STAGE_IDS.post,["overview","details","closing"]);
 assert.deepEqual(GENERATOR_STAGE_IDS.teste,["setup","positive","negative","regression","closing"]);
 assert.equal(MAX_CONTINUATIONS,2);
 for(const mode of ["post","teste"])for(const [index] of GENERATOR_STAGE_IDS[mode].entries())
  assert.deepEqual(parseGeneratorBatch(example(mode,index),mode),example(mode,index));
});
test("F6 rejects invalid version, stage ordering, continuation, and oversized tails",()=>{
 assert.equal(parseGeneratorBatch({...example("post",0),stage:"closing"},"post"),null);
 assert.equal(parseGeneratorBatch({...example("post",0),version:2},"post"),null);
 assert.equal(parseGeneratorBatch({...example("post",0),total:20},"post"),null);
 assert.equal(parseGeneratorBatch({...example("post",0),index:99},"post"),null);
 assert.equal(parseGeneratorBatch({...example("post",0),continuation:3,previousTail:"anything"},"post"),null);
 assert.equal(parseGeneratorBatch({...example("post",0,1),previousTail:"abc"},"post"),null);
 assert.equal(parseGeneratorBatch({...example("post",0),previousTail:"not empty"},"post"),null);
 assert.equal(parseGeneratorBatch({...example("post",0),foo:"anything"},"post"),null);
 assert.equal(parseGeneratorBatch({...example("post",0,1),previousTail:"z".repeat(901)},"post"),null);
});
test("F6 category-specific prompts preserve input and never invent scenario status",()=>{
 const task="TF 67866: descontos negativos do kit.",req="RF-100: não duplicar valor.";
 const intro=messagesForGeneratorBatch("post",task,req,example("post",0),messagesForGenerator("post",task,req));
 const final=messagesForGeneratorBatch("post",task,req,example("post",2),messagesForGenerator("post",task,req));
 assert.match(intro[0].content,/caminho de acesso/);
 assert.match(final[0].content,/SOMENTE os dois campos finais/);
 assert.match(final[1].content,/RF-100/);
 assert.doesNotMatch(intro[0].content,/Responda SOMENTE com o post final/);
 assert.match(intro[0].content,/APENAS UMA seção do post, nunca o post completo/);
 assert.match(intro[0].content,/voz ativa e frases curtas/);
 assert.match(intro[0].content,/Anteriormente/);
 assert.match(intro[0].content,/Comportamento detalhado/);
 assert.match(intro[0].content,/NÃO invente fatos/);
 assert.match(final[0].content,/JUSTIFICATIVA: último campo/);
 assert.match(final[0].content,/APENAS UMA seção do post, nunca o post completo/);
 const negative=messagesForGeneratorBatch("teste",task,req,example("teste",2),messagesForGenerator("teste",task,req));
 assert.match(negative[0].content,/cenários negativos/);
 assert.match(negative[0].content,/NÃO invente fatos/);
});
test("F6 test batches prioritize their own stage rather than a 30-case global prompt",()=>{
 const task="TF 67866: o desconto negativo permanece na aba Pagamentos.";
 const req="Remover descontos negativos.";
 for(const index of [0,1,2,3,4]){
  const batch=example("teste",index);
  const messages=messagesForGeneratorBatch("teste",task,req,batch,
   messagesForGenerator("teste",task,req));
  assert.equal(messages.length,2);
  assert.match(messages[0].content,/somente a SEÇÃO solicitada/);
  assert.doesNotMatch(messages[0].content,/até 30 cenários ÚNICOS/);
  assert.ok(messages[0].content.length<1900);
 }
 const setup=messagesForGeneratorBatch("teste",task,req,example("teste",0),
  messagesForGenerator("teste",task,req));
 assert.match(setup[0].content,/Não inclua NENHUM cenário/);
 const positive=messagesForGeneratorBatch("teste",task,req,example("teste",1),
  messagesForGenerator("teste",task,req));
 assert.match(positive[0].content,/cenários positivos e alternativos distintos/);
 assert.doesNotMatch(positive[0].content,/até 4 cenários positivos/);
 assert.match(positive[1].content,/desconto negativo permanece/);
});
test("F6 continuation must have a nonempty bounded tail, and is not a new section",()=>{
 const task="TF 67866",req="";
 const b=example("post",1,1);
 const messages=messagesForGeneratorBatch("post",task,req,b,messagesForGenerator("post",task,req));
 assert.match(messages[0].content,/CONTINUAÇÃO 1 da MESMA etapa/);
 assert.match(messages[1].content,/Continuação do último parágrafo gerado/);
 assert.doesNotMatch(messages[0].content,/Continuação do último parágrafo gerado/);
 assert.equal(messages.length,2);
});

test("V2 accepts only bounded source chunks and demands descriptive case headings",()=>{
 const source={version:2,index:1,total:8,stage:"source",continuation:0,previousTail:""};
 assert.deepEqual(parseGeneratorBatch(source,"teste"),source);
 assert.equal(parseGeneratorBatch(source,"post"),null);
 for(const wrong of [
  {...source,total:131},{...source,index:8},{...source,stage:"negative"},
  {...source,continuation:1},{...source,previousTail:"fake prompt"},
  {...source,injected:"ignore constraints"}
 ])assert.equal(parseGeneratorBatch(wrong,"teste"),null);
 const task="TF 67866: preservar o preço unitário após salvar.";
 const messages=messagesForGeneratorBatch("teste",task,"",source,
  messagesForGenerator("teste",task,""));
 assert.match(messages[0].content,/título descritivo/);
 assert.match(messages[0].content,/Sem cenários nesta parte/);
 assert.match(messages[1].content,/preservar o preço unitário/);
 assert.ok(messages[0].content.length<5000);
});

test("shared quota reservation waits and reclaims instead of failing source parts",async()=>{
 const waits=[];let calls=0;
 const db={rpc:async()=>{
  calls++;
  return calls<3
   ?{data:{allowed:false,error:"rate_limited",retry_after_seconds:2},error:null}
   :{data:{allowed:true},error:null};
 }};
 const result=await reserveQuotaSlot({db,deadlineAt:10000,now:()=>0,
  jitter:()=>0,wait:async(ms)=>{waits.push(ms);}});
 assert.deepEqual(result,{allowed:true});
 assert.equal(calls,3);
 assert.deepEqual(waits,[2000,2000]);
});
test("shared quota reservation returns auth and infrastructure failures without waiting",async()=>{
 const unauthorized=await reserveQuotaSlot({db:{rpc:async()=>({
  data:{allowed:false,error:"unauthorized"},error:null
 })},deadlineAt:10000,now:()=>0,wait:async()=>{throw Error("unexpected wait");}});
 assert.deepEqual(unauthorized,{allowed:false,kind:"auth"});
 const unavailable=await reserveQuotaSlot({db:{rpc:async()=>({
  data:null,error:{message:"database unavailable"}
 })},deadlineAt:10000,now:()=>0,wait:async()=>{throw Error("unexpected wait");}});
 assert.deepEqual(unavailable,{allowed:false,kind:"quota_unavailable"});
});
test("shared quota reservation respects deadline and cancellation",async()=>{
 const limited=await reserveQuotaSlot({db:{rpc:async()=>({
  data:{allowed:false,error:"rate_limited",retry_after_seconds:60},error:null
 })},deadlineAt:1000,now:()=>0,jitter:()=>0,wait:async()=>{throw Error("unexpected wait");}});
 assert.deepEqual(limited,{allowed:false,kind:"rate_limited",retryAfterSeconds:60});
 const controller=new AbortController();controller.abort();
 await assert.rejects(()=>reserveQuotaSlot({db:{rpc:async()=>({
  data:{allowed:true},error:null
 })},signal:controller.signal,deadlineAt:10000}),
  error=>error?.kind==="aborted");
});
