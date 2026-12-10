(() => {
  const canvas = document.getElementById('heroGlobe');
  const toggle = document.getElementById('motionToggle');
  if (!(canvas instanceof HTMLCanvasElement) || !toggle) return;

  const size = 360;
  const context = canvas.getContext('2d', { alpha: true });
  const frame = context.createImageData(size, size);
  const sourceCanvas = document.createElement('canvas');
  const sourceContext = sourceCanvas.getContext('2d', { willReadFrequently: true });
  const sourceImage = new Image();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let sourcePixels;
  let sourceSize;
  let animationFrame;
  let paused = reducedMotion;
  let phase = 0;
  let lastTime = 0;
  let lastPaint = 0;

  canvas.width = size;
  canvas.height = size;

  function render(angle) {
    if (!sourcePixels) return;
    const output = frame.data;
    const radius = size * 0.492;
    const center = size / 2;
    const sourceRadius = sourceSize * 0.47;
    const sourceCenter = sourceSize / 2;

    for (let py = 0; py < size; py += 1) {
      const ny = (py - center) / radius;
      for (let px = 0; px < size; px += 1) {
        const out = (py * size + px) * 4;
        const nx = (px - center) / radius;
        const distance2 = nx * nx + ny * ny;
        if (distance2 > 1) {
          output[out + 3] = 0;
          continue;
        }

        const latitudeCosine = Math.sqrt(Math.max(0.0001, 1 - ny * ny));
        const relativeLongitude = Math.asin(Math.max(-1, Math.min(1, nx / latitudeCosine)));
        const sourceX = Math.sin(relativeLongitude + angle) * latitudeCosine;
        const sx = Math.max(0, Math.min(sourceSize - 1, Math.round(sourceCenter + sourceX * sourceRadius)));
        const sy = Math.max(0, Math.min(sourceSize - 1, Math.round(sourceCenter + ny * sourceRadius)));
        const input = (sy * sourceSize + sx) * 4;

        const depth = Math.sqrt(1 - distance2);
        const light = 0.69 + depth * 0.31;
        output[out] = sourcePixels[input] * light;
        output[out + 1] = sourcePixels[input + 1] * light;
        output[out + 2] = sourcePixels[input + 2] * light;
        output[out + 3] = sourcePixels[input + 3] * Math.min(1, (1 - Math.sqrt(distance2)) * 18);
      }
    }
    context.putImageData(frame, 0, 0);
  }

  function animate(time) {
    if (!lastTime) lastTime = time;
    if (!paused && !document.hidden) phase = (phase + (time - lastTime) / 24000 * Math.PI * 2) % (Math.PI * 2);
    lastTime = time;
    if (time - lastPaint > 40) {
      render(phase);
      lastPaint = time;
    }
    animationFrame = requestAnimationFrame(animate);
  }

  sourceImage.onload = () => {
    sourceSize = 640;
    sourceCanvas.width = sourceSize;
    sourceCanvas.height = sourceSize;
    sourceContext.clearRect(0, 0, sourceSize, sourceSize);
    sourceContext.drawImage(sourceImage, 0, 0, sourceSize, sourceSize);
    sourcePixels = sourceContext.getImageData(0, 0, sourceSize, sourceSize).data;
    render(0);
    animationFrame = requestAnimationFrame(animate);
  };
  sourceImage.src = '/assets/globe-spectrum.png';

  toggle.textContent = paused ? 'Play motion' : 'Pause motion';
  toggle.setAttribute('aria-pressed', String(paused));
  toggle.onclick = () => {
    paused = !paused;
    lastTime = performance.now();
    toggle.textContent = paused ? 'Play motion' : 'Pause motion';
    toggle.setAttribute('aria-pressed', String(paused));
  };

  addEventListener('pagehide', () => cancelAnimationFrame(animationFrame), { once: true });
})();
