# Rediseño de ESTADÍSTICAS en el dashboard

Reestructurar la sección de estadísticas de la pantalla de inicio (`/dashboard`) con
tarjetas más pequeñas y cuadradas, desglosando la asistencia por evento y mostrando
altas, bajas y total de la cuadrilla de la temporada activa.

## Specs

- **S1** — "la parte de estadisticas haz cuadrados mas pequeños": tarjetas más chicas,
  en grilla de cuadrados, no las dos tarjetas anchas de ahora.
- **S2** — "pon uno con los eventos como ahora": se conserva la tarjeta de eventos con
  los pendientes, con el mismo criterio actual (`estado <> 'finalizado'`).
- **S3** — "otro con la asistencia pero ese de asistencia quiero que este dividico en
  partes iguales para cada evento y uno genereral de todos los eventos en conjunto asi
  que sera ajustable ya que empezaremos con uno y se ira ampliando cada vez que se cree
  un evento": la tarjeta de asistencia contiene un bloque general más un bloque por
  evento; la grilla crece sola cuando hay más eventos.
- **S4** — Decisión del humano: entran **solo los eventos que ya tienen asistencia
  registrada** (al menos una fila en `asistencias`). Un evento sin asistencia no aparece.
- **S5** — Decisión del humano: cada bloque muestra **% grande + presentes/registrados
  chico**, con el mismo criterio que la tarjeta actual: presente cuenta los
  `estado = 'presente'`; registrados es la cantidad de filas de asistencia de ese evento.
- **S6** — Decisión del humano: el bloque general es la **media de los porcentajes de
  cada evento**, todos pesan igual.
- **S7** — "luego otro con el numero de altas bajas y el total de costaleros en el
  momento que este la base de datos en ese momento para esa temporada": tarjeta con
  altas, bajas y total de la temporada activa, contando desde
  `costalero_temporada` (`activo` = altas, `baja` = bajas, total = todas las filas de
  la temporada).

## Detalles de implementación

- Todo se refiere a la **temporada activa** (`temporadas.activa = true`).
- Datos actuales de referencia (2026): 4 eventos con asistencia,
  46% / 60% / 60% / 66%; cuadrilla 38 activos + 10 bajas = 48.
- El cache `dashboard_stats` ya existente se mantiene, con la nueva forma.

## Tasks

| ID | Specs | Alcance | Commit |
| --- | --- | --- | --- |
| T1 | S1-S7 | `src/app/(dashboard)/dashboard/page.tsx`: datos y grilla de tarjetas | pendiente |

## Log

### L1 — pedido del humano (verbatim)

> tenemos al pantalla de iniocio que es esta [captura] quiero restructurarla ahi la pasrte de estadisticas haz cuadrados mas pequeños y pon uno con loe eventos como ahora otro con la siatencia pero ese de asistencia quiero que este dividico en partes iguales para cada evento y uno genereral de todos los eventos en conjunto asi que sera ajustable ya que empezaremos con uno y se ira ampliando cada vez que se cree un evento , y luego otro con el numero de altas bajas y el total de costaleros en el momento que este la base de datos en ese momento para esa temporada , sino veo algo raro luegi lo pulimos y si necesitas algo pregunta

### L2 — decisiones del humano

- Eventos del desglose: **solo los que ya tienen asistencia**.
- Cada bloque: **% grande + presentes/registrados chico** (como la tarjeta actual).
- Bloque general: **media de los porcentajes** de cada evento.
