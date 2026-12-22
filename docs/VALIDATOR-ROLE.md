# Rol VALIDADOR — validación de pagos por Transfermóvil

> Sustituye a `DOC-validator.md`, que estaba en `.gitignore` (documentación de rol local, no versionada).
> Estado verificado contra el código el **2026-12-22** (base `origin/main` = `8d839ff`, incluye TropiPay #24, Rechazar y filtro en /admin/transfers #22).

## Qué es

El **validador** es la persona que comprueba, contra el extracto bancario, que una transferencia en CUP
existe de verdad. **No activa planes**: valida. La activación la hace el administrador.

Es un rol **dentro del bot de Telegram**, independiente del rol `ADMIN` de la web. No hay cuenta de
usuario web asociada: la identidad es el `chatId` de Telegram.

## Cómo se consigue el rol

1. El administrador genera un token y lo guarda en `TELEGRAM_VALIDATOR_TOKEN` (Render → Environment).
2. El validador escribe `/validator TU_TOKEN` en el bot.
3. `authValidator()` (`src/lib/telegram.ts`) compara el token con la variable y guarda el rol en la tabla
   `TelegramAuth` (`chatId` → `role: "VALIDATOR"`).
   - Sin `TELEGRAM_VALIDATOR_TOKEN` configurado, la autenticación **falla siempre**.
   - El intento fallido queda registrado en `TelegramLog` con el rol `null`.
4. `getUserRole(chatId)` devuelve `"ADMIN" | "VALIDATOR" | null` para el resto de comandos.

> El rol `ADMIN` del bot funciona igual con `TELEGRAM_ADMIN_TOKEN` (`/admin TU_TOKEN`) y da **más** comandos
> (activar, broadcast, reportes).

## Comandos del validador

| Comando | Qué hace |
|---------|----------|
| `/validator TU_TOKEN` | Autentica el chat como validador |
| `/pendientes` | Lista los pagos pendientes (con botones) |
| `/validar REF` | Valida **un** pago (pide confirmación: escribir `confirmar`) |
| `/validar 1,2,3` | Valida varios por **índice** de la lista de pendientes |
| `/validar todos` | Valida todos los pendientes (pide confirmación) |
| `/buscar email/ref` | Busca un pago por correo o referencia |
| `/historial email` | Historial de pagos de un cliente |
| `/consultar` | Consulta a la IA sobre skincare (RAG) |
| `/validatorhelp` | Muestra la ayuda del rol |
| `/ayuda` | Ayuda general |

Comandos del **admin** que el validador **no** tiene: `/activar REF`, `/reporte`, `/usuarios`, `/trending`,
`/logs`, `/broadcast`, `/promocion`, `/alerta`, `/cliente`, `/analisis`, `/adminhelp`.

## Flujo de un pago (CUP)

```
Cliente                Validador                    Admin
  |                        |                           |
  | /pricing/transfermovil |                           |
  | POST .../manual        |                           |
  |   (registra su ID)     |                           |
  |----------------------->|  /pendientes             |
  |                        |  /validar REF  --->  estado: validated
  |                        |                           |
  |                        |                    /activar REF  --> estado: activated
  |                        |                    user.plan + Subscription + Payment(completed)
```

### Estados de `TransferPayment`

`pending` → `validated` → `activated`, y `cancelled` (botón **Rechazar** en `/admin/transfers`).

| Estado | Quién lo pone | Qué significa |
|--------|---------------|---------------|
| `pending` | Sistema (o el cliente, con `/api/payments/transfermovil/manual`) | Nadie ha comprobado la transferencia |
| `validated` | Validador o admin | El dinero se vio en el extracto |
| `activated` | Solo admin | Plan y suscripción activos |
| `cancelled` | Admin | Transferencia rechazada; no se activa (no se puede deshacer) |

- `validate-transfer` exige que el pago esté en `pending`; si ya fue procesado, responde
  *"La transferencia ya fue procesada"*.
- `activate-transfer` exige que el pago esté en `validated`; si no, responde
  *"La transferencia debe estar validada primero"*. El cambio de estado es **atómico**
  (`updateMany` con `status = "validated"` como condición), y crea `Subscription` `active` y `Payment`
  `completed`.
- `cancel-transfer` rechaza si el pago ya está `activated` o `cancelled`.

## Qué NO debe hacer el validador

- **No activa**: `/activar` está restringido al rol `ADMIN`. Activar es la acción que concede el plan.
- **No valida sin comprobar**: validar es una confirmación de que el dinero llegó al `TRANSFER_ACCOUNT`.
- **No improvisa importes**: el importe del plan sale de `src/lib/pricing.ts`; el CUP se deriva de
  `NEXT_PUBLIC_CUP_FALLBACK`. Si el cliente pagó otra cantidad, se rechaza y se le pregunta.

## Variables y límites

| Variable | Para |
|----------|------|
| `TELEGRAM_VALIDATOR_TOKEN` | Token de autenticación del rol (obligatoria para usarlo) |
| `TELEGRAM_TOKEN` | Token del bot (comandos, botones, envío de mensajes) |
| `TELEGRAM_GROUP_ID` | Grupo de destino de los broadcasts del admin |
| `TELEGRAM_WEBHOOK_SECRET` | Firma del webhook (`X-Telegram-Bot-Api-Secret-Token`); sin ella el webhook responde `503` |
| `TRANSFER_ACCOUNT` / `TRANSFER_HOLDER` | Cuenta y titular que ve el cliente en `/pricing/transfermovil` |

- Cada comando queda registrado en la tabla `TelegramLog`.
- El webhook responde **200 OK** siempre (incluso en error) para no provocar reintentos infinitos de
  Telegram; el procesamiento real ocurre en `after()` (background).

## Operación alternativa (web)

El mismo flujo está en el panel, sin bot: `/admin/transfers` (Validar / Activar / Rechazar, con filtro por
estado e importe en CUP). Ver `docs/ADMIN-PANEL.md`.
