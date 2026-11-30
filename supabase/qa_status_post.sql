-- Permite registrar TF já testada e aguardando apenas a publicação do post.
-- Execute uma vez no SQL Editor do projeto Supabase autorizado.
do $$
declare constraint_name text;
begin
  for constraint_name in
    select conname
    from pg_constraint
    where conrelid = 'public.qa_tarefas'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%status%'
  loop
    execute format('alter table public.qa_tarefas drop constraint %I', constraint_name);
  end loop;
end $$;

alter table public.qa_tarefas
  add constraint qa_tarefas_status_check
  check (status in ('rascunho','em_teste','aprovado','reprovado','bloqueado','post'));

-- Atualize também as listas de validação em qa_f4_search_history.sql
-- (busca e filtros salvos) para incluir 'post'.
