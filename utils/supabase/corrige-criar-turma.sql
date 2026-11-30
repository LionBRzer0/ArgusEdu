-- ArgusEdu · corrige "A sua conta não está registada como professor" ao criar turma
-- (para quem já executou papeis-chat.sql antes desta correção). Pode ser repetido.

drop policy if exists "Professores veem as suas turmas" on public.turmas;
create policy "Professores veem as suas turmas"
  on public.turmas for select to authenticated
  using (
    (professor_id = (select auth.uid()) and public.e_professor())
    or public.e_professor_da_turma(id)
  );

drop policy if exists "Professores alteram as suas turmas" on public.turmas;
create policy "Professores alteram as suas turmas"
  on public.turmas for update to authenticated
  using ((professor_id = (select auth.uid()) and public.e_professor()) or public.e_professor_da_turma(id))
  with check ((professor_id = (select auth.uid()) and public.e_professor()) or public.e_professor_da_turma(id));
