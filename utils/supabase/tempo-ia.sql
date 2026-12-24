-- ArgusEdu · tempo de aula, bloqueio de IA, pedidos de ajuda e registo da sessão
-- Execute no SQL Editor DEPOIS de app-desktop.sql. Pode ser repetido.
--
-- Resumo:
--   1. `turmas.termina_em`: hora a que a sessão acaba sozinha (null = sem fim marcado).
--      Quem encerra é o servidor (pg_cron a cada minuto e o batimento dos alunos), por isso
--      funciona mesmo com o painel fechado.
--   2. `turmas.confirmada_em`: última vez que o professor disse «continuar». Sem fim marcado,
--      o painel pergunta de 45 em 45 minutos se quer encerrar.
--   3. `batimento`: o batimento da app do aluno, que também recebe o NOME da ferramenta de IA aberta
--      (só com `restringir_ia` ligado; nunca o título da janela nem o endereço).
--   4. Pedido de ajuda (`levantar_mao`) e lista das turmas do aluno (`minhas_turmas`).
--   5. `eventos`: registo do que aconteceu na sessão, só para os professores da turma. Apagado ao fim de 30 dias.

-- ─────────────────────────────────────────────────────────────
-- 1. COLUNAS
-- ─────────────────────────────────────────────────────────────
alter table public.turmas add column if not exists duracao_min integer
  check (duracao_min is null or duracao_min between 1 and 720);
alter table public.turmas add column if not exists termina_em timestamptz;
alter table public.turmas add column if not exists confirmada_em timestamptz not null default now();
alter table public.turmas add column if not exists permitir_calculadora boolean not null default true;

create index if not exists turmas_termina_idx on public.turmas (termina_em) where sessao_ativa;

alter table public.alunos add column if not exists ia_detetada text;
alter table public.alunos add column if not exists mao_levantada_em timestamptz;

-- ─────────────────────────────────────────────────────────────
-- 2. INÍCIO E FIM DA SESSÃO (sempre com a hora do servidor)
-- ─────────────────────────────────────────────────────────────
create or replace function public.preparar_sessao()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.sessao_ativa and (tg_op = 'INSERT' or not old.sessao_ativa) then
    -- começou ou reabriu
    new.iniciada_em   := now();
    new.encerrada_em  := null;
    new.confirmada_em := now();
    new.termina_em    := now() + make_interval(mins => new.duracao_min);
  elsif tg_op = 'UPDATE' and old.sessao_ativa and not new.sessao_ativa then
    new.encerrada_em := now();
  end if;
  return new;
end;
$$;

create or replace trigger turmas_preparar_sessao
  before insert or update on public.turmas
  for each row execute function public.preparar_sessao();

-- Ao encerrar, todas as estações ficam desligadas
create or replace function public.desligar_alunos()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.alunos
     set estado = 'offline', janela_ativa = 'Desconectado', bloqueado = false, motivo_alerta = null,
         partilha_ativa = false, janela_focada = true
   where turma_id = new.id;
  return null;
end;
$$;

create or replace trigger turmas_desligar_alunos
  after update on public.turmas
  for each row
  when (old.sessao_ativa and not new.sessao_ativa)
  execute function public.desligar_alunos();

-- Muda o fim da sessão: daqui a p_minutos; com p_somar, acrescenta ao fim já marcado; null tira o fim.
create or replace function public.definir_tempo(p_turma uuid, p_minutos integer, p_somar boolean default false)
returns timestamptz
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_fim timestamptz;
begin
  if p_minutos is not null and p_minutos not between 1 and 720 then
    raise exception 'A duração tem de estar entre 1 e 720 minutos.' using errcode = '22023';
  end if;
  update public.turmas t
     set termina_em = case
           when p_minutos is null then null
           when p_somar then greatest(coalesce(t.termina_em, now()), now()) + make_interval(mins => p_minutos)
           else now() + make_interval(mins => p_minutos)
         end,
         confirmada_em = now()
   where t.id = p_turma and t.sessao_ativa
  returning t.termina_em into v_fim;
  if not found then
    raise exception 'A sessão já terminou.' using errcode = 'P0002';
  end if;
  return v_fim;
end;
$$;

-- «Continuar» no aviso dos 45 minutos
create or replace function public.continuar_sessao(p_turma uuid)
returns timestamptz
language sql
security invoker
set search_path = ''
as $$
  update public.turmas set confirmada_em = now() where id = p_turma and sessao_ativa returning confirmada_em;
$$;

-- Hora do servidor, para as contagens do painel não dependerem do relógio do PC
create or replace function public.hora_do_servidor()
returns timestamptz
language sql
stable
set search_path = ''
as $$ select now(); $$;

