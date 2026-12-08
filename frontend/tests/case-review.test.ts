import { describe, expect, it } from "vitest";
import { attachResultMessage, buildCaseReview } from "../src/features/generators/case-review";

const existing = {
  source_index: 1, titulo: "Validar pedido", passos: "Abrir pedido",
  esperado: "Valor certo", observacoes: "", selected: true
};
const fresh = {
  ...existing, source_index: 2, titulo: "Validar estorno",
  passos: "Solicitar estorno", esperado: "Saldo atualizado"
};

describe("revisão auditável de casos repetidos", () => {
  it("separa repetidos e informa se vieram da TF ou da própria resposta", () => {
    const { available, hidden } = buildCaseReview(
      [{ ...existing, source_index: 3 }, fresh, { ...fresh, source_index: 4 }],
      [existing],
      new Set()
    );
    expect(available.map(item => item.caseIndex)).toEqual([1]);
    expect(hidden.map(item => item.caseIndex)).toEqual([0, 2]);
    expect(hidden[0].duplicateOf).toMatchObject({
      titulo: "Validar pedido", stored: true
    });
    expect(hidden[1].duplicateOf).toMatchObject({
      titulo: "Validar estorno", stored: false
    });
  });
  it("restaura um repetido preservando a seleção escolhida no caso original", () => {
    const cases = [{ ...existing, source_index: 3, selected: false }, fresh];
    const { available, hidden } = buildCaseReview(cases, [existing], new Set([0]));
    expect(hidden).toHaveLength(0);
    expect(available.map(item => item.caseIndex)).toEqual([0, 1]);
    expect(available[0].selected).toBe(false);
  });
  it("restaura selecionado quando o caso original continua marcado", () => {
    const cases = [{ ...existing, source_index: 3 }];
    const { available } = buildCaseReview(cases, [existing], new Set([0]));
    expect(available[0].selected).toBe(true);
  });
  it("mantém a seleção dos casos novos que não são repetidos", () => {
    const cases = [{ ...fresh, selected: false }];
    const { available } = buildCaseReview(cases, [existing], new Set());
    expect(available[0].selected).toBe(false);
  });
});

describe("mensagem do vínculo de casos", () => {
  it("distingue anexados de casos que o servidor já tinha", () => {
    const message = attachResultMessage(3, 1);
    expect(message).toContain("3 cenário(s) anexado(s)");
    expect(message).toContain("1 já existia(m)");
  });
  it("não afirma sucesso quando todos os casos já existiam", () => {
    const message = attachResultMessage(0, 2);
    expect(message).toMatch(/Nenhum cenário novo foi anexado/);
    expect(message).not.toContain("anexado(s) à TF");
  });
  it("preserva avisos secundários", () => {
    expect(attachResultMessage(1, 0, ["Histórico do gerador: falhou"]))
      .toContain("Atenção: Histórico do gerador: falhou");
  });
});
