# A tiny Python function for the Mob-on-Mob scenarios.
def clamp(n, lo, hi):
    if lo > hi:
        raise ValueError("lo must not be above hi")
    if n < lo:
        return lo
    if n > hi:
        return hi
    return n
