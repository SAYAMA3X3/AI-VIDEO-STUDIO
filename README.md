# AI Video Studio

Estudio cinematográfico digital con inteligencia artificial.

## Qué funciona hoy

- **Asistente creativo** en español, con la API real de Claude: convierte una idea en guion, personajes, escenas y diálogos. Escribe en vivo, se puede detener y reintentar, y sigue trabajando aunque recargues la página.
- **Parámetros** de formato, duración, género, estilo, acento de los diálogos (neutro o dominicano) y resolución, que el asistente tiene en cuenta.
- **Imágenes de referencia** (JPG, PNG o WebP) que el asistente ve, con vista previa en el encuadre elegido.
- **Etapas con aprobación**: guion, personajes y escenas se revisan y aprueban una por una y en orden. Nada avanza ni gasta sin tu visto bueno. Una etapa aprobada se puede reabrir; las siguientes conservan su contenido y piden otra aprobación.
- **Fichas de personajes y escenas** editables, que puedes escribir tú o pedir al asistente. Antes de cada generación ves su costo aproximado, y puedes detenerla, reintentarla o pedir cambios.
- **Guardado automático**: reintenta si se cae la conexión y avisa si el proyecto cambió en otra ventana.
- **Biblioteca** de proyectos e **historial** de generaciones con estado, errores y costo estimado.

Todavía no hay generación de imágenes, video ni voces, ni editor o exportación. Esas etapas aparecen en la tira como «Próximamente», sin botones.

## Ponerlo en marcha

Necesitas [Docker Desktop](https://www.docker.com/products/docker-desktop/) abierto.

1. Copia `.env.example` como `.env` y pega tu [clave de API de Anthropic](https://platform.claude.com/settings/keys) en `ANTHROPIC_API_KEY`. Sin clave, el estudio funciona pero el asistente no responde.
2. En la carpeta del proyecto, ejecuta:

   ```
   docker compose up --build -d
   ```

3. Abre <http://localhost:3000>.

Para pararlo: `docker compose down`. Tus proyectos se conservan. Con `docker compose down -v` se borran para siempre.

El uso del asistente se cobra en tu cuenta de Anthropic. El costo que muestra la aplicación es una estimación con las tarifas de `backend/app/assistant/pricing.py`; la factura es la de Anthropic. El modelo predeterminado, Claude Opus 5.6, exige que Anthropic conserve los datos 30 días.

El estudio solo es accesible desde tu equipo. No lo publiques en internet sin añadir antes un inicio de sesión.

## Arquitectura

| Parte | Tecnología |
| --- | --- |
| `frontend/` | Next.js, React y Tailwind CSS. Reenvía `/api` al servidor, así que el navegador nunca ve las claves. |
| `backend/` | Python, FastAPI, SQLAlchemy y PostgreSQL, con migraciones de Alembic. |
| Archivos | Carpeta local, detrás de `backend/app/storage.py` para poder pasar a la nube. |

- Un asistente nuevo implementa la interfaz de `backend/app/assistant/base.py`.
- Las etapas están en `backend/app/stages.py`. Los campos de cada ficha se definen en `schemas.py` y las instrucciones para generarla, en `assistant/stage_writer.py`.
- La tabla `generations` registra cada intento con su proveedor, estado y costo, y está pensada para guardar también los de imagen, video y voz.
- Los colores y la tipografía se cambian en `frontend/src/app/globals.css`.
- Redis, Celery y FFmpeg llegarán con la generación de video, que es cuando hacen falta.

## Desarrollo sin Docker

Requiere [uv](https://docs.astral.sh/uv/), Node.js 22 y PostgreSQL con un usuario `studio` (contraseña `studio`) y las bases `studio` y `studio_test`.

```
cd backend
uv sync
uv run alembic upgrade head
uv run uvicorn app.main:app --reload
```

```
cd frontend
npm install
npm run dev
```

Pruebas: `uv run pytest` en `backend/`; `npm test`, `npm run lint` y `npm run build` en `frontend/`.
