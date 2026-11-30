import {mockF4Rpc} from "./f4-mock-rpc.mjs";
import assert from "node:assert/strict";
import { chromium } from "playwright";

// Synthetic browser smoke: the wizard must never keep a local copy of typed
// task content, so refreshing cannot leak it into a later session.
const origin="http://127.0.0.1:4173/QA-Hub/";
const ownerId="11111111-1111-4111-8111-111111111111";
const user={
  id:ownerId,email:"draft-smoke@fixture.invalid",aud:"authenticated",role:"authenticated",
  app_metadata:{provider:"email",providers:["email"]},user_metadata:{},
  created_at:"2026-11-07T12:00:00Z"
};
const errors=[],mutations=[];
const browser=await chromium.launch({headless:true});
async function respond(route){
  const req=route.request(),url=new URL(req.url()),path=url.pathname,method=req.method();
  const headers={
    "Access-Control-Allow-Origin":"*",
    "Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type, prefer, accept",
    "Access-Control-Allow-Methods":"GET,POST,PATCH,DELETE,OPTIONS"
  };
  const send=(data,status=200)=>route.fulfill({
    status,headers,contentType:"application/json",body:JSON.stringify(data)
  });
  if(method==="OPTIONS")return route.fulfill({status:204,headers});
  if(path.endsWith("/auth/v1/token"))return send({
    access_token:"eyJhbGciOiJub25lIn0.eyJzdWIiOiIxMTExMTExMS0xMTExLTQxMTEtODExMS0xMTExMTExMTExMTEifQ.sig",
    refresh_token:"synthetic-refresh",token_type:"bearer",
    expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user
  });
  if(path.endsWith("/auth/v1/user"))return send(user);
  if(await mockF4Rpc(route,[],[]))return;
  if(path.endsWith("/rest/v1/qa_admins"))return send(null);
  if(path.endsWith("/rest/v1/qa_tarefas")&&method==="GET"){
    assert.equal(url.searchParams.get("user_id"),"eq."+ownerId);
    return send([]);
  }
  mutations.push(method+" "+path);
  return send({message:"Unexpected API in draft-only smoke"},500);
}
try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.on("pageerror",error=>errors.push(error.message));
  await page.route("**/pqadmlhcsimlcclpkyov.supabase.co/**",respond);
  await page.goto(origin);
  await page.getByRole("textbox",{name:"Email"}).fill(user.email);
  await page.getByLabel("Senha").fill("synthetic-password");
  await page.getByRole("button",{name:"Entrar",exact:true}).click();
  await page.getByRole("heading",{name:"Suas tarefas de teste"}).waitFor({timeout:20000});

  await page.getByRole("button",{name:"Nova TF"}).first().click();
  let wizard=page.getByRole("dialog",{name:/Nova TF — etapa/});
  await wizard.getByLabel("Informações da tarefa").fill("Linha 1\nLinha 2: dados de fixture");
  assert.equal(await wizard.getByRole("checkbox",{
    name:/Guardar rascunho nesta aba/
  }).count(),0,"Draft opt-in must be removed from the wizard");
  await wizard.getByRole("button",{name:"Continuar manualmente"}).click();
  await wizard.getByLabel("Título da tarefa").fill("Texto que não deve sobreviver ao refresh");
  await page.reload();
  await page.getByRole("heading",{name:"Suas tarefas de teste"}).waitFor();
  await page.getByRole("button",{name:"Nova TF"}).first().click();
  wizard=page.getByRole("dialog",{name:/Nova TF — etapa/});
  assert.equal(await wizard.getByRole("button",{name:"Recuperar rascunho"}).count(),0,
    "No stale draft banner may be shown");
  assert.equal(await wizard.getByLabel("Informações da tarefa").inputValue(),"",
    "Typed content must not be restored after refresh");
  await wizard.getByRole("button",{name:"Continuar manualmente"}).click();
  assert.equal(await wizard.getByLabel("Título da tarefa").inputValue(),"",
    "Step 2 must start empty after refresh");
  assert.deepEqual(await page.evaluate(()=>Object.keys(sessionStorage)
    .filter(key=>key.startsWith("qa-react-new-task-draft"))),[],
    "The wizard must not persist typed text in sessionStorage");
  assert.deepEqual(mutations,[],"Wizard interactions must not write to Supabase");
  assert.deepEqual(errors,[]);
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
  assert.ok(overflow<=1,"Wizard should fit 390px viewport");
  console.log("Wizard sem rascunho local: opt-in removido, nada persistido após refresh e sem escrita na API.");
} finally {await browser.close();}
