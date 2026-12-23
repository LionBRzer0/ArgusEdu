# ArgusEdu

Supervisão de provas em laboratório, em dois módulos ligados ao mesmo Supabase:

| Módulo | Pasta | Quem usa | O que faz |
| --- | --- | --- | --- |
| Painel do professor | raiz (Next.js, Vercel) | Professor | Cria sessões, mostra código/QR, vê o estado e o ecrã dos alunos em tempo real, envia avisos e o link da prova, bloqueia ecrãs e encerra a sessão. |
| App do aluno | `student-app/` (Electron, Windows) | Aluno | Login Google, código da sala, modo exame (kiosk por cima de tudo), batimento + foco para o painel, partilha do ecrã, só sai quando o professor encerra. |

## 1. Supabase

1. Execute no SQL Editor, por esta ordem: `utils/supabase/schema.sql`, `entrada-alunos.sql`, `comandos.sql`, `foco-alunos.sql`, `papeis-chat.sql`, `corrige-criar-turma.sql`, `app-desktop.sql` (opcional: `realtime-privado.sql`, recomendado com alunos reais).
2. Authentication → URL Configuration → Redirect URLs, acrescente:
   - `https://<o-seu-painel>.vercel.app/auth/callback` e `http://localhost:3000/auth/callback` (painel)
   - `http://127.0.0.1:47615/auth/callback` (app do aluno)

## 2. Painel do professor

`.env.local`:

```
NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
# opcionais
NEXT_PUBLIC_REALTIME_PRIVATE=true          # depois de executar realtime-privado.sql
NEXT_PUBLIC_STUDENT_APP_URL=https://...    # onde os alunos descarregam o .exe
METERED_DOMAIN=... / METERED_API_KEY=...   # TURN para o ecrã ao vivo entre redes diferentes
```

```
pnpm install
pnpm dev
```

## 3. App do aluno (Windows)

Configuração em `student-app/.env` (ver `student-app/.env.example`). Sem esse ficheiro, o build usa os `NEXT_PUBLIC_*` do `.env.local` do painel.

```
pnpm student:install      # uma vez
pnpm student:dev          # corre a app
pnpm student:build:win    # gera o instalador e o .exe portátil em student-app/release/
```

O `.exe` portátil compila em Windows ou Linux (testado no Linux).

### O que o modo exame bloqueia (e o que não consegue)

- Janela em kiosk, por cima de tudo, sem barra de tarefas; outros monitores tapados a preto.
- Atalhos intercetados enquanto o exame está ativo: Alt+Tab, Alt+F4, Alt+Esc, Ctrl+Esc, Win+D/E/R/S/Tab, F11, F12, Ctrl+R/W/Q/N/T, Ctrl+Shift+I, Print Screen.
- Se a janela perder o foco ou for minimizada, volta à frente e o professor recebe um alerta.
- A página da prova só navega dentro do site do link enviado pelo professor (com os seus subdomínios, ex.: docs.google.com e accounts.google.com). Para permitir outro site (ex.: o login da Microsoft), envie também esse link.
- Sem rede há mais de 1 minuto, aparece «Sair com código do professor»: o professor escreve no computador do aluno o **código de saída** do painel (escondido até clicar).
- A app não fecha nem sai do kiosk até a **base de dados** confirmar que a sessão foi encerrada (ou que o aluno foi removido). Uma mensagem de Realtime falsificada não chega.
- **Não é possível bloquear a partir de uma app sem privilégios:** Ctrl+Alt+Del (e o Gestor de Tarefas), Win+L e o botão de energia. Se o aluno matar a app, o batimento para e o painel mostra «Sem sinal da app» em ~35 s. Para bloquear também isso é preciso uma conta de exame do Windows (Acesso Atribuído / política de grupo).
