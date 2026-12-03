export function drawTheaterBackdrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
): void {
  // Local seed makes repeated texture builds identical without touching Math.random.
  let seed = 0x51c3a79d;
  const random = (): number => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 0x100000000;
  };
  type Curve = [number, number, number, number, number, number];
  const move = (x: number, y: number): void => ctx.moveTo(x * w, y * h);
  const line = (x: number, y: number): void => ctx.lineTo(x * w, y * h);
  const curve = (...p: Curve): void =>
    ctx.bezierCurveTo(p[0] * w, p[1] * h, p[2] * w, p[3] * h, p[4] * w, p[5] * h);
  const wash = (top: number, bottom: number, a: string, b: string): CanvasGradient => {
    const gradient = ctx.createLinearGradient(0, top * h, 0, bottom * h);
    gradient.addColorStop(0, a);
    gradient.addColorStop(1, b);
    return gradient;
  };
  const glow = (x: number, y: number, rx: number, ry: number, color: string): void => {
    ctx.save();
    ctx.translate(x * w, y * h);
    ctx.scale(rx * w, ry * h);
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, 'rgba(130, 143, 131, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  };
  const terrain = (startY: number, ridges: Curve[], paint: string | CanvasGradient): void => {
    ctx.beginPath();
    move(-0.04, startY);
    for (const ridge of ridges) curve(...ridge);
    line(1.04, 1.04);
    line(-0.04, 1.04);
    ctx.closePath();
    ctx.fillStyle = paint;
    ctx.fill();
  };

  ctx.save();
  try {
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#101f2d');
    sky.addColorStop(0.3, '#2a3f46');
    sky.addColorStop(0.58, '#696959');
    sky.addColorStop(0.73, '#6e6d5a');
    sky.addColorStop(1, '#344744');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    glow(0.3, 0.34, 0.36, 0.46, 'rgba(127, 151, 145, 0.12)');
    glow(0.58, 0.64, 0.63, 0.23, 'rgba(174, 143, 100, 0.14)');

    // Sparse, soft pinholes rather than a glittering star field.
    for (let i = 0; i < 72; i++) {
      const x = 0.025 + random() * 0.95;
      const y = 0.025 + random() * 0.39;
      if (Math.hypot((x - 0.28) * w / h, y - 0.3) < 0.09) continue;
      ctx.fillStyle = `rgba(215, 215, 192, ${0.12 + random() * 0.24})`;
      ctx.beginPath();
      ctx.arc(x * w, y * h, h * (0.00035 + random() * 0.0005), 0, Math.PI * 2);
      ctx.fill();
    }

    const moonX = 0.28 * w;
    const moonY = 0.3 * h;
    const moonRadius = 0.047 * h;
    glow(0.28, 0.3, 0.15 * h / w, 0.15, 'rgba(207, 199, 165, 0.12)');
    glow(0.28, 0.3, 0.074 * h / w, 0.074, 'rgba(221, 208, 168, 0.12)');
    const moon = ctx.createRadialGradient(
      moonX - moonRadius * 0.33, moonY - moonRadius * 0.3, moonRadius * 0.08,
      moonX, moonY, moonRadius,
    );
    moon.addColorStop(0, '#d8d2b8');
    moon.addColorStop(0.75, '#c7c3a9');
    moon.addColorStop(1, '#aaa995');
    ctx.fillStyle = moon;
    ctx.beginPath();
    ctx.arc(moonX, moonY, moonRadius, 0, Math.PI * 2);
    ctx.fill();
    // Contained, feathered mineral patches need no clipping or pixel readback.
    for (let i = 0; i < 34; i++) {
      const angle = random() * Math.PI * 2;
      const distance = Math.sqrt(random()) * moonRadius * 0.73;
      const radius = moonRadius * (0.055 + random() * 0.18);
      const x = moonX + Math.cos(angle) * distance;
      const y = moonY + Math.sin(angle) * distance;
      const crater = ctx.createRadialGradient(x, y, 0, x, y, radius);
      crater.addColorStop(0, `rgba(82, 99, 95, ${0.1 + random() * 0.13})`);
      crater.addColorStop(0.55, 'rgba(103, 112, 99, 0.09)');
      crater.addColorStop(1, 'rgba(103, 112, 99, 0)');
      ctx.fillStyle = crater;
      ctx.beginPath();
      ctx.ellipse(x, y, radius, radius * 0.76, angle, 0, Math.PI * 2);
      ctx.fill();
    }

    const cloud = (x: number, y: number, length: number, thickness: number): void => {
      for (let layer = 3; layer >= 0; layer--) {
        const t = thickness * (1 + layer * 0.48);
        ctx.fillStyle = wash(y - t, y + t, 'rgba(179, 181, 162, 0)', 'rgba(179, 181, 162, 0.035)');
        ctx.beginPath();
        move(x, y);
        curve(x + length * 0.16, y - t * 0.12, x + length * 0.24, y - t, x + length * 0.43, y - t * 0.47);
        curve(x + length * 0.65, y - t * 0.85, x + length * 0.79, y + t * 0.1, x + length, y - t * 0.19);
        curve(x + length * 0.72, y + t * 0.45, x + length * 0.34, y + t * 0.5, x, y);
        ctx.closePath();
        ctx.fill();
      }
    };
    cloud(-0.06, 0.205, 0.48, 0.012);
    cloud(0.14, 0.334, 0.37, 0.008);
    cloud(0.49, 0.25, 0.46, 0.012);
    cloud(0.66, 0.39, 0.4, 0.01);
    cloud(-0.05, 0.448, 0.42, 0.013);
    cloud(0.33, 0.48, 0.42, 0.008);

    // Broad, asymmetrical brush contours stay readable in the lower-45% game crop.
    terrain(0.49, [
      [0.04, 0.48, 0.09, 0.378, 0.137, 0.429],
      [0.175, 0.464, 0.179, 0.452, 0.212, 0.49],
      [0.251, 0.503, 0.272, 0.557, 0.308, 0.554],
      [0.358, 0.542, 0.399, 0.619, 0.46, 0.631],
      [0.523, 0.63, 0.547, 0.608, 0.59, 0.626],
      [0.638, 0.596, 0.664, 0.496, 0.702, 0.535],
      [0.738, 0.563, 0.79, 0.425, 0.817, 0.459],
      [0.856, 0.49, 0.887, 0.427, 0.919, 0.438],
      [0.974, 0.482, 1.004, 0.446, 1.04, 0.462],
    ], wash(0.39, 0.8, '#4c5d5b', '#667065'));
    terrain(0.594, [
      [0.03, 0.548, 0.047, 0.56, 0.087, 0.579],
      [0.13, 0.615, 0.165, 0.529, 0.198, 0.577],
      [0.234, 0.597, 0.267, 0.65, 0.3, 0.648],
      [0.359, 0.65, 0.393, 0.693, 0.463, 0.701],
      [0.529, 0.722, 0.571, 0.657, 0.61, 0.669],
      [0.66, 0.672, 0.698, 0.6, 0.741, 0.622],
      [0.795, 0.647, 0.835, 0.548, 0.882, 0.582],
      [0.944, 0.626, 0.981, 0.537, 1.04, 0.573],
    ], wash(0.52, 0.91, '#354e50', '#5d6b60'));
    glow(0.49, 0.689, 0.45, 0.12, 'rgba(168, 158, 122, 0.15)');
    terrain(0.7, [
      [0.04, 0.648, 0.086, 0.67, 0.129, 0.694],
      [0.193, 0.7, 0.247, 0.733, 0.281, 0.738],
      [0.342, 0.751, 0.381, 0.804, 0.468, 0.807],
      [0.532, 0.82, 0.591, 0.768, 0.642, 0.748],
      [0.696, 0.719, 0.759, 0.75, 0.803, 0.707],
      [0.869, 0.662, 0.935, 0.728, 1.04, 0.644],
    ], wash(0.65, 1, '#2c4545', '#40544c'));

    const fir = (x: number, base: number, height: number, width: number, color: string): void => {
      ctx.fillStyle = color;
      ctx.beginPath();
      move(x, base - height);
      for (let i = 1; i <= 7; i++) {
        const t = i / 7;
        const reach = width * t * (0.72 + random() * 0.28);
        curve(x - reach * 0.42, base - height * (1 - t + 0.12),
          x - reach * 0.64, base - height * (1 - t + 0.03), x - reach, base - height * (1 - t));
        line(x - reach * 0.51, base - height * (1 - t + 0.015));
      }
      line(x, base + height * 0.025);
      for (let i = 7; i >= 1; i--) {
        const t = i / 7;
        const reach = width * t * (0.73 + random() * 0.27);
        line(x + reach, base - height * (1 - t));
        curve(x + reach * 0.65, base - height * (1 - t + 0.045),
          x + reach * 0.26, base - height * (1 - t + 0.15), x + width * (t - 1 / 7) * 0.4,
          base - height * (1 - t + 1 / 7));
      }
      ctx.closePath();
      ctx.fill();
    };
    for (let i = 0; i < 62; i++) {
      const right = i >= 31;
      const x = right ? 0.655 + random() * 0.38 : random() * 0.345;
      const edge = Math.abs(x - 0.5) * 2;
      const base = 0.835 - edge * 0.04 + random() * 0.055;
      const height = 0.032 + random() * 0.065 + edge * 0.025;
      fir(x, base, height, height * 0.16, i % 2 ? '#344d49' : '#3a524d');
    }

    // The castle sits on a shoulder above the valley, never behind the puppet.
    terrain(0.96, [
      [0.23, 0.96, 0.42, 0.94, 0.566, 0.893],
      [0.629, 0.852, 0.637, 0.815, 0.671, 0.797],
      [0.708, 0.77, 0.768, 0.786, 0.816, 0.771],
      [0.876, 0.75, 0.973, 0.818, 1.04, 0.766],
    ], wash(0.76, 1, '#344940', '#2f4742'));

    const window = (x: number, y: number, width: number, height: number, lit: boolean): void => {
      ctx.beginPath();
      move(x - width / 2, y + height);
      line(x - width / 2, y + height * 0.32);
      curve(x - width / 2, y + height * 0.14, x - width * 0.2, y + height * 0.08, x, y);
      curve(x + width * 0.2, y + height * 0.08, x + width / 2, y + height * 0.14, x + width / 2, y + height * 0.32);
      line(x + width / 2, y + height);
      ctx.closePath();
      ctx.fillStyle = lit ? 'rgba(180, 146, 91, 0.48)' : 'rgba(14, 32, 33, 0.52)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(145, 145, 112, 0.15)';
      ctx.lineWidth = h * 0.0006;
      ctx.stroke();
    };
    const tower = (x: number, base: number, width: number, height: number, roof: number, lit: boolean): void => {
      const top = base - height;
      const left = x - width / 2;
      const right = x + width / 2;
      const stone = ctx.createLinearGradient(left * w, 0, right * w, 0);
      stone.addColorStop(0, '#606456');
      stone.addColorStop(0.23, '#4b554a');
      stone.addColorStop(0.7, '#34443e');
      stone.addColorStop(1, '#293d38');
      ctx.fillStyle = stone;
      ctx.beginPath();
      move(left, base);
      line(left + width * 0.05, top);
      line(right - width * 0.05, top);
      line(right, base);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = wash(top - roof, top, '#263c3c', '#304443');
      ctx.beginPath();
      move(left - width * 0.14, top + 0.002);
      curve(x - width * 0.3, top - roof * 0.29, x - width * 0.12, top - roof * 0.77, x, top - roof);
      curve(x + width * 0.11, top - roof * 0.7, x + width * 0.34, top - roof * 0.23, right + width * 0.14, top + 0.002);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(165, 159, 117, 0.28)';
      ctx.lineWidth = h * 0.0008;
      ctx.beginPath();
      move(left - width * 0.1, top + 0.003);
      line(right + width * 0.1, top + 0.003);
      move(x, top - roof - 0.01);
      line(x, top - roof + 0.007);
      move(left, base - 0.024);
      line(right, base - 0.024);
      ctx.stroke();
      const rows = Math.max(1, Math.floor(height / 0.032));
      for (let row = 0; row < rows; row++) {
        window(x - width * 0.12, top + 0.012 + row * 0.03, width * 0.16, 0.014, lit && row === rows - 2);
      }
    };

    // Rear towers, broad residential wings, then the moon-facing front towers.
    tower(0.708, 0.775, 0.023, 0.14, 0.037, false);
    tower(0.777, 0.779, 0.019, 0.135, 0.046, false);
    ctx.fillStyle = wash(0.649, 0.791, '#4a5548', '#2d413a');
    ctx.fillRect(0.683 * w, 0.682 * h, 0.124 * w, 0.107 * h);
    ctx.fillRect(0.71 * w, 0.648 * h, 0.062 * w, 0.139 * h);
    ctx.fillStyle = '#2a3e3c';
    ctx.beginPath();
    move(0.677, 0.684);
    line(0.697, 0.659);
    line(0.794, 0.66);
    line(0.813, 0.684);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    move(0.704, 0.651);
    line(0.723, 0.617);
    line(0.761, 0.624);
    line(0.779, 0.652);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(156, 151, 113, 0.24)';
    ctx.lineWidth = h * 0.001;
    for (const y of [0.691, 0.727, 0.765, 0.782]) {
      ctx.beginPath();
      move(0.684, y);
      line(0.805, y - 0.001);
      ctx.stroke();
    }
    for (let col = 0; col < 8; col++) {
      for (let row = 0; row < 2; row++) {
        window(0.691 + col * 0.015, 0.703 + row * 0.036, 0.0033, 0.016,
          (row === 1 && col === 2) || (row === 0 && col === 6));
      }
    }
    tower(0.68, 0.795, 0.025, 0.124, 0.066, true);
    tower(0.735, 0.788, 0.025, 0.196, 0.071, true);
    tower(0.763, 0.789, 0.018, 0.118, 0.034, false);
    tower(0.811, 0.79, 0.022, 0.102, 0.046, true);
    window(0.716, 0.756, 0.011, 0.032, false);
    // Broken masonry dabs, not a mechanically repeating brick grid.
    ctx.strokeStyle = 'rgba(170, 159, 122, 0.12)';
    ctx.lineWidth = h * 0.00065;
    ctx.beginPath();
    for (let i = 0; i < 48; i++) {
      const x = 0.686 + random() * 0.117;
      const y = 0.693 + random() * 0.091;
      move(x, y);
      line(x + 0.001 + random() * 0.002, y);
    }
    ctx.stroke();
    glow(0.733, 0.8, 0.15, 0.057, 'rgba(142, 150, 122, 0.14)');

    // A wide, soft river reflection; its edges dissolve into the open acting area.
    const river = (): void => {
      ctx.beginPath();
      move(0.516, 0.685);
      curve(0.485, 0.73, 0.465, 0.76, 0.507, 0.8);
      curve(0.55, 0.837, 0.577, 0.845, 0.523, 0.881);
      curve(0.451, 0.925, 0.464, 0.974, 0.536, 1.06);
    };
    for (const [width, opacity] of [[0.092, 0.035], [0.062, 0.045], [0.038, 0.055], [0.018, 0.04]] as const) {
      ctx.lineWidth = h * width;
      ctx.strokeStyle = wash(0.68, 1.05, `rgba(168, 178, 153, ${opacity * 0.5})`, `rgba(154, 176, 158, ${opacity})`);
      river();
      ctx.stroke();
    }
    glow(0.509, 0.84, 0.19, 0.15, 'rgba(147, 164, 144, 0.14)');
    glow(0.51, 1.015, 0.2, 0.17, 'rgba(156, 171, 150, 0.16)');

    // Low banks and overlapping forest masses give the visible crop real depth.
    terrain(0.81, [
      [0.025, 0.792, 0.081, 0.816, 0.125, 0.832],
      [0.194, 0.845, 0.228, 0.918, 0.309, 0.946],
      [0.371, 0.963, 0.401, 1.028, 0.438, 1.04],
      [0.7, 1.08, 0.927, 1.09, 1.04, 1.08],
    ], wash(0.8, 1, '#263e39', '#1c3432'));
    terrain(1.08, [
      [0.28, 1.1, 0.533, 1.09, 0.626, 1.036],
      [0.663, 0.991, 0.71, 0.95, 0.755, 0.943],
      [0.823, 0.898, 0.872, 0.86, 0.915, 0.872],
      [0.97, 0.875, 1.012, 0.823, 1.04, 0.831],
    ], wash(0.83, 1.04, '#253d36', '#1b3230'));
    for (let i = 0; i < 54; i++) {
      const right = i >= 27;
      const x = right ? 0.725 + random() * 0.31 : random() * 0.295;
      const edge = Math.abs(x - 0.5) * 2;
      const base = 1.025 - edge * 0.1 + random() * 0.045;
      const height = 0.065 + random() * 0.13;
      fir(x, base, height, height * (0.16 + random() * 0.045), i % 3 ? '#233d36' : '#2b453b');
    }

    const branch = (x: number, y: number, length: number, angle: number, depth: number): void => {
      const endX = x + Math.cos(angle) * length * h / w;
      const endY = y + Math.sin(angle) * length;
      ctx.lineWidth = h * length * (depth + 1) * 0.028;
      ctx.strokeStyle = depth > 1 ? '#21352f' : '#2a3d33';
      ctx.beginPath();
      move(x, y);
      curve(x + (endX - x) * 0.2, y - length * 0.38,
        endX - length * 0.017, endY + length * 0.19, endX, endY);
      ctx.stroke();
      if (depth > 0) {
        branch(endX, endY, length * (0.61 + random() * 0.12), angle - 0.37 - random() * 0.36, depth - 1);
        branch(endX, endY, length * (0.59 + random() * 0.13), angle + 0.29 + random() * 0.4, depth - 1);
      } else {
        for (let i = 0; i < 6; i++) {
          const rx = length * (0.36 + random() * 0.46) * h;
          const ry = length * (0.3 + random() * 0.35) * h;
          ctx.fillStyle = i % 2 ? 'rgba(36, 57, 44, 0.64)' : 'rgba(49, 67, 49, 0.5)';
          ctx.beginPath();
          ctx.ellipse(endX * w + (random() - 0.5) * length * h,
            endY * h + (random() - 0.5) * length * h, rx, ry, random() * 2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };
    branch(0.069, 1.03, 0.216, -1.38, 4);
    branch(0.172, 1.06, 0.14, -1.7, 3);
    branch(0.951, 1.04, 0.224, -1.79, 4);
    branch(0.85, 1.07, 0.131, -1.44, 3);

    // Transparent horizontal scumbles unify the valley, without bright streaks.
    for (let i = 0; i < 8; i++) {
      const y = 0.76 + i * 0.034;
      glow(0.43 + random() * 0.14, y, 0.15 + random() * 0.07, 0.008 + random() * 0.007,
        'rgba(148, 163, 143, 0.035)');
    }

    // Bounded brush-grain work, batched into four paths. No per-pixel canvas calls.
    for (let pass = 0; pass < 4; pass++) {
      ctx.strokeStyle = pass % 2 ? 'rgba(193, 183, 147, 0.032)' : 'rgba(12, 31, 34, 0.035)';
      ctx.lineWidth = h * (pass < 2 ? 0.00065 : 0.0012);
      ctx.beginPath();
      for (let i = 0; i < 420; i++) {
        const x = random();
        const y = random();
        if (x > 0.38 && x < 0.63 && y > 0.45) continue;
        const length = 0.0008 + random() * 0.003;
        move(x, y);
        line(x + length, y - length * 0.25);
      }
      ctx.stroke();
    }
  } finally {
    ctx.restore();
  }
}
