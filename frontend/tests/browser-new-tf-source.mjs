import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mockF4Rpc } from "./f4-mock-rpc.mjs";

const ROOT="http://127.0.0.1:4173/QA-Hub/";
const USER="11111111-1111-4111-8111-111111111111";
const user={
  id:USER,email:"wizard@fixture.invalid",aud:"authenticated",role:"authenticated",
  app_metadata:{provider:"email",providers:["email"]},user_metadata:{},
  created_at:"2026-11-09T10:00:00Z"
};
const cors={
  "Access-Control-Allow-Origin":"*",
  "Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type, prefer, accept",
  "Access-Control-Allow-Methods":"GET,POST,PATCH,DELETE,OPTIONS"
};
const tasks=[],cases=[],files=[],sources=[],errors=[],aiRequests=[],caseRequests=[],semanticRequests=[];
let taskWrites=0,caseWrites=0,rateLimited=false;
let activeSemanticRequests=0,peakSemanticRequests=0;
let activeFieldRequests=0,peakFieldRequests=0;
let holdTaskRequest=true,holdCasesRequest=true,releaseTaskRequest=()=>{},releaseCasesRequest=()=>{};
let notifyTaskStarted=()=>{},notifyCasesStarted=()=>{};
const taskStarted=new Promise(resolve=>{notifyTaskStarted=resolve;});
const casesStarted=new Promise(resolve=>{notifyCasesStarted=resolve;});
const initialReport=[
 "Análise: o rateio ignora descontos negativos.",
 "Versão: 12.09",
 "Versão da correção atualizada: 12.10",
 "Sistema: Financeiro",
 "Tipo de teste: BUILD",
 "Ambiente: Homologação",
 "Base de teste: 10861-3",
 "Empresa: Empresa de teste",
 "Testador: Analista QA",
 "Problema: O desconto não era removido corretamente em certos pedidos.",
 "Como funciona: Os descontos são rateados entre os itens do pedido.",
 "Causa: A rotina ignorava valores negativos.",
 "Correção inicial: A rotina passou a considerar os valores negativos.",
 "Correção mais recente: A rotina também passou a validar os kits desdobrados.",
 "Conclusão: A correção está pronta para validação.",
 "Observações: Conferir desconto e baixa financeira."
].join("\n");
const markdown=[
  "# ROTEIRO DE TESTES — DESCONTOS",
  "## Cenário 01 — Remover desconto",
  "### Cenário",
  "Validar remoção de desconto.",
  "### Passos",
  "1. Abrir pedido",
  "2. Remover desconto",
  "### Resultado esperado",
  "- Total atualizado",
  "---",
  "## Cenário 02 — Conferir baixa financeira",
  "### Cenário",
  "Validar baixa após estorno.",
  "### Passos",
  "1. Abrir contas a receber",
  "2. Consultar baixa",
  "### Resultado esperado",
  "- Baixa financeira correta",
  "---",
  "## Cenário 03 — Conferir baixa financeira",
  "### Cenário",
  "Duplicado com outra redação.",
  "### Passos",
  "1. Consultar baixa",
  "### Resultado esperado",
  "- A baixa permanece correta",
  "---",
  "## Cenário 04 — Valor limite",
  "### Cenário",
  "Conferir um valor limite indicado no requisito.",
  "### Passos",
  "1. Acessar pedido",
  "2. Validar valor",
  "### Resultado esperado",
  "- O total respeita a regra"
].join("\n");

