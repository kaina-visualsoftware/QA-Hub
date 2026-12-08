import { useEffect, useMemo, useRef, useState } from "react";
import "./ai-workflow.css";
import {ToastNotice} from "../../components/ui/Toasts";
import {AiQuotaWait} from "../../components/ui/AiQuotaWait";
import type {AiWaitState} from "../../lib/ai-retry";
import { Button } from "@heroui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Clipboard, FileCheck2, Send, WandSparkles, RotateCcw, LoaderCircle, ShieldCheck, PenLine, CheckCircle2 } from "lucide-react";
import {combinedInstructions,generatorPresets,postTonePresets} from "./ai-presets";
import type { Task, Scenario } from "../../lib/contracts";
import { supabase } from "../../lib/supabase";
import {
  composeFullTaskContext, fetchTaskSupport, sanitizeAiContext
} from "../../lib/legacy/qa-test-context.mjs";
import {
  composeRequirementContext, loadApprovedRequirements, recordRequirementUsage
} from "../../lib/legacy/qa-requirements-context.mjs";
import {
  attachReviewedCases, onlyNewScenarioCandidates, parseGeneratedCases,
  hasCompleteGeneratedCase, formatNumberedCaseSteps, formatGeneratedCaseForCopy
} from "../../lib/legacy/qa-workspace.mjs";
import type { GeneratedCase } from "../../lib/legacy/qa-workspace.mjs";
import {
  formatGeneratedPost, validatePostStructure
} from "../../lib/legacy/qa-post-format.mjs";
import {
  saveTfDocument
} from "../../lib/legacy/qa-phase2.mjs";
import {generateBatchedWithNvidia,matchesGeneratorCheckpoint,
 unfinishedGeneratorStages,restartInterruptedGeneratorStage} from "./batched-stream";
import {recoverCompletedCases,onlyNewResumedCases} from "./recover-cases";
import type {GeneratorCheckpoint,GeneratorBatchProgress} from "./batched-stream";
import {prepareGeneratorContext} from "./context-preparation";
import {attachResultMessage, buildCaseReview} from "./case-review";
import {listRequirementSources} from "../requirements/requirements-data";
import {listEvidenceFiles} from "../evidence/evidence-files";
import {planScenarioSources} from "./case-source-plan";
import type {CaseDocument,CasePlan} from "./case-source-plan";
import {generateCasesBySource} from "./case-chunk-generation";
import {buildTfDossier,renderDossier,factChipLabel} from "./tf-dossier";
import type {TfDossier,SemanticDossierInput} from "./tf-dossier";
import {buildTestSemanticText,needsTestSemanticExtraction,semanticDossierInput} from "./semantic-dossier";
import {annotateGroundedCases,caseEvidenceIds,groundGeneratedCase} from "./case-grounding";
import {buildCoveragePlan,buildTargetPlan} from "./coverage-plan";
import type {CoveragePlan} from "./coverage-plan";
import {CoveragePlanPanel} from "./CoveragePlanPanel";
import type {CasePartsCheckpoint,CasePartProgress} from "./case-chunk-generation";
import {ContextPreparationPanel} from "./ContextPreparationPanel";
import {CaseSourceStatus} from "./CaseSourceStatus";
import {SemanticPreparationPanel} from "./SemanticPreparationPanel";
import {useSemanticContext} from "./useSemanticContext";
import {AuditTrailPanel} from "./AuditTrailPanel";
import {CoverageReviewPanel} from "./CoverageReviewPanel";
import {prepareFocusedCoverageTask} from "./coverage-f32";
import {recordConflictDecision,recordAppliedRevision,recordCoveragePreparation} from "./ai-audit";
import type {SemanticConflict,ConflictDecision} from "./semantic-conflicts";
import {applyCaseRevision,caseAsMarkdown,insertReviewedExcerpt,requestTargetedRevision,selectionFromText} from "./targeted-revision";
import type {PostSelection,ReviewOperation} from "./targeted-revision";
import { GeneratorActivity, GeneratorSteps } from "./GeneratorJourney";
import { renderPostFormat, validateBbcodePost } from "./post-format";
import type {PostOutputFormat} from "./post-format";
import {checkCaseLanguage,checkPostLanguage,languageSummary} from "./language-check";
import type {LanguageCheck} from "./language-check";
import type { ActivityPhase, JourneyStage } from "./GeneratorJourney";
import type { GeneratorMode } from "./stream";

type GeneratorAssembly =
  | { kind: "ready"; taskContext: ReturnType<typeof composeFullTaskContext>;
      approved: ReturnType<typeof composeRequirementContext>;
      prepared: ReturnType<typeof prepareGeneratorContext> }
  | { kind: "error"; error: string };

type Props = {
  task: Task;
  userId: string;
  scenarios: Scenario[];
  mode: GeneratorMode;
  onBusyChange?: (busy: boolean) => void;
};

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : "Falha ao executar a operação.";
}

function LanguageIssueList({result}:{result:LanguageCheck}) {
  return <ul>{result.issues.map((issue,index)=>
    <li key={issue.code+"-"+index}>{issue.message}</li>)}</ul>;
}

function CaseLanguageNotice({item}:{item:Pick<GeneratedCase,"titulo"|"passos"|"esperado">}) {
  const result=useMemo(()=>checkCaseLanguage(item),
    [item.titulo,item.passos,item.esperado]);
  if(!result.issues.length)return null;
  return <details className="qa-language-issues">
    <summary>{result.issues.length} aviso(s) de linguagem</summary>
    <LanguageIssueList result={result}/>
  </details>;
}

function caseEvidenceRecords(records:Record<string,unknown>[]|undefined){
 return (records??[]).map((row,index)=>({
  id:typeof row.id==="string"?row.id:"unknown-"+index,
  tipo:typeof row.tipo==="string"?row.tipo:undefined,
  resumo:typeof row.resumo==="string"?row.resumo:undefined,
  referencia:typeof row.referencia==="string"?row.referencia:undefined,
  cenario_id:typeof row.cenario_id==="string"?row.cenario_id:null
 }));
}
function editableCopy(items: GeneratedCase[],dossier?:TfDossier|null) {
  const base = items.map((item) => ({
    ...item, selected: item.selected !== false,
    source_index: item.source_index || crypto.randomUUID()
  }));
  // Fase 1 RAG: annotate the evidence contract on ingest. Problematic cases
  // stay visible and become deselected; nothing is dropped silently.
  return dossier?annotateGroundedCases(base,dossier):base;
}

