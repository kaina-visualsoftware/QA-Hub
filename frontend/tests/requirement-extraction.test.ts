import { describe, expect, it } from "vitest";
import {
  draftsFromVerifiedFacts, isRequirementCategory, REQUIREMENT_CATEGORIES
} from "../src/features/requirements/requirement-extraction";
import type { VerifiedFact } from "../src/features/generators/semantic-context";

const fact = (
  category: VerifiedFact["category"], quote: string, line = 1
): VerifiedFact => ({
  category, quote, summary: "Extraído pela NVIDIA.", chunkId: "REQ-001",
  source: "REQ", line
});

describe("extração de requisitos a partir de evidências verificadas", () => {
  it("classifica apenas RF, RNF, RN e CA como requisitos", () => {
    expect(REQUIREMENT_CATEGORIES).toEqual(["rf", "rnf", "rn", "ca"]);
    expect(["rf", "rnf", "rn", "ca"].every(isRequirementCategory)).toBe(true);
    expect(["regra", "contexto", "antes", "dado"].some(isRequirementCategory)).toBe(false);
  });

  it("cria rascunhos literais com tipo,origem e códigos distinctos", () => {
    const facts = [
      fact("rf", "O sistema deve exibir o valor unitário e total no grid de produtos.", 3),
      fact("rnf", "A consulta deve responder em até 2 segundos com 10 mil itens.", 8),
      fact("rn", "Não aplicar desconto quando o pedido estiver cancelado.", 11),
      fact("ca", "O total exibido deve ser igual à soma dos itens após a baixa.", 15)
    ];
    const { drafts, discarded } = draftsFromVerifiedFacts(facts, { existing: [] });
    expect(discarded).toHaveLength(0);
    expect(drafts.map(item => item.tipo)).toEqual(["RF", "RNF", "RN", "CA"]);
    expect(drafts.map(item => item.codigo)).toEqual(["RF-001", "RNF-001", "RN-001", "CA-001"]);
    expect(drafts[0].descricao).toBe(facts[0].quote);
    expect(drafts[0].origem_trecho).toMatch(/REQ-L3/);
    expect(drafts.every(item => item.estado === "rascunho" && item.selected)).toBe(true);
    expect(drafts.every(item => item.suggested === false)).toBe(true);
  });

  it("descarta contexto, metadados e ruído sem criar RF", () => {
    const { drafts, discarded } = draftsFromVerifiedFacts([
      fact("contexto", "Cliente de origem: Oestetrigo (17351).", 2),
      fact("dado", "Versão do documento: REQ-2026-1004.", 4),
      fact("rf", "O sistema deve bloquear a baixa sem aprovação.", 9)
    ], { existing: [] });
    expect(drafts.map(item => item.tipo)).toEqual(["RF"]);
    expect(discarded.map(item => item.category)).toEqual(["contexto", "dado"]);
  });

  it("reserva códigos explícitos e sinaliza duplicatas sem perder o trecho", () => {
    const { drafts } = draftsFromVerifiedFacts([
      fact("rf", "O sistema deve recalcular o pedido."),
      fact("rf", "RF-001: O sistema deve registrar a alteração.")
    ], {
      existing: [{ codigo: "RF-001", descricao: "Regra antiga", estado: "aprovado" }]
    });
    expect(drafts.map(item => item.codigo)).toEqual(["RF-002", "RF-001"]);
    expect(drafts[1].duplicate).toBe(true);
    expect(drafts[1].selected).toBe(false);
  });

  it("não duplica a mesma citação classificada em categorias diferentes", () => {
    const quote = "O sistema deve impedir a exclusão de vendas aprovadas.";
    const { drafts } = draftsFromVerifiedFacts([
      fact("rf", quote), fact("regra", quote), fact("rn", quote)
    ], { existing: [] });
    expect(drafts).toHaveLength(2);
    expect(drafts.map(item => item.tipo).sort()).toEqual(["RF", "RN"]);
  });
});
