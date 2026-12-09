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
| T1 | S1 | `src/middleware.ts`: excluir `/api` del matcher + guarda defensiva temprana | — |
| T2 | S2, S3 | `src/lib/api-auth.ts`: credenciales nombradas, comparación timing-safe sobre SHA-256 | — |
| T3 | S2, S1, S5 | `src/lib/rate-limit.ts` + `src/app/api/costaleros/route.ts`: límite por cliente, service role key, fallo ruidoso | — |
| T4 | S1, S2, S3, S4, S5 | `tests/api-costaleros.test.ts`, `tests/middleware-api.test.ts` | — |
| T5 | S3, S4 | `README.md`, `CHANGELOG.md`, `package.json` (v1.7.1) | — |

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
