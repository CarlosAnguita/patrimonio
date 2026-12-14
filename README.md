# Patrimonio

App web instalable (PWA) para llevar el control del patrimonio personal: activos, evolución, rentabilidad (TWR, TIR), objetivos y proyecciones.

- **Privacidad:** este repositorio solo contiene código. Los datos viven únicamente en el navegador del móvil, cifrados con AES-GCM (clave derivada del PIN con PBKDF2-SHA256, 250.000 iteraciones). Copia de seguridad: exportar/importar JSON desde Ajustes.
- **Precios:** `prices.json` lo genera a diario la Action *Precios* (`scripts/fetch_prices.py`). La lista de valores está en un secreto del repositorio; en el JSON solo aparecen ids neutros (`p1`, `p2`…). Las criptomonedas se consultan desde el navegador (CoinGecko, Coinbase de respaldo).
- **Sin dependencias:** HTML + JS + SVG, funciona sin conexión gracias al service worker.

Archivos: `index.html` (interfaz), `logic.js` (cálculos: Dietz, TWR, XIRR, riesgo, FIFO, rebalanceo, proyección, cifrado), `model.js` (modelo de datos), `sw.js`, `manifest.json`.
