-- ArgusEdu · app desktop do aluno (modo exame)
-- Execute no SQL Editor DEPOIS de papeis-chat.sql e corrige-criar-turma.sql. Pode ser repetido.
--
-- A app do aluno (student-app/) envia um batimento a cada 10 s e sempre que a janela de exame
-- ganha ou perde o foco. O batimento atualiza o cartão do aluno no painel do professor e devolve
-- à app o estado real da sessão: é a base de dados (e não uma mensagem de Realtime, que qualquer
-- pessoa com a chave anon pode falsificar) que decide quando o ecrã do aluno é libertado.

-- 1. Hora do último batimento (o painel marca o aluno "sem sinal" se parar)
alter table public.alunos add column if not exists ultimo_sinal timestamptz;

-- 2. Batimento
create or replace function public.sinal_de_vida(p_turma uuid, p_focado boolean, p_partilha boolean)
returns table (
  out_sessao_ativa boolean,
  out_bloqueado    boolean,
  out_na_turma     boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_ativa boolean;
  v_aluno public.alunos%rowtype;
begin
  if v_uid is null then
    raise exception 'Inicie sessão.' using errcode = '28000';
  end if;

  select t.sessao_ativa into v_ativa from public.turmas t where t.id = p_turma;
  if not found then
    -- Turma apagada: a sessão acabou
    return query select false, false, false;
    return;
  end if;

  select * into v_aluno from public.alunos a where a.turma_id = p_turma and a.user_id = v_uid;
  if not found then
    -- O professor removeu este aluno
    return query select v_ativa, false, false;
    return;
  end if;

  if v_ativa then
    update public.alunos
       set ultimo_sinal   = now(),
           janela_focada  = p_focado,
           partilha_ativa = p_partilha,
           estado         = case when p_focado and p_partilha then 'online' else 'alert' end,
           motivo_alerta  = case when not p_focado then 'Saiu da app de exame (minimizou ou trocou de janela)'
                                 when not p_partilha then 'Sem partilha de ecrã'
                                 else null end,
           janela_ativa   = case when p_focado then 'App de exame em primeiro plano'
                                 else 'Fora da app de exame' end
     where id = v_aluno.id
    returning * into v_aluno;
  end if;

  return query select v_ativa, v_aluno.bloqueado, true;
end;
$$;

revoke all on function public.sinal_de_vida(uuid, boolean, boolean) from public, anon;
grant execute on function public.sinal_de_vida(uuid, boolean, boolean) to authenticated;

-- 3. Código de saída: liberta a app de UM aluno que ficou sem rede (o professor escreve-o no computador do aluno).
--    Mostrado só no painel do professor. A app recebe apenas um hash, guardado em memória durante a prova.
alter table public.turmas add column if not exists codigo_saida text;

update public.turmas
   set codigo_saida = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
 where codigo_saida is null;

alter table public.turmas
  alter column codigo_saida set default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  alter column codigo_saida set not null;

create or replace function public.hash_codigo_saida(p_turma uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select encode(sha256(convert_to(t.id::text || ':' || t.codigo_saida, 'UTF8')), 'hex')
    from public.turmas t
   where t.id = p_turma
     and exists (select 1 from public.alunos a where a.turma_id = t.id and a.user_id = (select auth.uid()));
$$;

revoke all on function public.hash_codigo_saida(uuid) from public, anon;
grant execute on function public.hash_codigo_saida(uuid) to authenticated;
