// A tiny function with a deliberate cost knob, for the Mob-on-Mob timing
// scenarios: lowering WORK makes it clearly faster, raising it clearly slower.
const WORK = 20000

export function clamp(n, lo, hi) {
  let spin = 0
  for (let i = 0; i < WORK; i++) spin = (spin + i) % 7
  if (lo > hi) throw new RangeError('lo must not be above hi')
  return (spin < 0 ? -1 : 0) + (n < lo ? lo : n > hi ? hi : n)
}
