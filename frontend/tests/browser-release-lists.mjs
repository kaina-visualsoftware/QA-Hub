import assert from "node:assert/strict";
import {chromium} from "playwright";

const BASE="http://127.0.0.1:4173/QA-Hub/";
const uid="11111111-1111-4111-8111-111111111111";
const listId="66666666-6666-4666-8666-666666666666";
const itemId="77777777-7777-4777-8777-777777777777";
const compatListId="88888888-8888-4888-8888-888888888888";
const user={id:uid,email:"qa-release@example.invalid",aud:"authenticated",
  role:"authenticated",app_metadata:{provider:"email",providers:["email"]},
  user_metadata:{},created_at:"2026-11-12T10:00:00Z"};
const lists=[],items=[],requests=[],errors=[];
const cors={"Access-Control-Allow-Origin":"*",
 "Access-Control-Allow-Headers":"authorization,apikey,x-client-info,content-type,prefer,accept",
 "Access-Control-Allow-Methods":"GET,POST,PATCH,DELETE,OPTIONS"};

async function mock(route){
 const req=route.request(),url=new URL(req.url()),path=url.pathname,method=req.method();
 const send=(data,status=200)=>route.fulfill({
  status,headers:cors,contentType:"application/json",body:JSON.stringify(data)
 });
 if(method==="OPTIONS")return route.fulfill({status:204,headers:cors});
 if(path.endsWith("/auth/v1/token"))return send({
  access_token:"eyJhbGciOiJub25lIn0.eyJzdWIiOiIxMTExMTExMS0xMTExLTQxMTEtODExMS0xMTExMTExMTExMTEifQ.sig",
  refresh_token:"refresh",token_type:"bearer",expires_in:3600,
  expires_at:Math.floor(Date.now()/1000)+3600,user
 });
 if(path.endsWith("/auth/v1/user"))return send(user);
 if(path.endsWith("/rest/v1/qa_admins"))return send(null);
 if(path.endsWith("/rest/v1/qa_filtros_salvos"))return send([]);
 if(path.endsWith("/rest/v1/qa_equipes"))return send([]);
 if(path.endsWith("/rest/v1/qa_tarefas"))return send([]);
 if(path.endsWith("/rest/v1/qa_cenarios"))return send([]);
 // The signed-in workspace always loads its first page through this RPC.
 // It belongs to the login bootstrap, not to the release lists flow, so it
 // must not be reported as an unexpected call while this fixture measures it.
 if(path.endsWith("/rest/v1/rpc/qa_search_tasks"))return send({items:[],total:0});
 if(path.endsWith("/rest/v1/qa_release_listas")){
  requests.push(method+" "+path);
  const requestedId=(value)=>value?.replace(/^eq\./,"");
  if(method==="GET"){
   const tipo=requestedId(url.searchParams.get("tipo"));
   return send(tipo?lists.filter(list=>list.tipo===tipo):lists);
  }
  if(method==="POST"){
   const data=req.postDataJSON();
   assert.equal(data.escopo,"pessoal");
   assert.equal(data.owner_id,uid);
   assert.ok(data.tipo==="nomes"||data.tipo==="compatibilidade");
   const id=data.tipo==="compatibilidade"?compatListId:listId;
   const created={...data,id,created_at:"2026-11-13T10:00:00Z",
    updated_at:"2026-11-13T10:00:00Z"};
   lists.push(created);
   return send({id},201);
  }
  if(method==="PATCH"){
   const data=req.postDataJSON(),id=requestedId(url.searchParams.get("id"));
   const list=lists.find(x=>x.id===id);
   assert.ok(list,"lista existente para renomear");
   list.nome=data.nome;
   return send({id});
  }
  if(method==="DELETE"){
   const id=requestedId(url.searchParams.get("id"));
   const index=lists.findIndex(x=>x.id===id);
   if(index>=0)lists.splice(index,1);
   return send({id});
  }
 }
 if(path.endsWith("/rest/v1/qa_release_lista_itens")){
  requests.push(method+" "+path);
  const requestedId=(value)=>value?.replace(/^eq\./,"");
  if(method==="GET"){
   const listId=requestedId(url.searchParams.get("lista_id"));
   return send(listId?items.filter(item=>item.lista_id===listId):items);
  }
  if(method==="POST"){
   const data=req.postDataJSON();
   const id=data.lista_id===listId?itemId:crypto.randomUUID();
   items.push({...data,id,ativo:true,created_at:"2026-11-13T10:00:00Z"});
   return send({id},201);
  }
  if(method==="PATCH"){
   const id=requestedId(url.searchParams.get("id"));
   const item=items.find(x=>x.id===id);
   assert.ok(item,"item existente para alterar");
   Object.assign(item,req.postDataJSON());
   return send({id});
  }
  if(method==="DELETE"){
   const id=requestedId(url.searchParams.get("id"));
   const index=items.findIndex(x=>x.id===id);
   if(index>=0)items.splice(index,1);
   return send({id});
  }
 }
 errors.push(method+" "+path);
 return send({message:"Unexpected fixture request "+path},500);
}

