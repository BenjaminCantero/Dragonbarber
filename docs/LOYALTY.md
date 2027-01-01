# Fidelidad: reglas y operación

Esta implementación sigue las decisiones del ítem 29 (e304/e306/e308). Sustituye las reglas antiguas que excluían invitados. La rama depende del PR de configuración local hasta que este sea fusionado por separado; no requiere fusionar ningún PR de BarberiaApp.

## Reglas efectivas

- Una cita completada, pagada y de un servicio marcado `countsForLoyalty` suma exactamente un sello. Una cancelación y un corte gratis no suman. No se otorgan sellos retroactivos por citas ya completadas antes de incorporar el programa.
- Configuración única: activación, meta de 2–20 sellos, descripción del premio de 3–200 caracteres y vigencia de 7–365 días o sin vencimiento. La descripción se copia al premio ganado; editar el programa no modifica premios existentes.
- Los sellos libres se consumen por orden de creación al alcanzar la meta. Los premios ganados se conservan al subirla. Al bajarla o reactivar el programa se reconcilian todas las tarjetas en la misma transacción del cambio, sin esperar otra visita.
- Los invitados acumulan por email normalizado, también ganan premios y reciben su aviso. El admin puede buscar y canjear su tarjeta por email. Una cuenta sin verificar no puede ver ni reclamar esos sellos/premios; solo `verifyEmail` los vincula atómicamente. El mero registro y una verificación de otro email no bastan.
- El admin puede añadir un sello manual con motivo obligatorio; se registra actor, fecha y motivo. El backend conserva además el ajuste firmado de -20 a 20 de la API previa, limitado a sellos libres y sin saldo negativo.
- El canje administrativo es único y registra actor y fecha. Rechaza premios vencidos o reservados. Se conserva el canje por reserva para premios cuya descripción sea exactamente `Corte gratis`: precio 0, reserva exclusiva, liberación al cancelar, canje al completar y sin nuevo sello. Otros premios se entregan y canjean por administración; no se convierten automáticamente en un corte gratis.
- Con el programa pausado no se suman sellos automáticos ni se generan premios; se conservan los anteriores y pueden canjearse. Los ajustes manuales quedan guardados y se reconcilian al reactivar.

## Consistencia y privacidad

Todas las escrituras de fidelidad adquieren el mismo bloqueo de la fila singleton `loyalty_settings`. Para el volumen de una barbería, esta serialización es deliberada: coordina completados, ajustes, verificación, meta y canjes. Las citas siguen usando su compare-and-set y el aislamiento Serializable al reservar. `appointmentId` continúa siendo único en los sellos. Las lecturas de tarjeta usan Repeatable Read para mostrar un snapshot consistente.

El email de premio se envía después del commit mediante la infraestructura existente y escapa la descripción. Un fallo SMTP se registra sin revertir el premio. No hay outbox durable: si el proceso se pierde entre commit y envío, el premio sigue ganado pero puede faltar el correo. La agenda protegida añade solo `hasAvailableReward`; no expone públicamente una búsqueda de tarjetas por email.

Un índice único por `lower(trim(email))` evita cuentas duplicadas por mayúsculas/espacios. La migración falla sin eliminar ni fusionar usuarios si encuentra duplicados heredados: deben resolverse expresamente antes de volver a migrar.

## API

| Método y ruta | Rol | Operación |
|---|---|---|
| GET `/api/users/me/loyalty` | CLIENT | Tarjeta propia y premios |
| GET/PATCH `/api/admin/loyalty/settings` | ADMIN | Leer/actualizar programa |
| GET `/api/admin/loyalty/cards?search=<email-o-uuid>` | ADMIN | Tarjeta de cuenta o invitado e historial |
| POST `/api/admin/loyalty/stamps` | ADMIN | `{ search, reason }`, añade un sello |
| POST `/api/admin/loyalty/rewards/:id/redeem` | ADMIN | Canje administrativo único |
| GET `/api/admin/users/:id/loyalty` | ADMIN | Consulta por cuenta, compatible con backend anterior |
| POST `/api/admin/users/:id/loyalty/adjust` | ADMIN | `{ delta, reason }`, ajuste firmado |

El PATCH de settings acepta `isActive`, `stampsRequired`, `rewardDescription` y `rewardValidityDays`. Los endpoints de servicios aceptan `countsForLoyalty`. El endpoint de reserva autenticada conserva `useLoyaltyRewardId`; el de invitados lo rechaza. Los reportes usan el precio pagado y exponen `freeCutsRedeemed`.

## Migración y reversión

Aplicar únicamente en el clúster local ya preparado:

```sh
node scripts/setup-local.mjs --migrate
```

La migración `20270101020000_loyalty_guests_and_rewards` amplía el esquema: añade email a sellos/premios/ajustes y lo rellena desde sus usuarios existentes, permite propietarios invitados, agrega descripción y auditoría del canje e índices. No elimina registros ni reinicia sellos. El código previo a fidelidad funciona con el esquema ampliado: para revertir la aplicación, volver al commit de configuración y conservar la base ampliada y los datos nuevos. No ejecutar una migración descendente que haga `user_id` obligatorio cuando ya existan invitados, ni borrar esas filas para lograrlo. Una reversión física requiere un respaldo local previo o exportar y conservar los datos exclusivos del esquema nuevo; no se automatiza una pérdida de historial.

