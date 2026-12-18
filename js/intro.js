// Animación y sonido al abrir la app. El sonido se genera acá mismo (sin archivos): tres notas suaves
// que suben junto con la flecha. Dura menos de un segundo.

const NOTAS = [ // [segundo desde que abre la app, frecuencia]
  [0.40, 523.25], // do
  [0.57, 659.25], // mi
  [0.76, 783.99], // sol
];

/** Toca el sonido. `alAbrir`: sincronizado con la animación (si la app tardó en cargar, no suena tarde). */
export function sonidoInicio(alAbrir = true) {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  const ahora = performance.now() / 1000;
  const corrimiento = alAbrir ? ahora : 0.3;
  if (alAbrir && ahora > 0.9) return; // ya pasó la animación
  let ctx;
  try { ctx = new AC(); } catch (err) { return; }
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  const t0 = ctx.currentTime;
  const salida = ctx.createGain();
  salida.gain.value = 0.18;
  salida.connect(ctx.destination);
  for (const [seg, f] of NOTAS) {
    const t = t0 + Math.max(0, seg - corrimiento);
    for (const [tipo, mult, vol] of [['sine', 1, 1], ['sine', 2, 0.18]]) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = tipo;
      osc.frequency.value = f * mult;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
      osc.connect(g).connect(salida);
      osc.start(t);
      osc.stop(t + 0.4);
    }
  }
  // Si el navegador no dejó sonar ahora, que no suene más tarde de golpe.
  setTimeout(() => { if (ctx.state !== 'closed') ctx.close().catch(() => {}); }, 1400);
}

/** Saca la animación cuando termina. */
export function iniciarIntro(conSonido) {
  const intro = document.getElementById('intro');
  if (!intro) return;
  const reducido = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reducido) { intro.remove(); return; }
  if (conSonido) sonidoInicio(true);
  setTimeout(() => intro.remove(), 1500);
}
