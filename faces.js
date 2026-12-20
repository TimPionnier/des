// Dessin des faces de dés : points (P1), chiffres (N1), mains (M, images dans img/)

const PIPS = { 1: [4], 2: [2, 6], 3: [2, 4, 6], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

// ---------- Dessin d'une face sur un canvas ----------
const BG = { P1: '#f7f7f9', N1: '#f7f7f9', M: '#f0f0f0' };
const handImages = {};
function handImage(v) {
  if (!handImages[v]) {
    const img = new Image();
    img.src = new URL(`./img/main-${v}.png`, import.meta.url).href;
    handImages[v] = img.decode().then(() => img);
  }
  return handImages[v];
}

export async function drawFace(v, style, size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = BG[style];
  g.fillRect(0, 0, size, size);

  if (style === 'P1') {
    const r = size * 0.085;
    PIPS[v].forEach((i) => {
      const x = size * (0.25 + 0.25 * (i % 3));
      const y = size * (0.25 + 0.25 * Math.floor(i / 3));
      const grd = g.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
      grd.addColorStop(0, '#3a3a3a');
      grd.addColorStop(1, '#000');
      g.fillStyle = grd;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    });
  } else if (style === 'N1') {
    g.fillStyle = '#1d2230';
    g.font = `900 ${size * 0.62}px system-ui, -apple-system, "Segoe UI", Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(v), size / 2, size * 0.54);
  } else {
    const img = await handImage(v);
    const m = size * 0.03;
    g.drawImage(img, m, m, size - 2 * m, size - 2 * m);
  }
  return c;
}
