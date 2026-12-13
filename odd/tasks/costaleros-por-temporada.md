# Costaleros por temporada — separar identidad de pertenencia

Rama `feat/costaleros-por-temporada`. `costaleros` es hoy una tabla global: trabajadera,
puesto, rol y estado son un único valor por persona, así que cambiar cualquier cosa reescribe
el pasado y la puntuación de la temporada anterior se destruye. Se separa identidad de
pertenencia y se migra en dos fases para que la app siga funcionando entre una y otra.

## Specs

- **S1** — "los costaleros de la temporada 2025 no tienen por que ser los mismos que los de la
  temporada 2026": cada temporada tiene su propia lista de pertenencia.
- **S2** — "incluso sus roles tampoco podrian ser los mismo ... puede ... desplaze tanto de rol
  como trabajadera": `trabajadera`, `puesto`, `puesto_secundario`, `suplemento`, `altura`,
  `ano_ingreso`, `estado`, `rol` y `puntuacion_total` son por temporada.
- **S3** — "al crear una temporada nueva se toma como base la del año anterior pero deben ser
  bases de datos totalmente independientes": crear temporada clona la pertenencia anterior y
  el resultado no queda atado a ella.
- **S4** — "las puntuaciones deben entre temporadas arrancar siempre en limpio ya que esa
  puntuacion se va rellenando con la asistencia a los eventos": al clonar, `puntuacion_total`
  nace en 0; se acumula con la asistencia dentro de la temporada.
- **S5** — Nada del histórico se destruye al cambiar de temporada: no hay resets destructivos.
- **S6** — La API expone el rol real de la temporada, no el `puesto` (hoy iRelevos mapea
  `e.rol ?? e.role ?? e.posicion ?? e.puesto` y cae en `puesto` porque `rol` no se exporta).

## Diseño

```
costaleros (identidad, 1 fila por persona)
  id, user_id (único), nombre, apellidos, apodo, email, telefono, created_at

costalero_temporada (pertenencia, 1 fila por persona y temporada)
  id, costalero_id → costaleros.id, temporada_id → temporadas.id,
  trabajadera, puesto, puesto_secundario, suplemento, altura, ano_ingreso,
  estado, rol, puntuacion_total, created_at, updated_at
  UNIQUE (costalero_id, temporada_id)
```

Migración en **dos fases** para no romper la app:

- **Fase 1 (expandir)**: crear `costalero_temporada`, backfill desde las columnas actuales,
  RLS. Las columnas viejas de `costaleros` **se mantienen**: la app sigue igual.
- **Fase 2 (contratar)**: una vez que todo el código lee de la tabla nueva, se eliminan de
  `costaleros` las columnas por temporada. Requiere que el código esté desplegado.

## Tasks

| ID | Specs | Alcance | Commit |
| --- | --- | --- | --- |
| T1 | S1, S2, S5 | Migración fase 1: tabla nueva, backfill, índices y RLS | `1fe0e26` |
| T2 | S6 | `/api/costaleros` expone `rol` de la pertenencia de la temporada | pendiente |
| T3 | S1, S2 | Lecturas: `useCuadrilla`, `cuadrilla`, `useUserRole`, `middleware` | pendiente |
| T4 | S2 | Escrituras: `cuadrilla/[id]`, `editar`, `baja`, `nuevo` | pendiente |
| T5 | S4 | Puntuación desde `costalero_temporada.puntuacion_total` | pendiente |
| T6 | S3, S4 | Clonado de temporada: copia pertenencia con puntuación en 0 | pendiente |
| T7 | S1 | Eventos, iguala, relevos y asistencias leen la pertenencia | `63d4f72` |
| T8 | S5 | Migración fase 2: quitar columnas viejas de `costaleros` | pendiente (post-deploy) |

Estado del backfill tras T1 (verificado contra la base):

```
2025 / activo -> 31
2025 / baja   -> 7
2026 / activo -> 38
```

El primer intento dejó 2026 en 47 porque el backfill histórico no excluía la temporada
activa y arrastraba 9 costaleros en baja con asistencias del año en curso. Se corrigió la
migración y se limpiaron las 9 filas con un DELETE acotado a la temporada activa.

## Log

### L1 — pedido del humano (verbatim)

