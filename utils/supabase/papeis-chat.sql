-- ArgusEdu · papéis (professor/aluno), professores convidados, chat e partilha obrigatória
-- Execute no SQL Editor DEPOIS de schema.sql, entrada-alunos.sql e comandos.sql
-- (inclui o conteúdo de foco-alunos.sql, por isso esse já não é preciso).
-- Pode ser executado mais de uma vez.
--
-- Resumo:
--   1. `perfis`: cada conta é professor OU aluno (escolhido no 1.º login, pode trocar no perfil).
--   2. Professores convidados: cada turma tem um `codigo_professor`; outro professor entra com ele
--      e passa a gerir a turma (fica em `turma_professores`).
--   3. Regras de acesso (RLS) atualizadas: só contas de professor criam/gerem turmas; só alunos entram.
--   4. Partilha de ecrã obrigatória: o estado do aluno passa a juntar partilha + foco da janela.
--   5. `mensagens`: chat da turma e conversas privadas aluno ↔ professores, guardadas.
--   6. Canais de Realtime privados (se os usar) aceitam professores convidados e o ecrã do professor.

-- ─────────────────────────────────────────────────────────────
-- 1. PERFIS
-- ─────────────────────────────────────────────────────────────
create table if not exists public.perfis (
  user_id       uuid primary key references auth.users (id) on delete cascade,
  papel         text not null check (papel in ('professor', 'aluno')),
  atualizado_em timestamptz not null default now()
);

alter table public.perfis enable row level security;
grant select on public.perfis to authenticated;

drop policy if exists "Cada utilizador lê o seu perfil" on public.perfis;
create policy "Cada utilizador lê o seu perfil"
  on public.perfis for select to authenticated
  using (user_id = (select auth.uid()));

-- Quem já criou turmas fica registado como professor
insert into public.perfis (user_id, papel)
select distinct t.professor_id, 'professor' from public.turmas t
on conflict (user_id) do nothing;

create or replace function public.meu_papel()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select p.papel from public.perfis p where p.user_id = auth.uid();
$$;

create or replace function public.e_professor()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.perfis p where p.user_id = auth.uid() and p.papel = 'professor');
$$;