const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:1366,height:768}});
 page.on("pageerror",e=>errors.push(e.message));
 await page.route("**/pqadmlhcsimlcclpkyov.supabase.co/**",mock);
 await page.goto(BASE);
 await page.getByRole("textbox",{name:"Email"}).fill(user.email);
 await page.getByLabel("Senha").fill("synthetic-password");
 await page.getByRole("button",{name:"Entrar",exact:true}).click();
 await page.getByRole("heading",{name:"Suas tarefas de teste"}).waitFor({timeout:20000});
 await page.goto(BASE+"#/ferramentas");
 await page.getByRole("heading",{name:"Organizar uma release"}).waitFor();
 const select=page.getByRole("combobox",{name:"Equipe / sprints"});
 await select.waitFor();
 assert.equal(await select.locator("option").count(),1);
 await page.getByRole("button",{name:"Gerenciar listas"}).click();
 const modal=page.getByRole("dialog",{name:"Gerenciar listas de equipe e sprints"});
 await modal.waitFor();
 assert.equal(await modal.getByRole("option",{name:"Todos os usuários"}).count(),0,
  "A conta comum não pode oferecer listas globais");
 await modal.getByRole("textbox",{name:"Nome da lista"}).fill("Releases Financeiro");
 await modal.getByRole("button",{name:"Criar lista"}).click();
 await page.getByText("Lista criada.").waitFor();
 assert.equal(lists[0].owner_id,uid);
 assert.equal(lists[0].tipo,"nomes");
 await modal.getByRole("textbox",{name:"Adicionar um nome"}).fill("Sprint Fiscal");
 await modal.getByRole("button",{name:"Adicionar",exact:true}).click();
 await page.getByText("Nome adicionado.").waitFor();
 const teamItem=items.find(x=>x.lista_id===listId);
 assert.equal(teamItem?.nome,"Sprint Fiscal");
 await modal.getByRole("button",{name:"Arquivar Sprint Fiscal"}).click();
 await page.getByText("Nome arquivado.").waitFor();
 assert.equal(teamItem.ativo,false);
 await modal.getByRole("button",{name:"Reativar Sprint Fiscal"}).click();
 await page.getByText("Nome reativado.").waitFor();
 assert.equal(teamItem.ativo,true);
 await modal.getByRole("button",{name:"Fechar Gerenciar listas de equipe e sprints"}).click();
 await select.selectOption(listId);
 await page.locator("#release-free-names").waitFor({state:"attached"});
 await page.waitForFunction(()=>document.querySelector("#release-free-names")?.value==="Sprint Fiscal");
 assert.equal(await page.locator("#release-free-names").inputValue(),"Sprint Fiscal");
 await page.getByRole("checkbox",{name:"Sprint Fiscal"}).uncheck();
 await page.waitForFunction(()=>document.querySelector("#release-free-names")?.value==="");
 await page.getByRole("checkbox",{name:"Sprint Fiscal"}).check();
 await page.waitForFunction(()=>document.querySelector("#release-free-names")?.value==="Sprint Fiscal");
 for(const width of [390,768,1366]){
  await page.setViewportSize({width,height:844});
  const metrics=await page.evaluate(()=>{
   const box=(selector)=>{
    const rect=document.querySelector(selector)?.getBoundingClientRect();
    return rect?{x:rect.x,y:rect.y,width:rect.width,height:rect.height}:null;
   };
   return {
    overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
    list:box(".qa-release-primary-grid .qa-release-main-input textarea"),
    status:box(".qa-release-primary-grid .qa-release-side select"),
    announcement:box(".qa-release-review-grid .qa-release-main-input textarea"),
    compatibility:box(".qa-release-review-grid .qa-release-side textarea"),
    version:box("#qa-tool-panel-release .qa-tools-version-block")
   };
  });
  for(const key of ["list","status","announcement","compatibility","version"]){
   assert.ok(metrics[key],key+" must be rendered at "+width+"px");
  }
  assert.ok(metrics.overflow<=1,"Release form horizontal overflow at "+width+": "+metrics.overflow);
  assert.ok(metrics.version.height<155,"Version header too tall at "+width+"px");
  assert.ok(metrics.list.height<=220&&metrics.announcement.height<=220,
   "Textareas must remain compact by default and resize only when requested");
  if(width===1366){
   assert.ok(metrics.status.x>=metrics.list.x+metrics.list.width-3,
    "Desktop must place status / teams beside the list rather than under it");
   assert.ok(metrics.compatibility.x>=metrics.announcement.x+metrics.announcement.width-3,
    "Desktop must place compatibility / signature beside the announcement");
  }else{
   assert.ok(metrics.status.y>=metrics.list.y+metrics.list.height-3,
    "Tablet/mobile should stack status after the list");
   assert.ok(metrics.compatibility.y>=metrics.announcement.y+metrics.announcement.height-3,
    "Tablet/mobile should stack optional fields after the announcement");
  }
 }
 await page.getByRole("textbox",{name:"Lista autorizada de tarefas"})
  .fill("Status 12\n#201632 — BUG — 6157 Visual Software\n#201633 — MELHORIA — 9999 Cliente Externo\n#67866 — BUG — Sprint Fiscal");
 await page.getByRole("textbox",{name:"Versão da release"}).fill("12.10.06.0000");
 await page.getByRole("button",{name:"Organizar lista"}).click();
 await page.getByRole("region",{name:"Lista organizada"}).waitFor();
 const output=await page.getByRole("textbox",{name:"Lista organizada (somente leitura)"}).inputValue();
 assert.match(output,/Sprint Fiscal/);
 assert.match(output,/- #201632 — BUG \(INTERNA\) — SEM SPRINT/);
 assert.match(output,/- #201633 — MELHORIA \(EXTERNA\) —/);
 assert.match(output,/- #67866 — BUG \(EXTERNA\) — Sprint Fiscal/);
 const compatSelect=page.getByRole("combobox",{name:"Compatibilidades salvas"});
 await compatSelect.waitFor();
 assert.equal(await compatSelect.locator("option").count(),1);
 await page.getByRole("button",{name:"Gerenciar compatibilidades"}).click();
 const compatModal=page.getByRole("dialog",{name:"Gerenciar compatibilidades"});
 await compatModal.waitFor();
 await compatModal.getByRole("textbox",{name:"Nome da lista"}).fill("Compatíveis 12.11");
 await compatModal.getByRole("button",{name:"Criar lista"}).click();
 await page.getByText("Lista criada.").waitFor();
 const compatList=lists.find(x=>x.id===compatListId);
 assert.equal(compatList?.tipo,"compatibilidade");
 await compatModal.getByRole("textbox",{name:"Sistema"}).fill("MyLocação");
 await compatModal.getByRole("textbox",{name:"Versão"}).fill("12.11.00.0000");
 await compatModal.getByRole("button",{name:"Adicionar",exact:true}).click();
 await page.getByText("Compatibilidade adicionada.").waitFor();
 await compatModal.getByRole("textbox",{name:"Sistema"}).fill("OptoClinic");
 await compatModal.getByRole("textbox",{name:"Versão"}).fill("12.07.00.0000");
 await compatModal.getByRole("button",{name:"Adicionar",exact:true}).click();
 await page.getByText("Compatibilidade adicionada.").waitFor();
 assert.deepEqual(items.filter(x=>x.lista_id===compatListId).map(x=>x.nome),
  ["MyLocação 12.11.00.0000","OptoClinic 12.07.00.0000"]);
 await compatModal.getByRole("button",{name:"Fechar Gerenciar compatibilidades"}).click();
 await compatSelect.selectOption(compatListId);
 const compatField=page.getByRole("textbox",{name:"Compatibilidades (opcional)"});
 await page.waitForFunction(()=>[...document.querySelectorAll("textarea")]
  .some(field=>field.value.includes("MyLocação 12.11.00.0000")));
 assert.equal(await compatField.inputValue(),
  "MyLocação 12.11.00.0000\nOptoClinic 12.07.00.0000");
 await page.getByRole("checkbox",{name:"OptoClinic 12.07.00.0000"}).uncheck();
 await page.waitForFunction(()=>[...document.querySelectorAll("textarea")]
  .some(field=>field.value==="MyLocação 12.11.00.0000"));
 assert.equal(await compatField.inputValue(),"MyLocação 12.11.00.0000");
 await page.getByRole("textbox",{name:/Comunicado de release/}).fill(
  "Status 12\n#201632 — BUG — 6157 Visual Software\n#201633 — MELHORIA — 9999 Cliente Externo\n#67866 — BUG — Sprint Fiscal");
 await page.getByRole("button",{name:"Conferir comunicado"}).click();
 const bbcode=await page.getByRole("textbox",{name:"BBCode preparado"}).inputValue();
 assert.match(bbcode,
  /Compatível com a versão \[b\]12\.11\.00\.0000\[\/b\] do \[b\]MyLocação\[\/b\]/);
 assert.deepEqual(errors,[],"Não houve exceções nem chamadas Supabase desconhecidas.");
 console.log("Release lists: cadastro pessoal, compatibilidade Sistema+Versão, seleção, checkbox, extração local e layout em 390/768/1366.");
}finally{await browser.close();}
