import { $ } from "./ui"

/**
 * Calcula uma expressão escrita pelo aluno: + − × ÷ ^ √ % π e parênteses, com vírgula ou ponto decimal.
 * Analisador próprio (sem eval). Lança erro se a expressão estiver incompleta ou for inválida.
 */
export function calculate(input: string): number {
  const tokens = input.replace(/\s/g, "").replace(/,/g, ".").match(/\d+\.?\d*|\.\d+|[-+−×*÷/^√%π()]|./g) ?? []
  let i = 0
  const peek = () => tokens[i]
  const fail = (): never => {
    throw new Error("Expressão inválida")
  }

  function sum(): number {
    let value = product()
    while (peek() === "+" || peek() === "-" || peek() === "−") value = tokens[i++] === "+" ? value + product() : value - product()
    return value
  }
  function product(): number {
    let value = unary()
    for (;;) {
      const op = peek()
      if (op === "×" || op === "*") {
        i++
        value *= unary()
      } else if (op === "÷" || op === "/") {
        i++
        value /= unary()
      } else if (op === "(" || op === "π" || op === "√") {
        value *= unary() // multiplicação implícita: 2π, 3(4+1)
      } else return value
    }
  }
  function unary(): number {
    if (peek() === "-" || peek() === "−") {
      i++
      return -unary()
    }
    return power()
  }
  function power(): number {
    const base = postfix()
    if (peek() !== "^") return base
    i++
    return base ** unary()
  }
  function postfix(): number {
    let value = atom()
    while (peek() === "%") {
      i++
      value /= 100
    }
    return value
  }
  function atom(): number {
    const token = tokens[i++]
    if (token === undefined) return fail()
    if (token === "(") {
      const value = sum()
      if (tokens[i++] !== ")") fail()
      return value
    }
    if (token === "√") return Math.sqrt(atom())
    if (token === "π") return Math.PI
    return /^[\d.]+$/.test(token) ? Number(token) : fail()
  }

  const result = sum()
  if (i < tokens.length || !Number.isFinite(result)) fail()
  return result
}

/** 0.1+0.2 → «0,3» */
export function formatResult(value: number) {
  return String(Number(value.toPrecision(12))).replace(".", ",")
}

const KEYS = ["C", "(", ")", "⌫", "√", "^", "%", "÷", "7", "8", "9", "×", "4", "5", "6", "−", "1", "2", "3", "+", "π", "0", ",", "="]
const LABELS: Record<string, string> = { C: "Limpar", "⌫": "Apagar o último", "√": "Raiz quadrada", "^": "Potência", "=": "Calcular" }

export function mountCalculator(parent: HTMLElement) {
  parent.innerHTML = `<div class="calc">
      <input class="calc-input" aria-label="Expressão" autocomplete="off" spellcheck="false" placeholder="0" />
      <output class="calc-result" aria-live="polite">&nbsp;</output>
      <div class="calc-keys">${KEYS.map(
        (k) => `<button type="button" data-key="${k}" class="${/[\d,]/.test(k) ? "" : k === "=" ? "equals" : "op"}" ${LABELS[k] ? `aria-label="${LABELS[k]}"` : ""}>${k}</button>`,
      ).join("")}</div>
    </div>`
  const input = $<HTMLInputElement>(".calc-input", parent)
  const output = $<HTMLOutputElement>(".calc-result", parent)

  const preview = () => {
    try {
      output.textContent = input.value ? `= ${formatResult(calculate(input.value))}` : "\u00a0"
    } catch {
      output.textContent = "\u00a0"
    }
  }
  const solve = () => {
    if (!input.value) return
    try {
      input.value = formatResult(calculate(input.value))
      output.textContent = "\u00a0"
    } catch {
      output.textContent = "Conta incompleta ou impossível"
    }
  }
  input.oninput = preview
  input.onkeydown = (event) => {
    if (event.key !== "Enter") return
    event.preventDefault()
    solve()
  }
  $(".calc-keys", parent).onclick = (event) => {
    const key = (event.target as HTMLElement).closest("button")?.dataset.key
    if (!key) return
    if (key === "=") solve()
    else {
      if (key === "C") input.value = ""
      else if (key === "⌫") input.value = input.value.slice(0, -1)
      else input.value += key
      preview()
    }
    input.focus()
  }
}
