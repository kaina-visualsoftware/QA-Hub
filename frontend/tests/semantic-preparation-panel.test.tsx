import {describe,expect,it} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {SemanticPreparationPanel} from "../src/features/generators/SemanticPreparationPanel";

function fakeSemantic(complete:boolean,skipped:string[]=[]){
  const chunks=[{id:"1",source:"TF",startLine:1,endLine:2,text:"Regra de teste"}];
  const digest={task:"Contexto verificado",requirements:"",coverage:{
    analyzedChunks:1,totalChunks:1,selectedFacts:1,unverifiedQuotes:0,
    budgetOmissions:0,missingIds:[],failedChunks:0
  }};
  return {
    enabled:true,setEnabled:()=>{},working:false,message:"",error:"",
    approved:true,setApproved:()=>{},ready:complete,
    plan:{chunks},planError:"",outcomes:{},count:complete?1:0,complete,
    digest:complete?digest:null,run:async()=>{},cancel:()=>{},
    skipped:new Set(skipped),skipChunk:()=>{},unskipChunk:()=>{},
    conflicts:[],conflictsReviewed:true,conflictDecisions:{},setConflictDecision:()=>{},
    activeChunk:null,activeStage:undefined,activeChunks:[],activeStages:{},
    attempt:0,elapsed:0,quotaWait:null
  };
}

describe("painel de preparação semântica do post",()=>{
  it("coloca o consentimento junto da ação de analisar",()=>{
    const html=renderToStaticMarkup(
      <SemanticPreparationPanel semantic={fakeSemantic(false) as never} authorized={false}>
        <label className="qa-ai-consent-compact">
          <input type="checkbox" readOnly/> Autorizo enviar
        </label>
      </SemanticPreparationPanel>
    );
    const actions=html.slice(html.indexOf('class="qa-semantic-actions"'),
      html.indexOf('class="qa-semantic-actions"')+700);
    expect(actions).toContain("qa-ai-consent-compact");
    expect(actions).toContain("Analisar todo o texto com IA");
  });
  it("oferece gerar o post no mesmo ponto da aprovação da matriz",()=>{
    const html=renderToStaticMarkup(
      <SemanticPreparationPanel semantic={fakeSemantic(true) as never} authorized
        canGenerate onGenerate={()=>{}}/>
    );
    const final=html.slice(html.indexOf('class="qa-semantic-final"'));
    expect(final).toContain("qa-semantic-consent");
    expect(final).toContain("Gerar post com os trechos verificados");
  });
  it("adapta consentimento e ação ao modo teste, sem perder a matriz",()=>{
    const html=renderToStaticMarkup(
      <SemanticPreparationPanel semantic={fakeSemantic(true) as never} authorized
        mode="teste" canGenerate onGenerate={()=>{}}/>
    );
    const final=html.slice(html.indexOf('class="qa-semantic-final"'));
    expect(final).toContain("somar os trechos verificados ao dossiê");
    expect(final).toContain("Gerar cenários com os trechos verificados");
    expect(html).toContain("fatos determinísticos continuam disponíveis");
  });
  it("permite ignorar um bloco que a NVIDIA não concluiu, com lacuna visível",()=>{
    const html=renderToStaticMarkup(
      <SemanticPreparationPanel semantic={fakeSemantic(false,["1"]) as never} authorized/>
    );
    expect(html).toContain("Ignorado pelo QA");
    expect(html).toContain("Tentar novamente");
    expect(html).toContain("Incluir na análise");
    const matrix=renderToStaticMarkup(
      <SemanticPreparationPanel semantic={fakeSemantic(true,["1"]) as never} authorized/>
    );
    expect(matrix).toContain("bloco(s) ignorado(s) pelo QA");
  });
});