> los costaleros osea la lista de costaleros de por ejemplo en este caso que tenemos ya 2 temporadas los costaleros de la temporada 2025 no tienen por que ser los mismos que los de la temporada 2026 incluso sus roles tampoco podrian ser los mismo es algo que peuede variar entre temporadas por la sencilla razaon que puede dejar de pertenecer a la cuadrilla por que venga alguine mas alto de lo desplaze tanto de rol como trabajadera si que al crear una tempoara nueva se toma como base la del año anterior pero deben ser bases de datos totalmente independientes sino habra graves fallos analiza la estructura ahora y sino es asi cambia la estructura de los costaleros ya creo que en este proyecto todo va ligado a su propia temporada incluso los eventos que se creen todo es invidualizado por temporadas

### L2 — decisión de puntuaciones (verbatim)

> las puntuaciones deben entre temporadas arrancar siempre en  limpio ya que esa puntuacion se va rellenando con la asistencia a los eventos

### L3 — estructura relevada (evidencia)

```
temporadas            filas=2    temporada_id: no
costaleros            filas=47   temporada_id: no     <- el problema
cargos                filas=4    temporada_id: no
eventos               filas=6    temporada_id: SI     (2 de 2025, 4 de 2026)
asistencias           filas=250  temporada_id: SI pero 100% NULL
perfil_trabajaderas   filas=14   temporada_id: SI
repertorios           filas=4    temporada_id: SI
```

`costaleros.rol` está congelado por `20260819_backfill_and_split_costaleros.sql:156-158`:
`CHECK (rol = 'costalero')`. El rol real de staff vive en `cargos.cargo`.

`asistencias.temporada_id` existe pero está NULL en las 250 filas: la temporada se deduce por
`evento_id -> eventos.temporada_id`. No hay que confiar en ese campo.

Respaldo previo a cualquier cambio: 330 filas en `/tmp/icuadrilla-backup-20261213-112458`
(`temporadas`, `costaleros`, `cargos`, `eventos`, `asistencias`, `perfil_trabajaderas`,
`repertorios`, `relevos`, `notificaciones`).

### L4 — decisiones de diseño

Opción B, elegida por el humano: `costaleros` queda como identidad y se agrega
`costalero_temporada` como pertenencia. Se descartó duplicar filas de `costaleros` por
temporada porque `user_id` se repetiría y `useUserRole` usa `.eq('user_id', ...).maybeSingle()`,
o sea que el login se volvería ambiguo.

Migración en dos fases para no romper la app en el medio: fase 1 aditiva (tabla nueva +
backfill + RLS, sin tocar columnas existentes) y fase 2 (dropear columnas) recién cuando todo
el código lea de la tabla nueva. Mientras tanto, las escrituras espejan los valores a
`costaleros` para que las pantallas aún no migradas sigan coherentes; cada espejo lleva
`TODO(phase2)`.

### L5 — cambio de comportamiento aceptado en el alta (T4)

El alta de costalero ya no bloquea cuando no hay temporada activa. Antes lanzaba
`'No hay una temporada activa para registrar el alta.'` y abortaba; ahora inserta solo la
identidad, omite la fila de pertenencia y el movimiento de cuadrilla, y muestra el éxito
normal. Costo conocido y comentado en el código: ese alta no aparecerá en el listado por
temporada hasta que exista una temporada activa. Se eligió degradar en vez de bloquear.

### L6 — correcciones de la fase 1 (commit `159b538`)

- `altura` pasó de `integer` a `numeric(5,2)`: el backfill había redondeado tres valores
  reales (1.65, 1.62, 1.63 -> 2). Resincronizado: 47/47 coinciden con `costaleros`.
- La policy de escritura acepta staff de `cargos`, no solo el email del superadmin. Sin eso,
  capataz y auxiliar perdían un flujo que tenían antes de la fase 1.

### L7 — T3/T4/T5/T6 implementadas (`d35e52f`)

Lecturas (`useCuadrilla`, ficha, `useUserRole`, `middleware`) y escrituras (editar, baja,
alta) operan sobre `costalero_temporada` de la temporada activa, con espejo `TODO(phase2)`
hacia `costaleros`. Clonado de temporada copia la pertenencia anterior con
`puntuacion_total = 0`.

### L8 — T2 API (`696d944`)

