import { useMemo, useState } from "react";
import {ToastNotice} from "../../components/ui/Toasts";
import { Button } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import type { Task } from "../../lib/contracts";
import {
  parseRequirements, prepareImport, inspectRequirementSource
} from "../../lib/legacy/qa-requirements.mjs";
import type { DraftRequirement } from "../../lib/legacy/qa-requirements.mjs";
import {
  changeRequirementState, editRequirement, importRequirementSource, importRequirementText,
  listRequirementRevisions, deleteRequirement
} from "./requirements-data";
import type { Requirement, RequirementSource } from "./requirements-data";
import { Check, FileUp, Pencil, Save, Trash2, X } from "lucide-react";
import {useSemanticContext} from "../generators/useSemanticContext";
import {SemanticPreparationPanel} from "../generators/SemanticPreparationPanel";
import {excludedFacts,factKey} from "../generators/semantic-conflicts";
import {draftsFromVerifiedFacts} from "./requirement-extraction";

function RevisionHistory({ taskId, requirementId }: { taskId: string; requirementId: string }) {
  const q = useQuery({
    queryKey: ["requirement-revisions", taskId, requirementId],
    queryFn: () => listRequirementRevisions(taskId, requirementId)
  });
  if (q.isPending) return <p role="status" className="text-sm">Consultando revisões…</p>;
  if (q.isError) return <p role="alert" className="notice error">{q.error.message}</p>;
  return <div className="stack mt-3">
    {q.data?.map((version) => <details key={version.id} className="generator-context">
      <summary>Revisão {version.versao} · {version.estado} · {new Date(version.created_at).toLocaleString("pt-BR")}</summary>
      <p className="text-sm mt-3"><strong>{version.codigo} · {version.titulo}</strong></p>
      <p className="mt-2 text-sm">{version.descricao}</p>
      {version.criterios_aceite && <p className="mt-2 text-sm">
        <strong>Critérios de aceite:</strong> {version.criterios_aceite}
      </p>}
    </details>)}
    {q.data?.length === 0 && <p className="text-muted text-sm">Nenhuma revisão localizada.</p>}
  </div>;
}

