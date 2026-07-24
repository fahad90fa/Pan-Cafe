/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // dark futuristic chrome
        bg: '#0a0c10',
        card: '#12151c',
        'card-2': '#181c26',
        line: '#232837',
        ink: '#f4f6fa',
        'ink-2': '#c3c7d1',
        muted: '#8a8f9c',
        // brand accent (neon cyan) + validated chart series (dark mode steps)
        accent: '#22d3ee',
        'accent-dim': '#0e7490',
        s1: '#3987e5',
        s2: '#d95926',
        s3: '#199e70',
        s4: '#c98500',
        s5: '#d55181',
        // status (fixed, never used as series colors)
        good: '#0ca30c',
        warning: '#fab219',
        serious: '#ec835a',
        critical: '#d03b3b',
      },
      fontFamily: {
        sans: ['system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
      },
      boxShadow: {
        glow: '0 0 24px rgba(34, 211, 238, 0.15)',
        'glow-strong': '0 0 32px rgba(34, 211, 238, 0.35)',
      },
      keyframes: {
        'pulse-soft': {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.55' },
        },
        shimmer: {
          '0%': { backgroundPosition: '-400px 0' },
          '100%': { backgroundPosition: '400px 0' },
        },
      },
      animation: {
        'pulse-soft': 'pulse-soft 2s ease-in-out infinite',
        shimmer: 'shimmer 1.6s linear infinite',
      },
    },
  },
  plugins: [],
};
