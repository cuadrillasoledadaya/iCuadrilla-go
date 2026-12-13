# iCuadrilla - Gestión de Cuadrilla

PWA para gestión de costaleros, eventos y asistencias.

## Stack técnico

- **Framework**: Next.js 14.2.35
- **Base de datos**: Supabase (PostgreSQL)
- **Autenticación**: Supabase Auth con roles
- **UI**: Tailwind CSS + Radix UI
- **Validaciones**: Zod + React Hook Form

## Variables de entorno

```bash
# Supabase
NEXT_PUBLIC_SUPABASE_URL=tu-url
NEXT_PUBLIC_SUPABASE_ANON_KEY=tu-key

# API de exportación (server-only: nunca prefijar con NEXT_PUBLIC_)
# La service role key salta RLS; solo la usa /api/costaleros desde el servidor.
SUPABASE_SERVICE_ROLE_KEY=tu-service-role-key

# Credenciales de API por aplicación consumidora: nombre=<sha256 hex>, separadas por coma
# Generar el hash del token: node -e "console.log(require('crypto').createHash('sha256').update('MI_TOKEN').digest('hex'))"
API_CLIENTS=irelevos=<sha256-de-su-token>,otra-app=<sha256-de-su-token>

# Seguridad
MASTER_EMAIL=usuario-maestro@ejemplo.com
# Legacy: se mantiene como credencial válida (cliente "legacy") mientras se migra a API_CLIENTS
API_SECRET_KEY=clave-segura-api
```

## Roles de usuario

| Rol          | Permisos                           |
| ------------ | ---------------------------------- |
| `superadmin` | Control total (desde MASTER_EMAIL) |
| `capataz`    | Editar costaleros, crear eventos   |
| `auxiliar`   | Scanner de asistencia              |
| `costalero`  | Ver dashboard personal             |

## Estructura de archivos

```
src/
├── app/
│   ├── api/costaleros/route.ts    # API pública (requiere API_SECRET_KEY)
│   ├── (dashboard)/
│   │   ├── costaleros/nuevo/      # Alta de costaleros
│   │   ├── cuadrilla/[id]/        # Ficha y edición
│   │   └── eventos/[id]/relevos/  # Gestión de relevos
├── hooks/
│   └── useCuadrilla.ts            # Hook principal para cuadrilla
└── components/ui/
    └── puesto-select.tsx          # Componente reutilizable
```

## API Endpoints

### GET /api/costaleros

Devuelve la **pertenencia de una temporada**: los campos de temporada (`trabajadera`, `puesto`,
`puesto_secundario`, `puntuacion_total`, `rol`) se leen de `costalero_temporada` unida a la
identidad de `costaleros`. `id` sigue siendo el id de identidad (`costaleros.id`), porque las
aplicaciones consumidoras ya lo guardan como `external_id`.

**Headers:**

```
Authorization: Bearer <token-de-la-aplicacion>
```

El token se valida contra `API_CLIENTS` (hash SHA-256, comparación timing-safe) o
contra `API_SECRET_KEY` como cliente `legacy`. Sin credenciales configuradas la API
responde 401: falla cerrado.

**Ejemplo:**

```bash
curl -s -H "Authorization: Bearer $TOKEN" \
  https://tu-dominio.com/api/costaleros \
  -o costaleros.json

# Otra temporada (por defecto se sirve la activa con `activa = true`):
curl -s -H "Authorization: Bearer $TOKEN" \
  "https://tu-dominio.com/api/costaleros?temporada=<uuid>"
```

**Response (200):**

```json
[
  {
    "id": "uuid",
    "nombre": "Juan",
    "apellidos": "Pérez",
    "apodo": "El Rubio",
    "trabajadera": 3,
    "puesto": "Fijador Izq",
    "puesto_secundario": "Patero Der",
    "email": "juan@ejemplo.com",
    "puntuacion_total": 12.5,
    "rol": "costalero"
  }
]
```

La respuesta es un array plano (sin envoltorio) y no se cachea (`Cache-Control: no-store`).

**Filtro:** Solo miembros de la temporada pedida con `estado: 'activo'`. Los parámetros de query
desconocidos se ignoran (por ejemplo `?select=*`).

**`rol` (campo aditivo, T2/S6):** rol de staff de `cargos` (`superadmin`/`capataz`/`auxiliar`)
cuando la persona lo tiene —vinculado por `user_id`, con fallback por email normalizado—; si no,
el `rol` de la pertenencia de temporada. Nunca es el `puesto`.

**Parámetros:**

| Parámetro    | Efecto                                                                        |
| ------------ | ----------------------------------------------------------------------------- |
| `temporada`  | UUID de temporada a servir. Ausente = temporada activa.                        |
| otros       | Ignorados a propósito (consumidores reales envían `?select=*`).                |

**Errores:**

| Status | Cuándo                                                        |
| ------ | ------------------------------------------------------------- |
| `401`  | Falta la cabecera, el esquema no es `Bearer`, o el token no es válido |
| `429`  | Se superó el límite de 100 req/min por IP o 60 req/min por credencial |
| `500`  | Falta `SUPABASE_SERVICE_ROLE_KEY`/`NEXT_PUBLIC_SUPABASE_URL`, falló la consulta, o no hay temporada activa (sin `?temporada`) |

Un error de configuración o de base de datos **nunca** devuelve `200` con `[]`: ese era
el defecto que hacía parecer exitosa una lectura bloqueada por RLS.

### Sumar una aplicación consumidora

1. Generar un token propio para esa aplicación (no reutilizar el de otra).
2. Calcular su hash: `node -e "console.log(require('crypto').createHash('sha256').update('TOKEN').digest('hex'))"`.
3. Agregar `nombre=<hash>` a `API_CLIENTS` y redesplegar. No hay que tocar código.
4. Revocar = quitar su entrada y redesplegar.

### Limitaciones conocidas

- El rate limit vive en memoria del proceso: en serverless es best-effort por instancia,
  no un límite global. Para un límite distribuido haría falta un store compartido.
- `SUPABASE_SERVICE_ROLE_KEY` salta RLS. Por eso vive solo en el servidor y el acceso
  está gateado por la credencial de API: **nunca** prefijar esa variable con `NEXT_PUBLIC_`
  ni usarla en componentes de cliente.

## Despliegue

### Requisitos

- Node.js 18+
- Cuenta Supabase configurada
- Variables de entorno en `.env.local`

### Build

```bash
npm run build
npm start
```

### Migraciones

Ejecutar en Supabase SQL Editor:

1. `supabase/migrations/20260212_enable_rls.sql`
2. `supabase/migrations/20240101_add_puesto_secundario.sql`
