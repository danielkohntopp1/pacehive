// Garante que um destino vindo da URL (?next=, ?redirect=, ?origin=) é um
// caminho interno do site. Bloqueia "//evil.com", "/\evil.com", "@evil.com",
// "https://evil.com" etc. — sem isso, `${origin}${next}` vira redirect aberto.
export function safePath(value: string | null | undefined, fallback: string): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return fallback
  try {
    const url = new URL(value, 'https://pacehive.invalid')
    if (url.origin !== 'https://pacehive.invalid') return fallback
    return url.pathname + url.search + url.hash
  } catch {
    return fallback
  }
}
