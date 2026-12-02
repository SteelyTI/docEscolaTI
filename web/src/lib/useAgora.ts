import { useState } from 'react'

/** Instante em que a tela abriu: prazos são comparados sem ler o relógio durante a renderização. */
export function useAgora(): number {
  const [agora] = useState(() => Date.now())
  return agora
}
