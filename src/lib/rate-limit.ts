// Rate limiting simple - no invasivo, fácil de remover
//
// Limitación conocida: el contador vive en memoria del proceso, así que en un
// despliegue serverless el límite es best-effort por instancia, no global. Para
// un límite distribuido real hace falta un store compartido (Redis/Upstash o una
// tabla en Supabase). Se documenta en README en vez de simularlo.
const rateLimitMap = new Map<string, { count: number; resetTime: number }>();

const DEFAULT_LIMIT = 100; // requests
const DEFAULT_WINDOW_MS = 60000; // 1 minute
const SWEEP_THRESHOLD = 1000; // entradas antes de purgar vencidas

export interface RateLimitOptions {
  limit?: number;
  windowMs?: number;
}

export interface RateLimitResult {
  success: boolean;
  remaining: number;
  resetInMs: number;
}

/** Poda las ventanas vencidas para que el Map no crezca sin límite. */
function sweepExpired(now: number) {
  // `forEach` en vez de `for...of`: el target del proyecto no soporta
  // downlevelIteration para Map. Borrar durante el recorrido es seguro.
  rateLimitMap.forEach((record, key) => {
    if (now > record.resetTime) {
      rateLimitMap.delete(key);
    }
  });
}

export async function rateLimit(
  identifier: string,
  options: RateLimitOptions = {}
): Promise<RateLimitResult> {
  const limit = options.limit ?? DEFAULT_LIMIT;
  const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
  const now = Date.now();

  if (rateLimitMap.size > SWEEP_THRESHOLD) {
    sweepExpired(now);
  }

  const record = rateLimitMap.get(identifier);

  if (!record || now > record.resetTime) {
    rateLimitMap.set(identifier, { count: 1, resetTime: now + windowMs });
    return { success: true, remaining: limit - 1, resetInMs: windowMs };
  }

  if (record.count >= limit) {
    return { success: false, remaining: 0, resetInMs: record.resetTime - now };
  }

  record.count += 1;
  return {
    success: true,
    remaining: limit - record.count,
    resetInMs: record.resetTime - now,
  };
}
