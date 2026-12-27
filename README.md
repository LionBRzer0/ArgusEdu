# ArgusEdu

Supervisão de provas em laboratório, em dois módulos ligados ao mesmo Supabase:

| Módulo | Pasta | Quem usa | O que faz |
| --- | --- | --- | --- |
| Painel do professor | raiz (Next.js, Vercel) | Professor | Cria sessões, mostra código/QR, vê o estado e o ecrã dos alunos em tempo real, envia avisos e o link da prova, bloqueia ecrãs e encerra a sessão. |
| App do aluno | `student-app/` (Electron, Windows) | Aluno | Login Google, menu com as turmas, notas e estudo, consentimento, sala em ecrã inteiro com ferramentas (tempo, perguntas, notas, calculadora), partilha do ecrã. O aluno sai quando quiser e o professor é avisado. |

## 1. Supabase

1. Execute no SQL Editor, por esta ordem: `utils/supabase/schema.sql`, `entrada-alunos.sql`, `comandos.sql`, `foco-alunos.sql`, `papeis-chat.sql`, `corrige-criar-turma.sql`, `app-desktop.sql`, `tempo-ia.sql` (opcional: `realtime-privado.sql`, recomendado com alunos reais).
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
NEXT_PUBLIC_STUDENT_APP_URL=https://...    # só se o .exe não estiver nas Releases do GitHub
METERED_DOMAIN=... / METERED_API_KEY=...   # TURN para o ecrã ao vivo entre redes diferentes
```

```
pnpm install
pnpm dev
```

- **Duração:** escolhe-se ao iniciar. Quem encerra é o servidor (`termina_em`, com `pg_cron` a cada minuto e no batimento dos alunos), por isso funciona com o painel fechado. A 5 minutos do fim o painel oferece mais tempo.
- **Sem fim marcado:** de 45 em 45 minutos o painel pergunta se quer encerrar. Com o painel fechado ninguém responde e a sessão continua aberta.
- **Bloquear IA:** os sites de IA não abrem na app do aluno; se ele abrir uma ferramenta no PC, o professor recebe só o nome dela.
- **Registo:** entradas, saídas, avisos e pedidos de ajuda ficam em `eventos`, só para os professores da turma, e são apagados ao fim de 30 dias.
- **`/descarregar`:** página para enviar aos alunos. Usa o ficheiro `ArgusEdu-Aluno.exe` da última Release do GitHub: para publicar uma versão nova basta mudar `version` em `student-app/package.json` e integrar no `main` (`.github/workflows/publicar-app-aluno.yml` gera e publica o ficheiro).

## 3. App do aluno (Windows)

Configuração em `student-app/.env` (ver `student-app/.env.example`). Sem esse ficheiro, o build usa os `NEXT_PUBLIC_*` do `.env.local` do painel.

```
pnpm student:install      # uma vez
pnpm student:dev          # corre a app
pnpm student:build:win    # gera o instalador e o .exe único (ArgusEdu-Aluno.exe) em student-app/release/
```

O `.exe` portátil compila em Windows ou Linux (testado no Linux).

### O que o aluno tem

- **Menu inicial:** turmas onde já entrou (as abertas entram com um clique), detalhe de cada turma, notas, temporizador de estudo, tarefas, aparência e tamanho do texto. Aqui nada é partilhado.
- **Na sala:** tempo que falta (com a hora do servidor e avisos aos 10, 5 e 1 minutos), levantar a mão, perguntas privadas ao professor, páginas enviadas, lista de questões feitas/para rever, notas e calculadora (o professor pode desligá-la).
- Notas, tarefas e questões ficam só no computador do aluno. Cada sessão começa com as notas em branco.
- **Fim automático:** quem encerra é o servidor. Sem rede, a app para de transmitir sozinha 1 minuto depois da hora.

### Bloqueio de IA

Só com `restringir_ia` ligado e a sessão a decorrer. A app não abre sites de IA na página da prova e, de 5 em 5 segundos, compara localmente os títulos das janelas abertas com a lista de `src/shared/ai.ts`. O professor recebe só o nome do serviço; o aluno vê o mesmo aviso e tem 20 s, ao ligar o bloqueio, para fechar o que já estava aberto. Limites: não vê separadores em segundo plano, janelas cujo título não diga o nome do serviço, nem o telemóvel.

### Modo exame transparente (não é spyware)

- **Consentimento antes de entrar:** o aluno vê o que é partilhado (o ecrã inteiro ao vivo, se está na janela da prova, se está ligado, nome e email), com quem (os professores da turma) e como sair. Só entra se aceitar. O ecrã não é gravado; fica um registo de entradas, saídas e avisos durante 30 dias. Câmara, microfone, ficheiros e teclado não são usados.
- **Sempre visível:** «O professor está a ver o seu ecrã» com um ponto vermelho enquanto transmite.
- **O aluno controla:** «Parar partilha» / «Partilhar ecrã», «Sair do bloqueio» no ecrã de bloqueio e «Sair da supervisão» sempre visível (fechar a janela faz o mesmo, com confirmação). Funciona sem rede e sem código.
- **O professor é avisado, não manda:** o cartão mostra «Sem partilha de ecrã», «Saiu do ecrã de bloqueio» ou «Saiu da supervisão» (com notificação). Sem rede, mostra «Sem sinal da app» ao fim de ~35 s.
- **Ao sair, para tudo:** a captura do ecrã termina, os canais fecham e o batimento para. Um batimento atrasado não volta a pôr o aluno online.
- Ecrã inteiro e o ecrã não adormece; fora do bloqueio não há kiosk, «sempre por cima», atalhos do sistema bloqueados nem roubo de foco. Só F5, Ctrl+R e as ferramentas de programador ficam desligadas (perdiam o estado da prova).
- **Quando o professor bloqueia o ecrã, o bloqueio é a sério:** kiosk por cima de tudo, outros monitores tapados, Alt+Tab, Win+D e afins engolidos e a janela volta à frente se perder o foco. A saída fácil está no próprio ecrã de bloqueio: «Sair do bloqueio» (liberta logo e avisa o professor) e «Sair da supervisão». Ctrl+Alt+Del e Win+L não dá para bloquear a partir de uma app.
- O aviso de saída fica no cartão do aluno até o professor o abrir, e a notificação só fecha quando o professor a fecha.
- Se o aluno sair sem rede, a app não diz que o professor foi avisado: guarda o aviso e envia-o quando a ligação voltar.
- A página da prova só navega dentro do site do link enviado pelo professor (com os seus subdomínios, ex.: docs.google.com e accounts.google.com). Para permitir outro site (ex.: o login da Microsoft), envie também esse link.
- Encerrar a sessão ou desbloquear só vale quando a **base de dados** o confirma; uma mensagem de Realtime falsificada não chega.