export default function GeneratorPanel({ task, userId, scenarios, mode, onBusyChange }: Props) {
  const client = useQueryClient();
  const [extra, setExtra] = useState("");
  const [postFormat, setPostFormat] = useState<PostOutputFormat>("markdown");
  const [canonicalPost, setCanonicalPost] = useState("");
  const [preset, setPreset] = useState("essencial");
  const [postTone, setPostTone] = useState("padrao");
  const [selected, setSelected] = useState<string[]>([]);
  const [consent, setConsent] = useState(false);
  const [partialConsent, setPartialConsent] = useState(false);
  const [compactApproved, setCompactApproved] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [activityPhase, setActivityPhase] = useState<ActivityPhase>("connecting");
  const [batchProgress,setBatchProgress]=useState<GeneratorBatchProgress|null>(null);
  const batchCheckpoint=useRef<GeneratorCheckpoint|null>(null);
  const focusedCheckpoint=useRef<GeneratorCheckpoint|null>(null);
  const scenarioCheckpoint=useRef<CasePartsCheckpoint|null>(null);
  const [sourceProgress,setSourceProgress]=useState<CasePartProgress|null>(null);
  const [sourcePreview,setSourcePreview]=useState("");
  const [showSetup, setShowSetup] = useState(true);
  const [completed, setCompleted] = useState(false);
  const [raw, setRaw] = useState("");
  const [interruptedPreview,setInterruptedPreview] = useState("");
  const [content, setContent] = useState("");
  const [cases, setCases] = useState<GeneratedCase[]>([]);
  const [keptDuplicates,setKeptDuplicates]=useState<Set<number>>(()=>new Set());
  const [duplicatesOpen,setDuplicatesOpen]=useState(false);
  const [generatedCount, setGeneratedCount] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [dirtyOutput, setDirtyOutput] = useState(false);
  const [busySave, setBusySave] = useState(false);
  const [message, setMessage] = useState("");
  const [generatorWait,setGeneratorWait]=useState<AiWaitState|null>(null);
  const [revisionWait,setRevisionWait]=useState<AiWaitState|null>(null);
  const [error, setError] = useState("");
  const [generationId, setGenerationId] = useState(() => crypto.randomUUID());
  const controller = useRef<AbortController | null>(null);
  const revisionController=useRef<AbortController|null>(null);
  const [revisionBusy,setRevisionBusy]=useState(false);
  const [auditBusy,setAuditBusy]=useState(false);
  const [changedCodes,setChangedCodes]=useState<string[]>([]);
  const [revisionInstructions,setRevisionInstructions]=useState("");
  const [revisionConsent,setRevisionConsent]=useState(false);
  const [postSelection,setPostSelection]=useState<PostSelection|null>(null);
  const [revisionProposal,setRevisionProposal]=useState<{
    operation:ReviewOperation;before:string;after:string;
    postSource?:string;selection?:PostSelection;caseIndex?:number;caseFingerprint?:string
  }|null>(null);
  const [revisionHistory,setRevisionHistory]=useState<{target:string;time:string}[]>([]);
  const lastGenerationInput=useRef<{task:string;requirements:string}|null>(null);
  const formOwn = task.user_id === userId;

  const requirements = useQuery({
    queryKey: ["gen-requirements", userId, task.id],
    queryFn: () => loadApprovedRequirements(supabase, task, userId),
    enabled: formOwn
  });
  const support = useQuery({
    queryKey: ["gen-support", userId, task.id],
    queryFn: () => fetchTaskSupport(supabase, task, userId),
    enabled: formOwn
  });
  const caseSources=useQuery({
    queryKey:["gen-scenario-files",userId,task.id],
    queryFn:()=>listRequirementSources(task.id),
    enabled:formOwn&&mode==="teste",refetchOnMount:"always"
  });
  const caseEvidenceFiles=useQuery({
    queryKey:["gen-scenario-evidence-files",userId,task.id],
    queryFn:()=>listEvidenceFiles(supabase,task.id),
    enabled:formOwn&&mode==="teste",refetchOnMount:"always"
  });
  const caseDocuments=useQuery({
    queryKey:["gen-scenario-documents",userId,task.id],
    queryFn:async():Promise<CaseDocument[]>=>{
      const {data,error}=await supabase.from("qa_documentos")
        .select("id,tarefa_id,titulo,conteudo,tipo").eq("tarefa_id",task.id)
        .limit(151);
      if(error)throw error;
      if((data??[]).length>150)throw Error(
        "Mais de 150 documentos associados. Divida a geração para preservar as fontes.");
      return (data??[]) as CaseDocument[];
    },
    enabled:formOwn&&mode==="teste",refetchOnMount:"always"
  });
  const scenarioPlan=useMemo<{plan:CasePlan|null;error:string}>(()=>{
    if(mode!=="teste"||!caseSources.data||!caseDocuments.data||!caseEvidenceFiles.data||!requirements.data)
      return {plan:null,error:""};
    try{
      return {plan:planScenarioSources({task,scenarios,
        requirements:requirements.data,files:caseSources.data,
        documents:caseDocuments.data,evidence:caseEvidenceRecords(support.data?.evidence),
        evidenceFiles:caseEvidenceFiles.data,selectedRequirementIds:selected,
        instructions:sanitizeAiContext(combinedInstructions(mode,preset,extra,postTone))}),error:""};
    }catch(err){return {plan:null,error:messageOf(err)};}
  },[mode,caseSources.data,caseDocuments.data,caseEvidenceFiles.data,support.data,
    requirements.data,task,scenarios,
    selected,extra,preset,postTone]);
  useEffect(() => {
    if (requirements.data) setSelected(requirements.data.map((item) => item.id));
  }, [requirements.data]);
  useEffect(() => {
    return () => {controller.current?.abort();revisionController.current?.abort();};
  }, []);

  useEffect(() => {
    setRaw(""); setInterruptedPreview(""); setContent(""); setCases([]); setGeneratedCount(0); setConsent(false);
    setKeptDuplicates(new Set<number>()); setDuplicatesOpen(false);
    setPreset("essencial");setPostTone("padrao");setExtra("");setPostFormat("markdown");setCanonicalPost("");
    setMessage(""); setError(""); setDirtyOutput(false);
    setShowSetup(true); setCompleted(false);
    revisionController.current?.abort();setRevisionBusy(false);
    setRevisionProposal(null);setPostSelection(null);
    setRevisionConsent(false);setRevisionInstructions("");setRevisionHistory([]);
    setChangedCodes([]);
    lastGenerationInput.current=null;
    batchCheckpoint.current=null;focusedCheckpoint.current=null;setBatchProgress(null);
    scenarioCheckpoint.current=null;setSourceProgress(null);setSourcePreview("");
  }, [task.id, mode]);

  const assembly = useMemo<GeneratorAssembly | null>(() => {
    if (!support.data || !requirements.data) return null;
    try {
      // Cases consume original sources independently, without this legacy compact view.
      const taskContext = composeFullTaskContext(task,mode==="teste"?
        {scenarios:[],documents:[],evidence:[],events:[],failures:[]}:
        support.data,{limit:250000});
      const approved = composeRequirementContext(
        requirements.data,mode==="teste"?[]:selected,
        sanitizeAiContext(combinedInstructions(mode,preset,extra,postTone)),
        { taskId: task.id, limit: 250000 }
      );
      const prepared=prepareGeneratorContext(taskContext.text,approved.text);
      return { kind: "ready", taskContext, approved, prepared };
    } catch (reason) {
      return { kind: "error", error: messageOf(reason) };
    }
  }, [support.data, requirements.data, task, selected, extra, mode, preset, postTone]);
  const generationError = assembly?.kind === "error" ? assembly.error : "";
  const context = assembly?.kind === "ready" ? assembly : null;
  const missingSources = context?.taskContext.failedSources ?? [];
  const needsCompactReview=Boolean(context&&(context.prepared.task.needsReview||
    context.prepared.requirements?.needsReview));
  // Fase 3 — in test mode the semantic analysis reads the same scoped sources
  // as the case plan (TF, attachments, requirements), never the legacy compact
  // view. Existing cases and QA instructions are references/restrictions, not
  // new factual targets.
  const testSemanticText=useMemo(()=>mode==="teste"&&scenarioPlan.plan?
    buildTestSemanticText(scenarioPlan.plan):null,[mode,scenarioPlan.plan]);
  const testSemanticNeeded=Boolean(testSemanticText&&
    needsTestSemanticExtraction(testSemanticText));
  const semanticTask=mode==="teste"?testSemanticText?.task??"":
    context?.taskContext.text??"";
  const semanticRequirements=mode==="teste"?testSemanticText?.requirements??"":
    context?.approved.text??"";
  const semantic=useSemanticContext(semanticTask,semanticRequirements,mode,
    mode==="teste"?testSemanticNeeded:needsCompactReview);
  // Verified semantic facts only enter the dossier after the whole analysis,
  // the conflict review and the analyst approval. A semantic failure leaves
  // the deterministic dossier untouched; the warnings explain the gap.
  const semanticInput=useMemo<SemanticDossierInput|null>(()=>{
    if(mode!=="teste"||!scenarioPlan.plan||!testSemanticNeeded||!semantic.digest)
      return null;
    try{
      const approved=Boolean(semantic.ready&&semantic.digest.selected.length);
      return semanticDossierInput({plan:scenarioPlan.plan,
        requirements:requirements.data??[],
        facts:approved?semantic.digest.selected:[],
        coverage:semantic.digest.coverage,
        reviewNote:approved?semantic.digest.reviewNote:"",
        pendingReview:!approved});
    }catch{return null;}
  },[mode,scenarioPlan.plan,requirements.data,testSemanticNeeded,
    semantic.ready,semantic.digest]);
  // Fase 1 RAG — dossiê factual derivado do mesmo plano de fontes usado na
  // geração: mesmos IDs de fato, mesma proveniência, determinístico.
  const dossier=useMemo<TfDossier|null>(()=>
    mode==="teste"&&scenarioPlan.plan?
      buildTfDossier({plan:scenarioPlan.plan,requirements:requirements.data??[],
        semantic:semanticInput??undefined}):null,
    [mode,scenarioPlan.plan,requirements.data,semanticInput]);
  // Fase 2 RAG — cobertura derivada do mesmo dossiê. Quando há alvos
  // pendentes, a geração usa grupos de alvos; sem dossiê ou sem alvo, cai
  // explicitamente no chunking por fonte da Fase 1.
  const coverage=useMemo<CoveragePlan|null>(()=>{
    if(!dossier)return null;
    try{return buildCoveragePlan({dossier,existing:scenarios});}
    catch{return null;}
  },[dossier,scenarios]);
  const targetPlan=useMemo<CasePlan|null>(()=>{
    if(!scenarioPlan.plan||!coverage||!dossier)return null;
    try{
      const pending=coverage.targets.some(target=>!target.alreadyCoveredBy);
      return pending?buildTargetPlan(scenarioPlan.plan,coverage,dossier):null;
    }catch{return null;}
  },[scenarioPlan.plan,coverage,dossier]);
  const activePlan=targetPlan??scenarioPlan.plan;
  const activeUnit=activePlan?.parts.some(part=>part.targets?.length)?
    "alvo(s)":"parte(s)";
  // Every planned target already has a saved case: bulk generation would only
  // create duplicates. Focused generation (CoverageReviewPanel) stays available.
  const coverageComplete=Boolean(coverage&&coverage.targets.length&&
    coverage.targets.every(target=>Boolean(target.alreadyCoveredBy)));
  // Fase 3 — the panel is shown whenever test-mode sources require the
  // semantic pass, even before consent, so the analyst can read the plan.
  const showSemanticPanel=mode==="teste"?testSemanticNeeded:
    mode==="post"&&needsCompactReview;
  // The panel only renders its own consent once it has an analyzable plan.
  // When the semantic plan fails, generation must still be possible with the
  // deterministic facts and the regular consent checkbox.
  const semanticPanelHasConsent=showSemanticPanel&&semantic.enabled&&
    Boolean(semantic.plan);
  useEffect(() => {
    onBusyChange?.(generating || busySave || semantic.working || revisionBusy || auditBusy);
  }, [generating, busySave, semantic.working, revisionBusy, auditBusy, onBusyChange]);
  useEffect(()=>{
    setConsent(false);
    setPartialConsent(false);
    setCompactApproved(false);
  },[context?.taskContext.text,context?.approved.text,scenarioPlan.plan?.signature]);
  const canSend = formOwn && !generating && !busySave && !revisionBusy && !auditBusy && !!context &&
    !requirements.isLoading && !support.isLoading &&
    !requirements.isError && !support.isError && consent &&
    (mode==="teste"?
      Boolean(scenarioPlan.plan)&&!coverageComplete&&
      !caseSources.isLoading&&!caseDocuments.isLoading&&
      !caseEvidenceFiles.isLoading&&!caseSources.isError&&!caseDocuments.isError&&
      !caseEvidenceFiles.isError&&
      (!scenarioPlan.plan?.warnings.length||partialConsent):
      (!missingSources.length||partialConsent)&&
      (!needsCompactReview || (semantic.enabled?semantic.ready:compactApproved)))&&
    !semantic.working;

  const review = useMemo(() =>
    buildCaseReview(cases, scenarios, keptDuplicates),
    [cases, scenarios, keptDuplicates]);
  const available = review.available;
  const hiddenDuplicates = review.hidden;
  const chosen = available.filter(item => item.selected);
  const invalidSelection = chosen.length > 100 || chosen.some(item =>
    item.titulo.trim().length < 3 || !item.passos.trim() || !item.esperado.trim());
  const allSelected = available.length > 0 && chosen.length === available.length;
  const postIssues = mode === "post" && content
    ? postFormat === "bbcode" ? validateBbcodePost(content) : validatePostStructure(content) : [];
  const postLanguage = useMemo(() => mode === "post" && content
    ? checkPostLanguage(content) : null, [mode, content]);
  // Dense origin chips: one chip per distinct provenance of the cited facts.
  const chipsFor=(item:GeneratedCase)=>{
    if(!dossier)return [] as string[];
    const labels:string[]=[];
    const ids=caseEvidenceIds(item);
    if(!ids.length)return ["Sem evidências citadas"];
    for(const id of ids){
      const fact=dossier.factsById.get(id);
      const chipLabel=fact?factChipLabel(fact):id+" (fora do dossiê)";
      if(!labels.includes(chipLabel))labels.push(chipLabel);
    }
    return labels;
  };

  function choosePostFormat(next:PostOutputFormat) {
    if(next===postFormat)return;
    if(content.trim()&&dirtyOutput&&
      !window.confirm("Trocar o formato substituirá as edições manuais do post. Continuar?"))return;
    setPostFormat(next);
    if(canonicalPost){
      setContent(renderPostFormat(canonicalPost,next));
      setDirtyOutput(false);setCompleted(false);setMessage("");setError("");
    }
  }

  function replaceCase(index: number, patch: Partial<GeneratedCase>) {
    if (Object.keys(patch).some(key => key !== "selected")) setDirtyOutput(true);
    setCompleted(false);
    setCases(current => current.map((item, i) => {
      if (i !== index) return item;
      const next = {...item,...patch};
      // Recheck an edited case against the dossier without touching selection:
      // the badge clears when the QA fixes the case, but the pipeline never
      // changes what the human chose.
      if (dossier && ["titulo","passos","esperado","observacoes","evidencias"]
        .some(key => key in patch))
        next.grounding = groundGeneratedCase(next, dossier.facts).issues;
      return next;
    }));
  }
  function selectAllVisible(value: boolean) {
    setCompleted(false);
    const visibleIndices = new Set(available.map(item => item.caseIndex));
    setCases(current => current.map((item,index)=>
      visibleIndices.has(index) ? {...item,selected:value} : item));
  }
  function keepDuplicate(index: number) {
    setKeptDuplicates(current => {
      const next = new Set(current);
      next.add(index);
      return next;
    });
    setDuplicatesOpen(true);
    replaceCase(index,{selected:true});
  }

  async function requestRevision(operation:ReviewOperation,caseIndex?:number){
    if(!revisionConsent||generating||busySave||revisionBusy||!context||!formOwn)return;
    const input=lastGenerationInput.current??{
      task:context.prepared.task.text,requirements:context.prepared.requirements?.text??""
    };
    const source=operation==="post_excerpt"?content:null;
    const selected=operation==="post_excerpt"?postSelection:null;
    const candidate=operation==="test_case"&&caseIndex!==undefined?cases[caseIndex]:null;
    const current=operation==="post_excerpt"&&selected?selected.oldText:
      candidate?caseAsMarkdown(candidate):"";
    if(!current.trim()){setError("Selecione um trecho ou caso válido antes de revisar.");return;}
    if(operation==="post_excerpt"&&selected&&content.slice(selected.start,selected.end)!==selected.oldText){
      setError("A seleção mudou. Escolha novamente o trecho.");return;
    }
    const abort=new AbortController();revisionController.current=abort;
    setRevisionBusy(true);setRevisionProposal(null);setError("");setMessage("");setRevisionWait(null);
    try{
      const proposal=await requestTargetedRevision({
        operation,task:input.task,requirements:input.requirements,
        current,format:operation==="post_excerpt"?postFormat:"markdown",
        instructions:revisionInstructions
      },abort.signal,setRevisionWait);
      if(abort.signal.aborted)throw Error("A revisão foi cancelada.");
      if(operation==="post_excerpt"&&selected){
        // Validate against the latest content when accepting; never overwrite other edits.
        setRevisionProposal({operation,before:current,after:proposal,
          postSource:source??"",selection:selected});
      }else if(candidate&&caseIndex!==undefined){
        setRevisionProposal({operation,before:current,after:proposal,
          caseIndex,caseFingerprint:JSON.stringify(candidate)});
      }
      setMessage("Proposta pronta. Compare as versões e aplique somente se estiver correta.");
    }catch(reason){setError(abort.signal.aborted?
      "Revisão cancelada. O rascunho anterior continua intacto.":
      messageOf(reason)+" Nenhum conteúdo foi substituído.");}
    finally{setRevisionBusy(false);revisionController.current=null;setRevisionWait(null);}
  }
  async function applyRevision(){
    const item=revisionProposal;
    if(!item||generating||busySave||revisionBusy||auditBusy||!formOwn||!context)return;
    try{
      // Validate before recording an append-only event. No content changes
      // are allowed while the hash-only audit write is pending.
      const nextPost=item.operation==="post_excerpt"&&item.selection?
        insertReviewedExcerpt(content,item.selection,item.after):null;
      const currentCase=item.operation==="test_case"&&item.caseIndex!==undefined?
        cases[item.caseIndex]:null;
      if(currentCase&&JSON.stringify(currentCase)!==item.caseFingerprint)
        throw Error("O caso mudou durante a revisão. Faça uma nova solicitação.");
      const nextCase=currentCase?applyCaseRevision(currentCase,item.after):null;
      if(!nextPost&&!nextCase)throw Error("Proposta de revisão inválida.");
      setAuditBusy(true);setError("");
      await recordAppliedRevision(task.id,userId,context.taskContext.text,
        item.operation,item.before,item.after);
      if(nextPost!==null){
        setContent(nextPost);setPostSelection(null);
      }else if(nextCase&&item.caseIndex!==undefined){
        const at=item.caseIndex;
        setCases(list=>list.map((value,index)=>{
          if(index!==at)return value;
          const grounded={...nextCase};
          if(dossier)grounded.grounding=
            groundGeneratedCase(grounded,dossier.facts).issues;
          return grounded;
        }));
      }
      setDirtyOutput(true);setCompleted(false);
      setRevisionHistory(current=>[...current.slice(-19),{
        target:item.operation==="post_excerpt"?"Trecho do post":
          "Caso "+String((item.caseIndex??0)+1),
        time:new Date().toLocaleString("pt-BR")
      }]);
      setRevisionProposal(null);
      setMessage("Revisão aprovada e registrada na auditoria privada; somente o trecho selecionado foi alterado.");
    }catch(reason){setError(messageOf(reason)+" A proposta continua disponível, sem alterações aplicadas.");}
    finally{setAuditBusy(false);}
  }
  async function saveConflictDecision(item:SemanticConflict,decision:ConflictDecision){
    if(auditBusy||!formOwn||!context||generating||busySave)return;
    setAuditBusy(true);setError("");
    try{
      await recordConflictDecision(task.id,userId,
        context.taskContext.text+"\n"+context.approved.text,item,decision);
      semantic.setConflictDecision(item.id,decision);
      setMessage("Decisão registrada na auditoria privada. O texto original não foi alterado.");
    }catch(reason){
      setError(messageOf(reason));throw reason;
    }finally{setAuditBusy(false);}
  }

  async function generateAllSourceCases(){
    const plan=activePlan;
    if(!canSend||!plan||!context)return;
    const prior=scenarioCheckpoint.current?.signature===plan.signature?
      scenarioCheckpoint.current:null;
    const resume=Boolean(prior&&Object.keys(prior.complete).length<plan.parts.length);
    if(!resume&&dirtyOutput&&cases.length&&
      !window.confirm("Substituir os casos editados nesta geração? Os registros já salvos na TF não serão alterados."))return;
    const previousRaw=raw;
    const previousCases=cases;
    const abort=new AbortController();
    controller.current=abort;
    setGenerating(true);onBusyChange?.(true);
    setError("");setMessage("");setGeneratorWait(null);
    setActivityPhase("connecting");setCompleted(false);setSourcePreview("");
    try{
      // Fresh scoped reads are required: files and requirements may have been
      // added AFTER creation, without closing the current generation modal.
      const [updatedFiles,updatedDocs,updatedRequirements,updatedEvidenceFiles,updatedSupport]=await Promise.all([
        caseSources.refetch(),caseDocuments.refetch(),requirements.refetch(),
        caseEvidenceFiles.refetch(),support.refetch()
      ]);
      if(updatedFiles.error||updatedDocs.error||updatedRequirements.error||updatedEvidenceFiles.error||updatedSupport.error)
        throw Error("Não foi possível atualizar os arquivos e requisitos anexados.");
      // A requirement created while this modal is open must not be silently
      // skipped because it was absent from the prior checkbox snapshot.
      const oldRequirementIds=new Set((requirements.data??[]).map(item=>item.id));
      const newlyAdded=(updatedRequirements.data??[])
        .filter(item=>!oldRequirementIds.has(item.id)).map(item=>item.id);
      const latest=planScenarioSources({task,scenarios,
        requirements:updatedRequirements.data??[],
        files:updatedFiles.data??[],documents:updatedDocs.data??[],
        evidence:caseEvidenceRecords(updatedSupport.data?.evidence),evidenceFiles:updatedEvidenceFiles.data??[],
        selectedRequirementIds:[...selected,...newlyAdded],
        instructions:sanitizeAiContext(combinedInstructions(mode,preset,extra,postTone))});
      if(latest.signature!==scenarioPlan.plan?.signature){
        setConsent(false);scenarioCheckpoint.current=null;setSourceProgress(null);
        throw Error("As fontes da TF foram atualizadas. Revise as partes e autorize o envio novamente.");
      }
      // Fase 2 RAG — rebuild coverage against the freshly read sources. The
      // unit sent to the provider is a group of targets; without targets the
      // source plan is used exactly as in Fase 1 (explicit fallback).
      // Fase 3 — re-map the approved semantic quotes against the same fresh
      // plan and requirement states, so an approval changed during the modal
      // cannot leave a stale "a confirmar" flag in the dossier.
      const approvedSemantic=Boolean(semantic.ready&&semantic.digest?.selected.length);
      const freshSemantic=semanticInput&&semantic.digest?
        semanticDossierInput({plan:latest,requirements:updatedRequirements.data??[],
          facts:approvedSemantic?semantic.digest.selected:[],
          coverage:semantic.digest.coverage,
          reviewNote:approvedSemantic?semantic.digest.reviewNote:"",
          pendingReview:!approvedSemantic}):undefined;
      const freshDossier=buildTfDossier({plan:latest,
        requirements:updatedRequirements.data??[],
        semantic:freshSemantic});
      const freshCoverage=buildCoveragePlan({dossier:freshDossier,existing:scenarios});
      const freshTargetPlan=freshCoverage.targets.some(target=>!target.alreadyCoveredBy)?
        buildTargetPlan(latest,freshCoverage,freshDossier):null;
      const runPlan=freshTargetPlan??latest;
      const runUnit=freshTargetPlan?"alvo(s)":"parte(s)";
      // The checkpoint is only reusable when it matches the plan actually sent.
      const runPrior=prior?.signature===runPlan.signature?prior:null;
      const runResume=Boolean(runPrior&&
        Object.keys(runPrior.complete).length<runPlan.parts.length);
      if(!runResume){scenarioCheckpoint.current=null;setRaw("");setContent("");
        setTruncated(false);}
      const response=await generateCasesBySource(runPlan,{
        // A completed checkpoint must never be reused by "Gerar novamente":
        // otherwise every part is considered done and no new AI call happens.
        checkpoint:runResume?runPrior:null,dossier:freshDossier,
        existing:scenarios.map(sc=>({
          source_index:sc.id,titulo:sc.titulo,passos:sc.passos,
          esperado:sc.esperado,observacoes:sc.observacoes,selected:false
        })),signal:abort.signal,
        onWait:setGeneratorWait,
        onCheckpoint:cp=>{scenarioCheckpoint.current=cp;},
        onProgress:setSourceProgress,
        onPreview:text=>{setActivityPhase("receiving");setSourcePreview(text);}
      });
      if(freshTargetPlan&&response.allDone&&response.cases.length===0)
        throw Error("A geração terminou sem produzir casos para os alvos pendentes. Nenhum grupo será considerado coberto; revise as falhas exibidas e retome a geração.");
      setActivityPhase("organizing");
      const nextCases=runResume?
        onlyNewResumedCases(response.cases,scenarios,previousCases):
        onlyNewScenarioCandidates(response.cases,scenarios);
      if(!runResume)setGenerationId(crypto.randomUUID());
      // Never replace an edited draft with a partial generation.
      // Only a fully successful fresh run may replace the previous candidate list.
      const replaceAll=response.allDone&&!runResume;
      setCases(old=>replaceAll?editableCopy(nextCases,freshDossier):
        [...old,...editableCopy(nextCases,freshDossier)]);
      setGeneratedCount(replaceAll?response.cases.length:
        previousCases.length+nextCases.length);
      setContent(old=>replaceAll?response.text:
        [old,response.text].filter(Boolean).join("\n\n---\n\n"));
      setRaw(response.text);
      setTruncated(!response.allDone);
      setDirtyOutput(!replaceAll&&dirtyOutput);
      // Fase 1/2 RAG — the revision/focused context must carry the factual
      // dossier, the planned targets and the approved requirement texts.
      // Every cut is announced instead of silently truncating the context.
      const coverageDigest=freshTargetPlan?
        freshTargetPlan.parts.map(part=>part.text).join("\n"):"";
      const rawTaskContext=[latest.overview,coverageDigest?
        "ALVOS DE COBERTURA DESTA GERAÇÃO:\n"+coverageDigest:"",
        renderDossier(freshDossier,26000)].filter(Boolean).join("\n\n");
      const taskContext=rawTaskContext.length>30000?
        rawTaskContext.slice(0,29950)+"\n\n[contexto truncado em 30.000 caracteres]":
        rawTaskContext;
      const rawRequirements=(freshDossier.requirements??[])
        .filter(req=>!req.estado||req.estado==="aprovado")
        .map(req=>"["+(req.codigo||req.id)+"] "+req.titulo+"\n"+
          req.descricao+"\nCritério de aceite: "+req.criterios_aceite)
        .join("\n\n");
      const requirementsContext=rawRequirements.length>20000?
        rawRequirements.slice(0,19950)+"\n\n[requisitos truncados em 20.000 caracteres]":
        rawRequirements;
      lastGenerationInput.current={task:taskContext,requirements:requirementsContext};
      setShowSetup(!response.allDone);
      setMessage(response.allDone?
        response.cases.length+" cenário(s) distinto(s) preparados após verificar "+
          response.complete+" "+runUnit+". Revise os títulos, passos e resultados antes de salvar.":
        response.complete+" de "+runPlan.parts.length+" "+runUnit+" processado(s), "+
          response.failed+" com falha. Os cenários encontrados foram preservados. "+
          "Retome apenas o que ficou pendente.");
      if(response.failed>0)setError(response.failed+" "+runUnit+" não concluído(s); "+
        "abra a lista para ver os erros e retome quando possível.");
    }catch(cause){
      setRaw(previousRaw);setTruncated(Boolean(scenarioCheckpoint.current));
      setShowSetup(true);
      setError(abort.signal.aborted?"Geração interrompida. Partes concluídas preservadas.":
        messageOf(cause));
    }finally{
      controller.current=null;setGenerating(false);setGeneratorWait(null);
      onBusyChange?.(false);
    }
  }

  async function generateLegacyContent() {
    if (!canSend || !context) return;
    // Check whether a checkpoint has precisely the same approved source.
    const sentTask=needsCompactReview&&semantic.enabled&&semantic.ready&&semantic.digest
      ?semantic.digest.task:context.prepared.task.text;
    const sentRequirements=needsCompactReview&&semantic.enabled&&semantic.ready&&semantic.digest
      ?semantic.digest.requirements:context.prepared.requirements?.text??"";
    const existing=matchesGeneratorCheckpoint(batchCheckpoint.current,mode,
      sentTask,sentRequirements)?batchCheckpoint.current:null;
    const resume=Boolean(existing&&unfinishedGeneratorStages(existing)>0);
    // Retry only the exhausted stage; completed stages remain immutable.
    // Previously recovered cases stay in the review list.
    const usableCheckpoint=resume&&existing&&mode==="teste"?
      restartInterruptedGeneratorStage(existing):existing;
    // Continuing an interrupted generation must not discard manual edits.
    if(!resume&&dirtyOutput&&(content.trim()||cases.length)&&
      !window.confirm("Substituir a versão editada? As alterações manuais serão perdidas se a nova geração for concluída."))
      return;
    const nextId = crypto.randomUUID();
    const previousRaw = raw;
    const previousTruncated=truncated;
    onBusyChange?.(true);
    setGenerating(true); setError(""); setMessage("");setGeneratorWait(null);
    setRaw(""); setTruncated(false); setCompleted(false);
    setActivityPhase("connecting");
    const abort = new AbortController();
    controller.current = abort;
    try {
      // Same authorized source is reused in every stage; each attempt
      // still reserves its own 15/min quota slot on the server.
      if(!resume){batchCheckpoint.current=null;setInterruptedPreview("");}
      const response = await generateBatchedWithNvidia(
        mode,sentTask,sentRequirements,{
        checkpoint:usableCheckpoint,signal:abort.signal,onWait:setGeneratorWait,
        onCheckpoint:cp=>{batchCheckpoint.current=cp;},
        onPreview:preview=>{setActivityPhase("receiving");setRaw(preview);},
        onProgress:progress=>{setBatchProgress(progress);
          setActivityPhase(progress.continuation?"receiving":"connecting");}
      });
      setActivityPhase("organizing");
      lastGenerationInput.current={task:sentTask,requirements:sentRequirements};
      if(!resume)setGenerationId(nextId);
      batchCheckpoint.current=null;setBatchProgress(null);
      setTruncated(response.truncated);
      setDirtyOutput(false);
      let newCases = 0;
      let discardedCases = 0;
      if (mode === "post") {
        const formatted = formatGeneratedPost(response.text, {
          taskText: sentTask
        });
        setCanonicalPost(formatted);
        setContent(renderPostFormat(formatted,postFormat));
      } else {
        const candidates = parseGeneratedCases(response.text);
        discardedCases = candidates.filter(item=>!hasCompleteGeneratedCase(item)).length;

        const fresh = resume
          ? onlyNewResumedCases(candidates,scenarios,cases)
          : onlyNewScenarioCandidates(candidates,scenarios);
        newCases = fresh.length;
        setGeneratedCount(previous=>resume?previous+candidates.length:candidates.length);
        setCases(previous=>resume?[...previous,...editableCopy(fresh,dossier)]:editableCopy(fresh,dossier));
        setContent(previous=>resume?[previous,response.text].filter(Boolean).join("\n\n---\n\n"):response.text);
      }
      setShowSetup(false);
      setMessage((response.truncated
        ? "Resposta interrompida pelo limite do modelo. Revise antes de usar."
        : mode === "teste"
          ? newCases ? "Casos novos preparados. Revise a seleção antes de adicionar."
            : "Nenhum caso novo encontrado nesta geração."
          : "Post gerado e formatado. Revise os campos antes de salvar.")+
        (mode==="teste"&&discardedCases>0
          ? " "+discardedCases+" caso(s) sem passos ou resultado esperado foram descartados automaticamente."
          : ""));
    } catch (cause) {
      setRaw(previousRaw);setTruncated(previousTruncated);
      setShowSetup(true);
      const cp=batchCheckpoint.current;
      const pending=cp?unfinishedGeneratorStages(cp):0;
      const salvage=mode==="teste"&&cp&&
        matchesGeneratorCheckpoint(cp,mode,sentTask,sentRequirements)?
        recoverCompletedCases(cp):[];
      const unique=onlyNewScenarioCandidates(salvage,[...scenarios,...cases]);
      if(cp&&mode==="teste"){
        setInterruptedPreview([...cp.sections,cp.partial].filter(Boolean).join("\n\n"));
      }
      if(unique.length){
        setCases(previous=>[...previous,...editableCopy(
          onlyNewScenarioCandidates(salvage,[...scenarios,...previous]),dossier)
          .map(item=>({...item,selected:false}))]);
        setGeneratedCount(previous=>previous+unique.length);
        setTruncated(true);
        setGenerationId(nextId);
        lastGenerationInput.current={task:sentTask,requirements:sentRequirements};
        setMessage(unique.length+" caso(s) completos recuperados. Revise e selecione manualmente os que deseja anexar.");
      }
      const retryInfo=pending?" Retome "+pending+" etapa(s) pendente(s). "+
        "Se o limite de continuidades foi atingido, somente a etapa atual será reiniciada; as concluídas serão preservadas.":"";
      setError(abort.signal.aborted
        ? "Geração cancelada. A versão anterior foi preservada."+retryInfo
        : messageOf(cause)+" A versão anterior foi preservada."+retryInfo);
    } finally {
      setGenerating(false); controller.current = null;setGeneratorWait(null);
      setBatchProgress(null);
      onBusyChange?.(false);
    }
  }

  async function generate(){
    if(mode==="teste")await generateAllSourceCases();
    else await generateLegacyContent();
  }

  async function generateFocusedCases(ids:string[]){
    if(mode!=="teste"||!context||!formOwn||generating||busySave||auditBusy||
       revisionBusy)throw Error("Finalizar a operação atual antes de gerar novos casos.");
    const source=lastGenerationInput.current?.task??context.prepared.task.text;
    const prepared=prepareFocusedCoverageTask(
      requirements.data??[],ids,task.id,source);
    if(!window.confirm("Gerar sugestões somente para "+prepared.codes.join(", ")+
       "? A execução, a cobertura e o salvamento continuarão pendentes de sua revisão."))
      return;
    const abort=new AbortController();
    controller.current=abort;
    setGenerating(true);setActivityPhase("connecting");
    setError("");setMessage("");setCompleted(false);setGeneratorWait(null);
    const previousRaw=raw;
    const existing=matchesGeneratorCheckpoint(focusedCheckpoint.current,"teste",
      prepared.task,prepared.requirements)?focusedCheckpoint.current:null;
    const usableFocusedCheckpoint=existing?restartInterruptedGeneratorStage(existing):null;
    onBusyChange?.(true);
    try{
      await recordCoveragePreparation(task.id,userId,context.taskContext.text,
        prepared.codes);
      const response=await generateBatchedWithNvidia("teste",
        prepared.task,prepared.requirements,{
        checkpoint:usableFocusedCheckpoint,signal:abort.signal,onWait:setGeneratorWait,
        onCheckpoint:cp=>{focusedCheckpoint.current=cp;},
        onProgress:progress=>{setBatchProgress(progress);
          setActivityPhase(progress.continuation?"receiving":"connecting");},
        onPreview:preview=>{setActivityPhase("receiving");
          setRaw([previousRaw,preview].filter(Boolean).join("\n\n---\n\n"));}
      });
      focusedCheckpoint.current=null;
      if(abort.signal.aborted)throw Error("Geração incremental cancelada.");
      setActivityPhase("organizing");
      const candidates=parseGeneratedCases(response.text);
      const discarded=candidates.filter(item=>!hasCompleteGeneratedCase(item)).length;
      const fresh=onlyNewScenarioCandidates(candidates,[...scenarios,...cases]);
      if(fresh.length){
        setCases(prev=>[...prev,...editableCopy(fresh,dossier)]);
        setContent(prev=>[prev,response.text].filter(Boolean).join("\n\n---\n\n"));
        setGeneratedCount(prev=>prev+candidates.length);
        setDirtyOutput(true);
      }
      setTruncated(response.truncated);
      setMessage((response.truncated?
        "Parte da geração foi interrompida. Verifique os cenários antes de usar.":
        fresh.length?
          fresh.length+" caso(s) candidato(s) adicionados à revisão, sem alterar os anteriores. Vincule-os aos requisitos depois de salvar.":
          "A IA não retornou casos novos distintos para esta seleção.")+
        (discarded?" "+discarded+" caso(s) incompleto(s) descartado(s) automaticamente.":""));
    }catch(reason){
      setRaw(previousRaw);
      const cp=focusedCheckpoint.current;
      const pending=cp?unfinishedGeneratorStages(cp):0;
      const salvage=cp&&matchesGeneratorCheckpoint(cp,"teste",prepared.task,
        prepared.requirements)?recoverCompletedCases(cp):[];
      const fresh=onlyNewScenarioCandidates(salvage,[...scenarios,...cases]);
      if(cp)setInterruptedPreview([...cp.sections,cp.partial].filter(Boolean).join("\n\n"));
      if(fresh.length){
        setCases(previous=>[...previous,...editableCopy(
          onlyNewScenarioCandidates(salvage,[...scenarios,...previous]),dossier)
          .map(item=>({...item,selected:false}))]);
        setGeneratedCount(previous=>previous+fresh.length);
        setTruncated(true);
        setMessage(fresh.length+" caso(s) completos recuperados para revisão manual, sem seleção automática.");
      }
      const error=abort.signal.aborted?"Operação cancelada. Os casos anteriores foram preservados.":
        messageOf(reason)+" Nenhum caso existente foi modificado.";
      setError(error+(pending?" "+pending+
        " grupo(s) pendentes podem ser retomados; somente a etapa interrompida será reiniciada se necessário.":""));
      throw Error(error);
    }finally{
      setGenerating(false);controller.current=null;setGeneratorWait(null);
      setBatchProgress(null);onBusyChange?.(false);
    }
  }

  async function savePost() {
    if (mode !== "post" || !content.trim() || !context || !formOwn) return;
    if (postIssues.length) {
      setError("Revise o formato obrigatório: " + postIssues.join(", ")); return;
    }
    onBusyChange?.(true);
    setBusySave(true); setError(""); setMessage("");
    try {
      const title = (postFormat === "bbcode"
        ? content.match(/^\[size=\d+\]\[b\](.+)\[\/b\]\[\/size\]/m)?.[1]
        : content.match(/^#\s+(.+)$/m)?.[1])?.trim().slice(0,240) || "Post da TF";
      const saved = await saveTfDocument(supabase, {
        taskId: task.id, type: "post", title, content,
        source: dirtyOutput ? "manual" : "gerado"
      });
      await client.invalidateQueries({ queryKey: ["documents", userId, task.id] });
      const warnings: string[] = [];
      try {
        const { error: historyError } = await supabase.from("qa_generator_posts").insert({
          user_id: userId, ts: Date.now(), titulo: title,
          tarefa: lastGenerationInput.current?.task??context.prepared.task.text,
          requisito: lastGenerationInput.current?.requirements??context.prepared.requirements?.text??"", md: content
        });
        if (historyError) throw historyError;
      } catch (reason) { warnings.push("Histórico do gerador: " + messageOf(reason)); }
      if (context.approved.snapshots.length) {
        try {
          await recordRequirementUsage(supabase, {
            taskId: task.id, uid: userId, type: "post",
            artifactRef: saved.id, snapshots: context.approved.snapshots
          });
        } catch (reason) { warnings.push("Rastreabilidade: " + messageOf(reason)); }
      }
      setCompleted(true);
      setMessage("Post salvo em Documentos · versão " + saved.versao +
        (warnings.length ? ". Atenção: " + warnings.join(" | ") : "."));
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusySave(false); onBusyChange?.(false); }
  }

  async function attachCases() {
    if (mode !== "teste" || !chosen.length || invalidSelection || !context || !formOwn) return;
    onBusyChange?.(true);
    setBusySave(true); setError(""); setMessage("");
    try {
      // The RPC is atomic, checks RLS, prevents duplicates and never marks tests approved.
      const saved = await attachReviewedCases(supabase, {
        taskId: task.id, generationId, items: chosen
      });
      const warnings: string[] = [];
      await client.invalidateQueries({ queryKey: ["scenarios", userId, task.id] });
      try {
        const { error: historyError } = await supabase.from("qa_generator_tests").upsert({
          id: generationId, user_id: userId, ts: Date.now(),
          titulo: task.titulo,
          tarefa: lastGenerationInput.current?.task??context.prepared.task.text,
          requisito: lastGenerationInput.current?.requirements??context.prepared.requirements?.text??"",
          md: revisionHistory.some(item=>item.target.startsWith("Caso "))?
            chosen.map(caseAsMarkdown).join("\n\n---\n\n"):content,
          exec: {}
        }, { onConflict: "id" });
        if (historyError) throw historyError;
      } catch (reason) { warnings.push("Histórico do gerador: " + messageOf(reason)); }
      if (context.approved.snapshots.length) {
        try {
          await recordRequirementUsage(supabase, {
            taskId: task.id, uid: userId, type: "teste", artifactRef: generationId,
            snapshots: context.approved.snapshots
          });
        } catch (reason) { warnings.push("Rastreabilidade: " + messageOf(reason)); }
      }
      const inserted=Number(saved?.inserted)||0;
      const skipped=Number(saved?.skipped)||0;
      setCompleted(inserted>0);
      setMessage(attachResultMessage(inserted,skipped,warnings));
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusySave(false); onBusyChange?.(false); }
  }

  const postMode=mode==="post";
  const hasOutput=Boolean(raw || content || cases.length ||
    (mode==="teste"&&(interruptedPreview||sourceProgress?.complete)));
  const hasRecoverableCases=mode==="teste"&&(
   Boolean(activePlan&&scenarioCheckpoint.current&&
     scenarioCheckpoint.current.signature===activePlan.signature&&
     sourceProgress&&sourceProgress.complete<sourceProgress.total)||
   Boolean(interruptedPreview&&batchCheckpoint.current&&
     unfinishedGeneratorStages(batchCheckpoint.current)>0));
  const stage: JourneyStage = generating ? "generate" :
    !showSetup && completed ? "complete" :
    hasOutput && (!showSetup||hasRecoverableCases) ? "review" : "configure";
  const showConfiguration = !generating && (!hasOutput || showSetup);
  return <section className={postMode ? "qa-post-composer panel mt-5" :
    "qa-case-composer panel mt-5"}
    aria-labelledby="generator-title">
    <div className="qa-ai-generator-intro">
      <div className="qa-generator-intro-icon" aria-hidden="true">
        {postMode?<PenLine size={20}/>:<WandSparkles size={20}/>}
      </div>
      <div>
        <p className="qa-generator-eyebrow">{postMode?"PUBLICAÇÃO DA TF":"GERAÇÃO ASSISTIDA"}</p>
        <h2 id="generator-title">
          {postMode ? "Gerar post técnico" : "Gerar casos de teste"}
        </h2>
        <p>{postMode?
          "Gere um texto estruturado a partir da tarefa. Confira, ajuste e salve somente quando estiver pronto.":
          "Escolha um modelo, revise os dados e confirme quais casos deseja adicionar."}</p>
      </div>
    </div>
    <GeneratorSteps stage={stage} postMode={postMode}/>
    {showSetup && hasOutput && !generating && <div className="qa-ai-prior-result">
      <span><CheckCircle2 size={16} aria-hidden="true"/>
        O rascunho anterior foi preservado.</span>
      <button type="button" onClick={()=>setShowSetup(false)}>
        Voltar ao resultado anterior
      </button>
    </div>}
    {completed && <div className="qa-generator-complete" role="status">
      <CheckCircle2 size={20} aria-hidden="true"/>
      <div>
        <strong>{postMode ? "Post salvo na TF" : "Casos adicionados à TF"}</strong>
        <p>{postMode ? "O documento está disponível na área de relatórios." :
          "Os casos foram registrados como não executados. Você pode iniciar os testes na aba Cenários."}</p>
      </div>
    </div>}
    {!generating && hasOutput && !showSetup && <div className="qa-generator-setup-toggle">
      <span><CheckCircle2 size={16} aria-hidden="true"/>
        Conteúdo gerado. Revise antes de confirmar.</span>
      <button type="button" onClick={()=>setShowSetup(true)}>
        Alterar modelo ou gerar novamente
      </button>
    </div>}
    {!formOwn && <p className="notice error mt-4" role="alert">
      Gere conteúdo somente a partir de TFs pertencentes à sua conta. A consulta administrativa de outras contas é somente leitura neste fluxo.
    </p>}
    {(support.isLoading || requirements.isLoading || caseSources.isLoading || caseDocuments.isLoading || caseEvidenceFiles.isLoading) && !postMode &&
      <p role="status" className="mt-4">Carregando o contexto da TF…</p>}
    {(support.isError || requirements.isError || caseSources.isError || caseDocuments.isError || caseEvidenceFiles.isError || generationError || scenarioPlan.error) &&
      <p className="notice error mt-4" role="alert">
        {messageOf(support.error||requirements.error||caseSources.error||caseDocuments.error||caseEvidenceFiles.error)!==
         "Falha ao executar a operação."?
         messageOf(support.error||requirements.error||caseSources.error||caseDocuments.error||caseEvidenceFiles.error):
         scenarioPlan.error||generationError}
      </p>}
    {context&&formOwn&&<AuditTrailPanel key={task.id} taskId={task.id} userId={userId}
      taskText={context.taskContext.text}
      approved={requirements.data??[]} onChangedCodes={setChangedCodes}/>}
    <div className={(postMode ? "qa-post-workspace" : "qa-generator-workspace") +
      (generating ? " is-processing" : "") +
      (!showConfiguration && !generating ? " is-review-only" : "")}>
    {(showConfiguration||generating||support.isLoading||requirements.isLoading) &&
      <div className={postMode?"qa-post-configuration":"qa-generator-configuration"}>
    {postMode&&(support.isLoading||requirements.isLoading)&&
      <div className="qa-post-context-loading" role="status">
        <LoaderCircle size={19} className="qa-ai-spinner" aria-hidden="true"/>
        <div><strong>Preparando informações da TF</strong>
          <p>Carregando documentos, cenários e requisitos para a geração.</p></div>
      </div>}
    {context && showConfiguration && <div className="stack qa-generator-setup-body">
      <div className="qa-ai-setup">
        <label className="field">Modelo de geração
          <select value={preset} disabled={generating||busySave}
            onChange={event=>setPreset(event.target.value)}>
            {generatorPresets[mode].map(option=>
              <option key={option.id} value={option.id}>{option.label}</option>)}
          </select>
        </label>
        {postMode&&<label className="field">Tom do post
          <select value={postTone} disabled={generating||busySave}
            onChange={event=>setPostTone(event.target.value)}>
            {postTonePresets.map(option=>
              <option key={option.id} value={option.id}>{option.label}</option>)}
          </select>
        </label>}
        <details className="qa-ai-extra-options">
          <summary>Personalizar dados e instruções <span>Opcional</span></summary>
          <div className="qa-ai-options-content">
            <div className="generator-stats" aria-label="Fontes no contexto">
              <span>Cenários: <strong>{context.taskContext.sourceCounts.scenarios}</strong></span>
              <span>Documentos: <strong>{context.taskContext.sourceCounts.documents}</strong></span>
              <span>Evidências: <strong>{context.taskContext.sourceCounts.evidence}</strong></span>
              <span>Eventos: <strong>{context.taskContext.sourceCounts.events}</strong></span>
              <span>Requisitos: <strong>{selected.length}</strong></span>
              {!postMode&&activePlan&&<>
                <span>Anexos: <strong>{caseSources.data?.length??0}</strong></span>
                <span>{activePlan.parts.some(part=>part.targets?.length)?"Grupos de alvos":"Partes"}:
                  <strong> {activePlan.parts.length}</strong></span>
                {coverage&&<span>Alvos: <strong>{coverage.targets.length}</strong></span>}
                {coverage&&coverage.targets.some(target=>!target.alreadyCoveredBy)&&
                  <span>Pendentes: <strong>{coverage.targets.filter(target=>
                    !target.alreadyCoveredBy).length}</strong></span>}
              </>}
            </div>
            {requirements.data && requirements.data.length > 0 && <fieldset className="extracted-cases">
              <legend className="font-semibold">Requisitos aprovados para incluir</legend>
              {requirements.data.map(item=><label className="extracted-case" key={item.id}>
                <input type="checkbox" checked={selected.includes(item.id)}
                  disabled={generating||busySave}
                  onChange={event=>setSelected(prev=>event.target.checked
                    ? [...prev,item.id] : prev.filter(id=>id!==item.id))}/>
                <span><strong>{item.codigo} · {item.titulo}</strong>
                  <small>{item.descricao.slice(0,180)}</small></span>
              </label>)}
            </fieldset>}
            <label className="field">Instruções adicionais (opcional)
              <textarea rows={3} value={extra} maxLength={18000}
                disabled={generating||busySave}
                onChange={event=>setExtra(event.target.value)}
                placeholder="Ex.: cobrir o cenário de estorno ou destacar o antes/depois"/>
            </label>
          </div>
        </details>
      </div>
      {postMode && <fieldset className="qa-post-format">
        <legend>Formato do post</legend>
        <div className="qa-post-format-choices">
          <label><input type="radio" name="post-output-format"
            value="markdown" checked={postFormat==="markdown"}
            disabled={generating||busySave}
            onChange={()=>choosePostFormat("markdown")}/>
            <span><strong>Markdown</strong><small>Para editores com # e **negrito**</small></span>
          </label>
          <label><input type="radio" name="post-output-format"
            value="bbcode" checked={postFormat==="bbcode"}
            disabled={generating||busySave}
            onChange={()=>choosePostFormat("bbcode")}/>
            <span><strong>BBCode</strong><small>Para fóruns com [b] e [size]</small></span>
          </label>
        </div>
        <p>O formato selecionado será usado na prévia, ao copiar e ao salvar.
          Imagens permanecem como marcadores para você substituir.</p>
      </fieldset>}
      {showSemanticPanel&&<SemanticPreparationPanel semantic={semantic} authorized={consent}
        mode={mode}
        onConflictDecision={saveConflictDecision}
        disabled={generating||busySave||auditBusy}
        onGenerate={()=>void generate()} canGenerate={canSend}>
        <label className="qa-ai-consent-compact">
          <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
          <span>Autorizo enviar os textos exibidos à NVIDIA.</span>
        </label>
      </SemanticPreparationPanel>}
      {postMode&&!semantic.enabled&&<ContextPreparationPanel
        items={[
          {label:"TF",result:context.prepared.task,original:context.taskContext.text},
          ...(context.prepared.requirements?[{label:"Requisitos e complemento",
            result:context.prepared.requirements,original:context.approved.text}]:[])
        ]}
        acknowledged={compactApproved} onAcknowledge={setCompactApproved}
        disabled={generating||busySave}/>}
      {postMode&&missingSources.length > 0 && <div className="notice error">
        <strong>Fontes indisponíveis:</strong>
        <p className="mt-2">{missingSources.join(" · ")}</p>
        <label className="flex items-start gap-2 mt-3">
          <input type="checkbox" checked={partialConsent} onChange={(e) => setPartialConsent(e.target.checked)} />
          Estou ciente de que este contexto está incompleto e desejo continuar.
        </label>
      </div>}
      {!postMode&&activePlan&&<CaseSourceStatus
        plan={activePlan} progress={sourceProgress}
        checkpoint={scenarioCheckpoint.current} processing={generating}/>}
      {!postMode&&scenarioPlan.plan&&scenarioPlan.plan.warnings.length>0&&
        <label className="qa-ai-consent-compact">
          <input type="checkbox" checked={partialConsent}
            disabled={generating} onChange={event=>setPartialConsent(event.target.checked)}/>
          <span>Revisei os avisos dos anexos e aceito gerar com essas limitações explícitas.</span>
        </label>}
      {postMode&&<details className="generator-context">
        <summary>Ver dados enviados à IA</summary>
        <label className="field mt-3">Contexto da TF enviado<textarea readOnly rows={9} value={semantic.enabled&&semantic.ready&&semantic.digest?
          semantic.digest.task:context.prepared.task.text} /></label>
        <label className="field mt-3">Requisitos e complemento enviados<textarea readOnly rows={5} value={semantic.enabled&&semantic.ready&&semantic.digest?
          semantic.digest.requirements:context.prepared.requirements?.text??""} /></label>
      </details>}
      <div className="qa-ai-submit-row">
        {!semanticPanelHasConsent&&<label className="qa-ai-consent-compact">
          <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
          <span>Autorizo enviar os textos exibidos à NVIDIA.</span>
        </label>}
        <div className="qa-ai-submit-actions">
          <Button isDisabled={!canSend} onPress={() => void generate()}>
            {generating?<LoaderCircle size={17} className="qa-ai-spinner" aria-hidden="true"/>:
              raw||content||cases.length?<RotateCcw size={16}/>:<WandSparkles size={16}/>}
            {generating ? "Gerando…" :
              coverageComplete ? "Cobertura já completa" :
              mode==="teste"&&activePlan&&scenarioCheckpoint.current&&
                scenarioCheckpoint.current.signature===activePlan.signature&&
                sourceProgress&&sourceProgress.complete<sourceProgress.total?
                  "Retomar "+(sourceProgress.total-sourceProgress.complete)+" "+activeUnit:
              batchCheckpoint.current&&unfinishedGeneratorStages(batchCheckpoint.current)>0
               ? "Retomar "+unfinishedGeneratorStages(batchCheckpoint.current)+" etapa(s)"
               : raw||content||cases.length?"Gerar novamente":
                 mode==="post"?"Gerar post":"Gerar cenários por partes"}
          </Button>
          {generating && <Button variant="secondary" onPress={() => controller.current?.abort()}>
            Cancelar geração
          </Button>}
        </div>
      </div>
      {coverageComplete&&<p className="qa-ai-coverage-complete">
        Todos os alvos planejados já têm caso salvo; a geração em lote fica
        bloqueada para não criar duplicatas. Use a revisão de cobertura para
        gerar uma lacuna específica ou ajuste os requisitos para ampliar o plano.
      </p>}
      <p className="qa-ai-privacy-note">
        <ShieldCheck size={15} aria-hidden="true"/>
        Revise os dados antes do envio: a ocultação automática de informações sensíveis pode falhar.
      </p>
    </div>}
    {generating&&<AiQuotaWait state={generatorWait} onCancel={()=>controller.current?.abort()}/>}
    {generating&&postMode&&batchProgress&&
      <div className="qa-generation-batch-status" role="status" aria-live="polite">
        <strong>{mode==="post"?"Post por seções":"Roteiro por grupos"} ·
          {" "+(batchProgress.index+1)+" de "+batchProgress.total}</strong>
        <span>{batchProgress.continuation
          ?"Continuando trecho interrompido ("+batchProgress.continuation+" de 2)":
            "Etapa "+batchProgress.stage+" em processamento"}</span>
        <progress value={batchProgress.completed} max={batchProgress.total}
          aria-label="Seções concluídas"/>
        <small>{batchProgress.completed} seção(ões) concluída(s). Os trechos anteriores não são reenviados.</small>
      </div>}
     {generating && postMode && <GeneratorActivity
      phase={generatorWait?"cooldown":activityPhase} raw={raw} postMode={postMode}
      onCancel={()=>controller.current?.abort()}
    />}
    {generating&&!postMode&&activePlan&&<>
      <CaseSourceStatus plan={activePlan} progress={sourceProgress}
        checkpoint={scenarioCheckpoint.current} processing/>
      <section className="qa-case-live-output" aria-label="Resposta recebida da NVIDIA">
        <div className="qa-case-live-output-status" role="status" aria-live="polite">
          <LoaderCircle size={15} className="qa-ai-spinner" aria-hidden="true"/>
          <span>{sourcePreview.trim()?"Resposta parcial recebida. A análise continua em andamento.":"Conectando à NVIDIA para analisar os trechos…"}</span>
        </div>
        {!!sourcePreview.trim()&&<details className="qa-case-live-output-details">
          <summary>Visualizar resposta parcial da IA</summary>
          <pre>{sourcePreview}</pre>
        </details>}
      </section>
      <Button variant="secondary" className="qa-generator-abort-button"
        onPress={()=>controller.current?.abort()}>
        Interromper e manter partes concluídas
      </Button>
    </>}
    </div>}
    {!generating && hasOutput && (!showSetup||hasRecoverableCases) && <section className="qa-generator-result" aria-label="Resultado da IA">
      <div className="qa-generator-result-heading">
        <div><p className="eyebrow">REVISÃO</p>
          <h3>{postMode?"Rascunho do post":"Conteúdo produzido"}</h3>
          <p>{postMode?"Revise o texto antes de registrar uma nova versão na TF.":
            "Confira os casos sugeridos antes de adicioná-los."}</p></div>
        {postMode&&content&&<span className="qa-generator-result-size">
          {content.length.toLocaleString("pt-BR")} caracteres
        </span>}
      </div>
      {truncated && <p className="notice error mt-3">Resposta parcial: verifique os itens incompletos antes de usar.</p>}
      {mode==="teste"&&activePlan&&sourceProgress&&
        <details className="qa-case-review-sources">
          <summary>{activeUnit==="alvo(s)"?"Alvos":"Partes"} analisados ({sourceProgress.complete}/{sourceProgress.total})</summary>
          <CaseSourceStatus plan={activePlan} progress={sourceProgress}
            checkpoint={scenarioCheckpoint.current}/>
        </details>}
      {mode==="teste"&&interruptedPreview&&<details className="generator-context mt-3">
        <summary>Conferir texto da geração interrompida (não salvo automaticamente)</summary>
        <label className="field mt-3">Trecho recebido antes da interrupção
          <textarea readOnly rows={10} value={interruptedPreview} />
        </label>
      </details>}
      {mode === "post" ? <div className="qa-post-output stack mt-3">
        <label className="field">Post em {postFormat==="bbcode"?"BBCode":"Markdown"} (edite antes de salvar)
          <textarea rows={15} maxLength={80000} value={content} disabled={busySave||revisionBusy||auditBusy}
            onSelect={(event)=>setPostSelection(selectionFromText(
              event.currentTarget.value,event.currentTarget.selectionStart,
              event.currentTarget.selectionEnd))}
            onChange={(event) => { setContent(event.target.value);setPostSelection(null);
              setDirtyOutput(true); setCompleted(false); setMessage(""); }} />
        </label>
        <div className="qa-targeted-revision">
          <strong>Revisar somente um trecho com IA</strong>
          <p>Selecione no próprio texto um parágrafo ou uma seção do post.
            O restante será preservado, inclusive suas edições e o formato BBCode.</p>
          <small>{postSelection?postSelection.oldText.length+" caracteres selecionados":
            "Selecione de 12 a 9.000 caracteres para revisar."}</small>
          <label className="field">Orientação para esta revisão (opcional)
            <textarea rows={2} maxLength={1200} value={revisionInstructions}
              onChange={e=>setRevisionInstructions(e.target.value)}
              disabled={revisionBusy||busySave}
              placeholder="Ex.: esclarecer as permissões sem inventar novos comportamentos."/>
          </label>
          <label className="qa-revision-consent">
            <input type="checkbox" checked={revisionConsent} disabled={revisionBusy||busySave}
              onChange={e=>setRevisionConsent(e.target.checked)}/>
            Autorizo enviar o contexto da geração e o trecho selecionado à NVIDIA.
          </label>
          <button type="button" disabled={!postSelection||!revisionConsent||revisionBusy||busySave||
            generating||!!revisionProposal} onClick={()=>void requestRevision("post_excerpt")}>
            {revisionBusy?"Revisando trecho…":"Sugerir revisão do trecho"}
          </button>
        </div>
        {postIssues.length > 0 && <p className="notice error" role="alert">
          Estrutura a revisar: {postIssues.join(", ")}.
        </p>}
        {!postIssues.length&&content&&<p className="qa-post-valid">
          <CheckCircle2 size={16} aria-hidden="true"/>
          Estrutura pronta para revisão final.
        </p>}
        {postLanguage&&content&&<section className="qa-language-check"
          aria-label="Revisão de linguagem do post">
          <div className="qa-language-check-head">
            <strong>Linguagem humanizada</strong>
            <span className={postLanguage.ok?"":"is-warning"}>
              {postLanguage.ok?"Dentro do limite":postLanguage.issues.length+" aviso(s)"}
            </span>
          </div>
          <p>{languageSummary(postLanguage)}</p>
          {postLanguage.issues.length>0&&<details>
            <summary>Ver avisos acionáveis</summary>
            <LanguageIssueList result={postLanguage}/>
          </details>}
        </section>}
        <div className="qa-post-output-actions">
          <Button type="button" variant="secondary" onPress={() => void navigator.clipboard.writeText(content || raw)}
            isDisabled={!content}><Clipboard size={16} /> Copiar</Button>
          <Button onPress={() => void savePost()} isDisabled={!content || !!postIssues.length || busySave || generating || revisionBusy || completed}>
            {busySave?<LoaderCircle className="qa-ai-spinner" size={16} aria-hidden="true"/>:
              <FileCheck2 size={16}/>}
            {busySave?"Salvando post…":completed?"Post salvo":"Salvar post na TF"}
          </Button>
        </div>
      </div> : <div className="qa-ai-review mt-4" aria-label="Revisão dos casos gerados">
        {coverage&&coverage.targets.length>0&&<CoveragePlanPanel
          coverage={coverage} cases={cases}/>}
        {context&&formOwn&&<CoverageReviewPanel
          taskId={task.id} userId={userId} approved={requirements.data??[]}
          cases={scenarios} changedCodes={changedCodes}
          taskText={lastGenerationInput.current?.task??context.prepared.task.text}
          busy={generating||busySave||revisionBusy||auditBusy}
          onGenerate={generateFocusedCases}/>} 
        {available.length > 0 ? <>
          <div className="qa-ai-review-heading">
            <div>
              <p className="eyebrow">REVISÃO DOS CASOS</p>
              <h3>Casos novos para esta TF</h3>
              <p>Selecione os que deseja adicionar. Você pode ajustar cada caso antes de salvar.</p>
            </div>
            <div className="qa-ai-review-bulk" role="group" aria-label="Seleção de casos">
              <button type="button" disabled={generating || busySave || allSelected}
                onClick={() => selectAllVisible(true)}>Selecionar todos</button>
              <button type="button" disabled={generating || busySave || chosen.length===0}
                onClick={() => selectAllVisible(false)}>Limpar seleção</button>
            </div>
          </div>
          <div className="qa-targeted-revision">
            <strong>Revisar somente um caso com IA</strong>
            <p>Cada caso pode ser regenerado individualmente, sem alterar os demais.
              A proposta só é aplicada após comparação e confirmação.</p>
            <label className="field">Orientação para esta revisão (opcional)
              <textarea rows={2} maxLength={1200} value={revisionInstructions}
                onChange={e=>setRevisionInstructions(e.target.value)}
                disabled={revisionBusy||busySave}/>
            </label>
            <label className="qa-revision-consent">
              <input type="checkbox" checked={revisionConsent} disabled={revisionBusy||busySave}
                onChange={e=>setRevisionConsent(e.target.checked)}/>
              Autorizo enviar à NVIDIA o contexto da geração e o caso escolhido.
            </label>
          </div>
          <div className="qa-ai-review-list" aria-label="Casos disponíveis">
            {available.map((item,index) => <article
              key={String(item.source_index)+"-"+item.caseIndex}
              className={"generator-case qa-ai-case-review"+(item.selected?" is-selected":"")}>
              <div className="qa-ai-case-header">
                <label className="qa-ai-case-selector">
                  <input type="checkbox" checked={item.selected}
                    aria-label={"Selecionar "+item.titulo}
                    disabled={generating || busySave}
                    onChange={event=>replaceCase(item.caseIndex,{selected:event.target.checked})}/>
                  <span>
                    <small>Caso {index+1}</small>
                    <strong>{item.titulo || "Caso sem título"}</strong>
                  </span>
                </label>
              </div>
              {(chipsFor(item).length>0||Boolean(item.grounding?.length))&&
                <div className="qa-case-evidence">
                  {chipsFor(item).length>0&&<ul className="qa-evidence-chips"
                    aria-label="Origem das evidências do caso">
                    {chipsFor(item).map(chip=><li key={chip}
                      className="qa-evidence-chip">{chip}</li>)}
                  </ul>}
                  {Boolean(item.grounding?.length)&&<p className="qa-grounding-issues"
                    role="status">
                    <strong>Sem lastro completo:</strong>{" "}
                    {item.grounding!.map(issue=>issue.detail).join(" ")}
                    {item.selected===false&&" Caso desmarcado até a correção."}
                  </p>}
                </div>}
              <CaseLanguageNotice item={item}/>
              <div className="qa-ai-case-actions">
                <button type="button" className="qa-revision-case-btn"
                  disabled={revisionBusy||busySave||auditBusy||generating||!revisionConsent||!!revisionProposal}
                  onClick={()=>void requestRevision("test_case",item.caseIndex)}>
                  {revisionBusy?"Revisando…":"Regerar apenas este caso"}
                </button>
                <button type="button" className="qa-revision-case-btn"
                  disabled={generating||busySave}
                  onClick={async()=>{
                    setMessage("");setError("");
                    try{
                      await navigator.clipboard.writeText(
                        formatGeneratedCaseForCopy(item,index+1));
                      setMessage("Caso copiado para a área de transferência.");
                    }catch{
                      setError("Não foi possível copiar o caso. Verifique a permissão de área de transferência do navegador.");
                    }
                  }}>
                  <Clipboard size={14} aria-hidden="true"/> Copiar caso estruturado
                </button>
              </div>
              <div className="qa-ai-case-preview">
                <p className="qa-ai-steps-preview"><b>Passos</b>
                  <span>{formatNumberedCaseSteps(item.passos).slice(0,360)}{item.passos.length>360?"…":""}</span>
                </p>
                <p><b>Esperado</b> {item.esperado.slice(0,230)}{item.esperado.length>230?"…":""}</p>
              </div>
              <details className="qa-ai-case-edit">
                <summary>Editar cenário</summary>
                <div className="stack mt-3">
                  <label className="field">Título<input value={item.titulo} maxLength={240}
                    onChange={e=>replaceCase(item.caseIndex,{titulo:e.target.value})}/></label>
                  <label className="field">Passos<textarea rows={3} value={item.passos} maxLength={20000}
                    onChange={e=>replaceCase(item.caseIndex,{passos:e.target.value})}
                    onBlur={e=>{
                      const formatted=formatNumberedCaseSteps(e.target.value);
                      if(formatted!==e.target.value)replaceCase(item.caseIndex,{passos:formatted});
                    }}/></label>
                  <label className="field">Resultado esperado<textarea rows={3} value={item.esperado} maxLength={20000}
                    onChange={e=>replaceCase(item.caseIndex,{esperado:e.target.value})}/></label>
                  <label className="field">Observações<textarea rows={2} value={item.observacoes} maxLength={20000}
                    onChange={e=>replaceCase(item.caseIndex,{observacoes:e.target.value})}/></label>
                </div>
              </details>
            </article>)}
          </div>
          <div className="qa-ai-review-footer">
            <div>
              <strong>{chosen.length} de {available.length} selecionados</strong>
              <small>Os casos serão cadastrados como não executados.</small>
              {hiddenDuplicates.length > 0 && <small>
                {hiddenDuplicates.length} repetido(s) ocultado(s) da seleção.
              </small>}
              {invalidSelection&&<p role="status">
                Revise título, passos e resultado esperado dos casos selecionados.</p>}
            </div>
            <Button isDisabled={!chosen.length || invalidSelection || busySave || generating || revisionBusy || completed}
              onPress={() => void attachCases()}>
              <Send size={16} /> {completed ? "Casos adicionados" : chosen.length === 0 ? "Selecione casos" : `Anexar ${chosen.length} ${chosen.length === 1 ? "caso" : "casos"} à TF`}
            </Button>
          </div>
        </> : !generating && (generatedCount > 0
          ? <div className="qa-ai-review-empty" role="status">
              <FileCheck2 size={22} aria-hidden="true"/>
              <strong>{hiddenDuplicates.length > 0
                ? "Todos os casos gerados já existem"
                : "Nenhum caso novo e completo para adicionar"}</strong>
              <p>{hiddenDuplicates.length > 0
                ? hiddenDuplicates.length+" caso(s) repetido(s) foram ocultados da seleção. Revise antes de decidir se algum deve ser mantido."
                : "Casos repetidos ou sem passos e resultado esperado foram excluídos automaticamente da seleção. Revise a resposta original ou tente outra geração."}</p>
              {hiddenDuplicates.length > 0 && <button type="button"
                onClick={()=>setDuplicatesOpen(true)}>Revisar repetidos</button>}
            </div>
          : <div className="qa-ai-review-empty" role="status">
              <strong>Nenhum caso de teste identificável</strong>
              <p>A resposta não trouxe casos no formato esperado. Tente gerar novamente.</p>
            </div>)}
        {hiddenDuplicates.length > 0 && <section className="qa-ai-duplicates"
          aria-label="Casos repetidos ocultados">
          <details open={duplicatesOpen}
            onToggle={event=>setDuplicatesOpen(event.currentTarget.open)}>
            <summary>
              <strong>{hiddenDuplicates.length} {hiddenDuplicates.length === 1
                ? "caso repetido ocultado" : "casos repetidos ocultados"}</strong>
              <span> Nada foi excluído da resposta original.</span>
            </summary>
            <ul>
              {hiddenDuplicates.map(item => <li key={String(item.source_index)+"-"+item.caseIndex}>
                <div>
                  <strong>{item.titulo || "Caso sem título"}</strong>
                  <p>{item.duplicateOf?.stored ? "Já existe na TF" : "Repetido na própria resposta"}
                    {item.duplicateOf?.titulo
                      ? " — mesmo cenário de “"+item.duplicateOf.titulo+"”." : "."}</p>
                  <p className="qa-ai-steps-preview"><b>Passos</b>
                    <span>{formatNumberedCaseSteps(item.passos).slice(0,240)}
                      {item.passos.length>240?"…":""}</span></p>
                </div>
                <button type="button" disabled={generating||busySave}
                  aria-label={"Manter "+(item.titulo||"caso sem título")+" mesmo assim"}
                  onClick={()=>keepDuplicate(item.caseIndex)}>Manter mesmo assim</button>
              </li>)}
            </ul>
          </details>
        </section>}
      </div>}
      {revisionBusy&&<div className="qa-revision-inflight" role="status">
        {revisionWait?<AiQuotaWait state={revisionWait} onCancel={()=>revisionController.current?.abort()}/>:
          "Reescrevendo apenas o trecho selecionado…"}
        <button type="button" onClick={()=>revisionController.current?.abort()}>
          Cancelar revisão</button>
      </div>}
      {revisionProposal&&<section className="qa-revision-preview" aria-label="Comparação da revisão proposta">
        <div>
          <strong>Prévia da alteração — nenhuma edição aplicada ainda</strong>
          <p>Compare o trecho anterior com a sugestão. O restante do conteúdo permanece intacto.</p>
        </div>
        <div className="qa-revision-diff">
          <label>Antes<textarea readOnly rows={8} value={revisionProposal.before}/></label>
          <label>Proposta da IA<textarea readOnly rows={8} value={revisionProposal.after}/></label>
        </div>
        <div className="qa-revision-preview-actions">
          <button type="button" disabled={revisionBusy||busySave}
            onClick={()=>setRevisionProposal(null)}>Descartar proposta</button>
          <button type="button" disabled={revisionBusy||busySave||auditBusy}
            onClick={()=>void applyRevision()}>Aplicar somente neste trecho</button>
        </div>
      </section>}
      {!!revisionHistory.length&&<details className="qa-revision-history">
        <summary>Histórico de revisões nesta sessão ({revisionHistory.length})</summary>
        <ol>{revisionHistory.map((event,index)=>
          <li key={index}>{event.time} — {event.target} aprovado pelo QA</li>)}</ol>
      </details>}
    </section>}

    </div>
    <ToastNotice message={message} tone="success"/>
    <ToastNotice message={error} tone="error"/>
  </section>;
}
