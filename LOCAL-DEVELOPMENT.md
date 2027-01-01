# Desarrollo local aislado

El proyecto mantiene Express + Prisma + PostgreSQL y React + Vite. Este flujo usa PostgreSQL nativo, sin servicios de pago ni conexiones a producción.

## Primera preparación

Requisitos: Node 20+ y PostgreSQL con `initdb`, `postgres`, `psql`, `createdb`, `pg_ctl` y `pg_isready` en PATH. Ejecutar los comandos desde la raíz del checkout, con puertos 3000, 5173 y 55439 disponibles.

```sh
npm ci --prefix backend
npm ci --prefix frontend
node scripts/setup-local.mjs
```

Sin opciones, el script crea solo los archivos y el clúster faltantes. **No arranca PostgreSQL, no aplica migraciones y no carga datos.** Puede repetirse sin reemplazar los archivos existentes. Si encuentra un clúster existente pero falta su `.env`, se detiene para evitar generar una contraseña distinta.

Los secretos aleatorios quedan en `backend/.env`; las contraseñas de las tres cuentas de prueba quedan en `.local-dev/accounts.json`. Ambos están ignorados por Git y se crean con permisos 600; `.local-dev` tiene permisos 700. Consultar las credenciales solo en esos archivos locales. No añadirlos al repositorio ni adjuntar logs que los contengan.

## Arranque diario

Abrir tres terminales en este checkout. Primero PostgreSQL:

```sh
postgres -D .local-dev/postgres
```

En otra terminal, esperar a que acepte conexiones:

```sh
pg_isready -h 127.0.0.1 -p 55439
```

Solo en la primera preparación, después de arrancar PostgreSQL:

```sh
node scripts/setup-local.mjs --migrate
node scripts/setup-local.mjs --seed
```

`--migrate` crea la base local si falta y ejecuta únicamente `prisma migrate deploy`; **no ejecuta ningún seed**. `--seed` carga explícitamente los datos locales faltantes, sin ejecutar el seed original, borrar usuarios, reponer precios, cambiar contraseñas ni pisar horarios editados. Rechaza cuentas existentes cuyo rol o contraseña difieran del archivo local. Repetirlo conserva los datos existentes; agrega las relaciones/fixtures faltantes. No se necesita para el arranque diario.

Antes de escribir, ambos comandos exigen las dos conexiones locales designadas, modo development e integraciones externas vacías; además comprueban que `SHOW data_directory` corresponda exactamente al clúster de este checkout. Se rechazan parámetros de conexión alternativos, otros hosts, puertos y bases. No ejecutar estos scripts con archivos de producción.

Backend, en su propia terminal:

```sh
cd backend
npm run dev
```

Frontend, en su propia terminal desde la raíz:

```sh
cd frontend
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Frontend: http://127.0.0.1:5173 · Salud API: http://127.0.0.1:3000/api/health · Swagger: http://127.0.0.1:3000/api/docs.
Los tres procesos escuchan solo en loopback. El proxy existente de Vite resuelve `/api` y `/uploads` contra el backend en 3000. La salud HTTP no comprueba por sí sola la base de datos.

En Orca se pueden crear terminales persistentes desde la raíz:

```sh
orca-ide ports --json
orca-ide terminal list --json
orca-ide terminal create --worktree current --title 'Dragonbarber PostgreSQL local' --command 'postgres -D .local-dev/postgres' --keep-open --json
orca-ide terminal create --worktree current --title 'Dragonbarber backend local' --command 'cd backend && npm run dev' --keep-open --json
orca-ide terminal create --worktree current --title 'Dragonbarber frontend local' --command 'cd frontend && npm run dev -- --host 127.0.0.1 --port 5173 --strictPort' --keep-open --json
```

No crear instancias duplicadas si los puertos ya están ocupados. `--keep-open` conserva las terminales al terminar un worker; no configura arranque automático tras reiniciar la máquina.

## Parada y reinicio

Ctrl+C detiene backend y frontend en sus terminales. Desde la raíz, detener PostgreSQL limpiamente:

```sh
pg_ctl -D .local-dev/postgres stop -m fast
```

Para reiniciar, repetir los comandos de arranque. No borrar `.local-dev`: contiene toda la base y las credenciales. Para cerrar una terminal Orca, usar `orca-ide terminal list --json` y después `orca-ide terminal close --terminal <handle> --json` solo con el handle correspondiente a este proyecto.

## Verificación

```sh
node --test scripts/local-config.test.mjs
npm run build --prefix backend
npm test --prefix backend
npm run build --prefix frontend
```

Con base, API y frontend activos y fixtures locales cargados, el smoke check requiere una opción explícita porque escribe datos:

```sh
node scripts/check-local.mjs --write-test-data
```

Comprueba contenido real de servicios, barberos y portafolio; registro/login, perfiles y permisos de los tres roles; reserva cliente/invitado, rechazo de solapamiento, cancelación y liberación de horario. Crea un usuario de prueba y dos reservas canceladas por ejecución. No imprime contraseñas ni tokens. Hay límite de 10 solicitudes de autenticación cada 15 minutos por IP: repetir pruebas y logins puede devolver 429.

## Integraciones y límites

SMTP permanece vacío: no hay envío real. El modo existente registra `[email:skipped]` con destinatario y asunto y señala el fallo; los recordatorios no quedan marcados como enviados. No es una bandeja de captura y no permite completar recuperación/verificación a partir de un email. Registro y reservas toleran ese fallo según el comportamiento existente.

Sin token de Vercel Blob, las subidas usan `backend/uploads`; el fixture de portafolio usa una imagen ya incluida en el frontend. Los scripts no simulan entrega de correo ni servicios externos. La compilación, los tests y el smoke check no equivalen a probar subidas, recordatorios, reportes exhaustivos o fidelidad de extremo a extremo; esos recorridos requieren validación específica.
