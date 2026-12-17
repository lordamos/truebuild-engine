/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        display: ['"Instrument Serif"', 'Georgia', 'serif'],
        sans: ['"DM Sans"', 'system-ui', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      colors: {
        canvas: {
          base: '#08090C',
        },
        surface: {
          subtle: '#0F1117',
          elevated: '#151821',
          overlay: '#1C202B',
        },
        border: {
          hairline: 'rgba(255, 255, 255, 0.07)',
          elevated: 'rgba(255, 255, 255, 0.13)',
          gold: 'rgba(212, 175, 106, 0.30)',
        },
        lux: {
          primary: '#F3F1EC',
          secondary: '#9CA3AF',
          tertiary: '#929AA8',
          gold: '#D4AF6A',
          'gold-hover': '#E4C484',
          platinum: '#E5E7EB',
        },
      },
      boxShadow: {
        'lux-sm': '0 1px 2px rgba(0, 0, 0, 0.45)',
        'lux-md': '0 10px 28px -8px rgba(0, 0, 0, 0.65), inset 0 1px 0 0 rgba(255, 255, 255, 0.05)',
        'lux-lg': '0 20px 44px -12px rgba(0, 0, 0, 0.78), inset 0 1px 0 0 rgba(255, 255, 255, 0.07)',
        'glow-gold': '0 0 28px -6px rgba(212, 175, 106, 0.20)',
        'glow-indigo': '0 0 28px -6px rgba(52, 211, 153, 0.16)',
      },
      backdropBlur: {
        lux: '14px',
      },
    },
  },
  plugins: [],
};
