/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}', '!./src/engine/**'],
  theme: {
    extend: {
      colors: {
        ink: {
          950: '#04070b',
          900: '#070c12',
          800: '#0b131c',
          700: '#101c27',
          600: '#172936',
          500: '#22394b',
        },
        neon: '#b8ff3c',
        aqua: '#33e6ff',
        pink: '#ff3d9a',
        amber: '#ffb224',
        danger: '#ff4d62',
        mute: '#7d95a8',
      },
      fontFamily: {
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      boxShadow: {
        'glow-neon': '0 0 24px -6px rgba(184, 255, 60, 0.45)',
      },
      animation: {
        'pulse-dot': 'pulse-dot 1.6s ease-in-out infinite',
        'feed-in': 'feed-in 0.35s ease-out both',
        'sweep': 'sweep 2.8s linear infinite',
      },
      keyframes: {
        'pulse-dot': {
          '0%, 100%': { opacity: '1', transform: 'scale(1)' },
          '50%': { opacity: '0.35', transform: 'scale(0.8)' },
        },
        'feed-in': {
          from: { opacity: '0', transform: 'translateY(-6px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        sweep: { from: { transform: 'translateX(-100%)' }, to: { transform: 'translateX(300%)' } },
      },
    },
  },
  plugins: [],
};
