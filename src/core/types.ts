export type PositiveSize<N extends number> =
  number extends N
    ? number
    : `${N}` extends `-${string}` | '0' | `${string}.${string}`
      ? never
      : N;