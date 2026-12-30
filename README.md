# Galgomanía

App de carreras de galgos (Reino Unido e Irlanda) para Chemari:
https://chemari45.github.io/galgomania/

- Al abrir muestra las carreras del día ordenadas por hora de España, con el galgo
  recomendado a ganador en cada carrera según forma reciente, historial en la pista
  y distancia, y resultados saliendo de ese cajón.
- Datos reales de Sporting Life (fuente pública gratuita, sin clave), descargados
  por GitHub Actions varias veces al día a `data/carreras.json`. Si la fuente falla,
  se mantiene el JSON anterior.
- La app no apuesta: el botón lleva a bet365 para apostar allí con su cuenta.
- Limitación: las cuotas en directo no son gratis; la recomendación se basa en
  historial y forma, no en cuotas de la casa.
