import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const root=new URL("../",import.meta.url);
const file=path=>readFileSync(new URL(path,root),"utf8");

test("human review protocol keeps the five criteria and the approval rule",()=>{
 const protocol=file("docs/AVALIACAO_HUMANA_RAG.md");
 for(const criterion of [
  "Fidelidade factual","Cobertura","Naturalidade","Não repetição","Utilidade"
 ]){
  assert.match(protocol,new RegExp("\\*\\*"+criterion+"\\*\\*"),criterion);
 }
 assert.match(protocol,/\*\*Média ≥ 4,0\*\*/);
 assert.match(protocol,/nenhum critério abaixo de 3/);
 assert.match(protocol,/\*\*Qualquer fato inventado\*\*/);
 assert.match(protocol,/\*\*reprova o caso\*\*/);
});

test("human review protocol never authorizes automatic approval",()=>{
 const protocol=file("docs/AVALIACAO_HUMANA_RAG.md");
 assert.match(protocol,/Nenhum resultado é gerado, pontuado ou aprovado automaticamente/);
 assert.match(protocol,/Caso reprovado \*\*não é salvo automaticamente\*\*/);
 assert.match(protocol,/não autoriza\*\* salvar, aprovar ou executar casos automaticamente/);
});

test("the RAG plan points Phase 4 at the human review protocol",()=>{
 const plan=file("docs/PLANO_IA_CONTEXTO_RAG.md");
 assert.match(plan,/avaliação humana ≥ 4\/5/);
 assert.match(plan,/docs\/AVALIACAO_HUMANA_RAG\.md/);
});

test("RAG documents keep balanced code fences",()=>{
 for(const path of [
  "docs/PLANO_IA_CONTEXTO_RAG.md","docs/AVALIACAO_HUMANA_RAG.md"
 ]){
  const fences=(file(path).match(/^```/gm)??[]).length;
  assert.equal(fences%2,0,path+" has an unbalanced code fence");
 }
});

test("the frontend README documents post tones and advisory checks",()=>{
 const readme=file("frontend/README.md");
 for(const tone of ["**direto**","**didático**","**executivo**"]){
  assert.ok(readme.includes(tone),tone);
 }
 assert.ok(readme.includes("não bloqueiam o salvamento"));
 assert.ok(readme.includes("nunca fatos, números, permissões"));
});
