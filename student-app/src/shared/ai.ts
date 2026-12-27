/**
 * Bloqueio de IA (só quando o professor o liga). A comparação é feita neste PC: o que sai daqui é
 * apenas o NOME do serviço, nunca o título da janela nem o endereço.
 */

type AiService = { name: string; hosts: string[]; titles: string[] }

export const AI_SERVICES: AiService[] = [
  { name: "ChatGPT", hosts: ["chatgpt.com", "chat.com", "openai.com"], titles: ["chatgpt", "chatgpt atlas"] },
  { name: "Gemini", hosts: ["gemini.google.com", "bard.google.com", "aistudio.google.com"], titles: ["gemini", "google gemini", "google ai studio"] },
  { name: "Copilot", hosts: ["copilot.microsoft.com", "copilot.cloud.microsoft", "m365.cloud.microsoft"], titles: ["copilot", "microsoft copilot", "microsoft 365 copilot"] },
  { name: "Claude", hosts: ["claude.ai", "claude.com"], titles: ["claude", "claude.ai"] },
  { name: "Perplexity", hosts: ["perplexity.ai"], titles: ["perplexity"] },
  { name: "DeepSeek", hosts: ["deepseek.com"], titles: ["deepseek"] },
  { name: "Grok", hosts: ["grok.com", "x.ai"], titles: ["grok"] },
  { name: "Meta AI", hosts: ["meta.ai"], titles: ["meta ai"] },
  { name: "Mistral", hosts: ["mistral.ai"], titles: ["le chat", "mistral ai", "le chat mistral"] },
  { name: "NotebookLM", hosts: ["notebooklm.google.com", "notebooklm.google"], titles: ["notebooklm"] },
  { name: "Poe", hosts: ["poe.com"], titles: ["poe"] },
  { name: "Character.AI", hosts: ["character.ai"], titles: ["character.ai"] },
  { name: "Duck.ai", hosts: ["duck.ai"], titles: ["duck.ai"] },
  { name: "HuggingChat", hosts: ["huggingface.co"], titles: ["huggingchat"] },
]

/** Endereço de um serviço de IA (o próprio site ou um subdomínio)? Devolve o nome do serviço. */
export function aiServiceForUrl(raw: string): string | null {
  let host: string
  try {
    host = new URL(raw).hostname.toLowerCase()
  } catch {
    return null
  }
  return AI_SERVICES.find((s) => s.hosts.some((h) => host === h || host.endsWith(`.${h}`)))?.name ?? null
}

/** Páginas SOBRE uma IA (artigos, vídeos, pesquisas) não contam como usá-la. */
const ABOUT_AI = /wikip|youtube|pesquisa google|google search|bing|duckduckgo|notícias|news/i

/**
 * Título de janela de um serviço de IA? Exige que uma das partes do título («ChatGPT - Google Chrome»)
 * seja exatamente o nome do serviço: «Claude Monet» ou «Constelação Gemini» não contam.
 */
export function aiServiceForTitle(title: string): string | null {
  const clean = title.replace(/[\u200b-\u200f\u2060\ufeff]/g, "").replace(/\u00a0/g, " ")
  if (ABOUT_AI.test(clean)) return null
  const parts = clean.split(/\s[-–—|·:]\s|:\s/).map((part) =>
    part
      .trim()
      .toLowerCase()
      .replace(/^\(\d+\)\s*/, "") // «(1) ChatGPT»
      .replace(/\s+(e mais|and) \d+ .*$/, ""), // Edge: «ChatGPT e mais 3 páginas», «ChatGPT and 3 more pages»
  )
  return AI_SERVICES.find((s) => s.titles.some((t) => parts.includes(t)))?.name ?? null
}
