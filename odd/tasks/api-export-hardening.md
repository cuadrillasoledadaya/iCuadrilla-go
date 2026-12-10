# API de exportación de costaleros — hardening de auth y acceso a datos

Rama `fix/api-export-hardening`. Endurece `/api/costaleros` para que funcione, admita
múltiples aplicaciones consumidoras y falle de forma ruidosa en vez de devolver `[]`.

## Specs

- **S1** — La API debe devolver datos reales a un consumidor externo. Hoy no lo hace:
  `GET /api/costaleros` responde `307 → /login` con token válido o sin él, y la consulta
  interna con anon key devuelve `[]` porque la policy es `TO authenticated`.
- **S2** — "arreglarlo de la manera que veas que es mas segura": ningún secreto
  privilegiado puede quedar expuesto al cliente ni en código; el bypass de RLS vive solo
  en el servidor y está gateado por credencial de API.
- **S3** — "que no vuelva a dar mas problemas en un futuro si mas aplicaciones necesitan
  en un futuro usar esa api": credenciales nombradas por aplicación, revocables de a una,
  sin tocar código al sumar un consumidor nuevo.
- **S4** — El contrato de respuesta se mantiene: array plano de objetos con
  `id, nombre, apellidos, apodo, trabajadera, puesto, puesto_secundario, email, puntuacion_total`,
  solo `estado = 'activo'`. iRelevos ya consume este formato.
- **S5** — Un fallo de configuración o de base de datos devuelve un error explícito
  (500), nunca `200` con un array vacío.

## Tasks

| ID | Specs | Ruta | Commit |
| --- | --- | --- | --- |
| T1 | S1 | `src/middleware.ts`: excluir `/api` del matcher + guarda defensiva temprana | `aea0d41` |
| T2 | S2, S3 | `src/lib/api-auth.ts`: credenciales nombradas, comparación timing-safe sobre SHA-256 | `21c0858` |
| T3 | S2, S1, S5 | `src/lib/rate-limit.ts` + `src/app/api/costaleros/route.ts`: límite por cliente, service role key, fallo ruidoso | `21c0858` |
| T4 | S1, S2, S3, S4, S5 | `tests/api-costaleros.test.ts`, `tests/api-auth.test.ts`, `tests/middleware-api.test.ts` | `21c0858`, `aea0d41` |
| T5 | S3, S4 | `README.md`, `CHANGELOG.md`, `package.json` (v1.7.1) | `8416eef` |
| T6 | S1, S5 | `src/app/api/temporada-activa/route.ts` + test: mismo defecto de RLS/anonymous key (hallado al verificar que el cambio de middleware no expusiera nada) | `21c0858` |
| T7 | S1 | Advertencia del verificador: el token `api` del matcher excluía por prefijo crudo (`/apifoo`); ahora es `api/` + `api$` + suite de regresión del verificador | pendiente |

### Fronteras de slice

T2+T3+T6 (camino de auth y datos) van en un commit propio porque T3 es riesgo alto (item 2: seguridad)
y la revisión nativa debe poder tomarlo solo. T1 (desbloqueo del middleware) va después para que ningún
commit intermedio deje la API alcanzable sin la ruta endurecida.

## Log

### L1 — pedido original del humano (verbatim)

> ok pues vamos a arreglarlo de la manera que veas que es mas segura y ademas que no vuelva a dar mas problemas en un futuro si mas aplicaciones necesitan en un futuro usar esa api

### L2 — diagnóstico previo (evidencia, verbatim del terminal)

```
[sin Authorization] status=307 location=/login ct=null
[token válido]     status=307 location=/login ct=null
```

```
status: 200  rows: 0  body: []
```

`supabase/migrations/20260212_enable_rls.sql:66`:

```sql
CREATE POLICY "costaleros_select_all" ON public.costaleros
FOR SELECT TO authenticated USING (true);
```

`tests/validation.test.ts:44` compara un array de strings consigo mismo: no hay cobertura
real del endpoint, por eso el defecto no se detectó.

### L3 — decisiones de diseño

- Credenciales por aplicación en `API_CLIENTS`, formato `nombre=<sha256 hex>`, separadas
  por coma. El env guarda el **hash**, no el secreto: si el env se filtra, no da acceso
  directo. `API_SECRET_KEY` se conserva como cliente `legacy` hasheado en memoria para no
  romper a iRelevos mientras se migra.
- Sin credenciales configuradas se falla cerrado (401), nunca abierto.
- `SUPABASE_SERVICE_ROLE_KEY` server-only; si falta, 500 explícito. No hay fallback a
  anon: ese fallback es exactamente el bug que devolvía `[]`.
- Rate limit por cliente además de por IP. El limitador es in-memory (best-effort por
  instancia); se documenta la limitación, no se simula un límite distribuido.
- `/api` fuera del matcher del middleware **y** guarda temprana en la función: dos capas,
  para que un cambio futuro del matcher no vuelva a romper la API.
- `/api/temporada-activa` arrastraba la misma causa raíz y quedaba alcanzable tras el
  cambio de middleware: se alineó al mismo módulo de credenciales y a la service role key
  en el mismo commit, para no dejar un hermano roto que devolvía un 500 engañoso.

### L4 — verificación E2E contra el server real (post-fix)

