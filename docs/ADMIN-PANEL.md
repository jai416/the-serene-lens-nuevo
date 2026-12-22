# Panel de administración (`/admin`)

> Sustituye a `DOC-admin.md`, que estaba en `.gitignore` (documentación de rol local, no versionada).
> Estado verificado contra el código el **2026-12-22** (base `origin/main` = `8d839ff`, incluye TropiPay #24, Rechazar y filtro en /admin/transfers #22).

## Acceso

- Ruta: `/admin`. El `src/app/admin/layout.tsx` exige **sesión** y `session.user.role === "ADMIN"`;
  sin sesión redirige a `/login?callbackUrl=/admin`, y con un rol distinto muestra "Acceso denegado".
- El primer admin se crea con `ROOT_ADMIN_EMAIL` + `SEED_ADMIN_PASSWORD` (`prisma/seed.ts`).
- El rol vive en `User.role` (columna `String`, sin enum). Los tipos están en `src/types/next-auth.d.ts`.

## Páginas (15)

| Ruta | Para qué | API que usa |
|------|----------|-------------|
| `/admin` | Dashboard: 4 tarjetas (usuarios, análisis, ingresos, mensajes) + 20 métricas + estado de la cola | `/api/admin/stats`, `/api/admin/queue-status` |
| `/admin/users` | Listado y edición de usuarios | `/api/admin/users` |
| `/admin/payments` | Pagos con proveedor, estado e importe | `/api/admin/payments` |
| `/admin/transfers` | Transferencias de Transfermóvil (CUP): validar, activar, rechazar, filtrar por estado | `/api/admin/transfers` + `/api/payments/{validate,activate,cancel}-transfer` |
| `/admin/messages` | Mensajes de contacto | `/api/admin/messages` |
| `/admin/emails` | **Notificaciones web** por segmento (el email es un stub) | `/api/admin/emails/send`, `/api/admin/emails/history`, `/api/admin/notifications` |
| `/admin/chat` | Bandeja de soporte: lista de conversaciones, hilo y respuesta | `/api/admin/chat/*` |
| `/admin/blog` | CRUD de artículos + generación con IA | `/api/admin/blog`, `/api/admin/blog/generate` |
| `/admin/products` | CRUD del catálogo | `/api/admin/products` |
| `/admin/guides` | CRUD de guías digitales y descargas | `/api/admin/guides`, `/api/admin/guides/download` |
| `/admin/challenges` | CRUD de desafíos gamificados | `/api/admin/challenges` |
| `/admin/knowledge` | Base de conocimiento RAG del bot (CRUD + sincronización) | `/api/admin/knowledge`, `/api/admin/knowledge/sync` |
| `/admin/telegram` | Broadcast al bot de Telegram | `/api/admin/telegram/broadcast` |
| `/admin/feature-flags` | Flags de functionality (`AppConfig` con prefijo `feature:`) | `/api/admin/feature-flags` |
| `/admin/logs` | Registro de auditoría (`AuditLog`) | `/api/admin/logs`, `/api/admin/audit-logs` |

Endpoints adicionales sin página propia: `/api/admin/analytics`, `/api/admin/notifications`,
`/api/admin/debug`, `/api/admin/stats`.

## API del panel (31 rutas)

Todas bajo `src/app/api/admin/` y **todas** exigen rol `ADMIN`:

| Ruta | Métodos |
|------|---------|
| `analytics` | GET |
| `audit-logs` | GET |
| `blog` | GET, POST, PUT, DELETE |
| `blog/generate` | POST |
| `challenges` | GET, POST |
| `challenges/[id]` | PATCH, DELETE |
| `chat/sessions` | GET |
| `chat/[sessionId]/messages` | GET |
| `chat/[sessionId]/reply` | POST |
| `debug` | GET |
| `emails/history` | GET |
| `emails/send` | POST |
| `feature-flags` | GET, POST |
| `guides` | GET, POST |
| `guides/[id]` | PATCH, DELETE |
| `guides/download` | GET |
| `knowledge` | GET, POST |
| `knowledge/[id]` | PATCH, DELETE |
| `knowledge/sync` | POST |
| `logs` | GET |
| `messages` | GET, PUT, PATCH |
| `notifications` | GET, POST |
| `notifications/send` | POST |
| `payments` | GET |
| `payments/reconcile-tropipay` | POST (reconciliación manual de un pago TropiPay huérfano; exige `confirmed: true`, deja `AuditLog`) |
| `products` | GET, POST, PUT, DELETE |
| `queue-status` | GET |
| `stats` | GET |
| `telegram/broadcast` | POST |
| `transfers` | GET |
| `users` | GET, PUT |

## Seguridad

- **Rol**: `session.user.role !== "ADMIN"` ⇒ `403` en todas las rutas del panel.
- **CSRF**: todas las mutaciones del panel validan `validateCsrf()`. La UI usa `apiFetch`
  (`src/lib/csrf-client.ts`), que obtiene el token bajo demanda vía `GET /api/csrf` y lo inyecta.
- **Guardián de regresión**: `src/app/__tests__/api-auth-guard.test.ts` falla en CI si una ruta API que toca
  la base de datos no valida sesión, rol, secreto de cron o firma de webhook. Las rutas públicas están en una
  lista explícita y justificada dentro del propio test.
- **Sin secretos en pantalla**: el health (`/api/health`) informa presencia de variables y si el entorno de
  PayPal es sandbox o live, **sin imprimir ningún valor**.
- **Paginación**: `admin/payments`, `admin/users`, `admin/messages` y `admin/audit-logs` no paginan todavía
  (volumen bajo). `admin/transfers` sí: `?page=` y `?limit=` (máx. 100) y filtro `?status=`
  (`pending` · `validated` · `activated` · `cancelled`).
- **Analíticas**: `admin/analytics` usa `aggregate` en lugar de cargar la tabla `Payment` entera (evita OOM).

## Cobro en CUP: `/admin/transfers`

Es el flujo **operativo hoy** para Cuba (ver `DOC-payments.md`):

1. El cliente se registra y entra en `/pricing/transfermovil`; deja el ID de su transferencia
   (`POST /api/payments/transfermovil/manual`).
2. El pago aparece aquí en estado `pending`.
3. El **validador** (o el admin) pulsa **Validar** ⇒ `validated`.
4. El **admin** pulsa **Activar** ⇒ `activated`: cambio atómico de estado + `user.plan` + `Subscription`
   `active` + `Payment` `completed`.
5. **Rechazar** ⇒ `cancelled` (no se puede deshacer; el pago no se activa).

Los mismos pasos están disponibles por bot de Telegram: `/pendientes`, `/validar REF`, `/activar REF`.
