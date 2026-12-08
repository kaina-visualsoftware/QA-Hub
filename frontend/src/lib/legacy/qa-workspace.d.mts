import type { SupabaseClient } from "@supabase/supabase-js";
export type CaseGroundingIssue = {
  kind: "missing_evidence" | "unknown_evidence" | "ungrounded_numbers" | "ungrounded_entities" | "low_relevance";
  detail: string;
};
export interface DuplicateOrigin {
  titulo: string;
  source_index: number | string | null;
  stored: boolean;
}
export interface GeneratedCase {
  source_index: number | string;
  titulo: string; passos: string; esperado: string; observacoes: string;
  selected: boolean; duplicate?: boolean; duplicateOf?: DuplicateOrigin | null;
  evidencias?: string[];
  grounding?: CaseGroundingIssue[];
}
export const TASK_UUID: RegExp;
export function taskToGeneratorText(task: Record<string, unknown>): string;
export function scenarioIdentity(item: Pick<GeneratedCase,"titulo"|"passos"|"esperado">): string;
export function isSameTestCase(left: Pick<GeneratedCase,"titulo"|"passos"|"esperado">, right: Pick<GeneratedCase,"titulo"|"passos"|"esperado">): boolean;
export function formatGeneratedCaseForCopy(item: Pick<GeneratedCase, 'titulo'|'passos'|'esperado'>, scenarioNumber?: number): string;
export function parseGeneratedCases(markdown: string): GeneratedCase[];
export function formatNumberedCaseSteps(value: string): string;
export function hasCompleteGeneratedCase(item: Pick<GeneratedCase,"titulo"|"passos"|"esperado">): boolean;
export function markScenarioDuplicates(items: GeneratedCase[], existing?: Pick<GeneratedCase,"titulo"|"passos"|"esperado">[]): GeneratedCase[];
export function onlyNewScenarioCandidates(items: GeneratedCase[], existing?: Pick<GeneratedCase,"titulo"|"passos"|"esperado">[]): GeneratedCase[];
export function validateReviewedCases(items: GeneratedCase[]): Array<Omit<GeneratedCase,"selected"|"duplicate">>;
export function attachReviewedCases(client: SupabaseClient, params: {taskId:string;generationId:string;items:GeneratedCase[]}): Promise<{inserted:number;skipped:number;tarefa_id:string}>;