create or replace function public.encerrar_sessoes_expiradas()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  update public.turmas set sessao_ativa = false where sessao_ativa and termina_em <= now();
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- ─────────────────────────────────────────────────────────────
-- 3. BATIMENTO DA APP DO ALUNO
-- ─────────────────────────────────────────────────────────────
create or replace function public.batimento(p_turma uuid, p_focado boolean, p_partilha boolean, p_ia text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_turma public.turmas%rowtype;
  v_aluno public.alunos%rowtype;
  v_ia    text;
begin
  if v_uid is null then
    raise exception 'Inicie sessão.' using errcode = '28000';
  end if;

  select * into v_turma from public.turmas t where t.id = p_turma;
  if not found then
    return jsonb_build_object('sessao_ativa', false, 'bloqueado', false, 'na_turma', false, 'agora', now());
  end if;

  select * into v_aluno from public.alunos a where a.turma_id = p_turma and a.user_id = v_uid;
  if not found then
    -- Removido pelo professor (ou nunca entrou): não recebe mais nada da turma
    return jsonb_build_object('sessao_ativa', v_turma.sessao_ativa, 'bloqueado', false, 'na_turma', false, 'agora', now());
  end if;

  if v_turma.sessao_ativa and v_turma.termina_em <= now() then
    update public.turmas set sessao_ativa = false where id = p_turma and sessao_ativa;
    v_turma.sessao_ativa := false;
    v_aluno.bloqueado := false;
    v_aluno.mao_levantada_em := null;
  end if;

  if v_turma.sessao_ativa then
    v_ia := case when v_turma.restringir_ia then nullif(left(btrim(p_ia), 40), '') end;
    update public.alunos
       set ultimo_sinal   = now(),
           janela_focada  = p_focado,
           partilha_ativa = p_partilha,
           ia_detetada    = v_ia,
           estado         = case when p_focado and p_partilha and v_ia is null then 'online' else 'alert' end,
           motivo_alerta  = case when v_ia is not null then 'IA aberta: ' || v_ia
                                 when not p_focado then 'Saiu da app de exame (minimizou ou trocou de janela)'
                                 when not p_partilha then 'Sem partilha de ecrã'
                                 else null end,
           janela_ativa   = case when p_focado then 'App de exame em primeiro plano'
                                 else 'Fora da app de exame' end
     where id = v_aluno.id
       and estado <> 'offline'; -- um batimento atrasado não volta a pôr online quem saiu
  end if;

  return jsonb_build_object(
    'sessao_ativa', v_turma.sessao_ativa,
    'bloqueado', v_aluno.bloqueado,
    'na_turma', true,
    'iniciada_em', v_turma.iniciada_em,
    'termina_em', v_turma.termina_em,
    'restringir_ia', v_turma.restringir_ia,
    'modo_prova', v_turma.modo_prova,
    'permitir_calculadora', v_turma.permitir_calculadora,
    'mao_levantada', v_aluno.mao_levantada_em is not null,
    'agora', now()
  );
end;
$$;

-- ─────────────────────────────────────────────────────────────
-- 4. PEDIDO DE AJUDA E TURMAS DO ALUNO
-- ─────────────────────────────────────────────────────────────
create or replace function public.levantar_mao(p_turma uuid, p_levantada boolean)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.alunos
     set mao_levantada_em = case when p_levantada then coalesce(mao_levantada_em, now()) end
   where turma_id = p_turma
     and user_id = (select auth.uid())
     and estado <> 'offline';
$$;

create or replace function public.minhas_turmas()
returns table (
  out_turma_id      uuid,
  out_nome          text,
  out_codigo        text,
  out_professor     text,
  out_mesa          text,
  out_sessao_ativa  boolean,
  out_modo_prova    boolean,
  out_restringir_ia boolean,
  out_iniciada_em   timestamptz,
  out_termina_em    timestamptz,
  out_encerrada_em  timestamptz,
  out_ultimo_sinal  timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select t.id, t.nome,
         case when t.sessao_ativa then t.codigo end,
         coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
                  nullif(btrim(u.raw_user_meta_data ->> 'name'), ''), 'Professor'),
         a.mesa,
         t.sessao_ativa and (t.termina_em is null or t.termina_em > now()),
         t.modo_prova, t.restringir_ia, t.iniciada_em, t.termina_em, t.encerrada_em, a.ultimo_sinal
    from public.alunos a
    join public.turmas t on t.id = a.turma_id
    left join auth.users u on u.id = t.professor_id
   where a.user_id = (select auth.uid())
   order by t.sessao_ativa desc, t.iniciada_em desc
   limit 100;
$$;

-- O aluno tira da sua lista uma turma já encerrada (o professor mantém o nome na dele)
create or replace function public.esquecer_turma(p_turma uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.alunos a
     set user_id = null
    from public.turmas t
   where a.turma_id = p_turma
     and a.user_id = (select auth.uid())
     and t.id = a.turma_id
     and not t.sessao_ativa;
$$;

-- ─────────────────────────────────────────────────────────────
-- 5. REGISTO DA SESSÃO
-- ─────────────────────────────────────────────────────────────
create table if not exists public.eventos (
  id         bigint generated always as identity primary key,
  turma_id   uuid not null references public.turmas (id) on delete cascade,
  aluno_id   uuid not null references public.alunos (id) on delete cascade,
  aluno_nome text not null,
  tipo       text not null check (tipo in
               ('entrou', 'saiu', 'saiu_supervisao', 'saiu_bloqueio', 'fora_da_app', 'sem_partilha', 'ia', 'ajuda')),
  detalhe    text,
  created_at timestamptz not null default now()
);

create index if not exists eventos_turma_idx on public.eventos (turma_id, created_at desc);
create index if not exists eventos_aluno_idx on public.eventos (aluno_id);

alter table public.eventos enable row level security;
revoke all on public.eventos from anon, authenticated;
grant select on public.eventos to authenticated;

do $$
begin
  create policy "Professores da turma leem o registo"
    on public.eventos for select to authenticated
    using (public.e_professor_da_turma(turma_id));
exception
  when duplicate_object then null;
end;
$$;

-- Quem está desligado não tem IA aberta nem a mão levantada
create or replace function public.limpar_aluno_desligado()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.estado = 'offline' then
    new.ia_detetada := null;
    new.mao_levantada_em := null;
  end if;
  return new;
end;
$$;

create or replace trigger alunos_limpar_desligado
  before update on public.alunos
  for each row execute function public.limpar_aluno_desligado();

create or replace function public.registar_evento()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tipo    text;
  v_detalhe text;
begin
  if old.estado = 'offline' and new.estado <> 'offline' then
    v_tipo := 'entrou';
  elsif old.estado <> 'offline' and new.estado = 'offline' then
    if not exists (select 1 from public.turmas t where t.id = new.turma_id and t.sessao_ativa) then
      return null; -- foi a sessão que acabou
    end if;
    v_tipo := case when new.motivo_alerta = 'Saiu da supervisão' then 'saiu_supervisao' else 'saiu' end;
  elsif new.ia_detetada is not null and new.ia_detetada is distinct from old.ia_detetada then
    v_tipo := 'ia';
    v_detalhe := new.ia_detetada;
  elsif new.mao_levantada_em is not null and old.mao_levantada_em is null then
    v_tipo := 'ajuda';
  elsif new.motivo_alerta is distinct from old.motivo_alerta and new.motivo_alerta is not null and new.ia_detetada is null then
    v_tipo := case
      when new.motivo_alerta = 'Saiu do ecrã de bloqueio' then 'saiu_bloqueio'
      when new.motivo_alerta = 'Sem partilha de ecrã' then 'sem_partilha'
      else 'fora_da_app'
    end;
  end if;

  if v_tipo is not null then
    insert into public.eventos (turma_id, aluno_id, aluno_nome, tipo, detalhe)
    values (new.turma_id, new.id, new.nome, v_tipo, v_detalhe);
  end if;
  return null;
end;
$$;

create or replace trigger alunos_registar_evento
  after update on public.alunos
  for each row execute function public.registar_evento();

-- O painel recebe ao vivo os eventos e as mudanças da turma (ex.: o servidor encerrou a sessão)
do $$
begin
  alter publication supabase_realtime add table public.eventos;
exception
  when duplicate_object then null;
end;
$$;

do $$
begin
  alter publication supabase_realtime add table public.turmas;
exception
  when duplicate_object then null;
end;
$$;

-- ─────────────────────────────────────────────────────────────
-- 6. PERMISSÕES
-- ─────────────────────────────────────────────────────────────
revoke all on function public.preparar_sessao() from public, anon, authenticated;
revoke all on function public.desligar_alunos() from public, anon, authenticated;
revoke all on function public.limpar_aluno_desligado() from public, anon, authenticated;
revoke all on function public.registar_evento() from public, anon, authenticated;
revoke all on function public.encerrar_sessoes_expiradas() from public, anon, authenticated;
revoke all on function public.hora_do_servidor() from public, anon;
revoke all on function public.definir_tempo(uuid, integer, boolean) from public, anon;
revoke all on function public.continuar_sessao(uuid) from public, anon;
revoke all on function public.batimento(uuid, boolean, boolean, text) from public, anon;
revoke all on function public.levantar_mao(uuid, boolean) from public, anon;
revoke all on function public.minhas_turmas() from public, anon;
revoke all on function public.esquecer_turma(uuid) from public, anon;
grant execute on function public.hora_do_servidor() to authenticated;
grant execute on function public.definir_tempo(uuid, integer, boolean) to authenticated;
grant execute on function public.continuar_sessao(uuid) to authenticated;
grant execute on function public.batimento(uuid, boolean, boolean, text) to authenticated;
grant execute on function public.levantar_mao(uuid, boolean) to authenticated;
grant execute on function public.minhas_turmas() to authenticated;
grant execute on function public.esquecer_turma(uuid) to authenticated;

-- ─────────────────────────────────────────────────────────────
-- 7. TAREFAS AUTOMÁTICAS (pg_cron)
-- ─────────────────────────────────────────────────────────────
create extension if not exists pg_cron;

select cron.schedule('argus-encerrar-expiradas', '* * * * *', 'select public.encerrar_sessoes_expiradas()');
select cron.schedule('argus-limpar-eventos', '17 3 * * *',
  $$delete from public.eventos where created_at < now() - interval '30 days'$$);