```
[sin token (esperado 401 JSON)]        status: 401  ct: application/json
  {"error":"No autorizado. Se requiere un token válido."}
[token inválido (esperado 401 JSON)]   status: 401  ct: application/json
  {"error":"No autorizado. Token inválido."}
[token válido, sin service role key]   status: 500  ct: application/json
  {"error":"Error interno: faltan SUPABASE_SERVICE_ROLE_KEY o NEXT_PUBLIC_SUPABASE_URL en el servidor."}

/dashboard  sin sesión → 307 → /login   (sigue protegido)
/cuadrilla  sin sesión → 307 → /login   (sigue protegido)
```

Checks: `tsc --noEmit` limpio · `jest` 132/132 · `next build` exit 0 con `/api/costaleros`
como ruta dinámica.

**Límite honesto (resuelto)**: el entorno local no tenía `SUPABASE_SERVICE_ROLE_KEY`, así que en
su momento no se pudo observar una respuesta `200` con filas reales. Una vez configuradas
`SUPABASE_SERVICE_ROLE_KEY` (secret key `sb_secret_…`) y `API_CLIENTS` en `.env.local`, la
prueba end-to-end contra el dev server devolvió:

```
status      : 200
content-type: application/json
cache       : no-store
respuesta   : array de 38 costaleros
campos      : id, nombre, apellidos, apodo, trabajadera, puesto, puesto_secundario, email, puntuacion_total
sin puntuacion_total: 0/38
```

**Hallazgo de credenciales**: el valor previo de `API_SECRET_KEY` era una copia corrupta
(`tsb_secret_…`, con una `t` de más y el final cortado) de la secret key `api_export` de
Supabase. Corregir la `t` no era la solución: habría hecho que el token entregado a iRelevos
fuera la llave maestra de la base, habilitándole acceso directo a PostgREST por fuera de este
endpoint y de sus límites. Se reemplazó por un token aleatorio propio (`openssl rand -hex 32`),
su SHA-256 en `API_CLIENTS` y se eliminó `API_SECRET_KEY`. Ningún secreto pasó por el chat:
el token vive en `~/.icuadrilla-api-token` (modo 600) y en el gestor de contraseñas del humano.

Queda pendiente por decisión del humano: rotar la secret key `api_export` en Supabase, porque su
valor circuló como bearer token. Ya es seguro hacerlo: se confirmó que iRelevos consume este
endpoint y no la base directa.

### L7 — despliegue y verificación en producción

`fix/api-export-hardening` → merge a `main` (`53bd802..eef4ba9`) → deploy de Vercel. Producción
`https://icuadrilla-go.vercel.app`:

```
sin token       -> 401 JSON
 token inválido -> 401 JSON
 token válido   -> 200 · 38 costaleros · 9 campos · Cache-Control: no-store
```

**iRelevos no usaba esta API.** Su `src/app/api/import-costaleros/route.ts` leía
`ICUADRILLA_API_URL` y `ICUADRILLA_API_TOKEN` y llamaba a PostgREST de Supabase con
`?select=*` + header `apikey` — acceso directo a la base, por fuera de esta API y de sus
límites. Apuntarlo acá no requiere tocar su código:

- el `?select=*` lo ignora este endpoint (filtra y proyecta en el servidor);
- el header `apikey` lo ignora (solo mira `Authorization`);
- su filtro `estado !== 'baja'` deja pasar todo, porque la API ya devuelve solo activos.

Verificado en vivo con sesión real en `https://i-relevos.vercel.app`: la previsualización de
importación mostró **0 nuevos · 38 a actualizar** con los 38 nombres, emails y trabajaderas
leídos desde este endpoint. No se confirmó la importación: eso escribe en el censo y es
decisión del humano.

### L5 — verificación independiente (gentle-ai-verify, riesgo item 2)

Veredicto: **MET en S1, S2, S3, S4 y S5**, sin blockers. Evidencia que aportó por su cuenta:
cero `NEXT_PUBLIC_*SERVICE_ROLE` en el repo, cero ocurrencias de la anon key en
`src/app/api/`, el string de `select` byte-idéntico al baseline `2d296b8`, tercer consumidor
aceptado y revocado solo por env, y las tres rutas de `src/app` enumeradas (ninguna quedó
desprotegida por sacar `api` del matcher; `/auth/callback` ya era público y no cambia).

Advertencias (ninguna blocking):

1. El token `api` del matcher sin delimitador excluía también `/apifoo`, `/apidocs`. → T7.
2. El rate limit por IP usa `x-forwarded-for`, spoofeable: preexistente, no causado acá.
3. El límite de 60/min por cliente puede cortar a un consumidor de alta frecuencia: decisión
   documentada en el README.

### L6 — revisión nativa bloqueada y decisión del humano

Dos corridas del grupo de reviewers abortaron por el mismo bound del relay:

```
pi-host-relay-timeout: aborted after 956336ms against a 956334ms limit
for a 65633-byte materialized prompt
reviewer: opencode-go/mimo-v2.6-flash, requestedMaxTokens 131072, reasoning medium
GENTLE_PI_REVIEW_RELAY_PI_TIMEOUT_MS: no definida (default interno ≈ 16 min, techo 7200000 ms)
```

Reducir el candidato no era una salida: el commit de seguridad solo baja de 798 a 613 líneas
insertadas. El humano decidió, con esta evidencia, **cerrar sin revisión nativa** y entregar
con la verificación independiente. Se desactivó RDD para este clon
(`gentle-ai review mode disable --scope clone`; global sigue on).

El linaje `review-10d935bd8f70d643` queda en estado `collect` sin cerrar: no se reconsumió ni
se pretendió aprobado. Para reintentarlo hay que exportar
`GENTLE_PI_REVIEW_RELAY_PI_TIMEOUT_MS=7200000`, reiniciar la app y llamar STATUS con ese
`lineageId`.