export default function RequirementCatalog({
  task, records, sources, onChanged, readOnly=false
}: { task: Task; records: Requirement[]; sources: RequirementSource[];
     onChanged: () => Promise<void>; readOnly?:boolean }) {
  const [source, setSource] = useState("");
  const [authorized, setAuthorized] = useState(false);
  const semantic = useSemanticContext(source, "", "requisito", true);
  const [preparedSource, setPreparedSource] = useState("");
  const [inspection, setInspection] = useState<{context:string[];ignored:string[]}|null>(null);
  const [sourceId, setSourceId] = useState("");
  const [preview, setPreview] = useState<DraftRequirement[]>([]);
  const [editItem, setEditItem] = useState<Requirement | null>(null);
  const [revisions, setRevisions] = useState<string | null>(null);
  const [term, setTerm] = useState("");
  const [visibleLimit,setVisibleLimit] = useState(12);
  const [stateFilter, setStateFilter] = useState("all");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const selectedCount = preview.filter((item) => item.selected && !item.duplicate).length;
  const suspectRecords = useMemo(() => records.filter(item =>
    inspectRequirementSource(item.titulo).text.length === 0 &&
    inspectRequirementSource(item.descricao).text.length === 0
  ), [records]);
  const visible = useMemo(() => records.filter((item) => {
    const text = [item.codigo, item.titulo, item.descricao, item.criterios_aceite].join(" ").toLowerCase();
    return (stateFilter === "all" || item.estado === stateFilter) &&
      (!term || text.includes(term.toLowerCase()));
  }), [records, term, stateFilter]);

  function updatePreview(index: number, patch: Partial<DraftRequirement>) {
    setPreview((rows) => rows.map((item, i) =>
      i === index ? { ...item, ...patch } : item));
  }
  function parseText() {
    setError(""); setMessage("");
    try {
      const report = inspectRequirementSource(source);
      setInspection({context:report.context,ignored:report.ignored});
      const rows = parseRequirements(source, { existing: records });
      setPreview(rows); setPreparedSource(source);
      setMessage(rows.length + " requisito(s) preparados. Nenhum dado foi salvo. Revise antes de importar.");
    } catch (reason) {
      setPreview([]); setPreparedSource(""); setError((reason as Error).message);
    }
  }
  function prepareNvidiaEvidence() {
    setError("");setMessage("");
    try {
      if (!semantic.ready || !semantic.complete) {
        throw Error("Conclua a análise NVIDIA e revise as citações antes de utilizar os resultados.");
      }
      // Facts excluded by the QA in conflict review must not reappear here.
      const excluded=excludedFacts(semantic.conflicts,semantic.conflictDecisions);
      const facts=Object.values(semantic.outcomes).flatMap(outcome => outcome.facts)
        .filter(fact => !excluded.has(factKey(fact)));
      const {drafts,discarded}=draftsFromVerifiedFacts(facts,{existing:records});
      if (!drafts.length) throw Error("A NVIDIA não classificou nenhum trecho como requisito funcional, não funcional, regra de negócio ou critério de aceite. Nenhum RF foi inventado.");
      const evidenceLength=drafts.reduce((total,item)=>total+item.quote.length,0);
      if (evidenceLength > 30000) {
        throw Error("As citações superaram 30.000 caracteres. Revise os blocos; nenhum trecho foi cortado silenciosamente.");
      }
      const report=inspectRequirementSource(source);
      setInspection({context:[...report.context,
        ...discarded.map(fact => "["+fact.source+"-L"+fact.line+"; "+fact.category+"] "+fact.quote)],
        ignored:report.ignored});
      setPreview(drafts);
      setPreparedSource(source);
      setMessage(drafts.length+" requisito(s) classificado(s) pela NVIDIA (RF/RNF/RN/CA); "+
        discarded.length+" trecho(s) ficaram como contexto e não viraram requisito. Revise antes de salvar.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Falha ao preparar as citações verificadas.");
    }
  }
  async function importNow() {
    setError(""); setMessage(""); setBusy(true);
    try {
      if (source !== preparedSource) throw Error("O texto mudou. Organize novamente antes de salvar.");
      prepareImport(source, preview);
      const result = sourceId
        ? await importRequirementSource(task.id, sourceId, source, preview, sources)
        : await importRequirementText(task.id, source, preview);
      await onChanged();
      setPreview([]); setPreparedSource(""); setSource(""); setSourceId("");setInspection(null);
      setMessage(result.inserted + " requisito(s) importado(s); " + result.skipped +
        " código(s) já existente(s) ignorado(s).");
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  async function updateSaved(next: Requirement) {
    setBusy(true); setError(""); setMessage("");
    try {
      await editRequirement(task.id, next.id, next);
      setEditItem(null);
      await onChanged();
      setMessage("Requisito salvo. Alterações e revisões preservadas.");
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  async function changeState(item: Requirement, next: Requirement["estado"]) {
    if (next === "arquivado" &&
      !window.confirm("Arquivar " + item.codigo + "? O histórico será preservado.")) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await changeRequirementState(task.id, item.id, next);
      await onChanged(); setEditItem(null);
      setMessage(item.codigo + ": situação alterada para " + next + ".");
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  async function removeSaved(item:Requirement){
    if(!window.confirm("Excluir definitivamente "+item.codigo+" — "+item.titulo+
      "?\\n\\nSerão apagadas também as revisões e associações a cenários deste requisito."+
      "\\nHistóricos de geração já salvos permanecem como registros independentes."+
      "\\n\\nEsta ação não pode ser desfeita."))return;
    setBusy(true);setError("");setMessage("");
    try{
      await deleteRequirement(task.id,item.id,task.user_id);
      if(editItem?.id===item.id)setEditItem(null);
      await onChanged();
      setMessage(item.codigo+" excluído.");
    }catch(reason){setError(reason instanceof Error?reason.message:"Falha ao excluir requisito.");}
    finally{setBusy(false);}
  }
  return <div className="stack">
    {!readOnly&&<div className="generator-stats">
      <span><strong>{records.length}</strong> cadastrados</span>
      <span><strong>{records.filter((r) => r.estado === "aprovado").length}</strong> aprovados</span>
    </div>}
    {!!suspectRecords.length && <details className="generator-context">
      <summary>Revisar possíveis metadados cadastrados ({suspectRecords.length})</summary>
      <p className="text-muted text-sm mt-2">Confira estes itens antes de usá-los em testes, posts ou diagramas. Nada foi alterado automaticamente.</p>
      <ul className="stack mt-2">{suspectRecords.map(item =>
        <li key={item.id} className="text-sm">{item.codigo} · {item.titulo.slice(0,120)}</li>)}</ul>
    </details>}
    {!readOnly&&<details className="generator-context" open={records.length === 0}>
      <summary>Importar requisitos</summary>
      <div className="stack mt-4">
        {sources.some((item) => item.tipo_fonte === "arquivo" && item.texto_extraido.length >= 5) &&
          <label className="field">Origem de importação
            <select value={sourceId} onChange={(e) => {
              const next = e.target.value;
              const file = sources.find((item) => item.id === next);
              setSourceId(next);
              setSource(file?.texto_extraido || "");setAuthorized(false);
              setPreview([]); setPreparedSource("");setInspection(null);
              setMessage(file ? "Texto do arquivo carregado para revisão." : "");
            }}>
              <option value="">Novo texto (fonte independente)</option>
              {sources.filter((item) => item.tipo_fonte === "arquivo" &&
                item.texto_extraido.length >= 5).map((item) =>
                <option key={item.id} value={item.id}>
                  {item.nome_arquivo} · versão {item.versao}
                </option>)}
            </select>
          </label>}
        <label className="field">Cole a especificação, critérios de aceite ou regras de negócio
          <textarea rows={7} maxLength={30000} value={source} readOnly={Boolean(sourceId)}
            onChange={(e) => {
            setSource(e.target.value);setInspection(null);setAuthorized(false);
            if (preview.length) setMessage("Texto alterado. Organize novamente antes de importar.");
          }} placeholder="RF-001: O sistema deve..." />
        </label>
        {sourceId && <p className="text-muted text-sm">
          O texto desse arquivo é imutável; a importação usará a mesma fonte no banco.
          Para editar o texto antes de importar, escolha “Novo texto”.
        </p>}
        {source.trim().length >= 10 && <details className="generator-context">
          <summary>Tratamento inteligente com NVIDIA (análise por partes)</summary>
          <div className="stack mt-3">
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={authorized} disabled={semantic.working}
                onChange={(event) => setAuthorized(event.target.checked)} />
              Autorizo analisar este texto pela NVIDIA. O documento original não será alterado.
            </label>
            <SemanticPreparationPanel semantic={semantic} authorized={authorized} disabled={busy} />
            <Button variant="secondary" isDisabled={busy || !semantic.ready}
              onPress={prepareNvidiaEvidence}>
              <Check size={16}/> Preparar candidatos com evidências verificadas
            </Button>
          </div>
        </details>}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onPress={parseText} isDisabled={busy || source.trim().length < 5}>
            <FileUp size={16} /> Organizar manualmente
          </Button>
          {!!preview.length && <>
            <Button variant="secondary" onPress={() => setPreview((rows) =>
              rows.map((row) => row.selected && !row.duplicate ?
                { ...row, estado: "aprovado" } : row))}>
              <Check size={16} /> Aprovar selecionados na prévia
            </Button>
            <Button onPress={() => void importNow()} isDisabled={busy || selectedCount === 0 ||
              source !== preparedSource}>
              <Save size={16} /> Salvar {selectedCount} revisado(s)
            </Button>
          </>}
        </div>

        {inspection && (inspection.context.length > 0 || inspection.ignored.length > 0) && (
          <div className="generator-context" aria-label="Triagem do texto importado">
            <p className="text-sm"><strong>Triagem do documento</strong></p>
            <p className="text-muted text-sm mt-2">Os trechos abaixo não foram transformados em RF. O texto original permanece guardado na fonte após a importação. Para transformá-los em requisitos, descreva o comportamento verificável no texto de entrada.</p>
            {!!inspection.context.length && <details className="mt-3">
              <summary>Contexto e metadados ({inspection.context.length})</summary>
              <ul className="stack mt-2">{inspection.context.map((line,index)=>
                <li key={index} className="text-sm">{line.slice(0,650)}</li>)}</ul>
            </details>}
            {!!inspection.ignored.length && <details className="mt-3">
              <summary>Controles e cartões ignorados ({inspection.ignored.length})</summary>
              <ul className="stack mt-2">{inspection.ignored.map((line,index)=>
                <li key={index} className="text-sm">{line.slice(0,450)}</li>)}</ul>
            </details>}
          </div>
        )}
        {!!preview.length && <div className="stack">
          <p className="text-muted text-sm">Revise os itens selecionados antes de salvar.</p>
          {preview.map((item, index) => <article className="generator-case" key={index}>
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={item.selected && !item.duplicate}
                disabled={item.duplicate}
                onChange={(e) => updatePreview(index, { selected: e.target.checked })} />
              <strong className="text-sm">{item.codigo} · {item.titulo}
                {item.duplicate ? " · possível duplicata" : ""}</strong>
            </label>
            <details className="qa-requirement-preview-fields" open={preview.length===1}>
              <summary>Revisar campos{item.suggested?" · sugestão":""}</summary>
            <div className="form-grid mt-3">
              <label className="field">Tipo<select value={item.tipo} onChange={(e) => {
                const tipo = e.target.value;
                updatePreview(index, { tipo,
                  codigo: item.codigo.replace(/^[A-Z]+/, tipo), duplicate: false });
              }}>
                {["RF","RNF","RN","CA"].map((value) => <option key={value}>{value}</option>)}
              </select></label>
              <label className="field">Código<input maxLength={10} value={item.codigo}
                onChange={(e) => updatePreview(index, { codigo: e.target.value.toUpperCase(), duplicate: false,
                  selected: true })} /></label>
              <label className="field grow-2">Título<input maxLength={240} value={item.titulo}
                onChange={(e) => updatePreview(index, { titulo: e.target.value })} /></label>
              <label className="field">Situação<select value={item.estado}
                onChange={(e) => updatePreview(index, {
                  estado: e.target.value === "aprovado" ? "aprovado" : "rascunho"
                })}><option value="rascunho">Rascunho</option><option value="aprovado">Aprovado</option></select>
              </label>
            </div>
            <div className="stack mt-3">
              <label className="field">Descrição<textarea rows={3} maxLength={6000} value={item.descricao}
                onChange={(e) => updatePreview(index, { descricao: e.target.value })} /></label>
              <label className="field">Critérios de aceite<textarea rows={2} maxLength={4000}
                value={item.criterios_aceite} onChange={(e) =>
                  updatePreview(index, { criterios_aceite: e.target.value })} /></label>
            </div>
            <details className="qa-requirement-source-details mt-2">
              <summary>Ver texto de origem</summary><p className="text-muted text-sm mt-2">{item.origem_trecho||item.descricao}</p>
            </details>
            </details>
          </article>)}
        </div>}
      </div>
    </details>}
    <div className="section-heading mt-4"><h3 className="font-semibold">Requisitos cadastrados</h3>
      <span className="count-pill">{visible.length}</span></div>
    <div className="flex flex-wrap gap-2">
      <label className="field grow-2">Buscar<input value={term} onChange={(e) => {setTerm(e.target.value);setVisibleLimit(12);}}
        placeholder="Código, título, regra..." /></label>
      <label className="field">Situação<select value={stateFilter} onChange={(e) => {setStateFilter(e.target.value);setVisibleLimit(12);}}>
        <option value="all">Todos</option><option value="rascunho">Rascunhos</option>
        <option value="aprovado">Aprovados</option><option value="arquivado">Arquivados</option>
      </select></label>
    </div>
    {visible.length === 0 && <p className="text-muted text-sm">Nenhum requisito encontrado neste filtro.</p>}
    {visible.slice(0,visibleLimit).map((item) => <article className="requirement-row" key={item.id}>
      <div className="section-heading">
        <div><strong>{item.codigo} · {item.titulo}</strong>
          <p className="text-muted text-sm">{item.tipo} · {item.estado} · revisão {item.versao || 1}</p>
        </div>
        {!readOnly&&<div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onPress={() => {
            setEditItem((current) => current?.id === item.id ? null : { ...item });
            setRevisions(null);
          }}><Pencil size={14} /> Editar</Button>
          {item.estado !== "aprovado" && item.estado !== "arquivado" &&
            <Button size="sm" onPress={() => void changeState(item, "aprovado")} isDisabled={busy}>
              Aprovar
            </Button>}
          <details className="qa-requirement-row-more">
            <summary>Mais ações</summary>
            <div className="qa-requirement-row-menu">
              {item.estado !== "arquivado" &&
                <Button size="sm" variant="secondary" onPress={() => void changeState(item, "arquivado")}
                  isDisabled={busy}>Arquivar</Button>}
              <Button size="sm" variant="secondary" isDisabled={busy}
                onPress={()=>void removeSaved(item)}>
                <Trash2 size={14} aria-hidden="true"/> Excluir
              </Button>
            </div>
          </details>
        </div>}
      </div>
      <details className="qa-resource-list-detail">
        <summary>Ver descrição e critérios de aceite</summary>
      <p className="text-sm mt-3">{item.descricao}</p>
      {item.criterios_aceite && <p className="text-sm mt-2"><strong>Aceite:</strong> {item.criterios_aceite}</p>}
      <button type="button" className="secondary-link mt-3" onClick={() =>
        setRevisions((v) => v === item.id ? null : item.id)}>Ver revisões</button>
      {revisions === item.id && <RevisionHistory taskId={task.id} requirementId={item.id} />}
      </details>
      {!readOnly&&editItem?.id === item.id && <form className="stack mt-4" onSubmit={(event) => {
        event.preventDefault();
        void updateSaved(editItem);
      }}>
        <div className="form-grid">
          <label className="field">Tipo<select value={editItem.tipo} onChange={(e) => {
            const tipo = e.target.value as Requirement["tipo"];
            setEditItem({ ...editItem, tipo, codigo: editItem.codigo.replace(/^[A-Z]+/, tipo) });
          }}>{["RF","RNF","RN","CA"].map((v)=><option key={v}>{v}</option>)}</select></label>
          <label className="field">Código<input maxLength={10} value={editItem.codigo}
            onChange={(e) => setEditItem({ ...editItem, codigo: e.target.value.toUpperCase() })} /></label>
          <label className="field grow-2">Título<input maxLength={240} value={editItem.titulo}
            onChange={(e) => setEditItem({ ...editItem, titulo: e.target.value })} /></label>
          <label className="field">Situação<select value={editItem.estado === "arquivado" ?
            "rascunho" : editItem.estado}
            onChange={(e) => setEditItem({ ...editItem,
              estado: e.target.value === "aprovado" ? "aprovado" : "rascunho" })}>
            <option value="rascunho">Rascunho</option><option value="aprovado">Aprovado</option></select>
          </label>
        </div>
        <label className="field">Descrição<textarea rows={3} maxLength={6000} value={editItem.descricao}
          onChange={(e) => setEditItem({ ...editItem, descricao: e.target.value })} /></label>
        <label className="field">Critérios de aceite<textarea rows={3} maxLength={4000}
          value={editItem.criterios_aceite} onChange={(e) =>
            setEditItem({ ...editItem, criterios_aceite: e.target.value })} /></label>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" isDisabled={busy}><Save size={16} /> Salvar alterações</Button>
          <Button type="button" variant="secondary" onPress={() => setEditItem(null)}>
            <X size={16} /> Cancelar</Button>
        </div>
      </form>}
    </article>)}
    {visible.length>visibleLimit&&<div className="qa-scenario-more">
      <Button variant="secondary" onPress={()=>setVisibleLimit(limit=>limit+12)}>
        Mostrar mais requisitos ({visible.length-visibleLimit} restantes)
      </Button>
    </div>}
    <ToastNotice message={message} tone="success"/>
    <ToastNotice message={error} tone="error"/>
  </div>;
}
