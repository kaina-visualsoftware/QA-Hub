import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { GeneratorSteps } from "../src/features/generators/GeneratorJourney";
import type { JourneyStage } from "../src/features/generators/GeneratorJourney";

function stepsHtml(stage: JourneyStage, postMode: boolean) {
  return renderToStaticMarkup(<GeneratorSteps stage={stage} postMode={postMode}/>);
}

describe("etapas do gerador alinhadas à criação de TF", () => {
  it("usa o mesmo indicador compartilhado das etapas de IA", () => {
    const html = stepsHtml("configure", true);
    expect(html).toContain('class="qa-ai-step-flow"');
    expect(html).toContain('aria-label="Etapas da geração de post"');
    expect(html).toContain("Configurar e gerar");
    expect(html).toContain("Revisar post");
    expect(html).toContain("Salvar na TF");
    expect(html).not.toContain("qa-post-steps");
  });

  it("mantém configurar e gerar como etapa atual durante a geração", () => {
    const html = stepsHtml("generate", true);
    expect(html).toContain(
      '<li class="is-current" aria-current="step"><span aria-hidden="true">1</span>' +
      "<span>Configurar e gerar</span></li>"
    );
  });

  it("marca a revisão como etapa atual quando o rascunho fica pronto", () => {
    const html = stepsHtml("review", true);
    expect(html).toContain(
      '<li class="is-current" aria-current="step"><span aria-hidden="true">2</span>' +
      "<span>Revisar post</span></li>"
    );
  });

  it("usa rótulos de casos equivalentes aos da criação de TF", () => {
    const html = stepsHtml("review", false);
    expect(html).toContain("Revisar casos");
    expect(html).toContain("Adicionar à TF");
  });

  it("conclui as três etapas depois de salvar", () => {
    const html = stepsHtml("complete", true);
    expect(html).not.toContain('aria-current="step"');
    expect(html.match(/class="is-done"/g)?.length).toBe(3);
  });
});
