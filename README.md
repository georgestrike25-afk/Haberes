# Haberes

App web (PWA) para calcular el sueldo a partir de las guardias y controlar el recibo.
Funciona en Android y iPhone, se instala desde el navegador y anda sin internet.

**Tus datos no salen del teléfono:** turnos, cobros y configuración se guardan solo en el navegador de cada uno.
No hay servidor ni cuentas.

## Qué hace

- **Cobro del mes:** cuánto tendría que entrar en la cuenta (sueldo del período anterior + aguinaldo en junio y diciembre) y si te pagaron bien.
- **Turnos:** se importan del calendario de Google (archivo `.ics` o el `.zip` que exporta Google) o se cargan a mano.
- **Recibo:** el detalle de cada período, igual que el recibo: básico, antigüedad, pasivas, extras, nocturnas, colectas, descuentos y neto.
- **Lo que me deben:** lo que falta cobrar, con el mensaje de WhatsApp para reclamarlo.
- **Compartir:** un link con la escala y las reglas para que un compañero no tenga que cargarlas.

## Etiquetas del calendario

El título de cada evento lleva una etiqueta: `[BASICO]`, `[EXTRA]`, `[ACTIVACION]`, `[PASIVA]`, `[COLECTA]`,
`[CONVENIO-5]`, `[FERIADO]`, `[VACACIONES]`, `[TRANSPORTE] monto`. También se pueden configurar palabras propias.

## Publicar cambios

Es una página estática (sin compilar). Se publica con GitHub Pages desde la rama `main`.
Al cambiar algo, subí `VERSION` en `sw.js`: los teléfonos ven el aviso «Hay una versión nueva».
