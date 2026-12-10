// Dark theme (Delphic Global). Background, text and border colours become CSS variables whose fallback is the light colour, so light mode
// renders exactly as before; `html.app-dark` supplies the dark values (screen only, so printing stays light). Backgrounds, text and
// borders are mapped separately: a pale background turns dark while solid buttons keep their colour and their white text.
import colors from 'tailwindcss/colors';
import plugin from 'tailwindcss/plugin';

const rgb = (hex) => {
  const h = hex.slice(1);
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
};
const channels = (c) => (Array.isArray(c) ? c.join(' ') : c);
const mix = (top, base, amount) => top.map((v, i) => Math.round(v * amount + base[i] * (1 - amount)));

// Soft graphite, not black: page 28/31/38, sidebar a step lighter, cards a step above that.
const SURFACE = [38, 43, 52];
const BRAND = [74, 139, 201];
const GREY_LIGHT = { 50: '#f3f5fa', 100: '#e8ebf2', 200: '#d8dce6', 300: '#b8c0d0', 400: '#8b96ab', 500: '#5c6f86', 600: '#48586e', 700: '#3b485a', 800: '#333e4c', 900: '#2d3541' };
const GREY_DARK = {
  bg: { 50: [44, 50, 60], 100: [50, 57, 68], 200: [62, 70, 83], 300: [78, 87, 102], 400: [101, 111, 127] },
  text: { 200: [84, 92, 105], 300: [108, 117, 131], 400: [136, 145, 159], 500: [157, 165, 178], 600: [181, 188, 199], 700: [201, 207, 216], 800: [218, 222, 229], 900: [232, 235, 240] },
  border: { 50: [47, 53, 63], 100: [53, 60, 71], 200: [65, 73, 86], 300: [83, 92, 108] },
};

// The app's own status names take their shades from the matching Tailwind hue.
const STATUS = { success: 'emerald', warning: 'amber', danger: 'red', info: 'blue' };
const STATUS_LIGHT = {
  success: { 50: '#ecfdf5', 100: '#d1fae5', 500: '#10b981', 600: '#059669', 700: '#047857' },
  warning: { 50: '#fffbeb', 100: '#fef3c7', 500: '#f59e0b', 600: '#d97706', 700: '#b45309' },
  danger: { 50: '#fef2f2', 100: '#fee2e2', 500: '#ef4444', 600: '#dc2626', 700: '#b91c1c' },
  info: { 50: '#eff6ff', 100: '#dbeafe', 500: '#3b82f6', 600: '#2563eb', 700: '#1d4ed8' },
};
const HUES = ['slate', 'gray', 'red', 'orange', 'amber', 'yellow', 'lime', 'green', 'emerald', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose'];

const TINT = { bg: { 50: 0.09, 100: 0.14, 200: 0.22 }, border: { 50: 0.14, 100: 0.2, 200: 0.28, 300: 0.4 } };
const TEXT_SHADE = { 600: 300, 700: 300, 800: 200, 900: 200 };

const vars = {};
const theme = { bg: {}, text: {}, border: {} };
function set(kind, name, shade, light, dark) {
  const key = `--dk-${kind}-${name}${shade ? `-${shade}` : ''}`;
  vars[key] = channels(dark);
  const value = `rgb(var(${key}, ${light}) / <alpha-value>)`;
  if (!shade) theme[kind][name] = value;
  else (theme[kind][name] ||= {})[shade] = value;
}

for (const kind of ['bg', 'text', 'border']) {
  for (const [shade, dark] of Object.entries(GREY_DARK[kind])) set(kind, 'tertiary', shade, channels(rgb(GREY_LIGHT[shade])), dark);

  const hues = [...HUES.map((h) => [h, colors[h], colors[h]]), ...Object.entries(STATUS).map(([n, h]) => [n, STATUS_LIGHT[n], colors[h]])];
  for (const [name, light, source] of hues) {
    if (kind === 'text') {
      for (const [shade, from] of Object.entries(TEXT_SHADE)) if (light[shade]) set(kind, name, shade, channels(rgb(light[shade])), rgb(source[from]));
    } else {
      for (const [shade, amount] of Object.entries(TINT[kind])) if (light[shade]) set(kind, name, shade, channels(rgb(light[shade])), mix(rgb(source[500]), SURFACE, amount));
    }
  }

  // The brand colour is already a variable (--p-*), so the fallback keeps whatever the company theme sets.
  if (kind === 'text') {
    for (const [shade, from] of Object.entries({ 600: 300, 700: 300, 800: 200, 900: 100 })) set(kind, 'primary', shade, `var(--p-${shade})`, `var(--p-${from})`);
  } else {
    for (const [shade, amount] of Object.entries(TINT[kind])) set(kind, 'primary', shade, `var(--p-${shade})`, mix(BRAND, SURFACE, amount + 0.04));
  }
}
set('bg', 'white', null, '255 255 255', SURFACE);
theme.bg.canvas = { muted: 'rgb(var(--dk-bg-canvas-muted, 238 241 248) / <alpha-value>)' };
vars['--dk-bg-canvas-muted'] = '44 50 60';

export const darkColors = {
  backgroundColor: theme.bg,
  textColor: theme.text,
  borderColor: theme.border,
  // outlines drawn with ring-* follow the borders, otherwise they stay near white on a dark card
  ringColor: theme.border,
  ringOffsetColor: { white: theme.bg.white },
  gradientColorStops: { white: theme.bg.white, tertiary: theme.bg.tertiary, primary: theme.bg.primary },
};

export const darkTheme = plugin(({ addBase }) => {
  addBase({
    '@media screen': {
      'html.app-dark': {
        colorScheme: 'dark',
        '--color-bg': '28 31 38',
        '--color-sidebar': '33 37 45',
        '--color-surface': channels(SURFACE),
        '--color-border': '53 60 71',
        '--color-border-subtle': '47 53 63',
        '--color-text': '225 229 235',
        '--color-text-muted': '157 165 178',
        ...vars,
      },
    },
  });
});
