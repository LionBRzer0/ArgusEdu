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
       and estado <> 'offline'; -- saiu da supervisão (ou a sessão acabou): um batimento atrasado não o volta a pôr online
  end if;

  return query select v_ativa, v_aluno.bloqueado, true;
end;
$$;

revoke all on function public.sinal_de_vida(uuid, boolean, boolean) from public, anon;
grant execute on function public.sinal_de_vida(uuid, boolean, boolean) to authenticated;

-- 3. O aluno controla a supervisão: pode sair dela ou do bloqueio quando quiser; o professor é avisado.
--    (Substitui o antigo "código de saída", que deixou de ser preciso.)
drop function if exists public.hash_codigo_saida(uuid);
alter table public.turmas drop column if exists codigo_saida;

-- O aluno saiu da supervisão: a app deixa de transmitir e de enviar batimentos
create or replace function public.sair_da_supervisao(p_turma uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.alunos
     set estado         = 'offline',
         janela_ativa   = 'Saiu da supervisão',
         motivo_alerta  = 'Saiu da supervisão',
         partilha_ativa = false,
         janela_focada  = true,
         bloqueado      = false
   where turma_id = p_turma
     and user_id = (select auth.uid());
$$;

-- O aluno saiu do ecrã de bloqueio por iniciativa própria
create or replace function public.sair_do_bloqueio(p_turma uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.alunos
     set bloqueado     = false,
         estado        = 'alert',
         motivo_alerta = 'Saiu do ecrã de bloqueio'
   where turma_id = p_turma
     and user_id = (select auth.uid())
     and estado <> 'offline';
$$;

revoke all on function public.sair_da_supervisao(uuid) from public, anon;
revoke all on function public.sair_do_bloqueio(uuid) from public, anon;
grant execute on function public.sair_da_supervisao(uuid) to authenticated;
grant execute on function public.sair_do_bloqueio(uuid) to authenticated;
