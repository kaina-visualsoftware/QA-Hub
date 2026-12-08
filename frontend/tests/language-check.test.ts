import {describe,expect,it} from "vitest";
import {
  checkCaseLanguage,checkLanguage,checkPostLanguage,languageSummary,
  splitLanguageSections,LANGUAGE_LIMITS
} from "../src/features/generators/language-check";

const cleanPost=[
  "# CONFERÊNCIA DE PEDIDOS",
  "---",
  "Foi implementada melhoria que permite conferir os pedidos.",
  "Anteriormente, a conferência era manual. Agora, o sistema apresenta os totais.",
  "**Caminho de acesso:**",
  "**Vendas >> Pedidos >> Conferência**",
  "[Imagem: tela-de-conferencia.png]",
  "**Comportamento detalhado**",
  "---",
  "1. **Conferência dos totais**",
  "   O usuário seleciona o pedido e confere os valores.",
  "---",
  "**TAREFA:** 123456",
  "**JUSTIFICATIVA:** Reduzir retrabalho."
].join("\n\n");

describe("Fase 4 — linter de linguagem humanizada",()=>{
  it("não acusa um post curto e dentro do guia de estilo",()=>{
    const result=checkPostLanguage(cleanPost);
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.metrics.technicalDensity).toBe(0);
    expect(result.metrics.averageWordsPerSentence).toBeLessThanOrEqual(
      LANGUAGE_LIMITS.maxAverageWordsPerSentence);
  });

  it("lista termos internos sem reescrever o texto",()=>{
    const text="O select na tabela tb_pedido usa payload JSON e endpoint.";
    const result=checkLanguage(text);
    const terms=result.metrics.technicalTerms.map(item=>item.term);
    expect(result.ok).toBe(false);
    expect(terms).toEqual(expect.arrayContaining([
      "select","tabela","nome de tabela","payload","json","endpoint"
    ]));
    expect(result.issues.some(issue=>issue.code==="technical_term")).toBe(true);
    expect(text).toBe("O select na tabela tb_pedido usa payload JSON e endpoint.");
  });

  it("mede frases longas e densidade de siglas",()=>{
    const long=Array.from({length:35},(_,index)=>"palavra"+index).join(" ");
    const result=checkLanguage(long+" SQL JSON API XML.");
    expect(result.metrics.averageWordsPerSentence).toBeGreaterThan(
      LANGUAGE_LIMITS.maxAverageWordsPerSentence);
    expect(result.issues.some(issue=>issue.code==="long_sentence")).toBe(true);
    expect(result.issues.some(issue=>issue.code==="acronym_density")).toBe(true);
  });

  it("detecta a mesma frase repetida entre seções do post",()=>{
    const post=[
      "# TÍTULO DO POST",
      "**Comportamento detalhado**",
      "O sistema exibe a mensagem de confirmação para o usuário.",
      "**JUSTIFICATIVA:**",
      "O sistema exibe a mensagem de confirmação para o usuário."
    ].join("\n\n");
    const result=checkPostLanguage(post);
    expect(result.metrics.repeatedSentences).toHaveLength(1);
    expect(result.metrics.repeatedSentences[0].sections).toEqual(
      expect.arrayContaining(["Comportamento detalhado","JUSTIFICATIVA"]));
    expect(result.issues.some(issue=>issue.code==="repeated_sentence")).toBe(true);
  });

  it("entende seções em Markdown e em BBCode",()=>{
    const markdown=splitLanguageSections(cleanPost).map(section=>section.label);
    expect(markdown).toEqual(expect.arrayContaining([
      "Título","Comportamento detalhado","TAREFA","JUSTIFICATIVA"
    ]));
    const bbcode=[
      "[size=18][b]CONFERÊNCIA DE PEDIDOS[/b][/size]",
      "[b]Comportamento detalhado[/b]",
      "[list=1][*]O usuário confere os totais.[/list]",
      "[b]TAREFA:[/b] 123456",
      "[b]JUSTIFICATIVA:[/b] Reduzir retrabalho."
    ].join("\n");
    const labels=splitLanguageSections(bbcode).map(section=>section.label);
    expect(labels).toEqual(expect.arrayContaining([
      "Título","Comportamento detalhado","TAREFA","JUSTIFICATIVA"
    ]));
  });

  it("verifica o título e o corpo de um caso sem bloquear a revisão",()=>{
    const result=checkCaseLanguage({
      titulo:"Validar select",
      passos:"1. Executar o endpoint e abrir a tabela.",
      esperado:"O sistema exibe o JSON."
    });
    expect(result.ok).toBe(false);
    expect(result.issues.some(issue=>issue.code==="technical_term")).toBe(true);
    expect(result.metrics.technicalTerms.length).toBeGreaterThan(0);
  });

  it("resume as métricas em linguagem de revisão",()=>{
    const summary=languageSummary(checkLanguage("Texto curto para conferência."));
    expect(summary).toContain("palavras por frase");
    expect(summary).toContain("densidade técnica");
    expect(summary).toContain("repetição(ões) entre seções");
  });
});
