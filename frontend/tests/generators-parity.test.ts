import { describe, expect, it } from "vitest";
import { sanitizeAiContext, composeFullTaskContext } from "../src/lib/legacy/qa-test-context.mjs";
import { formatGeneratedPost, validatePostStructure } from "../src/lib/legacy/qa-post-format.mjs";
import { markScenarioDuplicates, onlyNewScenarioCandidates, validateReviewedCases, parseGeneratedCases, hasCompleteGeneratedCase, formatNumberedCaseSteps, isSameTestCase } from "../src/lib/legacy/qa-workspace.mjs";

const task = {
  id: "75e95c7e-bc4a-43dc-90de-9ffddf249b11",
  user_id: "e1804d7f-03f4-4ba9-8755-476d1ac551ce",
  titulo: "Atualização do campo financeiro", codigo: "78912", sistema: "Financeiro",
  tipo_teste: "BUILD", descricao: "O valor deve ser atualizado na remoção do desconto.",
  causa: "Uma condição ignorava registros com desconto negativo",
  correcao: "Corrigido o processamento do desconto",
  conclusao: ""
};
describe("fidelidade e privacidade do contexto da TF", () => {
  it("não envia dados pessoais e segredos evidentes sem saneamento", () => {
    const cleaned = sanitizeAiContext("CPF 123.456.789-00 email teste@dominio.com senha: abc123");
    expect(cleaned).not.toContain("123.456.789-00");
    expect(cleaned).not.toContain("teste@dominio.com");
    expect(cleaned).not.toContain("abc123");
  });
  it("não confunde casos existentes com casos novos executados", () => {
    const result = composeFullTaskContext(task, {
      scenarios: [{
        tarefa_id: task.id, titulo: "Cenário de referência", status: "reprovado",
        passos: "Abrir pedido", esperado: "Saldo correto", obtido: "Saldo divergente"
      }], documents: [], evidence: [], events: [], failures: []
    });
    expect(result.sourceCounts.scenarios).toBe(1);
    expect(result.text).toContain("Situação real: reprovado");
    expect(result.text).toContain("Não considerar informações ausentes");
  });
  it("não elimina regras silenciosamente quando contexto excede limite", () => {
    expect(() => composeFullTaskContext(task, {
      scenarios: [], documents: [], evidence: [], events: [], failures: []
    }, { manual: "x".repeat(4500), limit: 1000 })).toThrow(/Nenhuma parte foi cortada/i);
  });
});
describe("post e revisão de casos", () => {
  it("aplica o padrão de post sem inventar percurso ou imagens reais", () => {
    const post = formatGeneratedPost("# Exibição do desconto\n\nFoi implementada a correção no pedido.", {
      taskText: "Código: 78912"
    });
    expect(validatePostStructure(post)).toEqual([]);
    expect(post).toContain("[Caminho a ser confirmado]");
    expect(post).toContain("[Imagem: captura-da-funcionalidade.png]");
    expect(post).toContain("**TAREFA:** 78912");
  });
  it("mantém só cenários realmente novos, filtrando existentes e repetidos na resposta", () => {
    const existing={source_index:1,titulo:"Validar pedido",passos:"Abrir pedido",
      esperado:"Valor certo",observacoes:"",selected:true};
    const fresh={...existing,source_index:3,titulo:"Verificar estorno",
      passos:"Solicitar estorno",esperado:"Saldo atualizado"};
    const result=onlyNewScenarioCandidates([
      {...existing,source_index:2,titulo:" VALIDAR PEDIDO ",
        passos:"Abrir   pedido",esperado:"VALOR CERTO"},
      fresh,
      {...fresh,source_index:4},
      {...fresh,source_index:5,titulo:"Validar outra regra",selected:false},
      {...fresh,source_index:6,titulo:"Outro resultado",passos:"Solicitar estorno",esperado:"Saldo sem alteração",selected:false}
    ],[existing]);
    expect(result.map(item=>item.source_index)).toEqual([3,6]);
    expect(result[0].selected).toBe(true);
    expect(result[1].selected).toBe(false);
    expect(result.every(item=>!item.duplicate)).toBe(true);
  });
  it("remove paráfrases do mesmo teste: passos e resultado equivalentes", () => {
    const original={titulo:"Validar desconto negativo",
      passos:"1. Abrir pedido.\n2. Remover desconto.\n3. Conferir total.",
      esperado:"O total do pedido é recalculado."};
    const paraphrase={titulo:"Conferir recálculo após remover desconto",
      passos:"1. Acessar o pedido.\n2. Excluir o desconto.\n3. Verificar o total.",
      esperado:"O valor total do pedido é atualizado."};
    const asCase=(item:typeof original,source_index:number)=>
      ({...item,source_index,observacoes:"",selected:true});
    expect(isSameTestCase(original,paraphrase)).toBe(true);
    expect(onlyNewScenarioCandidates([asCase(paraphrase,1)],[asCase(original,2)])).toHaveLength(0);
  });
  it("preserva casos com números, limites ou resultados diferentes", () => {
    const base={titulo:"Validar desconto de 10%",
      passos:"1. Abrir pedido.\n2. Aplicar desconto de 10%.\n3. Conferir total.",
      esperado:"O total do pedido é recalculado."};
    const boundary={...base,titulo:"Validar desconto de 20%",
      passos:"1. Abrir pedido.\n2. Aplicar desconto de 20%.\n3. Conferir total."};
    const otherResult={...base,esperado:"O pedido é bloqueado."};
    const asCase=(item:typeof base,source_index:number)=>
      ({...item,source_index,observacoes:"",selected:true});
    expect(isSameTestCase(base,boundary)).toBe(false);
    expect(isSameTestCase(base,otherResult)).toBe(false);
    expect(onlyNewScenarioCandidates([asCase(boundary,1),asCase(otherResult,2)],
      [asCase(base,3)])).toHaveLength(2);
  });
  it("deduplica paráfrases com IDs de exemplo e resultados reescritos", () => {
    const reference={
      titulo:"Validar aplicação de desconto no pedido",
      passos:"1. Acessar o módulo de pedidos.\n2. Selecionar o pedido 123.\n3. Aplicar desconto de 10%.\n4. Salvar.",
      esperado:"O total do pedido é recalculado com o desconto aplicado."
    };
    const paraphrase={
      titulo:"Conferir cálculo do total após desconto",
      passos:"1. Abrir o pedido 456 no módulo de pedidos.\n2. Informar desconto de 10%.\n3. Confirmar a operação.",
      esperado:"O valor total do pedido passa a refletir o desconto."
    };
    const asCase=(item:typeof reference,source_index:number)=>
      ({...item,source_index,observacoes:"",selected:true});
    expect(isSameTestCase(reference,paraphrase)).toBe(true);
    expect(onlyNewScenarioCandidates([asCase(paraphrase,1)],[asCase(reference,2)])).toHaveLength(0);
  });
  it("deduplica mesmo com numeração 'Passo 1' e ordem dos passos trocada", () => {
    const numbered={
      titulo:"Validar bloqueio de envio sem destinatário",
      passos:"1. Abrir a tela de envio.\n2. Preencher assunto e corpo.\n3. Acionar Enviar.",
      esperado:"O sistema bloqueia o envio e exibe mensagem."
    };
    const reworded={
      titulo:"Verificar impedimento de envio sem destinatário",
      passos:"Passo 1. Acessar a tela de envio.\nPasso 2. Informar assunto e corpo.\nPasso 3. Clicar em Enviar.",
      esperado:"O envio é impedido com aviso ao usuário."
    };
    const ordered={
      titulo:"Validar cadastro de cliente",
      passos:"1. Abrir o cadastro.\n2. Preencher nome e CPF.\n3. Salvar.",
      esperado:"O cliente é cadastrado com sucesso."
    };
    const reordered={
      titulo:"Conferir inclusão de cliente",
      passos:"1. Acessar o cadastro.\n2. Informar CPF e nome.\n3. Confirmar.",
      esperado:"O cliente passa a constar na base."
    };
    expect(isSameTestCase(numbered,reworded)).toBe(true);
    expect(isSameTestCase(ordered,reordered)).toBe(true);
  });
  it("preserva o mesmo verbo em módulos diferentes", () => {
    const pedido={
      titulo:"Validar exclusão de pedido",
      passos:"1. Abrir a lista de pedidos.\n2. Selecionar o pedido.\n3. Excluir.",
      esperado:"O pedido é removido da lista."
    };
    const cliente={...pedido,titulo:"Validar exclusão de cliente",
      passos:"1. Abrir a lista de pedidos.\n2. Selecionar o cliente.\n3. Excluir.",
      esperado:"O cliente é removido da lista."};
    expect(isSameTestCase(pedido,cliente)).toBe(false);
    expect(isSameTestCase(
      {titulo:"Validar envio de e-mail",passos:"1. Abrir a tela.\n2. Enviar e-mail.",
       esperado:"O e-mail é enviado."},
      {titulo:"Validar envio de SMS",passos:"1. Abrir a tela.\n2. Enviar SMS.",
       esperado:"O SMS é enviado."}
    )).toBe(false);
  });
  it("preserva resultados opostos com passos idênticos", () => {
    const base={titulo:"Validar envio",passos:"1. Abrir tela.\n2. Enviar.",
      esperado:"O sistema permite o envio."};
    expect(isSameTestCase(base,{...base,esperado:"O sistema bloqueia o envio."})).toBe(false);
    expect(isSameTestCase(base,{...base,esperado:"Exibe mensagem de erro."})).toBe(false);
  });
  it("deduplica casos sem título por passos e esperado, preservando entidades e limites", () => {
    const base={titulo:"",passos:"1. Abrir a lista de pedidos.\n2. Selecionar o pedido.\n3. Excluir.",
      esperado:"O pedido é removido da lista."};
    const paraphrase={titulo:"",passos:"1. Acessar a lista de pedidos.\n2. Escolher o pedido.\n3. Remover.",
      esperado:"O pedido deixa de aparecer na lista."};
    const otherEntity={...base,passos:"1. Abrir a lista de pedidos.\n2. Selecionar o cliente.\n3. Excluir.",
      esperado:"O cliente é removido da lista."};
    const otherLimit={...base,passos:"1. Abrir a lista de pedidos.\n2. Aplicar desconto de 20%.\n3. Salvar.",
      esperado:"O total do pedido é recalculado."};
    expect(isSameTestCase(base,paraphrase)).toBe(true);
    expect(isSameTestCase(base,otherEntity)).toBe(false);
    expect(isSameTestCase(base,otherLimit)).toBe(false);
    expect(isSameTestCase(base,{...base,titulo:"Excluir pedido"})).toBe(false);
  });
  it("deduplica paráfrases no markdown gerado, preservando limites distintos", () => {
    const markdown=[
      "## Cenário 01 — Validar aplicação de desconto no pedido",
      "### Passos",
      "1. Acessar o módulo de pedidos. 2. Selecionar o pedido 123. 3. Aplicar desconto de 10%. 4. Salvar.",
      "### Resultado esperado",
      "O total do pedido é recalculado.",
      "## Cenário 02 — Conferir cálculo do total após desconto",
      "### Passos",
      "1. Abrir o pedido 456 no módulo de pedidos. 2. Informar desconto de 10%. 3. Confirmar.",
      "### Resultado esperado",
      "O valor total do pedido passa a refletir o desconto.",
      "## Cenário 03 — Limite diferente",
      "### Passos",
      "1. Abrir o pedido 789. 2. Aplicar desconto de 20%. 3. Salvar.",
      "### Resultado esperado",
      "O total do pedido é recalculado."
    ].join("\n");
    const unique=onlyNewScenarioCandidates(parseGeneratedCases(markdown));
    expect(unique).toHaveLength(2);
    expect(unique[0].passos).toContain("desconto de 10%");
    expect(unique[1].passos).toContain("desconto de 20%");
  });
  it("marca duplicações e exige passos + esperado em cada caso", () => {
    const first = { source_index: 1, titulo: "Validar pedido", passos: "Abrir pedido",
      esperado: "Valor certo", observacoes: "", selected: true };
    const rows = markScenarioDuplicates([first], [first]);
    expect(rows[0].duplicate).toBe(true);
    expect(rows[0].selected).toBe(false);
    expect(() => validateReviewedCases([{ ...first, esperado: "" }])).toThrow(/resultado esperado/i);
  });
  it("informa a origem de cada repetido para a revisão", () => {
    const existing = { source_index: 1, titulo: "Validar pedido", passos: "Abrir pedido",
      esperado: "Valor certo", observacoes: "", selected: true };
    const fresh = { ...existing, source_index: 3, titulo: "Validar estorno",
      passos: "Solicitar estorno", esperado: "Saldo atualizado" };
    const rows = markScenarioDuplicates([
      { ...existing, source_index: 2 }, fresh, { ...fresh, source_index: 4 }
    ], [existing]);
    expect(rows[0].duplicateOf).toMatchObject({ titulo: "Validar pedido", stored: true });
    expect(rows[1].duplicateOf).toBeNull();
    expect(rows[2].duplicateOf).toMatchObject({ titulo: "Validar estorno", stored: false });
  });
});

