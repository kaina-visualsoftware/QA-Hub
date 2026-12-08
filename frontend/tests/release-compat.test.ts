import { describe, expect, it } from "vitest";
import { reviewRelease } from "../src/lib/legacy/qa-release-core.mjs";
import {
  formatReleaseCompat,
  isReleaseCompatVersion,
  normalizeReleaseSystem,
  parseReleaseCompat
} from "../src/features/links/release-compat";

describe("listas salvas de compatibilidade", () => {
  it("monta a linha Sistema Versão a partir dos dois campos", () => {
    expect(formatReleaseCompat("MyLocação", "12.11.00.0000")).toBe("MyLocação 12.11.00.0000");
    expect(formatReleaseCompat("OptoClinic", "12.07")).toBe("OptoClinic 12.07.00.0000");
    expect(formatReleaseCompat("  SIA   360 ", "1.2.3.4")).toBe("SIA 360 01.02.03.0004");
  });

  it("reconhece a linha salva e permite editar sistema e versão", () => {
    expect(parseReleaseCompat("MyLocação 12.11.00.0000")).toEqual(
      { sistema: "MyLocação", versao: "12.11.00.0000" });
    expect(parseReleaseCompat("SIA 360 12.11.00.0000")).toEqual(
      { sistema: "SIA 360", versao: "12.11.00.0000" });
    expect(parseReleaseCompat("MyLocação")).toBeNull();
    expect(parseReleaseCompat("MyLocação v12.11.00.0000")).toBeNull();
  });

  it("recusa sistema vazio, numérico ou com quebra de linha", () => {
    expect(() => normalizeReleaseSystem(" ")).toThrow();
    expect(() => normalizeReleaseSystem("1234")).toThrow();
    expect(() => normalizeReleaseSystem("My\nLocação")).toThrow();
    expect(() => normalizeReleaseSystem("a".repeat(61))).toThrow();
  });

  it("recusa versão fora do formato 00.00.00.0000", () => {
    expect(() => formatReleaseCompat("MyLocação", "release-alpha")).toThrow();
    expect(isReleaseCompatVersion("12.11")).toBe(true);
    expect(isReleaseCompatVersion("release-alpha")).toBe(false);
    expect(isReleaseCompatVersion("")).toBe(false);
  });

  it("alimenta a frase de compatibilidade do comunicado", () => {
    const compat = formatReleaseCompat("MyLocação", "12.11.00.0000");
    const { bbcode } = reviewRelease({
      raw: "#67866 — BUG — Erro no desconto",
      announcement: "#67866 — BUG — Erro no desconto",
      version: "12.11.00.0000",
      compat
    });
    expect(bbcode).toContain(
      "Compatível com a versão [b]12.11.00.0000[/b] do [b]MyLocação[/b]");
  });
});
