import {useMemo} from "react";
import {AlertTriangle,CheckCircle2,Clock3,Layers3} from "lucide-react";
import type {GeneratedCase} from "../../lib/legacy/qa-workspace.mjs";
import type {CoveragePlan} from "./coverage-plan";
import {coverageForCases} from "./coverage-plan";

/** Fase 2 RAG — painel de cobertura e lacunas.
 * Mostra os alvos derivados do dossiê, o que já está coberto por casos
 * existentes, o que os casos novos cobriram e o que permanece pendente.
 * Nada é salvo ou descartado aqui: é leitura para a revisão humana.
 */
export function CoveragePlanPanel({coverage,cases}:{
 coverage:CoveragePlan;cases:GeneratedCase[];
}){
 const result=useMemo(()=>coverageForCases(coverage.targets,cases),
  [coverage,cases]);
 const existing=coverage.targets.filter(target=>
  Boolean(target.alreadyCoveredBy)).length;
 const fresh=result.assigned.size;
 const pending=result.pending.length;
 return <section className="qa-coverage-plan" aria-label="Cobertura planejada da geração">
  <header className="qa-coverage-head">
   <Layers3 size={18} aria-hidden="true"/>
   <div>
    <strong>Cobertura planejada · {coverage.targets.length} alvos</strong>
    <small>{coverage.gaps.length} lacuna(s) de fato · {coverage.warnings.length} aviso(s)</small>
   </div>
   <b role="status" aria-live="polite">{result.covered.length}/{coverage.targets.length} cobertos</b>
  </header>
  <div className="qa-coverage-metrics">
   <span><CheckCircle2 size={14} aria-hidden="true"/><b>{existing}</b> por casos existentes</span>
   <span><CheckCircle2 size={14} aria-hidden="true"/><b>{fresh}</b> por casos novos</span>
   <span className={pending?"is-pending":""}><Clock3 size={14} aria-hidden="true"/>
    <b>{pending}</b> pendente(s)</span>
   {result.duplicates.length>0&&<span className="is-duplicate">
    <AlertTriangle size={14} aria-hidden="true"/><b>{result.duplicates.length}</b>
    possível(is) duplicata(s)</span>}
  </div>
  <details className="qa-coverage-details">
   <summary>Conferir alvos, lacunas e fatos sem alvo</summary>
   <ul className="qa-coverage-targets">
    {coverage.targets.map(target=>{
     const freshCases=result.assigned.get(target.id)??[];
     const state=target.alreadyCoveredBy?"existing":freshCases.length?"fresh":"pending";
     return <li key={target.id} className={"qa-coverage-target is-"+state}>
      <div className="qa-coverage-target-head">
       <b>{target.id}</b>
       <span className="qa-coverage-type">{target.type}</span>
       <span className={"qa-coverage-badge is-"+state}>
        {state==="existing"?"Coberto por caso existente":
         state==="fresh"?"Coberto por caso novo":"Pendente"}
       </span>
      </div>
      <p>{target.intent}</p>
      <small>Prioridade {target.priority} · fatos: {target.factIds.join(", ")}
       {target.requirementIds.length?" · "+target.requirementIds.join(", "):""}</small>
      {target.alreadyCoveredBy&&<small className="qa-coverage-existing">
       {target.alreadyCoveredBy}</small>}
      {freshCases.length>0&&<small className="qa-coverage-fresh">
       Casos novos: {freshCases.map(index=>"Caso "+(index+1)).join(", ")}</small>}
     </li>;
    })}
   </ul>
   {coverage.gaps.length>0&&<div className="qa-coverage-gaps">
    <strong>Lacunas visíveis</strong>
    <ul>{coverage.gaps.map((gap,index)=><li key={index}>
     <span>{gap.kind==="requirement_without_fact"?"Requisito sem fato":"Fato sem alvo"}</span>
     {" "}{gap.detail}
    </li>)}</ul>
   </div>}
   {coverage.warnings.length>0&&<details className="qa-coverage-warnings">
    <summary>{coverage.warnings.length} aviso(s) da cobertura</summary>
    <ul>{coverage.warnings.map((warning,index)=><li key={index}>{warning}</li>)}</ul>
   </details>}
  </details>
  <p className="qa-coverage-note">Nenhum caso é salvo automaticamente. Alvo sem lastro
   fica pendente em vez de virar caso inventado.</p>
 </section>;
}
