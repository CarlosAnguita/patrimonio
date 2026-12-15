# Patrimonio

App web instalable (PWA) para llevar el control del patrimonio personal: activos, evolución, rentabilidad (TWR, TIR), objetivos y proyecciones.

- **Privacidad:** este repositorio solo contiene código. Los datos viven únicamente en el navegador del móvil, cifrados con AES-GCM (clave derivada del PIN con PBKDF2-SHA256, 250.000 iteraciones). Copia de seguridad: exportar/importar JSON desde Ajustes.
- **Sincronización entre equipos (v1.4):** opcional. Los datos se guardan en un repositorio **privado y aparte** (`patrimonio-data`) como un único archivo cifrado en el navegador (AES-GCM, clave del PIN, sal e IV aleatorios en cada escritura): GitHub solo ve texto cifrado. Fusión a tres bandas por registro y campo; si se cambia lo mismo en dos equipos, la app pregunta. El token de GitHub se guarda cifrado en cada equipo y nunca en este repositorio.
- **Resumen semanal para el asesor (v1.5):** opcional y desactivable en Ajustes. Si la sincronización está activada, la app publica un resumen legible (sin ISIN ni tokens) en `summary/` del repositorio privado `patrimonio-data` y lee los comentarios de `comments/`. Ningún dato personal se guarda en este repositorio público.
- **Plan 2027 (v1.6):** tarjeta opcional en Objetivos con el líquido hacia un objetivo (mes estimado de llegada calculado), lo que deja un mes normal y tres reglas cortas. Todas las cifras las escribe el usuario en la app; se guardan cifradas con el PIN y se sincronizan cifradas. El código no contiene ningún importe y el plan no se incluye en el resumen semanal.
- **Precios:** `prices.json` lo genera a diario la Action *Precios* (`scripts/fetch_prices.py`). La lista de valores está en un secreto del repositorio; en el JSON solo aparecen ids neutros (`p1`, `p2`…). Las criptomonedas se consultan desde el navegador (CoinGecko, Coinbase de respaldo).
- **Sin dependencias:** HTML + JS + SVG, funciona sin conexión gracias al service worker.

Archivos: `index.html` (interfaz), `logic.js` (cálculos: Dietz, TWR, XIRR, riesgo, FIFO, rebalanceo, proyección, cifrado), `model.js` (modelo de datos), `sync.js` (sincronización cifrada y fusión), `analysis.js` (análisis, alertas, resumen semanal y comentarios), `sw.js`, `manifest.json`.