-- Define (ou troca) o papel da conta
create or replace function public.definir_papel(p_papel text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Inicie sessão primeiro.' using errcode = '28000';
  end if;
  if p_papel is null or p_papel not in ('professor', 'aluno') then
    raise exception 'Papel inválido.' using errcode = '22023';
  end if;

  -- Quem passa a professor deixa de estar ligado como aluno nas salas
  if p_papel = 'professor' then
    update public.alunos
       set estado = 'offline', janela_ativa = 'Desconectado', ecra = '', bloqueado = false,
           motivo_alerta = null, processos = '[]'::jsonb
     where user_id = v_uid;
  end if;

  insert into public.perfis (user_id, papel)
  values (v_uid, p_papel)
  on conflict (user_id) do update set papel = excluded.papel, atualizado_em = now();

  return p_papel;
end;
$$;

revoke all on function public.meu_papel() from public, anon;
revoke all on function public.e_professor() from public, anon;
revoke all on function public.definir_papel(text) from public, anon;
grant execute on function public.meu_papel() to authenticated;
grant execute on function public.e_professor() to authenticated;
grant execute on function public.definir_papel(text) to authenticated;

-- ─────────────────────────────────────────────────────────────
-- 2. PROFESSORES CONVIDADOS
-- ─────────────────────────────────────────────────────────────
alter table public.turmas add column if not exists codigo_professor text;

update public.turmas
   set codigo_professor = 'P-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6))
 where codigo_professor is null;

alter table public.turmas
  alter column codigo_professor set default 'P-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6)),
  alter column codigo_professor set not null;

create unique index if not exists turmas_codigo_professor_key on public.turmas (codigo_professor);

create table if not exists public.turma_professores (
  turma_id   uuid not null references public.turmas (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (turma_id, user_id)
);

alter table public.turma_professores enable row level security;
grant select, delete on public.turma_professores to authenticated;

-- Professor da turma (dono ou convidado), com a conta em modo professor
create or replace function public.e_professor_da_turma(p_turma uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.e_professor() and (
    exists (select 1 from public.turmas t where t.id = p_turma and t.professor_id = auth.uid())
    or exists (select 1 from public.turma_professores tp where tp.turma_id = p_turma and tp.user_id = auth.uid())
  );
$$;

revoke all on function public.e_professor_da_turma(uuid) from public, anon;
grant execute on function public.e_professor_da_turma(uuid) to authenticated;

drop policy if exists "Professores da turma veem os convidados" on public.turma_professores;
create policy "Professores da turma veem os convidados"
  on public.turma_professores for select to authenticated
  using (public.e_professor_da_turma(turma_id));

drop policy if exists "Dono remove convidados ou convidado sai" on public.turma_professores;
create policy "Dono remove convidados ou convidado sai"
  on public.turma_professores for delete to authenticated
  using (
    user_id = (select auth.uid())
    or exists (select 1 from public.turmas t where t.id = turma_id and t.professor_id = (select auth.uid()))
  );

-- Entrar numa turma de outro professor com o código de professor
create or replace function public.entrar_como_professor(p_codigo text)
returns table (out_turma_id uuid, out_turma_nome text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_turma public.turmas%rowtype;
begin
  if v_uid is null then
    raise exception 'Inicie sessão primeiro.' using errcode = '28000';
  end if;
  if not public.e_professor() then
    raise exception 'Só contas de professor podem usar o código de professor.' using errcode = '42501';
  end if;

  select * into v_turma
    from public.turmas t
   where upper(regexp_replace(t.codigo_professor, '[^A-Za-z0-9]', '', 'g'))
       = upper(regexp_replace(coalesce(p_codigo, ''), '[^A-Za-z0-9]', '', 'g'));
  if not found then
    raise exception 'Código de professor inválido.' using errcode = 'P0002';
  end if;

  if v_turma.professor_id <> v_uid then
    insert into public.turma_professores (turma_id, user_id)
    values (v_turma.id, v_uid)
    on conflict do nothing;
  end if;

  return query select v_turma.id, v_turma.nome;
end;
$$;

revoke all on function public.entrar_como_professor(text) from public, anon;
grant execute on function public.entrar_como_professor(text) to authenticated;

-- ─────────────────────────────────────────────────────────────
-- 3. REGRAS DE ACESSO DAS TURMAS E ALUNOS
-- ─────────────────────────────────────────────────────────────
drop policy if exists "Professor gere as suas turmas" on public.turmas;
drop policy if exists "Professores veem as suas turmas" on public.turmas;
drop policy if exists "Professor cria turmas" on public.turmas;
drop policy if exists "Professores alteram as suas turmas" on public.turmas;
drop policy if exists "Dono apaga a turma" on public.turmas;

-- O dono é verificado pela própria linha: ao criar uma turma (insert ... returning) a linha nova
-- ainda não é visível para a consulta dentro de e_professor_da_turma.
create policy "Professores veem as suas turmas"
  on public.turmas for select to authenticated
  using (
    (professor_id = (select auth.uid()) and public.e_professor())
    or public.e_professor_da_turma(id)
  );

create policy "Professor cria turmas"
  on public.turmas for insert to authenticated
  with check (professor_id = (select auth.uid()) and public.e_professor());

create policy "Professores alteram as suas turmas"
  on public.turmas for update to authenticated
  using ((professor_id = (select auth.uid()) and public.e_professor()) or public.e_professor_da_turma(id))
  with check ((professor_id = (select auth.uid()) and public.e_professor()) or public.e_professor_da_turma(id));

create policy "Dono apaga a turma"
  on public.turmas for delete to authenticated
  using (professor_id = (select auth.uid()) and public.e_professor());

-- O dono da turma não pode ser trocado (nem por um professor convidado)
create or replace function public.impedir_troca_de_dono()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.professor_id is distinct from old.professor_id then
    raise exception 'Não é possível mudar o dono da turma.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists turmas_impedir_troca_de_dono on public.turmas;
create trigger turmas_impedir_troca_de_dono
  before update on public.turmas
  for each row execute function public.impedir_troca_de_dono();

drop policy if exists "Professor gere os alunos das suas turmas" on public.alunos;
drop policy if exists "Professores gerem os alunos das suas turmas" on public.alunos;
create policy "Professores gerem os alunos das suas turmas"
  on public.alunos for all to authenticated
  using (public.e_professor_da_turma(turma_id))
  with check (public.e_professor_da_turma(turma_id));

-- ─────────────────────────────────────────────────────────────
-- 4. ESTADO DO ALUNO: PARTILHA OBRIGATÓRIA + FOCO DA JANELA
-- ─────────────────────────────────────────────────────────────
alter table public.alunos add column if not exists partilha_ativa boolean not null default false;
alter table public.alunos add column if not exists janela_focada boolean not null default true;

-- Entrar na turma: só contas de aluno. Começa sem partilha (o cartão fica em alerta até partilhar).
drop function if exists public.entrar_na_turma(text);

create function public.entrar_na_turma(p_codigo text)
returns table (
  out_turma_id   uuid,
  out_turma_nome text,
  out_aluno_id   uuid,
  out_aluno_nome text,
  out_mesa       text,
  out_bloqueado  boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := auth.uid();
  v_email      text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_nome       text := coalesce(
                         nullif(btrim(auth.jwt() -> 'user_metadata' ->> 'full_name'), ''),
                         nullif(btrim(auth.jwt() -> 'user_metadata' ->> 'name'), ''),
                         nullif(auth.jwt() ->> 'email', ''),
                         'Aluno'
                       );
  v_turma      public.turmas%rowtype;
  v_aluno      public.alunos%rowtype;
  v_ok         boolean;
  v_i          int := 0;
  v_mesa       text;
  v_constraint text;
begin
  if v_uid is null then
    raise exception 'Inicie sessão para entrar numa turma.' using errcode = '28000';
  end if;
  if public.e_professor() then
    raise exception 'Esta conta está como professor. Mude para aluno no perfil para entrar em turmas.' using errcode = '42501';
  end if;

  select * into v_turma
    from public.turmas t
   where replace(t.codigo, '-', '') = upper(regexp_replace(coalesce(p_codigo, ''), '[^A-Za-z0-9]', '', 'g'))
     and t.sessao_ativa;
  if not found then
    raise exception 'Código inválido ou sessão já terminada.' using errcode = 'P0002';
  end if;

  select * into v_aluno
    from public.alunos a
   where a.turma_id = v_turma.id and a.user_id = v_uid;
  v_ok := found;

  if not v_ok and v_email <> '' then
    select * into v_aluno
      from public.alunos a
     where a.turma_id = v_turma.id and a.user_id is null and lower(a.email) = v_email
     limit 1;
    v_ok := found;
    if v_ok then
      update public.alunos set user_id = v_uid where id = v_aluno.id;
    end if;
  end if;

  if not v_ok then
    loop
      if v_i > 500 then
        raise exception 'Não há mesas livres nesta turma.' using errcode = 'P0001';
      end if;
      v_mesa := chr(65 + v_i / 4) || ((v_i % 4) + 1)::text;

      if not exists (select 1 from public.alunos a where a.turma_id = v_turma.id and a.mesa = v_mesa) then
        begin
          insert into public.alunos (turma_id, user_id, nome, email, mesa)
          values (v_turma.id, v_uid, v_nome, nullif(v_email, ''), v_mesa)
          returning * into v_aluno;
          exit;
        exception when unique_violation then
          get stacked diagnostics v_constraint = constraint_name;
          if v_constraint is distinct from 'alunos_turma_id_mesa_key' then
            raise;
          end if;
        end;
      end if;

      v_i := v_i + 1;
    end loop;
  end if;

  update public.alunos
     set estado = 'alert',
         motivo_alerta = 'Sem partilha de ecrã',
         janela_ativa = 'Ligado — sem partilha de ecrã',
         partilha_ativa = false,
         janela_focada = true,
         ecra = ''
   where id = v_aluno.id
  returning * into v_aluno;

  return query select v_turma.id, v_turma.nome, v_aluno.id, v_aluno.nome, v_aluno.mesa, v_aluno.bloqueado;
end;
$$;

revoke all on function public.entrar_na_turma(text) from public, anon;
grant execute on function public.entrar_na_turma(text) to authenticated;

-- O aluno começa/para de partilhar o ecrã
create or replace function public.definir_partilha(p_ativa boolean)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.alunos
     set partilha_ativa = p_ativa,
         janela_ativa   = case when p_ativa then 'A partilhar o ecrã' else 'Ligado — sem partilha de ecrã' end,
         estado         = case when not p_ativa or not janela_focada then 'alert' else 'online' end,
         motivo_alerta  = case when not p_ativa then 'Sem partilha de ecrã'
                               when not janela_focada then 'Saiu da janela do ArgusEdu'
                               else null end
   where user_id = (select auth.uid())
     and estado <> 'offline';
$$;

-- A janela do ArgusEdu ganhou/perdeu o foco
create or replace function public.definir_foco(p_focado boolean)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.alunos
     set janela_focada = p_focado,
         estado        = case when not partilha_ativa or not p_focado then 'alert' else 'online' end,
         motivo_alerta = case when not partilha_ativa then 'Sem partilha de ecrã'
                              when not p_focado then 'Saiu da janela do ArgusEdu'
                              else null end
   where user_id = (select auth.uid())
     and estado <> 'offline';
$$;

create or replace function public.sair_da_turma()
returns void
language sql
security definer
set search_path = ''
as $$
  update public.alunos
     set estado = 'offline',
         janela_ativa = 'Desconectado',
         ecra = '',
         bloqueado = false,
         motivo_alerta = null,
         processos = '[]'::jsonb,
         partilha_ativa = false,
         janela_focada = true
   where user_id = (select auth.uid());
$$;

revoke all on function public.definir_partilha(boolean) from public, anon;
revoke all on function public.definir_foco(boolean) from public, anon;
revoke all on function public.sair_da_turma() from public, anon;
grant execute on function public.definir_partilha(boolean) to authenticated;
grant execute on function public.definir_foco(boolean) to authenticated;
grant execute on function public.sair_da_turma() to authenticated;

-- ─────────────────────────────────────────────────────────────
-- 5. CHAT
-- ─────────────────────────────────────────────────────────────
-- aluno_id NULL = chat de toda a turma; preenchido = conversa privada desse aluno com os professores
create table if not exists public.mensagens (
  id          uuid primary key default gen_random_uuid(),
  turma_id    uuid not null references public.turmas (id) on delete cascade,
  aluno_id    uuid references public.alunos (id) on delete cascade,
  autor_id    uuid default auth.uid() references auth.users (id) on delete set null,
  autor_nome  text not null default '',
  autor_papel text not null default 'aluno' check (autor_papel in ('professor', 'aluno')),
  texto       text not null check (char_length(btrim(texto)) between 1 and 1000),
  created_at  timestamptz not null default now()
);

create index if not exists mensagens_turma_idx on public.mensagens (turma_id, created_at);

alter table public.mensagens enable row level security;
grant select, insert on public.mensagens to authenticated;

-- Quem pode ler/escrever numa conversa: professores da turma; o aluno no chat da turma e na sua conversa privada
create or replace function public.pode_usar_chat(p_turma uuid, p_aluno uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.e_professor_da_turma(p_turma)
      or exists (
        select 1 from public.alunos a
         where a.turma_id = p_turma
           and a.user_id = auth.uid()
           and (p_aluno is null or p_aluno = a.id)
      );
$$;

revoke all on function public.pode_usar_chat(uuid, uuid) from public, anon;
grant execute on function public.pode_usar_chat(uuid, uuid) to authenticated;

-- O autor, o nome e o papel vêm sempre da sessão (não se pode fingir ser o professor)
create or replace function public.preencher_autor_mensagem()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.autor_id := auth.uid();
  new.autor_nome := coalesce(
    nullif(btrim(auth.jwt() -> 'user_metadata' ->> 'full_name'), ''),
    nullif(btrim(auth.jwt() -> 'user_metadata' ->> 'name'), ''),
    nullif(auth.jwt() ->> 'email', ''),
    'Utilizador'
  );
  new.autor_papel := case when public.e_professor_da_turma(new.turma_id) then 'professor' else 'aluno' end;
  new.texto := btrim(new.texto);
  new.created_at := now();
  return new;
end;
$$;

drop trigger if exists mensagens_preencher_autor on public.mensagens;
create trigger mensagens_preencher_autor
  before insert on public.mensagens
  for each row execute function public.preencher_autor_mensagem();

drop policy if exists "Participantes leem o chat" on public.mensagens;
create policy "Participantes leem o chat"
  on public.mensagens for select to authenticated
  using (public.pode_usar_chat(turma_id, aluno_id));

drop policy if exists "Participantes escrevem no chat" on public.mensagens;
create policy "Participantes escrevem no chat"
  on public.mensagens for insert to authenticated
  with check (public.pode_usar_chat(turma_id, aluno_id));

do $$
begin
  alter publication supabase_realtime add table public.mensagens;
exception
  when duplicate_object then null;
end;
$$;

-- ─────────────────────────────────────────────────────────────
-- 6. CANAIS DE REALTIME PRIVADOS (só têm efeito se executou realtime-privado.sql)
-- ─────────────────────────────────────────────────────────────
--   sala-ao-vivo:cmd:<turma>        professores da turma: ouvem e enviam | alunos: só ouvem
--   sala-ao-vivo:<turma>:aula       ecrã do professor: professores e alunos da turma
--   sala-ao-vivo:<turma>:<aluno>    professores da turma e o próprio aluno
create or replace function public.sala_ao_vivo_autorizado(p_topic text, p_enviar boolean)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_uid   uuid := auth.uid();
  v_parts text[] := string_to_array(coalesce(p_topic, ''), ':');
  v_turma uuid;
  v_aluno uuid;
begin
  if v_uid is null or v_parts[1] is distinct from 'sala-ao-vivo' then
    return false;
  end if;

  if v_parts[2] = 'cmd' then
    if v_parts[3] is null or v_parts[3] !~ v_uuid then
      return false;
    end if;
    v_turma := v_parts[3]::uuid;
    if public.e_professor_da_turma(v_turma) then
      return true;
    end if;
    return (not p_enviar) and exists (
      select 1 from public.alunos a where a.turma_id = v_turma and a.user_id = v_uid
    );
  end if;

  if v_parts[2] is null or v_parts[2] !~ v_uuid or v_parts[3] is null then
    return false;
  end if;
  v_turma := v_parts[2]::uuid;

  if v_parts[3] = 'aula' then
    return public.e_professor_da_turma(v_turma)
        or exists (select 1 from public.alunos a where a.turma_id = v_turma and a.user_id = v_uid);
  end if;

  if v_parts[3] !~ v_uuid then
    return false;
  end if;
  v_aluno := v_parts[3]::uuid;

  return public.e_professor_da_turma(v_turma)
      or exists (select 1 from public.alunos a where a.id = v_aluno and a.turma_id = v_turma and a.user_id = v_uid);
end;
$$;

revoke all on function public.sala_ao_vivo_autorizado(text, boolean) from public, anon;
grant execute on function public.sala_ao_vivo_autorizado(text, boolean) to authenticated;