const browser=await chromium.launch({headless:true,...(process.env.QA_BROWSER_CHANNEL?{channel:process.env.QA_BROWSER_CHANNEL}:{})});
async function backend(route){
  const req=route.request(),url=new URL(req.url()),path=url.pathname,method=req.method();
  const send=(data,status=200)=>route.fulfill({
    status,headers:cors,contentType:"application/json",body:JSON.stringify(data)
  });
  if(method==="OPTIONS")return route.fulfill({status:204,headers:cors});
  if(path.endsWith("/auth/v1/token"))return send({
    access_token:"eyJhbGciOiJub25lIn0.eyJzdWIiOiIxMTExMTExMS0xMTExLTQxMTEtODExMS0xMTExMTExMTExMTEifQ.sig",
    refresh_token:"fixture-token",token_type:"bearer",expires_in:3600,
    expires_at:Math.floor(Date.now()/1000)+3600,user
  });
  if(path.endsWith("/auth/v1/user"))return send(user);
  if(path.endsWith("/rest/v1/qa_admins"))return send(null);
  if(path.endsWith("/functions/v1/qa-context")){
    const input=req.postDataJSON();
    semanticRequests.push(input);
    assert.equal(input.goal,"task");
    assert.equal(input.source,"TF");
    assert.ok(input.text.length<=9000);
    const quote=input.text.slice(0,Math.min(125,input.text.length)).trim();
    activeSemanticRequests++;
    peakSemanticRequests=Math.max(peakSemanticRequests,activeSemanticRequests);
    try{
      // Exercise actual overlapping browser fetches, not merely mocked queue workers.
      await new Promise(resolve=>setTimeout(resolve,35));
      return await send({chunkId:input.chunkId,source:input.source,goal:input.goal,
        provider:"NVIDIA Build",model:"test-fixture",unverified:0,
        facts:[{category:"regra",quote,summary:"Regra confirmada no documento original."}]});
    }finally{activeSemanticRequests--;}

  }
  if(path.endsWith("/functions/v1/qa-ai")){
    const payload=req.postDataJSON();
    aiRequests.push(payload);
    notifyTaskStarted();
    if(holdTaskRequest){
      await new Promise(resolve=>{releaseTaskRequest=resolve;});
      holdTaskRequest=false;
    }
    if(rateLimited)return send({error:"rate_limited",message:"Limite por minuto; tente novamente."},429);
    // This fixture contains TF fields and requirements, but no explicitly
    // documented test-case steps. Only NVIDIA may identify scenario seeds.
    if(payload.mode==="task-seeds")return send({stage:"seeds",
      provider:"NVIDIA Build",model:"fixture",repaired:false,
      draft:{seeds:[]},review_seeds:[]});
    assert.equal(payload.mode,"task-fields","Task creation must use evidence-grounded phased extraction");
    const input=payload.text;
    const quote=(needle)=>{
      const from=input.indexOf(needle);
      assert.ok(from>=0,"Expected source excerpt was not sent: "+needle);
      return {quote:needle,source_line:input.slice(0,from).split("\n").length,
        status:"verified",reason:null};
    };
    const longForm=input.length>1500||
      input.includes("MARCADOR FINAL DO RELATÓRIO")||
      input.includes("REQUISITO RF-12:");
    if(longForm){
      const snippet=input.includes("Pedido 88771. Condição de desconto e regra fiscal.")
         ?"Pedido 88771. Condição de desconto e regra fiscal."
         :input.includes("REQUISITO RF-12:")
           ?"REQUISITO RF-12: Não reaplicar desconto negativo no pedido 88771."
           :input.slice(0,Math.min(100,input.length)).trim();
      assert.ok(snippet.length>=18&&input.includes(snippet));
      activeFieldRequests++;
      peakFieldRequests=Math.max(peakFieldRequests,activeFieldRequests);
      try{
        await new Promise(resolve=>setTimeout(resolve,15));
        return await send({stage:"fields",provider:"NVIDIA Build",model:"fixture",repaired:false,
          draft:{titulo:"Validar descontos de pedidos"},
          field_evidence:{titulo:{...quote(snippet),derivation:"synthesized"}},
          review_fields:[]});
      }finally{activeFieldRequests--;}
    }
    const fields={
      titulo:"Validar descontos de pedidos",codigo:"88771",sistema:"Financeiro",
      versao:aiRequests.length===1?"12.09":"12.10",tipo_teste:"BUILD",
      descricao:"O desconto não era removido corretamente em certos pedidos.",
      ambiente:"Homologação",base_teste:"10861-3",
      empresa:"Empresa de teste",testador:"Analista QA",
      explicacao:"Os descontos são rateados entre os itens do pedido.",
      causa:"A rotina ignorava valores negativos.",
      correcao:aiRequests.length===1?
        "A rotina passou a considerar os valores negativos.":
        "A rotina também passou a validar os kits desdobrados.",
      conclusao:"A correção está pronta para validação.",
      observacoes:"Conferir desconto e baixa financeira."
    };
    const citations={
      titulo:"Pedido 88771. Descontos negativos não são removidos.",
      codigo:"Pedido 88771. Descontos negativos não são removidos.",
      sistema:"Sistema: Financeiro",versao:aiRequests.length===1?
        "Versão: 12.09":"Versão da correção atualizada: 12.10",
      tipo_teste:"Tipo de teste: BUILD",
      descricao:"Problema: O desconto não era removido corretamente em certos pedidos.",
      ambiente:"Ambiente: Homologação",base_teste:"Base de teste: 10861-3",
      empresa:"Empresa: Empresa de teste",testador:"Testador: Analista QA",
      explicacao:"Como funciona: Os descontos são rateados entre os itens do pedido.",
      causa:"Causa: A rotina ignorava valores negativos.",
      correcao:aiRequests.length===1?
        "Correção inicial: A rotina passou a considerar os valores negativos.":
        "Correção mais recente: A rotina também passou a validar os kits desdobrados.",
      conclusao:"Conclusão: A correção está pronta para validação.",
      observacoes:"Observações: Conferir desconto e baixa financeira."
    };
    return send({stage:"fields",provider:"NVIDIA Build",model:"fixture",repaired:false,
      draft:fields,field_evidence:Object.fromEntries(Object.keys(fields).map(key=>[
       key,{...quote(citations[key]),derivation:["titulo","descricao","explicacao",
        "causa","correcao","conclusao","observacoes"].includes(key)?"synthesized":"explicit"}
      ])),review_fields:[]});
  }
  if(path.endsWith("/functions/v1/qa-generators")){
    const data=req.postDataJSON();
    assert.equal(data.mode,"teste");
    caseRequests.push(data);
    notifyCasesStarted();
    if(holdCasesRequest){
      // Claim the hold before awaiting: two source parts run concurrently.
      holdCasesRequest=false;
      await new Promise(resolve=>{releaseCasesRequest=resolve;});
    }
    const stage=data.batch?.stage;
    const section=stage==="source"
      ?data.batch.index===0?markdown:"[Sem cenários nesta parte]"
      :stage==="setup"
        ?"# ROTEIRO DE TESTES\n## Objetivo\nValidar descontos.\n## Pré-requisitos\n- Pedido de teste."
        :stage==="positive"?markdown
        :stage==="negative"?"[Sem cenários negativos adicionais documentados]"
        :stage==="regression"?"[Sem cenários de regressão adicionais documentados]"
        :"## Resultado dos testes\n- A confirmar.";
    const sse="event: chunk\ndata: "+JSON.stringify({text:section})+"\n\n"+
      "event: done\ndata: "+JSON.stringify({truncated:false})+"\n\n";
    return route.fulfill({status:200,headers:cors,contentType:"text/event-stream",body:sse});
  }
  if(await mockF4Rpc(route,tasks,cases))return;
  if(path.endsWith("/rest/v1/qa_tarefas")){
    if(method==="POST"){
      const draft=req.postDataJSON();
      assert.equal(draft.user_id,USER);
      taskWrites++;
      const row={...draft,id:"33333333-3333-4333-8333-"+String(taskWrites).padStart(12,"0"),
        executado_em:"2026-11-09",created_at:"2026-11-09T12:00:00Z"};
      tasks.push(row);
      return send(row,201);
    }
    if(method==="GET")return send(tasks);
    if(method==="PATCH"){
      const id=url.searchParams.get("id")?.replace("eq.","");
      const item=tasks.find(item=>item.id===id);
      if(item)Object.assign(item,req.postDataJSON());
      return send(item??null);
    }
  }
  if(path.endsWith("/rest/v1/qa_cenarios")){
    if(method==="GET"){
      const id=url.searchParams.get("tarefa_id")?.replace("eq.","");
      return send(cases.filter(item=>item.tarefa_id===id));
    }
    if(method==="POST"){
      for(const item of req.postDataJSON()){
        assert.equal(item.status,"nao_executado");
        assert.equal(item.obtido,"");
        caseWrites++;
        cases.push({...item,id:"44444444-4444-4444-8444-"+String(caseWrites).padStart(12,"0")});
      }
      return send(null,201);
    }
  }
  if(path.endsWith("/rest/v1/qa_evidencia_arquivos") && method==="GET")return send([]);
  if(path.endsWith("/rest/v1/qa_requisito_fontes")){
    if(method==="GET")return send(sources);
    if(method==="POST"){
      const item=req.postDataJSON();
      sources.push(item);
      return send(null,201);
    }
  }
  if(path.includes("/storage/v1/object/")&&method==="POST"){
    files.push(path);
    return send({Key:path},200);
  }
  if(path.endsWith("/rest/v1/rpc/qa_register_requirement_file")){
    const body=req.postDataJSON();
    files.push(body.p_nome);
    sources.push({...body,tarefa_id:body.p_tarefa_id,storage_path:body.p_path,
      id:"55555555-5555-4555-8555-"+String(files.length).padStart(12,"0")});
    return send({tarefa_id:body.p_tarefa_id,id:sources.at(-1).id,versao:1});
  }
  errors.push(method+" "+path);
  return send({message:"Unexpected fixture endpoint"},500);
}
try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.on("pageerror",error=>errors.push("PAGE: "+error.message));
  await page.route("**/pqadmlhcsimlcclpkyov.supabase.co/**",backend);
  await page.goto(ROOT);
  await page.getByRole("textbox",{name:"Email"}).fill(user.email);
  await page.getByLabel("Senha").fill("fixture-password");
  await page.getByRole("button",{name:"Entrar",exact:true}).click();
  await page.getByRole("heading",{name:"Suas tarefas de teste"}).waitFor({timeout:20000});

  await page.getByRole("button",{name:"Nova TF"}).first().click();
  const wizard=page.getByRole("dialog",{name:/Nova TF — etapa/});
  await wizard.waitFor();
  await page.getByText("Informações da tarefa").waitFor();
  assert.equal(await wizard.getByLabel("Título da tarefa").count(),0,
    "The first step must contain only source collection, not a full form");
  const source=wizard.getByLabel("Informações da tarefa");
  await source.fill("Pedido 88771. Descontos negativos não são removidos.");
  await wizard.getByLabel("Adicionar arquivos da tarefa").setInputFiles({
    name:"analise.txt",mimeType:"text/plain",
    buffer:Buffer.from(initialReport)
  });
  await wizard.getByText("analise.txt",{exact:true}).waitFor();
  for(const width of [320,390]){
    await page.setViewportSize({width,height:844});
    const fileWidth=await wizard.locator(".qa-wizard-file strong").first()
      .evaluate(element=>element.getBoundingClientRect().width);
    assert.ok(fileWidth>50,
      "Attachment filename must not collapse in a "+width+"px modal (got "+fileWidth+"px)");
  }
  assert.equal(taskWrites,0,"No TF must be saved when preparing files");
  assert.equal(await wizard.getByRole("button",{name:"Gerar tarefa com IA"}).isDisabled(),true);
  await wizard.getByRole("checkbox",{name:/Autorizo enviar o texto colado/}).check();
  await wizard.getByRole("button",{name:"Gerar tarefa com IA"}).click();
  const statusPanel=wizard.locator(".qa-wizard-work");
  const chunkPanel=wizard.getByRole("region",{name:"Partes da tarefa para análise"});
  await chunkPanel.getByText("Parte 01").waitFor();
  await chunkPanel.getByText("Analisando…").waitFor();
  assert.equal(await chunkPanel.locator(".qa-task-chunks-progress").count(),1,
    "Chunked creation must show one determinate progress bar");
  assert.equal(await wizard.locator(".qa-wizard-work").count(),0,
    "Do not stack another processing card over the chunk list");
  assert.equal(await wizard.getByRole("button",{name:"Continuar manualmente"}).isDisabled(),true,
    "Navigation must be blocked during in-flight NVIDIA analysis");
  await taskStarted;
  releaseTaskRequest();
  await wizard.getByRole("heading",{name:"Nova TF — etapa 2 de 3"}).waitFor();
  await chunkPanel.waitFor({state:"detached"});
  await wizard.getByText(/Partes analisadas \(/).waitFor();
  assert.equal(await wizard.locator(".qa-wizard-save-hint").count(),0,
    "Do not repeat the save warning in a permanent banner");
  assert.match(aiRequests[0].text,/Análise: o rateio ignora descontos negativos/);
  assert.equal(await wizard.getByLabel("Título da tarefa").inputValue(),
    "Validar descontos de pedidos");
  assert.equal(await wizard.getByLabel("Versão").inputValue(),"12.09.00.0000");
  assert.equal(await wizard.getByLabel("Resumo do problema / descrição").inputValue(),
    "O desconto não era removido corretamente em certos pedidos.");
  const technical=wizard.locator("details.qa-wizard-more").filter({hasText:"Análise técnica"});
  const administrative=wizard.locator("details.qa-wizard-more").filter({
    hasText:"Ambiente, responsável e observações"
  });
  assert.equal(await technical.getAttribute("open"),null,
    "Advanced technical fields must start collapsed to reduce clutter");
  await technical.locator("summary").click();
  await administrative.locator("summary").click();
  for(const [label,value] of [
    ["Como funciona","Os descontos são rateados entre os itens do pedido."],
    ["Causa identificada","A rotina ignorava valores negativos."],
    ["Correção realizada","A rotina passou a considerar os valores negativos."],
    ["Conclusão","A correção está pronta para validação."],
    ["Ambiente","Homologação"],["Base de teste","10861-3"],
    ["Empresa","Empresa de teste"],["Testador","Analista QA"],
    ["Observações","Conferir desconto e baixa financeira."]
  ]){
    const input=wizard.locator("label.field").filter({hasText:label})
      .locator("textarea,input").first();
    assert.equal(await input.inputValue(),value,
      "The initial AI generation must fill "+label+" like the regeneration flow");
  }
  assert.equal(taskWrites,0,"Stage 2 must not persist the task");
  await wizard.getByLabel("Título da tarefa").fill("TF revisada pelo QA");
  await technical.locator("label.field").filter({hasText:"Causa identificada"})
    .locator("textarea").fill("Causa revisada manualmente.");
  await wizard.getByRole("button",{name:"Analisar novamente"}).click();
  await wizard.getByLabel("Versão").waitFor();
  await page.waitForFunction(()=>[...document.querySelectorAll("input")]
    .some(item=>item.value==="12.10.00.0000"));
  assert.equal(await wizard.getByLabel("Título da tarefa").inputValue(),"TF revisada pelo QA",
    "Reanalysis must not overwrite user-entered titles");
  assert.equal(await technical.locator("label.field").filter({hasText:"Causa identificada"})
    .locator("textarea").inputValue(),"Causa revisada manualmente.",
    "Reanalysis must preserve a manually corrected cause");
  assert.equal(await technical.locator("label.field").filter({hasText:"Correção realizada"})
    .locator("textarea").inputValue(),
    "A rotina também passou a validar os kits desdobrados.",
    "A newer AI result may refresh an unchanged earlier AI field");
  assert.equal(aiRequests.filter(x=>x.mode==="task-fields").length,2,"Reanalysis must reuse the NVIDIA field stage");
  assert.equal(aiRequests.filter(x=>x.mode==="task-seeds"||x.mode==="task-scenarios").length,0,
    "Nenhum cenário deve ser gerado na etapa 1: apenas campos; casos ficam na etapa 3.");
  assert.equal(caseRequests.length,0,"Nenhuma chamada de geração de testes antes da etapa 3.");
  await wizard.getByRole("button",{name:"Avançar"}).click();
  await wizard.getByRole("heading",{name:"Nova TF — etapa 3 de 3"}).waitFor();
  assert.equal(taskWrites,0);
  // No tests are fabricated by field extraction; the QA must explicitly
  // generate them in the next step before reviewing proposed scenarios.
  assert.match(await wizard.locator(".qa-ai-step-flow li.is-current").innerText(),/Configurar/);
  await wizard.getByLabel(/Requisitos e critérios de aceite/).fill(
    "RN01: Valores negativos devem ser removidos e refletidos na baixa."
  );
  await wizard.getByLabel("Anexar arquivos de requisito").setInputFiles({
    name:"requisito.txt",mimeType:"text/plain",
    buffer:Buffer.from("CA01: A baixa financeira deve refletir o valor corrigido.")
  });
  await wizard.getByText("requisito.txt").waitFor();
  await wizard.getByRole("checkbox",{name:/Autorizo enviar o contexto/}).check();
  await wizard.getByRole("button",{name:"Gerar casos de teste com IA"}).click();
  await statusPanel.getByText("Gerando cobertura de testes").waitFor();
  await statusPanel.getByText(/Partes analisadas:/).waitFor();
  assert.equal(await statusPanel.getByRole("button",{name:"Cancelar"}).count(),1,
    "Streaming case generation must offer an explicit cancel action");
  await casesStarted;
  releaseCasesRequest();
  await page.getByText("3 caso(s) novo(s) identificados.",{exact:false}).waitFor();
  await statusPanel.waitFor({state:"detached"});
  assert.match(caseRequests.map(item=>item.tarefa).join("\n"),/o rateio ignora descontos negativos/i);
  assert.match(caseRequests.map(item=>item.tarefa).join("\n"),/CA01: A baixa financeira/);
  assert.equal(await wizard.locator(".qa-wizard-case").count(),3,
    "Three unique AI-generated cases must be reviewed, without inventing one during field extraction");
  assert.match(await wizard.locator(".qa-ai-step-flow li.is-current").innerText(),/Revisar/);
  await page.addScriptTag({path:"node_modules/axe-core/axe.min.js"});
  for(const width of [320,390,768,1366]){
    await page.setViewportSize({width,height:844});
    const sizes=await page.evaluate(()=>{
      const modal=document.querySelector('[role="dialog"][aria-modal="true"]');
      return {page:document.documentElement.scrollWidth-innerWidth,
        modal:modal?modal.scrollWidth-modal.clientWidth:999};
    });
    assert.ok(sizes.page<=1&&sizes.modal<=1,"New TF cases review overflows "+width);
    const audit=await page.evaluate(async()=>window.axe.run(document,{
      runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"]},
      rules:{region:{enabled:false}}
    }));
    assert.deepEqual(audit.violations.map(v=>v.id),[],"New TF cases accessibility "+width);
  }
  await page.setViewportSize({width:390,height:844});
  assert.equal(taskWrites,0,"Generation must not create a TF");
  await wizard.getByRole("button",{name:/Finalizar com 3 caso/}).click();
  await page.getByRole("heading",{name:"TF revisada pelo QA"}).waitFor();
  assert.equal(taskWrites,1);
  assert.equal(caseWrites,3);
  assert.equal(tasks[0].codigo,"88771");
  assert.equal(tasks[0].versao,"12.10.00.0000");
  assert.equal(tasks[0].descricao,"O desconto não era removido corretamente em certos pedidos.");
  assert.equal(tasks[0].causa,"Causa revisada manualmente.");
  assert.equal(tasks[0].correcao,"A rotina também passou a validar os kits desdobrados.");
  assert.equal(tasks[0].explicacao,"Os descontos são rateados entre os itens do pedido.");
  assert.ok(files.some(x=>x.includes("analise.txt"))&&files.some(x=>x.includes("requisito.txt")),
    "Both source and requirement files must be privately registered");
  assert.equal(sources.some(x=>x.nome_arquivo==="Requisito da criação"),true);
  assert.ok(cases.every(x=>x.status==="nao_executado"));

  await page.getByRole("link",{name:"Todas as TFs"}).click();
  await page.getByRole("button",{name:"Nova TF"}).first().click();
  await wizard.getByRole("button",{name:"Continuar manualmente"}).click();
  await wizard.getByLabel("Título da tarefa").fill("TF sem casos");
  await wizard.getByRole("button",{name:"Avançar"}).click();
  assert.equal(await wizard.getByRole("button",{name:/Finalizar com/}).count(),0);
  await wizard.getByRole("button",{name:"Finalizar sem casos"}).click();
  await page.getByRole("heading",{name:"TF sem casos"}).waitFor();
  assert.equal(taskWrites,2);
  assert.equal(caseWrites,3,"Skip must save no test scenarios");

  await page.getByRole("link",{name:"Todas as TFs"}).click();
  await page.getByRole("button",{name:"Nova TF"}).first().click();
  await wizard.getByLabel("Informações da tarefa").fill("Texto de uma TF com falha de quota");
  rateLimited=true;
  await wizard.getByRole("checkbox",{name:/Autorizo enviar o texto colado/}).check();
  await wizard.getByRole("button",{name:"Gerar tarefa com IA"}).click();
  // A 429 is retried automatically after a bounded, cancellable quota wait.
  // Checking an immediate terminal error would deadlock on the former one-shot
  // fixture; the correct UI now exposes an explicit countdown and cancellation.
  await wizard.getByRole("status").getByText("Limite temporário de requisições atingido").waitFor();
  assert.equal(taskWrites,2,"429 must never save an incomplete TF");
  assert.equal(await wizard.getByLabel("Informações da tarefa").inputValue(),
    "Texto de uma TF com falha de quota");
  await wizard.getByRole("button",{name:"Cancelar espera"}).click();
  // Cancellation leaves a resumable field-stage checkpoint, so the CTA
  // is renamed to "Retomar análise" rather than "Gerar tarefa com IA".
  await wizard.locator(".qa-wizard-work").waitFor({state:"detached"});
  assert.equal(await wizard.getByRole("button",{name:/Retomar|Gerar tarefa com IA/}).isEnabled(),true);
  rateLimited=false;

  for(const width of [320,390,768,1366]){
    await page.setViewportSize({width,height:844});
    const over=await page.evaluate(()=>
      document.documentElement.scrollWidth-document.documentElement.clientWidth);
    assert.ok(over<=1,"Wizard must not overflow on width "+width);
  }
  // The old UI/API/source-storage gates all rejected this report.
  const longSource="Pedido 88771. Condição de desconto e regra fiscal. ".repeat(2200)+" MARCADOR FINAL DO RELATÓRIO";
  await wizard.getByLabel("Informações da tarefa").fill(longSource);
  assert.equal(await wizard.getByLabel("Informações da tarefa").inputValue(),longSource);
  // The block list starts collapsed when no analysis is running; expand it
  // to inspect the deterministic source parts before starting the AI run.
  const blocks=wizard.locator("details.qa-wizard-blocks-compact");
  await blocks.locator("summary").first().click();
  await wizard.getByText(/Texto dividido em/).waitFor();
  assert.ok(await wizard.locator(".qa-task-chunk").count()>=10,
    "Large documents must visibly list each source part before analysis");
   assert.equal(await wizard.getByRole("radio",{name:/Semântico por blocos/}).count(),0);
   await wizard.getByRole("checkbox",{name:/Autorizo enviar o texto colado/}).check();
   const beforeChunks=aiRequests.length;
   peakFieldRequests=0;
   await wizard.getByRole("button",{name:"Gerar tarefa com IA"}).click();
   await wizard.getByRole("heading",{name:"Nova TF — etapa 2 de 3"}).waitFor();
   const analyzed=aiRequests.slice(beforeChunks).filter(item=>item.mode==="task-fields");
   assert.ok(analyzed.length>=10,"A fonte longa deve ser dividida automaticamente");
   assert.ok(analyzed.every(item=>item.text.length<=6500&&
     Buffer.byteLength(item.text,"utf8")<=9000),"Cada parte deve respeitar os limites da NVIDIA");
   assert.equal(peakFieldRequests,2,"Duas partes no máximo em paralelo");
   assert.equal(semanticRequests.length,0,"Etapa de campos não precisa da seleção semântica");
   await wizard.getByRole("button",{name:"Avançar"}).click();
  // Grounded field extraction alone must not invent unexecuted test cases.
  await wizard.getByRole("button",{name:"Finalizar sem casos"}).click();
  await page.getByRole("heading",{name:"Validar descontos de pedidos",exact:true}).waitFor();
  assert.ok(sources.some(item=>item.nome_arquivo==="Fonte original da TF"&&item.texto_extraido===longSource),
    "The full pasted report must be archived without truncation");
  assert.deepEqual(errors,[]);
  console.log("Nova TF em 3 etapas: fontes, IA, revisão, requisitos, deduplicação, persistência, pulo e 429.");
  // Another long source follows the same chunked path without a selector.
   await page.getByRole("link",{name:"Todas as TFs"}).click();
   await page.getByRole("button",{name:"Nova TF"}).first().click();
   const semanticSource=("REQUISITO RF-12: Não reaplicar desconto negativo no pedido 88771.\n").repeat(600)+
     "RESULTADO: Nenhum teste executado foi informado.";
   await wizard.getByLabel("Informações da tarefa").fill(semanticSource);
   await wizard.locator("details.qa-wizard-blocks-compact").locator("summary").first().click();
   await wizard.getByText(/Texto dividido em/).waitFor();
   await wizard.getByRole("checkbox",{name:/Autorizo enviar o texto colado/}).check();
   const beforeSemantic=aiRequests.length;
   await wizard.getByRole("button",{name:"Gerar tarefa com IA"}).click();
   await wizard.getByRole("heading",{name:"Nova TF — etapa 2 de 3"}).waitFor();
   assert.ok(aiRequests.length-beforeSemantic>=3,
     "Documentos de tamanho intermediário usam os mesmos blocos");
   await wizard.getByRole("button",{name:"Avançar"}).click();
  await wizard.getByRole("button",{name:"Finalizar sem casos"}).click();
  await page.getByRole("heading",{name:"Validar descontos de pedidos",exact:true}).waitFor();
  assert.deepEqual(errors,[]);
  console.log("F2/F3: chunks, citations, consent and TF stored.");
}finally{await browser.close();}
