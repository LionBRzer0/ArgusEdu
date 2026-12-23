import { cn } from "@/lib/utils"

/** O olho de Argos em forma de pena de pavão. */
export function EyeMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <path fill="#0f766e" d="M16 1C24 7 30 13 30 20a14 11 0 0 1-28 0C2 13 8 7 16 1Z" />
      <path fill="#5eead4" d="M16 7c5.5 4 9.5 8 9.5 13a9.5 7.5 0 0 1-19 0C6.5 15 10.5 11 16 7Z" />
      <circle cx="16" cy="20" r="6" fill="#0c1a20" />
      <circle cx="18" cy="18" r="1.8" fill="#fcd34d" />
    </svg>
  )
}

export function BrandMark({ className, size = "md" }: { className?: string; size?: "md" | "lg" }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <EyeMark className={size === "lg" ? "size-10" : "size-8"} />
      <span className={cn("font-display font-semibold tracking-tight", size === "lg" ? "text-2xl" : "text-lg")}>ArgusEdu</span>
    </div>
  )
}

export function GoogleIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.1A6.6 6.6 0 0 1 5.5 12c0-.73.13-1.44.34-2.1V7.06H2.18A11 11 0 0 0 1 12c0 1.78.43 3.45 1.18 4.94l3.66-2.84z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.3 9.14 5.38 12 5.38z"
      />
    </svg>
  )
}