describe("geração NVIDIA — limpeza segura dos casos",()=>{
 const markdown=[
  "## Cenário 01 — Caso completo",
  "### Passos",
  "1. Abrir a tela. 2. Selecionar a empresa. 3. Confirmar o envio.",
  "### Resultado esperado",
  "O envio é realizado.",
  "## Cenário 02 — Sem passos",
  "### Passos",
  " ",
  "### Resultado esperado",
  "O sistema impede o envio.",
  "## Cenário 03 — Sem resultado",
  "### Passos",
  "1. Abrir a tela.",
  "### Resultado esperado",
  "[A confirmar]",
  "## Cenário 04 — Caso completo seguinte",
  "### Passos:",
  "1. Escolher um período. 2. Gerar arquivos.",
  "### Resultado esperado:",
  "Arquivos gerados no diretório indicado."
 ].join("\n");
 it("descarta automaticamente os casos que não trazem passos ou esperado verificáveis",()=>{
  const parsed=parseGeneratedCases(markdown);
  expect(parsed).toHaveLength(4);
  const remaining=onlyNewScenarioCandidates(parsed);
  expect(remaining).toHaveLength(2);
  expect(remaining.map(x=>x.source_index)).toEqual([1,4]);
  expect(remaining.every(hasCompleteGeneratedCase)).toBe(true);
  expect(remaining.every(item=>item.selected)).toBe(true);
 });
 it("mantém um passo por linha, sem modificar identificadores técnicos",()=>{
  const parsed=parseGeneratedCases(markdown);
  expect(parsed[0].passos).toBe(
   "1. Abrir a tela.\n2. Selecionar a empresa.\n3. Confirmar o envio.");
  expect(parsed[3].passos).toBe(
   "1. Escolher um período.\n2. Gerar arquivos.");
  expect(formatNumberedCaseSteps(
   "1. Configurar a versão 12.08.07.0000. 2. Conferir a tela."
  )).toBe("1. Configurar a versão 12.08.07.0000.\n2. Conferir a tela.");
 });
 it("não confunde cenário bloqueado com campo ausente",()=>{
  expect(hasCompleteGeneratedCase({
   titulo:"Bloqueio de envio",passos:"1. Abrir exportação.",
   esperado:"Sistema bloqueia o envio."
  })).toBe(true);
 });
});