La referencia SQL en `backend/prisma/rollback` es solo local y rechaza invitados, descripciones personalizadas o auditoría que se perdería al retirar columnas. `verify-loyalty-migration.mjs` prueba backfill, rechazo de rollback con invitado, rollback seguro con preservación exacta de filas antiguas y reaplicación, en una base temporal propia dentro del clúster local; no toca las tablas de la base del dueño. No ejecutar rollback físico sobre la instalación del dueño con datos nuevos ni manipular su historial de Prisma: el camino normal de reversión es volver al código anterior y retener el esquema ampliado.

No se ejecutó esta migración en producción ni se autoriza despliegue automático con este PR.

## Pruebas reproducibles

Con PostgreSQL local activo:

```sh
npm run build --prefix backend
npm test --prefix backend
npm run build --prefix frontend
cd backend
node scripts/verify-loyalty-migration.mjs --write-test-data
npx tsx scripts/verify-loyalty.ts --write-test-data
```

La prueba de integración valida host, base y directorio real antes de escribir; crea fixtures UUID/email propios y los elimina al terminar, restaura la configuración previa y no reinicia ni borra datos del dueño. Comprueba carreras reales de completado, ajuste, canje y cambio de meta; cancelación, propiedad, invitados/verificación, permisos HTTP, canje por reserva/cancelación/reuso, precio cero y reportes. Usa el transporte JSON de Nodemailer, comprueba el destinatario y la descripción escapada y consume un enlace de verificación capturado. CI ejecuta esta misma prueba sobre su propio PostgreSQL aislado, además de los unitarios y builds.

Para inspeccionar correos de desarrollo sin envío real, iniciar el backend con `EMAIL_TRANSPORT=capture npm run dev`. Se guardan en `.local-dev/mail.ndjson` (ignorado, modo 600), incluidos enlaces privados de verificación/reset: no publicarlos. El modo captura se ignora en producción. SMTP vacío sin captura conserva el modo `[email:skipped]` anterior.

Se comprobó en navegador: administrador configura meta, busca cuenta, añade sello con motivo y canjea; barbero completa una cita y ve el premio disponible; cliente ve el premio; tarjeta a 390 px sin desbordamiento horizontal. Las capturas usan solo datos de prueba. La cita pasada de navegador se preparó directamente en la base para no esperar la duración de una visita. No se probó entrega de correo real ni producción.

Evidencia visual: [cliente escritorio](loyalty-evidence/client-desktop.png), [cliente móvil](loyalty-evidence/client-mobile.png), [premio en agenda](loyalty-evidence/barber-reward.png) y [canje administrativo](loyalty-evidence/admin-redemption.png). El premio del cliente se capturó antes de canjearlo y la administración después del canje.

La verificación local incluyó ambos builds, 168 unitarios, los 11 checks de configuración y el script de integración con PostgreSQL real. `prisma migrate diff` entre la base local y el schema no detectó diferencias. El lookup de email usa igualdad literal normalizada (no ILIKE), con prueba de `%` y `_` para evitar que se interpreten como comodines de otra identidad.

## Tarjeta visual Dragon Studio

La tarjeta reproduce la referencia del dueño con encabezado serif, dragón existente, marco doble ornamental y círculos de aro doble e interior discontinuo. Cada sello completado tapa su número con un emblema de contraste alto; la entrada dura 300 ms y se desactiva con `prefers-reduced-motion`. Sigue exclusivamente el tema global: fondo blanco y tinta oscura en claro, negro y tinta clara en oscuro.

El número de círculos sigue `stampsRequired`: meta 10 se presenta en dos filas de cinco; metas menores se centran y metas mayores añaden filas. El selector accesible permite dragón, tijeras o monograma DS y guarda solo una preferencia visual en el dispositivo. No acepta imágenes, HTML ni SVG del usuario y no incorpora NFC ni chip ficticios. Los premios, canjes, progreso y reglas de consumo siguen iguales: al generar un premio se consumen los sellos y empieza la siguiente tarjeta.

Capturas de la [matriz visual](loyalty-evidence/card-redesign):

- Escritorio, vacío/parcial/completo en [oscuro](loyalty-evidence/card-redesign/desktop-dark-partial.png) y [claro](loyalty-evidence/card-redesign/desktop-light-partial.png), con las seis combinaciones guardadas en el directorio.
- Móvil: [oscuro, meta 10](loyalty-evidence/card-redesign/mobile-dark-partial.png), [claro, meta 10](loyalty-evidence/card-redesign/mobile-light-partial.png), [meta 7](loyalty-evidence/card-redesign/mobile-dark-goal7.png), [meta 20](loyalty-evidence/card-redesign/mobile-light-goal20.png), [meta 3 a 320 px](loyalty-evidence/card-redesign/mobile-light-goal3-complete.png) y [monograma](loyalty-evidence/card-redesign/mobile-monogram.png).
- Panel real con la meta vigente de prueba, sin modificar la base: [oscuro](loyalty-evidence/card-redesign/live-client-dark.png) y [claro](loyalty-evidence/card-redesign/live-client-light.png), cambiado mediante el control de tema global.

La matriz 0/parcial/completo usa el componente real con datos de presentación en una página temporal de desarrollo, retirada al terminar; no añade sellos ni premios a la base. Se comprobaron conteo de casillas, números cubiertos, circularidad, reparto en filas y ausencia de overflow a 320/390 px. El selector conserva la opción tras recargar y rechaza preferencias desconocidas; con movimiento reducido se observaron cero animaciones. Contraste medido de tinta/fondo superior a 18:1 en ambos temas; el texto secundario del pie supera 7:1. Impeccable detect no informó hallazgos y la compilación frontend pasó.