`/api/costaleros` sirve el censo de UNA temporada ( activa por defecto, `?temporada=<uuid>`
opcional ), mantiene los 9 campos del contrato y agrega `rol` (cargo de `cargos` si existe,
si no `costalero_temporada.rol`). Un `?temporada` malformado devuelve 400 antes de crear el
cliente, en vez de filtrar el mensaje de Postgres como 500.

Verificado contra datos reales: 38 filas en 2026, 31 en 2025 (los 7 en baja se excluyen).

### L9 — T7 eventos e iguala (`63d4f72`)

Las pantallas de evento leen trabajadera, puesto, puesto_secundario, suplemento, altura y
puntuacion_total desde la pertenencia, resolviendo la temporada **del evento** (no la
activa): un evento de 2025 muestra la asignación de 2025. `/relevos` y la exportación usan la
activa porque no tienen contexto de evento.

### L10 — corrección del DELETE y `posicion_trabajadera` (verificado)

El DELETE de la fase 1 fue demasiado agresivo: las 9 personas quitadas de 2026 sí pertenecían
a esa temporada (asistieron a sus 4 eventos); sin fila de pertenencia, 36 registros de
asistencia quedaban invisibles en las pantallas de evento ya migradas. Se restauraron con
`estado = 'baja'`: `estado` distingue "pertenece al registro" de "disponible para asignar".

También se agregó `posicion_trabajadera` a `costalero_temporada` (la usa `/relevos` para
ordenar dentro de una trabajadera). La columna legacy está vacía en las 47 filas, así que no
hubo datos que migrar.

Estado final verificado contra la base:

```
2025 / activo -> 31
2025 / baja   -> 7
2026 / activo -> 38
2026 / baja   -> 9
posicion_trabajadera: columna OK, 0/85 con valor (la legacy también estaba vacía)
```

**Pendiente antes de la fase 2**: `/relevos` sigue leyendo `posicion_trabajadera` desde
`costaleros`. Esa lectura tiene que pasar a la pertenencia antes de dropear columnas.

### L11 — verificación completa en producción (V1.7.3 desplegada)

API contra `https://icuadrilla-go.vercel.app`, 10 de 10:

```
200 con token · 38 costaleros activos
contrato: id, nombre, apellidos, apodo, trabajadera, puesto, puesto_secundario,
          email, puntuacion_total, rol
roles: {"costalero":38}
?temporada=2025      -> 31 (los 7 en baja excluidos)
?select=* ignorado   -> 38
uuid inválido        -> 400 "El parámetro temporada no es un UUID válido."
sin token / inválido -> 401
/api/temporada-activa -> {"nombre":"2026","activa":true}
```

Datos por evento según su temporada, sin asistentes huérfanos:

```
2025 | Prueba 1 / Prueba 2       -> 38 miembros de 2025
2026 | 4 ensayos                 -> 47 miembros de 2026
asistentes sin membership en su temporada: 0
```

**Aislamiento probado en la UI**, con cambio controlado y reversión. Jacinto Jacinto tenía
trabajadera 3 en las dos temporadas; se puso 5 solo en 2026 y se abrieron los dos eventos:

```
evento 2026 -> aparece bajo TRABAJADERA 5
evento 2025 -> aparece bajo TRABAJADERA 3
```

Misma persona, mismo momento, dos asignaciones. Es exactamente lo que el modelo global hacía
imposible.

**Alta probada en la UI**: creó la identidad y la fila de pertenencia de 2026
(`trabajadera 2`, `Patero Izq`, `estado activo`, `rol costalero`, `puntuacion_total 0`), y el
costalero apareció en el listado bajo esa trabajadera. Registro de prueba borrado después
(el CASCADE limpió su pertenencia).

**Clonado de temporada probado en la UI**: al crear una temporada nueva se clonaron las 47
pertenencias (38 activas + 9 en baja) con `puntuacion_total` en 0, conservando trabajadera,
puesto y rol. La temporada de prueba se borró y 2026 se reactivó.

Incidente durante la verificación: un `PATCH` de reversión eligió la primera fila con
`trabajadera = 5` en lugar de la persona objetivo y cambió la de Victor Merca. Detectado en
el acto, corregido por nombre y verificado: las 47 filas de 2026 coinciden con su ficha en
`trabajadera`, `puesto` y `puesto_secundario` (0 diferencias).

Estado final: 47 costaleros, 85 pertenencias (47 de 2026, 38 de 2025), 2026 activa.
